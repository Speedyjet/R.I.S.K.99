import * as THREE from 'three';
import { GameLoop } from './GameLoop';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { Car } from '../physics/Car';
import { TestTrack } from '../track/TestTrack';
import { InputManager, type PlayerIndex } from '../input/InputManager';
import { SceneRenderer } from '../render/SceneRenderer';
import { SplitScreen } from '../render/SplitScreen';
import { ChaseCamera } from '../render/ChaseCamera';
import { CarModel } from '../render/CarModel';
import { AudioManager, type EngineSource } from '../audio/AudioManager';
import { Hud } from '../ui/Hud';
import { VEHICLES } from '../data/vehicles';

/** Связывает все подсистемы вертикального среза. */
export class Game {
  private readonly loop: GameLoop;
  private readonly physics: PhysicsWorld;
  private readonly sceneRenderer: SceneRenderer;
  private readonly split: SplitScreen;
  private readonly input = new InputManager();
  private readonly audio = new AudioManager();
  private readonly cars: Car[] = [];
  private readonly models: CarModel[] = [];
  private readonly chaseCams: ChaseCamera[] = [];
  private readonly engines: EngineSource[] = [];
  private readonly hud: Hud;
  private readonly track: TestTrack;
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpRot = new THREE.Quaternion();

  constructor(container: HTMLElement) {
    this.loop = new GameLoop({
      fixedUpdate: (dt) => this.fixedUpdate(dt),
      render: (dt, alpha) => this.render(dt, alpha),
    }, 120);

    this.physics = new PhysicsWorld(this.loop.fixedDt);
    this.sceneRenderer = new SceneRenderer(container);

    this.track = new TestTrack(this.physics.world);
    this.sceneRenderer.scene.add(this.track.group);

    for (let i = 0; i < 2; i++) {
      const spawn = this.track.spawns[i];
      const car = new Car(this.physics.world, VEHICLES[i], spawn.position, spawn.yaw);
      const model = new CarModel(car);
      this.sceneRenderer.scene.add(model.root);
      this.cars.push(car);
      this.models.push(model);
      this.chaseCams.push(new ChaseCamera());
      this.engines.push(this.audio.createEngineSource());
    }

    this.split = new SplitScreen(this.sceneRenderer.renderer, [this.chaseCams[0].camera, this.chaseCams[1].camera]);
    this.hud = new Hud(container, this.cars, {
      onToggleSplit: () => this.split.toggleTwoPlayer(),
      onToggleOrientation: () => this.split.toggleOrientation(),
    });

    // Для отладки из консоли: window.__game.cars[0].damage.health = 20
    (window as unknown as { __game: Game }).__game = this;
    console.info('[Game] готово. P1: WASD + Space, P2: стрелки + Right Ctrl, F2 — сплит-скрин');
  }

  start(): void {
    this.loop.start();
  }

  private fixedUpdate(dt: number): void {
    const splitActive = this.split.activeCount === 2;
    for (let i = 0; i < this.cars.length; i++) {
      const controlled = i === 0 || splitActive; // в 1P вторая машина стоит
      const c = controlled
        ? this.input.getControls(i as PlayerIndex, splitActive)
        : { throttle: 0, brake: 0, steer: 0, handbrake: true };
      this.cars[i].preStep(c, dt);
    }
    this.physics.step();
    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];
      car.postStep(dt);
      if (car.damage.lastImpactStrength > 0) this.input.rumble(i as PlayerIndex, car.damage.lastImpactStrength, 180);
    }
  }

  private render(dt: number, alpha: number): void {
    this.input.pollGamepads();
    const actions = this.input.consumeActions();
    if (actions.toggleSplit) this.split.toggleTwoPlayer();
    if (actions.toggleOrientation) this.split.toggleOrientation();
    if (actions.toggleMute) this.audio.toggleMute();
    if (actions.repair) {
      for (const car of this.cars) car.damage.repair();
      console.info('[Game] отладочный ремонт: обе машины 100%');
    }
    actions.reset.forEach((r, i) => {
      if (r) {
        this.cars[i].resetUpright();
        console.info(`[Game] P${i + 1}: машина поставлена на колёса`);
      }
    });

    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];
      this.models[i].sync(alpha);
      car.getInterpolated(alpha, this.tmpPos, this.tmpRot);
      this.chaseCams[i].update(this.tmpPos, this.tmpRot, car.speedMs, dt);
      this.engines[i].position.copy(this.tmpPos);
      this.engines[i].setRpm(car.rpm, car.throttleOut, car.engineRunning);
    }

    this.audio.update(this.split.activeCameras);
    this.split.render(this.sceneRenderer.scene);
    this.hud.update(this.cars, this.split, this.input.padStatus, this.loop.fps, this.audio.state);
  }
}
