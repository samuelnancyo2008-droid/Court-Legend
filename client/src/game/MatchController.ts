import {
  AIController,
  COURT,
  MatchSimulation,
  PHYSICS,
  clamp,
  computeShotVelocity,
  generateTrajectoryPreview,
  getLocationById,
  getMaxOverheadReachY,
  getNetContactReach,
  getPlayerById,
  predictBallLanding,
  type MatchConfig,
  type MatchEvent,
  type MatchPhase,
  type NetworkSnapshot,
  type OnlineMatchStartPayload,
  type PlayerIndex,
  type ScoreState,
  type ShotType,
  type TimingQuality,
} from '@tennis/shared';
import { SceneManager, type GraphicsQuality } from '../engine/SceneManager.js';
import { CourtBuilder } from '../engine/CourtBuilder.js';
import { PlayerRig } from '../engine/PlayerRig.js';
import { CameraController } from '../engine/CameraController.js';
import { BallVisuals } from '../engine/BallVisuals.js';
import {
  SwipeController,
  evaluateTiming,
  type ShotModifierMode,
  type SwipeAimPreview,
  type SwipeShotPayload,
} from '../input/SwipeController.js';
import { AudioManager } from '../audio/AudioManager.js';
import type { MultiplayerClient, OnlineMatchEndPayload } from '../network/MultiplayerClient.js';

export interface HudSnapshot {
  isOnline: boolean;
  isTraining: boolean;
  localSlot: PlayerIndex;
  playerNames: [string, string];
  playerFlags: [string, string];
  score: ScoreState;
  phase: MatchPhase;
  localStamina: number;
  localMomentum: number; // 0..3 für die 3 minimalistischen Scoreboard-Punkte
  localAtNet: boolean;
  isLocalServing: boolean;
  hawkEyeBanner: { isIn: boolean; distanceMm: number } | null;
  pingMs: number;
  reconnectCountdownSec: number | null;
  lastCallout: string;
}

export type HudToastTone = 'subtle' | 'subtle_gold' | 'accent' | 'good' | 'warn' | 'gold';

export interface MatchControllerHooks {
  onHudUpdate: (hud: HudSnapshot) => void;
  onToast: (text: string, tone: HudToastTone) => void;
  onMatchFinished: (result: {
    isOnline: boolean;
    config: MatchConfig;
    localSlot: PlayerIndex;
    winnerSlot: PlayerIndex;
    score: ScoreState;
    reason: string;
    onlineRanking?: OnlineMatchEndPayload['ranking'];
  }) => void;
}

interface QueuedSwipe {
  payload: SwipeShotPayload;
  createdAt: number;
  expiresAt: number;
}

/**
 * Zentrale Spielsteuerung für alle Modi:
 * - Menü-3D-Vorschau (reagiert live auf Spieler- & Location-Wechsel)
 * - Offline Einzelmatch, Turnier-Karriere & Training (lokale 60-Hz-Simulation + KI)
 * - Online 1v1 Multiplayer (Authoritativer Server + Client-Prediction/Interpolation + Perspektiv-Spiegelung)
 */
export class MatchController {
  public readonly sceneManager: SceneManager;
  public readonly courtBuilder: CourtBuilder;
  public readonly cameraController: CameraController;
  public readonly ballVisuals: BallVisuals;
  public readonly audio: AudioManager;
  public readonly swipeController: SwipeController;

  private multiplayer: MultiplayerClient;
  private hooks: MatchControllerHooks;

  private playerRigs: [PlayerRig, PlayerRig];
  private sim: MatchSimulation | null = null;
  private ai: AIController | null = null;

  private mode: 'menu' | 'offline' | 'online' = 'menu';
  private paused = false;
  private localSlot: PlayerIndex = 0;
  private viewSign: 1 | -1 = 1; // +1 wenn localSlot===0, -1 wenn localSlot===1 (spiegelt Ansicht!)
  private activeConfig: MatchConfig | null = null;

  // Online-Sync & Prediction-Zustand
  private latestOnlineSnap: NetworkSnapshot | null = null;
  private lastProcessedEventId = 0;
  private onlineLocalRushNet = false;
  private onlineMoveSendTimer = 0;
  private manualNudgeX: number | null = null;
  private manualNudgeTimer = 0;
  private localPredictedX = 0;
  private localPredictedZ: number = COURT.BASELINE_READY_Z;
  private localAtNetGoal = false;

  // Swipe-Puffer, realistische Reaktionsverzögerung & Hawk-Eye-Anzeige
  private queuedSwipe: QueuedSwipe | null = null;
  private reactionTimer = 0;
  private lastTrackedIncomingRally = -1;
  private lastTrackedIncomingHitter: PlayerIndex | null = null;
  private hawkEyeBanner: { isIn: boolean; distanceMm: number; expiresAt: number } | null = null;
  private lastHudEmitTime = 0;
  private matchFinishedEmitted = false;
  private elapsedTime = 0;
  private lastFrameTime = performance.now();
  private accumulator = 0;
  private slideDustCooldown = 0;
  private rafId = 0;

  constructor(
    canvas: HTMLCanvasElement,
    audio: AudioManager,
    multiplayer: MultiplayerClient,
    hooks: MatchControllerHooks
  ) {
    this.audio = audio;
    this.multiplayer = multiplayer;
    this.hooks = hooks;

    this.sceneManager = new SceneManager(canvas);
    this.courtBuilder = new CourtBuilder(this.sceneManager.scene);
    this.cameraController = new CameraController(this.sceneManager.camera);
    this.ballVisuals = new BallVisuals(this.sceneManager.scene);

    const p0 = getPlayerById('carlos_valera');
    const p1 = getPlayerById('roger_valmont');
    this.playerRigs = [new PlayerRig(p0), new PlayerRig(p1)];
    this.sceneManager.scene.add(this.playerRigs[0].root);
    this.sceneManager.scene.add(this.playerRigs[1].root);

    this.swipeController = new SwipeController(canvas, {
      isMatchInputActive: () => this.mode !== 'menu' && !this.paused && !this.matchFinishedEmitted,
      isLocalServing: () => this.isLocalPlayerServing(),
      isServeTossPhase: () => this.getCurrentPhase() === 'serve_toss',
      isLocalAtNet: () => this.localAtNetGoal,
      getServeBoxXSign: () => this.getLocalServeBoxXSign(),
      onServeToss: () => this.handleLocalServeToss(),
      onAimPreview: (preview) => this.handleAimPreview(preview),
      onSwipeShot: (shot) => this.handleLocalSwipeShot(shot),
      onNetRushToggle: (rush) => this.setNetRush(rush),
      onManualMoveNudge: (vx) => {
        this.manualNudgeX = vx;
        this.manualNudgeTimer = 0.7;
      },
    });

    window.addEventListener('resize', () => this.sceneManager.resize());
    this.startLoop();
  }

  public setGraphicsQuality(q: GraphicsQuality): void {
    this.sceneManager.setQuality(q);
  }

  public setShotModifier(mode: ShotModifierMode): void {
    this.swipeController.setShotModifier(mode);
  }

  public getShotModifier(): ShotModifierMode {
    return this.swipeController.getShotModifier();
  }

  public setPaused(paused: boolean): void {
    // Online-Matches pausieren die Server-Simulation nicht (nur Menü-Overlay lokal)
    this.paused = paused;
  }

  public isPaused(): boolean {
    return this.paused;
  }

  /**
   * Zeigt das ausgewählte Stadion + den gewählten Profi/Legende live im Menü-Hintergrund.
   */
  public showMenuPreview(locationId: string, playerId: string, opponentId: string): void {
    this.mode = 'menu';
    this.paused = false;
    this.sim = null;
    this.ai = null;
    this.latestOnlineSnap = null;
    this.queuedSwipe = null;
    this.matchFinishedEmitted = false;
    this.courtBuilder.setServiceBoxHighlight(false, 'far', -1);
    this.ballVisuals.setAimPreview(false, 0, 0, 'topspin');
    this.ballVisuals.setTimingRing(false, 0, 0, false, 0);
    this.cameraController.clearHawkEye();
    this.hawkEyeBanner = null;
    this.ballVisuals.clearTrail();

    const loc = getLocationById(locationId);
    this.sceneManager.applyLocationLighting(loc);
    this.courtBuilder.buildLocation(loc);

    const prof0 = getPlayerById(playerId);
    const prof1 = getPlayerById(opponentId);
    this.playerRigs[0].setProfile(prof0);
    this.playerRigs[1].setProfile(prof1);

    this.cameraController.setMode('menu_orbit');
  }

  /**
   * Startet ein lokales Offline-Match (Einzelmatch, Turnier oder Training).
   */
  public startOfflineMatch(config: MatchConfig): void {
    this.audio.unlock();
    this.mode = 'offline';
    this.paused = false;
    this.localSlot = 0;
    this.viewSign = 1;
    this.activeConfig = config;
    this.matchFinishedEmitted = false;
    this.queuedSwipe = null;
    this.localAtNetGoal = false;
    this.manualNudgeX = null;

    const loc = getLocationById(config.locationId);
    this.sceneManager.applyLocationLighting(loc);
    this.courtBuilder.buildLocation(loc);

    this.playerRigs[0].setProfile(getPlayerById(config.playerIds[0]));
    this.playerRigs[1].setProfile(getPlayerById(config.playerIds[1]));

    this.sim = new MatchSimulation(config);
    this.ai = new AIController(config.difficulty);
    this.localPredictedX = this.sim.players[0].pos.x;
    this.localPredictedZ = this.sim.players[0].pos.z;

    this.ballVisuals.clearTrail();
    this.cameraController.setMode('match_play');
    this.emitHudNow();
  }

  /**
   * Startet oder setzt ein Online-1v1-Match fort (spiegelt Spieler 1 automatisch!).
   */
  public startOnlineMatch(payload: OnlineMatchStartPayload): void {
    this.audio.unlock();
    this.mode = 'online';
    this.paused = false;
    this.localSlot = payload.yourSlot;
    this.viewSign = payload.yourSlot === 0 ? 1 : -1;
    this.activeConfig = payload.config;
    this.matchFinishedEmitted = false;
    this.queuedSwipe = null;
    this.onlineLocalRushNet = false;
    this.localAtNetGoal = false;
    this.manualNudgeX = null;
    this.lastProcessedEventId = 0;
    this.latestOnlineSnap = payload.snapshot;

    const loc = getLocationById(payload.config.locationId);
    this.sceneManager.applyLocationLighting(loc);
    this.courtBuilder.buildLocation(loc);

    // Lokaler Spieler wird immer als Rig 0 (unten, von hinten gesehen) gerendert!
    const localProfile = getPlayerById(payload.config.playerIds[this.localSlot]);
    const remoteProfile = getPlayerById(payload.config.playerIds[(1 - this.localSlot) as PlayerIndex]);
    this.playerRigs[0].setProfile(localProfile);
    this.playerRigs[1].setProfile(remoteProfile);

    const myNet = payload.snapshot.players[this.localSlot];
    this.localPredictedX = myNet.x * this.viewSign;
    this.localPredictedZ = myNet.z * this.viewSign;

    this.ballVisuals.clearTrail();
    this.cameraController.setMode('match_play');
    this.emitHudNow();
  }

  public onOnlineSnapshot(snap: NetworkSnapshot): void {
    if (this.mode !== 'online') return;
    this.latestOnlineSnap = snap;
    for (const ev of snap.events) {
      if (ev.id > this.lastProcessedEventId) {
        this.lastProcessedEventId = ev.id;
        this.handleMatchEvent(ev);
      }
    }
  }

  public onOnlineMatchEnded(payload: OnlineMatchEndPayload): void {
    if (this.mode !== 'online' || !this.activeConfig || this.matchFinishedEmitted) return;
    this.matchFinishedEmitted = true;
    const won = payload.winnerSlot === this.localSlot;
    this.audio.playCrowdApplause(won ? 'big' : 'small');
    this.hooks.onMatchFinished({
      isOnline: true,
      config: this.activeConfig,
      localSlot: this.localSlot,
      winnerSlot: payload.winnerSlot,
      score: payload.score,
      reason: payload.reason,
      onlineRanking: payload.ranking,
    });
  }

  /**
   * Aktiver Netzangriff / Rückzug zur Grundlinie (per HUD-Button, Doppeltipp oder W/S).
   */
  public setNetRush(rushNet: boolean): void {
    if (this.mode === 'menu' || this.paused) return;
    const phase = this.getCurrentPhase();
    if (phase !== 'rally') {
      this.localAtNetGoal = false;
      return;
    }
    if (this.localAtNetGoal !== rushNet) {
      this.localAtNetGoal = rushNet;
      this.onlineLocalRushNet = rushNet;
      this.audio.playUiClick();
      this.hooks.onToast(rushNet ? 'NETZ' : 'BASIS', 'subtle');
    }
  }

  private handleLocalServeToss(): void {
    this.audio.unlock();
    if (this.mode === 'offline' && this.sim) {
      this.sim.triggerServeToss(0);
    } else if (this.mode === 'online') {
      this.multiplayer.sendServeToss();
    }
  }

  private handleAimPreview(preview: SwipeAimPreview): void {
    if (!preview.active) {
      this.ballVisuals.setAimPreview(false, 0, 0, 'topspin');
      return;
    }

    const origin = this.getLocalBallViewPos();
    const loc = getLocationById(this.activeConfig?.locationId ?? 'paris_clay');
    const localProf = getPlayerById(this.activeConfig?.playerIds[this.localSlot] ?? 'carlos_valera');

    const solved = computeShotVelocity({
      origin: {
        x: origin.x,
        y: Math.max(0.85, origin.y),
        z: Math.max(1.5, origin.z),
      },
      targetX: preview.viewTargetX,
      targetZ: preview.viewTargetZ,
      shotType: preview.shotType,
      power: preview.power,
      timing: 'perfect',
      timingOffset: 0,
      profile: localProf,
      surface: loc.physics,
      staminaRatio: 1,
      isForehand: true,
      serveNumber: this.getCurrentScore()?.serveNumber ?? 1,
      rng: () => 0.5,
    });

    const arc = generateTrajectoryPreview(
      { x: origin.x, y: Math.max(0.85, origin.y), z: Math.max(1.5, origin.z) },
      solved.vel,
      solved.spin,
      loc.physics,
      24
    );

    this.ballVisuals.setAimPreview(
      true,
      preview.viewTargetX,
      preview.viewTargetZ,
      preview.shotType,
      arc
    );
  }

  private handleLocalSwipeShot(payload: SwipeShotPayload): void {
    this.audio.unlock();
    const phase = this.getCurrentPhase();

    // 1. Ultra-schneller Ein-Wisch-Direktaufschlag: belohnt kraftvolle Swipes ohne künstliche Strafe!
    if (this.isLocalPlayerServing() && (phase === 'serve_toss' || phase === 'serve_ready')) {
      const timing: TimingQuality = payload.power >= 0.62 ? 'perfect' : 'good';
      const offset = timing === 'perfect' ? 0 : 0.1;
      this.dispatchShotCommand(payload, timing, offset);
      this.showTimingToast(timing);
      return;
    }

    // 2. Rally-Schlag: Sofort ausführen wenn Ball in Schlagweite, sonst intelligent puffern!
    // Am Netz ist der Puffer kürzer (blitzschnelle Reflexe statt blindes Vorab-Wischen)
    if (phase === 'rally') {
      const hitCheck = this.tryExecuteRallyShot(payload, false);
      if (!hitCheck) {
        const now = performance.now();
        const bufferMs = this.localAtNetGoal ? 260 : 400;
        this.queuedSwipe = {
          payload,
          createdAt: now,
          expiresAt: now + bufferMs,
        };
      }
    }
  }

  private tryExecuteRallyShot(payload: SwipeShotPayload, isBuffered: boolean): boolean {
    const ballPos = this.getLocalBallViewPos();
    const ballVel = this.getLocalBallViewVel();
    const lastHitter = this.getBallLastHitter();

    if (lastHitter === this.localSlot) return false;
    // Ball muss zu uns fliegen oder auf unserer Hälfte sein
    if (ballPos.z < -0.15 && ballVel.z < 0.2) return false;

    const localProf = getPlayerById(this.activeConfig?.playerIds[this.localSlot] ?? 'carlos_valera');
    // Hohe Lobs über den Kopf können nicht einfach aus 4m Höhe gesmasht werden!
    if (ballPos.y > getMaxOverheadReachY(localProf)) return false;

    const pX = this.localPredictedX;
    const pZ = this.localPredictedZ;
    const distXZ = Math.hypot(ballPos.x - pX, ballPos.z - pZ);

    // Beim Aufschlag-Return erst nach dem 1. Aufprall schlagen
    const isServeBall = this.mode === 'offline' ? this.sim?.ball.isServeBall : this.latestOnlineSnap?.ball.isServeBall;
    const bounces = this.mode === 'offline' ? this.sim?.ball.bounces ?? 0 : this.latestOnlineSnap?.ball.bounces ?? 0;
    if (isServeBall && bounces === 0) return false;

    const isVolleyContact = bounces === 0 && (this.localAtNetGoal || Math.abs(pZ) < 6.1);
    const maxReach = isVolleyContact
      ? getNetContactReach(localProf, 0.12)
      : PHYSICS.CONTACT_REACH_XZ + 0.34;

    if (ballPos.z < 0 || distXZ > maxReach) return false;

    // Idealer Treffpunkt leicht vor dem Körper
    const idealZ = pZ - 0.55;

    // Bei gepuffertem Swipe warten wir kurz auf das Trefferfenster statt extrem früh abzubrechen
    if (isBuffered && ballVel.z > 0.5 && ballPos.z < idealZ - (isVolleyContact ? 0.35 : 0.50)) {
      const timeLeftMs = this.queuedSwipe ? this.queuedSwipe.expiresAt - performance.now() : 0;
      if (timeLeftMs > 55) {
        return false;
      }
    }

    // Anspruchsvolleres Timing-Fenster (besonders am Netz und gegen schnelle 1. Aufschläge)
    const incomingSpeedXZ = Math.hypot(ballVel.x, ballVel.z);
    const isHardServeReturn = Boolean(isServeBall) && incomingSpeedXZ > 22;
    const timingDivisor = isVolleyContact ? 1.45 : isHardServeReturn ? 1.65 : 2.05;
    const timingOffset = clamp((ballPos.z - idealZ) / timingDivisor, -1, 1);
    const timing = evaluateTiming(timingOffset);

    const executed = this.dispatchShotCommand(payload, timing, timingOffset);
    if (executed) {
      this.queuedSwipe = null;
      this.showTimingToast(timing);
      return true;
    }
    return false;
  }

  private dispatchShotCommand(
    payload: SwipeShotPayload,
    timing: TimingQuality,
    timingOffset: number
  ): boolean {
    // Lokale Ansichts-Zielkoordinaten in kanonisches Koordinatensystem übersetzen (* viewSign)
    const canonicalTargetX = payload.viewTargetX * this.viewSign;
    const canonicalTargetZ = payload.viewTargetZ * this.viewSign;

    if (this.mode === 'offline' && this.sim) {
      return this.sim.applyShotCommand({
        playerIndex: 0,
        targetX: canonicalTargetX,
        targetZ: canonicalTargetZ,
        power: payload.power,
        shotType: payload.shotType,
        timing,
        timingOffset,
      });
    }

    if (this.mode === 'online') {
      this.multiplayer.sendShot({
        targetX: canonicalTargetX,
        targetZ: canonicalTargetZ,
        power: payload.power,
        shotType: payload.shotType,
        timing,
        timingOffset,
      });
      // Sofortiges lokales Treffer-Feedback (Client-Side Prediction Gefühl)
      this.audio.playRacketHit(payload.shotType, payload.power, true);
      return true;
    }
    return false;
  }

  private showTimingToast(timing: TimingQuality): void {
    if (timing === 'perfect') {
      this.hooks.onToast('PERFEKT', 'subtle_gold');
    } else if (timing === 'good') {
      this.hooks.onToast('GUT', 'subtle');
    } else if (timing === 'early') {
      this.hooks.onToast('FRÜH', 'subtle');
    } else {
      this.hooks.onToast('SPÄT', 'subtle');
    }
  }

  // ==================== HAUPTSCHLEIFE (60 FPS) ====================

  private startLoop(): void {
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
      this.lastFrameTime = now;
      this.elapsedTime += dt;

      if (this.mode === 'menu') {
        this.updateMenuPreview(dt);
      } else if (this.mode === 'offline') {
        this.updateOffline(dt);
      } else if (this.mode === 'online') {
        this.updateOnline(dt);
      }

      this.courtBuilder.update(dt, this.elapsedTime);
      this.sceneManager.render();
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private updateMenuPreview(dt: number): void {
    this.playerRigs[0].update(
      {
        x: 0,
        z: 9.8,
        vx: 0,
        vz: 0,
        facingAngle: Math.PI,
        animType: 'idle',
        animTimer: this.elapsedTime,
        animDuration: 1,
        isSliding: false,
      },
      dt
    );
    this.playerRigs[1].update(
      {
        x: 0,
        z: -9.8,
        vx: 0,
        vz: 0,
        facingAngle: 0,
        animType: 'idle',
        animTimer: this.elapsedTime + 0.5,
        animDuration: 1,
        isSliding: false,
      },
      dt
    );
    this.ballVisuals.updateBall({ x: 0.4, y: 1.05 + Math.sin(this.elapsedTime * 3) * 0.15, z: 9.2 }, false, null, dt);
    this.cameraController.update(dt, { x: 0, z: 10, atNet: false }, { x: 0, y: 1, z: 0 });
  }

  private updateOffline(dt: number): void {
    if (!this.sim || !this.ai) return;

    if (!this.paused) {
      this.accumulator += dt;
      while (this.accumulator >= PHYSICS.FIXED_DT) {
        this.stepOfflineFixed(PHYSICS.FIXED_DT);
        this.accumulator -= PHYSICS.FIXED_DT;
      }
    }

    // Visuals rendern (lokaler Spieler ist immer Index 0 auf +Z)
    const p0 = this.sim.players[0];
    const p1 = this.sim.players[1];
    this.localPredictedX = p0.pos.x;
    this.localPredictedZ = p0.pos.z;

    this.playerRigs[0].update(
      {
        x: p0.pos.x,
        z: p0.pos.z,
        vx: p0.vel.x,
        vz: p0.vel.z,
        facingAngle: Math.PI,
        animType: p0.anim.type,
        animTimer: p0.anim.timer,
        animDuration: p0.anim.duration,
        isSliding: p0.isSliding,
      },
      dt
    );
    this.playerRigs[1].update(
      {
        x: p1.pos.x,
        z: p1.pos.z,
        vx: p1.vel.x,
        vz: p1.vel.z,
        facingAngle: 0,
        animType: p1.anim.type,
        animTimer: p1.anim.timer,
        animDuration: p1.anim.duration,
        isSliding: p1.isSliding,
      },
      dt
    );

    // Sandplatz-Rutsch-Staubpartikel
    this.slideDustCooldown = Math.max(0, this.slideDustCooldown - dt);
    if (this.slideDustCooldown <= 0) {
      if (p0.isSliding) {
        this.ballVisuals.spawnSlideDust(p0.pos.x, p0.pos.z, this.sim.location.palette.particleColor);
        this.slideDustCooldown = 0.08;
      } else if (p1.isSliding) {
        this.ballVisuals.spawnSlideDust(p1.pos.x, p1.pos.z, this.sim.location.palette.particleColor);
        this.slideDustCooldown = 0.08;
      }
    }

    this.ballVisuals.updateBall(
      this.sim.ball.pos,
      this.sim.ball.active && this.sim.phase === 'rally',
      this.sim.ball.lastShotType,
      dt
    );
    this.updateTimingRingVisual(p0.pos.x, p0.pos.z, this.sim.ball.pos, this.sim.ball.vel, this.sim.phase === 'rally');

    // Aktives Aufschlagfeld hervorheben wenn Spieler 0 aufschlägt
    const highlightServe =
      this.sim.score.server === 0 &&
      (this.sim.phase === 'serve_ready' || this.sim.phase === 'serve_toss');
    this.courtBuilder.setServiceBoxHighlight(highlightServe, 'far', this.getLocalServeBoxXSign());

    this.cameraController.setMode(highlightServe ? 'serve_focus' : 'match_play');
    this.cameraController.update(
      dt,
      { x: p0.pos.x, z: p0.pos.z, atNet: p0.atNet },
      this.sim.ball.pos
    );

    this.maybeEmitHud();
  }

  private stepOfflineFixed(dt: number): void {
    if (!this.sim || !this.ai) return;

    // 1. Intelligente Einhand-Beinarbeit für den lokalen Spieler (Grundlinie & Netzangriff)
    const desired = this.computeLocalAutoMoveTarget(dt);
    this.sim.applyMoveCommand({
      playerIndex: 0,
      targetX: desired.x,
      targetZ: desired.z,
      rushNet: this.localAtNetGoal,
    });

    // Gepufferten Swipe ausführen sobald Ball im Treffpunkt-Fenster ist!
    if (this.queuedSwipe) {
      if (performance.now() > this.queuedSwipe.expiresAt) {
        this.queuedSwipe = null;
      } else {
        this.tryExecuteRallyShot(this.queuedSwipe.payload, true);
      }
    }

    // 2. KI-Entscheidung für Gegner (Index 1)
    if (this.sim.phase === 'serve_ready' && this.sim.phaseTimer < 0.05) {
      this.ai.resetPoint();
      this.localAtNetGoal = false;
    }

    const aiDecision = this.ai.update({
      dt,
      aiIndex: 1,
      aiPlayer: this.sim.players[1],
      opponent: this.sim.players[0],
      profile: this.sim.profiles[1],
      ball: this.sim.ball,
      surface: this.sim.location.physics,
      score: this.sim.score,
      phase: this.sim.phase,
      trainingMode: this.sim.config.mode === 'training',
    });

    this.sim.applyMoveCommand(aiDecision.move);
    if (aiDecision.tossServe) {
      this.sim.triggerServeToss(1);
    }
    if (aiDecision.shot) {
      this.sim.applyShotCommand(aiDecision.shot);
    }

    // 3. Physik- & Regel-Step
    const events = this.sim.step(dt);
    for (const ev of events) {
      this.handleMatchEvent(ev);
    }

    if (this.sim.phase === 'match_over' && !this.matchFinishedEmitted && this.sim.score.matchWinner !== null) {
      this.matchFinishedEmitted = true;
      const won = this.sim.score.matchWinner === 0;
      this.audio.playCrowdApplause(won ? 'big' : 'small');
      this.hooks.onMatchFinished({
        isOnline: false,
        config: this.sim.config,
        localSlot: 0,
        winnerSlot: this.sim.score.matchWinner,
        score: structuredClone(this.sim.score),
        reason: this.sim.score.lastPointReason,
      });
    }
  }

  private updateOnline(dt: number): void {
    const snap = this.multiplayer.getInterpolatedSnapshot() ?? this.latestOnlineSnap;
    if (!snap) return;

    if (snap.phase === 'serve_ready') {
      this.localAtNetGoal = false;
      this.onlineLocalRushNet = false;
    }

    // Auto-Beinarbeit berechnen und mit ~20 Hz an den Server senden + lokal vorhersagen
    const desiredView = this.computeLocalAutoMoveTarget(dt);
    const localServerP = snap.players[this.localSlot];
    const remoteServerP = snap.players[(1 - this.localSlot) as PlayerIndex];

    // Client-Side Prediction + sanfte Server-Reconciliation für den eigenen Spieler
    const srvLocalViewX = localServerP.x * this.viewSign;
    const srvLocalViewZ = localServerP.z * this.viewSign;

    const dx = desiredView.x - this.localPredictedX;
    const dz = desiredView.z - this.localPredictedZ;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.08) {
      const moveStep = Math.min(dist, 7.6 * dt);
      this.localPredictedX += (dx / dist) * moveStep;
      this.localPredictedZ += (dz / dist) * moveStep;
    }
    // Sanft an den authoritativen Server-Stand angleichen (Reconciliation)
    this.localPredictedX += (srvLocalViewX - this.localPredictedX) * Math.min(1, dt * 11);
    this.localPredictedZ += (srvLocalViewZ - this.localPredictedZ) * Math.min(1, dt * 11);

    this.onlineMoveSendTimer += dt;
    if (this.onlineMoveSendTimer >= 0.05) {
      this.onlineMoveSendTimer = 0;
      this.multiplayer.sendMove({
        targetX: desiredView.x * this.viewSign,
        targetZ: desiredView.z * this.viewSign,
        rushNet: this.onlineLocalRushNet,
      });
    }

    // Gepufferten Swipe ausführen sobald Ball im Treffpunkt-Fenster ist
    if (this.queuedSwipe) {
      if (performance.now() > this.queuedSwipe.expiresAt) {
        this.queuedSwipe = null;
      } else {
        this.tryExecuteRallyShot(this.queuedSwipe.payload, true);
      }
    }

    // Beide Spieler in lokaler Perspektive rendern (eigener Spieler IMMER unten bei +Z!)
    this.playerRigs[0].update(
      {
        x: this.localPredictedX,
        z: this.localPredictedZ,
        vx: localServerP.vx * this.viewSign,
        vz: localServerP.vz * this.viewSign,
        facingAngle: Math.PI,
        animType: localServerP.animType,
        animTimer: localServerP.animTimer,
        animDuration: localServerP.animDuration,
        isSliding: localServerP.isSliding,
      },
      dt
    );

    this.playerRigs[1].update(
      {
        x: remoteServerP.x * this.viewSign,
        z: remoteServerP.z * this.viewSign,
        vx: remoteServerP.vx * this.viewSign,
        vz: remoteServerP.vz * this.viewSign,
        facingAngle: 0,
        animType: remoteServerP.animType,
        animTimer: remoteServerP.animTimer,
        animDuration: remoteServerP.animDuration,
        isSliding: remoteServerP.isSliding,
      },
      dt
    );

    const ballViewPos = {
      x: snap.ball.x * this.viewSign,
      y: snap.ball.y,
      z: snap.ball.z * this.viewSign,
    };

    this.ballVisuals.updateBall(
      ballViewPos,
      snap.ball.active && snap.phase === 'rally',
      snap.ball.lastShotType,
      dt
    );
    this.updateTimingRingVisual(
      this.localPredictedX,
      this.localPredictedZ,
      ballViewPos,
      this.getLocalBallViewVel(),
      snap.phase === 'rally'
    );

    const highlightServe =
      snap.score.server === this.localSlot &&
      (snap.phase === 'serve_ready' || snap.phase === 'serve_toss');
    this.courtBuilder.setServiceBoxHighlight(highlightServe, 'far', this.getLocalServeBoxXSign());

    this.cameraController.setMode(highlightServe ? 'serve_focus' : 'match_play');
    this.cameraController.update(
      dt,
      { x: this.localPredictedX, z: this.localPredictedZ, atNet: localServerP.atNet },
      ballViewPos
    );

    this.maybeEmitHud();
  }

  /**
   * Berechnet die optimale Laufziel-Koordinate in lokaler Ansicht (+Z Seite),
   * sodass Einhand-Mobile-Steuerung im Grundlinienspiel & beim Netzangriff natürlich bleibt.
   */
  private computeLocalAutoMoveTarget(dt: number): { x: number; z: number } {
    const phase = this.getCurrentPhase();
    const score = this.getCurrentScore();
    if (!score) return { x: 0, z: COURT.BASELINE_READY_Z };

    if (this.manualNudgeTimer > 0) {
      this.manualNudgeTimer = Math.max(0, this.manualNudgeTimer - dt);
      if (this.manualNudgeTimer <= 0) this.manualNudgeX = null;
    }

    if (phase === 'serve_ready' || phase === 'serve_toss') {
      if (score.server === this.localSlot) {
        const deuceSign = score.serveCourtSide === 'deuce' ? 1 : -1;
        const baseX = this.manualNudgeX !== null ? clamp(this.manualNudgeX, deuceSign > 0 ? 0.4 : -3.6, deuceSign > 0 ? 3.6 : -0.4) : 1.35 * deuceSign;
        return { x: baseX, z: COURT.SERVE_READY_Z };
      } else {
        const deuceSign = score.serveCourtSide === 'deuce' ? 1 : -1;
        return {
          x: this.manualNudgeX ?? 2.1 * deuceSign,
          z: COURT.BASELINE_READY_Z + 0.35,
        };
      }
    }

    if (phase !== 'rally') {
      this.reactionTimer = 0;
      this.lastTrackedIncomingRally = -1;
      this.lastTrackedIncomingHitter = null;
      return { x: 0, z: COURT.BASELINE_READY_Z };
    }

    const ballPos = this.getLocalBallViewPos();
    const ballVel = this.getLocalBallViewVel();
    const lastHitter = this.getBallLastHitter();
    const ballComingToMe = ballVel.z > 0.25 && lastHitter !== this.localSlot;

    const baseZ = this.localAtNetGoal ? COURT.NET_RUSH_Z : COURT.BASELINE_READY_Z;

    if (!ballComingToMe) {
      this.lastTrackedIncomingHitter = lastHitter;
      // Nach eigenem Aufschlag schnell in die Serve+1-Position im Zentrum bewegen!
      const isMyServe = lastHitter === this.localSlot && (this.mode === 'offline' ? this.sim?.ball.isServeBall : this.latestOnlineSnap?.ball.isServeBall);
      const shadeX = this.manualNudgeX ?? (isMyServe ? 0 : clamp(ballPos.x * 0.24, -1.65, 1.65));
      return { x: shadeX, z: baseZ };
    }

    // Natürliche Reaktionszeit bei gegnerischem Schlag (verhindert Frame-0-Teleport bei scharfen Winkeln & Wrong-Footing!)
    const isServeIncoming =
      this.mode === 'offline'
        ? Boolean(this.sim?.ball.isServeBall)
        : Boolean(this.latestOnlineSnap?.ball.isServeBall);
    const rallyNum = this.mode === 'offline' ? this.sim?.ball.rallyCount ?? 0 : this.latestOnlineSnap?.tick ?? 1;
    const isNewIncoming =
      this.mode === 'offline'
        ? rallyNum !== this.lastTrackedIncomingRally || lastHitter !== this.lastTrackedIncomingHitter
        : lastHitter !== this.lastTrackedIncomingHitter;

    if (isNewIncoming) {
      this.lastTrackedIncomingRally = rallyNum;
      this.lastTrackedIncomingHitter = lastHitter;

      const incomingSpd = Math.hypot(ballVel.x, ballVel.z);
      const localProf = getPlayerById(this.activeConfig?.playerIds[this.localSlot] ?? 'carlos_valera');
      if (isServeIncoming && incomingSpd > 23) {
        this.reactionTimer = clamp(0.16 + (incomingSpd - 23) * 0.0045, 0.16, 0.23);
      } else if (this.localAtNetGoal) {
        // Am Netz sind Reflexe knapp: gute Volley-Spieler reagieren schneller, Grundlinienspieler langsamer
        const volleyReflex = clamp((localProf.attributes.volley - 62) / 37, 0, 1);
        const paceNetDelay = incomingSpd > 24 ? clamp((incomingSpd - 24) * 0.004, 0, 0.05) : 0;
        this.reactionTimer = 0.19 - volleyReflex * 0.065 + paceNetDelay;
      } else {
        const localVelX =
          this.mode === 'offline'
            ? this.sim?.players[0].vel.x ?? 0
            : (this.latestOnlineSnap?.players[this.localSlot].vx ?? 0) * this.viewSign;
        const quickPredX = ballPos.x + ballVel.x * 0.45;
        const neededDirX = Math.sign(quickPredX - this.localPredictedX);
        const wrongFooted = Math.abs(localVelX) > 1.8 && neededDirX !== 0 && Math.sign(localVelX) !== neededDirX;
        const paceExtra = incomingSpd > 26 ? clamp((incomingSpd - 26) * 0.0055, 0, 0.065) : 0;
        this.reactionTimer = 0.075 + paceExtra + (wrongFooted ? 0.075 : 0);
      }
    }

    if (this.reactionTimer > 0) {
      this.reactionTimer = Math.max(0, this.reactionTimer - dt);
      const localVelX =
        this.mode === 'offline'
          ? this.sim?.players[0].vel.x ?? 0
          : (this.latestOnlineSnap?.players[this.localSlot].vx ?? 0) * this.viewSign;
      return {
        x: clamp(this.localPredictedX + localVelX * 0.08, -COURT.MAX_PLAYER_X + 0.4, COURT.MAX_PLAYER_X - 0.4),
        z: this.localPredictedZ,
      };
    }

    // Ball fliegt zu uns -> idealen Treffpunkt berechnen!
    const loc = getLocationById(this.activeConfig?.locationId ?? 'paris_clay');
    const simBall = {
      pos: ballPos,
      vel: ballVel,
      spin: this.getLocalBallViewSpin(),
      active: true,
      bounces: 0,
      lastBounceSide: null,
      lastBouncePos: null,
      lastHitter: null,
      lastShotType: null,
      touchedNet: false,
      isServeBall: false,
      serveSide: 'deuce' as const,
      rallyCount: 1,
      peakHeight: ballPos.y,
    };
    const pred = predictBallLanding(simBall, loc.physics, 2.2);

    // Wenn wir am Netz stehen und ein echter hoher Lob kommt -> erst nach erkennbarem Steigen zurücklaufen (kein Frame-0-Cheat!)
    if (
      this.localAtNetGoal &&
      pred.peakHeight > 3.6 &&
      pred.bouncePos.z > 7.2 &&
      (ballPos.y > 2.35 || ballPos.z > -3.5)
    ) {
      this.localAtNetGoal = false;
      this.onlineLocalRushNet = false;
      this.hooks.onToast('LOB · ZURÜCK', 'warn');
    }

    if (this.localAtNetGoal) {
      // Am Netz seitlich zum Ball verschieben
      const interceptNetX = clamp(
        ballPos.x + ballVel.x * Math.max(0, (COURT.NET_RUSH_Z - ballPos.z) / Math.max(4, ballVel.z)),
        -COURT.SINGLES_HALF_WIDTH - 0.5,
        COURT.SINGLES_HALF_WIDTH + 0.5
      );
      return { x: interceptNetX, z: COURT.NET_RUSH_Z };
    }

    // Grundlinien-Antizipation
    const targetX = clamp(pred.interceptPos.x, -COURT.MAX_PLAYER_X + 0.5, COURT.MAX_PLAYER_X - 0.5);
    const targetZ = clamp(pred.interceptPos.z + 0.5, COURT.MIN_NET_Z + 1.0, COURT.MAX_PLAYER_Z - 0.5);
    return { x: targetX, z: targetZ };
  }

  private handleMatchEvent(ev: MatchEvent): void {
    const loc = getLocationById(this.activeConfig?.locationId ?? 'paris_clay');
    const viewPos = ev.pos
      ? { x: ev.pos.x * this.viewSign, y: ev.pos.y, z: ev.pos.z * this.viewSign }
      : undefined;

    switch (ev.type) {
      case 'hit':
        if (this.mode === 'offline' || ev.side !== this.localSlot) {
          this.audio.playRacketHit(
            ev.isWeaponShot ? 'smash' : ev.shotType ?? 'topspin',
            ev.isWeaponShot ? 1.0 : 0.8,
            ev.side === this.localSlot
          );
        }
        if (ev.isWeaponShot && viewPos) {
          this.ballVisuals.triggerWeaponFlash(viewPos);
          if (ev.side === this.localSlot) {
            this.audio.vibrate([22, 18, 30]);
            this.hooks.onToast(`WEAPON · ${ev.speedKmh ?? ''} KM/H`, 'subtle_gold');
          }
        } else if (ev.shotType === 'serve' && ev.speedKmh) {
          this.hooks.onToast(`${ev.speedKmh} KM/H`, 'subtle');
        }
        break;
      case 'bounce':
        this.audio.playBounce(ev.surface ?? loc.surface);
        if (viewPos) {
          this.ballVisuals.spawnBounceEffect(viewPos, loc.palette.particleColor);
          if (ev.hawkEye) {
            this.ballVisuals.showHawkEyeMark(viewPos, ev.hawkEye.isIn, 1.5);
            this.hawkEyeBanner = {
              isIn: ev.hawkEye.isIn,
              distanceMm: ev.hawkEye.distanceMm,
              expiresAt: performance.now() + 1450,
            };
            // Bei knappem OUT/FEHLER (Punkt endet) schwenkt die 3D-Kamera direkt auf die Linie!
            if (!ev.hawkEye.isIn) {
              this.cameraController.triggerHawkEye(viewPos, 1.3);
            }
          }
        }
        break;
      case 'net_cord':
      case 'net_fault':
        this.audio.playNetCord();
        this.courtBuilder.triggerNetShake();
        break;
      case 'let':
        this.audio.announceUmpireCall('Netz, Wiederholung', false);
        this.hooks.onToast('NETZ · WIEDERHOLUNG', 'warn');
        break;
      case 'fault':
        this.audio.announceUmpireCall('Fehler', true);
        this.hooks.onToast('FEHLER · 2. AUFSCHLAG', 'warn');
        break;
      case 'double_fault':
        this.audio.announceUmpireCall('Doppelfehler', true);
        this.audio.playCrowdApplause('small');
        this.hooks.onToast('DOPPELFEHLER!', 'warn');
        break;
      case 'out':
        this.audio.announceUmpireCall('Aus', true);
        break;
      case 'ace':
        this.audio.announceUmpireCall('Ass!', false);
        this.audio.playCrowdApplause('big');
        this.hooks.onToast('ASS', 'gold');
        break;
      case 'winner':
        this.audio.playCrowdApplause('big');
        if (ev.label) this.hooks.onToast(ev.label, 'gold');
        break;
      case 'point':
        this.audio.playCrowdApplause('small');
        break;
      default:
        break;
    }
  }

  private updateTimingRingVisual(
    playerX: number,
    playerZ: number,
    ballPos: { x: number; y: number; z: number },
    ballVel: { x: number; y: number; z: number },
    isRally: boolean
  ): void {
    const incoming = isRally && this.getBallLastHitter() !== this.localSlot && ballVel.z > 0.3 && ballPos.z > -1.0;
    if (!incoming) {
      this.ballVisuals.setTimingRing(false, playerX, playerZ, false, 0);
      return;
    }
    const idealZ = playerZ - 0.55;
    const dist = Math.hypot(ballPos.x - playerX, ballPos.z - idealZ);
    const showRange = 6.5;
    if (dist > showRange) {
      this.ballVisuals.setTimingRing(false, playerX, playerZ, false, 0);
      return;
    }
    const closeness = clamp(1 - dist / showRange, 0, 1);
    const inSweetSpot = dist <= 2.7 && Math.abs(ballPos.z - idealZ) <= 1.25;
    this.ballVisuals.setTimingRing(true, playerX, playerZ, inSweetSpot, closeness);
  }

  private getCurrentPhase(): MatchPhase {
    if (this.mode === 'offline' && this.sim) return this.sim.phase;
    if (this.mode === 'online' && this.latestOnlineSnap) return this.latestOnlineSnap.phase;
    return 'serve_ready';
  }

  private getCurrentScore(): ScoreState | null {
    if (this.mode === 'offline' && this.sim) return this.sim.score;
    if (this.mode === 'online' && this.latestOnlineSnap) return this.latestOnlineSnap.score;
    return null;
  }

  private isLocalPlayerServing(): boolean {
    const score = this.getCurrentScore();
    const phase = this.getCurrentPhase();
    return Boolean(
      score &&
        score.server === this.localSlot &&
        (phase === 'serve_ready' || phase === 'serve_toss')
    );
  }

  private getLocalServeBoxXSign(): 1 | -1 {
    const score = this.getCurrentScore();
    if (!score) return -1;
    // In lokaler Perspektive (eigener Spieler unten auf +Z) schlägt Deuce immer diagonal nach LINKS (-1), Ad nach RECHTS (+1)
    return score.serveCourtSide === 'deuce' ? -1 : 1;
  }

  private getLocalBallViewPos(): { x: number; y: number; z: number } {
    if (this.mode === 'offline' && this.sim) {
      return { ...this.sim.ball.pos };
    }
    if (this.mode === 'online' && this.latestOnlineSnap) {
      const b = this.latestOnlineSnap.ball;
      return { x: b.x * this.viewSign, y: b.y, z: b.z * this.viewSign };
    }
    return { x: 0, y: 1, z: 10 };
  }

  private getLocalBallViewVel(): { x: number; y: number; z: number } {
    if (this.mode === 'offline' && this.sim) {
      return { ...this.sim.ball.vel };
    }
    if (this.mode === 'online' && this.latestOnlineSnap) {
      const b = this.latestOnlineSnap.ball;
      return { x: b.vx * this.viewSign, y: b.vy, z: b.vz * this.viewSign };
    }
    return { x: 0, y: 0, z: 0 };
  }

  private getLocalBallViewSpin(): { x: number; y: number; z: number } {
    if (this.mode === 'offline' && this.sim) {
      return { ...this.sim.ball.spin };
    }
    if (this.mode === 'online' && this.latestOnlineSnap) {
      const b = this.latestOnlineSnap.ball;
      return { x: b.sx, y: b.sy, z: b.sz };
    }
    return { x: 0, y: 0, z: 0 };
  }

  private getBallLastHitter(): PlayerIndex | null {
    if (this.mode === 'offline' && this.sim) return this.sim.ball.lastHitter;
    if (this.mode === 'online' && this.latestOnlineSnap) return this.latestOnlineSnap.ball.lastHitter;
    return null;
  }

  private maybeEmitHud(): void {
    const now = performance.now();
    if (now - this.lastHudEmitTime < 70) return;
    this.emitHudNow();
  }

  private emitHudNow(): void {
    const score = this.getCurrentScore();
    if (!score || !this.activeConfig) return;
    this.lastHudEmitTime = performance.now();

    const p0Prof = getPlayerById(this.activeConfig.playerIds[0]);
    const p1Prof = getPlayerById(this.activeConfig.playerIds[1]);
    const names: [string, string] = [
      this.activeConfig.playerNames?.[0] ?? p0Prof.shortName,
      this.activeConfig.playerNames?.[1] ?? p1Prof.shortName,
    ];
    const flags: [string, string] = [p0Prof.country, p1Prof.country];

    const phase = this.getCurrentPhase();
    const localStamina =
      this.mode === 'offline' && this.sim
        ? Math.round(this.sim.players[0].stamina)
        : this.latestOnlineSnap?.players[this.localSlot].stamina ?? 100;

    const localMomentum =
      this.mode === 'offline' && this.sim
        ? this.sim.players[0].momentum
        : this.latestOnlineSnap?.players[this.localSlot].momentum ?? 0;

    const nowMs = performance.now();
    const activeHawkEye =
      this.hawkEyeBanner && nowMs < this.hawkEyeBanner.expiresAt
        ? { isIn: this.hawkEyeBanner.isIn, distanceMm: this.hawkEyeBanner.distanceMm }
        : null;
    if (this.hawkEyeBanner && nowMs >= this.hawkEyeBanner.expiresAt) {
      this.hawkEyeBanner = null;
    }

    const reconnectCountdownSec =
      this.mode === 'online' && this.latestOnlineSnap?.reconnectCountdownMs !== undefined && phase === 'paused_reconnect'
        ? Math.ceil(this.latestOnlineSnap.reconnectCountdownMs / 1000)
        : null;

    this.hooks.onHudUpdate({
      isOnline: this.mode === 'online',
      isTraining: this.activeConfig.mode === 'training',
      localSlot: this.localSlot,
      playerNames: names,
      playerFlags: flags,
      score,
      phase,
      localStamina,
      localMomentum,
      localAtNet: this.localAtNetGoal,
      isLocalServing: this.isLocalPlayerServing(),
      hawkEyeBanner: activeHawkEye,
      pingMs: this.multiplayer.getPingMs(),
      reconnectCountdownSec,
      lastCallout: score.lastCallout,
    });
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.swipeController.dispose();
  }
}
