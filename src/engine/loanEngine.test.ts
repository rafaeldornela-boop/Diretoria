import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  startNextSeason,
} from './seasonEngine';
import {
  buildObligationCondition,
  convertLoanToPermanentTransfer,
  declineLoanBuyOption,
  describeLoanObligationProgress,
  evaluateLoanProposal,
  executeLoanAgreement,
  exerciseLoanBuyOption,
  getDefaultLoanOfferTerms,
  migrateLoanSystemState,
  processRoundLoanUpdates,
  processSeasonEndLoans,
  returnLoanedPlayerToOrigin,
} from './loanEngine';
import { computeClubEffectiveWeeklyWages } from './footballEcosystemEngine';
import { adjustNegotiationRelationship } from './negotiationEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';
import { MIN_PROFESSIONAL_SQUAD_SIZE } from './squadMinimumRule';
import type { GameState, LoanOfferTerms, Player } from '../types/game';

function ensureClubCanLoanOut(state: GameState, clubId: string, tag: string): GameState {
  const squad = Object.values(state.players).filter(
    (p) => p.clubId === clubId && isSeniorSquadPlayer(p),
  );
  if (squad.length > MIN_PROFESSIONAL_SQUAD_SIZE) return state;
  const template = squad.find((p) => p.position !== 'GOL') || squad[0];
  const nextPlayers = { ...state.players };
  let idx = 0;
  while (squad.length + idx <= MIN_PROFESSIONAL_SQUAD_SIZE) {
    const id = `loan_fixture_depth_${tag}_${clubId}_${idx}`;
    nextPlayers[id] = {
      ...template,
      id,
      name: `Reserva ${idx + 1}`,
      clubId,
      activeLoan: null,
      activeInjury: null,
      isTransferListed: false,
      overall: Math.max(50, template.overall - 8),
    };
    idx += 1;
  }
  return { ...state, players: nextPlayers };
}

function pickBorrowableExternalPlayer(state: GameState): Player {
  const userClubId = state.userClubId;
  const candidates = Object.values(state.players)
    .filter((p) => {
      if (!isSeniorSquadPlayer(p) || !p.clubId || p.clubId === userClubId || p.activeLoan) return false;
      if (p.position === 'GOL') return false;
      const club = state.clubs[p.clubId];
      if (!club || club.leagueId === 'conmebol_ext') return false;
      const clubSquadCount = Object.values(state.players).filter(
        (x) => x.clubId === club.id && isSeniorSquadPlayer(x),
      ).length;
      return clubSquadCount >= 20 && p.contractYears >= 2 && p.age <= 26 && p.overall < club.reputation;
    })
    .sort((a, b) => a.marketValue - b.marketValue);
  assert.ok(candidates.length > 0, 'Expected at least one borrowable external senior player');
  return candidates[0];
}

function makeFreshRichState(seed = 3030): GameState {
  const base = createNewGameState('flamengo', undefined, { worldSeed: seed });
  return {
    ...base,
    clubs: {
      ...base.clubs,
      flamengo: {
        ...base.clubs.flamengo,
        balance: 250_000_000,
        transferBudget: 140_000_000,
      },
    },
  };
}

test('1. Empréstimo simples: taxa, divisão salarial, integridade de elenco e retorno automático', () => {
  const rawState = makeFreshRichState(3001);
  const target = pickBorrowableExternalPlayer(rawState);
  const originClubId = target.clubId!;
  const state = ensureClubCanLoanOut(rawState, originClubId, 't1');
  const userClubId = state.userClubId;
  const loanFee = 250_000;
  const wageSharePct = 0.7;

  const balanceBeforeUser = state.clubs[userClubId].balance;
  const balanceBeforeOrigin = state.clubs[originClubId].balance;
  const wagesBeforeUser = computeClubEffectiveWeeklyWages(userClubId, state.players).totalWeeklyWages;
  const wagesBeforeOrigin = computeClubEffectiveWeeklyWages(originClubId, state.players).totalWeeklyWages;

  const terms: LoanOfferTerms = {
    type: 'simples',
    durationSeasons: 1,
    loanFee,
    wageSharePct,
    buyFee: 0,
    buyInstallmentSeasons: 1,
    sellOnPct: 0,
  };

  const exec = executeLoanAgreement({
    state,
    playerId: target.id,
    targetClubId: userClubId,
    terms,
  });
  assert.equal(exec.ok, true, exec.message);

  const loaned = exec.state.players[target.id];
  assert.equal(loaned.clubId, userClubId, 'Player must join destination club squad');
  assert.ok(loaned.activeLoan, 'activeLoan must be set');
  assert.equal(loaned.activeLoan.type, 'simples');
  assert.equal(loaned.activeLoan.originClubId, originClubId);
  assert.equal(loaned.activeLoan.loanClubId, userClubId);
  assert.equal(loaned.activeLoan.endSeason, state.season);

  // Squad uniqueness: must NOT appear in origin squad or origin lineup
  const originSquadIds = Object.values(exec.state.players)
    .filter((p) => p.clubId === originClubId && isSeniorSquadPlayer(p))
    .map((p) => p.id);
  assert.ok(!originSquadIds.includes(target.id), 'Loaned player must not remain in origin squad');
  assert.ok(!exec.state.clubs[originClubId].tactics.starterIds.includes(target.id));
  assert.ok(!exec.state.clubs[originClubId].tactics.benchIds.includes(target.id));

  // Finances: loan fee settled under 'Taxa de Empréstimo'
  assert.equal(exec.state.clubs[userClubId].balance, balanceBeforeUser - loanFee);
  assert.equal(exec.state.clubs[originClubId].balance, balanceBeforeOrigin + loanFee);
  const feeRecord = exec.state.finances.find((f) => f.category === 'Taxa de Empréstimo');
  assert.ok(feeRecord, 'Expected Taxa de Empréstimo financial record');
  assert.equal(feeRecord.amount, -loanFee);

  // Wage split reflected accurately on BOTH clubs
  const wagesAfterUser = computeClubEffectiveWeeklyWages(userClubId, exec.state.players);
  const wagesAfterOrigin = computeClubEffectiveWeeklyWages(originClubId, exec.state.players);
  const destShare = Math.round(target.wage * wageSharePct);
  const originResidual = Math.round(target.wage * (1 - wageSharePct));
  assert.equal(wagesAfterUser.totalWeeklyWages, wagesBeforeUser + destShare);
  assert.equal(wagesAfterOrigin.totalWeeklyWages, wagesBeforeOrigin - target.wage + originResidual);

  // Season end automatic return
  const afterSeasonEnd = processSeasonEndLoans(exec.state, {
    finishedSeason: state.season,
    nextSeason: state.season + 1,
    relegatedClubIds: new Set(),
  });
  const returned = afterSeasonEnd.players[target.id];
  assert.equal(returned.clubId, originClubId, 'Player must return to origin club automatically');
  assert.equal(returned.activeLoan, null, 'activeLoan must be cleared after return');
  assert.equal(returned.loanHistory?.length, 1);
  assert.equal(returned.loanHistory![0].outcome, 'retornou');
  assert.equal(returned.loanHistory![0].finalFeePaid, 0);

  // Wages restored to 100% on origin club
  const wagesRestoredUser = computeClubEffectiveWeeklyWages(userClubId, afterSeasonEnd.players).totalWeeklyWages;
  const wagesRestoredOrigin = computeClubEffectiveWeeklyWages(originClubId, afterSeasonEnd.players).totalWeeklyWages;
  assert.equal(wagesRestoredUser, wagesBeforeUser);
  assert.equal(wagesRestoredOrigin, wagesBeforeOrigin);
});

test('2. Empréstimo com opção de compra: sem débito antecipado, exercício converte em definitivo com parcelas e revenda', () => {
  const rawState = makeFreshRichState(3002);
  const target = pickBorrowableExternalPlayer(rawState);
  const originClubId = target.clubId!;
  const state = ensureClubCanLoanOut(rawState, originClubId, 't2');
  const userClubId = state.userClubId;
  const loanFee = 300_000;
  const buyFee = 9_000_000;

  const balanceStart = state.clubs[userClubId].balance;
  const budgetStart = state.clubs[userClubId].transferBudget;

  const exec = executeLoanAgreement({
    state,
    playerId: target.id,
    targetClubId: userClubId,
    terms: {
      type: 'opcao_compra',
      durationSeasons: 1,
      loanFee,
      wageSharePct: 0.8,
      buyFee,
      buyInstallmentSeasons: 3,
      sellOnPct: 15,
      optionDeadlineRound: 30,
    },
  });
  assert.equal(exec.ok, true);

  // CRITICAL: buyFee must NOT be billed on loan start!
  assert.equal(exec.state.clubs[userClubId].balance, balanceStart - loanFee);
  assert.equal(exec.state.clubs[userClubId].transferBudget, budgetStart - loanFee);
  assert.equal(
    exec.state.negotiations?.installments.filter((i) => i.playerId === target.id).length ?? 0,
    0,
    'No installments should exist before buy option is exercised',
  );

  // Exercise buy option before deadline
  const exercised = exerciseLoanBuyOption(exec.state, target.id);
  assert.equal(exercised.ok, true, exercised.message);

  const bought = exercised.state.players[target.id];
  assert.equal(bought.clubId, userClubId);
  assert.equal(bought.activeLoan, null);
  assert.equal(bought.loanHistory?.length, 1);
  assert.equal(bought.loanHistory![0].outcome, 'comprado_opcao');
  assert.equal(bought.loanHistory![0].finalFeePaid, buyFee);

  // Upfront 1/3 deducted now, remaining 2/3 scheduled in installments, sell-on registered
  const upfront = Math.round(buyFee / 3);
  assert.equal(exercised.state.clubs[userClubId].balance, balanceStart - loanFee - upfront);
  const inst = exercised.state.negotiations?.installments.find((i) => i.playerId === target.id);
  assert.ok(inst, 'Installment schedule must be created on 3x option conversion');
  assert.equal(inst.remainingAmount, buyFee - upfront);
  assert.equal(inst.seasonsRemaining, 2);

  const sellOn = exercised.state.negotiations?.sellOnClauses.find(
    (s) => s.playerId === target.id && s.beneficiaryClubId === originClubId,
  );
  assert.ok(sellOn, 'Sell-on clause must be registered on option conversion');
  assert.equal(sellOn.percentage, 15);

  // Duplicate conversion attempt must be blocked strictly
  const secondTry = exerciseLoanBuyOption(exercised.state, target.id);
  assert.equal(secondTry.ok, false);
  assert.equal(secondTry.state.clubs[userClubId].balance, exercised.state.clubs[userClubId].balance);
});

test('3. Empréstimo com opção de compra recusada ou expirada retorna sem cobrar valor de compra', () => {
  const rawState = makeFreshRichState(3003);
  const target = pickBorrowableExternalPlayer(rawState);
  const originClubId = target.clubId!;
  const state = ensureClubCanLoanOut(rawState, originClubId, 't3');
  const userClubId = state.userClubId;

  const exec = executeLoanAgreement({
    state,
    playerId: target.id,
    targetClubId: userClubId,
    terms: {
      type: 'opcao_compra',
      durationSeasons: 1,
      loanFee: 100_000,
      wageSharePct: 0.75,
      buyFee: 6_000_000,
      buyInstallmentSeasons: 1,
      sellOnPct: 0,
      optionDeadlineRound: 10,
    },
  });
  assert.equal(exec.ok, true);

  // Branch A: User declines option explicitly
  const declined = declineLoanBuyOption(exec.state, target.id);
  assert.equal(declined.ok, true);
  assert.equal(declined.state.players[target.id].activeLoan?.optionDecision, 'recusada');
  const tryAfterDecline = exerciseLoanBuyOption(declined.state, target.id);
  assert.equal(tryAfterDecline.ok, false, 'Cannot exercise after declining');

  const balanceBeforeReturn = declined.state.clubs[userClubId].balance;
  const afterEnd = processSeasonEndLoans(declined.state, {
    finishedSeason: state.season,
    nextSeason: state.season + 1,
    relegatedClubIds: new Set(),
  });
  assert.equal(afterEnd.players[target.id].clubId, originClubId);
  assert.equal(afterEnd.players[target.id].activeLoan, null);
  assert.equal(afterEnd.clubs[userClubId].balance, balanceBeforeReturn, 'Buy fee must never be charged on decline');

  // Branch B: Option deadline passes without action
  const pastDeadlineState: GameState = {
    ...exec.state,
    currentRound: 12,
  };
  const afterRound11 = processRoundLoanUpdates(pastDeadlineState, 11);
  assert.equal(afterRound11.players[target.id].activeLoan?.optionDecision, 'expirada');
  const tryLate = exerciseLoanBuyOption(afterRound11, target.id);
  assert.equal(tryLate.ok, false, 'Cannot exercise option after deadline expires');
});

test('4. Empréstimo com obrigação de compra (jogos): ativa e converte estritamente uma vez', () => {
  const rawState = makeFreshRichState(3004);
  const target = pickBorrowableExternalPlayer(rawState);
  const state = ensureClubCanLoanOut(rawState, target.clubId!, 't4');
  const userClubId = state.userClubId;
  const buyFee = 5_000_000;

  const exec = executeLoanAgreement({
    state,
    playerId: target.id,
    targetClubId: userClubId,
    terms: {
      type: 'obrigacao_compra',
      durationSeasons: 1,
      loanFee: 200_000,
      wageSharePct: 0.75,
      buyFee,
      buyInstallmentSeasons: 1,
      sellOnPct: 10,
      obligationConditionType: 'jogos',
      obligationTargetValue: 6,
    },
  });
  assert.equal(exec.ok, true);
  const balanceAfterLoanStart = exec.state.clubs[userClubId].balance;

  // Simulate 3 matches played: below threshold (6), must NOT trigger yet
  const mid1: GameState = {
    ...exec.state,
    players: {
      ...exec.state.players,
      [target.id]: {
        ...exec.state.players[target.id],
        seasonStats: {
          ...exec.state.players[target.id].seasonStats,
          matches: exec.state.players[target.id].seasonStats.matches + 3,
          goals: exec.state.players[target.id].seasonStats.goals + 2,
          assists: exec.state.players[target.id].seasonStats.assists + 1,
        },
      },
    },
  };
  const afterMid1 = processRoundLoanUpdates(mid1, 4);
  assert.ok(afterMid1.players[target.id].activeLoan, 'Obligation must not trigger at 3/6 matches');
  assert.equal(afterMid1.players[target.id].activeLoan?.matchesPlayed, 3);
  assert.equal(afterMid1.players[target.id].activeLoan?.goalsDuringLoan, 2);
  assert.equal(afterMid1.players[target.id].activeLoan?.assistsDuringLoan, 1);
  assert.equal(afterMid1.clubs[userClubId].balance, balanceAfterLoanStart);

  // Reach 6 matches played: obligation MUST activate & convert once!
  const mid2: GameState = {
    ...afterMid1,
    players: {
      ...afterMid1.players,
      [target.id]: {
        ...afterMid1.players[target.id],
        seasonStats: {
          ...afterMid1.players[target.id].seasonStats,
          matches: afterMid1.players[target.id].seasonStats.matches + 3,
        },
      },
    },
  };
  const afterTrigger = processRoundLoanUpdates(mid2, 8);
  const converted = afterTrigger.players[target.id];
  assert.equal(converted.clubId, userClubId);
  assert.equal(converted.activeLoan, null, 'activeLoan must clear after mandatory conversion');
  assert.equal(converted.loanHistory?.length, 1);
  assert.equal(converted.loanHistory![0].outcome, 'comprado_obrigacao');
  assert.equal(converted.loanHistory![0].matchesPlayed, 6);
  assert.equal(converted.loanHistory![0].goals, 2);
  assert.equal(afterTrigger.clubs[userClubId].balance, balanceAfterLoanStart - buyFee);

  // Re-running round updates AND season-end processing must NEVER charge or duplicate again!
  const afterRepeatRound = processRoundLoanUpdates(afterTrigger, 9);
  const afterSeasonEnd = processSeasonEndLoans(afterRepeatRound, {
    finishedSeason: state.season,
    nextSeason: state.season + 1,
    relegatedClubIds: new Set(),
  });
  assert.equal(afterSeasonEnd.clubs[userClubId].balance, balanceAfterLoanStart - buyFee);
  assert.equal(afterSeasonEnd.players[target.id].loanHistory?.length, 1);
});

test('5. Empréstimo com obrigação de compra (participacao_pct e permanencia_divisao): ativa vs não ativa', () => {
  // Case A: permanencia_divisao NOT met (relegated) -> returns without purchase
  const rawStateA = makeFreshRichState(3005);
  const targetA = pickBorrowableExternalPlayer(rawStateA);
  const originA = targetA.clubId!;
  const stateA = ensureClubCanLoanOut(rawStateA, originA, 't5');
  const execA = executeLoanAgreement({
    state: stateA,
    playerId: targetA.id,
    targetClubId: stateA.userClubId,
    terms: {
      type: 'obrigacao_compra',
      durationSeasons: 1,
      loanFee: 100_000,
      wageSharePct: 0.7,
      buyFee: 4_000_000,
      buyInstallmentSeasons: 1,
      sellOnPct: 0,
      obligationConditionType: 'permanencia_divisao',
      obligationTargetValue: 1,
    },
  });
  assert.equal(execA.ok, true);
  const balA = execA.state.clubs[stateA.userClubId].balance;
  const endRelegated = processSeasonEndLoans(execA.state, {
    finishedSeason: stateA.season,
    nextSeason: stateA.season + 1,
    relegatedClubIds: new Set([stateA.userClubId]),
  });
  assert.equal(endRelegated.players[targetA.id].clubId, originA);
  assert.equal(endRelegated.clubs[stateA.userClubId].balance, balA, 'Relegated club must NOT trigger obligation');

  // Case B: permanencia_divisao MET (stayed up) -> converts permanently
  const endStayedUp = processSeasonEndLoans(execA.state, {
    finishedSeason: stateA.season,
    nextSeason: stateA.season + 1,
    relegatedClubIds: new Set(),
  });
  assert.equal(endStayedUp.players[targetA.id].clubId, stateA.userClubId);
  assert.equal(endStayedUp.players[targetA.id].activeLoan, null);
  assert.equal(endStayedUp.clubs[stateA.userClubId].balance, balA - 4_000_000);

  // Case C: participacao_pct MET (60% >= 55%) -> converts permanently
  const execC = executeLoanAgreement({
    state: stateA,
    playerId: targetA.id,
    targetClubId: stateA.userClubId,
    terms: {
      type: 'obrigacao_compra',
      durationSeasons: 1,
      loanFee: 0,
      wageSharePct: 0.7,
      buyFee: 3_500_000,
      buyInstallmentSeasons: 1,
      sellOnPct: 0,
      obligationConditionType: 'participacao_pct',
      obligationTargetValue: 55,
    },
  });
  const withParticipation: GameState = {
    ...execC.state,
    players: {
      ...execC.state.players,
      [targetA.id]: {
        ...execC.state.players[targetA.id],
        activeLoan: {
          ...execC.state.players[targetA.id].activeLoan!,
          matchesPlayed: 12,
          teamMatchesSinceStart: 20, // 60% >= 55%
        },
      },
    },
  };
  const prog = describeLoanObligationProgress(withParticipation.players[targetA.id].activeLoan!);
  assert.equal(prog.met, true);
  const endPct = processSeasonEndLoans(withParticipation, {
    finishedSeason: stateA.season,
    nextSeason: stateA.season + 1,
    relegatedClubIds: new Set(),
  });
  assert.equal(endPct.players[targetA.id].clubId, stateA.userClubId);
  assert.equal(endPct.players[targetA.id].loanHistory?.[0].outcome, 'comprado_obrigacao');
});

test('6. Avaliação de proposta: respeita vínculo contratual e relacionamento entre clubes (sem expor notas)', () => {
  const rawState = makeFreshRichState(3006);
  const target = pickBorrowableExternalPlayer(rawState);
  const originClubId = target.clubId!;
  const state = ensureClubCanLoanOut(rawState, originClubId, 't6');

  // Contract violation: 2-season loan on 1-year contract must be rejected
  const shortContractState: GameState = {
    ...state,
    players: {
      ...state.players,
      [target.id]: {
        ...target,
        contractYears: 1,
      },
    },
  };
  const contractEval = evaluateLoanProposal({
    state: shortContractState,
    playerId: target.id,
    targetClubId: state.userClubId,
    direction: 'in',
    terms: {
      type: 'simples',
      durationSeasons: 2,
      loanFee: 200_000,
      wageSharePct: 0.8,
      buyFee: 0,
      buyInstallmentSeasons: 1,
      sellOnPct: 0,
    },
  });
  assert.equal(contractEval.accepted, false);
  assert.match(contractEval.reason, /Vínculo atual/i);

  // Club relationship influence: friendly club demands lower buyFee than hostile club
  const friendlyState = adjustNegotiationRelationship(state, 'club', originClubId, 38);
  const hostileState = adjustNegotiationRelationship(state, 'club', originClubId, -38);

  const lowballTerms = {
    ...getDefaultLoanOfferTerms(state, target, 'in', 'opcao_compra'),
    loanFee: 0,
    buyFee: Math.round(target.marketValue * 0.75),
    wageSharePct: 0.85,
  };
  const friendlyEval = evaluateLoanProposal({
    state: friendlyState,
    playerId: target.id,
    targetClubId: state.userClubId,
    direction: 'in',
    terms: lowballTerms,
  });
  const hostileEval = evaluateLoanProposal({
    state: hostileState,
    playerId: target.id,
    targetClubId: state.userClubId,
    direction: 'in',
    terms: lowballTerms,
  });

  assert.equal(friendlyEval.relationshipLabel, 'Excelente');
  assert.equal(hostileEval.relationshipLabel, 'Ruim');
  assert.ok(hostileEval.counterTerms, 'Hostile club must reject or demand higher terms');
  if (friendlyEval.accepted) {
    assert.equal(hostileEval.accepted, false, 'Hostile club should not accept terms accepted by friendly club');
    assert.ok(
      (hostileEval.counterTerms!.buyFee ?? 0) > lowballTerms.buyFee,
      `Hostile club (${hostileEval.counterTerms!.buyFee}) should demand higher buy fee than accepted offer (${lowballTerms.buyFee})`,
    );
  } else {
    assert.ok(friendlyEval.counterTerms);
    assert.ok(
      (hostileEval.counterTerms!.buyFee ?? 0) > (friendlyEval.counterTerms!.buyFee ?? 0),
      `Hostile club (${hostileEval.counterTerms!.buyFee}) should demand higher buy fee than friendly club (${friendlyEval.counterTerms!.buyFee})`,
    );
  }
});

test('7. Avanço real de calendário, transição de temporada (2 temporadas) e evolução preservada', () => {
  const rawState = makeFreshRichState(3007);
  const target = pickBorrowableExternalPlayer(rawState);
  const originClubId = target.clubId!;
  const state = ensureClubCanLoanOut(rawState, originClubId, 't7');
  const ageAtStart = target.age;

  const exec = executeLoanAgreement({
    state,
    playerId: target.id,
    targetClubId: state.userClubId,
    terms: {
      type: 'simples',
      durationSeasons: 2,
      loanFee: 100_000,
      wageSharePct: 0.7,
      buyFee: 0,
      buyInstallmentSeasons: 1,
      sellOnPct: 0,
    },
  });
  assert.equal(exec.ok, true);

  // Advance several real calendar rounds
  let cur = exec.state;
  for (let i = 0; i < 6; i++) {
    cur = advanceRoundAndSimulateOthers(cur);
  }
  assert.ok(cur.players[target.id].activeLoan, '2-season loan must stay active during season 1');

  // Transition into Season 2 via startNextSeason: 2-season loan must persist & player ages +1
  const s2 = startNextSeason(cur);
  const pS2 = s2.players[target.id];
  assert.equal(pS2.age, ageAtStart + 1, 'Loaned player must age normally across seasons');
  assert.equal(pS2.clubId, s2.userClubId, '2-season loan must keep player at destination in season 2');
  assert.ok(pS2.activeLoan, 'activeLoan must persist into season 2');
  assert.equal(pS2.activeLoan.lastSeasonMatchesSnapshot, 0, 'Season 2 snapshot must reset cleanly');

  // Transition into Season 3 via startNextSeason: loan ends and player returns automatically
  const s3 = startNextSeason(s2);
  const pS3 = s3.players[target.id];
  assert.equal(pS3.clubId, originClubId, 'Player must return to origin after 2-season loan ends');
  assert.equal(pS3.activeLoan, null);
  assert.equal(pS3.loanHistory?.length, 1);
});

test('8. Persistência de save, migração retroativa e prevenção de eventos duplicados', () => {
  const rawState = makeFreshRichState(3008);
  const target = pickBorrowableExternalPlayer(rawState);
  const originClubId = target.clubId!;
  const state = ensureClubCanLoanOut(rawState, originClubId, 't8');

  // Simulate legacy Etapa 1/2 save with minimal PlayerLoanState fields
  const legacySave: GameState = {
    ...state,
    players: {
      ...state.players,
      [target.id]: {
        ...target,
        clubId: state.userClubId,
        activeLoan: {
          originClubId,
          originClubName: state.clubs[originClubId].name,
          loanClubId: state.userClubId,
          loanClubName: state.clubs[state.userClubId].name,
          startSeason: state.season,
          endSeason: state.season,
          wageSharePct: 0.65,
        },
      },
    },
  };

  // Serialize/deserialize as IndexedDB/localStorage save would
  const roundTripped = JSON.parse(JSON.stringify(legacySave)) as GameState;
  const migrated = migrateLoanSystemState(roundTripped);
  const migratedLoan = migrated.players[target.id].activeLoan;
  assert.ok(migratedLoan, 'Legacy activeLoan must survive migration');
  assert.equal(migratedLoan.type, 'simples');
  assert.ok(migratedLoan.id, 'Legacy activeLoan must gain stable id');
  assert.equal(migratedLoan.status, 'ativo');

  // Return once, then attempt duplicate return & duplicate conversion
  const ret1 = returnLoanedPlayerToOrigin({ state: migrated, playerId: target.id });
  assert.equal(ret1.ok, true);
  assert.equal(ret1.state.players[target.id].loanHistory?.length, 1);

  const ret2 = returnLoanedPlayerToOrigin({ state: ret1.state, playerId: target.id });
  assert.equal(ret2.ok, false, 'Duplicate return must be rejected');

  // Force re-attaching the exact same loan id after save tampering -> processedLoanEventIds must still block!
  const tampered: GameState = {
    ...ret1.state,
    players: {
      ...ret1.state.players,
      [target.id]: {
        ...ret1.state.players[target.id],
        clubId: state.userClubId,
        activeLoan: migratedLoan,
      },
    },
  };
  const retTampered = returnLoanedPlayerToOrigin({ state: tampered, playerId: target.id });
  assert.equal(retTampered.ok, false, 'Idempotency key must prevent duplicate loan return');

  // Similarly test convertLoanToPermanentTransfer idempotency
  const convExec = executeLoanAgreement({
    state,
    playerId: target.id,
    targetClubId: state.userClubId,
    terms: {
      type: 'opcao_compra',
      durationSeasons: 1,
      loanFee: 0,
      wageSharePct: 0.7,
      buyFee: 2_000_000,
      buyInstallmentSeasons: 1,
      sellOnPct: 0,
      optionDeadlineRound: 30,
    },
  });
  const savedLoan = convExec.state.players[target.id].activeLoan!;
  const conv1 = convertLoanToPermanentTransfer({
    state: convExec.state,
    playerId: target.id,
    trigger: 'opcao',
  });
  assert.equal(conv1.ok, true);
  const tamperedConv: GameState = {
    ...conv1.state,
    players: {
      ...conv1.state.players,
      [target.id]: {
        ...conv1.state.players[target.id],
        activeLoan: savedLoan,
      },
    },
  };
  const conv2 = convertLoanToPermanentTransfer({
    state: tamperedConv,
    playerId: target.id,
    trigger: 'opcao',
  });
  assert.equal(conv2.ok, false, 'Idempotency key must prevent duplicate loan conversion');
  assert.equal(conv2.state.clubs[state.userClubId].balance, conv1.state.clubs[state.userClubId].balance);
});

test('10. Tolerâncias proporcionais em empréstimos: valores baixos, médios e altos respeitam relação hostil vs favorável', () => {
  const initial = makeFreshRichState();
  const target = pickBorrowableExternalPlayer(initial);
  const originClubId = target.clubId!;
  const base = ensureClubCanLoanOut(initial, originClubId, 't10');

  for (const mv of [150_000, 1_500_000, 12_000_000]) {
    const sized: GameState = {
      ...base,
      clubs: {
        ...base.clubs,
        [base.userClubId]: {
          ...base.clubs[base.userClubId],
          balance: Math.max(base.clubs[base.userClubId].balance, mv * 4),
          transferBudget: Math.max(base.clubs[base.userClubId].transferBudget, mv * 4),
        },
      },
      players: {
        ...base.players,
        [target.id]: {
          ...target,
          marketValue: mv,
          contractYears: 3,
          isTransferListed: false,
        },
      },
    };
    const friendlyState = adjustNegotiationRelationship(sized, 'club', originClubId, 38);
    const hostileState = adjustNegotiationRelationship(sized, 'club', originClubId, -38);
    const lowballTerms = {
      ...getDefaultLoanOfferTerms(sized, sized.players[target.id], 'in', 'opcao_compra'),
      loanFee: 0,
      buyFee: Math.round(mv * 0.75),
      wageSharePct: 0.85,
    };

    const friendlyEval = evaluateLoanProposal({
      state: friendlyState,
      playerId: target.id,
      targetClubId: sized.userClubId,
      direction: 'in',
      terms: lowballTerms,
    });
    const hostileEval = evaluateLoanProposal({
      state: hostileState,
      playerId: target.id,
      targetClubId: sized.userClubId,
      direction: 'in',
      terms: lowballTerms,
    });

    assert.equal(hostileEval.accepted, false, `Hostile club must reject 75% lowball for marketValue=${mv}`);
    assert.ok(hostileEval.counterTerms, `Hostile club must counter for marketValue=${mv}`);
    if (friendlyEval.accepted) {
      assert.ok((hostileEval.counterTerms!.buyFee ?? 0) > lowballTerms.buyFee);
    } else {
      assert.ok(
        (hostileEval.counterTerms!.buyFee ?? 0) > (friendlyEval.counterTerms!.buyFee ?? 0),
        `Hostile buyFee must exceed friendly buyFee for marketValue=${mv}`,
      );
    }
  }
});
