import * as THREE from 'three';

/** WebGLRenderer + сцена + свет. Только WebGL (WebGPURenderer запрещён CLAUDE.md). */
export class SceneRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly sun: THREE.DirectionalLight;

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color(0x9cc4e4);
    this.scene.fog = new THREE.Fog(0x9cc4e4, 150, 650);

    this.scene.add(new THREE.HemisphereLight(0xdfefff, 0x4a5a3a, 1.1));
    this.sun = new THREE.DirectionalLight(0xfff2dd, 1.6);
    this.sun.position.set(120, 200, 80);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -300; sc.right = 300; sc.top = 200; sc.bottom = -200;
    sc.near = 10; sc.far = 600;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
  }

  /** Свет, тени и небо — на активную трассу (трассы разнесены по миру). */
  focusOn(center: THREE.Vector3, radius: number, skyColor = 0x9cc4e4): void {
    this.sun.position.set(center.x + 120, center.y + 200, center.z + 80);
    this.sun.target.position.copy(center);
    const sc = this.sun.shadow.camera;
    const r = Math.min(Math.max(radius, 200), 700);
    sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r;
    sc.far = 900;
    sc.updateProjectionMatrix();
    (this.scene.background as THREE.Color).setHex(skyColor);
    (this.scene.fog as THREE.Fog).color.setHex(skyColor);
  }
}
