import test from 'node:test';
import assert from 'node:assert/strict';
import type { ActivePersonalLeave, ActivePlayerInjury, GameState, Player } from '../types/game';
import {
  createNewGameState,
  evaluateTransferOffer,
  executeTransfer,
  sellUserPlayer,
} from './seasonEngine';
import {
  autoPickBestLineup,
  canClubReleaseSeniorGoalkeeper,
  canClubReleaseSeniorPlayer,
  countEligibleSeniorPlayers,
  isSeniorPlayerEligibleForMatch,
} from './tacticsEngine';
import { generateRoundProposals, resolveExecutiveProposal } from './hometownEngine';
import { selectDelegatedCoachLineup } from './coachLineupEngine';
import { simulateMatch } from './matchSimulationEngine';
import {
  advancePlayerInjuryRecovery,
  advanceProTrainingInjuriesRound,
  isEligibleForProTrainingInjury,
} from './injuryEngine';
import {
  advanceBehavioralRound,
  isPlayerAbsentFromTrainingByLeave,
  isPlayerUnavailableForMatchByLeave,
} from './playerBehaviorEngine';
import { advanceYouthDevelopmentRound } from './youthDevelopmentEngine';
import {
  evaluateLoanProposal,
  executeLoanAgreement,
} from './loanEngine';
import {
  evaluateManualLoanOffer,
  getEligibleLoanDestinations,
  loanPlayerToClub,
  runAnnualFootballEcosystemCycle,
} from './footballEcosystemEngine';
import {
  validateNegotiationEligibility,
  getEligibleSwapPlayers,
  submitClubOffer,
} from './negotiationEngine';
import {
  advanceAutonomousMarketRound,
  respondToIncomingOffer,
} from './autonomousMarketEngine';
import { isSeniorSquadPlayer, isYouthAcademyPlayer } from './worldPopulationEngine';

function makeIncapacitatingInjury(
  id: string,
  season = 1,
  round = 1,
  roundsRemaining = 3,
): ActivePlayerInjury {
  return {
    id,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    severity: 'incapacitating',
    label: 'Estiramento muscular',
    initialRounds: roundsRemaining,
    roundsRemaining,
    startedSeason: season,
    startedRound: round,
    unavailableForMatch: true,
    aggravationRisk: 0.3,
  };
}

function makeMildDiscomfortInjury(id: string, season = 1, round = 1): ActivePlayerInjury {
  return {
    id,
    family: 'muscular',
    bodyArea: 'panturrilha',
    severity: 'discomfort',
    label: 'Desconforto muscular leve',
    initialRounds: 1,
    roundsRemaining: 0,
    startedSeason: season,
    startedRound: round,
    unavailableForMatch: false,
    aggravationRisk: 0.1,
  };
}

function makeLeave(overrides: Partial<ActivePersonalLeave> = {}): ActivePersonalLeave {
  return {
    requestId: 'req_test_leave',
    reason: 'nascimento_adocao',
    label: 'Licença pessoal',
    startedSeason: 1,
    startedRound: 1,
    totalMatchesApproved: 2,
    matchesRemaining: 2,
    trainingDaysRemaining: 6,
    privacy: 'clube',
    ...overrides,
  };
}

function withLeave(player: Player, leave: ActivePersonalLeave): Player {
  return {
    ...player,
    behavior: {
      ...player.behavior!,
      personalLife: {
        ...player.behavior!.personalLife,
        activeLeave: leave,
      },
    },
  };
}

function withDisciplinaryOut(player: Player, roundsRemaining = 2): Player {
  return {
    ...player,
    behavior: {
      ...player.behavior!,
      personalLife: {
        ...player.behavior!.personalLife,
        activeEffect: {
          kind: 'flagra_festa',
          category: 'disciplinar',
          label: 'Afastamento disciplinar',
          summary: 'Afastado temporariamente por indisciplina.',
          sentiment: 'negativo',
          focusModifier: -0.02,
          moraleModifier: -2,
          roundsRemaining,
          startedSeason: 1,
          startedRound: 1,
          unavailableRoundsRemaining: roundsRemaining,
          privacy: 'clube',
        },
      },
    },
  };
}

function getSeniorIds(state: GameState, clubId: string): string[] {
  return Object.values(state.players)
    .filter((p) => p.clubId === clubId && isSeniorSquadPlayer(p))
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((p) => p.id);
}

/** Keeps the first `keepEligible` seniors fit and injures the rest. */
function setClubEligibleCount(state: GameState, clubId: string, keepEligible: number): string[] {
  const ids = getSeniorIds(state, clubId);
  for (let i = 0; i < ids.length; i++) {
    const p = state.players[ids[i]];
    if (i < keepEligible) {
      state.players[ids[i]] = { ...p, activeInjury: null };
    } else {
      state.players[ids[i]] = {
        ...p,
        activeInjury: makeIncapacitatingInjury(`inj_${ids[i]}`, state.season, state.currentRound, 4),
      };
    }
  }
  return ids;
}

test('1. autoPickBestLineup never selects injured, leave, or disciplined players even below 11 eligible, while preserving discomfort eligibility', () => {
  const state = createNewGameState('flamengo');
  const clubId = state.userClubId;
  const ids = setClubEligibleCount(state, clubId, 9);
  const squad = ids.map((id) => state.players[id]);

  // Mark one of the eligible players as mild discomfort (unavailableForMatch: false) -> MUST remain eligible
  const discomfortId = ids[0];
  squad[0] = { ...squad[0], activeInjury: makeMildDiscomfortInjury('inj_mild', 1, 1) };
  // Mark one eligible as personal leave (matchesRemaining > 0) -> MUST be excluded
  const leaveId = ids[1];
  squad[1] = withLeave(squad[1], makeLeave({ matchesRemaining: 1, trainingDaysRemaining: 0 }));
  // Mark one eligible as disciplinary out -> MUST be excluded
  const discId = ids[2];
  squad[2] = withDisciplinaryOut(squad[2], 2);

  const picked = autoPickBestLineup(squad, '4-3-3', 1, 1);
  assert.equal(picked.starterIds.length, 7, 'Expected 7 starters (9 healthy - 1 leave - 1 disciplinary)');
  assert.equal(picked.benchIds.length, 0);
  assert.ok(picked.starterIds.includes(discomfortId), 'Mild discomfort must remain eligible');
  assert.ok(!picked.starterIds.includes(leaveId), 'Leave player must never be selected');
  assert.ok(!picked.starterIds.includes(discId), 'Disciplined player must never be selected');
  for (let i = 9; i < ids.length; i++) {
    assert.ok(!picked.starterIds.includes(ids[i]), `Injured player ${ids[i]} must never be selected`);
    assert.ok(!picked.benchIds.includes(ids[i]), `Injured player ${ids[i]} must never sit on bench`);
  }
});

test('2. selectDelegatedCoachLineup never selects injured, leave, or disciplined players when fewer than 11 are eligible', () => {
  const state = createNewGameState('palmeiras');
  const clubId = state.userClubId;
  const ids = setClubEligibleCount(state, clubId, 8);
  const squad = ids.map((id) => state.players[id]);

  const res = selectDelegatedCoachLineup({
    squadPlayers: squad,
    formation: '4-3-3',
    clubId,
    season: 1,
    round: 1,
    coach: state.owner.coach,
    worldSeed: 123,
  });

  assert.equal(res.starterIds.length, 8, 'Delegated lineup must play short-handed with 8 starters');
  assert.equal(res.benchIds.length, 0);
  assert.ok(res.starterIds.every(Boolean), 'starterIds must not contain empty holes');
  for (let i = 8; i < ids.length; i++) {
    assert.ok(!res.starterIds.includes(ids[i]), 'Injured player must never start in delegated lineup');
    assert.ok(!res.benchIds.includes(ids[i]), 'Injured player must never sit on delegated bench');
  }
});

test('3 & 4. simulateMatch never fields injured/unavailable players even from pre-saved tactics and plays short-handed with < 11 eligible', () => {
  const state = createNewGameState('sao_paulo');
  const fx = state.fixtures.find(
    (f) => f.round === 1 && (f.homeClubId === state.userClubId || f.awayClubId === state.userClubId),
  )!;
  assert.ok(fx);

  const userClubId = state.userClubId;
  const ids = setClubEligibleCount(state, userClubId, 9);
  const injuredIds = new Set(ids.slice(9));
  // Pre-save injured players directly in club tactics starterIds & benchIds
  state.clubs[userClubId].tactics = {
    ...state.clubs[userClubId].tactics,
    starterIds: ids.slice(5, 16), // mixes eligible + injured
    benchIds: ids.slice(16, 22), // all injured
  };

  const sim = simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: 555,
    includeFullReport: true,
  });
  assert.ok(sim.report);
  const side = fx.homeClubId === userClubId ? 'home' : 'away';
  const userReportPlayers = Object.values(sim.report!.players).filter((rp) => rp.team === side);

  assert.equal(userReportPlayers.length, 9, 'Match must field exactly 9 eligible players');
  assert.ok(
    userReportPlayers.every((rp) => rp.started && !injuredIds.has(rp.playerId)),
    'No injured player may appear in MatchReport',
  );
});

test('5 & 7. Pro training injury skips active training leave (trainingDaysRemaining > 0), respects startedSeason/round, preserves independent counters, and keeps recovery intact', () => {
  const state = createNewGameState('flamengo');
  const clubId = state.userClubId;
  const ids = getSeniorIds(state, clubId);

  const pActiveLeave = withLeave(
    { ...state.players[ids[0]], activeInjury: null },
    makeLeave({ startedSeason: 1, startedRound: 4, matchesRemaining: 0, trainingDaysRemaining: 3 }),
  );
  const pMatchOnlyLeave = withLeave(
    { ...state.players[ids[1]], activeInjury: null },
    makeLeave({ startedSeason: 1, startedRound: 4, matchesRemaining: 2, trainingDaysRemaining: 0 }),
  );
  const pFutureLeave = withLeave(
    { ...state.players[ids[2]], activeInjury: null },
    makeLeave({ startedSeason: 1, startedRound: 6, matchesRemaining: 2, trainingDaysRemaining: 6 }),
  );
  const pInjuredOnLeave = withLeave(
    { ...state.players[ids[3]], activeInjury: makeIncapacitatingInjury('inj_rec', 1, 1, 3) },
    makeLeave({ startedSeason: 1, startedRound: 2, matchesRemaining: 2, trainingDaysRemaining: 5 }),
  );

  // At (season 1, round 5):
  assert.equal(isPlayerAbsentFromTrainingByLeave(pActiveLeave, 5, 1), true);
  assert.equal(isPlayerUnavailableForMatchByLeave(pActiveLeave, 5, 1), false);
  assert.equal(isEligibleForProTrainingInjury(pActiveLeave, state.clubs, 1, 5), false);

  assert.equal(isPlayerAbsentFromTrainingByLeave(pMatchOnlyLeave, 5, 1), false);
  assert.equal(isPlayerUnavailableForMatchByLeave(pMatchOnlyLeave, 5, 1), true);
  assert.equal(isEligibleForProTrainingInjury(pMatchOnlyLeave, state.clubs, 1, 5), true);

  assert.equal(isPlayerAbsentFromTrainingByLeave(pFutureLeave, 5, 1), false);
  assert.equal(isEligibleForProTrainingInjury(pFutureLeave, state.clubs, 1, 5), true);

  // Verify advanceProTrainingInjuriesRound leaves pActiveLeave uninjured even across many rounds
  let simState: GameState = {
    ...state,
    season: 1,
    currentRound: 5,
    players: {
      ...state.players,
      [ids[0]]: { ...pActiveLeave, fitness: 45 }, // high risk if not blocked
      [ids[3]]: pInjuredOnLeave,
    },
  };
  for (let r = 5; r <= 12; r++) {
    simState = advanceProTrainingInjuriesRound({ ...simState, currentRound: r }, { round: r });
    assert.equal(simState.players[ids[0]].activeInjury, null);
  }

  // Clinical injury recovery MUST continue normally for an injured player on leave
  const rec = advancePlayerInjuryRecovery(pInjuredOnLeave, 1, 5, 3, true);
  assert.ok((rec.activeInjury?.roundsRemaining ?? 0) < 3, 'Injury recovery must not pause during leave');

  // Verify advanceBehavioralRound decrements trainingDaysRemaining without touching matchesRemaining when no match is played
  const behState = structuredClone(state);
  behState.season = 1;
  behState.currentRound = 6;
  behState.fixtures = [];
  behState.players[ids[0]] = withLeave(
    { ...behState.players[ids[0]], activeInjury: null },
    makeLeave({ startedSeason: 1, startedRound: 4, matchesRemaining: 2, trainingDaysRemaining: 4 }),
  );
  const behAfter = advanceBehavioralRound(behState, 5);
  const leaveAfter = behAfter.players[ids[0]].behavior!.personalLife.activeLeave!;
  assert.equal(leaveAfter.matchesRemaining, 2, 'matchesRemaining must not decrement without a played match');
  assert.ok(leaveAfter.trainingDaysRemaining < 4, 'trainingDaysRemaining must decrement independently of matches');
});

test('6 & 7. Youth player on personal leave receives no normal training/growth or competitive minutes, while teammates develop and injuries recover', () => {
  const base = createNewGameState('flamengo');
  const clubId = base.userClubId;
  const youths = Object.values(base.players).filter(
    (p) => p.clubId === clubId && isYouthAcademyPlayer(p),
  );
  assert.ok(youths.length >= 3);
  const yLeave = youths[0];
  const yInjured = youths[1];
  const yNormal = youths[2];

  const state = structuredClone(base);
  state.season = 1;
  state.currentRound = 8; // both matchday (even) and growth checkpoint (%4 === 0)
  state.players[yLeave.id] = withLeave(
    { ...state.players[yLeave.id], activeInjury: null },
    makeLeave({ startedSeason: 1, startedRound: 7, matchesRemaining: 2, trainingDaysRemaining: 4 }),
  );
  state.players[yInjured.id] = withLeave(
    { ...state.players[yInjured.id], activeInjury: makeIncapacitatingInjury('yinj', 1, 5, 3) },
    makeLeave({ startedSeason: 1, startedRound: 7, matchesRemaining: 2, trainingDaysRemaining: 4 }),
  );
  state.players[yNormal.id] = { ...state.players[yNormal.id], activeInjury: null };

  const beforeLeaveDev = structuredClone(state.players[yLeave.id].youthDevelopment);
  const beforeInjRounds = state.players[yInjured.id].activeInjury!.roundsRemaining;

  const after = advanceYouthDevelopmentRound(state);
  const afterLeaveDev = after.players[yLeave.id].youthDevelopment!;

  assert.equal(afterLeaveDev.competitiveLog.matches, beforeLeaveDev!.competitiveLog.matches);
  assert.equal(afterLeaveDev.competitiveLog.minutes, beforeLeaveDev!.competitiveLog.minutes);
  assert.equal(afterLeaveDev.trainingLoad, beforeLeaveDev!.trainingLoad);
  assert.equal(afterLeaveDev.fatigue, beforeLeaveDev!.fatigue);
  assert.equal(afterLeaveDev.continuityRounds, beforeLeaveDev!.continuityRounds);
  assert.equal(afterLeaveDev.confidence, beforeLeaveDev!.confidence);
  assert.equal(after.players[yLeave.id].activeInjury ?? null, null, 'Leave must not become an injury');

  assert.ok(
    (after.players[yInjured.id].activeInjury?.roundsRemaining ?? 0) < beforeInjRounds,
    'Existing youth injury recovery must continue during personal leave',
  );
  assert.ok(after.players[yNormal.id].youthDevelopment, 'Teammates must continue normally');
});

test('8, 9 & 10. Sales and loans block releases below 11 eligible seniors, distinguish unavailable departing players, and stay coherent between evaluation and execution', () => {
  const base = createNewGameState('flamengo');
  base.currentRound = 2; // open transfer window
  const userClubId = base.userClubId;
  const ids = setClubEligibleCount(base, userClubId, 11);
  // Ensure there are 19+ nominal seniors, 11 eligible + remainder injured
  assert.ok(ids.length >= 19);

  // Pick a non-GK eligible player and a non-GK injured player
  const eligibleOutfield = ids.slice(0, 11).map((id) => base.players[id]).find((p) => p.position !== 'GOL')!;
  const injuredOutfield = ids.slice(11).map((id) => base.players[id]).find((p) => p.position !== 'GOL')!;
  assert.ok(eligibleOutfield && injuredOutfield);

  assert.equal(isSeniorPlayerEligibleForMatch(eligibleOutfield, 2, 1), true);
  assert.equal(isSeniorPlayerEligibleForMatch(injuredOutfield, 2, 1), false);
  const userSquad = ids.map((id) => base.players[id]);
  assert.equal(countEligibleSeniorPlayers(userSquad, 2, 1), 11);

  // Releasing eligible player drops 11 -> 10 => BLOCKED
  const checkEligible = canClubReleaseSeniorPlayer(userSquad, eligibleOutfield, 2, 1);
  assert.equal(checkEligible.allowed, false);
  assert.equal(checkEligible.eligibleAfter, 10);

  // Releasing already-injured player keeps 11 -> 11 => ALLOWED
  const checkInjured = canClubReleaseSeniorPlayer(userSquad, injuredOutfield, 2, 1);
  assert.equal(checkInjured.allowed, true);
  assert.equal(checkInjured.eligibleAfter, 11);

  // sellUserPlayer must block eligible departure
  const afterSellBlocked = sellUserPlayer(base, eligibleOutfield.id);
  assert.equal(afterSellBlocked.players[eligibleOutfield.id].clubId, userClubId);

  // Loan destination selection, evaluation, and execution must all coherently block eligibleOutfield
  assert.equal(getEligibleLoanDestinations(base, eligibleOutfield.id).length, 0);
  const otherClubId = Object.keys(base.clubs).find((cid) => cid !== userClubId)!;
  const evalManual = evaluateManualLoanOffer({
    state: base,
    playerId: eligibleOutfield.id,
    targetClubId: otherClubId,
    durationSeasons: 1,
    wageSharePct: 0.7,
    direction: 'out',
  });
  const execManual = loanPlayerToClub({
    state: base,
    playerId: eligibleOutfield.id,
    targetClubId: otherClubId,
  });
  assert.equal(evalManual.accepted, false);
  assert.equal(execManual.ok, false);

  const loanTerms = {
    type: 'simples' as const,
    durationSeasons: 1 as const,
    loanFee: 0,
    wageSharePct: 0.7,
    buyFee: 0,
    buyInstallmentSeasons: 1 as const,
    sellOnPct: 0,
  };
  const evalLoan = evaluateLoanProposal({
    state: base,
    playerId: eligibleOutfield.id,
    targetClubId: otherClubId,
    terms: loanTerms,
    direction: 'out',
  });
  const execLoan = executeLoanAgreement({
    state: base,
    playerId: eligibleOutfield.id,
    targetClubId: otherClubId,
    terms: loanTerms,
  });
  assert.equal(evalLoan.accepted, false);
  assert.equal(execLoan.ok, false);

  // Buying from another club with only 11 eligible seniors must be coherently blocked in eval & exec
  const sellerIds = setClubEligibleCount(base, otherClubId, 11);
  const sellerTarget = sellerIds.slice(0, 11).map((id) => base.players[id]).find((p) => p.position !== 'GOL')!;
  base.clubs[userClubId].transferBudget = 500_000_000;
  base.clubs[userClubId].balance = 500_000_000;

  const evalBuy = evaluateTransferOffer(
    sellerTarget,
    base.clubs[otherClubId],
    base.clubs[userClubId],
    sellerTarget.marketValue * 2,
    sellerTarget.wage * 2,
    { players: base.players, currentRound: 2, currentSeason: 1 },
  );
  const execBuy = executeTransfer(
    base,
    sellerTarget.id,
    sellerTarget.marketValue * 2,
    sellerTarget.wage * 2,
    3,
  );
  assert.equal(evalBuy.accepted, false);
  assert.equal(execBuy.players[sellerTarget.id].clubId, otherClubId);

  const negCheck = validateNegotiationEligibility(base, sellerTarget.id);
  assert.equal(negCheck.ok, false);
  const swapList = getEligibleSwapPlayers(base, base.clubs[otherClubId]);
  assert.ok(!swapList.some((p) => p.id === eligibleOutfield.id));
  const submitRes = submitClubOffer(base, sellerTarget.id, {
    upfrontFee: sellerTarget.marketValue * 2,
    installmentsTotal: 0,
    installmentSeasons: 1,
    performanceAddOns: 0,
    sellOnPct: 0,
    includedPlayerId: null,
  });
  assert.equal(submitRes.accepted, false);
});

test('11 & 12. Incoming autonomous offer acceptance enforces >= 11 eligible seniors and protects >= 2 GKs', () => {
  const base = createNewGameState('flamengo');
  base.currentRound = 2; // open transfer window
  const userClubId = base.userClubId;
  const otherClubId = Object.keys(base.clubs).find((cid) => cid !== userClubId)!;
  const ids = setClubEligibleCount(base, userClubId, 11);
  const eligibleOutfield = ids.slice(0, 11).map((id) => base.players[id]).find((p) => p.position !== 'GOL')!;

  const offerId = 'inc_test_1';
  const stateWithOffer: GameState = {
    ...base,
    autonomousMarket: {
      ...base.autonomousMarket!,
      incomingOffers: [
        {
          id: offerId,
          kind: 'transferencia',
          playerId: eligibleOutfield.id,
          playerName: eligibleOutfield.name,
          playerPosition: eligibleOutfield.position,
          buyingClubId: otherClubId,
          buyingClubName: base.clubs[otherClubId].name,
          buyingClubShortName: base.clubs[otherClubId].shortName,
          season: 1,
          round: 2,
          expiresRound: 6,
          status: 'pendente',
          rationale: 'Reforço para o elenco',
          upfrontFee: eligibleOutfield.marketValue * 2,
          installmentsTotal: 0,
          installmentSeasons: 1,
          performanceAddOns: 0,
          sellOnPct: 0,
          offeredWage: eligibleOutfield.wage * 2,
          contractYears: 3,
          counterCount: 0,
          maxTotalValue: eligibleOutfield.marketValue * 2.5,
        },
      ],
    },
  };

  const accepted = respondToIncomingOffer(stateWithOffer, offerId, 'accept');
  assert.equal(accepted.ok, false);
  assert.equal(accepted.state.players[eligibleOutfield.id].clubId, userClubId);

  // AI-to-AI autonomous market round must not drop any club below 11 eligible seniors
  const aiState = createNewGameState('flamengo');
  aiState.currentRound = 2; // open transfer window
  const aiClubIds = Object.keys(aiState.clubs).filter((cid) => cid !== aiState.userClubId);
  for (const cid of aiClubIds) {
    setClubEligibleCount(aiState, cid, 11);
  }
  const afterAiRound = advanceAutonomousMarketRound(aiState, 2);
  for (const cid of aiClubIds) {
    const squad = Object.values(afterAiRound.players).filter(
      (p) => p.clubId === cid && isSeniorSquadPlayer(p),
    );
    const eligibleAfter = countEligibleSeniorPlayers(squad, afterAiRound.currentRound, afterAiRound.season);
    assert.ok(eligibleAfter >= 11, `AI club ${cid} dropped below 11 eligible seniors (${eligibleAfter}) during autonomous market round`);
  }

  // Annual football ecosystem cycle must also preserve >= 11 eligible seniors across AI clubs
  const ecoState = createNewGameState('flamengo');
  const ecoClubIds = Object.keys(ecoState.clubs).filter((cid) => cid !== ecoState.userClubId);
  for (const cid of ecoClubIds) {
    setClubEligibleCount(ecoState, cid, 11);
  }
  const afterEco = runAnnualFootballEcosystemCycle({
    state: ecoState,
    finishedSeason: ecoState.season,
    nextSeason: ecoState.season + 1,
    championClubIds: new Set(),
    finishedAwards: [],
  });
  for (const cid of ecoClubIds) {
    const squad = Object.values(afterEco.players).filter(
      (p) => p.clubId === cid && isSeniorSquadPlayer(p),
    );
    const eligibleAfter = countEligibleSeniorPlayers(squad, afterEco.currentRound, afterEco.season);
    assert.ok(eligibleAfter >= 11, `AI club ${cid} dropped below 11 eligible seniors (${eligibleAfter}) during annual ecosystem cycle`);
  }

  // GK protection check: pre-existing <= 2 GK floor applies to loans and swap offers
  const gkState = createNewGameState('flamengo');
  gkState.currentRound = 2;
  const gkUserId = gkState.userClubId;
  const gks = Object.values(gkState.players).filter(
    (p) => p.clubId === gkUserId && isSeniorSquadPlayer(p) && p.position === 'GOL',
  );
  // Reduce to exactly 2 GKs if needed
  for (let i = 2; i < gks.length; i++) {
    gkState.players[gks[i].id] = { ...gkState.players[gks[i].id], clubId: otherClubId };
  }
  assert.equal(getEligibleLoanDestinations(gkState, gks[0].id).length, 0, 'Loan destinations must block releasing GK when <= 2 GKs remain');
  const gkLoanEval = evaluateLoanProposal({
    state: gkState,
    playerId: gks[0].id,
    targetClubId: otherClubId,
    direction: 'out',
    terms: { type: 'simples', durationSeasons: 1, loanFee: 0, wageSharePct: 0.7 },
  });
  assert.equal(gkLoanEval.accepted, false, 'Loan evaluation must protect >= 2 GKs');
  const gkSwaps = getEligibleSwapPlayers(gkState, gkState.clubs[otherClubId]);
  assert.ok(!gkSwaps.some((p) => p.id === gks[0].id), 'Swap offers must protect >= 2 GKs');

  // Nominal squad floor check: when club has 13 eligible seniors (sellUserPlayer's nominal floor), sellUserPlayer must block
  const nomState = createNewGameState('flamengo');
  nomState.currentRound = 2;
  const nomUserId = nomState.userClubId;
  const nomIds = getSeniorIds(nomState, nomUserId);
  const nonGks = nomIds.map((id) => nomState.players[id]).filter((p) => p.position !== 'GOL');
  // Trim nominal squad to 13
  let nominalCount = nomIds.length;
  for (const p of nonGks) {
    if (nominalCount <= 13) break;
    nomState.players[p.id] = { ...nomState.players[p.id], clubId: otherClubId };
    nominalCount--;
  }
  const targetAtFloor = Object.values(nomState.players).find(
    (p) => p.clubId === nomUserId && isSeniorSquadPlayer(p) && p.position !== 'GOL',
  )!;
  const afterNomSell = sellUserPlayer(nomState, targetAtFloor.id);
  assert.equal(afterNomSell.players[targetAtFloor.id].clubId, nomUserId, 'Club must preserve nominal squad floor (13)');
});

test('Stage 4.2 - 13. Permanent GK release allows selling when another eligible GK remains, blocks last eligible GK, and ignores unavailable departing GK', () => {
  const base = createNewGameState('flamengo');
  base.currentRound = 2; // open window
  const userClubId = base.userClubId;
  const otherClubId = Object.keys(base.clubs).find((cid) => cid !== userClubId && cid === 'palmeiras') ||
    Object.keys(base.clubs).find((cid) => cid !== userClubId)!;

  base.clubs[userClubId].transferBudget = 500_000_000;
  base.clubs[userClubId].balance = 500_000_000;

  const userGks = Object.values(base.players).filter(
    (p) => p.clubId === userClubId && isSeniorSquadPlayer(p) && p.position === 'GOL',
  );
  assert.ok(userGks.length >= 2, 'Fixture club should have at least 2 GKs');
  const gkA = userGks[0];
  const gkB = userGks[1];
  // Isolate exactly 2 nominal GKs (Etapa 2.1 generates 3) and keep >= 33 total seniors (Etapa 2.2 floor is 32)
  for (let i = 2; i < userGks.length; i++) {
    base.players[userGks[i].id] = { ...base.players[userGks[i].id], clubId: null };
  }
  const userOutfieldTemplate = Object.values(base.players).find(
    (p) => p.clubId === userClubId && isSeniorSquadPlayer(p) && p.position !== 'GOL',
  )!;
  let userCount = Object.values(base.players).filter(
    (p) => p.clubId === userClubId && isSeniorSquadPlayer(p),
  ).length;
  let extraIdx = 0;
  while (userCount <= 32) {
    const id = `gk_test_user_depth_${extraIdx++}`;
    base.players[id] = { ...userOutfieldTemplate, id, clubId: userClubId, activeInjury: null, activeLoan: null };
    userCount += 1;
  }

  // Ensure both GKs are healthy and club has plenty of eligible players
  base.players[gkA.id] = { ...base.players[gkA.id], activeInjury: null };
  base.players[gkB.id] = { ...base.players[gkB.id], activeInjury: null };
  const userSquadBothFit = Object.values(base.players).filter(
    (p) => p.clubId === userClubId && isSeniorSquadPlayer(p),
  );

  // A) Selling 1 of 2 eligible GKs MUST be allowed in permanent transfers (no 2-nominal-GK lock)
  const checkBothFit = canClubReleaseSeniorGoalkeeper(userSquadBothFit, base.players[gkA.id], 2, 1);
  assert.equal(checkBothFit.allowed, true);
  assert.equal(checkBothFit.eligibleGksBefore, 2);
  assert.equal(checkBothFit.eligibleGksAfter, 1);
  assert.equal(checkBothFit.departingWasEligibleGk, true);

  const afterDirectSellAllowed = sellUserPlayer(base, gkA.id);
  assert.notEqual(
    afterDirectSellAllowed.players[gkA.id].clubId,
    userClubId,
    'Permanent sale of 1 of 2 eligible GKs must be allowed',
  );

  // B) Buying from another club: selling 1 of 2 eligible GKs allowed, selling last eligible GK blocked
  const sellerGks = Object.values(base.players).filter(
    (p) => p.clubId === otherClubId && isSeniorSquadPlayer(p) && p.position === 'GOL',
  );
  assert.ok(sellerGks.length >= 2);
  const sGk1 = sellerGks[0];
  const sGk2 = sellerGks[1];
  const buyState = structuredClone(base);
  // Isolate exactly 2 nominal GKs and keep >= 33 total seniors on seller
  for (let i = 2; i < sellerGks.length; i++) {
    buyState.players[sellerGks[i].id] = { ...buyState.players[sellerGks[i].id], clubId: null };
  }
  const sellerOutfieldTemplate = Object.values(buyState.players).find(
    (p) => p.clubId === otherClubId && isSeniorSquadPlayer(p) && p.position !== 'GOL',
  )!;
  let sellerCount = Object.values(buyState.players).filter(
    (p) => p.clubId === otherClubId && isSeniorSquadPlayer(p),
  ).length;
  let sExtraIdx = 0;
  while (sellerCount <= 32) {
    const id = `gk_test_seller_depth_${sExtraIdx++}`;
    buyState.players[id] = { ...sellerOutfieldTemplate, id, clubId: otherClubId, activeInjury: null, activeLoan: null };
    sellerCount += 1;
  }
  buyState.players[sGk1.id] = { ...buyState.players[sGk1.id], activeInjury: null };
  buyState.players[sGk2.id] = { ...buyState.players[sGk2.id], activeInjury: null };

  const evalAllowed = evaluateTransferOffer(
    buyState.players[sGk1.id],
    buyState.clubs[otherClubId],
    buyState.clubs[userClubId],
    buyState.players[sGk1.id].marketValue * 2,
    buyState.players[sGk1.id].wage * 2,
    { players: buyState.players, currentRound: 2, currentSeason: 1 },
  );
  assert.equal(evalAllowed.accepted, true, 'Buying 1 of 2 eligible GKs must be allowed');
  assert.equal(validateNegotiationEligibility(buyState, sGk1.id).ok, true);

  // Injure sGk2 so sGk1 is the ONLY eligible GK on seller
  buyState.players[sGk2.id] = {
    ...buyState.players[sGk2.id],
    activeInjury: makeIncapacitatingInjury('inj_sgk2', 1, 1, 4),
  };
  const sellerSquadOneFit = Object.values(buyState.players).filter(
    (p) => p.clubId === otherClubId && isSeniorSquadPlayer(p),
  );
  const checkLastEligible = canClubReleaseSeniorGoalkeeper(
    sellerSquadOneFit,
    buyState.players[sGk1.id],
    2,
    1,
  );
  assert.equal(checkLastEligible.allowed, false);
  assert.equal(checkLastEligible.eligibleGksBefore, 1);
  assert.equal(checkLastEligible.eligibleGksAfter, 0);

  const evalBlocked = evaluateTransferOffer(
    buyState.players[sGk1.id],
    buyState.clubs[otherClubId],
    buyState.clubs[userClubId],
    buyState.players[sGk1.id].marketValue * 2,
    buyState.players[sGk1.id].wage * 2,
    { players: buyState.players, currentRound: 2, currentSeason: 1 },
  );
  assert.equal(evalBlocked.accepted, false, 'Buying last eligible GK must be blocked');
  const execBlocked = executeTransfer(
    buyState,
    sGk1.id,
    buyState.players[sGk1.id].marketValue * 2,
    buyState.players[sGk1.id].wage * 2,
    3,
  );
  assert.equal(execBlocked.players[sGk1.id].clubId, otherClubId);
  assert.equal(validateNegotiationEligibility(buyState, sGk1.id).ok, false);
  const submitBlocked = submitClubOffer(buyState, sGk1.id, {
    upfrontFee: buyState.players[sGk1.id].marketValue * 2,
    installmentsTotal: 0,
    installmentSeasons: 1,
    performanceAddOns: 0,
    sellOnPct: 0,
    includedPlayerId: null,
  });
  assert.equal(submitBlocked.accepted, false);

  // Incoming AI offer for user's last eligible GK must be blocked on accept
  const incState = structuredClone(base);
  incState.players[gkB.id] = {
    ...incState.players[gkB.id],
    activeInjury: makeIncapacitatingInjury('inj_gkb', 1, 1, 4),
  };
  const incOfferId = 'inc_last_gk';
  incState.autonomousMarket = {
    ...incState.autonomousMarket!,
    incomingOffers: [
      {
        id: incOfferId,
        kind: 'transferencia',
        playerId: gkA.id,
        playerName: gkA.name,
        playerPosition: 'GOL',
        buyingClubId: otherClubId,
        buyingClubName: incState.clubs[otherClubId].name,
        buyingClubShortName: incState.clubs[otherClubId].shortName,
        season: 1,
        round: 2,
        expiresRound: 6,
        status: 'pendente',
        rationale: 'Reforço no gol',
        upfrontFee: gkA.marketValue * 2,
        installmentsTotal: 0,
        installmentSeasons: 1,
        performanceAddOns: 0,
        sellOnPct: 0,
        offeredWage: gkA.wage * 2,
        contractYears: 3,
        counterCount: 0,
        maxTotalValue: gkA.marketValue * 2.5,
      },
    ],
  };
  const incRes = respondToIncomingOffer(incState, incOfferId, 'accept');
  assert.equal(incRes.ok, false, 'Accepting incoming offer for last eligible GK must be blocked');
  assert.equal(incRes.state.players[gkA.id].clubId, userClubId);

  // C) Unavailable departing GK does NOT artificially reduce eligible GK count
  const checkInjuredDeparting = canClubReleaseSeniorGoalkeeper(
    sellerSquadOneFit,
    buyState.players[sGk2.id],
    2,
    1,
  );
  assert.equal(checkInjuredDeparting.allowed, true);
  assert.equal(checkInjuredDeparting.eligibleGksBefore, 1);
  assert.equal(checkInjuredDeparting.departingWasEligibleGk, false);
  assert.equal(checkInjuredDeparting.eligibleGksAfter, 1);

  const afterInjuredGkSell = sellUserPlayer(incState, gkB.id);
  assert.notEqual(
    afterInjuredGkSell.players[gkB.id].clubId,
    userClubId,
    'Selling an already-injured GK must be allowed when 1 eligible GK remains',
  );

  // D) Preserved loan & swap rules still enforce nominal <= 2 GKs
  assert.equal(getEligibleLoanDestinations(base, gkA.id).length, 0);
  const loanRes = evaluateLoanProposal({
    state: base,
    playerId: gkA.id,
    targetClubId: otherClubId,
    direction: 'out',
    terms: { type: 'simples', durationSeasons: 1, loanFee: 0, wageSharePct: 0.7 },
  });
  assert.equal(loanRes.accepted, false, 'Loan rules must still preserve nominal >= 2 GKs');
  assert.ok(
    !getEligibleSwapPlayers(base, base.clubs[otherClubId]).some((p) => p.id === gkA.id),
    'Swap rules must still preserve nominal >= 2 GKs',
  );
});

test('Stage 4.2 - 14. Executive proposals filter ineligible sellers at generation and revalidate at approval time', () => {
  const base = createNewGameState('flamengo');
  base.currentRound = 2;
  const userClubId = base.userClubId;
  base.clubs[userClubId].balance = 500_000_000;
  base.clubs[userClubId].transferBudget = 500_000_000;

  // A) Generation must never recommend eligible players from clubs at the 11-eligible-senior floor
  const genState = structuredClone(base);
  const otherClubIds = Object.keys(genState.clubs).filter((cid) => cid !== userClubId);
  for (const cid of otherClubIds) {
    setClubEligibleCount(genState, cid, 11);
    // Detach the injured extras so every remaining candidate on the selling club is eligible
    const sqIds = getSeniorIds(genState, cid);
    for (let i = 11; i < sqIds.length; i++) {
      delete genState.players[sqIds[i]];
    }
  }
  const genProposals = generateRoundProposals(genState);
  const transferRec = genProposals.find((p) => p.type === 'transfer_recommendation');
  if (transferRec?.playerId) {
    assert.equal(
      genState.players[transferRec.playerId].clubId,
      null,
      'generateRoundProposals must not recommend contracted players from clubs at the 11-eligible-senior floor',
    );
  }
  // Remove free agents too: with no valid contracted or free-agent target, no recommendation may be generated
  for (const [pid, pl] of Object.entries(genState.players)) {
    if (pl.clubId === null && pid !== userClubId) delete genState.players[pid];
  }
  const genProposalsNoFreeAgents = generateRoundProposals(genState);
  assert.equal(
    genProposalsNoFreeAgents.find((p) => p.type === 'transfer_recommendation'),
    undefined,
    'generateRoundProposals must return no transfer_recommendation when all selling clubs are at the 11-eligible floor and no free agents exist',
  );

  // B) Revalidation at approval time: seller loses eligible players AFTER proposal creation
  const sellerClubId = otherClubIds[0];
  const sellerIds = getSeniorIds(base, sellerClubId);
  const sellerOutfield = sellerIds.map((id) => base.players[id]).find((p) => p.position !== 'GOL')!;
  const sellerGk = sellerIds.map((id) => base.players[id]).find((p) => p.position === 'GOL')!;

  const propState = structuredClone(base);
  const propId = 'prop_reval_11';
  const propCost = Math.min(sellerOutfield.marketValue, 5_000_000);
  propState.proposals = [
    {
      id: propId,
      round: 2,
      type: 'transfer_recommendation',
      senderName: 'Diretor',
      senderRole: 'Diretor de Futebol',
      title: `Oportunidade: ${sellerOutfield.name}`,
      description: 'Teste de revalidação',
      cost: propCost,
      playerId: sellerOutfield.id,
      npcId: 'npc_director',
      npcApprovalDelta: 5,
    },
  ];
  // Now seller drops to exactly 11 eligible seniors (including sellerOutfield)
  const sortedSellerIds = [
    sellerOutfield.id,
    ...sellerIds.filter((id) => id !== sellerOutfield.id),
  ];
  for (let i = 0; i < sortedSellerIds.length; i++) {
    propState.players[sortedSellerIds[i]] = {
      ...propState.players[sortedSellerIds[i]],
      activeInjury: i < 11 ? null : makeIncapacitatingInjury(`inj_prop_${i}`, 1, 1, 4),
    };
  }
  const balanceBefore = propState.clubs[userClubId].balance;
  const afterBlocked11 = resolveExecutiveProposal(propState, propId, true);
  assert.equal(
    afterBlocked11.players[sellerOutfield.id].clubId,
    sellerClubId,
    'Approval must be blocked when seller would drop below 11 eligible seniors',
  );
  assert.equal(
    afterBlocked11.clubs[userClubId].balance,
    balanceBefore,
    'Blocked executive proposal must not charge club balance',
  );

  // Also test executive proposal blocked when seller would be left with 0 eligible GKs
  const gkPropState = structuredClone(base);
  const gkPropId = 'prop_reval_gk';
  gkPropState.proposals = [
    {
      id: gkPropId,
      round: 2,
      type: 'transfer_recommendation',
      senderName: 'Diretor',
      senderRole: 'Diretor de Futebol',
      title: `Goleiro: ${sellerGk.name}`,
      description: 'Teste de goleiro',
      cost: Math.min(sellerGk.marketValue, 5_000_000),
      playerId: sellerGk.id,
      npcId: 'npc_director',
      npcApprovalDelta: 5,
    },
  ];
  for (const id of sellerIds) {
    if (id !== sellerGk.id && gkPropState.players[id].position === 'GOL') {
      gkPropState.players[id] = {
        ...gkPropState.players[id],
        activeInjury: makeIncapacitatingInjury(`inj_gk_prop_${id}`, 1, 1, 4),
      };
    }
  }
  const balBeforeGk = gkPropState.clubs[userClubId].balance;
  const afterBlockedGk = resolveExecutiveProposal(gkPropState, gkPropId, true);
  assert.equal(
    afterBlockedGk.players[sellerGk.id].clubId,
    sellerClubId,
    'Approval must be blocked when seller would be left without an eligible GK',
  );
  assert.equal(afterBlockedGk.clubs[userClubId].balance, balBeforeGk);
});

test('Stage 4.2 - 15. simulateMatch ignores stale starterIds/benchIds referencing transferred or youth players', () => {
  const state = createNewGameState('sao_paulo');
  const fx = state.fixtures.find(
    (f) => f.round === 1 && (f.homeClubId === state.userClubId || f.awayClubId === state.userClubId),
  )!;
  assert.ok(fx);

  const userClubId = state.userClubId;
  const otherClubId = Object.keys(state.clubs).find(
    (cid) => cid !== userClubId && cid !== fx.homeClubId && cid !== fx.awayClubId,
  )!;

  const transferredPlayer = Object.values(state.players).find(
    (p) => p.clubId === otherClubId && isSeniorSquadPlayer(p),
  )!;
  const youthPlayer = Object.values(state.players).find(
    (p) => p.clubId === userClubId && isYouthAcademyPlayer(p),
  )!;
  assert.ok(transferredPlayer && youthPlayer);

  // Inject stale transferred player into starterIds and youth player into starterIds & benchIds
  const tactics = state.clubs[userClubId].tactics;
  state.clubs[userClubId].tactics = {
    ...tactics,
    starterIds: [transferredPlayer.id, youthPlayer.id, ...tactics.starterIds.slice(2)],
    benchIds: [transferredPlayer.id, youthPlayer.id, ...tactics.benchIds.slice(2)],
  };

  const sim = simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: 999,
    includeFullReport: true,
  });
  assert.ok(sim.report);
  const side = fx.homeClubId === userClubId ? 'home' : 'away';
  const userReportPlayers = Object.values(sim.report!.players).filter((rp) => rp.team === side);
  assert.ok(
    !userReportPlayers.some((rp) => rp.playerId === transferredPlayer.id),
    'Transferred player must never be fielded from stale saved tactics',
  );
  assert.ok(
    !userReportPlayers.some((rp) => rp.playerId === youthPlayer.id),
    'Youth player must never be fielded from stale saved tactics',
  );
  assert.ok(userReportPlayers.length >= 11, 'Valid senior replacements should fill the squad');
});
