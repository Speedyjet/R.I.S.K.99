/**
 * Простая модель повреждений.
 * Удар детектируется по резкому изменению скорости шасси за один физический шаг
 * (обычный разгон/торможение даёт ~0.1 м/с за шаг 1/120, столкновение — метры в секунду).
 * Урон за удар = (Δv − 4)·2.8 %, но не больше 55% (касательный о борт на 160 км/ч ≈ 30%,
 * лобовой ≈ 55%): машину разбивают несколько ударов, а не один.
 *
 * Эффекты (h = health / 100):
 *   мощность       = 0.2 + 0.8·h      (50% → 60% мощности, 20% → 36%)
 *   макс. скорость = 0.5 + 0.5·h      (50% → 75% от паспортной)
 *   увод руля      = (1 − h)·0.14 рад (до ~8° при почти разбитой машине)
 *   health = 0     → машина разбита: двигатель глохнет, ехать можно только накатом.
 */
export class DamageModel {
  health = 100;
  /** Знак, в какую сторону «уводит» руль после повреждений (выбирается при первом ударе). */
  private steerBiasSign = 0;
  private cooldown = 0;
  /** Последний зафиксированный удар — для вибрации геймпада. */
  lastImpactStrength = 0;
  /** Δv и урон последнего удара — для журнала. */
  lastImpactDv = 0;
  lastImpactDamage = 0;

  /** Порог |Δv| (м/с за шаг), ниже которого удар не считается. */
  private readonly threshold = 4.0;
  /** Сколько % здоровья снимается за каждый м/с сверх порога. */
  private readonly damagePerMs = 2.8;
  /** Максимум урона за один удар (%): даже лобовой не убивает сразу — разбить можно двумя-тремя. */
  private readonly maxPerImpact = 55;

  /**
   * @param dvHorizontal горизонтальная составляющая Δv за шаг (м/с)
   * @param dvVertical вертикальная составляющая (приземления гасятся подвеской, учитываем слабее)
   */
  registerVelocityChange(dvHorizontal: number, dvVertical: number, dt: number): number {
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.lastImpactStrength = 0;
    return this.addImpact(dvHorizontal + dvVertical * 0.3);
  }

  /**
   * Удар с заданной «силой» (м/с). Отдельно от registerVelocityChange — для ударов, которые
   * считаем сами (касание борта гасит скорость «в стену» до того, как её погасит физика).
   */
  addImpact(effective: number): number {
    if (effective < this.threshold || this.cooldown > 0 || this.wrecked) return 0;

    const dmg = Math.min(this.maxPerImpact, (effective - this.threshold) * this.damagePerMs);
    this.lastImpactDv = effective;
    this.lastImpactDamage = Math.min(dmg, this.health);
    this.health = Math.max(0, this.health - dmg);
    this.cooldown = 0.15;
    if (this.steerBiasSign === 0) this.steerBiasSign = Math.random() < 0.5 ? -1 : 1;
    this.lastImpactStrength = Math.min(1, effective / 15);
    console.info(`[Damage] удар Δv=${effective.toFixed(1)} м/с, −${dmg.toFixed(1)}%, health=${this.health.toFixed(0)}%`);
    if (this.wrecked) {
      this.lastImpactStrength = 1;
      console.warn('[Damage] машина разбита — двигатель заглох (F5 — отладочный ремонт)');
    }
    return dmg;
  }

  /** Машина разбита: двигатель не работает. */
  get wrecked(): boolean {
    return this.health <= 0;
  }

  private get h(): number {
    return this.health / 100;
  }

  /** Множитель тяги двигателя. */
  get engineFactor(): number {
    return this.wrecked ? 0 : 0.2 + 0.8 * this.h;
  }

  /** Множитель максимальной скорости. */
  get topSpeedFactor(): number {
    return 0.5 + 0.5 * this.h;
  }

  /**
   * Увод руля от повреждений — в ДОЛЯХ от допустимого угла поворота (а не в радианах):
   * на скорости, где руль ограничен, фиксированные 8° съедали почти весь запас и машину
   * несло в борт → новый удар → ещё сильнее уводит. Теперь: 60 % урона = 15 % руля.
   */
  get steerBias(): number {
    return (1 - this.h) * 0.25 * this.steerBiasSign;
  }

  /** Прочность, перенесённая из гаража: у битой машины руль уводит сразу. */
  setInitialHealth(health: number): void {
    this.health = Math.max(0, Math.min(100, health));
    this.steerBiasSign = this.health < 100 ? (Math.random() < 0.5 ? -1 : 1) : 0;
  }

  repair(): void {
    this.health = 100;
    this.steerBiasSign = 0;
    this.cooldown = 0;
  }
}
