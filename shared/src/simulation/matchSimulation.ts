import { COURT, PHYSICS } from '../constants.js';
import { getLocationById } from '../data/locations.js';
import { getPlayerById } from '../data/players.js';
import {
  clamp,
  computeShotVelocity,
  createInitialBall,
  evaluateHawkEyeCall,
  getMaxOverheadReachY,
  getNetContactReach,
  isPointInServiceBox,
  isPointInSinglesCourt,
  stepBallPhysics,
} from '../physics/ballPhysics.js';
import {
  awardPoint,
  createInitialScore,
  recordServeFault,
  recordServeLet,
} from '../rules/tennisRules.js';
import type {
  BallState,
  LocationConfig,
  MatchConfig,
  MatchEvent,
  MatchPhase,
  MoveCommand,
  NetworkSnapshot,
  PlayerAnimType,
  PlayerIndex,
  PlayerNetState,
  PlayerProfile,
  PlayerSimState,
  ScoreState,
  ShotCommand,
  ShotType,
} from '../types.js';

/**
 * Deterministische Kern-Simulation eines Tennis-Matches.
 * Läuft identisch auf dem Client (Offline, Turnier, Training) und auf dem
 * authoritativen Multiplayer-Server (GameRoom).
 */
export class MatchSimulation {
  public readonly config: MatchConfig;
  public readonly location: LocationConfig;
  public readonly profiles: [PlayerProfile, PlayerProfile];
  public readonly players: [PlayerSimState, PlayerSimState];
  public readonly ball: BallState;
  public readonly score: ScoreState;

  public phase: MatchPhase = 'serve_ready';
  public phaseTimer = 0;
  public tick = 0;

  private nextEventId = 1;
  private eventQueue: MatchEvent[] = [];
  private lastAckSeq: [number, number] = [0, 0];
  private rng: () => number;

  constructor(config: MatchConfig, rng: () => number = Math.random) {
    this.config = config;
    this.rng = rng;
    this.location = getLocationById(config.locationId);
    this.profiles = [
      getPlayerById(config.playerIds[0]),
      getPlayerById(config.playerIds[1]),
    ];
    this.score = createInitialScore(config.format, 0);
    this.ball = createInitialBall();
    this.players = [
      this.createPlayerState(0, this.profiles[0]),
      this.createPlayerState(1, this.profiles[1]),
    ];
    this.setupForNextPoint();
  }

  private createPlayerState(index: PlayerIndex, profile: PlayerProfile): PlayerSimState {
    const sign = index === 0 ? 1 : -1;
    return {
      index,
      profileId: profile.id,
      pos: { x: 0, y: 0, z: COURT.BASELINE_READY_Z * sign },
      vel: { x: 0, y: 0, z: 0 },
      facingAngle: index === 0 ? Math.PI : 0,
      stamina: 100,
      maxStamina: 100,
      atNet: false,
      targetPos: { x: 0, y: 0, z: COURT.BASELINE_READY_Z * sign },
      anim: {
        type: 'idle',
        timer: 0,
        duration: 0.5,
        intensity: 1,
        backhandStyle: profile.backhandStyle,
      },
      isSliding: false,
      swingCooldown: 0,
      speedScale: 1.0,
      momentum: 0,
    };
  }

  public setupForNextPoint(): void {
    if (this.score.matchWinner !== null) {
      this.phase = 'match_over';
      return;
    }

    this.phase = 'serve_ready';
    this.phaseTimer = 0;

    const server = this.score.server;
    const receiver: PlayerIndex = (1 - server) as PlayerIndex;
    const serverSign = server === 0 ? 1 : -1;
    const receiverSign = -serverSign;
    const deuceMult = this.score.serveCourtSide === 'deuce' ? 1 : -1;

    // Aufschläger-Position
    const srvX = 1.35 * deuceMult * serverSign;
    const srvZ = COURT.SERVE_READY_Z * serverSign;
    this.resetPlayerPosition(server, srvX, srvZ);

    // Return-Spieler diagonal gegenüber
    const rcvX = 2.1 * deuceMult * receiverSign;
    const rcvZ = (COURT.BASELINE_READY_Z + 0.35) * receiverSign;
    this.resetPlayerPosition(receiver, rcvX, rcvZ);

    // Ausdauer regeneriert leicht zwischen Punkten, Momentum startet bei 0
    for (const p of this.players) {
      p.stamina = Math.min(p.maxStamina, p.stamina + 14);
      p.atNet = false;
      p.swingCooldown = 0;
      p.momentum = 0;
    }

    // Ball in der Hand des Aufschlägers platzieren
    const srvProfile = this.profiles[server];
    const handOffset = (srvProfile.handedness === 'right' ? -0.35 : 0.35) * serverSign;
    this.ball.active = false;
    this.ball.pos = { x: srvX + handOffset, y: 1.05, z: srvZ - 0.35 * serverSign };
    this.ball.vel = { x: 0, y: 0, z: 0 };
    this.ball.spin = { x: 0, y: 0, z: 0 };
    this.ball.bounces = 0;
    this.ball.lastBounceSide = null;
    this.ball.lastBouncePos = null;
    this.ball.lastHitter = server;
    this.ball.lastShotType = null;
    this.ball.touchedNet = false;
    this.ball.isServeBall = true;
    this.ball.serveSide = this.score.serveCourtSide;
    this.ball.rallyCount = 0;
    this.ball.peakHeight = 1.05;
  }

  private resetPlayerPosition(index: PlayerIndex, x: number, z: number): void {
    const p = this.players[index];
    p.pos.x = x;
    p.pos.y = 0;
    p.pos.z = z;
    p.vel.x = 0;
    p.vel.y = 0;
    p.vel.z = 0;
    p.targetPos.x = x;
    p.targetPos.y = 0;
    p.targetPos.z = z;
    p.isSliding = false;
    p.anim.type = 'idle';
    p.anim.timer = 0;
  }

  /**
   * Verarbeitet ein Bewegungs- oder Netzangriffs-Kommando.
   */
  public applyMoveCommand(cmd: MoveCommand): void {
    const p = this.players[cmd.playerIndex];
    const sign = cmd.playerIndex === 0 ? 1 : -1;

    if (cmd.seq !== undefined && cmd.seq > this.lastAckSeq[cmd.playerIndex]) {
      this.lastAckSeq[cmd.playerIndex] = cmd.seq;
    }

    p.speedScale = cmd.speedScale !== undefined ? clamp(cmd.speedScale, 0.35, 1.05) : 1.0;

    if (cmd.rushNet !== undefined) {
      if (cmd.rushNet && !p.atNet && this.phase === 'rally') {
        this.score.stats[cmd.playerIndex].netApproaches += 1;
      }
      p.atNet = cmd.rushNet;
    }

    // Während serve_ready darf sich der Aufschläger nur minimal hinter der Grundlinie bewegen
    if (this.phase === 'serve_ready' && this.score.server === cmd.playerIndex) {
      const deuceMult = this.score.serveCourtSide === 'deuce' ? 1 : -1;
      const minX = deuceMult * sign > 0 ? 0.35 : -3.8;
      const maxX = deuceMult * sign > 0 ? 3.8 : -0.35;
      p.targetPos.x = clamp(cmd.targetX, minX, maxX);
      p.targetPos.z = COURT.SERVE_READY_Z * sign;
      return;
    }

    p.targetPos.x = clamp(cmd.targetX, -COURT.MAX_PLAYER_X, COURT.MAX_PLAYER_X);
    if (sign > 0) {
      p.targetPos.z = clamp(cmd.targetZ, COURT.MIN_NET_Z, COURT.MAX_PLAYER_Z);
    } else {
      p.targetPos.z = clamp(cmd.targetZ, -COURT.MAX_PLAYER_Z, -COURT.MIN_NET_Z);
    }
  }

  /**
   * Wirft den Ball beim Aufschlag hoch (Phase serve_ready -> serve_toss).
   */
  public triggerServeToss(playerIndex: PlayerIndex): boolean {
    if (this.phase !== 'serve_ready' || this.score.server !== playerIndex) {
      return false;
    }
    const p = this.players[playerIndex];
    const profile = this.profiles[playerIndex];
    const sign = playerIndex === 0 ? 1 : -1;
    const handOffset = (profile.handedness === 'right' ? -0.25 : 0.25) * sign;

    this.phase = 'serve_toss';
    this.phaseTimer = 0;

    this.ball.active = true;
    this.ball.pos = {
      x: p.pos.x + handOffset,
      y: 1.25,
      z: p.pos.z - 0.38 * sign,
    };
    this.ball.vel = { x: 0, y: PHYSICS.SERVE_TOSS_VELOCITY_Y, z: 0 };
    this.ball.spin = { x: 0, y: 0, z: 0 };
    this.ball.bounces = 0;
    this.ball.isServeBall = true;
    this.ball.serveSide = this.score.serveCourtSide;
    this.ball.touchedNet = false;

    this.setPlayerAnim(p, 'serve', 0.85, 1.0);
    this.pushEvent({
      type: 'serve_toss',
      side: playerIndex,
      pos: { ...this.ball.pos },
    });
    return true;
  }

  /**
   * Führt einen Schlag (Aufschlag, Grundschlag, Volley oder Smash) aus.
   */
  public applyShotCommand(cmd: ShotCommand): boolean {
    const p = this.players[cmd.playerIndex];
    const profile = this.profiles[cmd.playerIndex];

    if (cmd.seq !== undefined && cmd.seq > this.lastAckSeq[cmd.playerIndex]) {
      this.lastAckSeq[cmd.playerIndex] = cmd.seq;
    }

    // Aufschlag während serve_toss (oder Direkt-Swipe in serve_ready)
    if (
      (this.phase === 'serve_toss' || this.phase === 'serve_ready') &&
      this.score.server === cmd.playerIndex
    ) {
      if (this.phase === 'serve_ready') {
        // Komfortabler Direkt-Swipe: wirft und schlägt aus spielerspezifischer Profi-Treffhöhe (Größe & Aufschlag-Skill!)
        const sign = cmd.playerIndex === 0 ? 1 : -1;
        const playerServeY = clamp(
          PHYSICS.SERVE_OPTIMAL_Y +
            (profile.visuals.heightScale - 1.0) * 1.4 +
            (profile.attributes.serve - 85) * 0.008,
          2.74,
          3.10
        );
        this.ball.pos = {
          x: p.pos.x,
          y: playerServeY,
          z: p.pos.z - 0.35 * sign,
        };
      }
      if (this.ball.pos.y < 1.35) {
        return false;
      }

      const solved = computeShotVelocity({
        origin: { ...this.ball.pos },
        targetX: cmd.targetX,
        targetZ: cmd.targetZ,
        shotType: 'serve',
        power: cmd.power,
        timing: cmd.timing,
        timingOffset: cmd.timingOffset,
        profile,
        surface: this.location.physics,
        staminaRatio: p.stamina / p.maxStamina,
        isForehand: true,
        serveNumber: this.score.serveNumber,
        rng: this.rng,
      });

      this.ball.active = true;
      this.ball.vel = solved.vel;
      this.ball.spin = solved.spin;
      this.ball.bounces = 0;
      this.ball.lastBounceSide = null;
      this.ball.lastBouncePos = null;
      this.ball.lastHitter = cmd.playerIndex;
      this.ball.lastShotType = 'serve';
      this.ball.isServeBall = true;
      this.ball.touchedNet = false;
      this.ball.rallyCount = 1;
      this.ball.peakHeight = this.ball.pos.y;

      this.phase = 'rally';
      this.phaseTimer = 0;
      p.swingCooldown = 0.35;
      p.stamina = Math.max(8, p.stamina - 3.0);

      // Aufschlag-Initiative („Serve + 1“): Guter/perfekter 1. Aufschlag startet mit +1 Momentum!
      if (
        this.score.serveNumber === 1 &&
        (cmd.timing === 'perfect' || cmd.timing === 'good') &&
        cmd.power >= 0.65
      ) {
        p.momentum = Math.min(3, p.momentum + 1);
      }

      if (solved.speedKmh > this.score.stats[cmd.playerIndex].maxServeKmh) {
        this.score.stats[cmd.playerIndex].maxServeKmh = solved.speedKmh;
      }

      this.setPlayerAnim(p, 'serve', 0.65, 1.0);
      // Gegner macht beim Aufschlag einen realistischen Split-Step
      const opp = this.players[(1 - cmd.playerIndex) as PlayerIndex];
      this.setPlayerAnim(opp, 'split_step', 0.25, 0.8);

      this.pushEvent({
        type: 'hit',
        side: cmd.playerIndex,
        pos: { ...this.ball.pos },
        speedKmh: solved.speedKmh,
        shotType: 'serve',
        timing: cmd.timing,
        label: `${solved.speedKmh} km/h`,
      });
      return true;
    }

    // Regulärer Ballwechsel (Rally)
    if (this.phase !== 'rally' || !this.ball.active || p.swingCooldown > 0) {
      return false;
    }

    // Nicht zweimal hintereinander schlagen
    if (this.ball.lastHitter === cmd.playerIndex) {
      return false;
    }

    // Ball muss sich auf der eigenen Spielfeldhälfte (oder knapp am Netz) befinden
    const sign = cmd.playerIndex === 0 ? 1 : -1;
    if (sign > 0 && this.ball.pos.z < -0.2) return false;
    if (sign < 0 && this.ball.pos.z > 0.2) return false;

    // Physikalische Höhen-Prüfung: Taktische Lobs (> ~2,75–2,92 m) fliegen unberührbar über den Netzspieler!
    const maxOverheadY = getMaxOverheadReachY(profile);
    if (this.ball.pos.y > maxOverheadY) return false;

    // Reichweiten-Prüfung: Am Netz eng & volley-abhängig (~1,58–1,94 m), an der Grundlinie ~2,28 m
    const isNearNet = Math.abs(p.pos.z) < 6.1 || p.atNet;
    const isVolleyContact = this.ball.bounces === 0 && isNearNet;
    const distXZ = Math.hypot(this.ball.pos.x - p.pos.x, this.ball.pos.z - p.pos.z);
    const maxReach = isVolleyContact
      ? getNetContactReach(profile, 0.16)
      : PHYSICS.CONTACT_REACH_XZ + 0.40;
    if (distXZ > maxReach) return false;

    // Return beim Aufschlag darf nicht als Volley vor dem ersten Absprung geschlagen werden
    if (this.ball.isServeBall && this.ball.bounces === 0) {
      return false;
    }

    // Symmetrischer Defensiv-/Stretch-Druck + echter Netz-Druck gegen tiefe/schnelle Passierschläge
    const incomingSpeedXZ = Math.hypot(this.ball.vel.x, this.ball.vel.z);
    const runSpeed = Math.hypot(p.vel.x, p.vel.z);
    const reachRatio = clamp(distXZ / Math.max(0.5, maxReach), 0, 1);
    const reachStretch = clamp((reachRatio - 0.68) / 0.32, 0, 1);
    const runStretch = clamp((runSpeed - 5.2) / 3.4, 0, 1);
    const paceStretch = clamp((incomingSpeedXZ - 33) / 10, 0, 1);
    const baseStretch = clamp(
      Math.max(reachStretch * 0.85, runStretch * 0.65) + paceStretch * 0.32,
      0,
      1
    );

    const lowVolleyStress =
      isVolleyContact && this.ball.pos.y < 0.88
        ? clamp((0.88 - this.ball.pos.y) / 0.55, 0, 1)
        : 0;
    const fastPassStress =
      isVolleyContact && incomingSpeedXZ > 24 ? clamp((incomingSpeedXZ - 24) / 14, 0, 1) : 0;
    const volleySkillWeakness = isVolleyContact
      ? clamp((90 - profile.attributes.volley) / 30, 0, 1)
      : 0;
    const netPressure = isVolleyContact
      ? clamp(lowVolleyStress * 0.65 + fastPassStress * 0.55 + volleySkillWeakness * 0.30, 0, 0.95)
      : 0;
    const stretchPressure = clamp(Math.max(baseStretch, netPressure), 0, 1);

    // Vorhand oder Rückhand bestimmen (abhängig von Händigkeit & Spieler-Orientierung)
    const relX = (this.ball.pos.x - p.pos.x) * sign;
    const isForehand = profile.handedness === 'right' ? relX >= -0.15 : relX <= 0.15;

    // Effektive Schlagart bestimmen (Am Netz -> Volley oder Smash!)
    let effectiveShot: ShotType = cmd.shotType;
    if (isVolleyContact) {
      if (this.ball.pos.y >= PHYSICS.SMASH_MIN_Y && cmd.shotType !== 'lob') {
        effectiveShot = 'smash';
      } else if (cmd.shotType !== 'lob' && cmd.shotType !== 'dropshot') {
        effectiveShot = 'volley';
      }
    } else if (effectiveShot === 'serve') {
      effectiveShot = 'topspin';
    }

    // 3-Schlag-Momentum-Weapon-Shot prüfen & aktualisieren
    const isWeaponShot =
      (p.momentum >= 3 || cmd.weaponCharged === true) &&
      effectiveShot !== 'dropshot' &&
      effectiveShot !== 'lob';

    if (isWeaponShot) {
      p.momentum = 0;
    } else if (
      stretchPressure <= 0.55 &&
      (cmd.timing === 'perfect' || cmd.timing === 'good') &&
      cmd.power >= 0.58
    ) {
      p.momentum = Math.min(3, p.momentum + 1);
    } else if (cmd.timing === 'early' || cmd.timing === 'late') {
      p.momentum = Math.max(0, p.momentum - 1);
    }

    // Prüfen, ob ein schneller 1. Aufschlag returniert wird (realistischer Block-Return-Druck!)
    const returningFastServe = this.ball.isServeBall && incomingSpeedXZ > 22;

    const solved = computeShotVelocity({
      origin: { ...this.ball.pos },
      targetX: cmd.targetX,
      targetZ: cmd.targetZ,
      shotType: effectiveShot,
      power: cmd.power,
      timing: cmd.timing,
      timingOffset: cmd.timingOffset,
      profile,
      surface: this.location.physics,
      staminaRatio: p.stamina / p.maxStamina,
      isForehand,
      weaponCharged: isWeaponShot,
      returningFastServe,
      stretchPressure,
      rng: this.rng,
    });

    this.ball.vel = solved.vel;
    this.ball.spin = solved.spin;
    this.ball.bounces = 0;
    this.ball.lastBounceSide = null;
    this.ball.lastBouncePos = null;
    this.ball.lastHitter = cmd.playerIndex;
    this.ball.lastShotType = effectiveShot;
    this.ball.isServeBall = false;
    this.ball.touchedNet = false;
    this.ball.rallyCount += 1;
    this.ball.peakHeight = this.ball.pos.y;

    p.swingCooldown = 0.34;
    const staminaCost =
      (1.8 + cmd.power * 2.2) * (1.45 - (profile.attributes.stamina / 100) * 0.95);
    p.stamina = Math.max(5, p.stamina - staminaCost);

    // Passende 3D-Animation wählen
    let animType: PlayerAnimType = isForehand ? 'forehand' : 'backhand';
    if (effectiveShot === 'smash') animType = 'smash';
    else if (effectiveShot === 'volley') animType = isForehand ? 'volley_fh' : 'volley_bh';
    this.setPlayerAnim(p, animType, effectiveShot === 'volley' ? 0.42 : 0.58, clamp(cmd.power, 0.5, 1.0));

    // Gegner macht Split-Step zur Vorbereitung
    const opp = this.players[(1 - cmd.playerIndex) as PlayerIndex];
    if (opp.anim.type === 'idle' || opp.anim.type === 'run') {
      this.setPlayerAnim(opp, 'split_step', 0.22, 0.7);
    }

    this.pushEvent({
      type: 'hit',
      side: cmd.playerIndex,
      pos: { ...this.ball.pos },
      speedKmh: solved.speedKmh,
      shotType: effectiveShot,
      timing: cmd.timing,
      isWeaponShot,
      label: isWeaponShot ? `WEAPON · ${solved.speedKmh} KM/H` : `${solved.speedKmh} km/h`,
    });
    return true;
  }

  /**
   * Simuliert einen festen Zeitschritt (60 Hz) für Spielerbewegung, Ballphysik und Regelauswertung.
   */
  public step(dt: number): MatchEvent[] {
    this.tick += 1;
    this.phaseTimer += dt;

    // 1. Spielerbewegung, Rutschverhalten & Animations-Timer aktualisieren
    for (const p of this.players) {
      this.stepPlayer(p, dt);
    }

    // 2. Punkt-Pause nach Punktende -> automatisch zum nächsten Aufschlag übergehen
    if (this.phase === 'point_over') {
      if (this.phaseTimer >= 1.85) {
        this.setupForNextPoint();
      }
      return this.flushEvents();
    }

    if (this.phase === 'match_over' || this.phase === 'paused_reconnect') {
      return this.flushEvents();
    }

    // 3. Ballwurf beim Aufschlag (serve_toss)
    if (this.phase === 'serve_toss') {
      this.ball.vel.y -= PHYSICS.GRAVITY * dt;
      this.ball.pos.y += this.ball.vel.y * dt;
      // Ball wieder gefangen/fallen gelassen ohne Schlag -> zurück zu serve_ready
      if (this.ball.pos.y <= 0.4 && this.ball.vel.y < 0) {
        this.phase = 'serve_ready';
        this.setupForNextPoint();
      }
      return this.flushEvents();
    }

    // 4. Ballphysik während Rally
    if (this.phase === 'rally' && this.ball.active) {
      const prevBounces = this.ball.bounces;
      const stepRes = stepBallPhysics(this.ball, this.location.physics, dt);

      if (stepRes.netCord) {
        this.pushEvent({
          type: 'net_cord',
          pos: { ...this.ball.pos },
        });
      }

      if (stepRes.netFault) {
        this.pushEvent({
          type: 'net_fault',
          side: this.ball.lastHitter ?? undefined,
          pos: { ...this.ball.pos },
        });
        this.resolveNetFault();
        return this.flushEvents();
      }

      if (stepRes.bounced && stepRes.bouncePos) {
        const hitter = this.ball.lastHitter ?? 0;
        const targetSide: PlayerIndex = (1 - hitter) as PlayerIndex;

        // Hawk-Eye-Check für hauchdünne Linienbälle (< 8 cm) beim ersten Aufprall!
        const hawkEye =
          prevBounces === 0 &&
          stepRes.bounceSide !== hitter &&
          this.config.mode !== 'training'
            ? evaluateHawkEyeCall(
                stepRes.bouncePos,
                targetSide,
                this.ball.isServeBall,
                hitter,
                this.ball.serveSide
              )
            : null;

        this.pushEvent({
          type: 'bounce',
          side: stepRes.bounceSide ?? undefined,
          pos: { ...stepRes.bouncePos },
          surface: this.location.surface,
          hawkEye: hawkEye ?? undefined,
        });

        // Erster Aufprall: In/Out-Prüfung oder Aufschlagfeld-Prüfung!
        if (prevBounces === 0) {
          // Ball ist auf eigener Seite aufgekommen
          if (stepRes.bounceSide === hitter) {
            this.resolveBallOutOrFault(hitter, 'Netz / Eigene Seite');
            return this.flushEvents();
          }

          if (this.ball.isServeBall) {
            const inBox = isPointInServiceBox(
              stepRes.bouncePos.x,
              stepRes.bouncePos.z,
              hitter,
              this.ball.serveSide
            );
            if (!inBox) {
              this.resolveServeFaultEvent(Boolean(hawkEye));
              return this.flushEvents();
            }
            if (this.ball.touchedNet) {
              // Gültiges Aufschlagfeld + Netzberührung = Let (Wiederholung)
              recordServeLet(this.score);
              this.pushEvent({ type: 'let', label: 'NETZ · WIEDERHOLUNG' });
              this.enterPointOver(1.2);
              return this.flushEvents();
            }
          } else {
            const inCourt = isPointInSinglesCourt(
              stepRes.bouncePos.x,
              stepRes.bouncePos.z,
              targetSide
            );
            if (!inCourt) {
              this.pushEvent({
                type: 'out',
                side: hitter,
                pos: { ...stepRes.bouncePos },
                label: 'AUS!',
                hawkEye: hawkEye ?? undefined,
              });
              this.resolveBallOutOrFault(hitter, 'Aus', Boolean(hawkEye));
              return this.flushEvents();
            }
          }
        } else if (prevBounces >= 1) {
          // Zweiter Aufprall im Feld -> Punkt für den letzten Schläger (Winner / Ass)!
          const isAce = this.ball.isServeBall && this.ball.rallyCount === 1;
          const hitterPlayer = this.players[hitter];
          const isNetPoint = hitterPlayer.atNet || Math.abs(hitterPlayer.pos.z) < 5.5;

          if (this.config.mode === 'training') {
            this.pushEvent({
              type: isAce ? 'ace' : 'winner',
              side: hitter,
              label: isAce ? 'ASS! (Training)' : 'WINNER! (Training)',
            });
            this.enterPointOver(1.0);
            return this.flushEvents();
          }

          const callout = isAce ? 'ASS!' : isNetPoint ? 'NETZ-WINNER!' : 'WINNER!';
          const res = awardPoint(this.score, hitter, isAce ? 'Ass' : 'Winner (2x Boden)', {
            isAce,
            isWinner: true,
            isNetPoint,
            rallyLength: this.ball.rallyCount,
            callout,
          });
          this.pushEvent({
            type: isAce ? 'ace' : 'winner',
            side: hitter,
            pos: { ...stepRes.bouncePos },
            label: callout,
          });
          this.finishPoint(res.matchWon);
          return this.flushEvents();
        }
      }

      // Sicherheits-Abbruch falls Ball weit aus dem Stadion fliegt
      if (Math.abs(this.ball.pos.x) > 18 || Math.abs(this.ball.pos.z) > 25) {
        const hitter = this.ball.lastHitter ?? 0;
        if (this.ball.bounces === 0) {
          this.resolveBallOutOrFault(hitter, 'Weit Aus');
        } else {
          // Ball war bereits gut im Feld und flog unerreichbar ins Aus -> Winner!
          if (this.config.mode === 'training') {
            this.enterPointOver(1.0);
          } else {
            const isAce = this.ball.isServeBall && this.ball.rallyCount === 1;
            const res = awardPoint(this.score, hitter, isAce ? 'Ass' : 'Winner', {
              isAce,
              isWinner: true,
              rallyLength: this.ball.rallyCount,
              callout: isAce ? 'ASS!' : 'WINNER!',
            });
            this.pushEvent({
              type: isAce ? 'ace' : 'winner',
              side: hitter,
              label: isAce ? 'ASS!' : 'WINNER!',
            });
            this.finishPoint(res.matchWon);
          }
        }
      }
    }

    return this.flushEvents();
  }

  private stepPlayer(p: PlayerSimState, dt: number): void {
    const profile = this.profiles[p.index];
    const surface = this.location.physics;

    if (p.swingCooldown > 0) {
      p.swingCooldown = Math.max(0, p.swingCooldown - dt);
    }

    const dx = p.targetPos.x - p.pos.x;
    const dz = p.targetPos.z - p.pos.z;
    const dist = Math.hypot(dx, dz);

    // Maximale Laufgeschwindigkeit mit klarer Spieler-Spreizung (~20%), Heimatbelag-Bonus & Netz-Seitendämpfung
    const onFavoriteSurface = profile.favoriteSurface === surface.type;
    const staminaMult = 0.72 + 0.28 * (p.stamina / p.maxStamina);
    const baseSpeed = 4.55 + Math.pow(profile.attributes.speed / 100, 1.4) * 4.45;
    const homeFootworkMult = onFavoriteSurface ? 1.04 : 1.0;
    const netLateralMult = p.atNet ? 0.74 + (profile.attributes.volley / 100) * 0.14 : 1.0;
    const maxSpeed = baseSpeed * staminaMult * homeFootworkMult * netLateralMult * p.speedScale;

    let desiredVx = 0;
    let desiredVz = 0;
    if (dist > 0.08) {
      const speed = Math.min(maxSpeed, dist * 7.5);
      desiredVx = (dx / dist) * speed;
      desiredVz = (dz / dist) * speed;
    }

    // Belagabhängige Bodenhaftung & Rutschverhalten (Heimatbelag verbessert Traktion spürbar!)
    const frictionMult = onFavoriteSurface ? 1.08 : 1.0;
    const accelRate = (14.5 * surface.playerFriction * frictionMult) / (1 + surface.slideFactor * 0.45);
    const prevSpeed = Math.hypot(p.vel.x, p.vel.z);
    const velDot =
      prevSpeed > 2.4 && dist > 0.2
        ? (p.vel.x * desiredVx + p.vel.z * desiredVz) / (prevSpeed * Math.max(0.1, Math.hypot(desiredVx, desiredVz)))
        : 1;

    // Rutsch-Erkennung (besonders auf Sandplatz!)
    p.isSliding =
      surface.slideFactor > 0.5 &&
      prevSpeed > 3.6 &&
      (velDot < 0.25 || dist < 0.7);

    const blend = clamp(accelRate * dt, 0, 1);
    p.vel.x += (desiredVx - p.vel.x) * blend;
    p.vel.z += (desiredVz - p.vel.z) * blend;

    p.pos.x = clamp(p.pos.x + p.vel.x * dt, -COURT.MAX_PLAYER_X, COURT.MAX_PLAYER_X);
    const sign = p.index === 0 ? 1 : -1;
    if (sign > 0) {
      p.pos.z = clamp(p.pos.z + p.vel.z * dt, COURT.MIN_NET_Z, COURT.MAX_PLAYER_Z);
    } else {
      p.pos.z = clamp(p.pos.z + p.vel.z * dt, -COURT.MAX_PLAYER_Z, -COURT.MIN_NET_Z);
    }

    // Ausdauer-Verbrauch beim Sprinten (starke Spreizung zwischen Stamina 79 und 99!)
    const curSpeed = Math.hypot(p.vel.x, p.vel.z);
    if (this.phase === 'rally' && curSpeed > 4.2) {
      p.stamina = Math.max(
        5,
        p.stamina - dt * 1.9 * (1.42 - (profile.attributes.stamina / 100) * 0.92)
      );
    }

    // Blickrichtung leicht zum Netz / Ball
    p.facingAngle = p.index === 0 ? Math.PI : 0;

    // Animations-Zustand aktualisieren
    p.anim.timer += dt;
    const isActionAnim =
      p.anim.type === 'forehand' ||
      p.anim.type === 'backhand' ||
      p.anim.type === 'serve' ||
      p.anim.type === 'volley_fh' ||
      p.anim.type === 'volley_bh' ||
      p.anim.type === 'smash' ||
      p.anim.type === 'split_step';

    if (isActionAnim && p.anim.timer < p.anim.duration) {
      return;
    }

    if (p.isSliding) {
      p.anim.type = 'slide';
      p.anim.duration = 0.35;
    } else if (curSpeed > 0.55) {
      p.anim.type = 'run';
      p.anim.intensity = clamp(curSpeed / maxSpeed, 0.3, 1.0);
      p.anim.duration = 0.5;
    } else {
      p.anim.type = 'idle';
      p.anim.intensity = 1.0;
      p.anim.duration = 1.0;
    }
  }

  private resolveNetFault(): void {
    const hitter = this.ball.lastHitter ?? 0;
    if (this.ball.isServeBall) {
      this.resolveServeFaultEvent();
    } else {
      this.resolveBallOutOrFault(hitter, 'Netz');
    }
  }

  private resolveServeFaultEvent(extendForHawkEye = false): void {
    if (this.config.mode === 'training') {
      this.pushEvent({ type: 'fault', label: 'AUFSCHLAGFEHLER (Training)' });
      this.enterPointOver(1.0);
      return;
    }
    const res = recordServeFault(this.score);
    this.pushEvent({
      type: res.isDoubleFault ? 'double_fault' : 'fault',
      side: this.score.server,
      label: this.score.lastCallout,
    });
    this.finishPoint(res.matchWon, extendForHawkEye);
  }

  private resolveBallOutOrFault(hitter: PlayerIndex, reason: string, extendForHawkEye = false): void {
    if (this.config.mode === 'training') {
      this.pushEvent({ type: 'out', side: hitter, label: `${reason.toUpperCase()} (Training)` });
      this.enterPointOver(1.0);
      return;
    }
    if (this.ball.isServeBall) {
      this.resolveServeFaultEvent(extendForHawkEye);
      return;
    }
    const winner: PlayerIndex = (1 - hitter) as PlayerIndex;
    const res = awardPoint(this.score, winner, reason, {
      isUnforcedError: true,
      rallyLength: this.ball.rallyCount,
      callout: reason === 'Netz' ? 'NETZFEHLER' : 'AUS!',
    });
    this.pushEvent({
      type: 'point',
      side: winner,
      label: this.score.lastCallout,
    });
    this.finishPoint(res.matchWon, extendForHawkEye);
  }

  private finishPoint(matchWon: boolean, extendForHawkEye = false): void {
    if (matchWon) {
      this.phase = 'match_over';
      this.phaseTimer = 0;
      this.ball.active = false;
      this.pushEvent({
        type: 'match_over',
        side: this.score.matchWinner ?? 0,
        label: 'SPIEL, SATZ & SIEG!',
      });
    } else {
      this.enterPointOver(extendForHawkEye ? 2.4 : 1.85);
    }
  }

  private enterPointOver(delayOverride?: number): void {
    this.phase = 'point_over';
    this.phaseTimer = delayOverride ? Math.max(-0.8, 1.85 - delayOverride) : 0;
    this.ball.active = false;
  }

  private setPlayerAnim(
    p: PlayerSimState,
    type: PlayerAnimType,
    duration: number,
    intensity: number
  ): void {
    p.anim.type = type;
    p.anim.timer = 0;
    p.anim.duration = duration;
    p.anim.intensity = intensity;
  }

  private pushEvent(ev: Omit<MatchEvent, 'id'>): void {
    this.eventQueue.push({ id: this.nextEventId++, ...ev });
  }

  private flushEvents(): MatchEvent[] {
    if (this.eventQueue.length === 0) return [];
    const out = this.eventQueue;
    this.eventQueue = [];
    return out;
  }

  /**
   * Erzeugt einen kompakten Netzwerk-Snapshot für die Client-Synchronisation.
   */
  public createSnapshot(
    events: MatchEvent[] = [],
    reconnectInfo?: { countdownMs: number; disconnectedPlayer: PlayerIndex }
  ): NetworkSnapshot {
    const toPlayerNet = (p: PlayerSimState): PlayerNetState => ({
      x: round3(p.pos.x),
      z: round3(p.pos.z),
      vx: round3(p.vel.x),
      vz: round3(p.vel.z),
      stamina: Math.round(p.stamina),
      atNet: p.atNet,
      isSliding: p.isSliding,
      momentum: p.momentum,
      animType: p.anim.type,
      animTimer: round3(p.anim.timer),
      animDuration: round3(p.anim.duration),
      lastAckSeq: this.lastAckSeq[p.index],
    });

    return {
      tick: this.tick,
      serverTime: Date.now(),
      phase: this.phase,
      phaseTimer: round3(this.phaseTimer),
      ball: {
        x: round3(this.ball.pos.x),
        y: round3(this.ball.pos.y),
        z: round3(this.ball.pos.z),
        vx: round3(this.ball.vel.x),
        vy: round3(this.ball.vel.y),
        vz: round3(this.ball.vel.z),
        sx: round3(this.ball.spin.x),
        sy: round3(this.ball.spin.y),
        sz: round3(this.ball.spin.z),
        active: this.ball.active,
        bounces: this.ball.bounces,
        lastHitter: this.ball.lastHitter,
        lastShotType: this.ball.lastShotType,
        isServeBall: this.ball.isServeBall,
      },
      players: [toPlayerNet(this.players[0]), toPlayerNet(this.players[1])],
      score: structuredClone(this.score),
      events,
      reconnectCountdownMs: reconnectInfo?.countdownMs,
      disconnectedPlayer: reconnectInfo?.disconnectedPlayer ?? null,
    };
  }
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
