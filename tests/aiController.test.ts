import { describe, expect, it } from 'vitest';
import {
  AIController,
  DIFFICULTY_CONFIGS,
  LOCATIONS,
  MatchSimulation,
  PLAYER_ROSTER,
  PHYSICS,
  SURFACE_PHYSICS,
  computeShotVelocity,
  getPlayerById,
} from '@tennis/shared';

describe('Offline-KI, Roster & Locations', () => {
  it('enthält aktive Profis, Ex-Profis/Legenden (mit 1H & 2H Rückhand) sowie reale & kreative Locations', () => {
    const pros = PLAYER_ROSTER.filter((p) => p.category === 'pro');
    const legends = PLAYER_ROSTER.filter((p) => p.category === 'legend');
    const oneHanded = PLAYER_ROSTER.filter((p) => p.backhandStyle === 'one-handed');
    const twoHanded = PLAYER_ROSTER.filter((p) => p.backhandStyle === 'two-handed');

    expect(pros.length).toBeGreaterThanOrEqual(6);
    expect(legends.length).toBeGreaterThanOrEqual(6);
    expect(oneHanded.length).toBeGreaterThanOrEqual(2);
    expect(twoHanded.length).toBeGreaterThanOrEqual(6);

    const realLocs = LOCATIONS.filter((l) => l.category === 'real');
    const creativeLocs = LOCATIONS.filter((l) => l.category === 'creative');
    expect(realLocs.length).toBeGreaterThanOrEqual(4);
    expect(creativeLocs.length).toBeGreaterThanOrEqual(4);
  });

  it('skaliert Schwierigkeitsstufen monoton von Anfänger bis Legende', () => {
    const levels = ['beginner', 'amateur', 'pro', 'world_class', 'legend'] as const;
    for (let i = 0; i < levels.length - 1; i++) {
      const a = DIFFICULTY_CONFIGS[levels[i]];
      const b = DIFFICULTY_CONFIGS[levels[i + 1]];
      expect(a.reactionDelaySec).toBeGreaterThan(b.reactionDelaySec);
      expect(a.unforcedErrorRate).toBeGreaterThan(b.unforcedErrorRate);
      expect(a.tacticalIQ).toBeLessThan(b.tacticalIQ);
      expect(a.speedScale).toBeLessThan(b.speedScale);
      expect(a.powerScale).toBeLessThan(b.powerScale);
      expect(a.reachMeters).toBeLessThan(b.reachMeters);
    }
  });

  it('spielt einen kompletten Ballwechsel inkl. taktischem Lob/Passierschlag gegen Netzangreifer', () => {
    const sim = new MatchSimulation(
      {
        mode: 'offline_quick',
        format: 'first_to_7',
        locationId: 'paris_clay',
        playerIds: ['carlos_valera', 'novak_dravic'],
        difficulty: 'world_class',
      },
      () => 0.45
    );

    const ai = new AIController('world_class');
    // Spieler 0 schlägt direkt auf und rückt ans Netz vor!
    const served = sim.applyShotCommand({
      playerIndex: 0,
      targetX: -2.0,
      targetZ: -4.8,
      power: 0.72,
      shotType: 'serve',
      timing: 'perfect',
      timingOffset: 0,
    });
    expect(served).toBe(true);

    // Spieler 0 stürmt ans Netz
    sim.applyMoveCommand({ playerIndex: 0, targetX: 0, targetZ: 3.3, rushNet: true });

    let aiHitBack = false;
    let aiShotType: string | null = null;

    for (let step = 0; step < 300; step++) {
      const decision = ai.update({
        dt: PHYSICS.FIXED_DT,
        aiIndex: 1,
        aiPlayer: sim.players[1],
        opponent: sim.players[0],
        profile: getPlayerById('novak_dravic'),
        ball: sim.ball,
        surface: sim.location.physics,
        score: sim.score,
        phase: sim.phase,
        rng: () => 0.35,
      });

      sim.applyMoveCommand(decision.move);
      if (decision.shot) {
        const ok = sim.applyShotCommand(decision.shot);
        if (ok) {
          aiHitBack = true;
          aiShotType = decision.shot.shotType;
          break;
        }
      }
      sim.step(PHYSICS.FIXED_DT);
    }

    expect(aiHitBack).toBe(true);
    // Gegen einen Netzspieler spielt die Weltklasse-KI einen Lob oder harten Passierschlag
    expect(['lob', 'topspin', 'flat', 'slice']).toContain(aiShotType);
  });

  it('ermöglicht echte Winkel-Winner mit starker Vorhand (Carlos Valera) gegen Profi-KI', () => {
    const sim = new MatchSimulation(
      {
        mode: 'offline_quick',
        format: 'first_to_7',
        locationId: 'melbourne_hard',
        playerIds: ['carlos_valera', 'novak_dravic'],
        difficulty: 'pro',
      },
      () => 0.5
    );
    const ai = new AIController('pro');

    // Rally-Situation: KI steht weit links (+3.4), Spieler 0 haut Valeras 97er-Vorhand scharf in die offene Ecke (-3.75)
    sim.phase = 'rally';
    sim.players[0].pos = { x: 1.4, y: 0, z: 9.8 };
    sim.players[1].pos = { x: 3.4, y: 0, z: -11.5 };
    sim.ball.active = true;
    sim.ball.pos = { x: 1.8, y: 1.05, z: 9.4 };
    sim.ball.vel = { x: 0, y: 0, z: 6 };
    sim.ball.bounces = 1;
    sim.ball.isServeBall = false;
    sim.ball.lastHitter = 1;

    const hit = sim.applyShotCommand({
      playerIndex: 0,
      targetX: -3.75,
      targetZ: -8.6,
      power: 0.94,
      shotType: 'topspin',
      timing: 'perfect',
      timingOffset: 0,
    });
    expect(hit).toBe(true);

    for (let step = 0; step < 260; step++) {
      const decision = ai.update({
        dt: PHYSICS.FIXED_DT,
        aiIndex: 1,
        aiPlayer: sim.players[1],
        opponent: sim.players[0],
        profile: getPlayerById('novak_dravic'),
        ball: sim.ball,
        surface: sim.location.physics,
        score: sim.score,
        phase: sim.phase,
        rng: () => 0.5,
      });
      sim.applyMoveCommand(decision.move);
      if (decision.shot) sim.applyShotCommand(decision.shot);
      sim.step(PHYSICS.FIXED_DT);
      if (sim.score.points[0] > 0) break;
    }

    // Der scharfe Vorhand-Winkel muss gegen die Profi-KI ein sauberer Punktgewinn (Winner) sein!
    expect(sim.score.points[0]).toBe(1);
    expect(sim.score.stats[0].winners).toBe(1);
  });

  it('gibt dem Aufschläger einen spürbaren Vorteil (Serve+1 Momentum & gedämpfter Block-Return gegen schnelle Aufschläge)', () => {
    const profile = getPlayerById('carlos_valera');

    // Return gegen schnellen 1. Aufschlag hat realistisch weniger Power als freier Grundschlag
    const freeRally = computeShotVelocity({
      origin: { x: 1.5, y: 1.0, z: 11.2 },
      targetX: -2.8,
      targetZ: -9.5,
      shotType: 'topspin',
      power: 0.85,
      timing: 'good',
      timingOffset: 0,
      profile,
      surface: SURFACE_PHYSICS.hard,
      staminaRatio: 1,
      isForehand: true,
      returningFastServe: false,
      rng: () => 0.5,
    });
    const fastServeReturn = computeShotVelocity({
      origin: { x: 1.5, y: 1.0, z: 11.2 },
      targetX: -2.8,
      targetZ: -9.5,
      shotType: 'topspin',
      power: 0.85,
      timing: 'good',
      timingOffset: 0,
      profile,
      surface: SURFACE_PHYSICS.hard,
      staminaRatio: 1,
      isForehand: true,
      returningFastServe: true,
      rng: () => 0.5,
    });
    expect(fastServeReturn.speedKmh).toBeLessThan(freeRally.speedKmh);

    // Guter 1. Aufschlag gibt dem Aufschläger sofort +1 Serve+1-Momentum und hohes Tempo
    const sim = new MatchSimulation(
      {
        mode: 'offline_quick',
        format: 'first_to_7',
        locationId: 'melbourne_hard',
        playerIds: ['pete_hargrove', 'novak_dravic'],
        difficulty: 'pro',
      },
      () => 0.5
    );
    const ok = sim.applyShotCommand({
      playerIndex: 0,
      targetX: -3.55,
      targetZ: -5.2,
      power: 0.92,
      shotType: 'serve',
      timing: 'perfect',
      timingOffset: 0,
    });
    expect(ok).toBe(true);
    expect(sim.players[0].momentum).toBe(1);
    expect(sim.score.stats[0].maxServeKmh).toBeGreaterThanOrEqual(175);
    expect(sim.score.stats[0].maxServeKmh).toBeLessThanOrEqual(228);

    // Sicherstellen, dass dieser harte 1. Aufschlag physikalisch GÜLTIG im Aufschlagfeld landet (kein Netz/Aus!)
    let bouncedIn = false;
    for (let s = 0; s < 120; s++) {
      const evs = sim.step(PHYSICS.FIXED_DT);
      if (evs.some((e) => e.type === 'fault' || e.type === 'net_fault')) {
        throw new Error('Perfekter 1. Aufschlag darf nicht ins Netz oder Aus gehen');
      }
      if (evs.some((e) => e.type === 'bounce')) {
        bouncedIn = true;
        break;
      }
    }
    expect(bouncedIn).toBe(true);
  });

  it('bestraft offene Ecken & kurze Bälle auf Legende mit harten Eck-Angriffen und bleibt bei 33 m/s stabil', () => {
    const sim = new MatchSimulation(
      {
        mode: 'offline_quick',
        format: 'first_to_7',
        locationId: 'melbourne_hard',
        playerIds: ['carlos_valera', 'novak_dravic'],
        difficulty: 'legend',
      },
      () => 0.4
    );
    const ai = new AIController('legend');

    // Situation: Mensch steht weit rechts (+3.2), Ball fliegt mit 33 m/s (119 km/h) Richtung Legende-KI
    sim.phase = 'rally';
    sim.players[0].pos = { x: 3.2, y: 0, z: 11.4 };
    sim.players[1].pos = { x: 0.4, y: 0, z: -9.5 };
    sim.ball.active = true;
    sim.ball.pos = { x: 0.9, y: 0.95, z: -8.8 };
    sim.ball.vel = { x: 0, y: 0.4, z: -33 };
    sim.ball.bounces = 1;
    sim.ball.isServeBall = false;
    sim.ball.lastHitter = 0;

    // Reaktionszeit abbauen, dann Schlag anfordern
    let attackShot: ReturnType<AIController['update']>['shot'];
    for (let i = 0; i < 8; i++) {
      const dec = ai.update({
        dt: PHYSICS.FIXED_DT,
        aiIndex: 1,
        aiPlayer: sim.players[1],
        opponent: sim.players[0],
        profile: getPlayerById('novak_dravic'),
        ball: sim.ball,
        surface: sim.location.physics,
        score: sim.score,
        phase: sim.phase,
        rng: () => 0.35,
      });
      if (dec.shot) {
        attackShot = dec.shot;
        break;
      }
    }

    expect(attackShot).toBeDefined();
    // Legende darf bei 33 m/s NICHT in einen schwachen 0.54-Notball kippen, sondern greift die offene linke Ecke (-X) hart an!
    expect(attackShot!.power).toBeGreaterThanOrEqual(0.88);
    expect(attackShot!.targetX).toBeLessThanOrEqual(-3.0);
    expect(attackShot!.targetZ).toBeGreaterThanOrEqual(8.5);
  });

  it('läuft auf Seite -Z (KI) bei tiefen Grundlinienbällen korrekt an die Grundlinie statt ans Netz (Regression Z-Clamp)', () => {
    const sim = new MatchSimulation(
      {
        mode: 'offline_quick',
        format: 'first_to_7',
        locationId: 'melbourne_hard',
        playerIds: ['carlos_valera', 'novak_dravic'],
        difficulty: 'legend',
      },
      () => 0.5
    );
    const ai = new AIController('legend');

    sim.phase = 'rally';
    sim.players[1].pos = { x: 0, y: 0, z: -11.5 };
    sim.ball.active = true;
    sim.ball.pos = { x: 0.5, y: 1.4, z: 6.0 };
    sim.ball.vel = { x: 1.5, y: 3.8, z: -24.0 };
    sim.ball.bounces = 0;
    sim.ball.isServeBall = false;
    sim.ball.lastHitter = 0;

    // Nach kurzer Reaktionszeit muss das Laufziel klar in Grundlinien-Nähe (< -8 m) liegen, niemals am Netz (-1.35)!
    let moveTargetZ = 0;
    for (let i = 0; i < 10; i++) {
      const dec = ai.update({
        dt: PHYSICS.FIXED_DT,
        aiIndex: 1,
        aiPlayer: sim.players[1],
        opponent: sim.players[0],
        profile: getPlayerById('novak_dravic'),
        ball: sim.ball,
        surface: sim.location.physics,
        score: sim.score,
        phase: sim.phase,
        rng: () => 0.5,
      });
      moveTargetZ = dec.move.targetZ;
    }
    expect(moveTargetZ).toBeLessThan(-8.0);
  });

  it('verhindert unmögliche Smashes auf hohe Lobs über dem Netzspieler und zeigt echte Sprint-Unterschiede', () => {
    const sim = new MatchSimulation(
      {
        mode: 'offline_quick',
        format: 'first_to_7',
        locationId: 'london_grass',
        playerIds: ['carlos_valera', 'aryna_volkov'],
        difficulty: 'pro',
      },
      () => 0.5
    );

    // 1. Hoher Lob bei y = 3.65 m direkt über dem Netzspieler -> darf NICHT gesmasht werden!
    sim.phase = 'rally';
    sim.players[0].pos = { x: 0, y: 0, z: 3.35 };
    sim.players[0].atNet = true;
    sim.ball.active = true;
    sim.ball.pos = { x: 0.2, y: 3.65, z: 3.3 };
    sim.ball.vel = { x: 0, y: 0.5, z: 12 };
    sim.ball.bounces = 0;
    sim.ball.isServeBall = false;
    sim.ball.lastHitter = 1;

    const smashedHighLob = sim.applyShotCommand({
      playerIndex: 0,
      targetX: 2.5,
      targetZ: -8.0,
      power: 0.9,
      shotType: 'smash',
      timing: 'perfect',
      timingOffset: 0,
    });
    expect(smashedHighLob).toBe(false);

    // 2. Laufgeschwindigkeits-Unterschied auf neutralem Belag (Rasen): Carlos Valera (Speed 99) vs. Aryna Volkov (Speed 73)
    sim.players[0].atNet = false;
    sim.players[0].pos = { x: -3.5, y: 0, z: 11.5 };
    sim.players[1].pos = { x: -3.5, y: 0, z: -11.5 };
    sim.applyMoveCommand({ playerIndex: 0, targetX: 6.5, targetZ: 11.5, rushNet: false });
    sim.applyMoveCommand({ playerIndex: 1, targetX: 6.5, targetZ: -11.5, rushNet: false });
    for (let i = 0; i < 40; i++) {
      sim.step(PHYSICS.FIXED_DT);
    }
    const distValera = sim.players[0].pos.x - -3.5;
    const distVolkov = sim.players[1].pos.x - -3.5;
    expect(distValera).toBeGreaterThan(distVolkov * 1.15);
  });
});
