import * as THREE from 'three';
import { COURT, getNetHeightAtX, type LocationConfig } from '@tennis/shared';

interface SurfaceTextureBundle {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

/**
 * Hochdetaillierter 3D-Tennisplatz- & Stadion-Builder:
 * - 1024×1024 PBR-Belagtexturen (Farbe + Bump + Roughness) mit 16x Anisotropie
 * - Authentische Abnutzungs-, Besen- und Mähspuren je Belag (Sand, Rasen, Hartplatz, Teppich)
 * - Echt parabolisch durchhängendes 3D-ITF-Netz mit Einzelstützen (Singles Sticks) & Spannkurbel
 * - Detaillierter Schiedsrichterstuhl (Dach, Leiter, Shot-Clock), Spielerbänke & LED-Banden
 * - Hintere Tribüne (+Z) so platziert, dass die weitere 3rd-Person-Kamera absolut freie Sicht hat
 */
export class CourtBuilder {
  private scene: THREE.Scene;
  private rootGroup: THREE.Group;
  private netGroup: THREE.Group | null = null;
  private netShakeTimer = 0;
  private serviceBoxHighlight: THREE.Mesh;
  private animatedObjects: Array<(t: number) => void> = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    // Dezente signalgelbe Markierung des gültigen Aufschlagfelds
    const hlGeo = new THREE.PlaneGeometry(COURT.SINGLES_HALF_WIDTH - 0.08, COURT.SERVICE_LINE_Z - 0.08);
    const hlMat = new THREE.MeshBasicMaterial({
      color: 0xffd600,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    });
    this.serviceBoxHighlight = new THREE.Mesh(hlGeo, hlMat);
    this.serviceBoxHighlight.rotation.x = -Math.PI / 2;
    this.serviceBoxHighlight.position.y = 0.018;
    this.serviceBoxHighlight.visible = false;
    this.scene.add(this.serviceBoxHighlight);
  }

  public buildLocation(location: LocationConfig): void {
    this.clearCurrent();
    const p = location.palette;
    const isCyber = location.environmentType === 'cyber_neon';

    // 1. Äußere Platzfläche (Auslauf) mit PBR-Maps
    const outerBundle = this.createPBRSurfaceBundle(location.surface, p.outerColor, true);
    const outerGeo = new THREE.PlaneGeometry(COURT.RUNOFF_X * 3.1, COURT.RUNOFF_Z * 3.2);
    const outerMat = new THREE.MeshStandardMaterial({
      map: outerBundle.map,
      bumpMap: outerBundle.bumpMap,
      bumpScale: location.surface === 'clay' ? 0.045 : location.surface === 'grass' ? 0.038 : 0.022,
      roughnessMap: outerBundle.roughnessMap,
      roughness: location.surface === 'clay' ? 0.94 : location.surface === 'grass' ? 0.88 : 0.72,
      metalness: isCyber ? 0.22 : 0.02,
    });
    const outerMesh = new THREE.Mesh(outerGeo, outerMat);
    outerMesh.rotation.x = -Math.PI / 2;
    outerMesh.position.set(0, 0, 2.5); // Zusätzlicher sauberer Auslauf hinter der nahen Kamera
    outerMesh.receiveShadow = true;
    this.rootGroup.add(outerMesh);

    // 2. Inneres Spielfeld mit realistischen Abnutzungs- und Mäh-/Besenspuren
    const innerBundle = this.createPBRSurfaceBundle(location.surface, p.courtColor, false);
    const innerGeo = new THREE.PlaneGeometry(COURT.DOUBLES_WIDTH, COURT.LENGTH);
    const innerMat = new THREE.MeshStandardMaterial({
      map: innerBundle.map,
      bumpMap: innerBundle.bumpMap,
      bumpScale: location.surface === 'clay' ? 0.05 : location.surface === 'grass' ? 0.042 : 0.025,
      roughnessMap: innerBundle.roughnessMap,
      roughness: location.surface === 'clay' ? 0.92 : location.surface === 'grass' ? 0.85 : 0.65,
      metalness: isCyber ? 0.25 : 0.03,
    });
    const innerMesh = new THREE.Mesh(innerGeo, innerMat);
    innerMesh.rotation.x = -Math.PI / 2;
    innerMesh.position.y = 0.005;
    innerMesh.receiveShadow = true;
    this.rootGroup.add(innerMesh);

    // 3. Präzise, leicht texturierte Spielfeldlinien
    this.buildCourtLines(p.lineColor, location.surface, isCyber);

    // 4. Realistisches parabolisches 3D-Netz inkl. Einzelstützen & Spannkurbel
    this.buildRealisticNet(isCyber);

    // 5. Grand-Slam Court-Ausstattung (Schiedsrichterstuhl + Shot Clock, Spielerbänke, Banden)
    this.buildCourtFurniture(location);

    // 6. Location-spezifische 3D-Welt / Stadion-Architektur
    switch (location.environmentType) {
      case 'clay_stadium':
        this.buildStadiumBowl('#7c3621', '#14532d', location.name, false);
        break;
      case 'grass_centre':
        this.buildStadiumBowl('#1c4427', '#3b1c6d', location.name, false);
        break;
      case 'blue_arena':
        this.buildStadiumBowl('#1e40af', '#0284c7', location.name, false);
        break;
      case 'night_stadium':
        this.buildStadiumBowl('#182234', '#ffd600', location.name, true);
        break;
      case 'rooftop_skyline':
        this.buildRooftopSkyline(location.name);
        break;
      case 'tropical_beach':
        this.buildTropicalBeach(location.name);
        break;
      case 'alpine_mountain':
        this.buildAlpineMountain(location.name);
        break;
      case 'cyber_neon':
        this.buildCyberNeonArena(location.name);
        break;
    }
  }

  public setServiceBoxHighlight(
    visible: boolean,
    targetSide: 'near' | 'far',
    xSign: 1 | -1
  ): void {
    this.serviceBoxHighlight.visible = visible;
    if (!visible) return;
    const zCenter = targetSide === 'far' ? -COURT.SERVICE_LINE_Z / 2 : COURT.SERVICE_LINE_Z / 2;
    const xCenter = xSign * (COURT.SINGLES_HALF_WIDTH / 2);
    this.serviceBoxHighlight.position.set(xCenter, 0.018, zCenter);
  }

  public triggerNetShake(): void {
    this.netShakeTimer = 0.45;
  }

  public update(dt: number, elapsedTime: number): void {
    if (this.netShakeTimer > 0 && this.netGroup) {
      this.netShakeTimer = Math.max(0, this.netShakeTimer - dt);
      this.netGroup.position.z =
        Math.sin(this.netShakeTimer * 58) * 0.04 * (this.netShakeTimer / 0.45);
    } else if (this.netGroup) {
      this.netGroup.position.z = 0;
    }

    if (this.serviceBoxHighlight.visible) {
      const mat = this.serviceBoxHighlight.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.13 + Math.sin(elapsedTime * 4.2) * 0.05;
    }

    for (const fn of this.animatedObjects) {
      fn(elapsedTime);
    }
  }

  private buildCourtLines(
    colorHex: string,
    surface: LocationConfig['surface'],
    isNeon: boolean
  ): void {
    const lineCanvas = document.createElement('canvas');
    lineCanvas.width = 64;
    lineCanvas.height = 64;
    const ctx = lineCanvas.getContext('2d')!;
    ctx.fillStyle = colorHex;
    ctx.fillRect(0, 0, 64, 64);
    // Feine Belag-Durchzeichnung macht Linien realistisch statt steril
    if (!isNeon) {
      const dustAlpha = surface === 'clay' ? 0.14 : 0.06;
      for (let i = 0; i < 160; i++) {
        ctx.fillStyle =
          surface === 'clay'
            ? `rgba(175, 75, 38, ${dustAlpha})`
            : `rgba(20, 25, 30, ${dustAlpha})`;
        ctx.fillRect(Math.random() * 64, Math.random() * 64, 2, 2);
      }
    }
    const lineTex = new THREE.CanvasTexture(lineCanvas);
    lineTex.colorSpace = THREE.SRGBColorSpace;
    lineTex.wrapS = THREE.RepeatWrapping;
    lineTex.wrapT = THREE.RepeatWrapping;

    const mat = isNeon
      ? new THREE.MeshBasicMaterial({ color: colorHex })
      : new THREE.MeshStandardMaterial({
          map: lineTex,
          roughness: 0.62,
          metalness: 0.0,
        });

    const addLine = (w: number, l: number, x: number, z: number) => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, l), mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, 0.011, z);
      mesh.receiveShadow = true;
      this.rootGroup.add(mesh);
    };

    const lw = COURT.LINE_WIDTH;
    const blw = COURT.BASELINE_LINE_WIDTH;
    const hl = COURT.HALF_LENGTH;
    const shw = COURT.SINGLES_HALF_WIDTH;
    const dhw = COURT.DOUBLES_HALF_WIDTH;
    const slz = COURT.SERVICE_LINE_Z;

    addLine(COURT.DOUBLES_WIDTH + lw, blw, 0, hl);
    addLine(COURT.DOUBLES_WIDTH + lw, blw, 0, -hl);
    addLine(lw, COURT.LENGTH, -dhw, 0);
    addLine(lw, COURT.LENGTH, dhw, 0);
    addLine(lw, COURT.LENGTH, -shw, 0);
    addLine(lw, COURT.LENGTH, shw, 0);
    addLine(COURT.SINGLES_WIDTH, lw, 0, slz);
    addLine(COURT.SINGLES_WIDTH, lw, 0, -slz);
    addLine(lw, slz * 2, 0, 0);
    addLine(lw, 0.28, 0, hl - 0.14);
    addLine(lw, 0.28, 0, -hl + 0.14);
  }

  /**
   * Realistisches parabolisches 3D-Netz:
   * - Exakte ITF-Kurve (1.07 m an den Pfosten -> 0.914 m in der Mitte)
   * - Hochauflösende schwarze/weiße Geflecht-Textur, weißes genähtes Netzband, Boden-Schürze
   * - Stahlpfosten mit Spannkurbel + Einzelstützen (Singles Sticks)
   */
  private buildRealisticNet(isNeon: boolean): void {
    const netGroup = new THREE.Group();
    this.netGroup = netGroup;
    this.rootGroup.add(netGroup);

    const netWidth = COURT.NET_POST_X * 2;
    const segsX = 32;

    // 1. Parabolisch geformtes Netz-Mesh
    const meshGeo = new THREE.PlaneGeometry(netWidth, 1.0, segsX, 4);
    const posAttr = meshGeo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const vyNorm = posAttr.getY(i) + 0.5; // 0 (Boden) bis 1 (Oberkante)
      const topY = getNetHeightAtX(vx) - 0.02;
      posAttr.setY(i, 0.02 + vyNorm * (topY - 0.02));
    }
    meshGeo.computeVertexNormals();

    // Hochauflösende Geflecht-Textur
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 512, 128);
    ctx.strokeStyle = isNeon ? 'rgba(34, 211, 238, 0.85)' : 'rgba(20, 22, 26, 0.82)';
    ctx.lineWidth = 2.0;
    for (let x = 0; x <= 512; x += 12) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 128);
      ctx.stroke();
    }
    for (let y = 0; y <= 128; y += 12) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(512, y);
      ctx.stroke();
    }
    // Feine Knotenpunkte an Kreuzungen
    ctx.fillStyle = isNeon ? 'rgba(103, 232, 249, 0.9)' : 'rgba(15, 17, 20, 0.92)';
    for (let x = 0; x <= 512; x += 12) {
      for (let y = 0; y <= 128; y += 12) {
        ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
      }
    }

    const netTex = new THREE.CanvasTexture(canvas);
    netTex.wrapS = THREE.RepeatWrapping;
    netTex.wrapT = THREE.RepeatWrapping;
    netTex.repeat.set(12, 2);

    const netMat = new THREE.MeshStandardMaterial({
      map: netTex,
      transparent: true,
      alphaTest: 0.12,
      side: THREE.DoubleSide,
      roughness: 0.85,
    });
    const netPlane = new THREE.Mesh(meshGeo, netMat);
    netPlane.castShadow = true;
    netGroup.add(netPlane);

    // 2. Parabolisches oberes weißes Canvas-Netzband (mit subtiler Dicke)
    const bandGeo = new THREE.BoxGeometry(netWidth, 0.068, 0.042, segsX, 1, 1);
    const bPos = bandGeo.attributes.position;
    for (let i = 0; i < bPos.count; i++) {
      const vx = bPos.getX(i);
      const localY = bPos.getY(i);
      bPos.setY(i, getNetHeightAtX(vx) + localY);
    }
    bandGeo.computeVertexNormals();

    const bandMat = new THREE.MeshStandardMaterial({
      color: isNeon ? 0x22d3ee : 0xfafafa,
      emissive: isNeon ? 0x0891b2 : 0x000000,
      emissiveIntensity: isNeon ? 0.55 : 0,
      roughness: 0.52,
      metalness: 0.05,
    });
    const bandMesh = new THREE.Mesh(bandGeo, bandMat);
    bandMesh.castShadow = true;
    netGroup.add(bandMesh);

    // 3. Schwarze Boden-Einfassung + Mittelgurt mit Metall-Bodenanker
    const skirtMat = new THREE.MeshStandardMaterial({ color: 0x111114, roughness: 0.8 });
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(netWidth, 0.032, 0.028), skirtMat);
    skirt.position.set(0, 0.025, 0);
    netGroup.add(skirt);

    const strap = new THREE.Mesh(
      new THREE.BoxGeometry(0.055, COURT.NET_HEIGHT_CENTER, 0.048),
      bandMat
    );
    strap.position.set(0, COURT.NET_HEIGHT_CENTER / 2, 0);
    netGroup.add(strap);

    const metalMat = new THREE.MeshStandardMaterial({
      color: 0xd4d4d8,
      metalness: 0.85,
      roughness: 0.25,
    });
    const anchor = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.02, 12), metalMat);
    anchor.position.set(0, 0.015, 0);
    netGroup.add(anchor);

    // 4. Realistische Stahl-Netzpfosten mit Abschlusskappe & Spannkurbel
    const postMat = new THREE.MeshStandardMaterial({
      color: isNeon ? 0x38bdf8 : 0x1a1e24,
      metalness: 0.72,
      roughness: 0.28,
    });
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.062, COURT.NET_HEIGHT_POST + 0.06, 16),
        postMat
      );
      post.position.set(side * COURT.NET_POST_X, (COURT.NET_HEIGHT_POST + 0.06) / 2, 0);
      post.castShadow = true;
      this.rootGroup.add(post);

      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 10), metalMat);
      cap.position.set(side * COURT.NET_POST_X, COURT.NET_HEIGHT_POST + 0.06, 0);
      this.rootGroup.add(cap);

      // Spannkurbel am rechten Pfosten
      if (side === 1) {
        const crank = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 0.03), metalMat);
        crank.position.set(COURT.NET_POST_X + 0.09, 0.84, 0.04);
        this.rootGroup.add(crank);
      }
    }

    // 5. Einzelstützen (Singles Sticks) 0.914 m außerhalb der Einzelseitenlinien
    const stickMat = new THREE.MeshStandardMaterial({
      color: 0xd9c29c,
      roughness: 0.65,
      metalness: 0.1,
    });
    for (const side of [-1, 1]) {
      const sx = side * (COURT.SINGLES_HALF_WIDTH + 0.914);
      const stickH = getNetHeightAtX(sx);
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.025, stickH, 10), stickMat);
      stick.position.set(sx, stickH / 2, 0);
      stick.castShadow = true;
      this.rootGroup.add(stick);
    }
  }

  /**
   * Grand-Slam Court-Ausstattung: Schiedsrichterstuhl mit Sonnendach & Shot-Clock,
   * Spielerbänke mit Handtüchern & Kühlbox, sowie saubere LED-Courtside-Banden.
   */
  private buildCourtFurniture(location: LocationConfig): void {
    const accentHex = location.palette.accentColor;

    // 1. Detaillierter Schiedsrichterstuhl rechts am Netz
    const chairGroup = new THREE.Group();
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0xe4e4e7,
      metalness: 0.72,
      roughness: 0.32,
    });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.65 });
    const accentMat = new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.55 });

    // Beine & Leiterstufen
    for (const lx of [-0.34, 0.34]) {
      for (const lz of [-0.34, 0.34]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.034, 2.05, 8), steelMat);
        leg.position.set(lx, 1.02, lz);
        leg.castShadow = true;
        chairGroup.add(leg);
      }
    }
    for (let step = 0; step < 5; step++) {
      const rung = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.035, 0.12), darkMat);
      rung.position.set(0, 0.32 + step * 0.34, 0.36);
      chairGroup.add(rung);
    }

    // Schalensitz, Armlehnen & Sonnendach
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.09, 0.72), accentMat);
    seat.position.set(0, 2.05, 0);
    seat.castShadow = true;
    chairGroup.add(seat);

    const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.72, 0.72), accentMat);
    backrest.position.set(0.35, 2.42, 0);
    chairGroup.add(backrest);

    const canopyPole = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.25, 8), steelMat);
    canopyPole.position.set(0.36, 2.95, 0);
    chairGroup.add(canopyPole);

    const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.06, 1.15), accentMat);
    canopy.position.set(0.12, 3.55, 0);
    canopy.rotation.z = 0.08;
    canopy.castShadow = true;
    chairGroup.add(canopy);

    // Digitale Shot-Clock (25s) neben dem Stuhl
    const clockTex = this.createMiniTextCanvas('25', '#09090b', '#ffd600', 64, 64, 38);
    const clockBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 0.45, 0.12),
      new THREE.MeshBasicMaterial({ map: clockTex })
    );
    clockBox.position.set(0, 1.1, -2.2);
    chairGroup.add(clockBox);

    chairGroup.position.set(COURT.NET_POST_X + 1.45, 0, 0);
    this.rootGroup.add(chairGroup);

    // 2. Spielerbänke links & rechts vom Schiedsrichterstuhl
    const benchMat = new THREE.MeshStandardMaterial({ color: 0x27272a, roughness: 0.6 });
    const towelMat = new THREE.MeshStandardMaterial({ color: 0xf4f4f5, roughness: 0.9 });
    const coolerMat = new THREE.MeshStandardMaterial({ color: 0x111114, roughness: 0.45 });
    for (const zOff of [-3.6, 3.6]) {
      const bench = new THREE.Group();
      const plank = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 2.1), benchMat);
      plank.position.set(0, 0.48, 0);
      plank.castShadow = true;
      bench.add(plank);
      for (const bz of [-0.85, 0.85]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.48, 0.08), steelMat);
        leg.position.set(0, 0.24, bz);
        bench.add(leg);
      }
      const towel = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.04, 0.55), towelMat);
      towel.position.set(0, 0.54, 0.35);
      bench.add(towel);

      const cooler = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.44, 0.42), coolerMat);
      cooler.position.set(0.05, 0.22, -1.35);
      cooler.castShadow = true;
      bench.add(cooler);

      bench.position.set(COURT.NET_POST_X + 1.55, 0, zOff);
      this.rootGroup.add(bench);
    }

    // 3. Courtside-Banden rund um den Auslauf (nahe Bande bei +Z weit hinter Kamera!)
    const boardTex = this.createBannerTexture(location.name, accentHex);
    const boardMat = new THREE.MeshStandardMaterial({
      map: boardTex,
      roughness: 0.45,
      metalness: 0.15,
    });

    // Ferne Bande hinter Spieler 1 (-Z)
    const farWall = new THREE.Mesh(new THREE.BoxGeometry(COURT.RUNOFF_X * 2.55, 1.15, 0.32), boardMat);
    farWall.position.set(0, 0.575, -18.8);
    farWall.receiveShadow = true;
    farWall.castShadow = true;
    this.rootGroup.add(farWall);

    // Nahe Bande weit hinter der Kamera (+Z = +26.2 -> garantiert null Clipping!)
    const nearWall = new THREE.Mesh(new THREE.BoxGeometry(COURT.RUNOFF_X * 2.55, 1.15, 0.32), boardMat);
    nearWall.position.set(0, 0.575, 26.2);
    this.rootGroup.add(nearWall);

    // Seitenbanden links & rechts
    const sideWallGeo = new THREE.BoxGeometry(0.32, 1.05, 45.0);
    for (const xSign of [-1, 1]) {
      const sw = new THREE.Mesh(sideWallGeo, new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.65 }));
      sw.position.set(xSign * (COURT.RUNOFF_X * 1.28), 0.525, 3.7);
      sw.receiveShadow = true;
      this.rootGroup.add(sw);
    }
  }

  /**
   * Realistische mehrstufige Stadion-Tribünen (Unterrang, Oberrang, Treppenaufgänge,
   * Dachkante & realistische Flutlicht-Pylone).
   */
  private buildStadiumBowl(
    wallColor: string,
    accentColor: string,
    stadiumTitle: string,
    isNight: boolean
  ): void {
    const concreteMat = new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.85 });
    const trimMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.55 });
    const crowdTex = this.createRealisticCrowdTexture(isNight);
    const crowdMat = new THREE.MeshStandardMaterial({ map: crowdTex, roughness: 0.92 });
    const roofMat = new THREE.MeshStandardMaterial({
      color: isNight ? 0x181c24 : 0xe5e7eb,
      metalness: 0.45,
      roughness: 0.45,
    });

    const makeTieredStand = (
      w: number,
      x: number,
      z: number,
      rotY: number,
      withRoof = true
    ) => {
      const g = new THREE.Group();

      // Unterrang (4 gestufte Terrassen für echte 3D-Tiefe)
      for (let tier = 0; tier < 4; tier++) {
        const h = 1.6 + tier * 1.45;
        const depth = 2.0;
        const stepMesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, depth), concreteMat);
        stepMesh.position.set(0, h / 2, -tier * 1.95);
        stepMesh.receiveShadow = true;
        g.add(stepMesh);

        const crowdStrip = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.96, 1.55), crowdMat);
        crowdStrip.position.set(0, h + 0.05, -tier * 1.95 + 0.96);
        crowdStrip.rotation.x = -0.38;
        g.add(crowdStrip);
      }

      // Oberrang-Blende (Fascia)
      const fascia = new THREE.Mesh(new THREE.BoxGeometry(w, 0.72, 0.45), trimMat);
      fascia.position.set(0, 7.6, -6.2);
      g.add(fascia);

      // Oberrang
      const upper = new THREE.Mesh(new THREE.BoxGeometry(w, 5.2, 4.5), concreteMat);
      upper.position.set(0, 10.4, -8.5);
      g.add(upper);

      const upperCrowd = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.95, 4.6), crowdMat);
      upperCrowd.position.set(0, 10.5, -6.2);
      upperCrowd.rotation.x = -0.26;
      g.add(upperCrowd);

      if (withRoof) {
        const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 1.5, 0.45, 7.5), roofMat);
        roof.position.set(0, 13.8, -6.8);
        roof.rotation.x = 0.08;
        g.add(roof);
      }

      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      this.rootGroup.add(g);
    };

    // Ferne Haupttribüne, linke & rechte Tribüne; nahe Tribüne weit hinter Kamera (+32m)
    makeTieredStand(40, 0, -21.5, 0, true);
    makeTieredStand(48, -14.5, 1.5, Math.PI / 2, true);
    makeTieredStand(48, 14.5, 1.5, -Math.PI / 2, true);
    makeTieredStand(40, 0, 32.0, Math.PI, false);

    // Gestochen scharfe Stadion-Anzeigetafel im fernen Hintergrund
    const board = this.createTitleBoard(stadiumTitle, accentColor, isNight);
    board.position.set(0, 12.2, -26.5);
    this.rootGroup.add(board);

    // Stadion-Flutlichtmasten inkl. Lichtkegel-Halo
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x27272a, metalness: 0.78, roughness: 0.3 });
    const lampMat = new THREE.MeshBasicMaterial({ color: isNight ? 0xfffef0 : 0xe4e4e7 });
    const haloTex = this.createSoftRadialGlow(isNight ? '#fffbe6' : '#ffffff');
    const haloMat = new THREE.SpriteMaterial({
      map: haloTex,
      transparent: true,
      opacity: isNight ? 0.55 : 0.14,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const corners: Array<[number, number]> = [
      [-17, -23],
      [17, -23],
      [-17, 25],
      [17, 25],
    ];
    for (const [cx, cz] of corners) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.42, 23, 10), poleMat);
      pole.position.set(cx, 11.5, cz);
      this.rootGroup.add(pole);

      const head = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.45, 0.45), lampMat);
      head.position.set(cx, 23, cz);
      head.lookAt(0, 0, 0);
      this.rootGroup.add(head);

      const halo = new THREE.Sprite(haloMat);
      halo.position.set(cx * 0.95, 22.8, cz * 0.95);
      halo.scale.set(11, 11, 1);
      this.rootGroup.add(halo);
    }
  }

  private buildRooftopSkyline(title: string): void {
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(30, 3.0, 52),
      new THREE.MeshStandardMaterial({ color: 0x181c24, roughness: 0.82 })
    );
    deck.position.set(0, -1.52, 3.0);
    this.rootGroup.add(deck);

    // Glas- & Stahl-Sicherheitsgeländer am Dachrand
    const railMat = new THREE.MeshStandardMaterial({ color: 0x52525b, metalness: 0.8, roughness: 0.25 });
    const accentStrip = new THREE.MeshBasicMaterial({ color: 0xffd600 });
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.2, 50), railMat);
      rail.position.set(side * 14.8, 0.6, 3.0);
      this.rootGroup.add(rail);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 50), accentStrip);
      strip.position.set(side * 14.7, 1.22, 3.0);
      this.rootGroup.add(strip);
    }

    const winTex = this.createSkyscraperWindowTexture();
    const bldgMatA = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      map: winTex,
      emissive: 0x60a5fa,
      emissiveMap: winTex,
      emissiveIntensity: 0.72,
      metalness: 0.55,
      roughness: 0.3,
    });
    const bldgMatB = new THREE.MeshStandardMaterial({
      color: 0x111827,
      map: winTex,
      emissive: 0xfde047,
      emissiveMap: winTex,
      emissiveIntensity: 0.65,
      metalness: 0.55,
      roughness: 0.3,
    });

    const towers: Array<[number, number, number, number, number]> = [
      [-30, -34, 10, 52, 10],
      [-15, -42, 11, 68, 11],
      [0, -48, 13, 78, 12],
      [15, -40, 10, 60, 10],
      [29, -34, 11, 48, 10],
      [-34, -10, 11, 45, 12],
      [-36, 14, 12, 42, 11],
      [34, -8, 11, 50, 11],
      [36, 16, 11, 40, 11],
    ];
    towers.forEach(([x, z, w, h, d], idx) => {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        idx % 2 === 0 ? bldgMatA : bldgMatB
      );
      mesh.position.set(x, h / 2 - 26, z);
      this.rootGroup.add(mesh);

      // Dachantenne + rotes Flugwarnlicht
      if (idx % 2 === 0) {
        const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.16, 7, 6), railMat);
        spire.position.set(x, h - 22.5, z);
        this.rootGroup.add(spire);
        const beacon = new THREE.Mesh(
          new THREE.SphereGeometry(0.28, 8, 8),
          new THREE.MeshBasicMaterial({ color: 0xef4444 })
        );
        beacon.position.set(x, h - 19, z);
        this.rootGroup.add(beacon);
      }
    });

    const board = this.createTitleBoard(title, '#ffd600', true);
    board.position.set(0, 6.8, -21.5);
    this.rootGroup.add(board);
  }

  private buildTropicalBeach(title: string): void {
    const island = new THREE.Mesh(
      new THREE.CylinderGeometry(32, 38, 2.0, 40),
      new THREE.MeshStandardMaterial({ color: 0xe6cb99, roughness: 0.95 })
    );
    island.position.set(0, -1.04, 2.0);
    this.rootGroup.add(island);

    // Sanfter Strand-Schaumring
    const foamRing = new THREE.Mesh(
      new THREE.RingGeometry(31.5, 34.5, 48),
      new THREE.MeshBasicMaterial({
        color: 0xe0f7fa,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
      })
    );
    foamRing.rotation.x = -Math.PI / 2;
    foamRing.position.set(0, -0.52, 2.0);
    this.rootGroup.add(foamRing);

    const ocean = new THREE.Mesh(
      new THREE.PlaneGeometry(360, 360),
      new THREE.MeshStandardMaterial({
        color: 0x0891b2,
        roughness: 0.16,
        metalness: 0.25,
      })
    );
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.y = -0.6;
    this.rootGroup.add(ocean);
    this.animatedObjects.push((t) => {
      ocean.position.y = -0.6 + Math.sin(t * 1.35) * 0.06;
      foamRing.scale.setScalar(1 + Math.sin(t * 1.35) * 0.015);
    });

    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x7c5332, roughness: 0.92 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.72, side: THREE.DoubleSide });
    const palmPositions: Array<[number, number, number]> = [
      [-16, -22, 0.15],
      [-9, -25, -0.1],
      [10, -25, 0.12],
      [17, -21, -0.15],
      [-18, -3, 0.12],
      [18, -4, -0.12],
      [-18, 16, 0.1],
      [18, 15, -0.14],
    ];
    for (const [px, pz, tilt] of palmPositions) {
      const palm = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.34, 7.6, 8), trunkMat);
      trunk.position.y = 3.8;
      trunk.rotation.z = tilt;
      trunk.castShadow = true;
      palm.add(trunk);

      const crown = new THREE.Group();
      crown.position.set(-Math.sin(tilt) * 3.8, 7.5, 0);
      for (let i = 0; i < 8; i++) {
        const frond = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.06, 3.6), leafMat);
        const angle = (i / 8) * Math.PI * 2;
        frond.rotation.y = angle;
        frond.rotation.x = 0.38;
        frond.position.set(Math.sin(angle) * 1.55, 0, Math.cos(angle) * 1.55);
        crown.add(frond);
      }
      palm.add(crown);
      palm.position.set(px, 0, pz);
      this.rootGroup.add(palm);
      this.animatedObjects.push((t) => {
        crown.rotation.z = Math.sin(t * 1.4 + px) * 0.05;
      });
    }

    const board = this.createTitleBoard(title, '#0891b2', false);
    board.position.set(0, 5.4, -22.5);
    this.rootGroup.add(board);
  }

  private buildAlpineMountain(title: string): void {
    const plateau = new THREE.Mesh(
      new THREE.CylinderGeometry(32, 40, 5.0, 20),
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.9 })
    );
    plateau.position.set(0, -2.54, 2.0);
    this.rootGroup.add(plateau);

    const rockMat = new THREE.MeshStandardMaterial({ color: 0x526071, roughness: 0.92, flatShading: true });
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.58, flatShading: true });

    const peaks: Array<[number, number, number, number]> = [
      [-50, -56, 24, 38],
      [-22, -70, 30, 52],
      [14, -66, 28, 48],
      [46, -54, 26, 40],
      [-64, -14, 26, 34],
      [64, -12, 26, 36],
    ];
    for (const [x, z, r, h] of peaks) {
      const mtn = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), rockMat);
      mtn.position.set(x, h / 2 - 4, z);
      this.rootGroup.add(mtn);

      const cap = new THREE.Mesh(new THREE.ConeGeometry(r * 0.48, h * 0.46, 7), snowMat);
      cap.position.set(x, h - h * 0.23 - 4.05, z);
      this.rootGroup.add(cap);
    }

    const pineMat = new THREE.MeshStandardMaterial({ color: 0x14452f, roughness: 0.9 });
    for (let i = -4; i <= 4; i++) {
      if (Math.abs(i) < 1) continue;
      const pine = new THREE.Mesh(new THREE.ConeGeometry(1.5, 5.8, 7), pineMat);
      pine.position.set(i * 4.8, 2.9, -22.5);
      pine.castShadow = true;
      this.rootGroup.add(pine);
    }

    const board = this.createTitleBoard(title, '#0284c7', false);
    board.position.set(0, 6.4, -22.5);
    this.rootGroup.add(board);
  }

  private buildCyberNeonArena(title: string): void {
    const steelRibMat = new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.8, roughness: 0.25 });
    const archMatCyan = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const archMatYellow = new THREE.MeshBasicMaterial({ color: 0xffd600 });

    for (let i = -3; i <= 4; i++) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(20.5, 0.36, 8, 42, Math.PI), steelRibMat);
      rib.position.set(0, 0, i * 6.8);
      this.rootGroup.add(rib);

      const led = new THREE.Mesh(
        new THREE.TorusGeometry(20.1, 0.12, 8, 42, Math.PI),
        i % 2 === 0 ? archMatCyan : archMatYellow
      );
      led.position.set(0, 0, i * 6.8);
      this.rootGroup.add(led);
    }

    const wallMat = new THREE.MeshStandardMaterial({ color: 0x070a14, roughness: 0.55, metalness: 0.5 });
    for (const xSign of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.6, 15, 60), wallMat);
      wall.position.set(xSign * 20.5, 7.5, 3);
      this.rootGroup.add(wall);
    }

    const board = this.createTitleBoard(title, '#22d3ee', true);
    board.position.set(0, 8.6, -23.0);
    this.rootGroup.add(board);
  }

  /**
   * Hochauflösende 1024×1024 PBR-Belagtexturen (Albedomap + BumpMap + RoughnessMap)
   * mit 16x Anisotropie und realistischen Gebrauchsspuren an den Grundlinien!
   */
  private createPBRSurfaceBundle(
    surface: LocationConfig['surface'],
    baseHex: string,
    isOuter: boolean
  ): SurfaceTextureBundle {
    const size = isOuter ? 512 : 1024;
    const colorCanvas = document.createElement('canvas');
    colorCanvas.width = size;
    colorCanvas.height = size;
    const cCtx = colorCanvas.getContext('2d')!;

    const bumpCanvas = document.createElement('canvas');
    bumpCanvas.width = size;
    bumpCanvas.height = size;
    const bCtx = bumpCanvas.getContext('2d')!;

    const roughCanvas = document.createElement('canvas');
    roughCanvas.width = size;
    roughCanvas.height = size;
    const rCtx = roughCanvas.getContext('2d')!;

    cCtx.fillStyle = baseHex;
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = surface === 'hard' ? '#a6a6a6' : surface === 'carpet' ? '#999999' : '#e0e0e0';
    rCtx.fillRect(0, 0, size, size);

    if (surface === 'grass') {
      if (!isOuter) {
        // Realistische abwechselnde Mähbahnen (Wimbledon-Stil)
        const stripes = 18;
        const stripeH = size / stripes;
        for (let i = 0; i < stripes; i++) {
          cCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.055)' : 'rgba(0,25,0,0.065)';
          cCtx.fillRect(0, i * stripeH, size, stripeH);
          rCtx.fillStyle = i % 2 === 0 ? '#d8d8d8' : '#eaeaea';
          rCtx.fillRect(0, i * stripeH, size, stripeH);
        }
        // Authentische leicht abgenutzte Grundlinien-Zonen
        for (const gy of [size * 0.04, size * 0.96]) {
          const wear = cCtx.createRadialGradient(size / 2, gy, size * 0.02, size / 2, gy, size * 0.24);
          wear.addColorStop(0, 'rgba(138, 118, 72, 0.26)');
          wear.addColorStop(1, 'rgba(138, 118, 72, 0)');
          cCtx.fillStyle = wear;
          cCtx.fillRect(0, gy - size * 0.25, size, size * 0.5);
        }
      }
      // Feine Grashalm-Mikrostruktur + Bump
      const blades = isOuter ? 6500 : 18000;
      for (let i = 0; i < blades; i++) {
        const x = Math.random() * size;
        const y = Math.random() * size;
        const dark = i % 2 === 0;
        cCtx.fillStyle = dark ? 'rgba(10, 42, 12, 0.14)' : 'rgba(170, 225, 130, 0.10)';
        cCtx.fillRect(x, y, 2, 5);
        bCtx.fillStyle = dark ? '#585858' : '#a8a8a8';
        bCtx.fillRect(x, y, 2, 4);
      }
    } else if (surface === 'clay') {
      // Feine horizontale Abziehbesen-Spuren
      for (let y = 0; y < size; y += 6) {
        cCtx.fillStyle = y % 12 === 0 ? 'rgba(255,220,190,0.032)' : 'rgba(85,25,8,0.035)';
        cCtx.fillRect(0, y, size, 3);
      }
      if (!isOuter) {
        // Realistische abgedunkelte Rutsch- und Laufbereiche an den Grundlinien
        for (const gy of [size * 0.06, size * 0.94]) {
          const wear = cCtx.createRadialGradient(size / 2, gy, size * 0.03, size / 2, gy, size * 0.3);
          wear.addColorStop(0, 'rgba(92, 30, 12, 0.22)');
          wear.addColorStop(1, 'rgba(92, 30, 12, 0)');
          cCtx.fillStyle = wear;
          cCtx.fillRect(0, gy - size * 0.3, size, size * 0.6);
        }
      }
      // Reiche Ziegelmehl-Körnung & plastischer Sand-Bump
      const grains = isOuter ? 8000 : 22000;
      for (let i = 0; i < grains; i++) {
        const x = Math.random() * size;
        const y = Math.random() * size;
        const r = Math.random();
        cCtx.fillStyle =
          r < 0.45
            ? 'rgba(255, 210, 175, 0.12)'
            : r < 0.85
              ? 'rgba(88, 28, 10, 0.13)'
              : 'rgba(235, 150, 105, 0.15)';
        cCtx.fillRect(x, y, 2.2, 2.2);
        bCtx.fillStyle = r < 0.5 ? '#a8a8a8' : '#555555';
        bCtx.fillRect(x, y, 2, 2);
      }
    } else if (surface === 'carpet') {
      cCtx.strokeStyle = 'rgba(34, 211, 238, 0.11)';
      cCtx.lineWidth = 1;
      for (let p = 0; p < size; p += 32) {
        cCtx.beginPath();
        cCtx.moveTo(p, 0);
        cCtx.lineTo(p, size);
        cCtx.moveTo(0, p);
        cCtx.lineTo(size, p);
        cCtx.stroke();
      }
      for (let i = 0; i < 8000; i++) {
        const x = Math.random() * size;
        const y = Math.random() * size;
        bCtx.fillStyle = i % 2 === 0 ? '#949494' : '#6c6c6c';
        bCtx.fillRect(x, y, 2, 2);
      }
    } else {
      // Turnier-Hartplatz (feinkörniges Acryl + subtile Laufspuren)
      if (!isOuter) {
        for (const gy of [size * 0.06, size * 0.94]) {
          const wear = cCtx.createRadialGradient(size / 2, gy, size * 0.02, size / 2, gy, size * 0.28);
          wear.addColorStop(0, 'rgba(255, 255, 255, 0.07)');
          wear.addColorStop(1, 'rgba(255, 255, 255, 0)');
          cCtx.fillStyle = wear;
          cCtx.fillRect(0, gy - size * 0.28, size, size * 0.56);
        }
      }
      const dots = isOuter ? 6500 : 18000;
      for (let i = 0; i < dots; i++) {
        const x = Math.random() * size;
        const y = Math.random() * size;
        const bright = i % 2 === 0;
        cCtx.fillStyle = bright ? 'rgba(255,255,255,0.048)' : 'rgba(0,0,0,0.055)';
        cCtx.fillRect(x, y, 2, 2);
        bCtx.fillStyle = bright ? '#989898' : '#686868';
        bCtx.fillRect(x, y, 2, 2);
        rCtx.fillStyle = bright ? '#b4b4b4' : '#969696';
        rCtx.fillRect(x, y, 2, 2);
      }
    }

    const setupTex = (canvas: HTMLCanvasElement, isColor: boolean) => {
      const tex = new THREE.CanvasTexture(canvas);
      if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(isOuter ? 4 : 1, isOuter ? 6 : 1);
      tex.anisotropy = 16;
      return tex;
    };

    return {
      map: setupTex(colorCanvas, true),
      bumpMap: setupTex(bumpCanvas, false),
      roughnessMap: setupTex(roughCanvas, false),
    };
  }

  private createRealisticCrowdTexture(isNight: boolean): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = isNight ? '#0c1018' : '#1f2630';
    ctx.fillRect(0, 0, 512, 128);

    // Realistische, gedämpfte Zuschauer-Kleidungsfarben
    const shirtColors = ['#e5e7eb', '#cbd5e1', '#94a3b8', '#475569', '#1e293b', '#7f1d1d', '#1e3a5f', '#d6c7b2', '#3f6212'];
    const skinColors = ['#e8be9e', '#d6a47c', '#c68d66', '#8d5838'];

    for (let row = 0; row < 8; row++) {
      const y = 10 + row * 15;
      // Sitzreihen-Schatten
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(0, y + 6, 512, 4);

      for (let x = 6; x < 506; x += 9) {
        if (Math.random() > 0.1) {
          const jitterX = (Math.random() - 0.5) * 2.5;
          // Schultern
          ctx.fillStyle = shirtColors[Math.floor(Math.random() * shirtColors.length)];
          ctx.fillRect(x + jitterX - 3, y + 1, 6, 6);
          // Kopf
          ctx.fillStyle = skinColors[Math.floor(Math.random() * skinColors.length)];
          ctx.beginPath();
          ctx.arc(x + jitterX, y - 1, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.set(3, 1);
    return tex;
  }

  private createBannerTexture(title: string, accentHex: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 96;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0c0e12';
    ctx.fillRect(0, 0, 1024, 96);
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 0, 1024, 8);
    ctx.fillStyle = '#ffd600';
    ctx.fillRect(0, 88, 1024, 8);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 30px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = `${title.toUpperCase()}   •   COURT LEGENDS TOUR   •   GRAND SLAM`;
    ctx.fillText(label, 512, 48);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  private createTitleBoard(title: string, accent: string, isNight: boolean): THREE.Mesh {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 96;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = isNight ? '#07080c' : '#0d1117';
    ctx.fillRect(0, 0, 512, 96);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 5;
    ctx.strokeRect(4, 4, 504, 88);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 32px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title.toUpperCase(), 256, 49);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return new THREE.Mesh(
      new THREE.BoxGeometry(15, 2.6, 0.4),
      new THREE.MeshBasicMaterial({ map: tex })
    );
  }

  private createMiniTextCanvas(
    text: string,
    bg: string,
    fg: string,
    w: number,
    h: number,
    fontSize: number
  ): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = fg;
    ctx.font = `900 ${fontSize}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 2);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createSoftRadialGlow(hex: string): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
    g.addColorStop(0, hex);
    g.addColorStop(0.35, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }

  private createSkyscraperWindowTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#070a12';
    ctx.fillRect(0, 0, 256, 512);
    for (let y = 8; y < 504; y += 14) {
      for (let x = 8; x < 248; x += 16) {
        if (Math.random() > 0.32) {
          ctx.fillStyle = Math.random() > 0.3 ? '#fef9c3' : '#bae6fd';
          ctx.fillRect(x, y, 10, 7);
        }
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  private clearCurrent(): void {
    this.animatedObjects = [];
    this.netGroup = null;
    while (this.rootGroup.children.length > 0) {
      const child = this.rootGroup.children[0];
      this.rootGroup.remove(child);
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material.dispose();
          }
        }
      });
    }
  }
}
