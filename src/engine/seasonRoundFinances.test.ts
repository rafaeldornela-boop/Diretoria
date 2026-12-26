import test from 'node:test';
import assert from 'node:assert/strict';
import type { Club, Fixture, GameState, Player } from '../types/game';
import { advanceRoundAndSimulateOthers, createNewGameState } from './seasonEngine';
import { computeClubEffectiveWeeklyWages } from './footballEcosystemEngine';
import { computeClubCaptureWeeklyCost } from './regionalCaptureEngine';
import { computeWeeklyStaffPayroll } from './staffMarketEngine';
import { computeClubYouthWeeklyCost } from './youthAcademyEngine';
import { applyWeeklyClubFinancesAndTownLoop } from './seasonRoundFinances';

const TEST_SEED = 20260921;

function cloneState<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function getNonFinancialClubSnapshot(club: Club) {
  const { balance: _balance, ...rest } = club;
  void _balance;
  return rest;
}

function makeFixture(
  id: string,
  round: number,
  leagueId: string,
  homeClubId: string,
  awayClubId: string,
): Fixture {
  return {
    id,
    leagueId,
    round,
    homeClubId,
    awayClubId,
    played: false,
    homeGoals: null,
    awayGoals: null,
    homeXg: 0,
    awayXg: 0,
  };
}

test('1. Liquidação financeira processa todos os 92 clubes exatamente uma vez e sem mutação', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: TEST_SEED });
  const beforeSnapshot = JSON.stringify(state);

  const clubIds = Object.keys(state.clubs);
  assert.equal(clubIds.length, 92);

  const result = applyWeeklyClubFinancesAndTownLoop(state);

  assert.equal(result.alreadySettled, false);
  assert.equal(Object.keys(result.updatedClubs).length, 92);
  assert.equal(Object.keys(result.settlementsByClubId).length, 92);
  assert.equal(result.updatedClub.id, state.userClubId);
  assert.equal(result.updatedClub.balance, result.updatedClubs[state.userClubId].balance);

  let changedCount = 0;
  for (const cid of clubIds) {
    const before = state.clubs[cid];
    const after = result.updatedClubs[cid];
    const entry = result.settlementsByClubId[cid];
    assert.ok(after, `Club ${cid} must remain in updatedClubs`);
    assert.ok(entry, `Settlement entry must exist for ${cid}`);
    assert.equal(after.balance, before.balance + entry.netCash);
    if (entry.netCash !== 0) changedCount += 1;
  }
  assert.ok(changedCount === 92, `Expected all 92 clubs to have non-zero weekly net cash, got ${changedCount}`);

  // Input state must never be mutated
  assert.equal(JSON.stringify(state), beforeSnapshot);
});

test('2. Variação de saldo reflete receitas e despesas reais de cada clube da IA e do usuário', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: TEST_SEED });
  const aiClubId = Object.keys(state.clubs).find(
    (id) => id !== state.userClubId && state.clubs[id].leagueId === 'br_a',
  )!;
  const aiClub = state.clubs[aiClubId];
  const userClub = state.clubs[state.userClubId];

  const result = applyWeeklyClubFinancesAndTownLoop(state);

  const aiSettlement = result.settlementsByClubId[aiClubId];
  const expectedAiWages = computeClubEffectiveWeeklyWages(aiClubId, state.players).totalWeeklyWages;
  const expectedAiYouth = aiClub.youthAcademy
    ? computeClubYouthWeeklyCost(aiClub, state.players).totalWeeklyCost
    : 0;
  const expectedAiCapture = computeClubCaptureWeeklyCost(aiClub).totalWeeklyCost;
  const expectedAiNet =
    aiSettlement.ticketIncome +
    aiClub.tvRightsWeekly +
    aiClub.sponsorWeekly -
    expectedAiWages -
    expectedAiYouth -
    expectedAiCapture;

  assert.equal(aiSettlement.effectiveWages, expectedAiWages);
  assert.equal(aiSettlement.youthCost, expectedAiYouth);
  assert.equal(aiSettlement.captureCost, expectedAiCapture);
  assert.equal(aiSettlement.tvRightsIncome, aiClub.tvRightsWeekly);
  assert.equal(aiSettlement.sponsorIncome, aiClub.sponsorWeekly);
  assert.equal(aiSettlement.ownerScoutWages, 0);
  assert.equal(aiSettlement.ownerStaffWages, 0);
  assert.equal(aiSettlement.netCash, expectedAiNet);
  assert.equal(result.updatedClubs[aiClubId].balance, aiClub.balance + expectedAiNet);

  // User club settlement includes user-exclusive staff and hired scouts
  const userSettlement = result.settlementsByClubId[userClub.id];
  const expectedUserWages = computeClubEffectiveWeeklyWages(userClub.id, state.players).totalWeeklyWages;
  const expectedUserYouth = userClub.youthAcademy
    ? computeClubYouthWeeklyCost(userClub, state.players).totalWeeklyCost
    : 0;
  const expectedUserCapture = computeClubCaptureWeeklyCost(userClub).totalWeeklyCost;
  const expectedUserScouts = state.scouts
    .filter((s) => s.hired)
    .reduce((sum, s) => sum + s.weeklyWage, 0);
  const expectedUserStaff = computeWeeklyStaffPayroll(state.owner).totalWeeklyStaffPayroll;

  assert.equal(userSettlement.effectiveWages, expectedUserWages);
  assert.equal(userSettlement.youthCost, expectedUserYouth);
  assert.equal(userSettlement.captureCost, expectedUserCapture);
  assert.equal(userSettlement.ownerScoutWages, expectedUserScouts);
  assert.equal(userSettlement.ownerStaffWages, expectedUserStaff);
  assert.equal(
    result.updatedClub.balance,
    userClub.balance +
      userSettlement.ticketIncome +
      userClub.tvRightsWeekly +
      userClub.sponsorWeekly -
      expectedUserWages -
      expectedUserYouth -
      expectedUserCapture -
      expectedUserScouts -
      expectedUserStaff,
  );
});

test('3. Diferenças entre estruturas de base e captação e ausência de custos inexistentes', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: TEST_SEED });
  const aiIds = Object.keys(base.clubs).filter((id) => id !== base.userClubId);
  const clubWithBothId = aiIds.find(
    (id) =>
      base.clubs[id].youthAcademy &&
      base.clubs[id].captureNetwork &&
      computeClubCaptureWeeklyCost(base.clubs[id]).totalWeeklyCost > 0,
  )!;
  const clubWithoutStructuresId = aiIds.find((id) => id !== clubWithBothId)!;

  assert.ok(clubWithBothId);
  assert.ok(clubWithoutStructuresId);

  const modified = cloneState(base);
  // Strip optional structures from second club to simulate legacy/minimal club state
  modified.clubs[clubWithoutStructuresId] = {
    ...modified.clubs[clubWithoutStructuresId],
    youthAcademy: undefined,
    captureNetwork: undefined,
  };
  // Also make baseline club match fixtures identical (no fixtures this round)
  modified.fixtures = [];

  const result = applyWeeklyClubFinancesAndTownLoop(modified);
  const withBoth = result.settlementsByClubId[clubWithBothId];
  const withoutBoth = result.settlementsByClubId[clubWithoutStructuresId];

  assert.ok(withBoth.youthCost > 0, 'Club with youthAcademy must pay real academy cost');
  assert.ok(withBoth.captureCost > 0, 'Club with active captureNetwork must pay real capture cost');
  assert.equal(withoutBoth.youthCost, 0, 'Club without youthAcademy must NOT incur phantom youth cost');
  assert.equal(withoutBoth.captureCost, 0, 'Club without captureNetwork must NOT incur phantom capture cost');
  assert.equal(
    result.updatedClubs[clubWithoutStructuresId].balance,
    modified.clubs[clubWithoutStructuresId].balance +
      withoutBoth.tvRightsIncome +
      withoutBoth.sponsorIncome -
      withoutBoth.effectiveWages,
  );

  // Also verify higher youth facility level/active categories differ from stripped club
  const withBothZeroed = cloneState(modified);
  withBothZeroed.clubs[clubWithBothId] = {
    ...withBothZeroed.clubs[clubWithBothId],
    youthAcademy: undefined,
    captureNetwork: undefined,
  };
  const zeroedResult = applyWeeklyClubFinancesAndTownLoop(withBothZeroed);
  assert.equal(
    zeroedResult.updatedClubs[clubWithBothId].balance - result.updatedClubs[clubWithBothId].balance,
    withBoth.youthCost + withBoth.captureCost,
  );
});

test('4. Bilheteria é reconhecida somente para mandante e varia de forma coerente e determinística', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: TEST_SEED });
  const aiIds = Object.keys(base.clubs).filter((id) => id !== base.userClubId);
  const homeId = aiIds[0];
  const awayId = aiIds[1];
  const idleId = aiIds[2];

  const modified: GameState = {
    ...base,
    fixtures: [
      makeFixture('fx_home_away_test', base.currentRound, base.clubs[homeId].leagueId, homeId, awayId),
      makeFixture('fx_other_round_ignored', base.currentRound + 1, base.clubs[awayId].leagueId, awayId, idleId),
    ],
  };

  const result = applyWeeklyClubFinancesAndTownLoop(modified);
  const homeSet = result.settlementsByClubId[homeId];
  const awaySet = result.settlementsByClubId[awayId];
  const idleSet = result.settlementsByClubId[idleId];

  assert.equal(homeSet.isHomeGame, true);
  assert.equal(homeSet.homeFixtureCount, 1);
  assert.ok(homeSet.ticketIncome > 0);
  assert.equal(
    homeSet.ticketIncome,
    Math.round(modified.clubs[homeId].stadiumCapacity * homeSet.fillRate * homeSet.avgTicketPrice),
  );

  assert.equal(awaySet.isHomeGame, false);
  assert.equal(awaySet.ticketIncome, 0);

  assert.equal(idleSet.isHomeGame, false);
  assert.equal(idleSet.ticketIncome, 0);

  // Swap venue -> ticket income moves cleanly to the new home club
  const swapped: GameState = {
    ...base,
    fixtures: [
      makeFixture('fx_home_away_test', base.currentRound, base.clubs[awayId].leagueId, awayId, homeId),
    ],
  };
  const swappedRes = applyWeeklyClubFinancesAndTownLoop(swapped);
  assert.equal(swappedRes.settlementsByClubId[homeId].ticketIncome, 0);
  assert.ok(swappedRes.settlementsByClubId[awayId].ticketIncome > 0);
});

test('5. Empréstimos respeitam a divisão salarial efetiva entre clube de origem e clube destinatário', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: TEST_SEED });
  const aiIds = Object.keys(base.clubs).filter((id) => id !== base.userClubId);
  const originClubId = aiIds[0];
  const loanClubId = aiIds[1];

  const baseNoLoan = cloneState(base);
  baseNoLoan.fixtures = [];

  const targetPlayer = Object.values(baseNoLoan.players).find(
    (p) => p.clubId === originClubId && p.squadLevel !== 'youth' && !p.activeLoan && p.wage > 0,
  )!;
  assert.ok(targetPlayer, 'Expected a senior player on origin club');

  const wageSharePct = 0.65;
  const expectedLoanClubShare = Math.round(targetPlayer.wage * wageSharePct);
  const expectedOriginClubResidual = Math.round(targetPlayer.wage * (1 - wageSharePct));

  const withLoan = cloneState(baseNoLoan);
  const loanedPlayer: Player = {
    ...targetPlayer,
    clubId: loanClubId,
    activeLoan: {
      type: 'simples',
      originClubId,
      originClubName: withLoan.clubs[originClubId].name,
      loanClubId,
      loanClubName: withLoan.clubs[loanClubId].name,
      startSeason: withLoan.season,
      startRound: withLoan.currentRound,
      endSeason: withLoan.season + 1,
      endRound: 1,
      loanFee: 0,
      wageSharePct,
      status: 'ativo',
    },
  };
  withLoan.players[targetPlayer.id] = loanedPlayer;

  const resBefore = applyWeeklyClubFinancesAndTownLoop(baseNoLoan);
  const resAfter = applyWeeklyClubFinancesAndTownLoop(withLoan);

  const originWageDelta =
    resAfter.settlementsByClubId[originClubId].effectiveWages -
    resBefore.settlementsByClubId[originClubId].effectiveWages;
  const loanClubWageDelta =
    resAfter.settlementsByClubId[loanClubId].effectiveWages -
    resBefore.settlementsByClubId[loanClubId].effectiveWages;

  assert.equal(originWageDelta, -(targetPlayer.wage - expectedOriginClubResidual));
  assert.equal(loanClubWageDelta, expectedLoanClubShare);
  assert.equal(
    resAfter.settlementsByClubId[originClubId].effectiveWages +
      resAfter.settlementsByClubId[loanClubId].effectiveWages,
    resBefore.settlementsByClubId[originClubId].effectiveWages +
      resBefore.settlementsByClubId[loanClubId].effectiveWages -
      targetPlayer.wage +
      expectedOriginClubResidual +
      expectedLoanClubShare,
  );
});

test('6. Custos de proprietário, olheiros, funcionários, cidade e extrato finances são exclusivos do usuário', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: TEST_SEED });
  const modified = cloneState(base);
  modified.fixtures = [];

  // Inflate user-exclusive scouts, staff, coach, and passive owner asset income drastically
  const inflated = cloneState(modified);
  inflated.scouts = inflated.scouts.map((s) => ({ ...s, hired: true, weeklyWage: 250_000 }));
  inflated.owner.coach = { ...inflated.owner.coach, weeklyWage: 500_000 };
  inflated.owner.staff = inflated.owner.staff.map((st) => ({ ...st, weeklyWage: 120_000 }));
  inflated.owner.assets = inflated.owner.assets.map((a, idx) =>
    idx === 0 ? { ...a, owned: true, weeklyPassiveIncome: 750_000 } : a,
  );

  const resBase = applyWeeklyClubFinancesAndTownLoop(modified);
  const resInflated = applyWeeklyClubFinancesAndTownLoop(inflated);

  // User club balance MUST reflect the inflated user-exclusive payroll
  assert.ok(resInflated.updatedClub.balance < resBase.updatedClub.balance);

  // Owner personal wealth increases strictly by passive asset boost
  assert.equal(
    resInflated.updatedOwner.personalWealth - resBase.updatedOwner.personalWealth,
    inflated.owner.assets[0].weeklyPassiveIncome -
      (modified.owner.assets[0].owned ? modified.owner.assets[0].weeklyPassiveIncome : 0),
  );

  // Every AI club must have IDENTICAL settlement and balance regardless of user owner/staff/scouts
  for (const cid of Object.keys(modified.clubs)) {
    if (cid === modified.userClubId) continue;
    assert.equal(
      resInflated.updatedClubs[cid].balance,
      resBase.updatedClubs[cid].balance,
      `AI club ${cid} balance must not be affected by user owner/staff/scouts`,
    );
    assert.equal(resInflated.settlementsByClubId[cid].ownerScoutWages, 0);
    assert.equal(resInflated.settlementsByClubId[cid].ownerStaffWages, 0);
  }

  // `finances` ledger must contain ONLY user club entries for this round
  const newRoundRecords = resInflated.newFinances.filter(
    (r) => !inflated.finances.some((prev) => prev.id === r.id),
  );
  const expectedPrefix = `s${inflated.season}_r${inflated.currentRound}`;
  assert.ok(newRoundRecords.length >= 3);
  for (const rec of newRoundRecords) {
    assert.ok(rec.id.endsWith(expectedPrefix), `Unexpected finance record id: ${rec.id}`);
    assert.ok(
      rec.description.includes(inflated.clubs[inflated.userClubId].name) ||
        rec.category !== 'Direitos de TV',
    );
  }
  const tvRecords = newRoundRecords.filter((r) => r.category === 'Direitos de TV');
  assert.equal(tvRecords.length, 1);
  assert.equal(tvRecords[0].amount, inflated.clubs[inflated.userClubId].tvRightsWeekly);
});

test('7. Ausência de duplicidade: reaplicar liquidação na mesma rodada é no-op para todos os 92 clubes', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: TEST_SEED });
  const first = applyWeeklyClubFinancesAndTownLoop(state);
  assert.equal(first.alreadySettled, false);

  const stateAfterFirst: GameState = {
    ...state,
    clubs: first.updatedClubs,
    town: first.updatedTown,
    owner: first.updatedOwner,
    finances: first.newFinances,
  };

  const second = applyWeeklyClubFinancesAndTownLoop(stateAfterFirst);
  assert.equal(second.alreadySettled, true);
  assert.equal(second.newFinances.length, first.newFinances.length);
  assert.equal(second.updatedOwner.personalWealth, first.updatedOwner.personalWealth);
  assert.equal(second.updatedTown.population, first.updatedTown.population);

  for (const cid of Object.keys(state.clubs)) {
    assert.equal(
      second.updatedClubs[cid].balance,
      first.updatedClubs[cid].balance,
      `Club ${cid} must not be charged/credited twice in the same round`,
    );
  }
});

test('8. Determinismo: estado e seed idênticos produzem liquidação bit-a-bit idêntica', () => {
  const s1 = createNewGameState('palmeiras', undefined, { worldSeed: TEST_SEED });
  const s2 = createNewGameState('palmeiras', undefined, { worldSeed: TEST_SEED });

  const r1 = applyWeeklyClubFinancesAndTownLoop(s1);
  const r2 = applyWeeklyClubFinancesAndTownLoop(s2);

  assert.deepEqual(r1.updatedClubs, r2.updatedClubs);
  assert.deepEqual(r1.settlementsByClubId, r2.settlementsByClubId);
  assert.deepEqual(r1.newFinances, r2.newFinances);
  assert.deepEqual(r1.updatedOwner, r2.updatedOwner);
  assert.deepEqual(r1.updatedTown, r2.updatedTown);
});

test('9. Preservação dos 92 clubes, dados não financeiros e integração com advanceRoundAndSimulateOthers()', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: TEST_SEED });

  // Direct preservation check
  const direct = applyWeeklyClubFinancesAndTownLoop(state);
  assert.equal(Object.keys(direct.updatedClubs).length, 92);
  for (const cid of Object.keys(state.clubs)) {
    assert.deepEqual(
      getNonFinancialClubSnapshot(direct.updatedClubs[cid]),
      getNonFinancialClubSnapshot(state.clubs[cid]),
      `Non-financial fields of club ${cid} must be preserved verbatim`,
    );
  }

  // Full integration check through advanceRoundAndSimulateOthers()
  const afterRound1 = advanceRoundAndSimulateOthers(state);
  assert.equal(Object.keys(afterRound1.clubs).length, 92);
  assert.equal(afterRound1.currentRound, state.currentRound + 1);

  // Confirm AI clubs actually had balances updated during the normal round advance
  let aiClubsMoved = 0;
  for (const cid of Object.keys(state.clubs)) {
    if (cid === state.userClubId) continue;
    assert.equal(afterRound1.clubs[cid].id, state.clubs[cid].id);
    assert.equal(afterRound1.clubs[cid].name, state.clubs[cid].name);
    assert.equal(afterRound1.clubs[cid].leagueId, state.clubs[cid].leagueId);
    assert.equal(afterRound1.clubs[cid].stadiumCapacity, state.clubs[cid].stadiumCapacity);
    assert.equal(afterRound1.clubs[cid].tvRightsWeekly, state.clubs[cid].tvRightsWeekly);
    assert.equal(afterRound1.clubs[cid].sponsorWeekly, state.clubs[cid].sponsorWeekly);
    if (afterRound1.clubs[cid].balance !== state.clubs[cid].balance) {
      aiClubsMoved += 1;
    }
  }
  assert.equal(aiClubsMoved, 91, 'All 91 AI clubs must have been settled in advanceRoundAndSimulateOthers()');

  // Confirm user ledger still has exactly one TV entry for the completed round
  const tvEntriesForRound = afterRound1.finances.filter(
    (r) => r.id === `fin_tv_s${state.season}_r${state.currentRound}`,
  );
  assert.equal(tvEntriesForRound.length, 1);

  // Determinism across two independent full round advances
  const stateCopy = createNewGameState('flamengo', undefined, { worldSeed: TEST_SEED });
  const afterRoundCopy = advanceRoundAndSimulateOthers(stateCopy);
  for (const cid of Object.keys(state.clubs)) {
    assert.equal(afterRound1.clubs[cid].balance, afterRoundCopy.clubs[cid].balance);
  }
});
