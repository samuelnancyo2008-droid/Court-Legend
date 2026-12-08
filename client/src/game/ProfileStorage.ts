import {
  LOCATIONS,
  NETWORK,
  PLAYER_ROSTER,
  getLocationUnlockStatus,
  getPlayerUnlockStatus,
  type CareerProgressStats,
  type DifficultyLevel,
  type ScoringFormat,
} from '@tennis/shared';
import type { GraphicsQuality } from '../engine/SceneManager.js';
import type { AudioSettings } from '../audio/AudioManager.js';

export type OrientationPreference = 'auto' | 'portrait' | 'landscape';

export interface TournamentMatchNode {
  round: 1 | 2 | 3;
  roundLabel: string;
  opponentId: string;
  locationId: string;
  difficulty: DifficultyLevel;
  completed: boolean;
  won: boolean;
}

export interface TournamentState {
  active: boolean;
  currentRound: 1 | 2 | 3;
  champion: boolean;
  trophiesWon: number;
  matches: TournamentMatchNode[];
}

export interface LocalUserProfile {
  playerId: string;
  displayName: string;
  selectedPlayerId: string;
  selectedOpponentId: string;
  selectedLocationId: string;
  difficulty: DifficultyLevel;
  scoringFormat: ScoringFormat;
  elo: number;
  trophies: number;
  offlineWins: number;
  offlineLosses: number;
  onlineWins: number;
  onlineLosses: number;
  endlessCurrentStreak: number;
  endlessBestStreak: number;
  orientation: OrientationPreference;
  graphicsQuality: GraphicsQuality;
  serverUrl: string;
  audio: AudioSettings;
  tournament: TournamentState;
}

const STORAGE_KEY = 'court_legends_3d_profile_v1';

export function getCareerStats(profile: LocalUserProfile): CareerProgressStats {
  return {
    totalWins: profile.offlineWins + profile.onlineWins,
    endlessBestStreak: profile.endlessBestStreak,
    tournamentTrophies: profile.tournament.trophiesWon,
  };
}

export function createFreshTournament(playerId: string, existingTrophies = 0): TournamentState {
  const pool = PLAYER_ROSTER.filter((p) => p.id !== playerId);
  const pick = (idx: number) => pool[idx % pool.length].id;

  return {
    active: true,
    currentRound: 1,
    champion: false,
    trophiesWon: existingTrophies,
    matches: [
      {
        round: 1,
        roundLabel: 'Viertelfinale',
        opponentId: pick(2),
        locationId: LOCATIONS[0].id, // Paris Sand
        difficulty: 'amateur',
        completed: false,
        won: false,
      },
      {
        round: 2,
        roundLabel: 'Halbfinale',
        opponentId: pick(5),
        locationId: LOCATIONS[1].id, // London Rasen
        difficulty: 'pro',
        completed: false,
        won: false,
      },
      {
        round: 3,
        roundLabel: 'Grand Finale',
        opponentId: pick(6), // Legende als Finale!
        locationId: LOCATIONS[3].id, // New York Night
        difficulty: 'world_class',
        completed: false,
        won: false,
      },
    ],
  };
}

export class ProfileStorage {
  public static load(): LocalUserProfile {
    const fallbackId = `plr_${Math.random().toString(36).slice(2, 10)}`;
    const defaults: LocalUserProfile = {
      playerId: fallbackId,
      displayName: 'Champion',
      selectedPlayerId: PLAYER_ROSTER[0].id, // Carlos Valera (Starter)
      selectedOpponentId: PLAYER_ROSTER[2].id, // Novak Dravic
      selectedLocationId: LOCATIONS[0].id, // Paris Terre Battue (Starter)
      difficulty: 'pro',
      scoringFormat: 'classic_short',
      elo: NETWORK.DEFAULT_ELO,
      trophies: 100,
      offlineWins: 0,
      offlineLosses: 0,
      onlineWins: 0,
      onlineLosses: 0,
      endlessCurrentStreak: 0,
      endlessBestStreak: 0,
      orientation: 'portrait',
      graphicsQuality: 'medium',
      serverUrl: '',
      audio: {
        sfxEnabled: true,
        crowdEnabled: true,
        umpireVoiceEnabled: true,
        hapticsEnabled: true,
        volume: 0.78,
      },
      tournament: createFreshTournament(PLAYER_ROSTER[0].id, 0),
    };

    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw) as Partial<LocalUserProfile>;
      const merged: LocalUserProfile = {
        ...defaults,
        ...parsed,
        audio: { ...defaults.audio, ...(parsed.audio ?? {}) },
        tournament:
          parsed.tournament?.matches?.length === 3 ? parsed.tournament : defaults.tournament,
      };

      // Strenge Freischaltung durchsetzen: Falls gespeicherter Spieler/Platz noch gesperrt ist -> Starter setzen
      const stats = getCareerStats(merged);
      if (!getPlayerUnlockStatus(merged.selectedPlayerId, stats).unlocked) {
        merged.selectedPlayerId = PLAYER_ROSTER[0].id;
      }
      if (!getLocationUnlockStatus(merged.selectedLocationId, stats).unlocked) {
        merged.selectedLocationId = LOCATIONS[0].id;
      }
      return merged;
    } catch {
      return defaults;
    }
  }

  public static save(profile: LocalUserProfile): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
    } catch {
      // Speicher voll / Privatmodus
    }
  }
}
