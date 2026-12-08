import * as THREE from 'three';

export type CameraMode = 'menu_orbit' | 'match_play' | 'serve_focus' | 'hawk_eye';

/**
 * Erweiterte, leicht erhöhte Third-Person-Kamera von weiter hinten über dem eigenen Spieler
 * plus automatischer 3D-Hawk-Eye-Linien-Zoom bei hauchdünnen Bällen (< 8 cm).
 */
export class CameraController {
  private camera: THREE.PerspectiveCamera;
  private mode: CameraMode = 'menu_orbit';
  private currentPos = new THREE.Vector3(0, 8.6, 23.0);
  private currentLook = new THREE.Vector3(0, 0.8, -1.6);
  private orbitAngle = 0;

  // Hawk-Eye-Zoom-Zustand
  private hawkEyeTimer = 0;
  private hawkEyeTarget = new THREE.Vector3(0, 0.04, 0);

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
  }

  public setMode(mode: CameraMode): void {
    this.mode = mode;
  }

  public triggerHawkEye(pos: { x: number; z: number }, durationSec = 1.25): void {
    this.hawkEyeTarget.set(pos.x, 0.04, pos.z);
    this.hawkEyeTimer = durationSec;
  }

  public clearHawkEye(): void {
    this.hawkEyeTimer = 0;
  }

  public isHawkEyeActive(): boolean {
    return this.hawkEyeTimer > 0;
  }

  public update(
    dt: number,
    localPlayerPos: { x: number; z: number; atNet: boolean },
    ballPos: { x: number; y: number; z: number }
  ): void {
    const aspect = this.camera.aspect;
    const isPortrait = aspect < 0.85;

    // 1. Hawk-Eye-Linien-Zoom (überschreibt reguläre Match-Kamera für ~1,25 s)
    if (this.hawkEyeTimer > 0) {
      this.hawkEyeTimer = Math.max(0, this.hawkEyeTimer - dt);
      const targetFov = isPortrait ? 30 : 25;
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 10));
      this.camera.updateProjectionMatrix();

      const zOffset = this.hawkEyeTarget.z < 0 ? 3.2 : -3.2;
      const xOffset = this.hawkEyeTarget.x >= 0 ? -0.9 : 0.9;
      const zoomPos = new THREE.Vector3(
        this.hawkEyeTarget.x + xOffset,
        2.35,
        this.hawkEyeTarget.z + zOffset
      );
      const smooth = Math.min(1, dt * 11);
      this.currentPos.lerp(zoomPos, smooth);
      this.currentLook.lerp(this.hawkEyeTarget, smooth);
      this.camera.position.copy(this.currentPos);
      this.camera.lookAt(this.currentLook);
      return;
    }

    // 2. Menü-Stadion-Orbit
    if (this.mode === 'menu_orbit') {
      this.orbitAngle += dt * 0.14;
      const targetFov = isPortrait ? 52 : 41;
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 4));
      this.camera.updateProjectionMatrix();

      const targetPos = new THREE.Vector3(
        Math.sin(this.orbitAngle) * 16.5,
        9.4 + Math.sin(this.orbitAngle * 1.2) * 0.7,
        21.0 + Math.cos(this.orbitAngle) * 2.8
      );
      const targetLook = new THREE.Vector3(0, 1.0, -1.2);
      this.currentPos.lerp(targetPos, Math.min(1, dt * 3.2));
      this.currentLook.lerp(targetLook, Math.min(1, dt * 3.2));
      this.camera.position.copy(this.currentPos);
      this.camera.lookAt(this.currentLook);
      return;
    }

    // 3. Erweiterte 3rd-Person-Match-Perspektive
    const targetFov = isPortrait ? 55 : 41;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 5.5));
      this.camera.updateProjectionMatrix();
    }

    const netShift = localPlayerPos.atNet ? 1.35 : 0;
    const serveShift = this.mode === 'serve_focus' ? 0.35 : 0;

    const baseHeight = isPortrait ? 8.55 : 7.95;
    const baseZ = (isPortrait ? 23.2 : 21.8) - netShift - serveShift;

    const desiredX = THREE.MathUtils.clamp(localPlayerPos.x * 0.22 + ballPos.x * 0.05, -2.0, 2.0);
    const desiredY = baseHeight - netShift * 0.12;
    const desiredZ = baseZ;

    const lookX = THREE.MathUtils.clamp(localPlayerPos.x * 0.14 + ballPos.x * 0.10, -1.6, 1.6);
    const lookY = 0.75 + Math.min(1.0, Math.max(0, (ballPos.y - 2.4) * 0.14));
    const lookZ = -1.6 - netShift * 0.5;

    const smooth = Math.min(1, dt * 6.0);
    this.currentPos.lerp(new THREE.Vector3(desiredX, desiredY, desiredZ), smooth);
    this.currentLook.lerp(new THREE.Vector3(lookX, lookY, lookZ), smooth);

    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
  }
}
