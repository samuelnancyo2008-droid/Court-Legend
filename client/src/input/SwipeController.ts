import { COURT, clamp, type ShotType, type TimingQuality } from '@tennis/shared';

export type ShotModifierMode = 'auto' | 'topspin' | 'slice' | 'lob';

export interface SwipeAimPreview {
  active: boolean;
  /** Ziel in lokaler Ansicht (-Z = Gegnerfeld, +X = rechts) */
  viewTargetX: number;
  viewTargetZ: number;
  power: number;
  shotType: ShotType;
}

export interface SwipeShotPayload {
  /** Ziel in lokaler Ansicht (-Z = Gegnerfeld) */
  viewTargetX: number;
  viewTargetZ: number;
  power: number;
  shotType: ShotType;
}

export interface SwipeControllerCallbacks {
  isMatchInputActive: () => boolean;
  isLocalServing: () => boolean;
  isServeTossPhase: () => boolean;
  isLocalAtNet: () => boolean;
  getServeBoxXSign: () => 1 | -1;
  onServeToss: () => void;
  onAimPreview: (preview: SwipeAimPreview) => void;
  onSwipeShot: (shot: SwipeShotPayload) => void;
  onNetRushToggle: (rushNet: boolean) => void;
  onManualMoveNudge?: (viewX: number) => void;
}

/**
 * Mobile-First Swipe-Steuerung (Touch & Maus identisch):
 * - Wischrichtung -> Zielrichtung (Cross, Longline, Mitte)
 * - Wischlänge & -geschwindigkeit -> Schlagstärke & Tiefe (kurz/sanft = Stoppball; lang/schnell = Topspin/Flat)
 * - Aufschlag -> Tippen für Ballwurf oder direktes Hochwischen ins Aufschlagfeld
 * - Netzangriff -> Doppeltipp in oberer Hälfte (oder HUD-Button / W-Taste)
 */
export class SwipeController {
  private canvas: HTMLCanvasElement;
  private cb: SwipeControllerCallbacks;

  private activePointerId: number | null = null;
  private startX = 0;
  private startY = 0;
  private startTime = 0;
  private lastX = 0;
  private lastY = 0;
  private isSwiping = false;

  private lastTapTime = 0;
  private lastTapY = 0;
  private shotModifier: ShotModifierMode = 'auto';

  private onDownBound: (e: PointerEvent) => void;
  private onMoveBound: (e: PointerEvent) => void;
  private onUpBound: (e: PointerEvent) => void;
  private onKeyDownBound: (e: KeyboardEvent) => void;

  constructor(canvas: HTMLCanvasElement, callbacks: SwipeControllerCallbacks) {
    this.canvas = canvas;
    this.cb = callbacks;

    this.onDownBound = (e) => this.handlePointerDown(e);
    this.onMoveBound = (e) => this.handlePointerMove(e);
    this.onUpBound = (e) => this.handlePointerUp(e);
    this.onKeyDownBound = (e) => this.handleKeyDown(e);

    canvas.addEventListener('pointerdown', this.onDownBound);
    window.addEventListener('pointermove', this.onMoveBound);
    window.addEventListener('pointerup', this.onUpBound);
    window.addEventListener('pointercancel', this.onUpBound);
    window.addEventListener('keydown', this.onKeyDownBound);
  }

  public setShotModifier(mode: ShotModifierMode): void {
    this.shotModifier = mode;
  }

  public getShotModifier(): ShotModifierMode {
    return this.shotModifier;
  }

  public dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.onDownBound);
    window.removeEventListener('pointermove', this.onMoveBound);
    window.removeEventListener('pointerup', this.onUpBound);
    window.removeEventListener('pointercancel', this.onUpBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
  }

  private handlePointerDown(e: PointerEvent): void {
    if (!this.cb.isMatchInputActive()) return;
    if (this.activePointerId !== null) return;

    this.activePointerId = e.pointerId;
    this.startX = e.clientX;
    this.startY = e.clientY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.startTime = performance.now();
    this.isSwiping = true;
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.isSwiping || e.pointerId !== this.activePointerId) return;
    this.lastX = e.clientX;
    this.lastY = e.clientY;

    const dx = this.lastX - this.startX;
    const dy = this.lastY - this.startY;
    const distPx = Math.hypot(dx, dy);

    if (distPx < 14) return;

    const elapsedMs = Math.max(25, performance.now() - this.startTime);
    const computed = this.computeAimFromSwipe(dx, dy, elapsedMs);
    this.cb.onAimPreview({
      active: true,
      ...computed,
    });
  }

  private handlePointerUp(e: PointerEvent): void {
    if (!this.isSwiping || e.pointerId !== this.activePointerId) return;
    this.activePointerId = null;
    this.isSwiping = false;

    this.cb.onAimPreview({
      active: false,
      viewTargetX: 0,
      viewTargetZ: -8,
      power: 0.7,
      shotType: 'topspin',
    });

    if (!this.cb.isMatchInputActive()) return;

    const dx = e.clientX - this.startX;
    const dy = e.clientY - this.startY;
    const distPx = Math.hypot(dx, dy);
    const elapsedMs = Math.max(30, performance.now() - this.startTime);
    const now = performance.now();

    // Kurzer Tap (< 18px) – beim Aufschlag reicht direktes Wischen (kein separater Ballwurf nötig)
    if (distPx < 18) {
      if (this.cb.isLocalServing()) {
        return;
      }

      // Doppeltipp im oberen Bildschirmteil -> Ans Netz vorrücken; unten -> Zurück zur Grundlinie
      const rect = this.canvas.getBoundingClientRect();
      const normY = (e.clientY - rect.top) / Math.max(1, rect.height);
      const normX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;

      if (now - this.lastTapTime < 340 && Math.abs(e.clientY - this.lastTapY) < 90) {
        this.lastTapTime = 0;
        if (normY < 0.56) {
          this.cb.onNetRushToggle(true);
        } else {
          this.cb.onNetRushToggle(false);
        }
        return;
      }

      this.lastTapTime = now;
      this.lastTapY = e.clientY;
      // Einfacher Tap im unteren Feld verschiebt Position sanft seitlich
      if (normY >= 0.58 && this.cb.onManualMoveNudge) {
        this.cb.onManualMoveNudge(clamp(normX * 4.4, -4.4, 4.4));
      }
      return;
    }

    // Echter Swipe nach oben (oder leicht seitlich) -> Schlag auslösen!
    if (dy <= 35) {
      const computed = this.computeAimFromSwipe(dx, dy, elapsedMs);
      this.cb.onSwipeShot(computed);
    } else if (dy > 65) {
      // Bewusster Swipe nach unten -> Rückzug zur Grundlinie
      this.cb.onNetRushToggle(false);
    }
  }

  /**
   * Übersetzt den Bildschirm-Wischvektor (dx, dy, Dauer) intuitiv in 3D-Spielfeldziel,
   * Schlaghärte und Schlagart.
   */
  private computeAimFromSwipe(dx: number, dy: number, elapsedMs: number): SwipeShotPayload {
    const rect = this.canvas.getBoundingClientRect();
    const minDim = Math.max(260, Math.min(rect.width, rect.height));

    // Aufwärts-Anteil (dy < 0 bedeutet Wischen nach oben ins gegnerische Feld)
    const upPx = Math.max(12, -dy);
    const lenPx = Math.hypot(dx, upPx);
    const normLen = clamp(lenPx / (minDim * 0.52), 0.15, 1.35);
    const speedPxPerSec = (lenPx / elapsedMs) * 1000;
    const normSpeed = clamp((speedPxPerSec - 220) / 1450, 0, 1);

    // Horizontale Wischrichtung -> scharfe Winkel bis an die Einzelseitenlinien!
    const angleRatio = clamp(dx / Math.max(46, upPx * 0.72), -1.16, 1.16);

    // 1. Aufschlag-Modus: Präzises Zielen von T-Linie bis Außenwinkel sauber innerhalb der Box!
    if (this.cb.isLocalServing()) {
      const boxSign = this.cb.getServeBoxXSign(); // -1 (links) oder +1 (rechts)
      const boxCenter = boxSign * (COURT.SINGLES_HALF_WIDTH * 0.5);
      const aimX = clamp(
        boxCenter + angleRatio * 1.85,
        boxSign < 0 ? -COURT.SINGLES_HALF_WIDTH + 0.28 : 0.28,
        boxSign < 0 ? -0.28 : COURT.SINGLES_HALF_WIDTH - 0.28
      );
      const depth = clamp(3.8 + normLen * 1.95 + normSpeed * 0.3, 3.2, COURT.SERVICE_LINE_Z - 0.42);
      const power = clamp(0.55 + normLen * 0.28 + normSpeed * 0.24, 0.50, 1.0);
      return {
        viewTargetX: aimX,
        viewTargetZ: -depth,
        power,
        shotType: 'serve',
      };
    }

    // 2. Regulärer Ballwechsel (Grundlinie & Netz) – rein intuitiv per Wischgeste
    const viewTargetX = clamp(angleRatio * (COURT.SINGLES_HALF_WIDTH - 0.08), -4.18, 4.18);

    // Automatische Gestenerkennung (ohne manuelle Spin/Slice/Lob-Leiste)
    let shotType: ShotType = 'topspin';
    const power = clamp(0.30 + normLen * 0.42 + normSpeed * 0.34, 0.28, 1.0);

    if (this.cb.isLocalAtNet()) {
      shotType = 'volley';
    } else if (normLen < 0.32 && normSpeed < 0.34) {
      // Kurzer, sanfter Swipe -> Stoppball (Drop Shot)
      shotType = 'dropshot';
    } else if (Math.abs(dx) > upPx * 1.08 && normSpeed < 0.58) {
      // Flacher seitlicher Swipe -> Slice
      shotType = 'slice';
    } else if (normLen > 0.88 && normSpeed < 0.26) {
      // Langer, bewusst ruhiger hoher Swipe -> Lob
      shotType = 'lob';
    } else if (normSpeed > 0.76 && normLen > 0.68) {
      shotType = 'flat';
    } else {
      shotType = 'topspin';
    }

    // Zieltiefe im gegnerischen Feld (-Z): schärfere Winkel fallen realistisch etwas kürzer ins Seitenfeld!
    const sharpAnglePull = Math.max(0, Math.abs(angleRatio) - 0.68) * 2.4;
    let depth = 5.4 + normLen * 5.2 + normSpeed * 1.0 - sharpAnglePull;
    if (shotType === 'dropshot') {
      depth = clamp(2.1 + normLen * 3.4, 1.9, 4.3);
    } else if (shotType === 'lob') {
      depth = clamp(9.4 + normLen * 1.9, 8.8, COURT.HALF_LENGTH - 0.35);
    } else if (shotType === 'volley') {
      depth = clamp(4.2 + normLen * 5.0 - sharpAnglePull * 0.6, 3.4, 10.6);
    } else {
      depth = clamp(depth, 4.2, COURT.HALF_LENGTH + 0.28);
    }

    return {
      viewTargetX,
      viewTargetZ: -depth,
      power,
      shotType,
    };
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (!this.cb.isMatchInputActive()) return;
    if (e.key === 'w' || e.key === 'W' || e.key === 'ArrowUp') {
      this.cb.onNetRushToggle(true);
    } else if (e.key === 's' || e.key === 'S' || e.key === 'ArrowDown') {
      this.cb.onNetRushToggle(false);
    }
  }
}

/**
 * Bewertet die Timing-Qualität anhand der Abweichung vom idealen Treffpunkt
 * (großzügiges Sweetspot-Fenster für flüssiges Mobile-Spielgefühl).
 */
export function evaluateTiming(offsetNormalized: number): TimingQuality {
  const abs = Math.abs(offsetNormalized);
  if (abs <= 0.42) return 'perfect';
  if (abs <= 0.80) return 'good';
  return offsetNormalized < 0 ? 'early' : 'late';
}
