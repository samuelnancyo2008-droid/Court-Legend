import { describe, expect, it } from 'vitest';
import {
  awardPoint,
  createInitialScore,
  formatPointDisplay,
  recordServeFault,
  recordServeLet,
} from '@tennis/shared';

describe('Tennis-Regel-Engine', () => {
  it('zählt klassisch 0, 15, 30, 40, Einstand, Vorteil und Spielgewinn mit Aufschlagwechsel', () => {
    const score = createInitialScore('classic_short', 0);
    expect(formatPointDisplay(score)).toEqual(['0', '0']);
    expect(score.serveCourtSide).toBe('deuce');

    awardPoint(score, 0, 'Winner');
    expect(formatPointDisplay(score)).toEqual(['15', '0']);
    expect(score.serveCourtSide).toBe('ad');

    awardPoint(score, 0, 'Winner');
    expect(formatPointDisplay(score)).toEqual(['30', '0']);
    expect(score.serveCourtSide).toBe('deuce');

    awardPoint(score, 0, 'Winner');
    expect(formatPointDisplay(score)).toEqual(['40', '0']);

    // Gegner holt auf Einstand (40:40) auf
    awardPoint(score, 1, 'Winner');
    awardPoint(score, 1, 'Winner');
    awardPoint(score, 1, 'Winner');
    expect(formatPointDisplay(score)).toEqual(['40', '40']);
    expect(score.lastCallout).toContain('EINSTAND');

    // Vorteil Spieler 0
    awardPoint(score, 0, 'Winner');
    expect(formatPointDisplay(score)).toEqual(['AD', '40']);

    // Spielgewinn Spieler 0 -> Aufschlag wechselt zu Spieler 1
    const res = awardPoint(score, 0, 'Ass', { isAce: true });
    expect(res.gameWon).toBe(true);
    expect(score.games).toEqual([1, 0]);
    expect(score.points).toEqual([0, 0]);
    expect(score.server).toBe(1);
    expect(score.stats[0].aces).toBe(1);
  });

  it('behandelt 1. Fehler, Netz-Let und Doppelfehler korrekt', () => {
    const score = createInitialScore('classic_short', 0);
    expect(score.serveNumber).toBe(1);

    // Netz-Let behält 1. Aufschlag
    recordServeLet(score);
    expect(score.serveNumber).toBe(1);

    // 1. Aufschlagfehler -> 2. Aufschlag
    const f1 = recordServeFault(score);
    expect(f1.isDoubleFault).toBe(false);
    expect(score.serveNumber).toBe(2);

    // 2. Aufschlagfehler -> Doppelfehler -> Punkt für Returnspieler
    const f2 = recordServeFault(score);
    expect(f2.isDoubleFault).toBe(true);
    expect(score.points).toEqual([0, 1]);
    expect(score.serveNumber).toBe(1);
    expect(score.stats[0].doubleFaults).toBe(1);
  });

  it('löst im Kurzsatz bei 3:3 einen Tie-Break bis 7 mit 2 Punkten Vorsprung aus', () => {
    const score = createInitialScore('classic_short', 0);
    const winGame = (winner: 0 | 1) => {
      for (let i = 0; i < 4; i++) awardPoint(score, winner, 'Winner');
    };

    winGame(0);
    winGame(1);
    winGame(0);
    winGame(1);
    winGame(0);
    winGame(1);

    expect(score.games).toEqual([3, 3]);
    expect(score.isTieBreak).toBe(true);

    // 6:6 im Tie-Break -> noch kein Matchgewinn
    for (let i = 0; i < 6; i++) {
      awardPoint(score, 0, 'Punkt');
      awardPoint(score, 1, 'Punkt');
    }
    expect(score.matchWinner).toBeNull();

    // 7:6 -> noch kein 2-Punkte-Vorsprung
    awardPoint(score, 0, 'Punkt');
    expect(score.matchWinner).toBeNull();

    // 8:6 -> Match gewonnen!
    const final = awardPoint(score, 0, 'Winner');
    expect(final.matchWon).toBe(true);
    expect(score.matchWinner).toBe(0);
    expect(score.sets).toEqual([1, 0]);
  });

  it('unterstützt den schnellen Mobile-Modus "First to 7 Points" inkl. Aufschlagwechsel', () => {
    const score = createInitialScore('first_to_7', 0);
    expect(score.server).toBe(0);

    // Nach 1. Punkt wechselt Aufschlag zu Spieler 1
    awardPoint(score, 0, 'Winner');
    expect(score.server).toBe(1);

    // Nach 2. Punkt bleibt Spieler 1 (2 Aufschläge pro Block)
    awardPoint(score, 0, 'Winner');
    expect(score.server).toBe(1);

    // Nach 3. Punkt wechselt Aufschlag zurück zu Spieler 0
    awardPoint(score, 0, 'Winner');
    expect(score.server).toBe(0);

    for (let i = 0; i < 4; i++) awardPoint(score, 0, 'Winner');
    expect(score.matchWinner).toBe(0);
    expect(score.points).toEqual([7, 0]);
  });
});
