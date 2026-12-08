import * as THREE from 'three';
import type { LocationConfig } from '@tennis/shared';

export type GraphicsQuality = 'low' | 'medium' | 'high';

/**
 * PBR-SceneManager mit prozeduraler Stadion-Environment-Map (PMREM),
 * hochauflösenden Soft-Shadows (2048px), 3-Punkt-Stadionbeleuchtung
 * und realistischem atmosphärischem Himmel für 60 FPS.
 */
export class SceneManager {
  public readonly canvas: HTMLCanvasElement;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;

  private hemiLight: THREE.HemisphereLight;
  private sunLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private skyMesh: THREE.Mesh;
  private pmremGenerator: THREE.PMREMGenerator;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private quality: GraphicsQuality = 'medium';

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xc4d8ef, 0.0042);

    this.camera = new THREE.PerspectiveCamera(52, 9 / 16, 0.3, 320);
    this.camera.position.set(0, 8.5, 23.0);
    this.camera.lookAt(0, 0.8, -1.6);

    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.pmremGenerator.compileEquirectangularShader();

    // 1. Natürliches Himmels- & Boden-Umgebungslicht
    this.hemiLight = new THREE.HemisphereLight(0xf8fbff, 0x4b423b, 0.72);
    this.scene.add(this.hemiLight);

    // 2. Haupt-Sonnen-/Flutlicht mit hochauflösenden, scharfen Schatten
    this.sunLight = new THREE.DirectionalLight(0xfff5e4, 2.25);
    this.sunLight.position.set(18, 28, 16);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 78;
    this.sunLight.shadow.camera.left = -16.5;
    this.sunLight.shadow.camera.right = 16.5;
    this.sunLight.shadow.camera.top = 19.5;
    this.sunLight.shadow.camera.bottom = -19.5;
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);

    // 3. Weiches Aufhelllicht von der Gegenseite (verhindert zu harte schwarze Schatten)
    this.fillLight = new THREE.DirectionalLight(0xdbeafe, 0.55);
    this.fillLight.position.set(-18, 15, 10);
    this.scene.add(this.fillLight);

    // 4. Gegenlicht für klare Kontur der Athleten und Schläger
    this.rimLight = new THREE.DirectionalLight(0xffffff, 0.48);
    this.rimLight.position.set(-10, 14, -22);
    this.scene.add(this.rimLight);

    // Atmosphärische Himmelskuppel
    const skyGeo = new THREE.SphereGeometry(190, 32, 20);
    const skyMat = new THREE.MeshBasicMaterial({
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.scene.add(this.skyMesh);

    this.setQuality('medium');
    this.resize();
  }

  public setQuality(quality: GraphicsQuality): void {
    this.quality = quality;
    const dpr = window.devicePixelRatio || 1;
    const maxDpr = quality === 'high' ? 2.0 : quality === 'medium' ? 1.65 : 1.0;
    this.renderer.setPixelRatio(Math.min(dpr, maxDpr));

    this.renderer.shadowMap.enabled = true;
    this.sunLight.castShadow = true;
    const size = quality === 'low' ? 1024 : 2048;
    if (this.sunLight.shadow.mapSize.width !== size) {
      this.sunLight.shadow.mapSize.width = size;
      this.sunLight.shadow.mapSize.height = size;
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
    this.resize();
  }

  public getQuality(): GraphicsQuality {
    return this.quality;
  }

  public applyLocationLighting(location: LocationConfig): void {
    const p = location.palette;

    this.sunLight.color.set(p.sunColor);
    this.sunLight.intensity = p.isNight ? p.sunIntensity * 1.12 : p.sunIntensity * 1.18;
    this.sunLight.position.set(p.isNight ? 13 : 19, p.isNight ? 28 : 27, p.isNight ? 12 : 16);

    this.hemiLight.color.set(p.ambientColor);
    this.hemiLight.groundColor.set(p.outerColor);
    this.hemiLight.intensity = p.isNight ? 0.62 : 0.78;

    this.fillLight.color.set(p.isNight ? '#cbd5e1' : '#e2f0ff');
    this.fillLight.intensity = p.isNight ? 0.58 : 0.48;

    this.rimLight.color.set(p.isNight ? p.accentColor : '#fff7e6');
    this.rimLight.intensity = p.isNight ? 0.72 : 0.44;

    this.scene.fog = new THREE.FogExp2(p.fogColor, p.isNight ? 0.0068 : 0.0038);
    this.renderer.toneMappingExposure = p.isNight ? 1.12 : 1.02;

    this.updateSkyDome(location);
    this.updateEnvironmentReflections(location);
  }

  /**
   * Erzeugt eine realistische Himmelskuppel mit atmosphärischem Horizont-Verlauf,
   * weicher Sonnenscheibe & Wolkenbändern (Tag) bzw. Sternenhimmel & Stadtglühen (Nacht).
   */
  private updateSkyDome(location: LocationConfig): void {
    const p = location.palette;
    const skyCanvas = document.createElement('canvas');
    skyCanvas.width = 512;
    skyCanvas.height = 256;
    const ctx = skyCanvas.getContext('2d')!;

    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, p.skyTop);
    grad.addColorStop(0.46, p.skyBottom);
    grad.addColorStop(0.68, p.fogColor);
    grad.addColorStop(1.0, p.fogColor);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);

    if (p.isNight) {
      // Feiner Sternenhimmel im oberen Bereich
      for (let i = 0; i < 240; i++) {
        const sx = Math.random() * 512;
        const sy = Math.random() * 115;
        const alpha = 0.25 + Math.random() * 0.65;
        ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(2)})`;
        ctx.fillRect(sx, sy, Math.random() > 0.85 ? 2 : 1, Math.random() > 0.85 ? 2 : 1);
      }
      // Subtiler Flutlicht-/Horizontschein
      const glow = ctx.createLinearGradient(0, 105, 0, 170);
      glow.addColorStop(0, 'rgba(255,255,255,0)');
      glow.addColorStop(1, 'rgba(180,200,255,0.14)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 105, 512, 65);
    } else {
      // Weiche Sonnenscheibe mit Corona
      const sunX = 330;
      const sunY = 72;
      const sunGrad = ctx.createRadialGradient(sunX, sunY, 3, sunX, sunY, 64);
      sunGrad.addColorStop(0, 'rgba(255, 254, 240, 0.95)');
      sunGrad.addColorStop(0.22, 'rgba(255, 245, 215, 0.42)');
      sunGrad.addColorStop(1, 'rgba(255, 245, 215, 0)');
      ctx.fillStyle = sunGrad;
      ctx.fillRect(sunX - 70, sunY - 70, 140, 140);

      // Dezente, realistische Schönwetter-Wolkenstreifen
      for (let c = 0; c < 18; c++) {
        const cx = Math.random() * 512;
        const cy = 62 + Math.random() * 52;
        const rx = 28 + Math.random() * 55;
        const ry = 6 + Math.random() * 11;
        const cGrad = ctx.createRadialGradient(cx, cy, 2, cx, cy, rx);
        cGrad.addColorStop(0, 'rgba(255, 255, 255, 0.26)');
        cGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(1, ry / rx);
        ctx.fillStyle = cGrad;
        ctx.beginPath();
        ctx.arc(0, 0, rx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    const tex = new THREE.CanvasTexture(skyCanvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = this.skyMesh.material as THREE.MeshBasicMaterial;
    mat.map?.dispose();
    mat.map = tex;
    mat.needsUpdate = true;
  }

  /**
   * Generiert eine leichtgewichtige PBR-Environment-Map (PMREM) für realistische
   * Reflexionen auf Metall, Schlägern, Netzpfosten und Platzoberflächen.
   */
  private updateEnvironmentReflections(location: LocationConfig): void {
    const p = location.palette;
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(p.isNight ? '#0a0f1c' : p.skyBottom);

    // Helle Lichtpaneele für realistische Glanzlichter (Sonne / Flutlichter)
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(30, 30),
      new THREE.MeshBasicMaterial({
        color: p.isNight ? '#e2e8f0' : '#ffffff',
        side: THREE.DoubleSide,
      })
    );
    ceiling.position.set(0, 14, 0);
    ceiling.rotation.x = Math.PI / 2;
    envScene.add(ceiling);

    const sunPanel = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 14),
      new THREE.MeshBasicMaterial({ color: p.sunColor, side: THREE.DoubleSide })
    );
    sunPanel.position.set(14, 12, 10);
    sunPanel.lookAt(0, 0, 0);
    envScene.add(sunPanel);

    const floorBounce = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40),
      new THREE.MeshBasicMaterial({ color: p.courtColor, side: THREE.DoubleSide })
    );
    floorBounce.position.set(0, -10, 0);
    floorBounce.rotation.x = -Math.PI / 2;
    envScene.add(floorBounce);

    const nextRt = this.pmremGenerator.fromScene(envScene, 0.045);
    this.envRenderTarget?.dispose();
    this.envRenderTarget = nextRt;
    this.scene.environment = nextRt.texture;
    this.scene.environmentIntensity = p.isNight ? 0.65 : 0.55;

    // Hilfsgeometrien aufräumen
    envScene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        (obj.material as THREE.Material).dispose();
      }
    });
  }

  public resize(): void {
    const parent = this.canvas.parentElement;
    const width = Math.max(1, parent?.clientWidth ?? window.innerWidth);
    const height = Math.max(1, parent?.clientHeight ?? window.innerHeight);

    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  public render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
