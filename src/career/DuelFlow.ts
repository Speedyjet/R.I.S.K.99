import type { CareerManager, DuelOutcome, DuelSetup } from './CareerManager';
import { runDialog, type DialogView, type InkVars } from '../story/DialogRunner';
import type { Game, SessionResult } from '../core/Game';

export interface DuelReport {
  /** false — игрок отказался в диалоге. */
  accepted: boolean;
  setup?: DuelSetup;
  race?: SessionResult;
  outcome?: DuelOutcome;
  /** Время соперника (финишное или расчётное); null — сход. */
  rivalTime?: number | null;
}

/** Значения CareerState, которые видит Ink (вход истории). */
function careerInputs(career: CareerManager, rivalId: string, stakeUid: string): InkVars {
  const st = career.state;
  const rs = st.rivals[rivalId];
  const stake = career.getOwnedCar(stakeUid)!;
  const stakeSpec = career.getSpec(stake.specId);
  const rivalSpec = career.getSpec(rs.carSpecId!);
  return {
    money: st.money,
    max_side_bet: career.maxSideBet(),
    player_car: `${stakeSpec.brand} ${stakeSpec.model}`,
    rival_car: `${rivalSpec.brand} ${rivalSpec.model}`,
    respect: rs.respect,
    wins_vs: rs.duelsWonByPlayer,
    losses_vs: rs.duelsLostByPlayer,
  };
}

/**
 * «Ключ на капот» целиком:
 * 1) диалог до (Ink) → выборы меняют отношение соперника и побочную ставку;
 * 2) заезд на время (Game) с машиной из гаража и её текущими повреждениями;
 * 3) итог в CareerManager (машины, деньги, урон);
 * 4) диалог после (Ink) читает итог.
 */
export async function playDuel(
  deps: { career: CareerManager; game: Game; dialog: DialogView },
  rivalId: string,
  stakeUid: string,
): Promise<DuelReport> {
  const { career, game, dialog } = deps;
  const check = career.canStartDuel(rivalId, stakeUid);
  if (!check.ok) throw new Error(check.reason);
  const rival = career.getRival(rivalId);

  const pre = await runDialog(dialog, {
    knot: rival.inkKnot,
    inputs: careerInputs(career, rivalId, stakeUid),
    outputs: ['duel_accepted', 'side_bet', 'respect_delta'],
  });
  career.adjustRespect(rivalId, Number(pre.respect_delta ?? 0));
  if (pre.duel_accepted !== true) {
    console.info('[Duel] игрок отказался');
    return { accepted: false };
  }

  const prep = career.prepareDuel(rivalId, stakeUid, Number(pre.side_bet ?? 0));
  if (!prep.ok || !prep.setup) throw new Error(prep.reason);
  const setup = prep.setup;
  const stake = career.getOwnedCar(stakeUid)!;

  const rivalLabel = `${rival.name} «${rival.nickname}»`;
  const race = await game.startSession({
    kind: 'race',
    cars: [{ spec: setup.stakeSpec, health: stake.health }],
    laps: setup.laps,
    opponents: [{ name: rivalLabel, spec: setup.prizeSpec, skill: setup.rivalSkill }],
  });

  // Победа — финишировал раньше соперника (его время могло быть расчётным, если он ещё ехал).
  const rivalTime = race.field.find((f) => f.driver === rivalLabel)?.time ?? null;
  const won = race.completed && race.time !== null && (rivalTime === null || race.time < rivalTime);
  const outcome = career.resolveDuel(setup, won, race.healths[0] ?? stake.health);

  const post = await runDialog(dialog, {
    knot: `${rival.inkKnot}_after`,
    inputs: {
      ...careerInputsAfter(career, rivalId),
      duel_result: won ? 'win' : 'lose',
      money_delta: outcome.moneyDelta,
      prize_sold_for: outcome.prizeSoldFor,
      bankrupt: outcome.bankrupt,
    },
    outputs: ['respect_delta'],
  });
  career.adjustRespect(rivalId, Number(post.respect_delta ?? 0));
  return { accepted: true, setup, race, outcome, rivalTime };
}

/** После дуэли ставка уже могла уйти сопернику — передаём только общие значения. */
function careerInputsAfter(career: CareerManager, rivalId: string): InkVars {
  const st = career.state;
  const rs = st.rivals[rivalId];
  return {
    money: st.money,
    respect: rs.respect,
    wins_vs: rs.duelsWonByPlayer,
    losses_vs: rs.duelsLostByPlayer,
  };
}
