import { describe, expect, it } from 'vitest';
import {
  COURT,
  PHYSICS,
  SURFACE_PHYSICS,
  computeShotVelocity,
  createInitialBall,
  evaluateHawkEyeCall,
  getPlayerById,
  isPointInServiceBox,
  isPointInSinglesCourt,
  stepBallPhysics,
} from '@tennis/shared';

describe('Ballphysik & Belag-Einfluss', () => {
  it('simuliert realistische Belag-Unterschiede: Sand springt höher und langsamer als Rasen & Teppich', () => {
    const simulateBounce = (surfaceKey: keyof typeof SURFACE_PHYSICS) => {
      const ball = createInitialBall();
      ball.active = true;
      ball.pos = { x: 0, y: 0.45, z: -4.0 };
      ball.vel = { x: 0, y: -7.5, z: -18.0 };
      ball.spin = { x: 45, y: 0, z: 0 };

      for (let i = 0; i < 30; i++) {
        const res = stepBallPhysics(ball, SURFACE_PHYSICS[surfaceKey], PHYSICS.FIXED_DT);
        if (res.bounced) {
          return {
            bounceVy: ball.vel.y,
            bounceSpeedZ: Math.abs(ball.vel.z),
          };
        }
      }
      throw new Error('Ball ist nicht aufgeprallt');
    };

    const clay = simulateBounce('clay');
    const grass = simulateBounce('grass');
    const carpet = simulateBounce('carpet');

    // Sand springt deutlich höher ab als Rasen & Teppich
    expect(clay.bounceVy).toBeGreaterThan(grass.bounceVy);
    expect(clay.bounceVy).toBeGreaterThan(carpet.bounceVy);

    // Rasen & Teppich behalten mehr horizontales Tempo als Sand
    expect(grass.bounceSpeedZ).toBeGreaterThan(clay.bounceSpeedZ);
    expect(carpet.bounceSpeedZ).toBeGreaterThan(clay.bounceSpeedZ);
  });

  it('wendet den Magnus-Effekt korrekt an (Topspin fällt früher als Backspin/Slice)', () => {
    const measureLandingZ = (spinX: number) => {
      const ball = createInitialBall();
      ball.active = true;
      ball.pos = { x: 0, y: 1.1, z: 10.0 };
      ball.vel = { x: 0, y: 4.5, z: -20.0 };
      ball.spin = { x: spinX, y: 0, z: 0 };

      for (let i = 0; i < 240; i++) {
        const res = stepBallPhysics(ball, SURFACE_PHYSICS.hard, PHYSICS.FIXED_DT);
        if (res.bounced && res.bouncePos) {
          return res.bouncePos.z;
        }
      }
      return ball.pos.z;
    };

    const topspinZ = measureLandingZ(75);
    const sliceZ = measureLandingZ(-55);
    // Richtung -Z: Topspin landet früher (näher am Netz -> größeres Z) als Slice
    expect(topspinZ).toBeGreaterThan(sliceZ);
  });

  it('erkennt Netz-Kollision und Netz-Fehler korrekt', () => {
    const ball = createInitialBall();
    ball.active = true;
    ball.pos = { x: 0, y: 0.45, z: 0.25 };
    ball.vel = { x: 0, y: 0, z: -22 };

    let hitNetFault = false;
    for (let i = 0; i < 10; i++) {
      const res = stepBallPhysics(ball, SURFACE_PHYSICS.hard, PHYSICS.FIXED_DT);
      if (res.netFault) {
        hitNetFault = true;
        break;
      }
    }
    expect(hitNetFault).toBe(true);
    expect(ball.touchedNet).toBe(true);
  });

  it('Ballistic Shot Solver trifft bei perfektem Timing zuverlässig das gegnerische Ziel', () => {
    const profile = getPlayerById('carlos_valera');
    const solved = computeShotVelocity({
      origin: { x: 1.5, y: 1.0, z: 10.8 },
      targetX: -2.4,
      targetZ: -9.0,
      shotType: 'topspin',
      power: 0.78,
      timing: 'perfect',
      timingOffset: 0,
      profile,
      surface: SURFACE_PHYSICS.hard,
      staminaRatio: 1.0,
      isForehand: true,
      rng: () => 0.5,
    });

    const ball = createInitialBall();
    ball.active = true;
    ball.pos = { x: 1.5, y: 1.0, z: 10.8 };
    ball.vel = { ...solved.vel };
    ball.spin = { ...solved.spin };

    let bouncePos: { x: number; z: number } | null = null;
    for (let i = 0; i < 240; i++) {
      const res = stepBallPhysics(ball, SURFACE_PHYSICS.hard, PHYSICS.FIXED_DT);
      expect(res.netFault).toBe(false);
      if (res.bounced && res.bouncePos) {
        bouncePos = res.bouncePos;
        break;
      }
    }

    expect(bouncePos).not.toBeNull();
    expect(isPointInSinglesCourt(bouncePos!.x, bouncePos!.z, 1)).toBe(true);
    expect(Math.abs(bouncePos!.x - -2.4)).toBeLessThan(1.2);
    expect(Math.abs(bouncePos!.z - -9.0)).toBeLessThan(1.5);
  });

  it('prüft diagonale Aufschlagfelder (Deuce & Ad) für beide Spieler korrekt', () => {
    // Spieler 0 (+Z) Deuce -> links im Gegnerfeld (-X, -Z)
    expect(isPointInServiceBox(-2.0, -4.5, 0, 'deuce')).toBe(true);
    expect(isPointInServiceBox(2.0, -4.5, 0, 'deuce')).toBe(false);
    expect(isPointInServiceBox(-2.0, -7.2, 0, 'deuce')).toBe(false);

    // Spieler 0 Ad -> rechts im Gegnerfeld (+X, -Z)
    expect(isPointInServiceBox(2.0, -4.5, 0, 'ad')).toBe(true);

    // Spieler 1 (-Z) Deuce -> rechts auf +Z-Seite (+X, +Z)
    expect(isPointInServiceBox(2.0, 4.5, 1, 'deuce')).toBe(true);
    expect(isPointInServiceBox(-2.0, 4.5, 1, 'ad')).toBe(true);

    // Linie zählt als gut!
    expect(isPointInSinglesCourt(COURT.SINGLES_HALF_WIDTH + 0.01, -5.0, 1)).toBe(true);
  });

  it('erkennt knappe Linienbälle (< 8 cm) für Hawk-Eye und verleiht geladenen Weapon-Shots mehr Tempo', () => {
    // 2 cm innerhalb der rechten Einzelseitenlinie -> Hawk-Eye IN
    const closeIn = evaluateHawkEyeCall(
      { x: COURT.SINGLES_HALF_WIDTH - 0.01, y: 0.03, z: -6.0 },
      1,
      false,
      0,
      'deuce'
    );
    expect(closeIn).not.toBeNull();
    expect(closeIn!.isIn).toBe(true);

    // 3 cm außerhalb (über Ballradius) -> Hawk-Eye OUT
    const closeOut = evaluateHawkEyeCall(
      { x: COURT.SINGLES_HALF_WIDTH + PHYSICS.BALL_RADIUS + 0.03, y: 0.03, z: -6.0 },
      1,
      false,
      0,
      'deuce'
    );
    expect(closeOut).not.toBeNull();
    expect(closeOut!.isIn).toBe(false);

    // Mitten im Feld -> kein Hawk-Eye-Trigger
    const midCourt = evaluateHawkEyeCall({ x: 0.5, y: 0.03, z: -6.0 }, 1, false, 0, 'deuce');
    expect(midCourt).toBeNull();

    // Geladener 3-Schlag-Momentum-Weapon-Shot ist spürbar schneller als normaler Schlag
    const profile = getPlayerById('carlos_valera');
    const baseShot = computeShotVelocity({
      origin: { x: 1.2, y: 1.0, z: 10.2 },
      targetX: -3.2,
      targetZ: -9.0,
      shotType: 'topspin',
      power: 0.85,
      timing: 'perfect',
      timingOffset: 0,
      profile,
      surface: SURFACE_PHYSICS.hard,
      staminaRatio: 1,
      isForehand: true,
      weaponCharged: false,
      rng: () => 0.5,
    });
    const weaponShot = computeShotVelocity({
      origin: { x: 1.2, y: 1.0, z: 10.2 },
      targetX: -3.2,
      targetZ: -9.0,
      shotType: 'topspin',
      power: 0.85,
      timing: 'perfect',
      timingOffset: 0,
      profile,
      surface: SURFACE_PHYSICS.hard,
      staminaRatio: 1,
      isForehand: true,
      weaponCharged: true,
      rng: () => 0.5,
    });
    expect(weaponShot.speedKmh).toBeGreaterThan(baseShot.speedKmh);
  });

  it('dämpft Tempo und erhöht Streuung bei gestrecktem Schlag aus dem vollen Lauf (Stretch-Druck)', () => {
    const profile = getPlayerById('carlos_valera');
    const balanced = computeShotVelocity({
      origin: { x: 2.2, y: 1.0, z: 10.6 },
      targetX: -3.7,
      targetZ: -9.8,
      shotType: 'topspin',
      power: 0.9,
      timing: 'good',
      timingOffset: 0.1,
      profile,
      surface: SURFACE_PHYSICS.hard,
      staminaRatio: 1,
      isForehand: true,
      stretchPressure: 0,
      rng: () => 0.95,
    });
    const stretched = computeShotVelocity({
      origin: { x: 2.2, y: 1.0, z: 10.6 },
      targetX: -3.7,
      targetZ: -9.8,
      shotType: 'topspin',
      power: 0.9,
      timing: 'good',
      timingOffset: 0.1,
      profile,
      surface: SURFACE_PHYSICS.hard,
      staminaRatio: 1,
      isForehand: true,
      stretchPressure: 0.9,
      rng: () => 0.95,
    });

    expect(stretched.speedKmh).toBeLessThan(balanced.speedKmh);
    expect(Math.abs(stretched.actualTargetX - -3.7)).toBeGreaterThan(
      Math.abs(balanced.actualTargetX - -3.7)
    );
  });
});
