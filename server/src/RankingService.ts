import fs from 'node:fs';
import path from 'node:path';
import { NETWORK, type LeaderboardEntry } from '@tennis/shared';

interface StoredPlayerRecord {
  playerId: string;
  displayName: string;
  elo: number;
  trophies: number;
  wins: number;
  losses: number;
}

const DEFAULT_SEED_PLAYERS: StoredPlayerRecord[] = [
  { playerId: 'seed_1', displayName: 'AceHunter_DE', elo: 1485, trophies: 620, wins: 31, losses: 11 },
  { playerId: 'seed_2', displayName: 'TopspinKing', elo: 1360, trophies: 495, wins: 24, losses: 13 },
  { playerId: 'seed_3', displayName: 'VolleyQueen', elo: 1245, trophies: 380, wins: 19, losses: 12 },
  { playerId: 'seed_4', displayName: 'SandplatzPro', elo: 1120, trophies: 240, wins: 13, losses: 10 },
  { playerId: 'seed_5', displayName: 'NetRusher99', elo: 1040, trophies: 150, wins: 8, losses: 7 },
];

export function getLeagueForElo(elo: number): LeaderboardEntry['league'] {
  if (elo >= 1850) return 'Champion';
  if (elo >= 1550) return 'Platin';
  if (elo >= 1300) return 'Gold';
  if (elo >= 1100) return 'Silber';
  return 'Bronze';
}

export class RankingService {
  private records = new Map<string, StoredPlayerRecord>();
  private persistPath: string | null;

  constructor(persistPath?: string | null) {
    this.persistPath = persistPath ?? null;
    this.load();
  }

  private load(): void {
    if (this.persistPath && fs.existsSync(this.persistPath)) {
      try {
        const raw = fs.readFileSync(this.persistPath, 'utf-8');
        const parsed = JSON.parse(raw) as StoredPlayerRecord[];
        for (const rec of parsed) {
          this.records.set(rec.playerId, rec);
        }
        return;
      } catch {
        // Fallback auf Seed-Daten bei beschädigter Datei
      }
    }
    for (const seed of DEFAULT_SEED_PLAYERS) {
      this.records.set(seed.playerId, { ...seed });
    }
  }

  private save(): void {
    if (!this.persistPath) return;
    try {
      const dir = path.dirname(this.persistPath);
      fs.mkdirSync(dir, { recursive: true });
      const data = Array.from(this.records.values());
      fs.writeFileSync(this.persistPath, JSON.stringify(data, null, 2), 'utf-8');
    } catch {
      // Schreibfehler im Prototyp nicht fatal machen
    }
  }

  public getOrCreatePlayer(playerId: string, displayName: string): LeaderboardEntry {
    let rec = this.records.get(playerId);
    if (!rec) {
      rec = {
        playerId,
        displayName,
        elo: NETWORK.DEFAULT_ELO,
        trophies: 100,
        wins: 0,
        losses: 0,
      };
      this.records.set(playerId, rec);
      this.save();
    } else if (displayName && rec.displayName !== displayName) {
      rec.displayName = displayName;
      this.save();
    }
    return this.toEntry(rec);
  }

  /**
   * Berechnet ELO- und Trophäen-Änderungen nach einem abgeschlossenen 1v1-Online-Match.
   */
  public recordMatchResult(
    winnerId: string,
    winnerName: string,
    loserId: string,
    loserName: string
  ): {
    winner: LeaderboardEntry;
    loser: LeaderboardEntry;
    winnerEloDelta: number;
    loserEloDelta: number;
    winnerTrophyDelta: number;
    loserTrophyDelta: number;
  } {
    const w = this.getRecord(winnerId, winnerName);
    const l = this.getRecord(loserId, loserName);

    const kFactor = 32;
    const expectedW = 1 / (1 + Math.pow(10, (l.elo - w.elo) / 400));
    const expectedL = 1 - expectedW;

    const winnerEloDelta = Math.max(8, Math.round(kFactor * (1 - expectedW)));
    const loserEloDelta = Math.min(-6, Math.round(kFactor * (0 - expectedL)));

    const winnerTrophyDelta = 28;
    const loserTrophyDelta = -Math.min(14, l.trophies);

    w.elo += winnerEloDelta;
    w.trophies += winnerTrophyDelta;
    w.wins += 1;

    l.elo = Math.max(600, l.elo + loserEloDelta);
    l.trophies = Math.max(0, l.trophies + loserTrophyDelta);
    l.losses += 1;

    this.save();

    return {
      winner: this.toEntry(w),
      loser: this.toEntry(l),
      winnerEloDelta,
      loserEloDelta,
      winnerTrophyDelta,
      loserTrophyDelta,
    };
  }

  public getLeaderboard(limit = 20): LeaderboardEntry[] {
    return Array.from(this.records.values())
      .sort((a, b) => b.elo - a.elo || b.trophies - a.trophies)
      .slice(0, limit)
      .map((r) => this.toEntry(r));
  }

  private getRecord(playerId: string, displayName: string): StoredPlayerRecord {
    let rec = this.records.get(playerId);
    if (!rec) {
      rec = {
        playerId,
        displayName,
        elo: NETWORK.DEFAULT_ELO,
        trophies: 100,
        wins: 0,
        losses: 0,
      };
      this.records.set(playerId, rec);
    } else if (displayName) {
      rec.displayName = displayName;
    }
    return rec;
  }

  private toEntry(rec: StoredPlayerRecord): LeaderboardEntry {
    return {
      ...rec,
      league: getLeagueForElo(rec.elo),
    };
  }
}
