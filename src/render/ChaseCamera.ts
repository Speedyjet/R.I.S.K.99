import * as THREE from 'three';

/** Камера преследования: сзади-сверху, с плавным догоном (frame-rate независимо). */
export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  private readonly pos = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private initialized = false;
  private readonly tmp = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();

  constructor(
    private distance = 7.5,
    private height = 2.6,
  ) {
    this.camera = new THREE.PerspectiveCamera(65, 1, 0.1, 1500);
  }

  update(targetPos: THREE.Vector3, targetRot: THREE.Quaternion, speedMs: number, dt: number): void {
    // Направление «вперёд» только по горизонтали, чтобы камера не кувыркалась вместе с машиной.
    this.fwd.set(1, 0, 0).applyQuaternion(targetRot);
    this.fwd.y = 0;
    if (this.fwd.lengthSq() < 1e-4) this.fwd.set(1, 0, 0);
    this.fwd.normalize();

    const dist = this.distance + Math.min(Math.abs(speedMs) * 0.03, 2);
    const desired = this.tmp.copy(targetPos).addScaledVector(this.fwd, -dist);
    desired.y = targetPos.y + this.height;

    const lookTarget = targetPos.clone().addScaledVector(this.fwd, 4);
    lookTarget.y += 0.8;

    if (!this.initialized) {
      this.pos.copy(desired);
      this.look.copy(lookTarget);
      this.initialized = true;
    }
    const kPos = 1 - Math.exp(-8 * dt);
    const kLook = 1 - Math.exp(-14 * dt);
    this.pos.lerp(desired, kPos);
    this.look.lerp(lookTarget, kLook);

    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.look);

    // Лёгкое расширение FOV на скорости
    const fov = 65 + Math.min(Math.abs(speedMs) * 0.18, 12);
    if (Math.abs(fov - this.camera.fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  snap(): void {
    this.initialized = false;
  }
}
