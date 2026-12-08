import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import {
  MatchSimulation,
  NETWORK,
  PHYSICS,
  type MatchConfig,
  type MatchEvent,
  type MatchPhase,
  type MoveCommand,
  type OnlineMatchStartPayload,
  type PlayerIndex,
  type ShotCommand,
} from '@tennis/shared';
import type { RankingService } from './RankingService.js';

export interface RoomParticipant {
  slot: PlayerIndex;
  playerId: string;
  displayName: string;
  profileId: string;
  elo: number;
  sessionToken: string;
  socketId: string | null;
  connected: boolean;
}

export interface GameRoomOptions {
  roomId: string;
  roomCode?: string;
  io: Server;
  config: MatchConfig;
  participants: [RoomParticipant, RoomParticipant];
  rankingService: RankingService;
  reconnectGraceMs?: number;
  onRoomClosed: (roomId: string) => void;
}

/**
 * Authoritativer 1v1-Spielraum:
 * - Simuliert Ball- & Spielerphysik mit festen 60 Hz auf dem Server.
 * - Sendet kompakte Snapshots (~25 Hz) + sofortige Event-Updates.
 * - Verwaltet Verbindungsabbrüche mit 30-Sekunden-Reconnect-Fenster & anschließender Aufgabe-Wertung.
 */
export class GameRoom {
  public readonly roomId: string;
  public readonly roomCode?: string;
  public readonly sim: MatchSimulation;
  public readonly participants: [RoomParticipant, RoomParticipant];

  private io: Server;
  private rankingService: RankingService;
  private reconnectGraceMs: number;
  private onRoomClosed: (roomId: string) => void;

  private tickInterval: ReturnType<typeof setInterval> | null = null;
  private lastTickTime = Date.now();
  private accumulator = 0;
  private snapshotTickCounter = 0;
  private pendingEvents: MatchEvent[] = [];

  private disconnectedSlot: PlayerIndex | null = null;
  private disconnectDeadline = 0;
  private phaseBeforeDisconnect: MatchPhase = 'serve_ready';
  private closed = false;
  private matchFinalized = false;

  constructor(options: GameRoomOptions) {
    this.roomId = options.roomId;
    this.roomCode = options.roomCode;
    this.io = options.io;
    this.participants = options.participants;
    this.rankingService = options.rankingService;
    this.reconnectGraceMs = options.reconnectGraceMs ?? NETWORK.RECONNECT_GRACE_MS;
    this.onRoomClosed = options.onRoomClosed;

    this.sim = new MatchSimulation({
      ...options.config,
      playerIds: [options.participants[0].profileId, options.participants[1].profileId],
      playerNames: [options.participants[0].displayName, options.participants[1].displayName],
    });
  }

  public static generateSessionToken(): string {
    return crypto.randomBytes(16).toString('hex');
  }

  public start(): void {
    const initialSnapshot = this.sim.createSnapshot();

    for (const p of this.participants) {
      if (!p.socketId) continue;
      const sock = this.io.sockets.sockets.get(p.socketId);
      if (sock) {
        sock.join(this.roomId);
        const payload: OnlineMatchStartPayload = {
          roomId: this.roomId,
          roomCode: this.roomCode,
          sessionToken: p.sessionToken,
          yourSlot: p.slot,
          config: this.sim.config,
          elos: [this.participants[0].elo, this.participants[1].elo],
          snapshot: initialSnapshot,
        };
        sock.emit('match:started', payload);
      }
    }

    this.lastTickTime = Date.now();
    this.tickInterval = setInterval(() => this.loop(), Math.floor(1000 / NETWORK.SERVER_TICK_HZ));
  }

  public getSlotBySocket(socketId: string): PlayerIndex | null {
    if (this.participants[0].socketId === socketId) return 0;
    if (this.participants[1].socketId === socketId) return 1;
    return null;
  }

  public getParticipantByToken(token: string): RoomParticipant | null {
    if (this.participants[0].sessionToken === token) return this.participants[0];
    if (this.participants[1].sessionToken === token) return this.participants[1];
    return null;
  }

  public handleMove(socketId: string, cmd: Omit<MoveCommand, 'playerIndex'>): void {
    const slot = this.getSlotBySocket(socketId);
    if (slot === null || this.sim.phase === 'paused_reconnect' || this.closed) return;
    this.sim.applyMoveCommand({ ...cmd, playerIndex: slot });
  }

  public handleServeToss(socketId: string): void {
    const slot = this.getSlotBySocket(socketId);
    if (slot === null || this.sim.phase === 'paused_reconnect' || this.closed) return;
    const ok = this.sim.triggerServeToss(slot);
    if (ok) {
      this.broadcastSnapshot(true);
    }
  }

  public handleShot(socketId: string, cmd: Omit<ShotCommand, 'playerIndex'>): void {
    const slot = this.getSlotBySocket(socketId);
    if (slot === null || this.sim.phase === 'paused_reconnect' || this.closed) return;
    const ok = this.sim.applyShotCommand({ ...cmd, playerIndex: slot });
    if (ok) {
      this.broadcastSnapshot(true);
    }
  }

  public handleForfeit(socketId: string): void {
    const slot = this.getSlotBySocket(socketId);
    if (slot === null || this.matchFinalized) return;
    const winner: PlayerIndex = (1 - slot) as PlayerIndex;
    this.finalizeByForfeit(winner, 'Gegner hat aufgegeben');
  }

  /**
   * Verbindungsabbruch eines Spielers: Startet das 30s-Reconnect-Fenster.
   */
  public handleDisconnect(socketId: string): void {
    const slot = this.getSlotBySocket(socketId);
    if (slot === null || this.closed || this.matchFinalized) return;

    const participant = this.participants[slot];
    participant.connected = false;
    participant.socketId = null;

    // Wenn beide Spieler offline sind -> Raum sofort schließen
    if (!this.participants[0].connected && !this.participants[1].connected) {
      this.close();
      return;
    }

    if (this.sim.phase !== 'paused_reconnect') {
      this.phaseBeforeDisconnect = this.sim.phase;
      this.sim.phase = 'paused_reconnect';
    }
    this.disconnectedSlot = slot;
    this.disconnectDeadline = Date.now() + this.reconnectGraceMs;

    this.io.to(this.roomId).emit('match:opponent_disconnected', {
      disconnectedSlot: slot,
      graceMs: this.reconnectGraceMs,
    });
    this.broadcastSnapshot(true);
  }

  /**
   * Wiederverbindung innerhalb des Reconnect-Fensters über sessionToken.
   */
  public handleReconnect(socket: Socket, sessionToken: string): boolean {
    if (this.closed || this.matchFinalized) return false;
    const participant = this.getParticipantByToken(sessionToken);
    if (!participant) return false;

    participant.socketId = socket.id;
    participant.connected = true;
    socket.join(this.roomId);

    // Wenn wieder beide online sind -> Match fortsetzen!
    if (this.participants[0].connected && this.participants[1].connected) {
      this.sim.phase = this.phaseBeforeDisconnect;
      this.disconnectedSlot = null;
      this.disconnectDeadline = 0;
    }

    const snap = this.sim.createSnapshot();
    const payload: OnlineMatchStartPayload = {
      roomId: this.roomId,
      roomCode: this.roomCode,
      sessionToken: participant.sessionToken,
      yourSlot: participant.slot,
      config: this.sim.config,
      elos: [this.participants[0].elo, this.participants[1].elo],
      snapshot: snap,
    };
    socket.emit('match:reconnected', payload);
    this.io.to(this.roomId).emit('match:opponent_reconnected', {
      reconnectedSlot: participant.slot,
    });
    this.broadcastSnapshot(true);
    return true;
  }

  private loop(): void {
    if (this.closed) return;

    const now = Date.now();
    const elapsedSec = Math.min(0.1, (now - this.lastTickTime) / 1000);
    this.lastTickTime = now;

    // Reconnect-Timeout überwachen
    if (this.sim.phase === 'paused_reconnect' && this.disconnectedSlot !== null) {
      const remaining = this.disconnectDeadline - now;
      if (remaining <= 0) {
        const winner: PlayerIndex = (1 - this.disconnectedSlot) as PlayerIndex;
        this.finalizeByForfeit(winner, 'Verbindungsabbruch (Timeout)');
        return;
      }
      this.snapshotTickCounter += 1;
      if (this.snapshotTickCounter >= 12) {
        this.snapshotTickCounter = 0;
        this.broadcastSnapshot(false, remaining);
      }
      return;
    }

    this.accumulator += elapsedSec;
    let importantEvent = false;

    while (this.accumulator >= PHYSICS.FIXED_DT) {
      const events = this.sim.step(PHYSICS.FIXED_DT);
      if (events.length > 0) {
        this.pendingEvents.push(...events);
        importantEvent = true;
      }
      this.accumulator -= PHYSICS.FIXED_DT;
    }

    // Reguläres Match-Ende prüfen
    if (this.sim.phase === 'match_over' && !this.matchFinalized && this.sim.score.matchWinner !== null) {
      this.finalizeMatch(this.sim.score.matchWinner, 'Match regulär beendet');
      return;
    }

    this.snapshotTickCounter += 1;
    const ticksPerSnapshot = Math.max(1, Math.round(NETWORK.SERVER_TICK_HZ / NETWORK.SNAPSHOT_HZ));
    if (importantEvent || this.snapshotTickCounter >= ticksPerSnapshot) {
      this.snapshotTickCounter = 0;
      this.broadcastSnapshot(false);
    }
  }

  private broadcastSnapshot(forceImmediate: boolean, reconnectCountdownMs?: number): void {
    if (this.closed) return;
    const eventsToSend = this.pendingEvents;
    this.pendingEvents = [];

    const reconnectInfo =
      this.disconnectedSlot !== null
        ? {
            countdownMs: Math.max(
              0,
              reconnectCountdownMs ?? this.disconnectDeadline - Date.now()
            ),
            disconnectedPlayer: this.disconnectedSlot,
          }
        : undefined;

    const snapshot = this.sim.createSnapshot(eventsToSend, reconnectInfo);
    if (forceImmediate) {
      this.snapshotTickCounter = 0;
    }
    this.io.to(this.roomId).emit('match:snapshot', snapshot);
  }

  private finalizeByForfeit(winner: PlayerIndex, reason: string): void {
    this.sim.score.matchWinner = winner;
    this.sim.score.lastPointReason = reason;
    this.sim.score.lastCallout = 'SIEG DURCH AUFGABE';
    this.sim.phase = 'match_over';
    this.finalizeMatch(winner, reason);
  }

  private finalizeMatch(winner: PlayerIndex, reason: string): void {
    if (this.matchFinalized) return;
    this.matchFinalized = true;

    const loser: PlayerIndex = (1 - winner) as PlayerIndex;
    const winP = this.participants[winner];
    const loseP = this.participants[loser];

    const rankingDelta = this.rankingService.recordMatchResult(
      winP.playerId,
      winP.displayName,
      loseP.playerId,
      loseP.displayName
    );

    this.broadcastSnapshot(true);

    this.io.to(this.roomId).emit('match:ended', {
      roomId: this.roomId,
      winnerSlot: winner,
      reason,
      score: this.sim.score,
      ranking: {
        [winner]: {
          elo: rankingDelta.winner.elo,
          eloDelta: rankingDelta.winnerEloDelta,
          trophies: rankingDelta.winner.trophies,
          trophyDelta: rankingDelta.winnerTrophyDelta,
          league: rankingDelta.winner.league,
        },
        [loser]: {
          elo: rankingDelta.loser.elo,
          eloDelta: rankingDelta.loserEloDelta,
          trophies: rankingDelta.loser.trophies,
          trophyDelta: rankingDelta.loserTrophyDelta,
          league: rankingDelta.loser.league,
        },
      },
    });

    // Raum nach kurzer Frist schließen
    setTimeout(() => this.close(), 1500);
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
    this.onRoomClosed(this.roomId);
  }
}
