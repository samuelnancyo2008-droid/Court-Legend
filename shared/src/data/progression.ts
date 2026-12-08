import type { DifficultyLevel } from '../types.js';
import { LOCATIONS } from './locations.js';
import { PLAYER_ROSTER } from './players.js';

export interface CareerProgressStats {
  totalWins: number;
  endlessBestStreak: number;
  tournamentTrophies: number;
}

export interface UnlockStatus {
  unlocked: boolean;
  requirementLabel: string;
  progressLabel: string;
  progressRatio: number; // 0..1
}

interface UnlockRule {
  wins?: number;
  streak?: number;
  trophies?: number;
}

/**
 * Strenge Langzeit-Freischalt-Progression (ohne Demo-Schalter):
 * - Start-Pool (sofort frei): 4 aktive Profis + 4 reale Stadion-Vorbilder
 * - Übrige Profis, alle 6 Tennis-Legenden & alle 4 kreativen Locations erfordern echte Karriere-Meilensteine!
 */
export const STARTER_PLAYER_IDS = new Set([
  'carlos_valera',
  'jannik_brenner',
  'novak_dravic',
  'iga_kowalska',
]);

export const STARTER_LOCATION_IDS = new Set([
  'paris_clay',
  'london_grass',
  'melbourne_hard',
  'newyork_night',
]);

export const PLAYER_UNLOCK_RULES: Record<string, UnlockRule> = {
  aryna_volkov: { wins: 3 },
  ben_calder: { streak: 3 },
  bjorn_lindqvist: { wins: 5 },
  pete_hargrove: { trophies: 1 },
  serena_vance: { streak: 5 },
  steffi_berger: { wins: 7 },
  rafael_soler: { trophies: 2 },
  roger_valmont: { wins: 10, streak: 8, trophies: 3 },
};

export const LOCATION_UNLOCK_RULES: Record<string, UnlockRule> = {
  maldives_beach: { wins: 4 },
  swiss_alps: { streak: 4 },
  tokyo_rooftop: { trophies: 1 },
  neo_cyber_arena: { wins: 8, streak: 6 },
};

function evaluateRule(rule: UnlockRule | undefined, stats: CareerProgressStats): UnlockStatus {
  if (!rule) {
    return {
      unlocked: true,
      requirementLabel: 'FREI',
      progressLabel: 'FREI',
      progressRatio: 1,
    };
  }

  const checks: Array<{ met: boolean; label: string; progress: string; ratio: number }> = [];

  if (rule.wins !== undefined) {
    const cur = Math.min(stats.totalWins, rule.wins);
    checks.push({
      met: stats.totalWins >= rule.wins,
      label: `${rule.wins} SIEGE`,
      progress: `SIEGE ${cur} / ${rule.wins}`,
      ratio: cur / rule.wins,
    });
  }
  if (rule.streak !== undefined) {
    const cur = Math.min(stats.endlessBestStreak, rule.streak);
    checks.push({
      met: stats.endlessBestStreak >= rule.streak,
      label: `STREAK ${rule.streak}`,
      progress: `STREAK ${cur} / ${rule.streak}`,
      ratio: cur / rule.streak,
    });
  }
  if (rule.trophies !== undefined) {
    const cur = Math.min(stats.tournamentTrophies, rule.trophies);
    checks.push({
      met: stats.tournamentTrophies >= rule.trophies,
      label: `${rule.trophies} POKAL${rule.trophies > 1 ? 'E' : ''}`,
      progress: `POKALE ${cur} / ${rule.trophies}`,
      ratio: cur / rule.trophies,
    });
  }

  const unlocked = checks.some((c) => c.met);
  // Fortschritt anhand der am weitesten fortgeschrittenen Bedingung (ODER-Logik bei Mehrfachpfad)
  const best = checks.reduce((a, b) => (b.ratio > a.ratio ? b : a), checks[0]);

  return {
    unlocked,
    requirementLabel: checks.map((c) => c.label).join(' · '),
    progressLabel: unlocked ? 'FREIGESCHALTET' : best.progress,
    progressRatio: unlocked ? 1 : Math.max(0, Math.min(1, best.ratio)),
  };
}

export function getPlayerUnlockStatus(playerId: string, stats: CareerProgressStats): UnlockStatus {
  if (STARTER_PLAYER_IDS.has(playerId)) {
    return { unlocked: true, requirementLabel: 'START', progressLabel: 'FREI', progressRatio: 1 };
  }
  return evaluateRule(PLAYER_UNLOCK_RULES[playerId], stats);
}

export function getLocationUnlockStatus(locationId: string, stats: CareerProgressStats): UnlockStatus {
  if (STARTER_LOCATION_IDS.has(locationId)) {
    return { unlocked: true, requirementLabel: 'START', progressLabel: 'FREI', progressRatio: 1 };
  }
  return evaluateRule(LOCATION_UNLOCK_RULES[locationId], stats);
}

/**
 * Ermittelt alle Spieler & Plätze, die durch das gerade abgeschlossene Match neu freigeschaltet wurden.
 */
export function getNewlyUnlockedItems(
  before: CareerProgressStats,
  after: CareerProgressStats
): Array<{ kind: 'player' | 'location'; id: string; name: string }> {
  const unlocked: Array<{ kind: 'player' | 'location'; id: string; name: string }> = [];

  for (const p of PLAYER_ROSTER) {
    const was = getPlayerUnlockStatus(p.id, before).unlocked;
    const now = getPlayerUnlockStatus(p.id, after).unlocked;
    if (!was && now) {
      unlocked.push({ kind: 'player', id: p.id, name: p.name });
    }
  }

  for (const loc of LOCATIONS) {
    const was = getLocationUnlockStatus(loc.id, before).unlocked;
    const now = getLocationUnlockStatus(loc.id, after).unlocked;
    if (!was && now) {
      unlocked.push({ kind: 'location', id: loc.id, name: loc.name });
    }
  }

  return unlocked;
}

export interface EndlessRoundSetup {
  round: number;
  difficulty: DifficultyLevel;
  opponentId: string;
  locationId: string;
}

/**
 * Eskalierende Gegner- & Stadion-Rotation für den „King of the Court“-Endlos-Modus.
 * Runde 1 Amateur -> Runde 2–3 Profi -> Runde 4–5 Weltklasse -> ab Runde 6 Legende!
 */
export function getEndlessRoundSetup(currentStreak: number, playerSelfId: string): EndlessRoundSetup {
  const round = currentStreak + 1;
  let difficulty: DifficultyLevel = 'amateur';
  if (round >= 6) difficulty = 'legend';
  else if (round >= 4) difficulty = 'world_class';
  else if (round >= 2) difficulty = 'pro';

  // Frühe Runden nutzen aktive Profis, ab Runde 4 treten verstärkt Tennis-Legenden an
  const pros = PLAYER_ROSTER.filter((p) => p.category === 'pro' && p.id !== playerSelfId);
  const legends = PLAYER_ROSTER.filter((p) => p.category === 'legend' && p.id !== playerSelfId);
  const pool = round >= 4 ? (legends.length > 0 ? legends : pros) : (pros.length > 0 ? pros : legends);
  const opponent = pool[(round - 1) % pool.length] ?? PLAYER_ROSTER[0];
  const location = LOCATIONS[(round - 1) % LOCATIONS.length];

  return {
    round,
    difficulty,
    opponentId: opponent.id,
    locationId: location.id,
  };
}
