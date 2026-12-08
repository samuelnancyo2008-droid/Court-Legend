import * as THREE from 'three';
import type { PlayerAnimType, PlayerProfile } from '@tennis/shared';

export interface PlayerRigRenderInput {
  x: number;
  z: number;
  vx: number;
  vz: number;
  facingAngle: number;
  animType: PlayerAnimType;
  animTimer: number;
  animDuration: number;
  isSliding: boolean;
}

/**
 * Anatomisch geformter, realistischer 3D-Tennisspieler mit Capsule-Gliedmaßen,
 * mehrteiligen Tennisschuhen, Carbon-Tennisschläger inkl. echtem Kreuz-Saitengitter
 * und flüssigen 3-Phasen-Schlaganimationen (Vorhand, 1H/2H-Rückhand, Aufschlag, Volley, Smash).
 */
export class PlayerRig {
  public readonly root: THREE.Group;
  private profile: PlayerProfile;
  private handSign: 1 | -1;

  private hips!: THREE.Group;
  private torso!: THREE.Group;
  private head!: THREE.Group;
  private domShoulder!: THREE.Group;
  private domElbow!: THREE.Group;
  private offShoulder!: THREE.Group;
  private offElbow!: THREE.Group;
  private leftHip!: THREE.Group;
  private leftKnee!: THREE.Group;
  private rightHip!: THREE.Group;
  private rightKnee!: THREE.Group;
  private racketGroup!: THREE.Group;

  private runPhase = 0;

  constructor(profile: PlayerProfile) {
    this.root = new THREE.Group();
    this.profile = profile;
    this.handSign = profile.handedness === 'right' ? 1 : -1;
    this.buildBody();
  }

  public setProfile(profile: PlayerProfile): void {
    if (this.profile.id === profile.id) return;
    this.profile = profile;
    this.handSign = profile.handedness === 'right' ? 1 : -1;
    while (this.root.children.length > 0) {
      this.root.remove(this.root.children[0]);
    }
    this.buildBody();
  }

  private buildBody(): void {
    const v = this.profile.visuals;
    const scale = v.heightScale;

    const skinMat = new THREE.MeshStandardMaterial({ color: v.skinTone, roughness: 0.58, metalness: 0.02 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: v.shirtColor, roughness: 0.72, metalness: 0.02 });
    const accentMat = new THREE.MeshStandardMaterial({ color: v.shirtAccent, roughness: 0.55, metalness: 0.05 });
    const shortsMat = new THREE.MeshStandardMaterial({ color: v.shortsColor, roughness: 0.75 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: v.shoeColor, roughness: 0.45 });
    const soleMat = new THREE.MeshStandardMaterial({ color: 0xf4f4f5, roughness: 0.7 });
    const hairMat = new THREE.MeshStandardMaterial({ color: v.hairColor, roughness: 0.78 });
    const sockMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.8 });

    // Weicher radialer Kontakt-Bodenschatten unter dem Athleten
    const shadowTex = this.createSoftShadowTexture();
    const shadowDisc = new THREE.Mesh(
      new THREE.PlaneGeometry(1.35, 1.35),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      })
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.022;
    this.root.add(shadowDisc);

    // Hüfte / Becken
    this.hips = new THREE.Group();
    this.hips.position.y = 0.94;
    this.root.add(this.hips);

    const pelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.10, 6, 12), shortsMat);
    pelvis.rotation.z = Math.PI / 2;
    pelvis.scale.set(0.85, 1.0, 0.78);
    pelvis.castShadow = true;
    this.hips.add(pelvis);

    // Athletisch geformter Oberkörper (Taille + breiterer Brustkorb + Schultern)
    this.torso = new THREE.Group();
    this.torso.position.y = 0.08;
    this.hips.add(this.torso);

    const waist = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.155, 0.22, 14), shirtMat);
    waist.scale.set(1.08, 1, 0.72);
    waist.position.y = 0.12;
    waist.castShadow = true;
    this.torso.add(waist);

    const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.215, 0.175, 0.30, 14), shirtMat);
    chest.scale.set(1.08, 1, 0.68);
    chest.position.y = 0.36;
    chest.castShadow = true;
    this.torso.add(chest);

    // Schulterlinie abgerundet
    const shoulderBar = new THREE.Mesh(new THREE.CapsuleGeometry(0.088, 0.34, 6, 12), shirtMat);
    shoulderBar.rotation.z = Math.PI / 2;
    shoulderBar.position.y = 0.47;
    shoulderBar.castShadow = true;
    this.torso.add(shoulderBar);

    // Sport-Akzentband & Kragen
    const trim = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.195, 0.055, 14), accentMat);
    trim.scale.set(1.09, 1, 0.70);
    trim.position.y = 0.36;
    this.torso.add(trim);

    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.018, 6, 14), accentMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.525;
    this.torso.add(collar);

    // Detaillierter Kopf (Hals, Schädel, Ohren, Nase, Frisur/Cap/Stirnband)
    this.head = new THREE.Group();
    this.head.position.y = 0.56;
    this.torso.add(this.head);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.066, 0.11, 10), skinMat);
    neck.position.y = 0.0;
    this.head.add(neck);

    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.13, 18, 14), skinMat);
    skull.scale.set(0.92, 1.06, 0.98);
    skull.position.y = 0.135;
    skull.castShadow = true;
    this.head.add(skull);

    // Ohren & Nasen-Silhouette
    for (const ex of [-0.118, 0.118]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 8), skinMat);
      ear.scale.set(0.55, 1.1, 0.8);
      ear.position.set(ex, 0.13, -0.01);
      this.head.add(ear);
    }
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.045, 6), skinMat);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, 0.125, 0.132);
    this.head.add(nose);

    const hairCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.137, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
      hairMat
    );
    hairCap.scale.set(0.94, 1.04, 1.0);
    hairCap.position.set(0, 0.145, -0.006);
    hairCap.castShadow = true;
    this.head.add(hairCap);

    if (v.hairStyle === 'headband') {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.126, 0.018, 8, 20), accentMat);
      band.rotation.x = Math.PI / 2;
      band.position.y = 0.175;
      this.head.add(band);
    } else if (v.hairStyle === 'cap') {
      const capDome = new THREE.Mesh(
        new THREE.SphereGeometry(0.142, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
        accentMat
      );
      capDome.position.y = 0.15;
      this.head.add(capDome);
      const visor = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.016, 12, 1, false, -0.9, 1.8), accentMat);
      visor.position.set(0, 0.155, 0.105);
      visor.rotation.x = 0.12;
      this.head.add(visor);
    } else if (v.hairStyle === 'ponytail') {
      const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.16, 6, 10), hairMat);
      tail.position.set(0, 0.08, -0.16);
      tail.rotation.x = -0.45;
      this.head.add(tail);
    }

    // Abgerundete athletische Arme (Schlagarm + freier Arm)
    const buildArm = (xOffset: number, withRacket: boolean) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(xOffset, 0.45, 0);
      this.torso.add(shoulder);

      const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.08, 6, 10), shirtMat);
      sleeve.position.y = -0.04;
      sleeve.castShadow = true;
      shoulder.add(sleeve);

      const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.046, 0.18, 6, 10), skinMat);
      upperArm.position.y = -0.16;
      upperArm.castShadow = true;
      shoulder.add(upperArm);

      const elbow = new THREE.Group();
      elbow.position.y = -0.28;
      shoulder.add(elbow);

      const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.038, 0.18, 6, 10), skinMat);
      forearm.position.y = -0.13;
      forearm.castShadow = true;
      elbow.add(forearm);

      const wristBand = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.055, 10), accentMat);
      wristBand.position.y = -0.22;
      elbow.add(wristBand);

      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 10), skinMat);
      hand.position.y = -0.27;
      elbow.add(hand);

      if (withRacket) {
        this.racketGroup = this.createProRacket(v.racketColor);
        this.racketGroup.position.set(0, -0.27, 0.03);
        elbow.add(this.racketGroup);
      }

      return { shoulder, elbow };
    };

    const domX = -0.26 * this.handSign;
    const offX = 0.26 * this.handSign;
    const dom = buildArm(domX, true);
    const off = buildArm(offX, false);
    this.domShoulder = dom.shoulder;
    this.domElbow = dom.elbow;
    this.offShoulder = off.shoulder;
    this.offElbow = off.elbow;

    // Athletische Beine + mehrteilige Tennisschuhe
    const buildLeg = (xOffset: number) => {
      const hip = new THREE.Group();
      hip.position.set(xOffset, -0.05, 0);
      this.hips.add(hip);

      const shortLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.082, 0.24, 12), shortsMat);
      shortLeg.position.y = -0.12;
      shortLeg.castShadow = true;
      hip.add(shortLeg);

      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.20, 6, 10), skinMat);
      thigh.position.y = -0.29;
      thigh.castShadow = true;
      hip.add(thigh);

      const knee = new THREE.Group();
      knee.position.y = -0.43;
      hip.add(knee);

      const calf = new THREE.Mesh(new THREE.CapsuleGeometry(0.046, 0.22, 6, 10), skinMat);
      calf.position.y = -0.16;
      calf.castShadow = true;
      knee.add(calf);

      const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.042, 0.13, 10), sockMat);
      sock.position.y = -0.34;
      knee.add(sock);

      // Mehrteiliger Tennisschuh (Sohle + Oberteil + Akzent-Ferse)
      const shoeGroup = new THREE.Group();
      shoeGroup.position.set(0, -0.43, 0.045);

      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.028, 0.255), soleMat);
      sole.position.y = -0.025;
      shoeGroup.add(sole);

      const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.12, 6, 10), shoeMat);
      upper.rotation.x = Math.PI / 2;
      upper.scale.set(1.05, 1.0, 0.78);
      upper.position.set(0, 0.008, 0.01);
      upper.castShadow = true;
      shoeGroup.add(upper);

      const heelCap = new THREE.Mesh(new THREE.BoxGeometry(0.102, 0.052, 0.06), accentMat);
      heelCap.position.set(0, 0.012, -0.095);
      shoeGroup.add(heelCap);

      knee.add(shoeGroup);
      return { hip, knee };
    };

    const leftLeg = buildLeg(0.115);
    const rightLeg = buildLeg(-0.115);
    this.leftHip = leftLeg.hip;
    this.leftKnee = leftLeg.knee;
    this.rightHip = rightLeg.hip;
    this.rightKnee = rightLeg.knee;

    this.root.scale.setScalar(scale);
  }

  /**
   * Hochdetaillierter Pro-Tennisschläger mit PBR-Carbon-Finish und echtem Kreuz-Saitengitter.
   */
  private createProRacket(frameHex: string): THREE.Group {
    const g = new THREE.Group();
    const gripMat = new THREE.MeshStandardMaterial({ color: 0x111114, roughness: 0.9 });
    const frameMat = new THREE.MeshStandardMaterial({
      color: frameHex,
      metalness: 0.58,
      roughness: 0.26,
    });

    // Griff + Endkappe
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.021, 0.21, 10), gripMat);
    grip.position.y = 0.055;
    g.add(grip);

    const buttCap = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.018, 10), frameMat);
    buttCap.position.y = -0.052;
    g.add(buttCap);

    // Aerodynamisches Y-Herzstück
    const throatL = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.17, 8), frameMat);
    throatL.position.set(-0.044, 0.225, 0);
    throatL.rotation.z = 0.34;
    g.add(throatL);

    const throatR = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.17, 8), frameMat);
    throatR.position.set(0.044, 0.225, 0);
    throatR.rotation.z = -0.34;
    g.add(throatR);

    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.016, 0.018), frameMat);
    bridge.position.set(0, 0.29, 0);
    g.add(bridge);

    // Rahmen-Kopf
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.148, 0.0145, 10, 28), frameMat);
    hoop.scale.set(0.84, 1.19, 0.85);
    hoop.position.y = 0.455;
    hoop.castShadow = true;
    g.add(hoop);

    // Echtes Kreuz-Saitenbett per CanvasTexture
    const stringTex = this.createStringBedTexture();
    const strings = new THREE.Mesh(
      new THREE.CircleGeometry(0.144, 24),
      new THREE.MeshBasicMaterial({
        map: stringTex,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    strings.scale.set(0.83, 1.17, 1);
    strings.position.y = 0.455;
    g.add(strings);

    g.rotation.x = Math.PI * 0.42;
    return g;
  }

  private createStringBedTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(245, 245, 248, 0.72)';
    ctx.lineWidth = 1.5;
    for (let i = 8; i < 124; i += 8) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 128);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(128, i);
      ctx.stroke();
    }
    // Dezente Pro-Schläger-Schablone in der Mitte
    ctx.strokeStyle = 'rgba(255, 214, 0, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(48, 48);
    ctx.lineTo(64, 78);
    ctx.lineTo(80, 48);
    ctx.stroke();
    return new THREE.CanvasTexture(c);
  }

  private createSoftShadowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
    g.addColorStop(0, 'rgba(0,0,0,0.85)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.32)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }

  public update(state: PlayerRigRenderInput, dt: number): void {
    this.root.position.set(state.x, 0, state.z);
    this.root.rotation.y = state.facingAngle;

    const speed = Math.hypot(state.vx, state.vz);
    const p = Math.min(1, state.animTimer / Math.max(0.08, state.animDuration));
    const hs = this.handSign;

    this.hips.position.y = 0.91;
    this.hips.rotation.set(0.08, 0, 0);
    this.torso.rotation.set(0.12, 0, 0);
    this.head.rotation.set(-0.08, 0, 0);

    this.domShoulder.rotation.set(-0.55, 0.15 * hs, 0.25 * hs);
    this.domElbow.rotation.set(-0.85, 0, 0);
    this.offShoulder.rotation.set(-0.5, -0.2 * hs, -0.25 * hs);
    this.offElbow.rotation.set(-0.85, 0, 0);
    this.racketGroup.rotation.set(Math.PI * 0.42, 0, 0);

    if (state.isSliding || state.animType === 'slide') {
      this.hips.position.y = 0.78;
      this.hips.rotation.z = Math.sign(state.vx || 1) * 0.18;
      this.leftHip.rotation.set(-0.45, 0, 0.22);
      this.leftKnee.rotation.set(0.75, 0, 0);
      this.rightHip.rotation.set(0.25, 0, -0.28);
      this.rightKnee.rotation.set(0.35, 0, 0);
    } else if (state.animType === 'split_step') {
      const hop = Math.sin(p * Math.PI);
      this.hips.position.y = 0.88 + hop * 0.14;
      this.leftHip.rotation.set(-0.22, 0, 0.18);
      this.rightHip.rotation.set(-0.22, 0, -0.18);
      this.leftKnee.rotation.set(0.45, 0, 0);
      this.rightKnee.rotation.set(0.45, 0, 0);
    } else if (speed > 0.45) {
      this.runPhase += dt * (4.5 + speed * 1.45);
      const stride = Math.sin(this.runPhase);
      const amp = Math.min(0.78, speed / 8.5);
      this.hips.position.y = 0.90 + Math.abs(Math.cos(this.runPhase)) * 0.06;
      this.leftHip.rotation.set(stride * amp, 0, 0);
      this.rightHip.rotation.set(-stride * amp, 0, 0);
      this.leftKnee.rotation.set(Math.max(0.15, -stride * amp * 1.1 + 0.35), 0, 0);
      this.rightKnee.rotation.set(Math.max(0.15, stride * amp * 1.1 + 0.35), 0, 0);
    } else {
      const idleBreath = Math.sin(state.animTimer * 3.2) * 0.015;
      this.hips.position.y = 0.90 + idleBreath;
      this.leftHip.rotation.set(-0.14, 0, 0.08);
      this.rightHip.rotation.set(-0.14, 0, -0.08);
      this.leftKnee.rotation.set(0.28, 0, 0);
      this.rightKnee.rotation.set(0.28, 0, 0);
    }

    switch (state.animType) {
      case 'forehand':
        this.animateForehand(p, hs);
        break;
      case 'backhand':
        if (this.profile.backhandStyle === 'two-handed') {
          this.animateTwoHandedBackhand(p, hs);
        } else {
          this.animateOneHandedBackhand(p, hs);
        }
        break;
      case 'serve':
        this.animateServe(p, hs);
        break;
      case 'volley_fh':
        this.animateVolley(p, hs, true);
        break;
      case 'volley_bh':
        this.animateVolley(p, hs, false);
        break;
      case 'smash':
        this.animateSmash(p, hs);
        break;
      default:
        break;
    }
  }

  private animateForehand(p: number, hs: 1 | -1): void {
    if (p < 0.32) {
      const t = p / 0.32;
      this.torso.rotation.y = lerp(0, -0.78 * hs, t);
      this.domShoulder.rotation.set(lerp(-0.4, 0.55, t), lerp(0.1, -0.7, t) * hs, lerp(0.2, 0.85, t) * hs);
      this.domElbow.rotation.x = lerp(-0.8, -0.45, t);
      this.offShoulder.rotation.set(-0.85, 0.35 * hs, -0.2 * hs);
    } else if (p < 0.62) {
      const t = (p - 0.32) / 0.30;
      this.torso.rotation.y = lerp(-0.78 * hs, 0.68 * hs, t);
      this.domShoulder.rotation.set(lerp(0.55, -1.65, t), lerp(-0.7, 0.65, t) * hs, lerp(0.85, -0.4, t) * hs);
      this.domElbow.rotation.x = lerp(-0.45, -1.15, t);
      this.offShoulder.rotation.set(-0.45, -0.5 * hs, -0.4 * hs);
    } else {
      const t = (p - 0.62) / 0.38;
      this.torso.rotation.y = lerp(0.68 * hs, 0.1 * hs, t);
      this.domShoulder.rotation.set(lerp(-1.65, -0.55, t), lerp(0.65, 0.15, t) * hs, lerp(-0.4, 0.25, t) * hs);
      this.domElbow.rotation.x = lerp(-1.15, -0.85, t);
    }
  }

  private animateTwoHandedBackhand(p: number, hs: 1 | -1): void {
    if (p < 0.32) {
      const t = p / 0.32;
      this.torso.rotation.y = lerp(0, 0.85 * hs, t);
      this.domShoulder.rotation.set(lerp(-0.5, -0.4, t), lerp(0.1, 0.95, t) * hs, lerp(0.2, -0.6, t) * hs);
      this.domElbow.rotation.x = -1.05;
      this.offShoulder.rotation.set(-0.45, 0.35 * hs, 0.35 * hs);
      this.offElbow.rotation.x = -1.05;
    } else if (p < 0.65) {
      const t = (p - 0.32) / 0.33;
      this.torso.rotation.y = lerp(0.85 * hs, -0.55 * hs, t);
      this.domShoulder.rotation.set(lerp(-0.4, -1.75, t), lerp(0.95, -0.35, t) * hs, lerp(-0.6, 0.35, t) * hs);
      this.domElbow.rotation.x = lerp(-1.05, -1.25, t);
      this.offShoulder.rotation.set(lerp(-0.45, -1.55, t), lerp(0.35, -0.65, t) * hs, -0.25 * hs);
      this.offElbow.rotation.x = -1.15;
    } else {
      const t = (p - 0.65) / 0.35;
      this.torso.rotation.y = lerp(-0.55 * hs, 0, t);
      this.domShoulder.rotation.set(lerp(-1.75, -0.55, t), lerp(-0.35, 0.15, t) * hs, 0.2 * hs);
      this.offShoulder.rotation.set(lerp(-1.55, -0.5, t), lerp(-0.65, -0.2, t) * hs, -0.2 * hs);
    }
  }

  private animateOneHandedBackhand(p: number, hs: 1 | -1): void {
    if (p < 0.32) {
      const t = p / 0.32;
      this.torso.rotation.y = lerp(0, 0.95 * hs, t);
      this.domShoulder.rotation.set(-0.35, 1.05 * hs, -0.55 * hs);
      this.domElbow.rotation.x = -0.95;
      this.offShoulder.rotation.set(-0.5, 0.4 * hs, 0.2 * hs);
    } else if (p < 0.66) {
      const t = (p - 0.32) / 0.34;
      this.torso.rotation.y = lerp(0.95 * hs, -0.25 * hs, t);
      this.domShoulder.rotation.set(lerp(-0.35, -2.05, t), lerp(1.05, -0.75, t) * hs, lerp(-0.55, 0.75, t) * hs);
      this.domElbow.rotation.x = lerp(-0.95, -0.18, t);
      this.offShoulder.rotation.set(lerp(-0.5, 0.95, t), -0.35 * hs, -0.55 * hs);
      this.offElbow.rotation.x = -0.2;
    } else {
      const t = (p - 0.66) / 0.34;
      this.torso.rotation.y = lerp(-0.25 * hs, 0, t);
      this.domShoulder.rotation.set(lerp(-2.05, -0.55, t), lerp(-0.75, 0.15, t) * hs, lerp(0.75, 0.25, t) * hs);
      this.offShoulder.rotation.set(lerp(0.95, -0.5, t), -0.2 * hs, -0.25 * hs);
    }
  }

  private animateServe(p: number, hs: 1 | -1): void {
    if (p < 0.45) {
      const t = p / 0.45;
      this.hips.position.y = lerp(0.90, 0.76, t);
      this.leftKnee.rotation.x = lerp(0.25, 0.72, t);
      this.rightKnee.rotation.x = lerp(0.25, 0.72, t);
      this.torso.rotation.set(lerp(0.1, -0.28, t), lerp(0, -0.55 * hs, t), 0);
      this.offShoulder.rotation.set(lerp(-0.5, -2.75, t), 0, -0.15 * hs);
      this.offElbow.rotation.x = -0.1;
      this.domShoulder.rotation.set(lerp(-0.4, -2.15, t), -0.45 * hs, 0.65 * hs);
      this.domElbow.rotation.x = lerp(-0.8, -1.65, t);
    } else if (p < 0.72) {
      const t = (p - 0.45) / 0.27;
      this.hips.position.y = 0.90 + Math.sin(t * Math.PI) * 0.26;
      this.torso.rotation.set(lerp(-0.28, 0.32, t), lerp(-0.55 * hs, 0.45 * hs, t), 0);
      this.domShoulder.rotation.set(lerp(-2.15, -3.05, t), lerp(-0.45, 0.35, t) * hs, lerp(0.65, 0.15, t) * hs);
      this.domElbow.rotation.x = lerp(-1.65, -0.1, t);
      this.offShoulder.rotation.set(lerp(-2.75, -0.35, t), 0, -0.2 * hs);
    } else {
      const t = (p - 0.72) / 0.28;
      this.torso.rotation.set(lerp(0.32, 0.12, t), lerp(0.45 * hs, 0, t), 0);
      this.domShoulder.rotation.set(lerp(-0.8, -0.55, t), lerp(0.65, 0.15, t) * hs, -0.25 * hs);
      this.domElbow.rotation.x = -0.75;
    }
  }

  private animateVolley(p: number, hs: 1 | -1, isForehand: boolean): void {
    const dir = isForehand ? 1 : -1;
    const punch = Math.sin(Math.min(1, p * 1.45) * Math.PI);
    this.hips.position.y = 0.84;
    this.torso.rotation.set(0.22, -0.32 * hs * dir + punch * 0.45 * hs * dir, 0);
    this.domShoulder.rotation.set(-0.95 - punch * 0.55, (isForehand ? -0.15 : 0.65) * hs, 0.35 * hs * dir);
    this.domElbow.rotation.x = -0.65 + punch * 0.4;
    this.offShoulder.rotation.set(-0.65, -0.2 * hs, -0.35 * hs);
  }

  private animateSmash(p: number, hs: 1 | -1): void {
    if (p < 0.38) {
      const t = p / 0.38;
      this.torso.rotation.set(-0.22, -0.6 * hs, 0);
      this.offShoulder.rotation.set(-2.55, 0.1 * hs, -0.1 * hs);
      this.domShoulder.rotation.set(lerp(-0.5, -2.5, t), -0.4 * hs, 0.6 * hs);
      this.domElbow.rotation.x = -1.55;
    } else {
      const t = (p - 0.38) / 0.62;
      this.hips.position.y = 0.92 + Math.sin(Math.min(1, t * 1.8) * Math.PI) * 0.22;
      this.torso.rotation.set(lerp(-0.22, 0.42, t), lerp(-0.6 * hs, 0.55 * hs, t), 0);
      this.domShoulder.rotation.set(lerp(-2.5, -0.5, t), lerp(-0.4, 0.65, t) * hs, 0.15 * hs);
      this.domElbow.rotation.x = lerp(-1.55, -0.25, Math.min(1, t * 1.6));
    }
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
