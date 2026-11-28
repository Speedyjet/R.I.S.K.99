import type { CareerManager, StageReport } from './CareerManager';
import type { Game } from '../core/Game';

/**
 * Один этап активного турнира: машина турнира с её текущим уроном против соперников на трассе.
 * Игрок стартует за соперниками; итог — в CareerManager.recordTournamentStage.
 */
export async function playTournamentStage(deps: { career: CareerManager; game: Game }): Promise<StageReport> {
  const { career, game } = deps;
  const check = career.canRunTournamentStage();
  if (!check.ok) throw new Error(check.reason);
  const tp = career.state.tournament!;
  const t = career.getTournament(tp.id);
  const car = career.getOwnedCar(tp.carUid)!;

  const race = await game.startSession({
    kind: 'race',
    cars: [{ spec: career.getSpec(car.specId), health: car.health }],
    laps: t.stages[tp.stage],
    trackId: t.trackId,
    opponents: t.field.map((o) => ({ name: o.name, spec: career.getSpec(o.carId), skill: o.skill })),
    playersAtBack: true,
  });
  const results = race.field.length
    ? race.field.map((f) => ({ driver: f.driver, time: f.time }))
    : [{ driver: 'player', time: race.completed ? race.time : null }, ...t.field.map((o) => ({ driver: o.name, time: null }))];
  return career.recordTournamentStage(results, race.healths[0] ?? car.health);
}
