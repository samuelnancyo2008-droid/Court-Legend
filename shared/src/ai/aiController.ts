import { COURT, PHYSICS } from '../constants.js';
import {
  clamp,
  getMaxOverheadReachY,
  getNetContactReach,
  predictBallLanding,
} from '../physics/ballPhysics.js';
import type {
  BallState,
  DifficultyLevel,
  MoveCommand,
  PlayerIndex,
  PlayerProfile,
  PlayerSimState,
  ScoreState,
  ShotCommand,
  ShotType,
  SurfacePhysics,
  TimingQuality,
} from '../types.js';

export interface DifficultyConfig {
  id: DifficultyLevel;
  label: string;
  description: string;
  reactionDelaySec: number;
  anticipation: number;      // 0..1 (wie früh KI zur exakten Landeposition läuft)
  accuracySpread: number;    // zusätzliche Zielstreuung in Metern
  unforcedErrorRate: number; // Wahrscheinlichkeit für unpräzisen Timing-Fehler
  speedScale: number;        // Reale Laufgeschwindigkeit-Skalierung (wird im Movement angewendet!)
  powerScale: number;        // Schlaghärte
  tacticalIQ: number;        // 0..1 (Passierschläge, Lobs gegen Netzspieler, Winkel & Bestrafung)
  reachMeters: number;       // Realistische Schläger-Reichweite der KI
}

export const DIFFICULTY_CONFIGS: Record<DifficultyLevel, DifficultyConfig> = {
  beginner: {
    id: 'beginner',
    label: 'Anfänger',
    description: 'Ruhige Ballwechsel, gut ausspielbar – ideal zum Einstieg.',
    reactionDelaySec: 0.40,
    anticipation: 0.42,
    accuracySpread: 1.15,
    unforcedErrorRate: 0.22,
    speedScale: 0.66,
    powerScale: 0.66,
    tacticalIQ: 0.28,
    reachMeters: 1.45,
  },
  amateur: {
    id: 'amateur',
    label: 'Amateur',
    description: 'Solide Grundschläge, klar besiegbar durch Winkelspiel und Druck.',
    reactionDelaySec: 0.26,
    anticipation: 0.64,
    accuracySpread: 0.72,
    unforcedErrorRate: 0.12,
    speedScale: 0.78,
    powerScale: 0.78,
    tacticalIQ: 0.54,
    reachMeters: 1.64,
  },
  pro: {
    id: 'pro',
    label: 'Profi',
    description: 'Fordernde Rallyes: bestraft kurze Bälle, verlangt clevere Kombinationen.',
    reactionDelaySec: 0.16,
    anticipation: 0.82,
    accuracySpread: 0.40,
    unforcedErrorRate: 0.06,
    speedScale: 0.88,
    powerScale: 0.90,
    tacticalIQ: 0.78,
    reachMeters: 1.80,
  },
  world_class: {
    id: 'world_class',
    label: 'Weltklasse',
    description: 'Harter Turniergegner – hohe Konstanz, scharfe Ecken und Druck-Aufschläge.',
    reactionDelaySec: 0.09,
    anticipation: 0.93,
    accuracySpread: 0.22,
    unforcedErrorRate: 0.03,
    speedScale: 0.96,
    powerScale: 0.97,
    tacticalIQ: 0.91,
    reachMeters: 1.94,
  },
  legend: {
    id: 'legend',
    label: 'Legende',
    description: 'Gnadenloser Elite-Endgegner: maximale Präzision, Tempo, Winkel & Wrong-Footing.',
    reactionDelaySec: 0.04,
    anticipation: 0.99,
    accuracySpread: 0.10,
    unforcedErrorRate: 0.012,
    speedScale: 1.02,
    powerScale: 1.03,
    tacticalIQ: 0.98,
    reachMeters: 2.04,
  },
};

export interface AIUpdateInput {
  dt: number;
  aiIndex: PlayerIndex;
  aiPlayer: PlayerSimState;
  opponent: PlayerSimState;
  profile: PlayerProfile;
  ball: BallState;
  surface: SurfacePhysics;
  score: ScoreState;
  phase: 'serve_ready' | 'serve_toss' | 'rally' | 'point_over' | 'paused_reconnect' | 'match_over';
  trainingMode?: boolean;
  rng?: () => number;
}

export interface AIDecision {
  move: MoveCommand;
  tossServe?: boolean;
  shot?: ShotCommand;
}

/**
 * Charakter- & Schwierigkeits-gesteuerte Tennis-KI mit echter taktischer Intelligenz:
 * - Skaliert spürbar von Anfänger bis zu einem gnadenlosen Legende-Endgegner
 * - Bestraft kurze Bälle & offene Ecken aktiv mit scharfen Winkeln, Tempo & Wrong-Footing
 * - Bleibt auf Weltklasse/Legende auch unter hohem Tempo stabil und neutralisiert tief
 */
export class AIController {
  private difficulty: DifficultyConfig;
  private reactionTimer = 0;
  private lastTrackedHitter: PlayerIndex | null = null;
  private lastTrackedRally = -1;
  private serveWaitTimer = 0;
  private committedNetRush = false;

  constructor(difficulty: DifficultyLevel = 'pro') {
    this.difficulty = DIFFICULTY_CONFIGS[difficulty];
  }

  public setDifficulty(level: DifficultyLevel): void {
    this.difficulty = DIFFICULTY_CONFIGS[level];
  }

  public getDifficulty(): DifficultyConfig {
    return this.difficulty;
  }

  public resetPoint(): void {
    this.reactionTimer = 0;
    this.lastTrackedHitter = null;
    this.lastTrackedRally = -1;
    this.serveWaitTimer = 0.65;
    this.committedNetRush = false;
  }

  public update(input: AIUpdateInput): AIDecision {
    const {
      dt,
      aiIndex,
      aiPlayer,
      opponent,
      profile,
      ball,
      surface,
      score,
      phase,
      trainingMode = false,
      rng = Math.random,
    } = input;

    const mySideSign = aiIndex === 0 ? 1 : -1;
    const oppSideSign = -mySideSign;
    const cfg = this.difficulty;
    const skillGap = clamp(1 - cfg.tacticalIQ, 0, 1);

    // 1. Aufschlag-Vorbereitung durch die KI
    if (phase === 'serve_ready') {
      if (score.server === aiIndex) {
        this.serveWaitTimer -= dt;
        const serveX = (score.serveCourtSide === 'deuce' ? 1.35 : -1.35) * mySideSign;
        const move: MoveCommand = {
          playerIndex: aiIndex,
          targetX: serveX,
          targetZ: COURT.SERVE_READY_Z * mySideSign,
          rushNet: false,
          speedScale: cfg.speedScale,
        };
        if (this.serveWaitTimer <= 0) {
          this.serveWaitTimer = 0.7;
          return { move, tossServe: true };
        }
        return { move };
      }

      const returnX = (score.serveCourtSide === 'deuce' ? 2.15 : -2.15) * mySideSign;
      return {
        move: {
          playerIndex: aiIndex,
          targetX: returnX,
          targetZ: (COURT.BASELINE_READY_Z + 0.4) * mySideSign,
          rushNet: false,
          speedScale: cfg.speedScale,
        },
      };
    }

    // 2. Aufschlag-Treffpunkt während des Ballwurfs
    if (phase === 'serve_toss' && score.server === aiIndex) {
      const move: MoveCommand = {
        playerIndex: aiIndex,
        targetX: aiPlayer.pos.x,
        targetZ: aiPlayer.pos.z,
        rushNet: false,
        speedScale: cfg.speedScale,
      };
      if (ball.vel.y <= 0.4 && ball.pos.y <= PHYSICS.SERVE_OPTIMAL_Y + 0.08 && ball.pos.y >= 1.9) {
        const shot = this.planServeShot(aiIndex, profile, score, rng);
        this.committedNetRush =
          score.serveNumber === 1 &&
          rng() < profile.aiProfile.netRushTendency * (0.4 + cfg.tacticalIQ * 0.55);
        return { move, shot };
      }
      return { move };
    }

    // 3. Laufender Ballwechsel (Rally)
    if (phase !== 'rally' || !ball.active) {
      return {
        move: {
          playerIndex: aiIndex,
          targetX: 0,
          targetZ: COURT.BASELINE_READY_Z * mySideSign,
          rushNet: false,
          speedScale: cfg.speedScale,
        },
      };
    }

    const ballComingToMe =
      (aiIndex === 0 && ball.vel.z > 0.25) || (aiIndex === 1 && ball.vel.z < -0.25);

    // Neuer gegnerischer Schlag -> fein nach Spielstärke skalierte Reaktionszeit
    if (
      ballComingToMe &&
      (ball.lastHitter !== this.lastTrackedHitter || ball.rallyCount !== this.lastTrackedRally)
    ) {
      this.lastTrackedHitter = ball.lastHitter;
      this.lastTrackedRally = ball.rallyCount;

      const ballSpeedXZ = Math.hypot(ball.vel.x, ball.vel.z);
      // Harte Schläge überraschen schwächere Stufen deutlich, Weltklasse/Legende kaum noch
      const paceBonusDelay =
        ballSpeedXZ > 28
          ? clamp((ballSpeedXZ - 28) * 0.009, 0, 0.12) * (0.12 + skillGap * 0.95)
          : 0;

      // Return-Reaktionszeit gegen schnelle 1. Aufschläge (skaliert stark nach IQ!)
      const serveReturnDelay =
        ball.isServeBall && ballSpeedXZ > 27
          ? clamp(0.05 + (ballSpeedXZ - 27) * 0.007, 0.05, 0.14) * (0.15 + skillGap * 0.95)
          : 0;

      // Wrong-Footing-Verzögerung: Spürbar bei unteren Stufen, blitzschnelle Korrektur auf Legende
      const predQuickX = ball.pos.x + ball.vel.x * 0.45;
      const neededDirX = Math.sign(predQuickX - aiPlayer.pos.x);
      const wrongFootDelay =
        Math.abs(aiPlayer.vel.x) > 1.8 && neededDirX !== 0 && Math.sign(aiPlayer.vel.x) !== neededDirX
          ? 0.025 + skillGap * 0.10
          : 0;

      this.reactionTimer = trainingMode
        ? 0.08
        : cfg.reactionDelaySec * (0.85 + rng() * 0.3) +
          paceBonusDelay +
          serveReturnDelay +
          wrongFootDelay;
    }

    // Ball fliegt zum Gegner -> KI positioniert sich aktiv & deckt Winkel schnell ab
    if (!ballComingToMe) {
      const wantNet = !trainingMode && this.committedNetRush;
      const recoveryZ = wantNet
        ? COURT.NET_RUSH_Z * mySideSign
        : COURT.BASELINE_READY_Z * mySideSign;
      const isPostServe = ball.isServeBall && ball.lastHitter === aiIndex;
      const shadeX = isPostServe ? 0 : clamp(ball.pos.x * 0.28, -1.65, 1.65);
      const recoveryMult = wantNet || isPostServe ? 1.0 : lerp(0.82, 0.98, cfg.tacticalIQ);
      return {
        move: {
          playerIndex: aiIndex,
          targetX: shadeX,
          targetZ: recoveryZ,
          rushNet: wantNet,
          speedScale: clamp(cfg.speedScale * recoveryMult, 0.4, 1.05),
        },
      };
    }

    // Reaktionszeit abwarten bevor KI losläuft (behält leichtes Auslaufen in alte Richtung)
    if (this.reactionTimer > 0) {
      this.reactionTimer -= dt;
      return {
        move: {
          playerIndex: aiIndex,
          targetX: aiPlayer.pos.x + aiPlayer.vel.x * 0.08,
          targetZ: aiPlayer.pos.z,
          rushNet: this.committedNetRush,
          speedScale: cfg.speedScale * 0.38,
        },
      };
    }

    const prediction = predictBallLanding(ball, surface, 2.4);

    if (
      this.committedNetRush &&
      prediction.peakHeight > 4.2 &&
      Math.abs(prediction.bouncePos.z) > 7.5
    ) {
      this.committedNetRush = false;
    }

    let chaseX = prediction.interceptPos.x;
    let chaseZ = prediction.interceptPos.z;

    const ballNearNetHeight =
      Math.abs(ball.pos.z) < 6.0 && ball.pos.y > 0.65 && ball.pos.y < 3.0;
    if (aiPlayer.atNet && ball.bounces === 0 && (ballNearNetHeight || prediction.peakHeight < 3.6)) {
      chaseX = clamp(
        ball.pos.x + ball.vel.x * 0.14,
        -COURT.SINGLES_HALF_WIDTH,
        COURT.SINGLES_HALF_WIDTH
      );
      chaseZ = COURT.NET_RUSH_Z * mySideSign;
    } else {
      chaseX = lerp(ball.pos.x, prediction.interceptPos.x, cfg.anticipation);
      const rawInterceptZ = prediction.interceptPos.z + 0.55 * mySideSign;
      const clampedInterceptZ =
        mySideSign > 0
          ? clamp(rawInterceptZ, COURT.MIN_NET_Z, COURT.MAX_PLAYER_Z - 0.5)
          : clamp(rawInterceptZ, -(COURT.MAX_PLAYER_Z - 0.5), -COURT.MIN_NET_Z);
      chaseZ = lerp(COURT.BASELINE_READY_Z * mySideSign, clampedInterceptZ, cfg.anticipation);
    }

    const sideOffset = (profile.handedness === 'right' ? -0.4 : 0.4) * mySideSign;
    const move: MoveCommand = {
      playerIndex: aiIndex,
      targetX: clamp(chaseX + sideOffset * 0.3, -COURT.MAX_PLAYER_X, COURT.MAX_PLAYER_X),
      targetZ: chaseZ,
      rushNet: this.committedNetRush,
      speedScale: trainingMode ? 0.85 : cfg.speedScale,
    };

    // Realistische KI-Reichweite (am Netz strikt volley-abhängig & mit echtem Lob-Höhenlimit!)
    const distXZ = Math.hypot(ball.pos.x - aiPlayer.pos.x, ball.pos.z - aiPlayer.pos.z);
    const maxOverheadY = getMaxOverheadReachY(profile);
    const netCap = Math.min(cfg.reachMeters, getNetContactReach(profile, 0.14));
    const baseAiReach = aiPlayer.atNet ? netCap : cfg.reachMeters;
    const serveReachMult = lerp(0.86, 0.99, cfg.tacticalIQ);
    const aiReach = trainingMode
      ? PHYSICS.CONTACT_REACH_XZ
      : ball.isServeBall
        ? baseAiReach * serveReachMult
        : baseAiReach;
    const onMySide = mySideSign > 0 ? ball.pos.z > 0.4 : ball.pos.z < -0.4;
    const canVolley =
      aiPlayer.atNet &&
      ball.bounces === 0 &&
      !ball.isServeBall &&
      ball.pos.y >= 0.45 &&
      ball.pos.y <= maxOverheadY;
    const canGroundstroke =
      ball.bounces === 1 && ball.pos.y >= PHYSICS.CONTACT_MIN_Y && ball.pos.y <= 2.35;
    const canEarlyHalfVolley =
      !aiPlayer.atNet &&
      ball.bounces === 0 &&
      !ball.isServeBall &&
      Math.abs(ball.pos.z) > 8.6 &&
      ball.pos.y < 1.35 &&
      distXZ < aiReach * 0.82;

    if (
      aiPlayer.swingCooldown <= 0 &&
      onMySide &&
      distXZ <= aiReach &&
      (canVolley || canGroundstroke || canEarlyHalfVolley)
    ) {
      // Druck-Bewertung skaliert dynamisch nach Spielstärke (Legende bricht bei normalem Tempo NICHT ein!)
      const aiRunSpeed = Math.hypot(aiPlayer.vel.x, aiPlayer.vel.z);
      const stretchRatio = clamp(distXZ / Math.max(0.5, aiReach), 0, 1);
      const incomingSpeed = Math.hypot(ball.vel.x, ball.vel.z);

      const pacePressureThreshold = 30.5 + cfg.tacticalIQ * 7.5; // Legende erst ab ~38 m/s (~137 km/h)!
      const stretchPressureThreshold = lerp(0.76, 0.92, cfg.tacticalIQ);
      const runPressureThreshold = lerp(4.8, 6.6, cfg.tacticalIQ);
      const hardServeThreshold = 23 + cfg.tacticalIQ * 9.0;

      const returningHardServe =
        ball.isServeBall && incomingSpeed > hardServeThreshold && score.serveNumber === 1;
      const underPressure =
        !trainingMode &&
        (returningHardServe ||
          (stretchRatio > stretchPressureThreshold && incomingSpeed > 22) ||
          (aiRunSpeed > runPressureThreshold && stretchRatio > 0.72) ||
          incomingSpeed > pacePressureThreshold);

      const shot = this.planRallyShot({
        aiIndex,
        aiPlayer,
        opponent,
        profile,
        ball,
        oppSideSign,
        trainingMode,
        underPressure,
        rng,
      });

      if (!trainingMode && !underPressure && Math.abs(aiPlayer.pos.z) < 8.4 && !this.committedNetRush) {
        if (rng() < profile.aiProfile.netRushTendency * (0.45 + cfg.tacticalIQ * 0.35)) {
          this.committedNetRush = true;
        }
      } else if (Math.abs(aiPlayer.pos.z) > 10.6 || underPressure) {
        this.committedNetRush = false;
      }

      return { move, shot };
    }

    return { move };
  }

  private planServeShot(
    aiIndex: PlayerIndex,
    profile: PlayerProfile,
    score: ScoreState,
    rng: () => number
  ): ShotCommand {
    const cfg = this.difficulty;
    const targetSideSign = aiIndex === 0 ? -1 : 1;
    const isDeuce = score.serveCourtSide === 'deuce';
    const boxSign = aiIndex === 0 ? (isDeuce ? -1 : 1) : isDeuce ? 1 : -1;

    // Gefährliche KI-Aufschlagplatzierung (Weltklasse/Legende extrem scharf an T-Linie & Außenwinkel!)
    const roll = rng();
    let xMag = 1.95;
    if (score.serveNumber === 1) {
      if (roll < 0.45) {
        xMag = 0.44 + (1 - cfg.tacticalIQ) * 0.55; // Scharf an die T-Linie
      } else if (roll < 0.88) {
        xMag = 3.32 - (1 - cfg.tacticalIQ) * 0.72; // Scharf nach außen (sicher innerhalb der Seitenlinie)
      } else {
        xMag = 1.9; // Körper-Aufschlag
      }
    } else {
      // 2. Aufschlag auf hohen Stufen als tiefer, unangenehmer Kick-Aufschlag an die Ecken
      xMag = roll < 0.55 ? 2.95 - (1 - cfg.tacticalIQ) * 0.65 : 0.78 + (1 - cfg.tacticalIQ) * 0.48;
    }

    const depth =
      score.serveNumber === 1
        ? lerp(4.65, 4.98, cfg.tacticalIQ)
        : lerp(4.55, 4.92, cfg.tacticalIQ);
    const spreadX = (rng() * 2 - 1) * cfg.accuracySpread * 0.25;
    const spreadZ = (rng() * 2 - 1) * cfg.accuracySpread * 0.20;

    const serveStatBoost = profile.attributes.serve >= 93 ? 1.04 : 1.0;
    const timing = this.pickTiming(
      rng,
      cfg.unforcedErrorRate * (score.serveNumber === 1 ? 0.65 : 0.22),
      cfg.tacticalIQ
    );
    const baseServePower =
      score.serveNumber === 1 ? 0.92 : lerp(0.64, 0.80, cfg.tacticalIQ);

    return {
      playerIndex: aiIndex,
      targetX: clamp(
        boxSign * xMag + spreadX,
        -COURT.SINGLES_HALF_WIDTH + 0.55,
        COURT.SINGLES_HALF_WIDTH - 0.55
      ),
      targetZ: targetSideSign * clamp(depth + spreadZ, 3.0, COURT.SERVICE_LINE_Z - 1.05),
      power: clamp(baseServePower * cfg.powerScale * serveStatBoost, 0.46, 0.98),
      shotType: 'serve',
      timing,
      timingOffset: timing === 'early' ? -0.45 : timing === 'late' ? 0.45 : 0,
    };
  }

  private planRallyShot(params: {
    aiIndex: PlayerIndex;
    aiPlayer: PlayerSimState;
    opponent: PlayerSimState;
    profile: PlayerProfile;
    ball: BallState;
    oppSideSign: number;
    trainingMode: boolean;
    underPressure: boolean;
    rng: () => number;
  }): ShotCommand {
    const {
      aiIndex,
      aiPlayer,
      opponent,
      profile,
      ball,
      oppSideSign,
      trainingMode,
      underPressure,
      rng,
    } = params;
    const cfg = this.difficulty;
    const style = profile.aiProfile;

    if (trainingMode) {
      return {
        playerIndex: aiIndex,
        targetX: (rng() * 2 - 1) * 2.1,
        targetZ: oppSideSign * (8.4 + rng() * 1.6),
        power: 0.56,
        shotType: 'topspin',
        timing: 'good',
        timingOffset: 0,
      };
    }

    const openSideX = opponent.pos.x >= 0 ? -1 : 1;
    const oppPressingNet = opponent.atNet || Math.abs(opponent.pos.z) < 8.0;
    const mySideSign = -oppSideSign;
    const relBallX = (ball.pos.x - aiPlayer.pos.x) * mySideSign;
    const isBackhand = profile.handedness === 'right' ? relBallX < -0.15 : relBallX > 0.15;

    // Unter Druck -> gegen Netzspieler aktiv kontern (hoher Defensiv-Lob oder tiefer Passierschlag) statt Brusthöhen-Vorlage!
    if (underPressure) {
      const forcedErr =
        cfg.unforcedErrorRate + 0.14 * Math.pow(clamp(1 - cfg.tacticalIQ * 0.85, 0.08, 1), 1.3);
      const timing = this.pickTiming(rng, forcedErr, cfg.tacticalIQ * 0.7);
      const isForcedOut = rng() < forcedErr * 0.26;

      if (oppPressingNet && !isForcedOut && rng() < 0.35 + cfg.tacticalIQ * 0.55) {
        if (rng() < 0.58 + style.lobTendency * 0.25) {
          return {
            playerIndex: aiIndex,
            targetX: openSideX * (0.9 + rng() * 1.6),
            targetZ: oppSideSign * (9.8 + rng() * 1.3),
            power: clamp(0.62 + cfg.tacticalIQ * 0.08, 0.56, 0.74),
            shotType: 'lob',
            timing,
            timingOffset: timing === 'early' ? -0.45 : timing === 'late' ? 0.45 : 0,
          };
        }
        return {
          playerIndex: aiIndex,
          targetX: openSideX * clamp(3.3 + cfg.tacticalIQ * 0.55, 3.0, 3.92),
          targetZ: oppSideSign * (8.6 + rng() * 1.6),
          power: clamp(lerp(0.66, 0.86, cfg.tacticalIQ) * cfg.powerScale, 0.52, 0.90),
          shotType: 'topspin',
          timing,
          timingOffset: timing === 'early' ? -0.52 : timing === 'late' ? 0.52 : 0,
        };
      }

      const safeX = isForcedOut
        ? (rng() < 0.5 ? -1 : 1) * (COURT.SINGLES_HALF_WIDTH + 0.5)
        : clamp(
            openSideX * lerp(0.6, 2.55, cfg.tacticalIQ) + (rng() * 2 - 1) * lerp(1.5, 0.55, cfg.tacticalIQ),
            -COURT.SINGLES_HALF_WIDTH + 0.35,
            COURT.SINGLES_HALF_WIDTH - 0.35
          );
      const safeZ = oppSideSign * (lerp(6.4, 8.7, cfg.tacticalIQ) + rng() * 1.7);
      return {
        playerIndex: aiIndex,
        targetX: safeX,
        targetZ: safeZ,
        power: clamp(lerp(0.54, 0.78, cfg.tacticalIQ) * cfg.powerScale, 0.38, 0.85),
        shotType: rng() < lerp(0.50, 0.25, cfg.tacticalIQ) ? 'slice' : 'topspin',
        timing,
        timingOffset: timing === 'early' ? -0.58 : timing === 'late' ? 0.58 : 0,
      };
    }

    let shotType: ShotType = 'topspin';
    let targetX = 0;
    let targetZ = oppSideSign * 9.4;
    let power = clamp(
      (0.68 + style.aggression * 0.22 + cfg.tacticalIQ * 0.08) * cfg.powerScale,
      0.44,
      0.99
    );

    const isShortBall = Math.abs(ball.pos.z) < 8.8;
    const oppWideOut = Math.abs(opponent.pos.x) > 1.35;
    const hasWeapon = aiPlayer.momentum >= 3;
    const rallyEscalation = ball.rallyCount >= 5;
    const canAttack =
      !aiPlayer.atNet &&
      (hasWeapon || isShortBall || oppWideOut || rallyEscalation) &&
      rng() < (rallyEscalation ? 0.42 : 0.25) + cfg.tacticalIQ * 0.65;

    if (aiPlayer.atNet && ball.bounces === 0) {
      if (ball.pos.y >= PHYSICS.SMASH_MIN_Y) {
        shotType = 'smash';
        targetX = openSideX * clamp(2.8 + cfg.tacticalIQ * 0.9 + rng() * 0.2, 2.4, 3.88);
        targetZ = oppSideSign * (6.4 + rng() * 2.6);
        power = clamp(0.94 * cfg.powerScale, 0.68, 1.0);
      } else {
        shotType = 'volley';
        targetX = openSideX * clamp(2.7 + cfg.tacticalIQ * 0.95 + rng() * 0.2, 2.3, 3.85);
        targetZ = oppSideSign * (4.8 + rng() * 3.0);
        power = clamp(0.76 * cfg.powerScale, 0.50, 0.95);
      }
    } else if (oppPressingNet && rng() < 0.56 + cfg.tacticalIQ * 0.42) {
      // Konsequente Bestrafung von Netzstürmern: echter Lob über den Kopf oder messerscharfer Passierschlag!
      const lobChance = clamp(
        style.lobTendency + (Math.abs(opponent.pos.z) < 4.8 ? 0.32 : 0.16),
        0.28,
        0.70
      );
      if (rng() < lobChance) {
        shotType = 'lob';
        targetX = openSideX * (1.1 + rng() * 1.6);
        targetZ = oppSideSign * (10.2 + rng() * 1.05);
        power = clamp(0.62 + cfg.tacticalIQ * 0.08, 0.58, 0.72);
      } else {
        // Messerscharfer Longline- oder Cross-Passierschlag weit weg vom Netzspieler!
        shotType = rng() < 0.52 ? 'flat' : 'topspin';
        targetX = openSideX * clamp(3.42 + cfg.tacticalIQ * 0.52 + rng() * 0.12, 3.15, 3.98);
        targetZ = oppSideSign * (8.8 + rng() * 2.1);
        power = clamp(0.95 * cfg.powerScale, 0.68, 1.0);
      }
    } else if (canAttack) {
      // Kompromisslose Bestrafung offener Ecken, kurzer Bälle & geladener Weapon-Shots!
      const oppRecovering =
        Math.abs(opponent.vel.x) > 2.0 &&
        Math.sign(opponent.vel.x) === -Math.sign(opponent.pos.x) &&
        Math.abs(opponent.pos.x) > 1.2;
      const goWrongFoot =
        oppRecovering && cfg.tacticalIQ >= 0.78 && !hasWeapon && rng() < 0.24 * cfg.tacticalIQ;

      const attackSign = goWrongFoot ? Math.sign(opponent.pos.x) || openSideX : openSideX;
      const sharpAngle = isShortBall && !goWrongFoot ? 0.25 : 0;

      // Archetyp-treuer Angriff: Topspin-Spezialisten peitschen Topspin, Power-Baseliner knallen Flat!
      const flatPref =
        profile.archetype === 'topspin_specialist'
          ? 0.12
          : profile.archetype === 'baseliner_power'
            ? 0.72
            : 0.45 + style.aggression * 0.22;
      shotType = rng() < flatPref ? 'flat' : 'topspin';
      targetX =
        attackSign *
        clamp(2.85 + cfg.tacticalIQ * 0.92 + sharpAngle + (rng() - 0.35) * 0.35, 2.5, 3.92);
      targetZ = oppSideSign * clamp(9.2 + cfg.tacticalIQ * 1.35 + (rng() - 0.4) * 1.1, 7.8, 11.25);
      power = clamp((0.86 + cfg.tacticalIQ * 0.14) * cfg.powerScale, 0.66, 1.0);
    } else {
      const r = rng();
      // Einhändige Slice-Künstler (z. B. Steffi Berger, Roger Valmont) nutzen auf der Rückhand gezielt ihren flachen Slice!
      const oneHandedBhSliceChance =
        isBackhand && profile.backhandStyle === 'one-handed'
          ? profile.attributes.backhand < 80
            ? 0.56
            : 0.38
          : style.spinUsage * 0.18;

      if (r < style.dropShotTendency * 0.32 * cfg.tacticalIQ && Math.abs(opponent.pos.z) > 10.4) {
        shotType = 'dropshot';
        targetX = openSideX * (2.2 + rng() * 1.3);
        targetZ = oppSideSign * (2.5 + rng() * 1.3);
        power = 0.34;
      } else if (r < oneHandedBhSliceChance) {
        shotType = 'slice';
        targetX = openSideX * (2.5 + rng() * 1.25 * cfg.tacticalIQ);
        targetZ = oppSideSign * (8.5 + rng() * 2.1);
        power = clamp(0.66 * cfg.powerScale, 0.46, 0.88);
      } else {
        const topspinPref =
          profile.archetype === 'topspin_specialist'
            ? 0.94
            : profile.archetype === 'baseliner_power'
              ? 0.34
              : style.spinUsage;
        shotType = rng() < topspinPref ? 'topspin' : 'flat';
        if (style.preferredPattern === 'deep_middle') {
          targetX = openSideX * (1.45 + rng() * 1.9 * cfg.tacticalIQ);
          targetZ = oppSideSign * (9.5 + rng() * 1.55);
        } else if (style.preferredPattern === 'cross_heavy') {
          const crossSign = aiPlayer.pos.x >= 0 ? -1 : 1;
          targetX = crossSign * (2.55 + rng() * 1.25 * cfg.tacticalIQ);
          targetZ = oppSideSign * (8.8 + rng() * 1.9);
        } else {
          const margin = 3.65 - (1 - cfg.tacticalIQ) * 1.25;
          targetX = openSideX * clamp(1.9 + rng() * (margin - 1.4), 1.0, 3.85);
          targetZ = oppSideSign * (8.8 + rng() * 2.2);
        }
      }
    }

    const spreadX = (rng() * 2 - 1) * cfg.accuracySpread;
    const spreadZ = (rng() * 2 - 1) * cfg.accuracySpread * 0.65;

    const maxSafeX =
      COURT.SINGLES_HALF_WIDTH + (rng() < cfg.unforcedErrorRate * 0.65 ? 0.65 : -0.18);
    const maxSafeZ = COURT.HALF_LENGTH + (rng() < cfg.unforcedErrorRate * 0.55 ? 0.75 : -0.32);

    targetX = clamp(targetX + spreadX, -maxSafeX, maxSafeX);
    targetZ = oppSideSign * clamp(Math.abs(targetZ) + spreadZ, 2.2, maxSafeZ);

    const timing = this.pickTiming(rng, cfg.unforcedErrorRate, cfg.tacticalIQ);
    return {
      playerIndex: aiIndex,
      targetX,
      targetZ,
      power,
      shotType,
      timing,
      timingOffset: timing === 'early' ? -0.55 : timing === 'late' ? 0.55 : 0,
      weaponCharged: hasWeapon ? true : undefined,
    };
  }

  private pickTiming(rng: () => number, errorRate: number, tacticalIQ: number): TimingQuality {
    const r = rng();
    if (r < errorRate * 0.5) return 'early';
    if (r < errorRate) return 'late';
    // Hohe Spielstufen treffen deutlich öfter das PERFEKT-Timing (aktiviert Signature-Waffen!)
    const goodShare = lerp(0.66, 0.24, tacticalIQ);
    if (r < errorRate + (1 - errorRate) * goodShare) return 'good';
    return 'perfect';
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
