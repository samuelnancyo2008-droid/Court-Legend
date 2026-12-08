import { afterEach, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import type { LobbyState, NetworkSnapshot, OnlineMatchStartPayload } from '@tennis/shared';
import { createTennisServer, type RunningTennisServer } from '../server/src/server.js';

function connectSocket(port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const sock = createClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
    });
    sock.once('connect', () => resolve(sock));
    sock.once('connect_error', reject);
  });
}

function waitForEvent<T>(socket: Socket, event: string, timeoutMs = 5000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${event}`)), timeoutMs);
    socket.once(event, (data: T) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

describe('Online-Multiplayer Server (Matchmaking, Raum-Code, Sync & Reconnect)', () => {
  let server: RunningTennisServer | null = null;
  const sockets: Socket[] = [];

  afterEach(async () => {
    for (const s of sockets) {
      if (s.connected) s.disconnect();
    }
    sockets.length = 0;
    if (server) {
      await server.close();
      server = null;
    }
  });

  it('erstellt eine private Raum-Code-Lobby, startet das Match und synchronisiert Aufschlag-Snapshots', async () => {
    server = await createTennisServer({ port: 0, persistRankings: false, reconnectGraceMs: 3000 });
    const c1 = await connectSocket(server.port);
    const c2 = await connectSocket(server.port);
    sockets.push(c1, c2);

    // Host erstellt Raum-Code
    const created = await new Promise<{ ok: boolean; state: LobbyState }>((resolve) => {
      c1.emit(
        'lobby:create',
        {
          playerId: 'u1',
          displayName: 'HostAlex',
          profileId: 'carlos_valera',
          locationId: 'melbourne_hard',
          format: 'first_to_7',
        },
        resolve
      );
    });
    expect(created.ok).toBe(true);
    expect(created.state.roomCode).toHaveLength(6);

    // Freund tritt per Raum-Code bei
    const joined = await new Promise<{ ok: boolean; state?: LobbyState }>((resolve) => {
      c2.emit(
        'lobby:join',
        {
          roomCode: created.state.roomCode,
          playerId: 'u2',
          displayName: 'GastLena',
          profileId: 'roger_valmont',
        },
        resolve
      );
    });
    expect(joined.ok).toBe(true);
    expect(joined.state?.players).toHaveLength(2);

    // Match starten -> beide Clients erhalten match:started mit ihren Slots (0 & 1)
    const p1Start = waitForEvent<OnlineMatchStartPayload>(c1, 'match:started');
    const p2Start = waitForEvent<OnlineMatchStartPayload>(c2, 'match:started');

    c1.emit('lobby:start');
    const [start1, start2] = await Promise.all([p1Start, p2Start]);

    expect(start1.yourSlot).toBe(0);
    expect(start2.yourSlot).toBe(1);
    expect(start1.roomId).toBe(start2.roomId);

    // Spieler 0 führt Aufschlag aus -> Spieler 1 empfängt synchronisierten Rally-Snapshot
    const snapAfterServe = new Promise<NetworkSnapshot>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Kein Rally-Snapshot empfangen')), 4000);
      const handler = (snap: NetworkSnapshot) => {
        if (snap.phase === 'rally' && snap.ball.active) {
          clearTimeout(timer);
          c2.off('match:snapshot', handler);
          resolve(snap);
        }
      };
      c2.on('match:snapshot', handler);
    });

    c1.emit('input:shot', {
      targetX: -2.0,
      targetZ: -4.8,
      power: 0.85,
      shotType: 'serve',
      timing: 'perfect',
      timingOffset: 0,
      seq: 1,
    });

    const synced = await snapAfterServe;
    expect(synced.phase).toBe('rally');
    expect(synced.ball.lastShotType).toBe('serve');
  });

  it('behandelt Quick-Matchmaking, Verbindungsabbruch, Reconnect und Timeout-Siegwertung mit ELO-Update', async () => {
    server = await createTennisServer({ port: 0, persistRankings: false, reconnectGraceMs: 900 });
    const c1 = await connectSocket(server.port);
    const c2 = await connectSocket(server.port);
    sockets.push(c1, c2);

    const p1Start = waitForEvent<OnlineMatchStartPayload>(c1, 'match:started');
    const p2Start = waitForEvent<OnlineMatchStartPayload>(c2, 'match:started');

    c1.emit('matchmaking:join', {
      playerId: 'rank_a',
      displayName: 'RankAlpha',
      profileId: 'jannik_brenner',
      locationId: 'paris_clay',
      format: 'first_to_7',
    });
    c2.emit('matchmaking:join', {
      playerId: 'rank_b',
      displayName: 'RankBeta',
      profileId: 'steffi_berger',
      locationId: 'london_grass',
      format: 'first_to_7',
    });

    const [s1, s2] = await Promise.all([p1Start, p2Start]);

    // 1. Verbindungsabbruch von Spieler 2 -> Spieler 1 erhält Disconnect-Benachrichtigung
    const discPromise = waitForEvent<{ disconnectedSlot: number }>(c1, 'match:opponent_disconnected');
    c2.disconnect();
    const disc = await discPromise;
    expect(disc.disconnectedSlot).toBe(s2.yourSlot);

    // 2. Erfolgreicher Reconnect mit sessionToken innerhalb des Fensters
    const c2Rejoined = await connectSocket(server.port);
    sockets.push(c2Rejoined);
    const oppBack = waitForEvent<{ reconnectedSlot: number }>(c1, 'match:opponent_reconnected');
    const reconRes = await new Promise<{ ok: boolean }>((resolve) => {
      c2Rejoined.emit('match:reconnect', { sessionToken: s2.sessionToken }, resolve);
    });
    expect(reconRes.ok).toBe(true);
    await oppBack;

    // 3. Erneuter Disconnect OHNE Rückkehr -> nach Timeout erhält Spieler 1 den Sieg + ELO-Plus!
    const endPromise = waitForEvent<{
      winnerSlot: number;
      ranking: Record<number, { elo: number; eloDelta: number }>;
    }>(c1, 'match:ended', 4000);
    c2Rejoined.disconnect();

    const ended = await endPromise;
    expect(ended.winnerSlot).toBe(s1.yourSlot);
    expect(ended.ranking[s1.yourSlot].eloDelta).toBeGreaterThan(0);
    expect(ended.ranking[s2.yourSlot].eloDelta).toBeLessThan(0);
  });

  it('liefert eindeutige playerId pro Lobby-Spieler (auch bei gleichem Anzeigenamen) und produktive /api/health-Metriken', async () => {
    server = await createTennisServer({ port: 0, host: '127.0.0.1', persistRankings: false });
    const c1 = await connectSocket(server.port);
    const c2 = await connectSocket(server.port);
    sockets.push(c1, c2);

    const created = await new Promise<{ ok: boolean; state: LobbyState }>((resolve) => {
      c1.emit(
        'lobby:create',
        {
          playerId: 'same_name_host',
          displayName: 'Champion',
          profileId: 'carlos_valera',
          locationId: 'paris_clay',
          format: 'first_to_7',
        },
        resolve
      );
    });
    expect(created.ok).toBe(true);
    expect(created.state.players[0].playerId).toBe('same_name_host');

    const joined = await new Promise<{ ok: boolean; state?: LobbyState }>((resolve) => {
      c2.emit(
        'lobby:join',
        {
          roomCode: created.state.roomCode,
          playerId: 'same_name_guest',
          displayName: 'Champion',
          profileId: 'novak_dravic',
        },
        resolve
      );
    });
    expect(joined.ok).toBe(true);
    expect(joined.state?.players).toHaveLength(2);
    expect(joined.state?.players[0].playerId).toBe('same_name_host');
    expect(joined.state?.players[1].playerId).toBe('same_name_guest');

    const healthResp = await fetch(`http://127.0.0.1:${server.port}/api/health`);
    expect(healthResp.status).toBe(200);
    const health = (await healthResp.json()) as {
      status: string;
      activeConnections: number;
      activeLobbies: number;
      activeRooms: number;
      queuedPlayers: number;
    };
    expect(health.status).toBe('ok');
    expect(health.activeConnections).toBeGreaterThanOrEqual(2);
    expect(health.activeLobbies).toBe(1);
    expect(health.activeRooms).toBe(0);
    expect(health.queuedPlayers).toBe(0);
  });
});
