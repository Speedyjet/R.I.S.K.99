import * as THREE from 'three';
import { GameLoop } from './GameLoop';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { Car, type CarControls } from '../physics/Car';
import { TestTrack } from '../track/TestTrack';
import { InputManager, type PlayerIndex } from '../input/InputManager';
import { SceneRenderer } from '../render/SceneRenderer';
import { SplitScreen } from '../render/SplitScreen';
import { ChaseCamera } from '../render/ChaseCamera';
import { CarModel } from '../render/CarModel';
import { AudioManager, type EngineSource } from '../audio/AudioManager';
import { Hud } from '../ui/Hud';
import { RaceHud } from '../ui/RaceHud';
import { RaceSession } from '../race/RaceSession';
import type { VehicleSpec } from '../data/VehicleSpec';
import { AIDriver } from '../ai/AIDriver';
import { TRAFFIC_VEHICLES } from '../data/traffic';
import { logger } from '../debug/Logger';

export interface SessionCar {
  spec: VehicleSpec;
  /** Прочность на старте (из гаража карьеры или 100 для тест-драйва). */
  health: number;
}

export interface SessionConfig {
  /** free — тест-драйв (выход по Esc, F5-ремонт); race — заезд на время (дуэль, этап турнира), F5 отключён. */
  kind: 'free' | 'race';
  cars: SessionCar[];
  laps?: number;
  /** Эталонное время соперника на всю дистанцию (для HUD и итога). */
  targetTime?: number;
  rivalLabel?: string;
  /** Сразу включить сплит-скрин (нужно ≥ 2 машин). */
  twoPlayers?: boolean;
  /** Гражданский трафик: число машин (половина — по ходу, половина — навстречу). */
  traffic?: number;
}

interface AICar {
  car: Car;
  model: CarModel;
  engine: EngineSource;
  driver: AIDriver;
}

export interface SessionResult {
  /** true — дистанция пройдена (для free — всегда false). */
  completed: boolean;
  time: number | null;
  lapTimes: number[];
  /** Прочность каждой машины на финише. */
  healths: number[];
}

interface ActiveSession {
  cfg: SessionConfig;
  cars: Car[];
  models: CarModel[];
  engines: EngineSource[];
  race: RaceSession | null;
  ai: AICar[];
  resolve: (r: SessionResult) => void;
  /** Обратный отсчёт до закрытия после финиша/поломки (с). */
  endTimer: number | null;
  result: SessionResult | null;
}

const round1 = (v: number): number => Math.round(v * 10) / 10;
const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const IDLE_CONTROLS: CarControls = { throttle: 0, brake: 0, steer: 0, handbrake: true };
const HELP_FREE = 'R/Y — на колёса · Space — ручник · M — звук · F5 — ремонт · Esc — в гараж';
const HELP_DUEL = 'R/Y — на колёса · Space — ручник · M — звук';

/** Связывает все подсистемы. Машины создаются на время заезда (startSession). */
export class Game {
  private readonly loop: GameLoop;
  private readonly physics: PhysicsWorld;
  private readonly sceneRenderer: SceneRenderer;
  private readonly split: SplitScreen;
  private readonly input = new InputManager();
  private readonly audio = new AudioManager();
  private readonly chaseCams: [ChaseCamera, ChaseCamera] = [new ChaseCamera(), new ChaseCamera()];
  private readonly hud: Hud;
  private readonly raceHud: RaceHud;
  private readonly track: TestTrack;
  private session: ActiveSession | null = null;
  private idleAngle = 0;
  private telemetryTimer = 0;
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

    this.split = new SplitScreen(this.sceneRenderer.renderer, [this.chaseCams[0].camera, this.chaseCams[1].camera]);
    this.hud = new Hud(container, {
      onToggleSplit: () => this.toggleSplit(),
      onToggleOrientation: () => this.split.toggleOrientation(),
    });
    this.raceHud = new RaceHud(container);

    // Для отладки из консоли: __game.cars[0].damage.health = 20
    (window as unknown as { __game: Game }).__game = this;
  }

  start(): void {
    this.loop.start();
  }

  get inSession(): boolean {
    return this.session !== null;
  }

  /** Машины текущего заезда (для отладки из консоли). */
  get cars(): Car[] {
    return this.session?.cars ?? [];
  }

  /** Начать заезд. Promise завершается по финишу/поломке (duel) или по Esc (free). */
  startSession(cfg: SessionConfig): Promise<SessionResult> {
    if (this.session) this.endSession();
    return new Promise((resolve) => {
      const cars: Car[] = [];
      const models: CarModel[] = [];
      const engines: EngineSource[] = [];
      cfg.cars.forEach((sc, i) => {
        const spawn = this.track.spawns[i];
        const car = new Car(this.physics.world, sc.spec, spawn.position, spawn.yaw);
        car.damage.setInitialHealth(sc.health);
        const model = new CarModel(car);
        this.sceneRenderer.scene.add(model.root);
        cars.push(car);
        models.push(model);
        engines.push(this.audio.createEngineSource());
        this.chaseCams[i].snap();
      });
      const race = cfg.kind === 'race' ? new RaceSession(this.track, cars.length, cfg.laps ?? 2) : null;
      const ai = this.spawnTraffic(cfg.traffic ?? 0);
      this.session = { cfg, cars, models, engines, race, ai, resolve, endTimer: null, result: null };
      this.split.setSinglePlayer();
      if (cfg.twoPlayers && cars.length >= 2) this.split.toggleTwoPlayer();
      this.hud.setCars(cars);
      this.hud.setHelp(cfg.kind === 'free' ? HELP_FREE : HELP_DUEL);
      this.hud.setVisible(true);
      this.raceHud.hide();
      console.info(`[Game] заезд «${cfg.kind}»: ${cfg.cars.map((c) => `${c.spec.brand} ${c.spec.model} (${c.health}%)`).join(', ')}`);
      logger.event('session.start', {
        kind: cfg.kind, laps: cfg.laps ?? null, targetTime: cfg.targetTime ?? null, rival: cfg.rivalLabel ?? null,
        traffic: cfg.traffic ?? 0, cars: cfg.cars.map((c) => ({ spec: c.spec.id, health: c.health })),
      });
    });
  }

  private endSession(): void {
    const s = this.session;
    if (!s) return;
    const result: SessionResult = s.result ?? {
      completed: false,
      time: null,
      lapTimes: s.race?.racers[0].lapTimes ?? [],
      healths: s.cars.map((c) => c.damage.health),
    };
    logger.event('session.end', {
      kind: s.cfg.kind, completed: result.completed, time: result.time, lapTimes: result.lapTimes,
      healths: result.healths.map((h) => Math.round(h)), elapsed: s.race ? Math.round(s.race.elapsed * 100) / 100 : null,
    });
    s.cars.forEach((c) => c.dispose(this.physics.world));
    s.models.forEach((m) => m.dispose());
    s.engines.forEach((e) => this.audio.removeSource(e));
    for (const a of s.ai) {
      a.car.dispose(this.physics.world);
      a.model.dispose();
      this.audio.removeSource(a.engine);
    }
    this.session = null;
    this.split.setSinglePlayer();
    this.hud.setVisible(false);
    this.raceHud.hide();
    s.resolve(result);
  }

  /** Трафик равномерно по кругу: чётные — по ходу (правая полоса), нечётные — навстречу. */
  private spawnTraffic(count: number): AICar[] {
    const out: AICar[] = [];
    const lane = this.track.roadHalfWidth * 0.5;
    for (let i = 0; i < count; i++) {
      const spec = TRAFFIC_VEHICLES[i % TRAFFIC_VEHICLES.length];
      const direction: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const car = new Car(this.physics.world, spec, new THREE.Vector3(0, 5, 0));
      const driver = new AIDriver(car, this.track, {
        laneOffset: lane,
        cruiseKmh: direction === 1 ? 70 : 60,
        direction,
        maxLateralAccel: 3.5,
      });
      driver.placeAt(0.12 + (0.8 * i) / Math.max(1, count)); // старт игроков (~0.98) свободен
      const model = new CarModel(car);
      this.sceneRenderer.scene.add(model.root);
      out.push({ car, model, engine: this.audio.createEngineSource(), driver });
    }
    if (count > 0) console.info(`[Game] трафик: ${count} машин`);
    return out;
  }

  /** Переставить сломавшуюся машину трафика туда, где её не видно игрокам (≥ 120 м). */
  private respawnTraffic(a: AICar, players: Car[]): void {
    logger.event('traffic.respawn', { spec: a.car.spec.id, wrecked: a.car.damage.wrecked, x: round1(a.car.currPos.x), z: round1(a.car.currPos.z) });
    for (let tries = 0; tries < 12; tries++) {
      const p = Math.random();
      const pos = this.track.sampleAt(p).position;
      if (players.every((c) => c.currPos.distanceTo(pos) > 120)) {
        a.driver.placeAt(p);
        a.car.damage.repair();
        return;
      }
    }
  }

  private toggleSplit(): void {
    if (!this.session || this.session.cars.length < 2) return; // второму игроку нужна машина
    this.split.toggleTwoPlayer();
  }

  private fixedUpdate(dt: number): void {
    const s = this.session;
    if (!s) {
      this.physics.step();
      return;
    }
    const splitActive = this.split.activeCount === 2;
    const frozen = s.race !== null && s.race.phase === 'countdown';
    const finished = s.endTimer !== null;
    for (let i = 0; i < s.cars.length; i++) {
      const controlled = (i === 0 || splitActive) && !frozen && !finished;
      const c = controlled ? this.input.getControls(i as PlayerIndex, splitActive) : IDLE_CONTROLS;
      s.cars[i].preStep(c, dt);
    }
    for (const a of s.ai) a.car.preStep(frozen ? IDLE_CONTROLS : a.driver.computeControls(dt), dt);
    this.physics.step();
    for (const a of s.ai) {
      a.car.postStep(dt);
      if (a.driver.needsRespawn || a.car.damage.wrecked) this.respawnTraffic(a, s.cars);
    }
    for (let i = 0; i < s.cars.length; i++) {
      const car = s.cars[i];
      car.postStep(dt);
      if (car.damage.lastImpactStrength > 0) {
        this.input.rumble(i as PlayerIndex, car.damage.lastImpactStrength, 180);
        logger.event('impact', {
          player: i, dv: round1(car.damage.lastImpactDv), damage: round1(car.damage.lastImpactDamage),
          health: round1(car.damage.health), speedKmh: Math.round(Math.abs(car.speedMs) * 3.6),
          x: round1(car.currPos.x), z: round1(car.currPos.z), progress: round3(this.track.progressAt(car.currPos)),
          wrecked: car.damage.wrecked,
        });
      }
    }
    this.telemetryTimer += dt;
    if (this.telemetryTimer >= 0.5) {
      this.telemetryTimer = 0;
      s.cars.forEach((car, i) => {
        const r = s.race?.racers[i];
        logger.telemetry('car', {
          player: i, v: Math.round(car.speedMs * 3.6), rpm: Math.round(car.rpm), gear: car.gear, hp: Math.round(car.damage.health),
          x: round1(car.currPos.x), y: round1(car.currPos.y), z: round1(car.currPos.z),
          progress: round3(this.track.progressAt(car.currPos)), lap: r?.lap ?? null, wheels: car.wheelsInContact,
        });
      });
    }

    if (s.race && s.endTimer === null) {
      s.race.update(dt, s.cars.map((c) => c.currPos));
      const r = s.race.racers[0];
      if (r.finished) {
        s.result = { completed: true, time: r.finishTime, lapTimes: [...r.lapTimes], healths: s.cars.map((c) => c.damage.health) };
        s.endTimer = 3;
        const target = s.cfg.targetTime;
        const verdict = target === undefined ? '' : r.finishTime! < target ? ' — ты быстрее!' : ' — медленнее эталона';
        this.raceHud.message(`ФИНИШ ${r.finishTime!.toFixed(2)} с${verdict}`);
      } else if (s.cars[0].damage.wrecked) {
        s.result = { completed: false, time: null, lapTimes: [...r.lapTimes], healths: s.cars.map((c) => c.damage.health) };
        s.endTimer = 3;
        this.raceHud.message('МАШИНА РАЗБИТА — заезд проигран');
      }
    }
    if (s.endTimer !== null) {
      s.endTimer -= dt;
      if (s.endTimer <= 0) this.endSession();
    }
  }

  private render(dt: number, alpha: number): void {
    this.input.pollGamepads();
    const actions = this.input.consumeActions();
    if (actions.toggleMute) this.audio.toggleMute();
    const s = this.session;

    if (!s) {
      this.renderIdle(dt);
      return;
    }

    if (actions.toggleSplit) this.toggleSplit();
    if (actions.toggleOrientation) this.split.toggleOrientation();
    if (s.cfg.kind === 'free') {
      if (actions.repair) {
        for (const car of s.cars) car.damage.repair();
        console.info('[Game] отладочный ремонт');
      }
      if (actions.back) {
        this.endSession();
        return;
      }
    }
    actions.reset.forEach((r, i) => {
      if (r && s.cars[i] && s.endTimer === null) {
        s.cars[i].resetUpright();
        console.info(`[Game] P${i + 1}: машина поставлена на колёса`);
        logger.event('car.reset', { player: i, x: round1(s.cars[i].currPos.x), z: round1(s.cars[i].currPos.z) });
      }
    });

    for (let i = 0; i < s.cars.length; i++) {
      const car = s.cars[i];
      s.models[i].sync(alpha);
      car.getInterpolated(alpha, this.tmpPos, this.tmpRot);
      this.chaseCams[i].update(this.tmpPos, this.tmpRot, car.speedMs, dt);
      s.engines[i].position.copy(this.tmpPos);
      s.engines[i].setRpm(car.rpm, car.throttleOut, car.engineRunning);
    }

    for (const a of s.ai) {
      a.model.sync(alpha);
      a.engine.position.copy(a.car.currPos);
      a.engine.setRpm(a.car.rpm, a.car.throttleOut * 0.4, a.car.engineRunning);
    }

    this.audio.update(this.split.activeCameras);
    this.split.render(this.sceneRenderer.scene);
    this.hud.update(s.cars, this.split, this.input.padStatus, this.loop.fps, this.audio.state);
    if (s.race && s.endTimer === null) this.raceHud.update(s.race, s.cfg.targetTime ?? null, s.cfg.rivalLabel ?? null);
  }

  /** Фон меню: медленный облёт полигона. */
  private renderIdle(dt: number): void {
    this.idleAngle += dt * 0.08;
    const cam = this.chaseCams[0].camera;
    cam.position.set(Math.cos(this.idleAngle) * 260, 90, Math.sin(this.idleAngle) * 200);
    cam.lookAt(0, 0, 0);
    this.audio.update([]);
    this.split.render(this.sceneRenderer.scene);
  }
}
