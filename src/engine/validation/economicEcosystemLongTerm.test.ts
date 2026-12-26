import test from 'node:test';
import assert from 'node:assert/strict';
import type { GameState } from '../../types/game';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  startNextSeason,
} from '../seasonEngine';
import { computeAllClubsFinancialSnapshots } from '../seasonRoundFinances';

const MIN_SENIOR_SQUAD = 32;

function simulateFullSeason(state: GameState): GameState {
  let current = state;
  while (current.currentRound <= current.totalRounds) {
    current = advanceRoundAndSimulateOthers(current);
  }
  return startNextSeason(current);
}

function gini(values: number[]): number {
  const shifted = values.map((v) => Math.max(0, v));
  const sum = shifted.reduce((a, b) => a + b, 0);
  if (sum <= 0) return 0;
  const sorted = [...shifted].sort((a, b) => a - b);
  const n = sorted.length;
  let num = 0;
  for (let i = 0; i < n; i++) num += (2 * (i + 1) - n - 1) * sorted[i];
  return num / (n * sum);
}

test('1. Determinismo bit-a-bit em 2 temporadas completas (64 rodadas reais + 2 viradas) para todos os 92 clubes', () => {
  const seed = 424242;
  let stateA = createNewGameState('flamengo', undefined, { worldSeed: seed });
  let stateB = createNewGameState('flamengo', undefined, { worldSeed: seed });

  for (let s = 0; s < 2; s++) {
    stateA = simulateFullSeason(stateA);
    stateB = simulateFullSeason(stateB);
  }

  assert.equal(stateA.season, 3);
  assert.equal(stateB.season, 3);
  assert.equal(Object.keys(stateA.clubs).length, 92);
  assert.equal(Object.keys(stateB.clubs).length, 92);

  for (const cid of Object.keys(stateA.clubs)) {
    assert.equal(stateA.clubs[cid].balance, stateB.clubs[cid].balance, `Club ${cid} balance diverged`);
    assert.equal(stateA.clubs[cid].leagueId, stateB.clubs[cid].leagueId, `Club ${cid} leagueId diverged`);
    assert.equal(stateA.clubs[cid].tvRightsWeekly, stateB.clubs[cid].tvRightsWeekly, `Club ${cid} TV rights diverged`);
    assert.equal(stateA.clubs[cid].sponsorWeekly, stateB.clubs[cid].sponsorWeekly, `Club ${cid} sponsor diverged`);
    assert.deepEqual(stateA.clubs[cid].facilities, stateB.clubs[cid].facilities, `Club ${cid} facilities diverged`);
  }

  assert.deepEqual(stateA.negotiations?.installments ?? [], stateB.negotiations?.installments ?? []);
  assert.deepEqual(stateA.negotiations?.sellOnClauses ?? [], stateB.negotiations?.sellOnClauses ?? []);
});

test('2. Sustentabilidade macroeconômica multi-seed em temporadas completas (todas as 32 rodadas/temporada, 2 cenários)', () => {
  const scenarios: Array<{ seed: number; userClubId: string; seasons: number }> = [
    { seed: 202601, userClubId: 'flamengo', seasons: 3 },
    { seed: 777702, userClubId: 'goias', seasons: 3 },
  ];

  for (const scenario of scenarios) {
    let state = createNewGameState(scenario.userClubId, undefined, { worldSeed: scenario.seed });
    const initialTotalCash = Object.values(state.clubs).reduce((sum, c) => sum + c.balance, 0);

    for (let s = 1; s <= scenario.seasons; s++) {
      state = simulateFullSeason(state);

      assert.equal(state.season, s + 1);
      assert.equal(state.lastLeaguePrizesSeason, s);
      assert.equal(state.lastAnnualEconomicSettlementSeason, s);

      const clubs = Object.values(state.clubs);
      assert.equal(clubs.length, 92, `Seed ${scenario.seed} S${s}: must preserve all 92 clubs`);

      const snaps = computeAllClubsFinancialSnapshots(state);

      let totalCash = 0;
      let negCount = 0;
      let totalWageRatio = 0;
      let totalExpRatio = 0;

      for (const club of clubs) {
        assert.ok(Number.isFinite(club.balance), `Club ${club.id} has non-finite balance`);
        assert.ok(Number.isFinite(club.tvRightsWeekly) && club.tvRightsWeekly > 0);
        assert.ok(Number.isFinite(club.sponsorWeekly) && club.sponsorWeekly > 0);
        assert.ok(
          club.balance > -500_000_000 && club.balance < 1_500_000_000,
          `Seed ${scenario.seed} S${s}: club ${club.id} balance out of realistic bounds (${club.balance})`,
        );

        const snap = snaps[club.id];
        assert.ok(Number.isFinite(snap.totalExpectedWeeklyRevenue) && snap.totalExpectedWeeklyRevenue > 0);
        assert.ok(Number.isFinite(snap.totalRecurringWeeklyExpenses) && snap.totalRecurringWeeklyExpenses > 0);

        totalCash += club.balance;
        if (club.balance < 0) negCount += 1;
        totalWageRatio += snap.payrollToRevenueRatio;
        totalExpRatio += snap.expenseToRevenueRatio;

        const seniors = Object.values(state.players).filter(
          (p) => p.clubId === club.id && p.squadLevel !== 'youth' && p.careerStatus !== 'retired',
        ).length;
        assert.ok(
          seniors >= MIN_SENIOR_SQUAD,
          `Seed ${scenario.seed} S${s}: club ${club.id} senior squad ${seniors} < ${MIN_SENIOR_SQUAD}`,
        );
      }

      const avgWageRatio = totalWageRatio / clubs.length;
      const avgExpRatio = totalExpRatio / clubs.length;
      const g = gini(clubs.map((c) => c.balance));

      assert.ok(
        totalCash > initialTotalCash * 0.35 && totalCash < initialTotalCash * 4.0,
        `Seed ${scenario.seed} S${s}: total cash out of healthy range (${totalCash})`,
      );
      assert.ok(negCount <= 40, `Seed ${scenario.seed} S${s}: systemic bankruptcy detected (${negCount}/92 negative)`);
      assert.ok(avgWageRatio > 0.35 && avgWageRatio < 1.15, `Seed ${scenario.seed} S${s}: avgWageRatio=${avgWageRatio}`);
      assert.ok(avgExpRatio > 0.40 && avgExpRatio < 1.25, `Seed ${scenario.seed} S${s}: avgExpRatio=${avgExpRatio}`);
      assert.ok(g > 0.25 && g < 0.78, `Seed ${scenario.seed} S${s}: Gini=${g} out of realistic range`);
    }

    const activeLoans = Object.values(state.players).filter(
      (p) => p.activeLoan?.status === 'ativo' && p.careerStatus !== 'retired',
    ).length;
    const activeInstallments = state.negotiations?.installments?.length ?? 0;
    assert.ok(activeLoans > 0, `Seed ${scenario.seed}: expected active autonomous loans after 3 seasons`);
    assert.ok(activeInstallments > 0, `Seed ${scenario.seed}: expected active AI/user installment obligations after 3 seasons`);
  }
});
