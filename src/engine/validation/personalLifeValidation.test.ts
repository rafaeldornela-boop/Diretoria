import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  startNextSeason,
  TOTAL_SEASON_ROUNDS,
} from '../seasonEngine';
import {
  applyPersonalLifeEvent,
  createPersonalLeaveRequest,
  isPlayerOnLeaveRequestCooldown,
  resolvePersonalLeaveRequest,
} from '../playerBehaviorEngine';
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

test('1 & 2. Cohort A runs WITHOUT matches or fictitious participations and causes zero match-dependent contamination', () => {
  const bundle = buildClubBaseBundle('flamengo');
  const beforePlayers = structuredClone(bundle.baseState.players);
  const acc = createEmptyAccumulator();
  const finalState = runCohortACareer(bundle, 12345, 1, acc);

  assert.equal(finalState.totalRounds, TOTAL_SEASON_ROUNDS);
  assert.equal(finalState.fixtures.length, 0, 'Cohort A must never create or simulate fixtures');
  assert.equal(finalState.lastMatchResult, null, 'Cohort A must never fabricate lastMatchResult');
  assert.equal(acc.totalMatchesPlayedByClub, 0, 'Cohort A must record zero matches played');
  assert.equal(
    finalizeAccumulator(acc).avgMatchesPlayedPerSeason,
    0,
    'avgMatchesPlayedPerSeason must be 0 in isolated Cohort A',
  );

  // Verify NO player accumulated bench streaks, opportunity/fairness changes, or early-sub friction
  for (const [id, pAfter] of Object.entries(finalState.players)) {
    const pBefore = beforePlayers[id];
    if (!pBefore || !isSeniorSquadPlayer(pBefore)) continue;
    const relBefore = pBefore.behavior?.coachRelation;
    const relAfter = pAfter.behavior?.coachRelation;
    if (!relBefore || !relAfter) continue;
    assert.equal(
      relAfter.consecutiveBenchRounds,
      relBefore.consecutiveBenchRounds,
      `Senior player ${pBefore.name} must not accumulate consecutiveBenchRounds without matches`,
    );
    assert.equal(
      relAfter.opportunitySatisfaction,
      relBefore.opportunitySatisfaction,
      `Senior player ${pBefore.name} must not change opportunitySatisfaction without matches`,
    );
    assert.equal(
      relAfter.fairnessPerception,
      relBefore.fairnessPerception,
      `Senior player ${pBefore.name} must not change fairnessPerception without matches`,
    );
    assert.equal(
      relAfter.subbedEarlyFriction,
      relBefore.subbedEarlyFriction,
      `Senior player ${pBefore.name} must not change subbedEarlyFriction without matches`,
    );
  }
});

test('2b. Active minutes promise receives zero progress when Cohort A runs advanceBehavioralRound without matches', () => {
  const bundle = buildClubBaseBundle('flamengo');
  const starterId = bundle.baseState.clubs[bundle.baseState.userClubId].tactics.starterIds[0];
  const modded = structuredClone(bundle);
  const p = modded.baseState.players[starterId];
  p.behavior = {
    ...p.behavior!,
    activePromises: [
      {
        id: 'prom_minutes_test',
        kind: 'mais_minutos',
        description: 'Dar minutos ao atleta nas próximas rodadas',
        madeSeason: 1,
        madeRound: 1,
        deadlineSeason: 2,
        deadlineRound: 10,
        targetMatches: 3,
        progressMatches: 0,
        status: 'ativa',
      },
    ],
  };
  const acc = createEmptyAccumulator();
  const after = runCohortACareer(modded, 777, 1, acc);
  const prom = after.players[starterId].behavior?.activePromises.find(
    (pr) => pr.id === 'prom_minutes_test',
  );
  assert.ok(prom);
  assert.equal(prom.progressMatches, 0, 'Minutes promise must not advance without played matches');
  assert.equal(prom.status, 'ativa', 'Minutes promise must remain active when deadline not reached');
});

test('3. Cohort A temporal sequence (currentRound = completedRound + 1) matches advanceRoundAndSimulateOthers()', () => {
  const bundle = buildClubBaseBundle('palmeiras');
  const observedCohortA: Array<{ completedRound: number; stateCurrentRound: number }> = [];
  const acc = createEmptyAccumulator();
  const cohortAState = runCohortACareer(bundle, 54321, 1, acc, (info) => {
    observedCohortA.push({
      completedRound: info.completedRound,
      stateCurrentRound: info.stateCurrentRound,
    });
  });

  assert.equal(observedCohortA.length, TOTAL_SEASON_ROUNDS);
  for (let r = 1; r <= TOTAL_SEASON_ROUNDS; r++) {
    assert.equal(observedCohortA[r - 1].completedRound, r);
    assert.equal(
      observedCohortA[r - 1].stateCurrentRound,
      r + 1,
      `During advanceBehavioralRound(r=${r}), state.currentRound must be ${r + 1}`,
    );
  }

  // Compare post-round currentRound against real advanceRoundAndSimulateOthers()
  let realState = createNewGameState('palmeiras');
  for (let r = 1; r <= 3; r++) {
    realState = advanceRoundAndSimulateOthers(realState);
    assert.equal(realState.currentRound, r + 1);
    assert.equal(observedCohortA[r - 1].stateCurrentRound, realState.currentRound);
  }
  assert.equal(cohortAState.currentRound, TOTAL_SEASON_ROUNDS + 1);
});

test('4. Cooldowns and leaves respect round and season transitions', () => {
  const base = createNewGameState('flamengo');
  const starterId = base.clubs[base.userClubId].tactics.starterIds[0];

  const s1 = structuredClone(base);
  s1.season = 1;
  s1.totalRounds = TOTAL_SEASON_ROUNDS;
  s1.currentRound = TOTAL_SEASON_ROUNDS;
  const req = createPersonalLeaveRequest(s1, starterId, {
    reason: 'nascimento_adocao',
    urgency: 'alta',
    requestedMatches: 2,
    startRound: TOTAL_SEASON_ROUNDS,
  });
  assert.equal(req.created, true);

  const s2 = { ...req.state, season: 2, currentRound: 11, totalRounds: TOTAL_SEASON_ROUNDS };
  assert.equal(isPlayerOnLeaveRequestCooldown(s2, starterId, 11), true);
  assert.equal(isPlayerOnLeaveRequestCooldown(s2, starterId, 12), false);

  const approved = resolvePersonalLeaveRequest(req.state, req.request!.id, {
    action: 'aprovar',
    decidedBy: req.request!.recipient,
  });
  assert.equal(approved.resolved, true);
  const leave = approved.state.players[starterId].behavior?.personalLife.activeLeave;
  assert.equal(leave?.startedSeason, 1);
  assert.equal(leave?.startedRound, TOTAL_SEASON_ROUNDS);
});

test('5 & 6. Availability reports exposure (not proven missed matches) and professional stats strictly exclude youth and retired', () => {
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
  s.players[senior.id] = { ...s.players[senior.id], activeInjury: makeInjury('inj_s', 'Lesão pro') };
  s.players[youth.id] = { ...s.players[youth.id], activeInjury: makeInjury('inj_y', 'Lesão base') };
  s.players[retired.id] = { ...retired, activeInjury: makeInjury('inj_r', 'Lesão aposentado') };

  const acc = createEmptyAccumulator();
  acc.seasonsSimulated = 1;
  measureRoundBeforeAdvance(s, 1, 1, acc, new Map());

  const summary = finalizeAccumulator(acc);
  assert.equal(summary.squadAvailability.professional.unavailablePlayerMatchExposure, 1);
  assert.equal(summary.squadAvailability.youth.unavailablePlayerMatchExposure, 1);
  assert.equal('matchesActuallyMissedPlayerMatches' in summary.squadAvailability.professional.distinction, false);
  assert.equal(
    summary.squadAvailability.professional.distinction.unavailablePlayerMatchExposure,
    1,
  );

  // Youth personal event must NOT pollute professional commonPersonalEvents totals
  const youthEventAcc = createEmptyAccumulator();
  youthEventAcc.seasonsSimulated = 1;
  youthEventAcc.totalCommonYouth = 3;
  youthEventAcc.totalCommonPro = 1;
  const youthSummary = finalizeAccumulator(youthEventAcc);
  assert.equal(youthSummary.commonPersonalEvents.professional.total, 1);
  assert.equal(youthSummary.commonPersonalEvents.youth.total, 3);
  assert.equal(youthSummary.squadAvailability.professional.distinction.occurrencesRecordedProfessional.common, 1);
  assert.equal(youthSummary.squadAvailability.youth.occurrencesRecordedYouth.common, 3);
});

test('7. Leave linkage, CEO routing buckets, and legal classification stay intact without duplication', () => {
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
  const birthEvent = hist.find((e) => e.kind === 'nascimento_filho')!;
  assert.equal(
    isLeaveLinkedToPersonalEvent(reqRes.request!, [{ playerId: starterId, record: birthEvent }]),
    true,
  );

  const prefRes = createPersonalLeaveRequest(base, starterId, {
    reason: 'mudanca_emergencia',
    urgency: 'baixa',
    requestedMatches: 1,
    recipientOverride: 'ceo',
  });
  assert.equal(classifyLeaveRouting(prefRes.request!), 'player_preference_ceo');

  const acc = createEmptyAccumulator();
  trackLeaveTransitions(
    {
      ...prefRes.state,
      behaviorSystem: { ...prefRes.state.behaviorSystem!, leaveRequests: [prefRes.request!] },
    },
    acc,
    new Set(),
    new Set(),
    new Set(),
  );
  assert.equal(acc.leavesMandatoryCEO, 0);
  assert.equal(acc.leavesPlayerPreferenceCEO, 1);

  assert.equal(classifyPersonalLifeEvent('infracao_transito'), 'traffic_infraction');
  assert.equal(classifyPersonalLifeEvent('ocorrencia_criminal'), 'legal_proceeding');
  assert.equal(classifyPersonalLifeEvent('flagra_festa'), 'sporting_disciplinary');
});

test('8. Determinism, strict club ID validation, and multi-season continuity with startNextSeason()', () => {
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
  assert.deepEqual(finalizeAccumulator(accA), finalizeAccumulator(accB));

  // Verify real startNextSeason() preserves behavioral event history across season rollover
  let full = createNewGameState('sao_paulo');
  const proId = full.clubs[full.userClubId].tactics.starterIds[0];
  const applied = applyPersonalLifeEvent(full, proId, 'conquista_pessoal', { round: 10, privacy: 'publico' });
  assert.equal(applied.applied, true);
  full = applied.state;
  const nextSeason = startNextSeason(full);
  assert.equal(nextSeason.season, 2);
  assert.equal(nextSeason.currentRound, 1);
  assertRequestedClubLoaded(nextSeason, 'sao_paulo');
  assert.ok(
    (nextSeason.players[proId]?.behavior?.personalLife.eventHistory || []).some(
      (e) => e.kind === 'conquista_pessoal' && e.season === 1,
    ),
    'startNextSeason() must preserve personal life eventHistory from season 1',
  );
});
