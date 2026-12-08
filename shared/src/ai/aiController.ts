import { COURT, PHYSICS } from '../constants.js';
import { clamp, predictBallLanding } from '../physics/ballPhysics.js';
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
  tacticalIQ: number;        // 0..1 (Passierschläge, Lobs gegen Netzspieler, Winkel)
  reachMeters: number;       // Realistische Schläger-Reichweite der KI (damit Winkel zu Winnern werden!)
}

export const DIFFICULTY_CONFIGS: Record<DifficultyLevel, DifficultyConfig> = {
  beginner: {
    id: 'beginner',
    label: 'Anfänger',
    description: 'Ruhige Ballwechsel, gut ausspielbar – ideal zum Einstieg.',
    reactionDelaySec: 0.48,
    anticipation: 0.34,
    accuracySpread: 1.35,
    unforcedErrorRate: 0.28,
    speedScale: 0.58,
    powerScale: 0.60,
    tacticalIQ: 0.20,
    reachMeters: 1.32,
  },
  amateur: {
    id: 'amateur',
    label: 'Amateur',
    description: 'Solide Grundschläge, klar besiegbar durch Winkelspiel und Druck.',
    reactionDelaySec: 0.34,
    anticipation: 0.56,
    accuracySpread: 0.92,
    unforcedErrorRate: 0.17,
    speedScale: 0.70,
    powerScale: 0.72,
    tacticalIQ: 0.44,
    reachMeters: 1.44,
  },
  pro: {
    id: 'pro',
    label: 'Profi',
    description: 'Ausgewogene 3–6-Schlag-Rallyes: Kombos & Weapon-Shots entscheiden den Punkt.',
    reactionDelaySec: 0.22,
    anticipation: 0.76,
    accuracySpread: 0.54,
    unforcedErrorRate: 0.085,
    speedScale: 0.82,
    powerScale: 0.83,
    tacticalIQ: 0.70,
    reachMeters: 1.58,
  },
  world_class: {
    id: 'world_class',
    label: 'Weltklasse',
    description: 'Schneller Turniergegner – fordert konsequentes Öffnen des Platzes.',
    reactionDelaySec: 0.14,
    anticipation: 0.88,
    accuracySpread: 0.30,
    unforcedErrorRate: 0.045,
    speedScale: 0.90,
    powerScale: 0.92,
    tacticalIQ: 0.88,
    reachMeters: 1.70,
  },
  legend: {
    id: 'legend',
    label: 'Legende',
    description: 'Elite-Endgegner: enorme Konstanz, schlagbar durch perfekte Winkel & Momentum.',
    reactionDelaySec: 0.08,
    anticipation: 0.96,
    accuracySpread: 0.16,
    unforcedErrorRate: 0.02,
    speedScale: 0.97,
    powerScale: 0.98,
    tacticalIQ: 0.96,
    reachMeters: 1.80,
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
 * Charakter- & Schwierigkeits-gesteuerte Tennis-KI mit realistischer Geschwindigkeit,
 * begrenzter Reichweite, Wrong-Footing-Reaktion und Druck-/Stretch-Fehlern,
 * sodass gute Platzierung, Winkel und Top-Schlagwaffen echte Winner erzielen.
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
          rng() < profile.aiProfile.netRushTendency * (0.4 + cfg.tacticalIQ * 0.5);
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

    // Neuer gegnerischer Schlag -> Reaktionszeit inkl. Tempo- & Richtungswechsel-Malus!
    if (
      ballComingToMe &&
      (ball.lastHitter !== this.lastTrackedHitter || ball.rallyCount !== this.lastTrackedRally)
    ) {
      this.lastTrackedHitter = ball.lastHitter;
      this.lastTrackedRally = ball.rallyCount;

      const ballSpeedXZ = Math.hypot(ball.vel.x, ball.vel.z);
      // Harte Waffen-Schläge (> 95 km/h) und schnelle Aufschläge überraschen die KI spürbar
      const paceBonusDelay =
        ballSpeedXZ > 26
          ? clamp((ballSpeedXZ - 26) * 0.011, 0, 0.14) * (1.1 - cfg.tacticalIQ * 0.45)
          : 0;

      // Zusätzliche Return-Reaktionszeit gegen schnelle 1. Aufschläge -> ermöglicht echte Asse!
      const serveReturnDelay =
        ball.isServeBall && ballSpeedXZ > 26
          ? clamp(0.07 + (ballSpeedXZ - 26) * 0.008, 0.07, 0.16) * (1.08 - cfg.tacticalIQ * 0.35)
          : 0;

      // Wrong-Footing: Wenn KI sich seitlich entgegen der neuen Ballrichtung bewegt
      const predQuickX = ball.pos.x + ball.vel.x * 0.45;
      const neededDirX = Math.sign(predQuickX - aiPlayer.pos.x);
      const wrongFootDelay =
        Math.abs(aiPlayer.vel.x) > 1.8 && Math.sign(aiPlayer.vel.x) !== neededDirX ? 0.11 : 0;

      this.reactionTimer = trainingMode
        ? 0.08
        : cfg.reactionDelaySec * (0.85 + rng() * 0.3) +
          paceBonusDelay +
          serveReturnDelay +
          wrongFootDelay;
    }

    // Ball fliegt zum Gegner -> KI positioniert sich (nach eigenem Aufschlag schnell für Serve+1!)
    if (!ballComingToMe) {
      const wantNet = !trainingMode && this.committedNetRush;
      const recoveryZ = wantNet
        ? COURT.NET_RUSH_Z * mySideSign
        : COURT.BASELINE_READY_Z * mySideSign;
      const isPostServe = ball.isServeBall && ball.lastHitter === aiIndex;
      const shadeX = isPostServe ? 0 : clamp(ball.pos.x * 0.22, -1.4, 1.4);
      return {
        move: {
          playerIndex: aiIndex,
          targetX: shadeX,
          targetZ: recoveryZ,
          rushNet: wantNet,
          speedScale: wantNet || isPostServe ? cfg.speedScale * 0.96 : cfg.speedScale * 0.80,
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
          speedScale: cfg.speedScale * 0.35,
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
      chaseZ = lerp(
        COURT.BASELINE_READY_Z * mySideSign,
        clamp(
          prediction.interceptPos.z + 0.55 * mySideSign,
          COURT.MIN_NET_Z * mySideSign,
          (COURT.MAX_PLAYER_Z - 0.5) * mySideSign
        ),
        cfg.anticipation
      );
      if (mySideSign > 0) {
        chaseZ = clamp(chaseZ, COURT.MIN_NET_Z, COURT.MAX_PLAYER_Z - 0.5);
      } else {
        chaseZ = clamp(chaseZ, -(COURT.MAX_PLAYER_Z - 0.5), -COURT.MIN_NET_Z);
      }
    }

    const sideOffset = (profile.handedness === 'right' ? -0.4 : 0.4) * mySideSign;
    const move: MoveCommand = {
      playerIndex: aiIndex,
      targetX: clamp(chaseX + sideOffset * 0.3, -COURT.MAX_PLAYER_X, COURT.MAX_PLAYER_X),
      targetZ: chaseZ,
      rushNet: this.committedNetRush,
      speedScale: trainingMode ? 0.85 : cfg.speedScale,
    };

    // Realistische KI-Reichweite (beim Aufschlag-Return etwas enger für echte T-/Außen-Asse!)
    const distXZ = Math.hypot(ball.pos.x - aiPlayer.pos.x, ball.pos.z - aiPlayer.pos.z);
    const baseAiReach = aiPlayer.atNet ? cfg.reachMeters + 0.18 : cfg.reachMeters;
    const aiReach = trainingMode
      ? PHYSICS.CONTACT_REACH_XZ
      : ball.isServeBall
        ? baseAiReach * 0.88
        : baseAiReach;
    const onMySide = mySideSign > 0 ? ball.pos.z > 0.4 : ball.pos.z < -0.4;
    const canVolley =
      aiPlayer.atNet &&
      ball.bounces === 0 &&
      !ball.isServeBall &&
      ball.pos.y >= 0.45 &&
      ball.pos.y <= PHYSICS.CONTACT_MAX_Y;
    const canGroundstroke =
      ball.bounces === 1 && ball.pos.y >= PHYSICS.CONTACT_MIN_Y && ball.pos.y <= 2.35;
    const canEarlyHalfVolley =
      !aiPlayer.atNet &&
      ball.bounces === 0 &&
      !ball.isServeBall &&
      Math.abs(ball.pos.z) > 8.8 &&
      ball.pos.y < 1.3 &&
      distXZ < aiReach * 0.8;

    if (
      aiPlayer.swingCooldown <= 0 &&
      onMySide &&
      distXZ <= aiReach &&
      (canVolley || canGroundstroke || canEarlyHalfVolley)
    ) {
      // Druck-Bewertung: Schnelle 1. Aufschläge setzen den Returner automatisch unter Block-Return-Druck!
      const aiRunSpeed = Math.hypot(aiPlayer.vel.x, aiPlayer.vel.z);
      const stretchRatio = clamp(distXZ / Math.max(0.5, aiReach), 0, 1);
      const incomingSpeed = Math.hypot(ball.vel.x, ball.vel.z);
      const returningHardServe = ball.isServeBall && incomingSpeed > 22 && score.serveNumber === 1;
      const underPressure =
        !trainingMode &&
        (returningHardServe || stretchRatio > 0.82 || aiRunSpeed > 5.0 || incomingSpeed > 31);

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

      if (!trainingMode && !underPressure && Math.abs(aiPlayer.pos.z) < 7.8 && !this.committedNetRush) {
        if (rng() < profile.aiProfile.netRushTendency * 0.55) {
          this.committedNetRush = true;
        }
      } else if (Math.abs(aiPlayer.pos.z) > 10.5 || underPressure) {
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

    // Gefährlichere KI-Platzierung beim 1. Aufschlag (T-Linie oder weit nach außen!)
    const roll = rng();
    let xMag = 2.0;
    if (roll < 0.42) xMag = 0.45 + (1 - cfg.tacticalIQ) * 0.55; // Scharf an die T-Linie
    else if (roll < 0.82) xMag = 3.55 - (1 - cfg.tacticalIQ) * 0.72; // Scharf nach außen
    else xMag = 2.0; // Körper-Aufschlag

    const depth = score.serveNumber === 1 ? 5.25 : 4.75;
    const spreadX = (rng() * 2 - 1) * cfg.accuracySpread * 0.32;
    const spreadZ = (rng() * 2 - 1) * cfg.accuracySpread * 0.24;

    const serveStatBoost = profile.attributes.serve >= 93 ? 1.05 : 1.0;
    const timing = this.pickTiming(
      rng,
      cfg.unforcedErrorRate * (score.serveNumber === 1 ? 0.75 : 0.30)
    );
    return {
      playerIndex: aiIndex,
      targetX: clamp(
        boxSign * xMag + spreadX,
        -COURT.SINGLES_HALF_WIDTH + 0.32,
        COURT.SINGLES_HALF_WIDTH - 0.32
      ),
      targetZ: targetSideSign * clamp(depth + spreadZ, 3.0, COURT.SERVICE_LINE_Z - 0.45),
      power: clamp(
        (score.serveNumber === 1 ? 0.94 : 0.66) * cfg.powerScale * serveStatBoost,
        0.44,
        1.0
      ),
      shotType: 'serve',
      timing,
      timingOffset: timing === 'early' ? -0.5 : timing === 'late' ? 0.5 : 0,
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

    // Unter Druck -> kürzerer defensiver Return oder gelegentlicher erzwungener Fehler
    if (underPressure) {
      const forcedErr = cfg.unforcedErrorRate + 0.15 * (1 - cfg.tacticalIQ * 0.5);
      const timing = this.pickTiming(rng, forcedErr);
      const isForcedOut = rng() < forcedErr * 0.30;
      const safeX = isForcedOut
        ? (rng() < 0.5 ? -1 : 1) * (COURT.SINGLES_HALF_WIDTH + 0.55)
        : (rng() * 2 - 1) * 2.1;
      const safeZ = oppSideSign * (6.2 + rng() * 2.4);
      return {
        playerIndex: aiIndex,
        targetX: safeX,
        targetZ: safeZ,
        power: clamp(0.54 * cfg.powerScale, 0.36, 0.72),
        shotType: rng() < 0.45 ? 'slice' : 'topspin',
        timing,
        timingOffset: timing === 'early' ? -0.65 : timing === 'late' ? 0.65 : 0,
      };
    }

    let shotType: ShotType = 'topspin';
    let targetX = 0;
    let targetZ = oppSideSign * 9.0;
    let power = clamp((0.62 + style.aggression * 0.22) * cfg.powerScale, 0.40, 0.94);

    const openSideX = opponent.pos.x >= 0 ? -1 : 1;

    if (aiPlayer.atNet && ball.bounces === 0) {
      if (ball.pos.y >= PHYSICS.SMASH_MIN_Y) {
        shotType = 'smash';
        targetX = openSideX * (2.5 + rng() * 0.9);
        targetZ = oppSideSign * (6.2 + rng() * 2.6);
        power = clamp(0.88 * cfg.powerScale, 0.62, 0.96);
      } else {
        shotType = 'volley';
        targetX = openSideX * (2.4 + rng() * 1.0);
        targetZ = oppSideSign * (5.2 + rng() * 3.2);
        power = clamp(0.68 * cfg.powerScale, 0.45, 0.90);
      }
    } else if (opponent.atNet && rng() < cfg.tacticalIQ) {
      if (rng() < style.lobTendency + 0.16) {
        shotType = 'lob';
        targetX = openSideX * (1.2 + rng() * 1.4);
        targetZ = oppSideSign * (9.8 + rng() * 1.1);
        power = 0.60;
      } else {
        shotType = rng() < 0.65 ? 'topspin' : 'flat';
        targetX = openSideX * (3.0 + rng() * 0.7);
        targetZ = oppSideSign * (9.0 + rng() * 1.6);
        power = clamp(0.84 * cfg.powerScale, 0.56, 0.95);
      }
    } else {
      const r = rng();
      if (r < style.dropShotTendency * 0.28 * cfg.tacticalIQ && Math.abs(opponent.pos.z) > 10.2) {
        shotType = 'dropshot';
        targetX = openSideX * (1.8 + rng() * 1.2);
        targetZ = oppSideSign * (2.7 + rng() * 1.4);
        power = 0.34;
      } else if (r < style.spinUsage * 0.26) {
        shotType = 'slice';
        targetX = openSideX * (2.0 + rng() * 1.2);
        targetZ = oppSideSign * (8.0 + rng() * 2.1);
        power = clamp(0.58 * cfg.powerScale, 0.42, 0.82);
      } else {
        shotType = rng() < style.spinUsage ? 'topspin' : 'flat';
        if (style.preferredPattern === 'deep_middle') {
          targetX = openSideX * (1.0 + rng() * 1.5 * cfg.tacticalIQ);
          targetZ = oppSideSign * (9.2 + rng() * 1.5);
        } else if (style.preferredPattern === 'cross_heavy') {
          const crossSign = aiPlayer.pos.x >= 0 ? -1 : 1;
          targetX = crossSign * (2.2 + rng() * 1.25 * cfg.tacticalIQ);
          targetZ = oppSideSign * (8.6 + rng() * 1.8);
        } else {
          const margin = 3.35 - (1 - cfg.tacticalIQ) * 1.2;
          targetX = openSideX * clamp(1.4 + rng() * margin, 0.7, 3.6);
          targetZ = oppSideSign * (8.2 + rng() * 2.3);
        }
      }
    }

    const spreadX = (rng() * 2 - 1) * cfg.accuracySpread;
    const spreadZ = (rng() * 2 - 1) * cfg.accuracySpread * 0.7;

    const maxSafeX =
      COURT.SINGLES_HALF_WIDTH + (rng() < cfg.unforcedErrorRate * 0.72 ? 0.7 : -0.25);
    const maxSafeZ = COURT.HALF_LENGTH + (rng() < cfg.unforcedErrorRate * 0.62 ? 0.8 : -0.4);

    targetX = clamp(targetX + spreadX, -maxSafeX, maxSafeX);
    targetZ = oppSideSign * clamp(Math.abs(targetZ) + spreadZ, 2.2, maxSafeZ);

    const timing = this.pickTiming(rng, cfg.unforcedErrorRate);
    return {
      playerIndex: aiIndex,
      targetX,
      targetZ,
      power,
      shotType,
      timing,
      timingOffset: timing === 'early' ? -0.6 : timing === 'late' ? 0.6 : 0,
    };
  }

  private pickTiming(rng: () => number, errorRate: number): TimingQuality {
    const r = rng();
    if (r < errorRate * 0.5) return 'early';
    if (r < errorRate) return 'late';
    if (r < errorRate + (1 - errorRate) * 0.52) return 'good';
    return 'perfect';
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
