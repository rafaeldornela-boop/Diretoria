import test from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState, TOTAL_SEASON_ROUNDS } from '../seasonEngine';
import { applyPersonalLifeEvent, createPersonalLeaveRequest } from '../playerBehaviorEngine';
import { isSeniorSquadPlayer, isYouthAcademyPlayer } from '../worldPopulationEngine';
import {
  assertRequestedClubLoaded,
  buildClubBaseBundle,
  classifyLeaveRouting,
  classifyPersonalLifeEvent,
  classifyPlayerPool,
  createEmptyAccumulator,
  finalizeAccumulator,
  isLeaveLinkedToPersonalEvent,
  measureRoundBeforeAdvance,
  runCohortACareer,
  trackLeaveTransitions,
} from './runPersonalLifeValidation';

test('1. Cohort A marks fixtures without fabricating scorelines or MatchReports', () => {
  const bundle = buildClubBaseBundle('flamengo');
  const acc = createEmptyAccumulator();
  const finalState = runCohortACareer(bundle, 12345, 1, acc);

  assert.equal(finalState.totalRounds, TOTAL_SEASON_ROUNDS);
  assert.ok(finalState.fixtures.length > 0);
  for (const fx of finalState.fixtures) {
    if (fx.played) {
      assert.equal(fx.homeGoals, null, 'Cohort A must not fabricate homeGoals');
      assert.equal(fx.awayGoals, null, 'Cohort A must not fabricate awayGoals');
      assert.equal(fx.report, undefined, 'Cohort A must not fabricate MatchReport');
    }
  }
});

test('2. Youth and retired players are excluded from professional squad availability', () => {
  const base = createNewGameState('flamengo');
  const clubId = base.userClubId;
  const senior = Object.values(base.players).find(
    (p) => p.clubId === clubId && isSeniorSquadPlayer(p),
  )!;
  const youth = Object.values(base.players).find(
    (p) => p.clubId === clubId && isYouthAcademyPlayer(p),
  )!;
  assert.ok(senior && youth);

  assert.equal(classifyPlayerPool(senior), 'professional');
  assert.equal(classifyPlayerPool(youth), 'youth');

  const retired = { ...senior, id: 'retired_test', careerStatus: 'retired' as const };
  assert.equal(classifyPlayerPool(retired), 'retired');

  const makeInjury = (id: string, label: string) => ({
    id,
    family: 'muscular' as const,
    bodyArea: 'coxa_posterior',
    severity: 'incapacitating' as const,
    label,
    initialRounds: 2,
    roundsRemaining: 2,
    startedRound: 1,
    startedSeason: 1,
    unavailableForMatch: true,
    aggravationRisk: 25,
    isRecurrence: false,
  });

  const s = structuredClone(base);
  // Put one senior, one youth, and one retired player on injury
  s.players[senior.id] = {
    ...s.players[senior.id],
    activeInjury: makeInjury('inj_s', 'Lesão muscular'),
  };
  s.players[youth.id] = {
    ...s.players[youth.id],
    activeInjury: makeInjury('inj_y', 'Lesão base'),
  };
  s.players[retired.id] = {
    ...retired,
    activeInjury: makeInjury('inj_r', 'Lesão aposentado'),
  };

  const acc = createEmptyAccumulator();
  measureRoundBeforeAdvance(s, 1, 1, acc, new Map());

  assert.equal(acc.professionalAvailability.injuryPlayerMatchesMissed, 1);
  assert.equal(acc.youthAvailability.injuryPlayerMatchesMissed, 1);
  assert.equal(acc.professionalAvailability.totalUniquePlayerMatchesMissed, 1);
});

test('3. Leave linked to a personal event is counted as operational consequence, not a second category', () => {
  const base = createNewGameState('flamengo');
  base.currentRound = 5;
  const starterId = base.clubs[base.userClubId].tactics.starterIds[0];

  const evRes = applyPersonalLifeEvent(base, starterId, 'nascimento_filho', {
    round: 5,
    privacy: 'clube',
  });
  const reqRes = createPersonalLeaveRequest(evRes.state, starterId, {
    reason: 'nascimento_adocao',
    urgency: 'alta',
    requestedMatches: 2,
  });
  assert.equal(reqRes.created, true);

  const hist = evRes.state.players[starterId].behavior?.personalLife.eventHistory || [];
  const birthEvent = hist.find((e) => e.kind === 'nascimento_filho');
  assert.ok(birthEvent, 'Expected nascimento_filho event in player history');
  const events = [
    {
      playerId: starterId,
      record: birthEvent,
    },
  ];
  assert.equal(isLeaveLinkedToPersonalEvent(reqRes.request!, events), true);

  // Also works when player keeps reason confidential (motivo_pessoal_sigiloso)
  const confReq = { ...reqRes.request!, reason: 'motivo_pessoal_sigiloso' as const };
  assert.equal(isLeaveLinkedToPersonalEvent(confReq, events), true);

  // Unlinked request on another round
  const unlinkedReq = { ...reqRes.request!, requestedRound: 12 };
  assert.equal(isLeaveLinkedToPersonalEvent(unlinkedReq, events), false);
});

test('4. CEO routing distinguishes mandatory CEO decision from player preference and departmental routing', () => {
  const base = createNewGameState('flamengo');
  const starterId = base.clubs[base.userClubId].tactics.starterIds[0];

  const mandatoryRes = createPersonalLeaveRequest(base, starterId, {
    reason: 'falecimento_familiar',
    urgency: 'critica',
    requestedMatches: 2,
  });
  assert.equal(classifyLeaveRouting(mandatoryRes.request!), 'mandatory_ceo');

  const prefRes = createPersonalLeaveRequest(base, starterId, {
    reason: 'mudanca_emergencia',
    urgency: 'baixa',
    requestedMatches: 1,
    recipientOverride: 'ceo',
  });
  assert.equal(prefRes.request!.requiresCEODecision, false);
  assert.equal(classifyLeaveRouting(prefRes.request!), 'player_preference_ceo');

  const deptRes = createPersonalLeaveRequest(base, starterId, {
    reason: 'mudanca_emergencia',
    urgency: 'baixa',
    requestedMatches: 1,
    recipientOverride: 'treinador',
  });
  assert.equal(classifyLeaveRouting(deptRes.request!), 'departmental');

  const acc = createEmptyAccumulator();
  const stateWithPref = {
    ...prefRes.state,
    behaviorSystem: {
      ...prefRes.state.behaviorSystem!,
      leaveRequests: [prefRes.request!],
    },
  };
  trackLeaveTransitions(stateWithPref, acc, new Set(), new Set(), new Set());
  assert.equal(acc.leavesMandatoryCEO, 0);
  assert.equal(acc.leavesPlayerPreferenceCEO, 1);
  assert.equal(acc.leavesRoutedDepartmental, 0);
});

test('5. Round synchronization advances currentRound to TOTAL_SEASON_ROUNDS + 1 after season completion', () => {
  const bundle = buildClubBaseBundle('palmeiras');
  const acc = createEmptyAccumulator();
  const finalState = runCohortACareer(bundle, 54321, 1, acc);
  assert.equal(finalState.currentRound, TOTAL_SEASON_ROUNDS + 1);
  assert.equal(finalState.season, 1);
});

test('6. Legal classification separates sporting discipline, traffic infractions, and legal proceedings without silent exclusion', () => {
  assert.equal(classifyPersonalLifeEvent('flagra_festa'), 'sporting_disciplinary');
  assert.equal(classifyPersonalLifeEvent('conflito_publico'), 'sporting_disciplinary');
  assert.equal(classifyPersonalLifeEvent('problema_alcool_indisciplina'), 'sporting_disciplinary');
  assert.equal(classifyPersonalLifeEvent('infracao_transito'), 'traffic_infraction');
  assert.equal(classifyPersonalLifeEvent('ocorrencia_criminal'), 'legal_proceeding');
  assert.equal(classifyPersonalLifeEvent('agressao_violencia'), 'legal_proceeding');
  assert.equal(classifyPersonalLifeEvent('casamento'), 'common_personal');

  const acc = createEmptyAccumulator();
  acc.seasonsSimulated = 1;
  acc.trafficByStatus.investigacao = 1;
  acc.legalByStatus.suspeita = 1;
  acc.allLegalByStatus.investigacao = 1;
  acc.allLegalByStatus.suspeita = 1;
  const summary = finalizeAccumulator(acc);
  assert.equal(summary.allLegalAndTrafficByStatus.investigacao, 1);
  assert.equal(summary.allLegalAndTrafficByStatus.suspeita, 1);
});

test('7 & 8. Determinism, multi-season continuity, and strict club ID validation', () => {
  const badState = createNewGameState('sao-paulo');
  assert.throws(
    () => assertRequestedClubLoaded(badState, 'sao-paulo'),
    /Fallback silencioso bloqueado|divergente/i,
  );

  const bundle = buildClubBaseBundle('sao_paulo');
  assert.equal(bundle.clubId, 'sao_paulo');
  assert.equal(bundle.leagueId, 'br_a');

  const accA = createEmptyAccumulator();
  const accB = createEmptyAccumulator();
  const stateA = runCohortACareer(bundle, 202601, 2, accA);
  const stateB = runCohortACareer(bundle, 202601, 2, accB);

  assert.equal(stateA.season, 2);
  assert.equal(stateA.currentRound, TOTAL_SEASON_ROUNDS + 1);
  assert.deepEqual(finalizeAccumulator(accA), finalizeAccumulator(accB));

  const histA = Object.values(stateA.players).flatMap(
    (p) => p.behavior?.personalLife.eventHistory || [],
  );
  const histB = Object.values(stateB.players).flatMap(
    (p) => p.behavior?.personalLife.eventHistory || [],
  );
  assert.deepEqual(histA, histB);
});
