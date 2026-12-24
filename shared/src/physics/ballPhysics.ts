import { COURT, PHYSICS, getNetHeightAtX } from '../constants.js';
import type {
  BallState,
  HawkEyeCall,
  PlayerIndex,
  PlayerProfile,
  ShotType,
  SurfacePhysics,
  TimingQuality,
  Vec3,
} from '../types.js';

export interface BallStepResult {
  bounced: boolean;
  bouncePos: Vec3 | null;
  bounceSide: PlayerIndex | null;
  crossedNet: boolean;
  netCord: boolean;
  netFault: boolean;
}

export interface BallPrediction {
  willBounce: boolean;
  bouncePos: Vec3;
  bounceTime: number;
  interceptPos: Vec3;
  interceptTime: number;
  peakHeight: number;
}

export interface ShotSolveParams {
  origin: Vec3;
  targetX: number;
  targetZ: number;
  shotType: ShotType;
  power: number; // 0.25 .. 1.0
  timing: TimingQuality;
  timingOffset: number; // -1 .. +1
  profile: PlayerProfile;
  surface: SurfacePhysics;
  staminaRatio: number; // 0 .. 1
  isForehand: boolean;
  serveNumber?: 1 | 2;
  weaponCharged?: boolean;
  returningFastServe?: boolean;
  /** 0..1 Defensiv-/Lauf-Druck (gestreckter Schlag aus vollem Lauf oder gegen sehr hartes Tempo) */
  stretchPressure?: number;
  /** Optional deterministischer Zufallsgenerator (0..1) für Tests */
  rng?: () => number;
}

export interface SolvedShot {
  vel: Vec3;
  spin: Vec3;
  speedKmh: number;
  actualTargetX: number;
  actualTargetZ: number;
}

export function createInitialBall(): BallState {
  return {
    pos: { x: 1.35, y: 1.0, z: COURT.SERVE_READY_Z },
    vel: { x: 0, y: 0, z: 0 },
    spin: { x: 0, y: 0, z: 0 },
    active: false,
    bounces: 0,
    lastBounceSide: null,
    lastBouncePos: null,
    lastHitter: null,
    lastShotType: null,
    touchedNet: false,
    isServeBall: false,
    serveSide: 'deuce',
    rallyCount: 0,
    peakHeight: 1.0,
  };
}

/**
 * Prüft, ob ein Aufprallpunkt im gültigen Einzel-Spielfeld der Zielseite liegt.
 * Ballradius zählt mit ("Linie ist gut").
 */
export function isPointInSinglesCourt(x: number, z: number, targetSide: PlayerIndex): boolean {
  const r = PHYSICS.BALL_RADIUS;
  if (Math.abs(x) > COURT.SINGLES_HALF_WIDTH + r) return false;
  if (targetSide === 1) {
    // Ziel ist die -Z-Hälfte
    return z <= r && z >= -(COURT.HALF_LENGTH + r);
  }
  // Ziel ist die +Z-Hälfte
  return z >= -r && z <= COURT.HALF_LENGTH + r;
}

/**
 * Prüft, ob ein Aufschlag-Aufprallpunkt im diagonalen Ziel-Aufschlagfeld landet.
 */
export function isPointInServiceBox(
  x: number,
  z: number,
  server: PlayerIndex,
  serveSide: 'deuce' | 'ad'
): boolean {
  const r = PHYSICS.BALL_RADIUS;
  if (server === 0) {
    // Spieler 0 (+Z) schlägt nach -Z
    if (z > r || z < -(COURT.SERVICE_LINE_Z + r)) return false;
    if (serveSide === 'deuce') {
      // Diagonal ins linke Feld (-X)
      return x <= r && x >= -(COURT.SINGLES_HALF_WIDTH + r);
    }
    // Ad: Diagonal ins rechte Feld (+X)
    return x >= -r && x <= COURT.SINGLES_HALF_WIDTH + r;
  } else {
    // Spieler 1 (-Z) schlägt nach +Z
    if (z < -r || z > COURT.SERVICE_LINE_Z + r) return false;
    if (serveSide === 'deuce') {
      // Spieler 1 steht auf -X, schlägt diagonal nach +X
      return x >= -r && x <= COURT.SINGLES_HALF_WIDTH + r;
    }
    // Ad: Spieler 1 steht auf +X, schlägt diagonal nach -X
    return x <= r && x >= -(COURT.SINGLES_HALF_WIDTH + r);
  }
}

/**
 * Prüft, ob ein erster Ballaufprall hauchdünn (< 8 cm) an einer relevanten Linie liegt,
 * um den dramatischen 3D-Hawk-Eye-Linien-Check auszulösen.
 */
export function evaluateHawkEyeCall(
  pos: Vec3,
  targetSide: PlayerIndex,
  isServeBall: boolean,
  server: PlayerIndex,
  serveSide: 'deuce' | 'ad',
  thresholdMeters = 0.08
): HawkEyeCall | null {
  const r = PHYSICS.BALL_RADIUS;
  const isIn = isServeBall
    ? isPointInServiceBox(pos.x, pos.z, server, serveSide)
    : isPointInSinglesCourt(pos.x, pos.z, targetSide);

  if (isServeBall) {
    const absZ = Math.abs(pos.z);
    const serviceDist = Math.abs(absZ - (COURT.SERVICE_LINE_Z + r));
    const sideDist = Math.abs(Math.abs(pos.x) - (COURT.SINGLES_HALF_WIDTH + r));
    const centerDist = Math.abs(Math.abs(pos.x) - r);

    const minDist = Math.min(serviceDist, sideDist, centerDist);
    if (minDist > thresholdMeters) return null;
    return {
      pos: { ...pos },
      isIn,
      distanceMm: Math.max(1, Math.round(minDist * 1000)),
      lineType: serviceDist <= sideDist && serviceDist <= centerDist ? 'service' : 'sideline',
    };
  }

  // Regulärer Ballwechsel: Einzel-Seitenlinie oder Grundlinie
  const sideDist = Math.abs(Math.abs(pos.x) - (COURT.SINGLES_HALF_WIDTH + r));
  const baseDist = Math.abs(Math.abs(pos.z) - (COURT.HALF_LENGTH + r));
  const withinCourtX = Math.abs(pos.x) <= COURT.SINGLES_HALF_WIDTH + thresholdMeters + 0.15;
  const withinCourtZ = Math.abs(pos.z) <= COURT.HALF_LENGTH + thresholdMeters + 0.15;

  if (!withinCourtX || !withinCourtZ) return null;

  const minDist = Math.min(sideDist, baseDist);
  if (minDist > thresholdMeters) return null;

  return {
    pos: { ...pos },
    isIn,
    distanceMm: Math.max(1, Math.round(minDist * 1000)),
    lineType: sideDist <= baseDist ? 'sideline' : 'baseline',
  };
}

/**
 * Berechnet einen deterministischen 3D-Physik-Schritt inkl. Gravitation, Luftwiderstand,
 * Magnus-Spin-Effekt, Netz-Kollision und belagabhängigem Absprung.
 */
export function stepBallPhysics(
  ball: BallState,
  surface: SurfacePhysics,
  dt: number
): BallStepResult {
  const result: BallStepResult = {
    bounced: false,
    bouncePos: null,
    bounceSide: null,
    crossedNet: false,
    netCord: false,
    netFault: false,
  };

  if (!ball.active) return result;

  const prevX = ball.pos.x;
  const prevY = ball.pos.y;
  const prevZ = ball.pos.z;

  // 1. Geschwindigkeit, Luftwiderstand und Magnus-Effekt (Topspin/Backspin/Sidespin)
  const speed = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);
  const dragCoeff = PHYSICS.AIR_DRAG * surface.airDragScale;
  const dragFactor = Math.max(0, 1 - dragCoeff * speed * dt);

  // Horizontale Flugrichtung für Magnus-Kraft bestimmen
  const horizSpeed = Math.hypot(ball.vel.x, ball.vel.z);
  const forwardZ = horizSpeed > 0.01 ? ball.vel.z / horizSpeed : 1;
  const forwardX = horizSpeed > 0.01 ? ball.vel.x / horizSpeed : 0;

  // spin.x > 0 = Topspin (drückt Ball nach unten), spin.x < 0 = Slice/Backspin (trägt Ball)
  // spin.y = Sidespin (krümmt Flugbahn seitlich senkrecht zur Flugrichtung)
  const magnusY = -ball.spin.x * horizSpeed * PHYSICS.MAGNUS_COEFF;
  const magnusLateral = ball.spin.y * horizSpeed * PHYSICS.MAGNUS_COEFF * 0.72;

  const ax = -forwardZ * magnusLateral;
  const ay = -PHYSICS.GRAVITY + magnusY;
  const az = forwardX * magnusLateral;

  ball.vel.x = (ball.vel.x + ax * dt) * dragFactor;
  ball.vel.y = (ball.vel.y + ay * dt) * dragFactor;
  ball.vel.z = (ball.vel.z + az * dt) * dragFactor;

  // Spin baut sich in der Luft minimal ab
  const spinDecay = Math.pow(0.92, dt);
  ball.spin.x *= spinDecay;
  ball.spin.y *= spinDecay;

  // Position integrieren
  ball.pos.x += ball.vel.x * dt;
  ball.pos.y += ball.vel.y * dt;
  ball.pos.z += ball.vel.z * dt;
  if (ball.pos.y > ball.peakHeight) {
    ball.peakHeight = ball.pos.y;
  }

  // 2. Netz-Durchgang und Netz-Kollision (bei Z = 0)
  if ((prevZ > 0 && ball.pos.z <= 0) || (prevZ < 0 && ball.pos.z >= 0)) {
    const tNet = Math.abs(prevZ) / Math.max(0.0001, Math.abs(prevZ - ball.pos.z));
    const crossX = prevX + (ball.pos.x - prevX) * tNet;
    const crossY = prevY + (ball.pos.y - prevY) * tNet;

    if (Math.abs(crossX) <= COURT.NET_POST_X) {
      const netH = getNetHeightAtX(crossX);
      const ballBottom = crossY - PHYSICS.BALL_RADIUS;

      if (ballBottom < netH - PHYSICS.NET_CORD_TOLERANCE) {
        // Klar im Netz hängen geblieben
        result.netFault = true;
        ball.touchedNet = true;
        ball.pos.x = crossX;
        ball.pos.y = Math.max(PHYSICS.BALL_RADIUS, crossY);
        ball.pos.z = prevZ >= 0 ? 0.06 : -0.06;
        ball.vel.x *= 0.12;
        ball.vel.y = Math.min(ball.vel.y * 0.15, 0.3);
        ball.vel.z = -ball.vel.z * 0.18;
        ball.spin.x *= 0.2;
        ball.spin.y *= 0.2;
        return result;
      } else if (ballBottom < netH + 0.025) {
        // Netzband-Berührung (Netzroller / Let beim Aufschlag)
        result.netCord = true;
        result.crossedNet = true;
        ball.touchedNet = true;
        ball.pos.y = netH + PHYSICS.BALL_RADIUS + 0.02;
        ball.vel.z *= 0.62;
        ball.vel.x *= 0.72;
        ball.vel.y = Math.max(1.4, Math.abs(ball.vel.y) * 0.45 + 1.2);
        ball.spin.x *= 0.4;
      } else {
        result.crossedNet = true;
      }
    } else {
      result.crossedNet = true;
    }
  }

  // 3. Bodenaufprall (Belag-Physik!)
  if (ball.pos.y <= PHYSICS.BALL_RADIUS && ball.vel.y < 0) {
    const tGround =
      (prevY - PHYSICS.BALL_RADIUS) / Math.max(0.0001, prevY - ball.pos.y);
    const hitX = prevX + (ball.pos.x - prevX) * clamp(tGround, 0, 1);
    const hitZ = prevZ + (ball.pos.z - prevZ) * clamp(tGround, 0, 1);

    ball.pos.x = hitX;
    ball.pos.y = PHYSICS.BALL_RADIUS;
    ball.pos.z = hitZ;

    // Belagabhängige horizontale Geschwindigkeit & Spin-Übersetzung
    const speedXZ = Math.hypot(ball.vel.x, ball.vel.z);
    const dirX = speedXZ > 0.01 ? ball.vel.x / speedXZ : 0;
    const dirZ = speedXZ > 0.01 ? ball.vel.z / speedXZ : 1;

    // Topspin beschleunigt nach dem Absprung leicht nach vorn und springt höher ab;
    // Slice/Backspin bremst stärker ab und bleibt extrem flach!
    const spinHorizKick = (ball.spin.x / 65) * 1.45 * surface.spinGrip;
    const spinVertBoost = (ball.spin.x / 65) * 0.14 * surface.spinGrip;

    const newSpeedXZ = Math.max(
      0.5,
      speedXZ * surface.ballSpeedRetention + spinHorizKick
    );
    // Sidespin lenkt beim Absprung leicht seitlich ab
    const sideKick = (ball.spin.y / 65) * 0.85 * surface.spinGrip;

    ball.vel.x = dirX * newSpeedXZ - dirZ * sideKick;
    ball.vel.z = dirZ * newSpeedXZ + dirX * sideKick;

    const restitution = clamp(surface.bounceRestitution + spinVertBoost, 0.42, 0.90);
    ball.vel.y = Math.abs(ball.vel.y) * restitution;

    // Spin verliert beim Bodenkontakt Energie
    ball.spin.x *= 0.55;
    ball.spin.y *= 0.55;

    ball.bounces += 1;
    const side: PlayerIndex = hitZ >= 0 ? 0 : 1;
    ball.lastBounceSide = side;
    ball.lastBouncePos = { x: hitX, y: PHYSICS.BALL_RADIUS, z: hitZ };

    result.bounced = true;
    result.bouncePos = { x: hitX, y: PHYSICS.BALL_RADIUS, z: hitZ };
    result.bounceSide = side;
  }

  return result;
}

/**
 * Berechnet die volley-abhängige Netz-Reichweite eines Spielers:
 * Reine Grundlinienspieler (Volley ~62) haben ~1,58 m, echte Netz-Legenden (Volley 99) ~1,94 m.
 */
export function getNetContactReach(profile: PlayerProfile, extraTolerance = 0.16): number {
  const volleyBonus = clamp((profile.attributes.volley - 62) / 37, 0, 1) * 0.36;
  return PHYSICS.CONTACT_REACH_NET_XZ + extraTolerance + volleyBonus;
}

/**
 * Physikalische maximale Overhead-Treffhöhe am Netz (~2,72–2,92 m):
 * Höhere taktische Lobs fliegen unberührbar über den Netzspieler hinweg!
 */
export function getMaxOverheadReachY(profile: PlayerProfile): number {
  return 2.62 + (profile.visuals.heightScale - 1.0) * 1.4 + (profile.attributes.volley / 100) * 0.24;
}

/**
 * Ballistischer Shot-Solver: Berechnet aus der gewischten Zielkoordinate, Schlagart,
 * Timing und Spielerattributen die exakte 3D-Startgeschwindigkeit und den Spin.
 */
export function computeShotVelocity(params: ShotSolveParams): SolvedShot {
  const {
    origin,
    shotType,
    power,
    timing,
    timingOffset,
    profile,
    surface,
    staminaRatio,
    isForehand,
    serveNumber = 1,
    weaponCharged = false,
    returningFastServe = false,
    stretchPressure = 0,
    rng = Math.random,
  } = params;

  const attrs = profile.attributes;
  const clampedPower = clamp(power, 0.25, 1.0);
  const staminaFactor = 0.74 + 0.26 * clamp(staminaRatio, 0, 1);

  // Heimatbelag-Meisterschaft: Spieler sind auf ihrem Lieblingsbelag spürbar giftiger & präziser!
  const onFavoriteSurface = profile.favoriteSurface === surface.type;
  const homePaceMult = onFavoriteSurface ? 1.035 : 1.0;
  const homeSpinMult = onFavoriteSurface ? 1.06 : 1.0;
  const homeSpreadMult = onFavoriteSurface ? 0.90 : 1.0;

  // Relevantes Attribut je Schlagart
  let stat = 80;
  if (shotType === 'serve') stat = attrs.serve;
  else if (shotType === 'volley' || shotType === 'smash') stat = attrs.volley;
  else stat = isForehand ? attrs.forehand : attrs.backhand;

  // Stark spürbare Attribut-Spreizung (~32% Tempo- und ~50% Spin-Unterschied zwischen Schwäche und 99er-Waffe!)
  const statScale = 0.58 + Math.pow(stat / 100, 1.85) * 0.64;
  const spinScale = (0.36 + Math.pow(attrs.spinPrecision / 100, 1.85) * 1.16) * homeSpinMult;

  // Risiko-Belohnung an den Linien: Riskante schnelle Linien-Swipes belohnen gutes Timing,
  // erhöhen aber bei ungenauem Timing das echte Aus-/Netz-Risiko!
  const lineRiskX = Math.abs(params.targetX) / COURT.SINGLES_HALF_WIDTH;
  const lineRiskZ = Math.abs(params.targetZ) / COURT.HALF_LENGTH;
  const lineProximity = Math.max(lineRiskX, lineRiskZ);
  const isRiskyLineShot = lineProximity > 0.84 && clampedPower > 0.78 && shotType !== 'lob';
  const riskRewardPace = isRiskyLineShot && (timing === 'perfect' || timing === 'good') ? 1.05 : 1.0;

  // Exklusive Signature-Weapons (nur echte 95+ Paradewaffen) + 3-Schlag-Momentum-Weapon-Shot!
  const isSignatureWeapon =
    stat >= 95 &&
    (timing === 'perfect' || timing === 'good') &&
    shotType !== 'lob' &&
    shotType !== 'dropshot';
  const baseWeaponSpeed = isSignatureWeapon ? (timing === 'perfect' ? 1.12 : 1.07) : 1.0;
  const momentumSpeed = weaponCharged ? 1.15 : 1.0;
  const weaponSpeedBoost = baseWeaponSpeed * momentumSpeed * riskRewardPace;
  const weaponSpinBoost = (isSignatureWeapon ? 1.20 : 1.0) * (weaponCharged ? 1.24 : 1.0);

  // Timing-Qualität beeinflusst Genauigkeit und Power (Präzision streut jetzt spürbar je Spieler!)
  const precisionSpreadFactor = clamp(1.36 - attrs.spinPrecision / 100, 0.34, 0.78) * homeSpreadMult;
  let timingPowerMult = 1.0;
  let spreadMeters = 0.14;
  if (timing === 'perfect') {
    timingPowerMult = 1.06;
    spreadMeters = 0.065 * precisionSpreadFactor;
  } else if (timing === 'good') {
    timingPowerMult = 1.0;
    spreadMeters = 0.25 * precisionSpreadFactor;
  } else {
    timingPowerMult = 0.89;
    spreadMeters = (isRiskyLineShot ? 0.88 : 0.60) * precisionSpreadFactor;
  }

  if (weaponCharged) {
    spreadMeters *= 0.65;
  }

  // Realistischer Return-Druck gegen schnelle 1. Aufschläge & gestreckte Schläge / harte Passierschläge am Netz
  let returnPaceMult = 1.0;
  if (returningFastServe) {
    returnPaceMult = 0.86;
    spreadMeters *= clampedPower > 0.78 ? 1.45 : 1.15;
  }

  const stretch = shotType === 'serve' ? 0 : clamp(stretchPressure, 0, 1);
  if (stretch > 0.05) {
    returnPaceMult *= 1 - stretch * 0.16;
    spreadMeters *= 1 + stretch * (isRiskyLineShot ? 0.90 : 0.38);
  }

  // Am Netz zählen Volley-Skill und Druck massiv: schwache Volley-Spieler streuen deutlich stärker!
  if (shotType === 'volley' || shotType === 'smash') {
    const volleyDeficit = clamp((92 - attrs.volley) / 32, 0, 1);
    spreadMeters *= 1 + volleyDeficit * 0.95 + stretch * (0.65 + volleyDeficit * 0.70);
  }

  // Bei frühem/spätem Timing verzieht der Schlag moderat statt extrem
  const handedSign = profile.handedness === 'right' ? 1 : -1;
  const strokeSign = isForehand ? handedSign : -handedSign;
  const timingDriftX =
    timing === 'early' || timing === 'late' ? timingOffset * 0.50 * strokeSign : 0;
  const timingDriftZ =
    timing === 'early' || timing === 'late' ? (rng() - 0.45) * 0.65 : 0;

  // Zuverlässigerer, schärferer Aufschlag (1. Aufschlag präzise & gefährlich, 2. sehr sicher)
  if (shotType === 'serve') {
    spreadMeters *= serveNumber === 1 ? 0.78 : 0.45;
  }

  const randX = (rng() * 2 - 1) * spreadMeters;
  const randZ = (rng() * 2 - 1) * spreadMeters;

  const actualTargetX = params.targetX + randX + timingDriftX;
  const actualTargetZ = params.targetZ + randZ + timingDriftZ;

  // Spin-Profil und gewünschte Flugzeit / Netzhöhe je Schlagtyp
  let spinX = 0;
  let spinY = 0;
  let desiredFlightSpeed = 24;
  let minNetClearance = 0.45;

  switch (shotType) {
    case 'serve': {
      const baseServe = serveNumber === 1 ? 33.8 : 27.6;
      desiredFlightSpeed =
        baseServe *
        (0.80 + clampedPower * 0.30) *
        statScale *
        baseWeaponSpeed *
        timingPowerMult *
        homePaceMult;
      // Kräftigerer Topspin-Dip bei schnellen Aufschlägen, damit 200–215 km/h Bomben sauber ins Feld fallen!
      const serveSpinBonus = Math.max(0, attrs.serve - 72) * 1.45;
      spinX = (serveNumber === 1 ? 78 + serveSpinBonus : 90) * spinScale;
      spinY = (profile.handedness === 'left' ? -28 : 26) * (serveNumber === 1 ? 0.72 : 1.05) * spinScale;
      minNetClearance = serveNumber === 1 ? 0.055 : 0.26;
      break;
    }
    case 'topspin': {
      desiredFlightSpeed =
        (19.2 + clampedPower * 15.2) *
        statScale *
        weaponSpeedBoost *
        staminaFactor *
        timingPowerMult *
        returnPaceMult *
        homePaceMult;
      const specialistTopspin = profile.archetype === 'topspin_specialist' ? 1.10 : 1.0;
      spinX = (64 + clampedPower * 44) * spinScale * weaponSpinBoost * specialistTopspin;
      spinY = profile.handedness === 'left' && isForehand ? -14 * spinScale : 0;
      minNetClearance = 0.20;
      break;
    }
    case 'flat': {
      desiredFlightSpeed =
        (22.4 + clampedPower * 16.4) *
        statScale *
        weaponSpeedBoost *
        staminaFactor *
        timingPowerMult *
        returnPaceMult *
        homePaceMult;
      spinX = 24 * spinScale * weaponSpinBoost;
      spinY = 0;
      minNetClearance = 0.14;
      break;
    }
    case 'slice': {
      desiredFlightSpeed =
        (16.2 + clampedPower * 9.5) *
        statScale *
        staminaFactor *
        timingPowerMult *
        returnPaceMult *
        homePaceMult;
      spinX = -(44 + clampedPower * 24) * spinScale; // Backspin trägt den Ball flach
      spinY = (isForehand ? 15 : -15) * handedSign * spinScale;
      minNetClearance = 0.28;
      break;
    }
    case 'lob': {
      desiredFlightSpeed = (12.6 + clampedPower * 4.2) * statScale;
      spinX = 36 * spinScale;
      spinY = 0;
      minNetClearance = 4.15; // Fliegt zuverlässig über den Netzspieler (> 2,95 m)!
      break;
    }
    case 'dropshot': {
      desiredFlightSpeed = (10.4 + clampedPower * 4.0) * statScale;
      spinX = -72 * spinScale; // Starker Rückwärtsdrall bremst direkt hinter dem Netz
      spinY = 8 * strokeSign;
      minNetClearance = 0.42;
      break;
    }
    case 'volley': {
      desiredFlightSpeed =
        (15.2 + clampedPower * 9.6) *
        statScale *
        staminaFactor *
        timingPowerMult *
        returnPaceMult *
        homePaceMult;
      spinX = -24 * spinScale; // Kompakter Unterschnitt-Block
      spinY = 0;
      minNetClearance = timing === 'early' || timing === 'late' ? 0.14 : 0.28;
      break;
    }
    case 'smash': {
      desiredFlightSpeed =
        (25.5 + clampedPower * 14.5) *
        statScale *
        staminaFactor *
        timingPowerMult *
        returnPaceMult *
        homePaceMult;
      spinX = 24 * spinScale;
      spinY = 0;
      minNetClearance = 0.22;
      break;
    }
  }

  const dx = actualTargetX - origin.x;
  const dz = actualTargetZ - origin.z;
  const distXZ = Math.max(0.8, Math.hypot(dx, dz));

  // Flugzeit aus horizontaler Distanz und Zielgeschwindigkeit
  let flightTime = distXZ / Math.max(8, desiredFlightSpeed);
  if (shotType === 'lob') {
    flightTime = clamp(distXZ / 11.2, 1.35, 2.05);
  } else if (shotType === 'dropshot') {
    flightTime = clamp(distXZ / 11.8, 0.78, 1.35);
  } else if (shotType === 'serve') {
    flightTime = clamp(distXZ / desiredFlightSpeed, 0.26, 0.85);
  } else {
    flightTime = clamp(flightTime, 0.30, 1.48);
  }

  // Effektive vertikale Beschleunigung inkl. Magnus-Topspin/Slice
  const avgSpeed = distXZ / flightTime;
  const dragBoostScale = shotType === 'serve' ? 0.32 : 0.48;
  const dragBoost = 1 + PHYSICS.AIR_DRAG * surface.airDragScale * avgSpeed * flightTime * dragBoostScale;
  const effGravity = PHYSICS.GRAVITY + spinX * avgSpeed * PHYSICS.MAGNUS_COEFF;

  // Seitenabweichung durch Sidespin vorkompensieren, damit Ziel weiterhin stimmt
  const lateralAccel = spinY * avgSpeed * PHYSICS.MAGNUS_COEFF * 0.72;
  const dirX = dx / distXZ;
  const dirZ = dz / distXZ;
  const compX = actualTargetX + dirZ * 0.5 * lateralAccel * flightTime * flightTime;
  const compZ = actualTargetZ - dirX * 0.5 * lateralAccel * flightTime * flightTime;

  const vx = ((compX - origin.x) / flightTime) * dragBoost;
  const vz = ((compZ - origin.z) / flightTime) * dragBoost;

  // Vertikale Startgeschwindigkeit so lösen, dass Ball exakt bei y = BALL_RADIUS landet
  let vy = (PHYSICS.BALL_RADIUS - origin.y + 0.5 * effGravity * flightTime * flightTime) / flightTime;

  // Netz-Überquerung prüfen und bei Bedarf Flugzeit / Bogen anheben
  // (Bei schlechtem Timing kann der Ball realistisch ins Netz fliegen!)
  const crossesNet = (origin.z > 0 && actualTargetZ < 0) || (origin.z < 0 && actualTargetZ > 0);
  if (crossesNet) {
    const tNetRatio = Math.abs(origin.z) / Math.max(0.01, Math.abs(origin.z - actualTargetZ));
    const tNet = flightTime * tNetRatio;
    const netX = origin.x + (actualTargetX - origin.x) * tNetRatio;
    const netHeight = getNetHeightAtX(netX);
    const yAtNet = origin.y + vy * tNet - 0.5 * effGravity * tNet * tNet;

    // Sanfteres Netzrisiko bei leicht ungenauem Timing
    const safetyClearance =
      timing === 'early' || timing === 'late' ? minNetClearance * 0.55 - 0.04 : minNetClearance;
    const desiredNetY = netHeight + PHYSICS.BALL_RADIUS + safetyClearance;

    if (yAtNet < desiredNetY) {
      // Flugzeit leicht verlängern, damit der Ball höher übers Netz geht, aber trotzdem am Ziel landet!
      const deficit = desiredNetY - yAtNet;
      const denom = Math.max(0.08, 0.5 * effGravity * tNetRatio * (1 - tNetRatio));
      const requiredTimeSq = flightTime * flightTime + deficit / denom;
      const newFlightTime = clamp(Math.sqrt(Math.max(0.16, requiredTimeSq)), flightTime, 2.25);

      const newAvgSpeed = distXZ / newFlightTime;
      const newDrag =
        1 + PHYSICS.AIR_DRAG * surface.airDragScale * newAvgSpeed * newFlightTime * dragBoostScale;
      const newEffG = PHYSICS.GRAVITY + spinX * newAvgSpeed * PHYSICS.MAGNUS_COEFF;

      const nvx = ((compX - origin.x) / newFlightTime) * newDrag;
      const nvz = ((compZ - origin.z) / newFlightTime) * newDrag;
      const nvy =
        (PHYSICS.BALL_RADIUS - origin.y + 0.5 * newEffG * newFlightTime * newFlightTime) /
        newFlightTime;

      const totalSpeed = Math.hypot(nvx, nvy, nvz);
      return {
        vel: { x: nvx, y: nvy, z: nvz },
        spin: { x: spinX, y: spinY, z: 0 },
        speedKmh: Math.round(totalSpeed * 3.6),
        actualTargetX,
        actualTargetZ,
      };
    }
  }

  const totalSpeed = Math.hypot(vx, vy, vz);
  return {
    vel: { x: vx, y: vy, z: vz },
    spin: { x: spinX, y: spinY, z: 0 },
    speedKmh: Math.round(totalSpeed * 3.6),
    actualTargetX,
    actualTargetZ,
  };
}

/**
 * Simuliert die aktuelle Ballflugbahn vorwärts, um den ersten Aufprallpunkt und einen
 * idealen Treffpunkt (auf ca. Hüfthöhe nach dem Absprung) für KI & Timing-Indikator zu berechnen.
 */
export function predictBallLanding(
  ball: BallState,
  surface: SurfacePhysics,
  maxSeconds = 3.2
): BallPrediction {
  const sim: BallState = {
    ...ball,
    pos: { ...ball.pos },
    vel: { ...ball.vel },
    spin: { ...ball.spin },
    lastBouncePos: ball.lastBouncePos ? { ...ball.lastBouncePos } : null,
  };

  let willBounce = false;
  let bouncePos: Vec3 = { ...ball.pos };
  let bounceTime = 0;
  let interceptPos: Vec3 = { ...ball.pos };
  let interceptTime = 0;
  let foundIntercept = false;
  let peakHeight = sim.pos.y;

  const dt = 1 / 60;
  const maxSteps = Math.ceil(maxSeconds / dt);
  let elapsed = 0;

  for (let i = 0; i < maxSteps; i++) {
    const step = stepBallPhysics(sim, surface, dt);
    elapsed += dt;
    if (sim.pos.y > peakHeight) peakHeight = sim.pos.y;

    if (step.netFault) {
      return {
        willBounce: false,
        bouncePos: { ...sim.pos },
        bounceTime: elapsed,
        interceptPos: { ...sim.pos },
        interceptTime: elapsed,
        peakHeight,
      };
    }

    if (step.bounced && !willBounce) {
      willBounce = true;
      bouncePos = { ...sim.pos };
      bounceTime = elapsed;
    }

    // Idealer Schlag-Treffpunkt: Kurz nach dem ersten Absprung beim Aufsteigen/Scheitelpunkt (~0.95m)
    if (willBounce && !foundIntercept && elapsed > bounceTime + 0.08) {
      if (sim.pos.y >= 0.82 || sim.vel.y <= 0) {
        interceptPos = { ...sim.pos };
        interceptTime = elapsed;
        foundIntercept = true;
        break;
      }
    }
  }

  if (!foundIntercept) {
    interceptPos = willBounce ? { ...bouncePos } : { ...sim.pos };
    interceptTime = willBounce ? bounceTime + 0.16 : elapsed;
  }

  return {
    willBounce,
    bouncePos,
    bounceTime,
    interceptPos,
    interceptTime,
    peakHeight,
  };
}

/**
 * Erzeugt eine kompakte Punktliste für die dezente 3D-Flugbahn-Vorschau beim Wischen.
 */
export function generateTrajectoryPreview(
  origin: Vec3,
  vel: Vec3,
  spin: Vec3,
  surface: SurfacePhysics,
  maxPoints = 26
): Vec3[] {
  const sim = createInitialBall();
  sim.active = true;
  sim.pos = { ...origin };
  sim.vel = { ...vel };
  sim.spin = { ...spin };

  const points: Vec3[] = [{ ...origin }];
  const dt = 1 / 45;
  for (let i = 0; i < 95 && points.length < maxPoints; i++) {
    const step = stepBallPhysics(sim, surface, dt);
    if (i % 2 === 0 || step.bounced || step.netFault) {
      points.push({ ...sim.pos });
    }
    if (step.bounced || step.netFault) break;
  }
  return points;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
