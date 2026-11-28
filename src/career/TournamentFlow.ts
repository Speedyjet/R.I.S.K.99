import type { CareerManager, StageReport } from './CareerManager';
import type { Game } from '../core/Game';

/**
 * Один этап активного турнира: заезд машиной турнира с её текущим уроном,
 * эталон в HUD — лучший соперник этапа, итог — в CareerManager.recordTournamentStage.
 */
export async function playTournamentStage(deps: { career: CareerManager; game: Game }): Promise<StageReport> {
  const { career, game } = deps;
  const check = career.canRunTournamentStage();
  if (!check.ok) throw new Error(check.reason);
  const tp = career.state.tournament!;
  const t = career.getTournament(tp.id);
  const car = career.getOwnedCar(tp.carUid)!;
  const leader = career.currentStageLeader()!;

  const race = await game.startSession({
    kind: 'race',
    cars: [{ spec: career.getSpec(car.specId), health: car.health }],
    laps: t.stages[tp.stage],
    targetTime: leader.time,
    rivalLabel: `Лидер этапа: ${leader.name}`,
  });
  return career.recordTournamentStage(race.completed ? race.time : null, race.healths[0] ?? car.health);
}
