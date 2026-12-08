import { io, type Socket } from 'socket.io-client';
import {
  NETWORK,
  type LeaderboardEntry,
  type LobbyState,
  type MoveCommand,
  type NetworkSnapshot,
  type OnlineMatchStartPayload,
  type PlayerIndex,
  type ScoringFormat,
  type ShotCommand,
} from '@tennis/shared';

export interface OnlineMatchEndPayload {
  roomId: string;
  winnerSlot: PlayerIndex;
  reason: string;
  score: NetworkSnapshot['score'];
  ranking: Record<
    number,
    {
      elo: number;
      eloDelta: number;
      trophies: number;
      trophyDelta: number;
      league: LeaderboardEntry['league'];
    }
  >;
}

export interface MultiplayerCallbacks {
  onConnectionChange: (connected: boolean, pingMs: number) => void;
  onQueueStatus: (queued: boolean, elo?: number) => void;
  onLobbyState: (state: LobbyState | null) => void;
  onMatchStart: (payload: OnlineMatchStartPayload, isReconnect: boolean) => void;
  onSnapshot: (snapshot: NetworkSnapshot) => void;
  onOpponentDisconnected: (graceMs: number) => void;
  onOpponentReconnected: () => void;
  onMatchEnd: (payload: OnlineMatchEndPayload) => void;
  onError: (msg: string) => void;
}

const SESSION_STORAGE_KEY = 'court_legends_session_token';

/**
 * Socket.io Multiplayer-Client mit:
 * - Schnellem ELO-Matchmaking & privaten Raum-Code-Lobbys
 * - Live-Ping-Messung (RTT)
 * - Snapshot-Interpolationspuffer für flüssige Gegner- & Ballbewegung
 * - Automatischem Session-Token-Reconnect nach Verbindungsabbruch
 */
export class MultiplayerClient {
  private socket: Socket | null = null;
  private cb: MultiplayerCallbacks;
  private serverUrl: string;

  private connected = false;
  private pingMs = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private seqCounter = 1;

  // Snapshot-Puffer für Interpolation (~75 ms Render-Delay)
  private snapshotBuffer: Array<{ receivedAt: number; snap: NetworkSnapshot }> = [];
  private activeSessionToken: string | null = null;

  constructor(callbacks: MultiplayerCallbacks, serverUrl = '') {
    this.cb = callbacks;
    this.serverUrl = serverUrl;
    try {
      this.activeSessionToken = sessionStorage.getItem(SESSION_STORAGE_KEY);
    } catch {
      this.activeSessionToken = null;
    }
  }

  public setServerUrl(url: string): void {
    if (this.serverUrl === url) return;
    this.serverUrl = url;
    if (this.socket) {
      this.disconnect();
    }
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public getPingMs(): number {
    return this.pingMs;
  }

  public connect(): Promise<boolean> {
    if (this.socket && this.connected) return Promise.resolve(true);

    return new Promise((resolve) => {
      const envUrl = import.meta.env.VITE_SERVER_URL?.trim() || '';
      const url = this.serverUrl.trim() || envUrl || undefined;
      this.socket = io(url, {
        transports: ['websocket', 'polling'],
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        timeout: 8000,
      });

      let settled = false;
      const finish = (ok: boolean) => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };

      this.socket.on('connect', () => {
        this.connected = true;
        this.cb.onConnectionChange(true, this.pingMs);
        this.startPingLoop();
        finish(true);

        // Falls ein laufendes Match unterbrochen wurde -> sofort Reconnect versuchen!
        if (this.activeSessionToken) {
          this.socket?.emit('match:reconnect', { sessionToken: this.activeSessionToken }, (res: { ok: boolean }) => {
            if (!res?.ok) {
              this.clearSessionToken();
            }
          });
        }
      });

      this.socket.on('connect_error', () => {
        this.connected = false;
        this.cb.onConnectionChange(false, 0);
        finish(false);
      });

      this.socket.on('disconnect', () => {
        this.connected = false;
        this.cb.onConnectionChange(false, 0);
        this.stopPingLoop();
      });

      this.socket.on('matchmaking:queued', (data: { elo: number }) => {
        this.cb.onQueueStatus(true, data.elo);
      });

      this.socket.on('matchmaking:cancelled', () => {
        this.cb.onQueueStatus(false);
      });

      this.socket.on('lobby:state', (state: LobbyState) => {
        this.cb.onLobbyState(state);
      });

      this.socket.on('match:started', (payload: OnlineMatchStartPayload) => {
        this.snapshotBuffer = [];
        this.saveSessionToken(payload.sessionToken);
        this.cb.onQueueStatus(false);
        this.cb.onMatchStart(payload, false);
      });

      this.socket.on('match:reconnected', (payload: OnlineMatchStartPayload) => {
        this.snapshotBuffer = [];
        this.saveSessionToken(payload.sessionToken);
        this.cb.onMatchStart(payload, true);
      });

      this.socket.on('match:snapshot', (snap: NetworkSnapshot) => {
        this.snapshotBuffer.push({ receivedAt: performance.now(), snap });
        if (this.snapshotBuffer.length > 24) {
          this.snapshotBuffer.shift();
        }
        this.cb.onSnapshot(snap);
      });

      this.socket.on('match:opponent_disconnected', (data: { graceMs: number }) => {
        this.cb.onOpponentDisconnected(data.graceMs);
      });

      this.socket.on('match:opponent_reconnected', () => {
        this.cb.onOpponentReconnected();
      });

      this.socket.on('match:ended', (payload: OnlineMatchEndPayload) => {
        this.clearSessionToken();
        this.cb.onMatchEnd(payload);
      });
    });
  }

  public reconnectIfNeeded(): void {
    if (this.socket && !this.connected) {
      this.socket.connect();
    }
  }

  public disconnect(): void {
    this.stopPingLoop();
    this.socket?.disconnect();
    this.socket = null;
    this.connected = false;
    this.cb.onConnectionChange(false, 0);
  }

  public syncProfile(
    playerId: string,
    displayName: string
  ): Promise<{ profile: LeaderboardEntry; leaderboard: LeaderboardEntry[] } | null> {
    if (!this.socket || !this.connected) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.socket!.emit(
        'profile:sync',
        { playerId, displayName },
        (res: { profile: LeaderboardEntry; leaderboard: LeaderboardEntry[] }) => resolve(res ?? null)
      );
    });
  }

  public joinQuickMatch(payload: {
    playerId: string;
    displayName: string;
    profileId: string;
    locationId: string;
    format: ScoringFormat;
  }): void {
    this.socket?.emit('matchmaking:join', payload);
  }

  public cancelQuickMatch(): void {
    this.socket?.emit('matchmaking:cancel');
  }

  public createLobby(payload: {
    playerId: string;
    displayName: string;
    profileId: string;
    locationId: string;
    format: ScoringFormat;
  }): Promise<LobbyState | null> {
    if (!this.socket || !this.connected) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.socket!.emit('lobby:create', payload, (res: { ok: boolean; state: LobbyState }) => {
        resolve(res?.ok ? res.state : null);
      });
    });
  }

  public joinLobby(payload: {
    roomCode: string;
    playerId: string;
    displayName: string;
    profileId: string;
  }): Promise<{ ok: boolean; error?: string; state?: LobbyState }> {
    if (!this.socket || !this.connected) {
      return Promise.resolve({ ok: false, error: 'Keine Server-Verbindung.' });
    }
    return new Promise((resolve) => {
      this.socket!.emit(
        'lobby:join',
        payload,
        (res: { ok: boolean; error?: string; state?: LobbyState }) => resolve(res)
      );
    });
  }

  public updateLobby(patch: {
    locationId?: string;
    format?: ScoringFormat;
    profileId?: string;
    ready?: boolean;
  }): void {
    this.socket?.emit('lobby:update', patch);
  }

  public startLobby(): Promise<{ ok: boolean; error?: string }> {
    if (!this.socket || !this.connected) {
      return Promise.resolve({ ok: false, error: 'Nicht verbunden.' });
    }
    return new Promise((resolve) => {
      this.socket!.emit('lobby:start', (res: { ok: boolean; error?: string }) => resolve(res));
    });
  }

  public leaveLobby(): void {
    this.socket?.emit('lobby:leave');
    this.cb.onLobbyState(null);
  }

  public sendMove(cmd: Omit<MoveCommand, 'playerIndex' | 'seq'>): number {
    const seq = this.seqCounter++;
    this.socket?.emit('input:move', { ...cmd, seq });
    return seq;
  }

  public sendServeToss(): void {
    this.socket?.emit('input:serve_toss');
  }

  public sendShot(cmd: Omit<ShotCommand, 'playerIndex' | 'seq'>): number {
    const seq = this.seqCounter++;
    this.socket?.emit('input:shot', { ...cmd, seq });
    return seq;
  }

  public sendForfeit(): void {
    this.clearSessionToken();
    this.socket?.emit('match:forfeit');
  }

  /**
   * Liefert einen sanft interpolierten Ball- und Spieler-Zustand (~75ms hinter dem Live-Stream),
   * um Netzwerk-Jitter vollständig unsichtbar zu machen.
   */
  public getInterpolatedSnapshot(): NetworkSnapshot | null {
    const buf = this.snapshotBuffer;
    if (buf.length === 0) return null;
    if (buf.length === 1) return buf[0].snap;

    const renderTime = performance.now() - NETWORK.INTERPOLATION_DELAY_MS;
    let older = buf[0];
    let newer = buf[buf.length - 1];

    for (let i = buf.length - 1; i >= 1; i--) {
      if (buf[i - 1].receivedAt <= renderTime && buf[i].receivedAt >= renderTime) {
        older = buf[i - 1];
        newer = buf[i];
        break;
      }
    }

    // Falls Render-Zeit neuer als letzter Snapshot -> Extrapolation leicht begrenzen
    if (renderTime >= buf[buf.length - 1].receivedAt) {
      return buf[buf.length - 1].snap;
    }

    const span = Math.max(1, newer.receivedAt - older.receivedAt);
    const t = Math.max(0, Math.min(1, (renderTime - older.receivedAt) / span));

    const lerp = (a: number, b: number) => a + (b - a) * t;
    const base = newer.snap;

    return {
      ...base,
      ball: {
        ...base.ball,
        x: lerp(older.snap.ball.x, newer.snap.ball.x),
        y: lerp(older.snap.ball.y, newer.snap.ball.y),
        z: lerp(older.snap.ball.z, newer.snap.ball.z),
      },
      players: [
        {
          ...base.players[0],
          x: lerp(older.snap.players[0].x, newer.snap.players[0].x),
          z: lerp(older.snap.players[0].z, newer.snap.players[0].z),
        },
        {
          ...base.players[1],
          x: lerp(older.snap.players[1].x, newer.snap.players[1].x),
          z: lerp(older.snap.players[1].z, newer.snap.players[1].z),
        },
      ],
    };
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    const measure = () => {
      if (!this.socket || !this.connected) return;
      const sent = performance.now();
      this.socket.emit('net:ping', sent, () => {
        this.pingMs = Math.round(performance.now() - sent);
        this.cb.onConnectionChange(this.connected, this.pingMs);
      });
    };
    measure();
    this.pingTimer = setInterval(measure, 2000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private saveSessionToken(token: string): void {
    this.activeSessionToken = token;
    try {
      sessionStorage.setItem(SESSION_STORAGE_KEY, token);
    } catch {
      // Ignorieren
    }
  }

  public clearSessionToken(): void {
    this.activeSessionToken = null;
    try {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // Ignorieren
    }
  }
}
