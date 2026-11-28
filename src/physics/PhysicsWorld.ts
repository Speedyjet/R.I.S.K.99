import RAPIER from '@dimforge/rapier3d-compat';

/** Обёртка над миром Rapier. Шаг вызывается только из фиксированного цикла. */
export class PhysicsWorld {
  readonly world: RAPIER.World;

  constructor(fixedDt: number) {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = fixedDt;
  }

  step(): void {
    this.world.step();
  }
}
