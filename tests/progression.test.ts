import { describe, expect, it } from 'vitest';
import {
  LOCATIONS,
  PLAYER_ROSTER,
  getEndlessRoundSetup,
  getLocationUnlockStatus,
  getNewlyUnlockedItems,
  getPlayerUnlockStatus,
  type CareerProgressStats,
} from '@tennis/shared';

describe('Karriere-Freischaltungen & Endlos-Modus', () => {
  it('schaltet zum Start exakt 4 aktive Profis und 4 reale Stadien frei, während Legenden & kreative Plätze gesperrt sind', () => {
    const fresh: CareerProgressStats = {
      totalWins: 0,
      endlessBestStreak: 0,
      tournamentTrophies: 0,
    };

    const unlockedPlayers = PLAYER_ROSTER.filter((p) => getPlayerUnlockStatus(p.id, fresh).unlocked);
    const unlockedLocations = LOCATIONS.filter((l) => getLocationUnlockStatus(l.id, fresh).unlocked);

    expect(unlockedPlayers).toHaveLength(4);
    expect(unlockedPlayers.every((p) => p.category === 'pro')).toBe(true);
    expect(unlockedLocations).toHaveLength(4);
    expect(unlockedLocations.every((l) => l.category === 'real')).toBe(true);

    // Legenden und kreative Plätze sind gesperrt und zeigen Fortschritt
    const valmont = getPlayerUnlockStatus('roger_valmont', fresh);
    expect(valmont.unlocked).toBe(false);
    expect(valmont.progressRatio).toBe(0);

    const cyber = getLocationUnlockStatus('neo_cyber_arena', fresh);
    expect(cyber.unlocked).toBe(false);
  });

  it('schaltet Legenden & kreative Locations bei strengen Karriere-Meilensteinen frei', () => {
    const before: CareerProgressStats = { totalWins: 2, endlessBestStreak: 2, tournamentTrophies: 0 };
    const afterWin3: CareerProgressStats = { totalWins: 3, endlessBestStreak: 3, tournamentTrophies: 0 };

    const newly = getNewlyUnlockedItems(before, afterWin3);
    const ids = newly.map((n) => n.id);
    expect(ids).toContain('aryna_volkov'); // 3 Siege
    expect(ids).toContain('ben_calder'); // Streak 3

    // 1 Turnier-Pokal schaltet Pete Hargrove & Tokyo Rooftop frei
    const afterTrophy: CareerProgressStats = { totalWins: 3, endlessBestStreak: 3, tournamentTrophies: 1 };
    expect(getPlayerUnlockStatus('pete_hargrove', afterTrophy).unlocked).toBe(true);
    expect(getLocationUnlockStatus('tokyo_rooftop', afterTrophy).unlocked).toBe(true);

    // Roger Valmont erst bei 10 Siegen / Streak 8 / 3 Pokalen
    expect(getPlayerUnlockStatus('roger_valmont', afterTrophy).unlocked).toBe(false);
    expect(
      getPlayerUnlockStatus('roger_valmont', { totalWins: 10, endlessBestStreak: 0, tournamentTrophies: 0 }).unlocked
    ).toBe(true);
  });

  it('eskaliert den Endlos-Modus sauber von Amateur über Profi & Weltklasse bis Legende', () => {
    const r1 = getEndlessRoundSetup(0, 'carlos_valera');
    const r2 = getEndlessRoundSetup(1, 'carlos_valera');
    const r4 = getEndlessRoundSetup(3, 'carlos_valera');
    const r6 = getEndlessRoundSetup(5, 'carlos_valera');

    expect(r1.difficulty).toBe('amateur');
    expect(r2.difficulty).toBe('pro');
    expect(r4.difficulty).toBe('world_class');
    expect(r6.difficulty).toBe('legend');
    expect(r1.opponentId).not.toBe('carlos_valera');
  });
});
