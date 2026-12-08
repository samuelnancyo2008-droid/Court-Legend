import type { MatchStats, PlayerIndex, ScoreState, ScoringFormat } from '../types.js';

function createEmptyStats(): MatchStats {
  return {
    aces: 0,
    doubleFaults: 0,
    winners: 0,
    unforcedErrors: 0,
    netPointsWon: 0,
    netApproaches: 0,
    maxServeKmh: 0,
    longestRally: 0,
  };
}

export function createInitialScore(
  format: ScoringFormat = 'classic_short',
  initialServer: PlayerIndex = 0
): ScoreState {
  return {
    format,
    server: initialServer,
    serveNumber: 1,
    serveCourtSide: 'deuce',
    points: [0, 0],
    games: [0, 0],
    sets: [0, 0],
    isTieBreak: format === 'first_to_7',
    tieBreakStartServer: initialServer,
    matchWinner: null,
    lastPointReason: '',
    lastCallout: 'SPIELBEREIT',
    stats: [createEmptyStats(), createEmptyStats()],
  };
}

export function getGamesPerSet(format: ScoringFormat): number {
  if (format === 'classic_full') return 6;
  if (format === 'classic_short') return 3;
  return 1;
}

/**
 * Berechnet den nächsten Aufschlag-Status nach einem Punkt im Tie-Break oder First-to-7.
 * Im Tennis schlägt der Startspieler 1x auf, danach wechselt der Aufschlag alle 2 Punkte.
 */
function updateTieBreakServer(score: ScoreState): void {
  const totalPoints = score.points[0] + score.points[1];
  if (totalPoints === 0) {
    score.server = score.tieBreakStartServer;
  } else {
    const blocks = Math.floor((totalPoints + 1) / 2);
    score.server = (blocks % 2 === 1
      ? (1 - score.tieBreakStartServer)
      : score.tieBreakStartServer) as PlayerIndex;
  }
  score.serveCourtSide = totalPoints % 2 === 0 ? 'deuce' : 'ad';
}

export interface PointAwardOptions {
  isAce?: boolean;
  isWinner?: boolean;
  isUnforcedError?: boolean;
  isNetPoint?: boolean;
  rallyLength?: number;
  callout?: string;
}

/**
 * Vergibt einen Punkt gemäß offiziellen Tennis-Regeln (0-15-30-40, Einstand, Vorteil,
 * Tie-Break) oder im schnellen Mobile-Modus ("First to 7 Points").
 */
export function awardPoint(
  score: ScoreState,
  winner: PlayerIndex,
  reason: string,
  options: PointAwardOptions = {}
): { gameWon: boolean; setWon: boolean; matchWon: boolean } {
  if (score.matchWinner !== null) {
    return { gameWon: false, setWon: false, matchWon: true };
  }

  const loser: PlayerIndex = (1 - winner) as PlayerIndex;
  score.serveNumber = 1;
  score.lastPointReason = reason;

  // Statistiken aktualisieren
  if (options.isAce) score.stats[winner].aces += 1;
  if (options.isWinner) score.stats[winner].winners += 1;
  if (options.isUnforcedError) score.stats[loser].unforcedErrors += 1;
  if (options.isNetPoint) score.stats[winner].netPointsWon += 1;
  if (options.rallyLength && options.rallyLength > score.stats[0].longestRally) {
    score.stats[0].longestRally = options.rallyLength;
    score.stats[1].longestRally = options.rallyLength;
  }

  score.points[winner] += 1;
  const pW = score.points[winner];
  const pL = score.points[loser];

  // Fall 1: Schneller Mobile-Modus ("First to 7 Points" mit 2 Punkten Vorsprung)
  if (score.format === 'first_to_7') {
    if (pW >= 7 && pW - pL >= 2) {
      score.sets[winner] = 1;
      score.matchWinner = winner;
      score.lastCallout = options.callout ?? 'SPIEL, SATZ & SIEG!';
      return { gameWon: true, setWon: true, matchWon: true };
    }
    updateTieBreakServer(score);
    if (pW >= 6 && pW - pL >= 1) {
      score.lastCallout = options.callout ?? 'MATCHBALL!';
    } else {
      score.lastCallout = options.callout ?? `${score.points[0]} : ${score.points[1]}`;
    }
    return { gameWon: false, setWon: false, matchWon: false };
  }

  // Fall 2: Klassischer Tie-Break am Satzende
  if (score.isTieBreak) {
    if (pW >= 7 && pW - pL >= 2) {
      score.games[winner] += 1;
      score.sets[winner] += 1;
      score.points = [0, 0];
      score.isTieBreak = false;
      score.matchWinner = winner;
      score.lastCallout = 'TIE-BREAK & MATCH!';
      return { gameWon: true, setWon: true, matchWon: true };
    }
    updateTieBreakServer(score);
    score.lastCallout =
      options.callout ?? (pW >= 6 && pW > pL ? 'MATCHBALL!' : `TIE-BREAK ${score.points[0]}-${score.points[1]}`);
    return { gameWon: false, setWon: false, matchWon: false };
  }

  // Fall 3: Reguläres Tennis-Spiel (0, 15, 30, 40, Einstand, Vorteil)
  const gameWon = pW >= 4 && pW - pL >= 2;
  if (gameWon) {
    score.games[winner] += 1;
    score.points = [0, 0];
    score.serveCourtSide = 'deuce';
    score.server = (1 - score.server) as PlayerIndex;

    const gamesTarget = getGamesPerSet(score.format);
    const gW = score.games[winner];
    const gL = score.games[loser];

    // Satz gewonnen (mind. gamesTarget Spiele und 2 Spiele Vorsprung)
    if (gW >= gamesTarget && gW - gL >= 2) {
      score.sets[winner] += 1;
      score.matchWinner = winner;
      score.lastCallout = 'SPIEL, SATZ & SIEG!';
      return { gameWon: true, setWon: true, matchWon: true };
    }

    // Tie-Break bei Gleichstand (3:3 im Kurzsatz oder 6:6 im Vollsatz)
    if (gW === gamesTarget && gL === gamesTarget) {
      score.isTieBreak = true;
      score.tieBreakStartServer = score.server;
      score.serveCourtSide = 'deuce';
      score.lastCallout = 'TIE-BREAK!';
      return { gameWon: true, setWon: false, matchWon: false };
    }

    score.lastCallout = options.callout ?? `SPIEL ${winner === 0 ? 'SPIELER 1' : 'SPIELER 2'}`;
    return { gameWon: true, setWon: false, matchWon: false };
  }

  // Spiel läuft weiter -> Aufschlagseite wechseln (gerade = Deuce, ungerade = Ad)
  const totalPts = score.points[0] + score.points[1];
  score.serveCourtSide = totalPts % 2 === 0 ? 'deuce' : 'ad';

  if (options.callout) {
    score.lastCallout = options.callout;
  } else if (score.points[0] >= 3 && score.points[1] >= 3) {
    if (score.points[0] === score.points[1]) {
      score.lastCallout = 'EINSTAND (DEUCE)';
    } else {
      score.lastCallout = score.points[0] > score.points[1] ? 'VORTEIL' : 'VORTEIL GEGNER';
    }
  } else {
    const [d0, d1] = formatPointDisplay(score);
    score.lastCallout = `${d0} : ${d1}`;
  }

  return { gameWon: false, setWon: false, matchWon: false };
}

/**
 * Verarbeitet einen Aufschlagfehler (1. Fehler -> 2. Aufschlag; 2. Fehler -> Doppelfehler).
 */
export function recordServeFault(score: ScoreState): {
  isDoubleFault: boolean;
  matchWon: boolean;
} {
  if (score.serveNumber === 1) {
    score.serveNumber = 2;
    score.lastPointReason = 'Aufschlagfehler';
    score.lastCallout = 'FEHLER · 2. AUFSCHLAG';
    return { isDoubleFault: false, matchWon: false };
  }

  const server = score.server;
  const receiver: PlayerIndex = (1 - server) as PlayerIndex;
  score.stats[server].doubleFaults += 1;
  const res = awardPoint(score, receiver, 'Doppelfehler', {
    isUnforcedError: true,
    callout: 'DOPPELFEHLER!',
  });
  return { isDoubleFault: true, matchWon: res.matchWon };
}

/**
 * Verarbeitet einen Netz-Let beim Aufschlag (Aufschlag wird ohne Fehler wiederholt).
 */
export function recordServeLet(score: ScoreState): void {
  score.lastPointReason = 'Netz-Let';
  score.lastCallout = 'NETZ · WIEDERHOLUNG';
}

/**
 * Formatiert die aktuelle Punktzahl für die TV-Anzeigetafel ("0", "15", "30", "40", "AD" oder Zahlen).
 */
export function formatPointDisplay(score: ScoreState): [string, string] {
  const [p0, p1] = score.points;
  if (score.format === 'first_to_7' || score.isTieBreak) {
    return [String(p0), String(p1)];
  }
  const labels = ['0', '15', '30', '40'];
  if (p0 >= 3 && p1 >= 3) {
    if (p0 === p1) return ['40', '40'];
    return p0 > p1 ? ['AD', '40'] : ['40', 'AD'];
  }
  return [labels[Math.min(3, p0)], labels[Math.min(3, p1)]];
}

/**
 * Gibt eine kompakte, menschlich lesbare Beschreibung des Spielformats zurück.
 */
export function getFormatLabel(format: ScoringFormat): string {
  switch (format) {
    case 'classic_short':
      return 'Klassisch (Kurzsatz bis 3)';
    case 'classic_full':
      return 'Klassisch (Satz bis 6)';
    case 'first_to_7':
      return 'Schnell (First to 7)';
  }
}
