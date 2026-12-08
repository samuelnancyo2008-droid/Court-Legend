import * as THREE from 'three';
import type { ShotType, Vec3 } from '@tennis/shared';

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface BounceRing {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  isMark?: boolean;
}

/**
 * Realistische Ball-Visualisierung:
 * - Hochauflösender Filz-Tennisball (Farb- & Bump-Map + weiße Gummifuge)
 * - Weicher, realistisch abfallender Bodenschatten direkt unter dem Ball
 * - Temporäre Ball-Aufprallabdrücke auf dem Platz + feine Belag-Partikel
 * - Minimalistischer signalgelber/weißer Swipe-Zielindikator & feine Flugbahn-Vorschau
 */
export class BallVisuals {
  private scene: THREE.Scene;
  private ballMesh: THREE.Mesh;
  private ballShadow: THREE.Mesh;

  private trailLine: THREE.Line;
  private trailPoints: THREE.Vector3[] = [];
  private readonly maxTrailPoints = 18;

  private aimGroup: THREE.Group;
  private aimRing: THREE.Mesh;
  private aimDot: THREE.Mesh;
  private previewLine: THREE.Line;
  private timingRing: THREE.Mesh;
  private hawkEyeGroup: THREE.Group;
  private hawkEyeDot: THREE.Mesh;
  private hawkEyeRing: THREE.Mesh;
  private hawkEyeLife = 0;

  private particles: Particle[] = [];
  private rings: BounceRing[] = [];
  private particleGeo = new THREE.SphereGeometry(0.042, 6, 6);

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // Realistischer Filz-Tennisball mit Bump-Struktur und optisch-gelber Lesbarkeit
    const { colorTex, bumpTex } = this.createRealisticTennisBallTextures();
    const ballMat = new THREE.MeshStandardMaterial({
      map: colorTex,
      bumpMap: bumpTex,
      bumpScale: 0.015,
      emissive: 0xd9f99d,
      emissiveIntensity: 0.16,
      roughness: 0.88,
      metalness: 0.0,
    });
    this.ballMesh = new THREE.Mesh(new THREE.SphereGeometry(0.084, 20, 16), ballMat);
    this.ballMesh.castShadow = true;
    this.scene.add(this.ballMesh);

    // Realistischer weicher Radial-Bodenschatten
    const shadowTex = this.createSoftShadowTexture();
    this.ballShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.56, 0.56),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
      })
    );
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.ballShadow.position.y = 0.025;
    this.scene.add(this.ballShadow);

    // Dezenter, realistischer Motion-Trail
    const trailGeo = new THREE.BufferGeometry();
    const trailMat = new THREE.LineBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.45,
    });
    this.trailLine = new THREE.Line(trailGeo, trailMat);
    this.scene.add(this.trailLine);

    // Minimalistischer Swipe-Zielindikator (Signalgelb + Weiß)
    this.aimGroup = new THREE.Group();
    this.aimGroup.visible = false;
    this.aimRing = new THREE.Mesh(
      new THREE.RingGeometry(0.36, 0.48, 32),
      new THREE.MeshBasicMaterial({
        color: 0xffd600,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.aimRing.rotation.x = -Math.PI / 2;
    this.aimRing.position.y = 0.032;
    this.aimGroup.add(this.aimRing);

    this.aimDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.11, 18),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      })
    );
    this.aimDot.rotation.x = -Math.PI / 2;
    this.aimDot.position.y = 0.034;
    this.aimGroup.add(this.aimDot);
    this.scene.add(this.aimGroup);

    // Dezente 3D-Flugbahn-Vorschau beim Wischen
    const prevGeo = new THREE.BufferGeometry();
    const prevMat = new THREE.LineDashedMaterial({
      color: 0xffd600,
      dashSize: 0.32,
      gapSize: 0.24,
      transparent: true,
      opacity: 0.65,
    });
    this.previewLine = new THREE.Line(prevGeo, prevMat);
    this.previewLine.visible = false;
    this.scene.add(this.previewLine);

    // Subtiler 3D-Sweetspot-Kontakt-Ring beim eigenen Spieler (visuelles Timing-Signal ohne Text)
    this.timingRing = new THREE.Mesh(
      new THREE.RingGeometry(0.68, 0.78, 36),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.timingRing.rotation.x = -Math.PI / 2;
    this.timingRing.position.y = 0.026;
    this.timingRing.visible = false;
    this.scene.add(this.timingRing);

    // 3D-Hawk-Eye-Kontakt-Ellipse direkt auf dem Court (IN = Signalgelb, OUT = Weiß-Schwarz)
    this.hawkEyeGroup = new THREE.Group();
    this.hawkEyeGroup.visible = false;
    this.hawkEyeDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.055, 24),
      new THREE.MeshBasicMaterial({
        color: 0xffd600,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      })
    );
    this.hawkEyeDot.rotation.x = -Math.PI / 2;
    this.hawkEyeDot.scale.set(0.85, 1.5, 1);
    this.hawkEyeDot.position.y = 0.032;
    this.hawkEyeGroup.add(this.hawkEyeDot);

    this.hawkEyeRing = new THREE.Mesh(
      new THREE.RingGeometry(0.09, 0.135, 28),
      new THREE.MeshBasicMaterial({
        color: 0xffd600,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.hawkEyeRing.rotation.x = -Math.PI / 2;
    this.hawkEyeRing.position.y = 0.033;
    this.hawkEyeGroup.add(this.hawkEyeRing);
    this.scene.add(this.hawkEyeGroup);
  }

  public updateBall(
    pos: Vec3,
    active: boolean,
    shotType: ShotType | null,
    dt: number
  ): void {
    this.ballMesh.position.set(pos.x, Math.max(0.08, pos.y), pos.z);
    this.ballMesh.rotation.x += dt * 22;
    this.ballMesh.rotation.z += dt * 14;

    // Bodenschatten direkt senkrecht unter dem Ball: breiter & weicher mit Höhe
    this.ballShadow.position.set(pos.x, 0.024, pos.z);
    const heightScale = Math.min(1.65, 0.72 + pos.y * 0.14);
    this.ballShadow.scale.setScalar(heightScale);
    const shMat = this.ballShadow.material as THREE.MeshBasicMaterial;
    shMat.opacity = Math.max(0.10, 0.56 - pos.y * 0.075);

    if (active) {
      this.trailPoints.push(new THREE.Vector3(pos.x, Math.max(0.08, pos.y), pos.z));
      if (this.trailPoints.length > this.maxTrailPoints) {
        this.trailPoints.shift();
      }
      const mat = this.trailLine.material as THREE.LineBasicMaterial;
      mat.color.setHex(shotType === 'slice' || shotType === 'dropshot' ? 0xffffff : 0xffe44d);
      this.trailLine.geometry.dispose();
      this.trailLine.geometry = new THREE.BufferGeometry().setFromPoints(this.trailPoints);
      this.trailLine.visible = this.trailPoints.length >= 2;
    } else if (this.trailPoints.length > 0) {
      this.clearTrail();
    }

    this.updateEffects(dt);
  }

  /**
   * Dezenter Boden-Timing-Ring um den eigenen Spieler:
   * Weiß beim Anflug, leuchtet kräftig Signalgelb im optimalen Treffpunkt-Fenster!
   */
  public setTimingRing(visible: boolean, x: number, z: number, inSweetSpot: boolean, closeness: number): void {
    this.timingRing.visible = visible;
    if (!visible) return;
    this.timingRing.position.set(x, 0.026, z);
    const scale = 1.25 - Math.max(0, Math.min(1, closeness)) * 0.35;
    this.timingRing.scale.setScalar(scale);
    const mat = this.timingRing.material as THREE.MeshBasicMaterial;
    mat.color.setHex(inSweetSpot ? 0xffd600 : 0xffffff);
    mat.opacity = inSweetSpot ? 0.78 : 0.28 + closeness * 0.25;
  }

  /**
   * Zeigt die präzise 3D-Hawk-Eye-Kontakt-Ellipse direkt am Aufprallpunkt auf der Linie.
   */
  public showHawkEyeMark(pos: Vec3, isIn: boolean, durationSec = 1.45): void {
    this.hawkEyeGroup.visible = true;
    this.hawkEyeGroup.position.set(pos.x, 0, pos.z);
    this.hawkEyeLife = durationSec;
    const color = isIn ? 0xffd600 : 0xffffff;
    (this.hawkEyeDot.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.hawkEyeRing.material as THREE.MeshBasicMaterial).color.setHex(isIn ? 0xffd600 : 0x050505);
  }

  /**
   * Visueller Energie-Impuls beim Auslösen eines geladenen 3-Schlag-Momentum-Weapon-Shots.
   */
  public triggerWeaponFlash(pos: Vec3): void {
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffd600,
        transparent: true,
        opacity: 0.95,
      });
      const mesh = new THREE.Mesh(this.particleGeo, mat);
      mesh.scale.setScalar(1.35);
      mesh.position.set(pos.x, Math.max(0.4, pos.y), pos.z);
      const angle = (i / 12) * Math.PI * 2;
      const spd = 2.0 + Math.random() * 2.4;
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        vel: new THREE.Vector3(Math.cos(angle) * spd, 0.8 + Math.random() * 1.6, Math.sin(angle) * spd),
        life: 0,
        maxLife: 0.34,
      });
    }
  }

  public clearTrail(): void {
    this.trailPoints = [];
    this.trailLine.visible = false;
  }

  public setAimPreview(
    visible: boolean,
    targetX: number,
    targetZ: number,
    _shotType: ShotType,
    arcPoints?: Vec3[]
  ): void {
    this.aimGroup.visible = visible;
    if (!visible) {
      this.previewLine.visible = false;
      return;
    }

    this.aimGroup.position.set(targetX, 0, targetZ);

    if (arcPoints && arcPoints.length >= 2) {
      const vecs = arcPoints.map((pt) => new THREE.Vector3(pt.x, Math.max(0.05, pt.y), pt.z));
      this.previewLine.geometry.dispose();
      this.previewLine.geometry = new THREE.BufferGeometry().setFromPoints(vecs);
      this.previewLine.computeLineDistances();
      this.previewLine.visible = true;
    } else {
      this.previewLine.visible = false;
    }
  }

  /**
   * Aufprall-Abdruck auf dem Boden + dezente, realistische Belag-Partikel.
   */
  public spawnBounceEffect(pos: Vec3, particleColorHex: string): void {
    // Realistische temporäre Ball-Abdruck-Markierung
    const markMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    const mark = new THREE.Mesh(new THREE.CircleGeometry(0.11, 14), markMat);
    mark.rotation.x = -Math.PI / 2;
    mark.scale.set(0.85, 1.4, 1);
    mark.position.set(pos.x, 0.022, pos.z);
    this.scene.add(mark);
    this.rings.push({ mesh: mark, life: 0, maxLife: 3.4, isMark: true });

    // Dezenter weiß-gelber Aufprall-Impulsring
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.06, 0.12, 20), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos.x, 0.026, pos.z);
    this.scene.add(ring);
    this.rings.push({ mesh: ring, life: 0, maxLife: 0.34, isMark: false });

    // Feine Staub-/Rasen-Partikel
    for (let i = 0; i < 9; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: particleColorHex,
        transparent: true,
        opacity: 0.72,
      });
      const mesh = new THREE.Mesh(this.particleGeo, mat);
      mesh.position.set(pos.x, 0.05, pos.z);
      const angle = (i / 9) * Math.PI * 2 + Math.random() * 0.5;
      const spd = 0.8 + Math.random() * 1.5;
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        vel: new THREE.Vector3(Math.cos(angle) * spd, 1.1 + Math.random() * 1.3, Math.sin(angle) * spd),
        life: 0,
        maxLife: 0.36 + Math.random() * 0.2,
      });
    }
  }

  public spawnSlideDust(x: number, z: number, colorHex: string): void {
    for (let i = 0; i < 2; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.42,
      });
      const mesh = new THREE.Mesh(this.particleGeo, mat);
      mesh.scale.setScalar(1.8);
      mesh.position.set(x + (Math.random() - 0.5) * 0.4, 0.07, z + (Math.random() - 0.5) * 0.4);
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        vel: new THREE.Vector3((Math.random() - 0.5) * 0.8, 0.65 + Math.random() * 0.5, (Math.random() - 0.5) * 0.8),
        life: 0,
        maxLife: 0.48,
      });
    }
  }

  private updateEffects(dt: number): void {
    if (this.hawkEyeLife > 0) {
      this.hawkEyeLife = Math.max(0, this.hawkEyeLife - dt);
      if (this.hawkEyeLife <= 0) {
        this.hawkEyeGroup.visible = false;
      } else {
        const pulse = 1 + Math.sin(this.hawkEyeLife * 14) * 0.14;
        this.hawkEyeRing.scale.setScalar(pulse);
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life += dt;
      if (pt.life >= pt.maxLife) {
        this.scene.remove(pt.mesh);
        (pt.mesh.material as THREE.Material).dispose();
        this.particles.splice(i, 1);
        continue;
      }
      pt.vel.y -= 6.8 * dt;
      pt.mesh.position.addScaledVector(pt.vel, dt);
      pt.mesh.position.y = Math.max(0.03, pt.mesh.position.y);
      const t = pt.life / pt.maxLife;
      (pt.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.7;
      pt.mesh.scale.setScalar(1 + t * 0.5);
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life += dt;
      if (r.life >= r.maxLife) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
        this.rings.splice(i, 1);
        continue;
      }
      const t = r.life / r.maxLife;
      if (r.isMark) {
        (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.24;
      } else {
        r.mesh.scale.setScalar(1 + t * 2.6);
        (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.55;
      }
    }
  }

  private createRealisticTennisBallTextures(): {
    colorTex: THREE.CanvasTexture;
    bumpTex: THREE.CanvasTexture;
  } {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#d8f92e';
    ctx.fillRect(0, 0, 256, 128);

    const b = document.createElement('canvas');
    b.width = 256;
    b.height = 128;
    const bCtx = b.getContext('2d')!;
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, 256, 128);

    // Feine Filz-Faserstruktur
    for (let i = 0; i < 4200; i++) {
      const x = Math.random() * 256;
      const y = Math.random() * 128;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,210,0.16)' : 'rgba(130,155,15,0.14)';
      ctx.fillRect(x, y, 2, 2);
      bCtx.fillStyle = i % 2 === 0 ? '#a8a8a8' : '#585858';
      bCtx.fillRect(x, y, 2, 2);
    }

    // Geschwungene weiße Tennisball-Naht (leicht vertieft im Bump)
    const drawSeam = (target: CanvasRenderingContext2D, color: string, width: number) => {
      target.strokeStyle = color;
      target.lineWidth = width;
      target.beginPath();
      target.arc(64, 64, 44, -Math.PI * 0.46, Math.PI * 0.46);
      target.stroke();
      target.beginPath();
      target.arc(192, 64, 44, Math.PI * 0.54, Math.PI * 1.46);
      target.stroke();
    };
    drawSeam(ctx, '#f8fafc', 6);
    drawSeam(bCtx, '#303030', 6);

    const colorTex = new THREE.CanvasTexture(c);
    colorTex.colorSpace = THREE.SRGBColorSpace;
    const bumpTex = new THREE.CanvasTexture(b);
    return { colorTex, bumpTex };
  }

  private createSoftShadowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
    g.addColorStop(0, 'rgba(0,0,0,0.9)');
    g.addColorStop(0.5, 'rgba(0,0,0,0.38)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }
}
