import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import {
  LOCATIONS,
  type LobbyPlayerInfo,
  type LobbyState,
  type PlayerIndex,
  type ScoringFormat,
} from '@tennis/shared';
import { GameRoom, type RoomParticipant } from './GameRoom.js';
import type { RankingService } from './RankingService.js';

interface QueueEntry {
  socketId: string;
  playerId: string;
  displayName: string;
  profileId: string;
  elo: number;
  preferredLocationId: string;
  preferredFormat: ScoringFormat;
  joinedAt: number;
}

interface PrivateLobby {
  roomCode: string;
  hostSlot: PlayerIndex;
  locationId: string;
  format: ScoringFormat;
  players: Array<{
    slot: PlayerIndex;
    socketId: string;
    playerId: string;
    displayName: string;
    profileId: string;
    elo: number;
    ready: boolean;
  }>;
  started: boolean;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Verwaltet sowohl schnelles ELO-Matchmaking als auch private Raum-Code-Lobbys
 * sowie aktive Spielräume inkl. Token-basierter Wiederverbindung.
 */
export class MatchmakingService {
  private io: Server;
  private rankingService: RankingService;
  private reconnectGraceMs?: number;

  private queue: QueueEntry[] = [];
  private lobbies = new Map<string, PrivateLobby>();
  private socketToLobby = new Map<string, string>();
  private rooms = new Map<string, GameRoom>();
  private socketToRoom = new Map<string, string>();
  private tokenToRoom = new Map<string, string>();
  private queueTimer: ReturnType<typeof setInterval>;

  constructor(io: Server, rankingService: RankingService, reconnectGraceMs?: number) {
    this.io = io;
    this.rankingService = rankingService;
    this.reconnectGraceMs = reconnectGraceMs;

    this.queueTimer = setInterval(() => this.processQueue(), 450);
  }

  public dispose(): void {
    clearInterval(this.queueTimer);
    for (const room of this.rooms.values()) {
      room.close();
    }
    this.rooms.clear();
  }

  public getRuntimeStats(): {
    activeRooms: number;
    activeLobbies: number;
    queuedPlayers: number;
  } {
    return {
      activeRooms: this.rooms.size,
      activeLobbies: this.lobbies.size,
      queuedPlayers: this.queue.length,
    };
  }

  // ==================== SCHNELLES MATCHMAKING ====================

  public joinQuickMatch(
    socket: Socket,
    payload: {
      playerId: string;
      displayName: string;
      profileId: string;
      locationId?: string;
      format?: ScoringFormat;
    }
  ): void {
    this.leaveQueue(socket.id);
    this.leaveLobby(socket.id);

    const record = this.rankingService.getOrCreatePlayer(payload.playerId, payload.displayName);
    this.queue.push({
      socketId: socket.id,
      playerId: payload.playerId,
      displayName: record.displayName,
      profileId: payload.profileId,
      elo: record.elo,
      preferredLocationId: payload.locationId ?? LOCATIONS[0].id,
      preferredFormat: payload.format ?? 'first_to_7',
      joinedAt: Date.now(),
    });

    socket.emit('matchmaking:queued', {
      elo: record.elo,
      queueSize: this.queue.length,
    });
    this.processQueue();
  }

  public leaveQueue(socketId: string): void {
    this.queue = this.queue.filter((q) => q.socketId !== socketId);
  }

  private processQueue(): void {
    if (this.queue.length < 2) return;
    const now = Date.now();

    for (let i = 0; i < this.queue.length; i++) {
      const a = this.queue[i];
      const waitSec = (now - a.joinedAt) / 1000;
      const maxEloDiff = 220 + waitSec * 45;

      for (let j = i + 1; j < this.queue.length; j++) {
        const b = this.queue[j];
        if (Math.abs(a.elo - b.elo) <= maxEloDiff) {
          this.queue.splice(j, 1);
          this.queue.splice(i, 1);

          // Zufällige Location zwischen den Favoriten oder aus Pool
          const locationId = Math.random() < 0.5 ? a.preferredLocationId : b.preferredLocationId;
          this.spawnRoom({
            mode: 'online_ranked',
            format: a.preferredFormat,
            locationId,
            p0: a,
            p1: b,
          });
          return;
        }
      }
    }
  }

  // ==================== PRIVATE LOBBYS (RAUM-CODE) ====================

  public createPrivateLobby(
    socket: Socket,
    payload: {
      playerId: string;
      displayName: string;
      profileId: string;
      locationId: string;
      format: ScoringFormat;
    }
  ): LobbyState {
    this.leaveQueue(socket.id);
    this.leaveLobby(socket.id);

    const code = this.generateUniqueRoomCode();
    const record = this.rankingService.getOrCreatePlayer(payload.playerId, payload.displayName);

    const lobby: PrivateLobby = {
      roomCode: code,
      hostSlot: 0,
      locationId: payload.locationId || LOCATIONS[0].id,
      format: payload.format || 'classic_short',
      players: [
        {
          slot: 0,
          socketId: socket.id,
          playerId: payload.playerId,
          displayName: record.displayName,
          profileId: payload.profileId,
          elo: record.elo,
          ready: true,
        },
      ],
      started: false,
    };

    this.lobbies.set(code, lobby);
    this.socketToLobby.set(socket.id, code);
    socket.join(`lobby:${code}`);

    const state = this.toLobbyState(lobby);
    this.io.to(`lobby:${code}`).emit('lobby:state', state);
    return state;
  }

  public joinPrivateLobby(
    socket: Socket,
    payload: {
      roomCode: string;
      playerId: string;
      displayName: string;
      profileId: string;
    }
  ): { ok: boolean; error?: string; state?: LobbyState } {
    const code = payload.roomCode.trim().toUpperCase();
    const lobby = this.lobbies.get(code);
    if (!lobby) {
      return { ok: false, error: 'Raum-Code nicht gefunden.' };
    }
    if (lobby.started) {
      return { ok: false, error: 'Dieses Match läuft bereits.' };
    }
    if (lobby.players.length >= 2) {
      return { ok: false, error: 'Dieser Raum ist bereits voll.' };
    }

    this.leaveQueue(socket.id);
    this.leaveLobby(socket.id);

    const record = this.rankingService.getOrCreatePlayer(payload.playerId, payload.displayName);
    lobby.players.push({
      slot: 1,
      socketId: socket.id,
      playerId: payload.playerId,
      displayName: record.displayName,
      profileId: payload.profileId,
      elo: record.elo,
      ready: false,
    });

    this.socketToLobby.set(socket.id, code);
    socket.join(`lobby:${code}`);

    const state = this.toLobbyState(lobby);
    this.io.to(`lobby:${code}`).emit('lobby:state', state);
    return { ok: true, state };
  }

  public updateLobby(
    socketId: string,
    patch: { locationId?: string; format?: ScoringFormat; profileId?: string; ready?: boolean }
  ): void {
    const code = this.socketToLobby.get(socketId);
    if (!code) return;
    const lobby = this.lobbies.get(code);
    if (!lobby || lobby.started) return;

    const player = lobby.players.find((p) => p.socketId === socketId);
    if (!player) return;

    if (patch.profileId) player.profileId = patch.profileId;
    if (patch.ready !== undefined) player.ready = patch.ready;

    if (player.slot === lobby.hostSlot) {
      if (patch.locationId) lobby.locationId = patch.locationId;
      if (patch.format) lobby.format = patch.format;
    }

    this.io.to(`lobby:${code}`).emit('lobby:state', this.toLobbyState(lobby));
  }

  public startPrivateLobby(socketId: string): { ok: boolean; error?: string } {
    const code = this.socketToLobby.get(socketId);
    if (!code) return { ok: false, error: 'Keine aktive Lobby.' };
    const lobby = this.lobbies.get(code);
    if (!lobby || lobby.started) return { ok: false, error: 'Lobby nicht verfügbar.' };

    const requester = lobby.players.find((p) => p.socketId === socketId);
    if (!requester || requester.slot !== lobby.hostSlot) {
      return { ok: false, error: 'Nur der Host kann das Match starten.' };
    }
    if (lobby.players.length < 2) {
      return { ok: false, error: 'Warte noch auf den zweiten Spieler.' };
    }

    lobby.started = true;
    const [p0, p1] = lobby.players;
    this.lobbies.delete(code);
    this.socketToLobby.delete(p0.socketId);
    this.socketToLobby.delete(p1.socketId);

    this.spawnRoom({
      mode: 'online_private',
      format: lobby.format,
      locationId: lobby.locationId,
      roomCode: code,
      p0,
      p1,
    });
    return { ok: true };
  }

  public leaveLobby(socketId: string): void {
    const code = this.socketToLobby.get(socketId);
    if (!code) return;
    this.socketToLobby.delete(socketId);

    const lobby = this.lobbies.get(code);
    if (!lobby) return;

    lobby.players = lobby.players.filter((p) => p.socketId !== socketId);
    if (lobby.players.length === 0) {
      this.lobbies.delete(code);
    } else {
      // Verbleibenden Spieler zum Host machen
      lobby.players[0].slot = 0;
      lobby.hostSlot = 0;
      this.io.to(`lobby:${code}`).emit('lobby:state', this.toLobbyState(lobby));
    }
  }

  // ==================== AKTIVE RÄUME & RECONNECT ====================

  public getRoomForSocket(socketId: string): GameRoom | undefined {
    const roomId = this.socketToRoom.get(socketId);
    return roomId ? this.rooms.get(roomId) : undefined;
  }

  public tryReconnect(socket: Socket, sessionToken: string): boolean {
    const roomId = this.tokenToRoom.get(sessionToken);
    if (!roomId) return false;
    const room = this.rooms.get(roomId);
    if (!room) return false;

    const ok = room.handleReconnect(socket, sessionToken);
    if (ok) {
      this.socketToRoom.set(socket.id, roomId);
    }
    return ok;
  }

  public handleSocketDisconnect(socketId: string): void {
    this.leaveQueue(socketId);
    this.leaveLobby(socketId);

    const roomId = this.socketToRoom.get(socketId);
    if (roomId) {
      this.socketToRoom.delete(socketId);
      const room = this.rooms.get(roomId);
      room?.handleDisconnect(socketId);
    }
  }

  private spawnRoom(params: {
    mode: 'online_ranked' | 'online_private';
    format: ScoringFormat;
    locationId: string;
    roomCode?: string;
    p0: { socketId: string; playerId: string; displayName: string; profileId: string; elo: number };
    p1: { socketId: string; playerId: string; displayName: string; profileId: string; elo: number };
  }): void {
    const roomId = `room_${crypto.randomBytes(6).toString('hex')}`;
    const token0 = GameRoom.generateSessionToken();
    const token1 = GameRoom.generateSessionToken();

    const participants: [RoomParticipant, RoomParticipant] = [
      {
        slot: 0,
        playerId: params.p0.playerId,
        displayName: params.p0.displayName,
        profileId: params.p0.profileId,
        elo: params.p0.elo,
        sessionToken: token0,
        socketId: params.p0.socketId,
        connected: true,
      },
      {
        slot: 1,
        playerId: params.p1.playerId,
        displayName: params.p1.displayName,
        profileId: params.p1.profileId,
        elo: params.p1.elo,
        sessionToken: token1,
        socketId: params.p1.socketId,
        connected: true,
      },
    ];

    const room = new GameRoom({
      roomId,
      roomCode: params.roomCode,
      io: this.io,
      config: {
        mode: params.mode,
        format: params.format,
        locationId: params.locationId,
        playerIds: [params.p0.profileId, params.p1.profileId],
        difficulty: 'pro',
        playerNames: [params.p0.displayName, params.p1.displayName],
      },
      participants,
      rankingService: this.rankingService,
      reconnectGraceMs: this.reconnectGraceMs,
      onRoomClosed: (closedId) => {
        this.rooms.delete(closedId);
        this.tokenToRoom.delete(token0);
        this.tokenToRoom.delete(token1);
        for (const [sid, rid] of this.socketToRoom.entries()) {
          if (rid === closedId) this.socketToRoom.delete(sid);
        }
      },
    });

    this.rooms.set(roomId, room);
    this.socketToRoom.set(params.p0.socketId, roomId);
    this.socketToRoom.set(params.p1.socketId, roomId);
    this.tokenToRoom.set(token0, roomId);
    this.tokenToRoom.set(token1, roomId);

    room.start();
  }

  private generateUniqueRoomCode(): string {
    let code = '';
    do {
      code = '';
      for (let i = 0; i < 6; i++) {
        code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
      }
    } while (this.lobbies.has(code));
    return code;
  }

  private toLobbyState(lobby: PrivateLobby): LobbyState {
    const players: LobbyPlayerInfo[] = lobby.players.map((p) => ({
      slot: p.slot,
      playerId: p.playerId,
      displayName: p.displayName,
      profileId: p.profileId,
      elo: p.elo,
      ready: p.ready,
      connected: true,
    }));
    return {
      roomCode: lobby.roomCode,
      hostSlot: lobby.hostSlot,
      locationId: lobby.locationId,
      format: lobby.format,
      players,
      started: lobby.started,
    };
  }
}
