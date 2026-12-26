import test from 'node:test';
import assert from 'node:assert/strict';
import type { Fixture, GameState, YouthCategoryId } from '../types/game';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  startNextSeason,
} from './seasonEngine';
import {
  applyAnnualClubEconomicSettlement,
  applyWeeklyClubFinancesAndTownLoop,
  computeAllClubsFinancialSnapshots,
  computeAnnualClubOperationalMaintenance,
  computeClubFinancialSnapshot,
  getClubManagementProfile,
} from './seasonRoundFinances';
import {
  advanceCupBracketsAfterRound,
  computeLeagueStandingPrize,
  settleEndOfSeasonLeaguePrizes,
} from './seasonCompetitions';
import { evaluateClubMarketStrategy } from './autonomousMarketEngine';
import { settleSellOnClauseOnSale } from './negotiationEngine';
import { advanceLivingUniverseRound } from './livingUniverseEngine';
import { computeFinancialProjections } from './financialGovernanceEngine';
import { advanceRegionalCaptureRound } from './regionalCaptureEngine';
import {
  buildYouthCategoryStaff,
  computeClubYouthWeeklyCost,
  runAnnualYouthDevelopmentAndAI,
} from './youthAcademyEngine';
import { migrateParsedSave } from './saveMigration';

const SEED = 20261226;
const MIN_SENIOR_SQUAD = 32;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

test('1. Premiações de copas pagam vencedores e campeões (IA e usuário) com idempotência estrita', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: SEED });
  const state = clone(base);

  const cupIndex = state.cups.findIndex(
    (c) => c.rounds.length >= 2 && c.prizePerWin > 0 && c.prizeChampion > 0,
  );
  assert.ok(cupIndex >= 0, 'Expected at least one active cup with win and champion prizes');

  const cup = state.cups[cupIndex];
  const aiWinnerId = Object.keys(state.clubs).find(
    (id) => id !== state.userClubId && state.clubs[id].leagueId === 'br_a',
  )!;
  const aiLoserId = Object.keys(state.clubs).find(
    (id) => id !== state.userClubId && id !== aiWinnerId && state.clubs[id].leagueId === 'br_a',
  )!;
  const userOpponentId = Object.keys(state.clubs).find(
    (id) => id !== state.userClubId && id !== aiWinnerId && id !== aiLoserId,
  )!;

  const semiRound = 12;
  const finalRound = 20;

  const semiFxAi: Fixture = {
    id: 'test_fx_ai_semi',
    leagueId: cup.id,
    cupId: cup.id,
    competitionName: cup.shortName,
    stageName: 'Semifinal',
    isKnockout: true,
    round: semiRound,
    homeClubId: aiWinnerId,
    awayClubId: aiLoserId,
    played: true,
    homeGoals: 2,
    awayGoals: 0,
    homeXg: 1.8,
    awayXg: 0.4,
    winnerClubId: aiWinnerId,
  };
  const semiFxUser: Fixture = {
    id: 'test_fx_user_semi',
    leagueId: cup.id,
    cupId: cup.id,
    competitionName: cup.shortName,
    stageName: 'Semifinal',
    isKnockout: true,
    round: semiRound,
    homeClubId: state.userClubId,
    awayClubId: userOpponentId,
    played: true,
    homeGoals: 3,
    awayGoals: 1,
    homeXg: 2.3,
    awayXg: 0.7,
    winnerClubId: state.userClubId,
  };

  state.cups = [
    {
      ...cup,
      championClubId: null,
      rounds: [
        { calendarRound: semiRound, stageName: 'Semifinal', fixtureIds: [semiFxAi.id, semiFxUser.id] },
        { calendarRound: finalRound, stageName: 'Final', fixtureIds: [] },
      ],
    },
  ];
  state.fixtures = [semiFxAi, semiFxUser];

  const aiBalBefore = state.clubs[aiWinnerId].balance;
  const loserBalBefore = state.clubs[aiLoserId].balance;
  const userBalBefore = state.clubs[state.userClubId].balance;

  const afterSemi = advanceCupBracketsAfterRound(state, semiRound);

  assert.equal(afterSemi.clubs[aiWinnerId].balance, aiBalBefore + cup.prizePerWin);
  assert.equal(afterSemi.clubs[state.userClubId].balance, userBalBefore + cup.prizePerWin);
  assert.equal(afterSemi.clubs[aiLoserId].balance, loserBalBefore);

  // Final fixture was generated with both semifinal winners
  const finalRoundBracket = afterSemi.cups[0].rounds[1];
  assert.equal(finalRoundBracket.fixtureIds.length, 1, 'Expected Final fixture to be generated');
  const finalFx = afterSemi.fixtures.find((f) => f.id === finalRoundBracket.fixtureIds[0])!;
  assert.ok(finalFx);
  assert.equal(finalFx.homeClubId, aiWinnerId);
  assert.equal(finalFx.awayClubId, state.userClubId);

  // Strict idempotency on repeat
  const afterSemiRepeat = advanceCupBracketsAfterRound(afterSemi, semiRound);
  assert.equal(afterSemiRepeat.clubs[aiWinnerId].balance, afterSemi.clubs[aiWinnerId].balance);
  assert.equal(afterSemiRepeat.clubs[state.userClubId].balance, afterSemi.clubs[state.userClubId].balance);

  // Play Final won by AI club
  const beforeFinal = clone(afterSemi);
  beforeFinal.fixtures = beforeFinal.fixtures.map((f) =>
    f.id === finalFx.id
      ? { ...f, played: true, homeGoals: 1, awayGoals: 0, winnerClubId: aiWinnerId }
      : f,
  );
  const aiBalBeforeFinal = beforeFinal.clubs[aiWinnerId].balance;
  const userBalBeforeFinal = beforeFinal.clubs[state.userClubId].balance;

  const afterFinal = advanceCupBracketsAfterRound(beforeFinal, finalRound);
  assert.equal(afterFinal.cups[0].championClubId, aiWinnerId);
  assert.equal(
    afterFinal.clubs[aiWinnerId].balance,
    aiBalBeforeFinal + cup.prizePerWin + cup.prizeChampion,
    'AI cup champion must receive both final win prize and champion prize',
  );
  assert.equal(afterFinal.clubs[state.userClubId].balance, userBalBeforeFinal);

  const afterFinalRepeat = advanceCupBracketsAfterRound(afterFinal, finalRound);
  assert.equal(afterFinalRepeat.clubs[aiWinnerId].balance, afterFinal.clubs[aiWinnerId].balance);
});

test('2. Premiações de classificação de fim de temporada cobrem todas as 9 ligas + conmebol_ext (92 clubes) com idempotência', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: SEED });
  const result = settleEndOfSeasonLeaguePrizes({
    clubs: state.clubs,
    leagues: state.leagues,
    standings: state.standings,
    userClubId: state.userClubId,
    finishedSeason: state.season,
    lastLeaguePrizesSeason: state.lastLeaguePrizesSeason,
  });

  assert.equal(result.alreadySettled, false);
  assert.equal(Object.keys(result.payoutsByClubId).length, 92, 'All 92 clubs must receive end-of-season prize payout');
  assert.ok(result.totalDistributed > 0);

  let summedPayouts = 0;
  for (const clubId of Object.keys(state.clubs)) {
    const payout = result.payoutsByClubId[clubId];
    assert.ok(payout && payout.amount > 0, `Club ${clubId} must receive positive league standing prize`);
    assert.equal(result.clubs[clubId].balance, state.clubs[clubId].balance + payout.amount);
    summedPayouts += payout.amount;
  }
  assert.equal(summedPayouts, result.totalDistributed);

  for (const league of state.leagues) {
    assert.ok(
      computeLeagueStandingPrize(league, 1, 12) > computeLeagueStandingPrize(league, 12, 12),
      `League ${league.id}: 1st place prize must exceed last place prize`,
    );
  }

  const repeat = settleEndOfSeasonLeaguePrizes({
    clubs: result.clubs,
    leagues: state.leagues,
    standings: state.standings,
    userClubId: state.userClubId,
    finishedSeason: state.season,
    lastLeaguePrizesSeason: state.season,
  });
  assert.equal(repeat.alreadySettled, true);
  assert.equal(repeat.totalDistributed, 0);
  for (const clubId of Object.keys(state.clubs)) {
    assert.equal(repeat.clubs[clubId].balance, result.clubs[clubId].balance);
  }
});

test('3. Liquidação anual cobra manutenção operacional real, juros sobre dívida, recalibra contratos por divisão e é idempotente', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: SEED });
  const modified = clone(state);

  const promotedId = Object.keys(modified.clubs).find((id) => modified.clubs[id].leagueId === 'br_b')!;
  const relegatedId = Object.keys(modified.clubs).find(
    (id) => id !== modified.userClubId && modified.clubs[id].leagueId === 'br_a',
  )!;
  const indebtedId = Object.keys(modified.clubs).find(
    (id) =>
      id !== modified.userClubId &&
      id !== promotedId &&
      id !== relegatedId &&
      modified.clubs[id].leagueId === 'br_c',
  )!;
  const solventId = Object.keys(modified.clubs).find(
    (id) =>
      id !== modified.userClubId &&
      id !== promotedId &&
      id !== relegatedId &&
      id !== indebtedId &&
      modified.clubs[id].leagueId === 'br_c',
  )!;

  const prevPromotedTv = modified.clubs[promotedId].tvRightsWeekly;
  const prevRelegatedTv = modified.clubs[relegatedId].tvRightsWeekly;
  modified.clubs[promotedId] = { ...modified.clubs[promotedId], leagueId: 'br_a' };
  modified.clubs[relegatedId] = { ...modified.clubs[relegatedId], leagueId: 'br_b' };
  modified.clubs[indebtedId] = { ...modified.clubs[indebtedId], balance: -20_000_000 };
  modified.clubs[solventId] = { ...modified.clubs[solventId], balance: 10_000_000 };

  const settled = applyAnnualClubEconomicSettlement({
    state: modified,
    finishedSeason: modified.season,
    nextSeason: modified.season + 1,
    promotedClubIds: new Set([promotedId]),
    relegatedClubIds: new Set([relegatedId]),
    championClubIds: new Set(),
    previousStandings: modified.standings,
  });

  assert.equal(settled.alreadySettled, false);
  assert.equal(Object.keys(settled.summariesByClubId).length, 92);
  assert.equal(settled.state.lastAnnualEconomicSettlementSeason, modified.season);

  for (const cid of Object.keys(modified.clubs)) {
    assert.ok(settled.summariesByClubId[cid].operationalCost > 0);
  }

  assert.ok(settled.summariesByClubId[indebtedId].debtServiceCost > 0, 'Indebted club must incur debt service');
  assert.equal(settled.summariesByClubId[solventId].debtServiceCost, 0, 'Solvent club must pay zero debt service');
  assert.ok(settled.state.clubs[promotedId].tvRightsWeekly > prevPromotedTv);
  assert.ok(settled.state.clubs[relegatedId].tvRightsWeekly < prevRelegatedTv);

  const repeat = applyAnnualClubEconomicSettlement({
    state: settled.state,
    finishedSeason: modified.season,
    nextSeason: modified.season + 1,
    promotedClubIds: new Set([promotedId]),
    relegatedClubIds: new Set([relegatedId]),
    championClubIds: new Set(),
    previousStandings: modified.standings,
  });
  assert.equal(repeat.alreadySettled, true);
  for (const cid of Object.keys(modified.clubs)) {
    assert.equal(repeat.state.clubs[cid].balance, settled.state.clubs[cid].balance);
  }
});

test('4. Mercado autônomo usa capacidade financeira real (parcelas, empréstimos, base, captação e perfil de gestão)', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: SEED });
  const clubId = Object.keys(base.clubs).find(
    (id) => id !== base.userClubId && base.clubs[id].leagueId === 'br_a',
  )!;

  const baseSnaps = computeAllClubsFinancialSnapshots(base);
  const baseSnap = baseSnaps[clubId];
  assert.ok(baseSnap.totalExpectedWeeklyRevenue > 0);
  assert.ok(baseSnap.effectiveWeeklyWages > 0);
  assert.ok(baseSnap.youthWeeklyCost >= 0);
  assert.ok(baseSnap.captureWeeklyCost >= 0);
  assert.equal(
    baseSnap.totalRecurringWeeklyExpenses,
    baseSnap.effectiveWeeklyWages +
      baseSnap.youthWeeklyCost +
      baseSnap.captureWeeklyCost +
      baseSnap.ownerStaffWeeklyCost,
  );

  const profile1 = getClubManagementProfile(base.clubs[clubId], SEED);
  const profile2 = getClubManagementProfile(base.clubs[clubId], SEED);
  assert.deepEqual(profile1, profile2, 'Management profile must be deterministic');

  const stressed = clone(base);
  stressed.clubs[clubId] = {
    ...stressed.clubs[clubId],
    balance: -25_000_000,
    transferBudget: 40_000_000, // Stale nominal transferBudget must NOT override real distress
  };
  stressed.negotiations = {
    ...stressed.negotiations!,
    installments: [
      ...(stressed.negotiations?.installments ?? []),
      {
        id: 'test_inst_debt',
        playerId: 'p_dummy',
        playerName: 'Test Debt',
        fromClubId: clubId,
        toClubId: 'palmeiras',
        totalAmount: 18_000_000,
        remainingAmount: 18_000_000,
        perSeasonAmount: 9_000_000,
        seasonsRemaining: 2,
        nextDueSeason: stressed.season + 1,
        createdSeason: stressed.season,
        createdRound: stressed.currentRound,
      },
    ],
  };

  const stressedSnap = computeClubFinancialSnapshot(stressed, clubId);
  assert.ok(stressedSnap);
  assert.equal(stressedSnap.pendingInstallmentsPayable, 18_000_000);
  assert.ok(
    stressedSnap.effectiveAvailableCash < baseSnap.effectiveAvailableCash,
    'Installments and negative balance must reduce effectiveAvailableCash',
  );
  assert.equal(stressedSnap.financialHealth, 'critica');

  const richStrat = evaluateClubMarketStrategy(base, clubId, undefined, undefined, baseSnap);
  const stressedStrat = evaluateClubMarketStrategy(stressed, clubId, undefined, undefined, stressedSnap);
  assert.ok(richStrat && stressedStrat);

  assert.ok(
    stressedStrat.maxSingleFee < richStrat.maxSingleFee,
    'Insolvent club must have strictly smaller maxSingleFee than healthy club',
  );
  assert.equal(stressedStrat.financialHealth, 'critica');
  assert.equal(stressedStrat.committedOutflows, stressedSnap.totalCommittedOutflows);
  assert.equal(stressedStrat.weeklyRevenue, stressedSnap.totalExpectedWeeklyRevenue);
  assert.equal(stressedStrat.weeklyExpenses, stressedSnap.totalRecurringWeeklyExpenses);
});

test('5. Cláusula de revenda (sell-on) liquida vendas IA -> IA inclusive quando o beneficiário é o usuário, sem duplicidade', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: SEED });
  const state = clone(base);

  const sellingAiClubId = Object.keys(state.clubs).find(
    (id) => id !== state.userClubId && state.clubs[id].leagueId === 'br_a',
  )!;
  const player = Object.values(state.players).find(
    (p) => p.clubId === sellingAiClubId && p.squadLevel !== 'youth',
  )!;
  assert.ok(player);

  state.negotiations = {
    ...state.negotiations!,
    sellOnClauses: [
      ...(state.negotiations?.sellOnClauses ?? []),
      {
        id: 'test_sellon_ai_to_user',
        playerId: player.id,
        playerName: player.name,
        holdingClubId: sellingAiClubId,
        beneficiaryClubId: state.userClubId,
        beneficiaryClubName: state.clubs[state.userClubId].name,
        percentage: 20,
        createdSeason: state.season,
        active: true,
      },
    ],
  };

  const grossFee = 25_000_000;
  const expectedShare = 5_000_000;
  const sellerBefore = state.clubs[sellingAiClubId].balance;
  const userBefore = state.clubs[state.userClubId].balance;
  const finCountBefore = state.finances.length;

  const afterFirst = settleSellOnClauseOnSale(state, player.id, grossFee, sellingAiClubId);
  assert.equal(afterFirst.clubs[sellingAiClubId].balance, sellerBefore - expectedShare);
  assert.equal(afterFirst.clubs[state.userClubId].balance, userBefore + expectedShare);
  assert.equal(afterFirst.finances.length, finCountBefore + 1);
  assert.equal(afterFirst.finances[0].amount, expectedShare);

  // Calling again must be a no-op because clause is deactivated
  const afterSecond = settleSellOnClauseOnSale(afterFirst, player.id, grossFee, sellingAiClubId);
  assert.equal(afterSecond.clubs[sellingAiClubId].balance, afterFirst.clubs[sellingAiClubId].balance);
  assert.equal(afterSecond.clubs[state.userClubId].balance, afterFirst.clubs[state.userClubId].balance);
});

test('6. Austeridade em crise reduz custos opcionais de base e captação da IA sem violar elenco mínimo profissional', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: SEED });
  const crisisState = clone(base);

  const roundOneAiSlice = Object.keys(crisisState.clubs)
    .filter((id) => id !== crisisState.userClubId)
    .slice(0, 14);
  const aiClubId = roundOneAiSlice.find(
    (id) =>
      crisisState.clubs[id].youthAcademy &&
      crisisState.clubs[id].captureNetwork &&
      crisisState.clubs[id].captureNetwork!.scouts.filter((s) => s.hired).length >= 2,
  )!;
  assert.ok(aiClubId, 'Expected an AI club in round-1 capture slice with youthAcademy and >= 2 hired capture scouts');

  // Force severe financial crisis and top-tier optional youth staff across active categories
  const academy = crisisState.clubs[aiClubId].youthAcademy!;
  const elevatedCategories = { ...academy.categories };
  for (const catId of Object.keys(elevatedCategories) as YouthCategoryId[]) {
    elevatedCategories[catId] = {
      ...elevatedCategories[catId],
      staff: buildYouthCategoryStaff(
        crisisState.clubs[aiClubId],
        catId,
        'especialista',
        `${aiClubId}_${catId}_test`,
      ),
    };
  }
  crisisState.clubs[aiClubId] = {
    ...crisisState.clubs[aiClubId],
    balance: -60_000_000,
    tvRightsWeekly: 100_000,
    sponsorWeekly: 50_000,
    youthAcademy: {
      ...academy,
      categories: elevatedCategories,
    },
  };

  const youthCostBefore = computeClubYouthWeeklyCost(crisisState.clubs[aiClubId], crisisState.players).totalWeeklyCost;
  const specialistBefore = (Object.keys(elevatedCategories) as YouthCategoryId[]).filter(
    (catId) => elevatedCategories[catId].active && elevatedCategories[catId].staff.tier === 'especialista',
  ).length;
  const scoutsBefore = crisisState.clubs[aiClubId].captureNetwork!.scouts.filter((s) => s.hired).length;

  // Regional capture austerity unhires excess optional scouts while keeping >= 1
  const afterCapture = advanceRegionalCaptureRound(crisisState);
  const scoutsAfter = afterCapture.clubs[aiClubId].captureNetwork!.scouts.filter((s) => s.hired).length;
  assert.ok(
    scoutsAfter < scoutsBefore && scoutsAfter >= 1,
    `Crisis AI club must trim excess hired capture scouts while keeping >= 1 (before=${scoutsBefore}, after=${scoutsAfter})`,
  );

  // Youth academy seasonal rollover steps down especialista staff tier
  const snaps = computeAllClubsFinancialSnapshots(afterCapture);
  const youthCycle = runAnnualYouthDevelopmentAndAI({
    finishedSeason: afterCapture.season,
    nextSeason: afterCapture.season + 1,
    worldSeed: SEED,
    userClubId: afterCapture.userClubId,
    leagues: afterCapture.leagues,
    clubs: afterCapture.clubs,
    players: afterCapture.players,
    financialSnapshotsByClub: snaps,
  });
  const updatedAiClub = youthCycle.clubs[aiClubId];
  const youthCostAfter = computeClubYouthWeeklyCost(updatedAiClub, youthCycle.players).totalWeeklyCost;
  const specialistAfter = (Object.keys(updatedAiClub.youthAcademy!.categories) as YouthCategoryId[]).filter(
    (catId) =>
      updatedAiClub.youthAcademy!.categories[catId].active &&
      updatedAiClub.youthAcademy!.categories[catId].staff.tier === 'especialista',
  ).length;
  assert.ok(
    specialistAfter < specialistBefore,
    `Insolvent cash-burning AI club must step down optional especialista youth staff tier (before=${specialistBefore}, after=${specialistAfter})`,
  );
  assert.ok(youthCostAfter < youthCostBefore, 'Crisis youth austerity must reduce weekly youth cost');

  // Minimum professional squad size invariant holds across all 92 clubs
  for (const cid of Object.keys(youthCycle.clubs)) {
    const seniors = Object.values(youthCycle.players).filter(
      (p) => p.clubId === cid && p.squadLevel !== 'youth' && p.careerStatus !== 'retired',
    ).length;
    assert.ok(
      seniors >= MIN_SENIOR_SQUAD,
      `Club ${cid} fell below MIN_SENIOR_SQUAD (${seniors} < ${MIN_SENIOR_SQUAD})`,
    );
  }
});

test('7. Living Universe e Governança Financeira consomem snapshots financeiros reais sem divergência', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: SEED });
  const state = clone(base);
  const crisisAiId = Object.keys(state.clubs).find(
    (id) => id !== state.userClubId && state.clubs[id].leagueId === 'br_a',
  )!;
  state.clubs[crisisAiId] = { ...state.clubs[crisisAiId], balance: -45_000_000 };

  const afterLiving = advanceLivingUniverseRound(state, state.currentRound);
  assert.equal(
    afterLiving.livingUniverse?.clubStates[crisisAiId]?.financialStatus,
    'crise',
    'Living universe must classify deeply indebted club as crise from real ClubFinancialSnapshot',
  );

  const userSnap = computeClubFinancialSnapshot(state, state.userClubId);
  assert.ok(userSnap);
  const userLeagueTier = state.leagues.find((l) => l.id === state.clubs[state.userClubId].leagueId)?.tier ?? 1;
  const userAnnualOps = computeAnnualClubOperationalMaintenance(
    state.clubs[state.userClubId],
    userLeagueTier,
    userSnap.totalExpectedWeeklyRevenue * 32,
  );
  const projections = computeFinancialProjections(state);

  assert.equal(projections.weeklyPlayerWages, userSnap.effectiveWeeklyWages);
  assert.equal(projections.weeklyYouthCost, userSnap.youthWeeklyCost);
  assert.equal(projections.weeklyRecurringRevenue, userSnap.totalExpectedWeeklyRevenue);
  assert.ok(userAnnualOps.totalAnnualOperationalCost > 0);
  assert.ok(
    projections.weeklyOperationalCosts > 0,
    'Financial governance projections must include real operational maintenance reserve',
  );
});

test('8. Persistência e migração de save preservam saldos dos 92 clubes e chaves de idempotência após rodada e virada de temporada', () => {
  let state: GameState = createNewGameState('flamengo', undefined, { worldSeed: SEED });
  state = advanceRoundAndSimulateOthers(state);
  assert.equal(state.lastFinancialSettlementKey, '1_1');

  while (state.currentRound <= state.totalRounds) {
    state = advanceRoundAndSimulateOthers(state);
  }
  state = startNextSeason(state);

  assert.equal(state.season, 2);
  assert.equal(state.lastLeaguePrizesSeason, 1);
  assert.equal(state.lastAnnualEconomicSettlementSeason, 1);

  const serialized = JSON.stringify(state);
  const restored = migrateParsedSave(JSON.parse(serialized) as GameState);
  assert.ok(restored, 'Migrated save must not be null');
  assert.equal(Object.keys(restored.clubs).length, 92);
  assert.equal(restored.lastFinancialSettlementKey, state.lastFinancialSettlementKey);
  assert.equal(restored.lastLeaguePrizesSeason, 1);
  assert.equal(restored.lastAnnualEconomicSettlementSeason, 1);

  for (const cid of Object.keys(state.clubs)) {
    assert.equal(restored.clubs[cid].balance, state.clubs[cid].balance);
    assert.equal(restored.clubs[cid].tvRightsWeekly, state.clubs[cid].tvRightsWeekly);
    assert.equal(restored.clubs[cid].sponsorWeekly, state.clubs[cid].sponsorWeekly);
  }

  const reloadedWithKey = clone(restored);
  const settledOnce = applyWeeklyClubFinancesAndTownLoop(reloadedWithKey);
  const settledAgain = applyWeeklyClubFinancesAndTownLoop({
    ...reloadedWithKey,
    clubs: settledOnce.updatedClubs,
    finances: settledOnce.newFinances,
    lastFinancialSettlementKey: settledOnce.settlementKey,
  });
  assert.equal(settledAgain.alreadySettled, true);
  assert.equal(settledAgain.updatedClub.balance, settledOnce.updatedClub.balance);
});
