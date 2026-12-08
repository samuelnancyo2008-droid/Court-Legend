import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';
import {
  LOCATIONS,
  NETWORK,
  PLAYER_ROSTER,
  type MoveCommand,
  type ScoringFormat,
  type ShotCommand,
} from '@tennis/shared';
import { RankingService } from './RankingService.js';
import { MatchmakingService } from './MatchmakingService.js';

export interface TennisServerOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  persistRankings?: boolean;
  reconnectGraceMs?: number;
}

export interface RunningTennisServer {
  httpServer: http.Server;
  io: SocketIOServer;
  port: number;
  rankingService: RankingService;
  matchmaking: MatchmakingService;
  close: () => Promise<void>;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Erstellt und startet den authoritativen Express + Socket.io Tennis-Server.
 * Kapselt alle Endpoints sauber für Produktion und automatisierte Tests.
 */
export async function createTennisServer(
  options: TennisServerOptions = {}
): Promise<RunningTennisServer> {
  const app = express();
  app.set('trust proxy', 1);
  app.use(cors());
  app.use(express.json());

  const resolvedDataDir =
    options.dataDir ?? process.env.DATA_DIR ?? path.resolve(__dirname, '../data');
  const persistPath =
    options.persistRankings === false
      ? null
      : path.resolve(resolvedDataDir, 'rankings.json');

  const rankingService = new RankingService(persistPath);
  const startedAt = Date.now();

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST'],
    },
    transports: ['websocket', 'polling'],
    pingInterval: 15000,
    pingTimeout: 20000,
  });

  const matchmaking = new MatchmakingService(io, rankingService, options.reconnectGraceMs);

  // REST-API Endpoints
  app.get('/api/health', (_req, res) => {
    const stats = matchmaking.getRuntimeStats();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      status: 'ok',
      game: 'Court Legends 3D',
      timestamp: Date.now(),
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      activeConnections: io.engine.clientsCount,
      ...stats,
    });
  });

  app.get('/api/leaderboard', (_req, res) => {
    res.json({ entries: rankingService.getLeaderboard(25) });
  });

  app.get('/api/roster', (_req, res) => {
    res.json({ players: PLAYER_ROSTER });
  });

  app.get('/api/locations', (_req, res) => {
    res.json({ locations: LOCATIONS });
  });

  // Gebautes Frontend ausliefern (Single-Origin für Web, PWA & Online-Multiplayer)
  const clientDist = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(clientDist)) {
    app.use(
      express.static(clientDist, {
        setHeaders: (res, filePath) => {
          const normalized = filePath.replace(/\\/g, '/');
          if (normalized.endsWith('/index.html') || normalized.endsWith('/sw.js')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (normalized.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=86400');
          }
        },
      })
    );

    const indexHtmlPath = path.join(clientDist, 'index.html');
    if (fs.existsSync(indexHtmlPath)) {
      app.get('/{*splat}', (req, res, next) => {
        if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
          return next();
        }
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(indexHtmlPath);
      });
    }
  }

  io.on('connection', (socket) => {
    // RTT / Ping-Messung
    socket.on('net:ping', (clientTime: number, ack?: (resp: { clientTime: number; serverTime: number }) => void) => {
      if (typeof ack === 'function') {
        ack({ clientTime, serverTime: Date.now() });
      }
    });

    // Profil-Abfrage (ELO & Rang)
    socket.on(
      'profile:sync',
      (
        payload: { playerId: string; displayName: string },
        ack?: (res: { profile: ReturnType<RankingService['getOrCreatePlayer']>; leaderboard: ReturnType<RankingService['getLeaderboard']> }) => void
      ) => {
        const profile = rankingService.getOrCreatePlayer(payload.playerId, payload.displayName);
        if (typeof ack === 'function') {
          ack({ profile, leaderboard: rankingService.getLeaderboard(20) });
        }
      }
    );

    // Schnelles Matchmaking
    socket.on(
      'matchmaking:join',
      (payload: {
        playerId: string;
        displayName: string;
        profileId: string;
        locationId?: string;
        format?: ScoringFormat;
      }) => {
        matchmaking.joinQuickMatch(socket, payload);
      }
    );

    socket.on('matchmaking:cancel', () => {
      matchmaking.leaveQueue(socket.id);
      socket.emit('matchmaking:cancelled');
    });

    // Private Lobbys per Raum-Code
    socket.on(
      'lobby:create',
      (
        payload: {
          playerId: string;
          displayName: string;
          profileId: string;
          locationId: string;
          format: ScoringFormat;
        },
        ack?: (res: { ok: boolean; state: ReturnType<MatchmakingService['createPrivateLobby']> }) => void
      ) => {
        const state = matchmaking.createPrivateLobby(socket, payload);
        if (typeof ack === 'function') ack({ ok: true, state });
      }
    );

    socket.on(
      'lobby:join',
      (
        payload: {
          roomCode: string;
          playerId: string;
          displayName: string;
          profileId: string;
        },
        ack?: (res: ReturnType<MatchmakingService['joinPrivateLobby']>) => void
      ) => {
        const res = matchmaking.joinPrivateLobby(socket, payload);
        if (typeof ack === 'function') ack(res);
      }
    );

    socket.on(
      'lobby:update',
      (patch: { locationId?: string; format?: ScoringFormat; profileId?: string; ready?: boolean }) => {
        matchmaking.updateLobby(socket.id, patch);
      }
    );

    socket.on('lobby:start', (ack?: (res: { ok: boolean; error?: string }) => void) => {
      const res = matchmaking.startPrivateLobby(socket.id);
      if (typeof ack === 'function') ack(res);
    });

    socket.on('lobby:leave', () => {
      matchmaking.leaveLobby(socket.id);
    });

    // In-Game Synchronisation
    socket.on('input:move', (cmd: Omit<MoveCommand, 'playerIndex'>) => {
      matchmaking.getRoomForSocket(socket.id)?.handleMove(socket.id, cmd);
    });

    socket.on('input:serve_toss', () => {
      matchmaking.getRoomForSocket(socket.id)?.handleServeToss(socket.id);
    });

    socket.on('input:shot', (cmd: Omit<ShotCommand, 'playerIndex'>) => {
      matchmaking.getRoomForSocket(socket.id)?.handleShot(socket.id, cmd);
    });

    socket.on('match:forfeit', () => {
      matchmaking.getRoomForSocket(socket.id)?.handleForfeit(socket.id);
    });

    // Wiederverbindung nach Verbindungsabbruch
    socket.on('match:reconnect', (payload: { sessionToken: string }, ack?: (res: { ok: boolean }) => void) => {
      const ok = matchmaking.tryReconnect(socket, payload.sessionToken);
      if (typeof ack === 'function') ack({ ok });
    });

    socket.on('disconnect', () => {
      matchmaking.handleSocketDisconnect(socket.id);
    });
  });

  const requestedPort = options.port ?? Number(process.env.PORT ?? NETWORK.DEFAULT_PORT);
  const listenHost = options.host ?? process.env.HOST ?? '0.0.0.0';
  await new Promise<void>((resolve) => {
    httpServer.listen(requestedPort, listenHost, () => resolve());
  });

  const addr = httpServer.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;

  return {
    httpServer,
    io,
    port: actualPort,
    rankingService,
    matchmaking,
    close: async () => {
      matchmaking.dispose();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      if (httpServer.listening) {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    },
  };
}
