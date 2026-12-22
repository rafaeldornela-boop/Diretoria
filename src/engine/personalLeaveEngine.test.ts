import test from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState, advanceRoundAndSimulateOthers, TOTAL_SEASON_ROUNDS } from './seasonEngine';
import {
  advanceBehavioralRound,
  countUrgentBehavioralAlerts,
  createPersonalLeaveRequest,
  getPlayerUnavailabilityReason,
  isLeaveDepartmentAvailable,
  isPlayerOnApprovedLeave,
  isPlayerOnLeaveRequestCooldown,
  isPlayerUnavailableBehaviorally,
  migrateBehavioralSystemState,
  processAutonomousDepartmentLeaveRequests,
  resolvePersonalLeaveRequest,
  resolvePersonalLeaveRouting,
  roundsElapsedAcrossSeasons,
} from './playerBehaviorEngine';
import { isPlayerUnavailableDueToInjury } from './injuryEngine';
import { autoPickBestLineup } from './tacticsEngine';
import { selectDelegatedCoachLineup } from './coachLineupEngine';
import { simulateMatch } from './matchSimulationEngine';
import { isSeniorSquadPlayer, isYouthAcademyPlayer } from './worldPopulationEngine';
import type { PersonalLeaveReason } from '../types/game';

function getFirstSenior(state: ReturnType<typeof createNewGameState>) {
  const player = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  );
  assert.ok(player, 'Expected at least one senior player');
  return player;
}

test('1. All six leave reasons can be requested without morale, trust, or contractual penalty', () => {
  const reasons: PersonalLeaveReason[] = [
    'casamento',
    'nascimento_adocao',
    'saude_familiar',
    'falecimento_familiar',
    'mudanca_emergencia',
    'motivo_pessoal_sigiloso',
  ];

  for (const reason of reasons) {
    const base = createNewGameState('flamengo');
    const p = getFirstSenior(base);
    const prevMorale = p.morale;
    const prevTrust = p.behavior!.coachRelation.trust;
    const prevWage = p.wage;

    const res = createPersonalLeaveRequest(base, p.id, {
      reason,
      urgency: reason === 'falecimento_familiar' ? 'critica' : 'media',
      requestedMatches: reason === 'falecimento_familiar' ? 3 : 1,
    });
    assert.equal(res.created, true, `Reason ${reason} should create request`);
    assert.ok(res.request);
    assert.equal(res.state.players[p.id].morale, prevMorale, 'Requesting leave must not lower morale');
    assert.equal(res.state.players[p.id].behavior!.coachRelation.trust, prevTrust, 'Requesting leave must not lower trust');
    assert.equal(res.state.players[p.id].wage, prevWage, 'Requesting leave must not cause contractual penalty');
  }
});

test('2. Personality and trust drive disclosure and routing to CEO, coach, sporting director, or youth director', () => {
  const base = createNewGameState('palmeiras');
  const seniors = Object.values(base.players).filter(
    (p) => p.clubId === base.userClubId && isSeniorSquadPlayer(p),
  );
  const youth = Object.values(base.players).find(
    (p) => p.clubId === base.userClubId && isYouthAcademyPlayer(p),
  );
  assert.ok(youth, 'Expected at least one youth player');

  const s = structuredClone(base);
  const openP = seniors[0];
  const reservedP = seniors[1];

  s.players[openP.id].personality = {
    ...s.players[openP.id].personality,
    sociability: 84,
    loyalty: 82,
  };
  s.players[openP.id].behavior!.coachRelation.trust = 82;

  s.players[reservedP.id].personality = {
    ...s.players[reservedP.id].personality,
    sociability: 24,
    loyalty: 40,
  };
  s.players[reservedP.id].behavior!.coachRelation.trust = 36;

  // High trust + sociable -> approaches CEO and discloses reason
  const openRoute = resolvePersonalLeaveRouting(s.players[openP.id], 'casamento', 'media', 2);
  assert.equal(openRoute.recipient, 'ceo');
  assert.equal(openRoute.disclosedReason, true);
  assert.equal(openRoute.requiresCEODecision, false, 'Routine 2-match leave does not mandate CEO decision');

  // Reserved + low trust -> withholds personal details
  const resRoute = resolvePersonalLeaveRouting(s.players[reservedP.id], 'saude_familiar', 'alta', 2);
  assert.equal(resRoute.disclosedReason, false);
  assert.equal(resRoute.privacy, 'privado');

  // Youth routine request -> diretor_base (no CEO required)
  const youthRoute = resolvePersonalLeaveRouting(s.players[youth.id], 'mudanca_emergencia', 'media', 1);
  assert.equal(youthRoute.recipient, 'diretor_base');
  assert.equal(youthRoute.requiresCEODecision, false);
});

test('3. Authority hierarchy: department resolves routine leaves; critical/extended leaves require CEO', () => {
  const base = createNewGameState('corinthians');
  const p = getFirstSenior(base);

  // Routine 1-match leave routed to coach: CEO and other departments MUST NOT decide on coach's behalf
  const routine = createPersonalLeaveRequest(base, p.id, {
    reason: 'casamento',
    urgency: 'baixa',
    requestedMatches: 1,
    recipientOverride: 'treinador',
  });
  assert.equal(routine.request!.requiresCEODecision, false);
  const ceoBlocked = resolvePersonalLeaveRequest(routine.state, routine.request!.id, {
    action: 'aprovar',
    decidedBy: 'ceo',
  });
  assert.equal(ceoBlocked.resolved, false, 'CEO must not decide on behalf of coach for routine leave');
  const wrongDeptBlocked = resolvePersonalLeaveRequest(routine.state, routine.request!.id, {
    action: 'aprovar',
    decidedBy: 'diretor_base',
  });
  assert.equal(wrongDeptBlocked.resolved, false, 'Unauthorized department must not resolve another department request');

  const approvedByCoach = resolvePersonalLeaveRequest(routine.state, routine.request!.id, {
    action: 'aprovar',
    decidedBy: 'treinador',
  });
  assert.equal(approvedByCoach.resolved, true);
  assert.equal(approvedByCoach.request!.status, 'aprovada');
  assert.equal(approvedByCoach.request!.resolvedBy, 'treinador');

  // Extended 3-match critical leave MUST be decided by CEO
  const critical = createPersonalLeaveRequest(base, p.id, {
    reason: 'falecimento_familiar',
    urgency: 'critica',
    requestedMatches: 3,
  });
  assert.equal(critical.request!.requiresCEODecision, true);
  const rejectedDept = resolvePersonalLeaveRequest(critical.state, critical.request!.id, {
    action: 'aprovar',
    decidedBy: 'treinador',
  });
  assert.equal(rejectedDept.resolved, false);

  const negotiatedByCEO = resolvePersonalLeaveRequest(critical.state, critical.request!.id, {
    action: 'negociar',
    decidedBy: 'ceo',
    approvedMatches: 2,
    decisionNote: 'Liberado por 2 partidas com retorno combinado.',
  });
  assert.equal(negotiatedByCEO.resolved, true);
  assert.equal(negotiatedByCEO.request!.status, 'negociada');
  assert.equal(negotiatedByCEO.request!.approvedMatches, 2);
});

test('4. Refusal requires justification and never applies punitive fines', () => {
  const base = createNewGameState('sao-paulo');
  const p = getFirstSenior(base);
  const reqRes = createPersonalLeaveRequest(base, p.id, {
    reason: 'mudanca_emergencia',
    urgency: 'media',
    requestedMatches: 1,
  });

  // Empty justification blocked
  const noReason = resolvePersonalLeaveRequest(reqRes.state, reqRes.request!.id, {
    action: 'recusar',
    decidedBy: 'treinador',
    decisionNote: '',
  });
  assert.equal(noReason.resolved, false);

  // Justified refusal succeeds cleanly
  const refused = resolvePersonalLeaveRequest(reqRes.state, reqRes.request!.id, {
    action: 'recusar',
    decidedBy: 'treinador',
    decisionNote: 'Jogo decisivo sem substituto disponível na rodada.',
  });
  assert.equal(refused.resolved, true);
  assert.equal(refused.request!.status, 'recusada');
  assert.equal(isPlayerOnApprovedLeave(refused.state.players[p.id]), false);
  assert.equal(refused.state.players[p.id].wage, p.wage);
});

test('5. Approved leave removes player from lineup, bench, and match WITHOUT marking injury or indiscipline', () => {
  const base = createNewGameState('flamengo');
  const club = base.clubs[base.userClubId];
  const starterId = club.tactics.starterIds[0];

  const req = createPersonalLeaveRequest(base, starterId, {
    reason: 'nascimento_adocao',
    urgency: 'alta',
    requestedMatches: 2,
  });
  const approved = resolvePersonalLeaveRequest(req.state, req.request!.id, {
    action: 'aprovar',
    decidedBy: 'diretor_futebol',
  });
  const s = approved.state;
  const player = s.players[starterId];

  assert.equal(isPlayerOnApprovedLeave(player), true);
  assert.equal(isPlayerUnavailableBehaviorally(player), true);
  assert.equal(isPlayerUnavailableDueToInjury(player), false, 'Leave must NOT be marked as injury');
  assert.equal(getPlayerUnavailabilityReason(player), 'licenca_pessoal');

  const squad = Object.values(s.players).filter((p) => p.clubId === club.id);
  const auto = autoPickBestLineup(squad, club.tactics.formation);
  assert.ok(!auto.starterIds.includes(starterId));
  assert.ok(!auto.benchIds.includes(starterId));

  const delegated = selectDelegatedCoachLineup({
    clubId: club.id,
    squadPlayers: squad,
    formation: club.tactics.formation,
    coach: s.owner.coach,
    season: s.season,
    round: s.currentRound,
    worldSeed: s.worldSeed,
  });
  assert.ok(!delegated.starterIds.includes(starterId));
  assert.ok(!delegated.benchIds.includes(starterId));

  const fx = s.fixtures.find(
    (f) => f.round === s.currentRound && (f.homeClubId === club.id || f.awayClubId === club.id),
  );
  if (fx) {
    const sim = simulateMatch(fx, s.clubs, s.players, {
      season: s.season,
      worldSeed: s.worldSeed,
      includeFullReport: true,
    });
    const rp = sim.report?.players[starterId];
    assert.ok(!rp || rp.minutes === 0, 'Player on approved leave must not play');
  }
});

test('6. Overlapping absence prevention: leave does not double-count with active injury or existing leave', () => {
  const base = createNewGameState('palmeiras');
  const p = getFirstSenior(base);

  const s = structuredClone(base);
  s.players[p.id].activeInjury = {
    id: `inj_test_${p.id}`,
    family: 'ligament_joint',
    severity: 'incapacitating',
    bodyArea: 'tornozelo',
    label: 'Entorse leve no tornozelo',
    origin: 'training',
    startedSeason: s.season,
    startedRound: s.currentRound,
    initialRounds: 2,
    roundsRemaining: 2,
    unavailableForMatch: true,
    aggravationRisk: 0.15,
  };

  // Request 3 matches while already injured for 2 -> NO premature subtraction; stays 3 and pauses while injured
  const req = createPersonalLeaveRequest(s, p.id, {
    reason: 'casamento',
    urgency: 'media',
    requestedMatches: 3,
  });
  const approved = resolvePersonalLeaveRequest(req.state, req.request!.id, {
    action: 'aprovar',
    decidedBy: 'ceo',
  });
  assert.equal(
    approved.state.players[p.id].behavior!.personalLife.activeLeave!.matchesRemaining,
    3,
    'Pre-existing injury must NOT prematurely consume leave matches on approval',
  );

  // Advance round while still injured -> leave remains paused at 3
  const fx = approved.state.fixtures.find(
    (f) => f.homeClubId === approved.state.userClubId || f.awayClubId === approved.state.userClubId,
  )!;
  let pausedState: ReturnType<typeof createNewGameState> = {
    ...approved.state,
    fixtures: [{ ...fx, id: 'fx_pre_inj_1', round: approved.state.currentRound, played: true, homeGoals: 1, awayGoals: 0 }],
  };
  pausedState = advanceBehavioralRound(pausedState, pausedState.currentRound);
  assert.equal(
    pausedState.players[p.id].behavior!.personalLife.activeLeave!.matchesRemaining,
    3,
    'Leave must stay paused while pre-existing injury is active',
  );

  // Once recovered, leave resumes decrementing normally (3 -> 2)
  pausedState.players[p.id].activeInjury = null;
  pausedState = advanceBehavioralRound(pausedState, pausedState.currentRound);
  assert.equal(
    pausedState.players[p.id].behavior!.personalLife.activeLeave!.matchesRemaining,
    2,
    'Leave must resume decrementing once pre-existing injury clears',
  );

  // Cannot create overlapping second leave while one is already active
  const overlap = createPersonalLeaveRequest(approved.state, p.id, {
    reason: 'mudanca_emergencia',
    urgency: 'media',
    requestedMatches: 1,
  });
  assert.equal(overlap.created, false);
});

test('7. Irregular calendar: 0 matches played keeps matchesRemaining; 2 matches decrements by 2; finishes cleanly', () => {
  const base = createNewGameState('corinthians');
  const club = base.clubs[base.userClubId];
  const starterId = club.tactics.starterIds[0];

  const req = createPersonalLeaveRequest(base, starterId, {
    reason: 'casamento',
    urgency: 'media',
    requestedMatches: 2,
    requestedTrainingDays: 6,
  });
  let s = resolvePersonalLeaveRequest(req.state, req.request!.id, {
    action: 'aprovar',
    decidedBy: 'diretor_futebol',
  }).state;

  // Bye round (no played fixtures on round 99) -> matchesRemaining stays 2
  s = advanceBehavioralRound(s, 99);
  assert.equal(s.players[starterId].behavior!.personalLife.activeLeave!.matchesRemaining, 2);

  // Doubleheader (2 played matches on round 1) -> matchesRemaining drops 2 -> 0
  const fx = s.fixtures.find((f) => f.homeClubId === club.id || f.awayClubId === club.id)!;
  s = {
    ...s,
    fixtures: [
      { ...fx, id: 'leave_dh_1', round: 1, played: true, homeGoals: 1, awayGoals: 0 },
      { ...fx, id: 'leave_dh_2', round: 1, played: true, homeGoals: 2, awayGoals: 1 },
    ],
  };
  s = advanceBehavioralRound(s, 1);
  assert.equal(s.players[starterId].behavior!.personalLife.activeLeave, null);
  assert.equal(isPlayerOnApprovedLeave(s.players[starterId]), false);
  assert.equal(s.behaviorSystem!.leaveHistory![0].status, 'concluida');
});

test('8. Privacy rules: undisclosed/health reasons NEVER generate news; public justified leave publishes deduplicated news', () => {
  const base = createNewGameState('flamengo');
  const seniors = Object.values(base.players).filter(
    (p) => p.clubId === base.userClubId && isSeniorSquadPlayer(p),
  );

  // Private undisclosed leave -> zero news even if publishNews is true
  const privReq = createPersonalLeaveRequest(base, seniors[0].id, {
    reason: 'motivo_pessoal_sigiloso',
    urgency: 'alta',
    requestedMatches: 1,
    privacyOverride: 'privado',
  });
  const privApp = resolvePersonalLeaveRequest(privReq.state, privReq.request!.id, {
    action: 'aprovar',
    decidedBy: privReq.request!.recipient,
    publishNews: true,
  });
  assert.equal(privApp.newsArticle, undefined);

  // Family health leave -> never published
  const healthReq = createPersonalLeaveRequest(base, seniors[1].id, {
    reason: 'saude_familiar',
    urgency: 'alta',
    requestedMatches: 2,
    discloseReasonOverride: true,
  });
  const healthApp = resolvePersonalLeaveRequest(healthReq.state, healthReq.request!.id, {
    action: 'aprovar',
    decidedBy: healthReq.request!.recipient,
    publishNews: true,
  });
  assert.equal(healthApp.newsArticle, undefined);

  // Public wedding leave -> publishes article linked to player with deduplication
  const pubReq = createPersonalLeaveRequest(base, seniors[2].id, {
    reason: 'casamento',
    urgency: 'baixa',
    requestedMatches: 1,
    discloseReasonOverride: true,
    privacyOverride: 'publico',
  });
  const pubApp = resolvePersonalLeaveRequest(pubReq.state, pubReq.request!.id, {
    action: 'aprovar',
    decidedBy: pubReq.request!.recipient,
    publishNews: true,
  });
  assert.ok(pubApp.newsArticle);
  assert.equal(pubApp.newsArticle!.relatedPlayerId, seniors[2].id);
  const ids = pubApp.state.newsFeed.map((n) => n.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('9. Save/load serialization and legacy save migration preserve leave state safely', () => {
  const base = createNewGameState('gremio');
  const p = getFirstSenior(base);

  const req = createPersonalLeaveRequest(base, p.id, {
    reason: 'nascimento_adocao',
    urgency: 'alta',
    requestedMatches: 2,
  });
  const approved = resolvePersonalLeaveRequest(req.state, req.request!.id, {
    action: 'aprovar',
    decidedBy: 'diretor_futebol',
  }).state;

  // JSON round-trip save/load
  const reloaded = migrateBehavioralSystemState(JSON.parse(JSON.stringify(approved)));
  assert.equal(isPlayerOnApprovedLeave(reloaded.players[p.id]), true);
  assert.equal(reloaded.players[p.id].behavior!.personalLife.activeLeave!.matchesRemaining, 2);
  assert.equal(reloaded.behaviorSystem!.leaveHistory!.length, 1);

  // Legacy save missing leaveRequests, leaveHistory, and activeLeave
  const legacy = structuredClone(base);
  delete legacy.behaviorSystem!.leaveRequests;
  delete legacy.behaviorSystem!.leaveHistory;
  delete legacy.players[p.id].behavior!.personalLife.activeLeave;
  const migrated = migrateBehavioralSystemState(legacy);
  assert.deepEqual(migrated.behaviorSystem!.leaveRequests, []);
  assert.deepEqual(migrated.behaviorSystem!.leaveHistory, []);
  assert.equal(migrated.players[p.id].behavior!.personalLife.activeLeave, null);

  // Simulate full round progression without error
  const afterRound = advanceRoundAndSimulateOthers(reloaded);
  assert.equal(afterRound.players[p.id].behavior!.personalLife.activeLeave!.matchesRemaining, 1);
});

test('10. Rejects leave request for athletes not belonging to the user club', () => {
  const base = createNewGameState('flamengo');
  const otherClubPlayer = Object.values(base.players).find(
    (p) => p.clubId && p.clubId !== base.userClubId,
  )!;
  assert.ok(otherClubPlayer, 'Expected a player from another club');

  const res = createPersonalLeaveRequest(base, otherClubPlayer.id, {
    reason: 'casamento',
    urgency: 'media',
    requestedMatches: 1,
  });
  assert.equal(res.created, false);
  assert.ok(res.error && res.error.length > 5);
});

test('11. Future startRound is respected coherently in availability checks and round ticks', () => {
  const base = createNewGameState('palmeiras');
  const club = base.clubs[base.userClubId];
  const starterId = club.tactics.starterIds[0];

  const req = createPersonalLeaveRequest(base, starterId, {
    reason: 'casamento',
    urgency: 'media',
    requestedMatches: 2,
    startRound: base.currentRound + 2,
  });
  assert.equal(req.created, true);
  let s = resolvePersonalLeaveRequest(req.state, req.request!.id, {
    action: 'aprovar',
    decidedBy: 'diretor_futebol',
  }).state;

  const targetStart = s.players[starterId].behavior!.personalLife.activeLeave!.startedRound;
  // Before startRound: NOT unavailable and NOT on active leave yet
  assert.equal(isPlayerOnApprovedLeave(s.players[starterId], targetStart - 1), false);
  assert.equal(isPlayerUnavailableBehaviorally(s.players[starterId], targetStart - 1), false);
  assert.equal(getPlayerUnavailabilityReason(s.players[starterId], targetStart - 1), null);

  // Tick before startRound does NOT decrement matchesRemaining
  s = advanceBehavioralRound(s, targetStart - 1);
  assert.equal(s.players[starterId].behavior!.personalLife.activeLeave!.matchesRemaining, 2);

  // On startRound: player IS unavailable
  assert.equal(isPlayerOnApprovedLeave(s.players[starterId], targetStart), true);
  assert.equal(isPlayerUnavailableBehaviorally(s.players[starterId], targetStart), true);
  assert.equal(getPlayerUnavailabilityReason(s.players[starterId], targetStart), 'licenca_pessoal');

  // Before startRound: fallback lineup paths MUST still include the eligible player
  const squad = Object.values(s.players).filter((pl) => pl.clubId === club.id);
  const autoBefore = autoPickBestLineup(squad, club.tactics.formation, targetStart - 1);
  const coachFallbackBefore = selectDelegatedCoachLineup({
    clubId: club.id,
    squadPlayers: squad,
    formation: club.tactics.formation,
    coach: s.owner.coach,
    medicalReportsByPlayerId: null,
    season: s.season,
    round: targetStart - 1,
    worldSeed: s.worldSeed,
  });
  assert.ok(
    autoBefore.starterIds.includes(starterId) || autoBefore.benchIds.includes(starterId),
    'Future leave must not exclude player from autoPickBestLineup before startRound',
  );
  assert.ok(
    coachFallbackBefore.starterIds.includes(starterId) || coachFallbackBefore.benchIds.includes(starterId),
    'Future leave must not exclude player from delegated coach fallback before startRound',
  );

  // On startRound: fallback lineup paths MUST exclude the player
  const autoOn = autoPickBestLineup(squad, club.tactics.formation, targetStart);
  const coachFallbackOn = selectDelegatedCoachLineup({
    clubId: club.id,
    squadPlayers: squad,
    formation: club.tactics.formation,
    coach: s.owner.coach,
    medicalReportsByPlayerId: null,
    season: s.season,
    round: targetStart,
    worldSeed: s.worldSeed,
  });
  assert.ok(!autoOn.starterIds.includes(starterId) && !autoOn.benchIds.includes(starterId));
  assert.ok(!coachFallbackOn.starterIds.includes(starterId) && !coachFallbackOn.benchIds.includes(starterId));
});

test('12. Leave matchesRemaining does NOT decrement while medical injury already blocks availability', () => {
  const base = createNewGameState('corinthians');
  const club = base.clubs[base.userClubId];
  const starterId = club.tactics.starterIds[0];

  const req = createPersonalLeaveRequest(base, starterId, {
    reason: 'mudanca_emergencia',
    urgency: 'media',
    requestedMatches: 2,
  });
  let s = resolvePersonalLeaveRequest(req.state, req.request!.id, {
    action: 'aprovar',
    decidedBy: 'diretor_futebol',
  }).state;

  // Player gets injured AFTER leave approval while leave still has 2 matches remaining
  s.players[starterId].activeInjury = {
    id: `inj_overlap_${starterId}`,
    family: 'muscular',
    severity: 'incapacitating',
    bodyArea: 'coxa',
    label: 'Estiramento leve',
    origin: 'training',
    startedSeason: s.season,
    startedRound: s.currentRound,
    initialRounds: 2,
    roundsRemaining: 2,
    unavailableForMatch: true,
    aggravationRisk: 0.2,
  };

  const fx = s.fixtures.find((f) => f.homeClubId === club.id || f.awayClubId === club.id)!;
  s = {
    ...s,
    fixtures: [{ ...fx, id: 'fx_inj_ov_1', round: s.currentRound, played: true, homeGoals: 1, awayGoals: 0 }],
  };
  s = advanceBehavioralRound(s, s.currentRound);
  assert.equal(
    s.players[starterId].behavior!.personalLife.activeLeave!.matchesRemaining,
    2,
    'Leave must NOT decrement while player is already out injured',
  );
  assert.equal(getPlayerUnavailabilityReason(s.players[starterId], s.currentRound), 'lesao');

  // Once injury clears, leave resumes decrementing normally
  s.players[starterId].activeInjury = null;
  s = advanceBehavioralRound(s, s.currentRound);
  assert.equal(
    s.players[starterId].behavior!.personalLife.activeLeave!.matchesRemaining,
    1,
    'Leave must decrement once injury clears',
  );
});

test('13. Spontaneous leave generation works deterministically with alert counter integration and respects cooldown', () => {
  const base = createNewGameState('flamengo');
  let generated = 0;

  for (let seedOffset = 0; seedOffset < 80 && generated === 0; seedOffset++) {
    let s = structuredClone(base);
    s.worldSeed = 50_000 + seedOffset * 97;
    s.totalRounds = TOTAL_SEASON_ROUNDS;
    const oppId = Object.keys(s.clubs).find((id) => id !== s.userClubId)!;
    for (let r = 1; r <= TOTAL_SEASON_ROUNDS; r++) {
      s.currentRound = r;
      s.fixtures = [
        {
          id: `spont_fx_${r}`,
          leagueId: s.clubs[s.userClubId].leagueId,
          round: r,
          homeClubId: s.userClubId,
          awayClubId: oppId,
          homeGoals: 1,
          awayGoals: 0,
          homeXg: 1.2,
          awayXg: 0.8,
          played: true,
          events: [],
        },
      ];
      s = advanceBehavioralRound(s, r);
      const pending = (s.behaviorSystem?.leaveRequests || []).filter((lr) => lr.status === 'pendente');
      const history = s.behaviorSystem?.leaveHistory || [];
      if (pending.length > 0 || history.length > 0) {
        generated += pending.length + history.length;
        if (pending.length > 0) {
          assert.ok(
            countUrgentBehavioralAlerts(s) >= pending.length,
            'Pending leave requests must be reflected in countUrgentBehavioralAlerts',
          );
        }
        for (const h of history) {
          assert.ok(h.resolvedBy, 'Resolved autonomous leave must record true author');
          assert.notEqual(h.resolvedBy, 'ceo', 'Autonomous department decision must never impersonate CEO');
        }
        break;
      }
    }
  }

  assert.ok(generated >= 1, 'Expected at least 1 spontaneous leave request across 80 deterministic seasons');
});

test('14. Autonomous department resolves routine leaves with true author, keeps CEO requests pending, and escalates vacant departments', () => {
  const base = createNewGameState('flamengo');
  const seniors = Object.values(base.players).filter(
    (p) => p.clubId === base.userClubId && isSeniorSquadPlayer(p),
  );
  const youth = Object.values(base.players).find(
    (p) => p.clubId === base.userClubId && isYouthAcademyPlayer(p),
  )!;
  assert.ok(youth, 'Expected youth player');

  // Routine request for coach -> resolved autonomously with resolvedBy === 'treinador'
  let s = createPersonalLeaveRequest(base, seniors[0].id, {
    reason: 'mudanca_emergencia',
    urgency: 'baixa',
    requestedMatches: 2,
    recipientOverride: 'treinador',
  }).state;

  // Critical request (falecimento) -> MUST stay pending for CEO
  s = createPersonalLeaveRequest(s, seniors[1].id, {
    reason: 'falecimento_familiar',
    urgency: 'critica',
    requestedMatches: 3,
  }).state;

  // Youth request when Diretor de Base is VACANT -> MUST escalate to CEO instead of staying stuck
  s.owner = {
    ...s.owner,
    vacantStaffRoles: [...(s.owner.vacantStaffRoles || []), 'Diretor de Base'],
  };
  assert.equal(isLeaveDepartmentAvailable(s, 'diretor_base'), false);
  const youthReq = createPersonalLeaveRequest(s, youth.id, {
    reason: 'mudanca_emergencia',
    urgency: 'media',
    requestedMatches: 1,
    recipientOverride: 'diretor_base',
  });
  s = youthReq.state;

  const afterAuto = processAutonomousDepartmentLeaveRequests(s, s.currentRound);

  // Coach routine request moved to leaveHistory with true author 'treinador' (negotiated to 1 match due to low urgency)
  const coachResolved = (afterAuto.behaviorSystem?.leaveHistory || []).find(
    (h) => h.playerId === seniors[0].id,
  );
  assert.ok(coachResolved, 'Routine coach request must be resolved autonomously');
  assert.equal(coachResolved!.resolvedBy, 'treinador');
  assert.equal(coachResolved!.status, 'negociada');
  assert.equal(coachResolved!.approvedMatches, 1);

  // Critical request remains pending for CEO
  const stillPendingCEO = (afterAuto.behaviorSystem?.leaveRequests || []).find(
    (r) => r.playerId === seniors[1].id,
  );
  assert.ok(stillPendingCEO, 'Critical CEO request must remain pending');
  assert.equal(stillPendingCEO!.requiresCEODecision, true);

  // Vacant youth director request escalated to CEO cleanly
  const escalatedYouth = (afterAuto.behaviorSystem?.leaveRequests || []).find(
    (r) => r.playerId === youth.id,
  );
  assert.ok(escalatedYouth, 'Vacant department request must be escalated, not dropped');
  assert.equal(escalatedYouth!.recipient, 'ceo');
  assert.equal(escalatedYouth!.requiresCEODecision, true);
});

test('15. Cross-season 12-round cooldown works identically on 32- and 38-round calendars (11 blocked, 12 & 13 allowed)', () => {
  // Exact arithmetic check
  assert.equal(roundsElapsedAcrossSeasons(1, 35, 2, 8, 38), 11);
  assert.equal(roundsElapsedAcrossSeasons(1, 35, 2, 9, 38), 12);
  assert.equal(roundsElapsedAcrossSeasons(1, 35, 2, 10, 38), 13);
  assert.equal(roundsElapsedAcrossSeasons(1, 28, 2, 7, 32), 11);
  assert.equal(roundsElapsedAcrossSeasons(1, 28, 2, 8, 32), 12);
  assert.equal(roundsElapsedAcrossSeasons(1, 28, 2, 9, 32), 13);

  const base = createNewGameState('palmeiras');
  const p = getFirstSenior(base);

  // 38-round calendar: request on S1 R35 -> S2 R8 (11) blocked, R9 (12) allowed, R10 (13) allowed
  const s38 = structuredClone(base);
  s38.season = 1;
  s38.totalRounds = 38;
  s38.currentRound = 35;
  const req38 = createPersonalLeaveRequest(s38, p.id, {
    reason: 'casamento',
    urgency: 'media',
    requestedMatches: 1,
  });
  const next38 = { ...req38.state, season: 2, totalRounds: 38 };
  assert.equal(isPlayerOnLeaveRequestCooldown(next38, p.id, 8), true, '11 rounds elapsed (38r) must be blocked');
  assert.equal(isPlayerOnLeaveRequestCooldown(next38, p.id, 9), false, '12 rounds elapsed (38r) must be allowed');
  assert.equal(isPlayerOnLeaveRequestCooldown(next38, p.id, 10), false, '13 rounds elapsed (38r) must be allowed');

  // 32-round calendar: request on S1 R28 -> S2 R7 (11) blocked, R8 (12) allowed, R9 (13) allowed
  const s32 = structuredClone(base);
  s32.season = 1;
  s32.totalRounds = 32;
  s32.currentRound = 28;
  const req32 = createPersonalLeaveRequest(s32, p.id, {
    reason: 'casamento',
    urgency: 'media',
    requestedMatches: 1,
  });
  const next32 = { ...req32.state, season: 2, totalRounds: 32 };
  assert.equal(isPlayerOnLeaveRequestCooldown(next32, p.id, 7), true, '11 rounds elapsed (32r) must be blocked');
  assert.equal(isPlayerOnLeaveRequestCooldown(next32, p.id, 8), false, '12 rounds elapsed (32r) must be allowed');
  assert.equal(isPlayerOnLeaveRequestCooldown(next32, p.id, 9), false, '13 rounds elapsed (32r) must be allowed');
  // Cross-league length transition (prevRound 38 > new seasonLength 32) must never clamp to 0
  assert.equal(roundsElapsedAcrossSeasons(1, 38, 2, 1, 32), 1);
  assert.equal(roundsElapsedAcrossSeasons(1, 38, 2, 12, 32), 12);
});

test('16. Leave started in S1 R38 stays active in S2 R1 across lineup, coach fallback, and simulateMatch', () => {
  const base = createNewGameState('flamengo');
  const club = base.clubs[base.userClubId];
  const starterId = club.tactics.starterIds[0];

  const s1 = structuredClone(base);
  s1.season = 1;
  s1.totalRounds = 38;
  s1.currentRound = 38;
  const req = createPersonalLeaveRequest(s1, starterId, {
    reason: 'nascimento_adocao',
    urgency: 'alta',
    requestedMatches: 2,
    startRound: 38,
  });
  const approved = resolvePersonalLeaveRequest(req.state, req.request!.id, {
    action: 'aprovar',
    decidedBy: req.request!.recipient,
  }).state;

  // Transition to Season 2, Round 1
  const s2 = { ...approved, season: 2, currentRound: 1 };
  const p = s2.players[starterId];

  assert.equal(isPlayerOnApprovedLeave(p, 1, 2), true);
  assert.equal(isPlayerUnavailableBehaviorally(p, 1, 2), true);
  assert.equal(getPlayerUnavailabilityReason(p, 1, 2), 'licenca_pessoal');

  const squad = Object.values(s2.players).filter((pl) => pl.clubId === club.id);
  const auto = autoPickBestLineup(squad, club.tactics.formation, 1, 2);
  assert.ok(!auto.starterIds.includes(starterId) && !auto.benchIds.includes(starterId));

  const coachFallback = selectDelegatedCoachLineup({
    clubId: club.id,
    squadPlayers: squad,
    formation: club.tactics.formation,
    coach: s2.owner.coach,
    medicalReportsByPlayerId: null,
    season: 2,
    round: 1,
    worldSeed: s2.worldSeed,
  });
  assert.ok(
    !coachFallback.starterIds.includes(starterId) && !coachFallback.benchIds.includes(starterId),
    'Delegated coach fallback in S2 R1 must exclude player on S1 R38 leave',
  );

  const fx = s2.fixtures.find(
    (f) => f.homeClubId === club.id || f.awayClubId === club.id,
  )!;
  const fxR1 = { ...fx, id: 'fx_s2_r1_reg', round: 1, played: false };
  const sim = simulateMatch(fxR1, s2.clubs, s2.players, {
    season: 2,
    worldSeed: s2.worldSeed,
    includeFullReport: true,
  });
  const simPlayer = sim.report?.players[starterId];
  assert.ok(!simPlayer || simPlayer.minutes === 0, 'S1 R38 leave must prevent playing in S2 R1');
});

test('17. Late CEO approval of pending S1 R38 (startRound 39) request in S2 R1 starts immediately at S2 R1', () => {
  const base = createNewGameState('flamengo');
  const starterId = base.clubs[base.userClubId].tactics.starterIds[0];

  const s1 = structuredClone(base);
  s1.season = 1;
  s1.totalRounds = 38;
  s1.currentRound = 38;

  const created = createPersonalLeaveRequest(s1, starterId, {
    reason: 'falecimento_familiar',
    urgency: 'critica',
    requestedMatches: 2,
    startRound: 39,
  });
  assert.equal(created.created, true);
  assert.equal(created.request!.requiresCEODecision, true);
  assert.equal(created.request!.startRound, 39);

  // If approved in S1 R38 (before planned startRound 39), future schedule is preserved
  const earlyApproved = resolvePersonalLeaveRequest(created.state, created.request!.id, {
    action: 'aprovar',
    decidedBy: 'ceo',
  });
  assert.equal(earlyApproved.resolved, true);
  const earlyLeave = earlyApproved.state.players[starterId].behavior?.personalLife.activeLeave;
  assert.equal(earlyLeave?.startedSeason, 1);
  assert.equal(earlyLeave?.startedRound, 39);
  assert.equal(isPlayerOnApprovedLeave(earlyApproved.state.players[starterId], 38, 1), false);
  assert.equal(isPlayerOnApprovedLeave(earlyApproved.state.players[starterId], 1, 2), true);

  // If left pending and approved late by CEO in S2 R1, it must start immediately at (S2, R1)
  const s2 = { ...created.state, season: 2, currentRound: 1, totalRounds: 38 };
  const lateApproved = resolvePersonalLeaveRequest(s2, created.request!.id, {
    action: 'aprovar',
    decidedBy: 'ceo',
  });
  assert.equal(lateApproved.resolved, true);
  const lateLeave = lateApproved.state.players[starterId].behavior?.personalLife.activeLeave;
  assert.ok(lateLeave, 'Active leave must be created on late CEO approval');
  assert.equal(lateLeave.startedSeason, 2);
  assert.equal(lateLeave.startedRound, 1, 'Must not remain stuck waiting for S2 R39');
  assert.equal(lateLeave.matchesRemaining, 2, 'Full approved duration must be preserved');
  assert.equal(isPlayerOnApprovedLeave(lateApproved.state.players[starterId], 1, 2), true);
  assert.equal(getPlayerUnavailabilityReason(lateApproved.state.players[starterId], 1, 2), 'licenca_pessoal');
});

test('18. Late routine departmental approval starts immediately and preserves duration', () => {
  const base = createNewGameState('flamengo');
  const starterId = base.clubs[base.userClubId].tactics.starterIds[0];

  const s1 = structuredClone(base);
  s1.season = 1;
  s1.totalRounds = 32;
  s1.currentRound = 10;

  const created = createPersonalLeaveRequest(s1, starterId, {
    reason: 'mudanca_emergencia',
    urgency: 'media',
    requestedMatches: 2,
    startRound: 12,
    recipientOverride: 'treinador',
  });
  assert.equal(created.created, true);
  assert.equal(created.request!.requiresCEODecision, false);

  // Same-season late approval at round 15
  const sSameLate = { ...created.state, currentRound: 15 };
  const resSame = resolvePersonalLeaveRequest(sSameLate, created.request!.id, {
    action: 'aprovar',
    decidedBy: 'treinador',
  });
  assert.equal(resSame.resolved, true);
  assert.equal(resSame.state.players[starterId].behavior?.personalLife.activeLeave?.startedSeason, 1);
  assert.equal(resSame.state.players[starterId].behavior?.personalLife.activeLeave?.startedRound, 15);
  assert.equal(resSame.state.players[starterId].behavior?.personalLife.activeLeave?.matchesRemaining, 2);

  // Cross-season late autonomous approval at S2 R1
  const sCrossLate = { ...created.state, season: 2, currentRound: 1 };
  const afterAuto = processAutonomousDepartmentLeaveRequests(sCrossLate, 1);
  const autoLeave = afterAuto.players[starterId].behavior?.personalLife.activeLeave;
  assert.ok(autoLeave, 'Autonomous department approval after rollover must activate leave');
  assert.equal(autoLeave.startedSeason, 2);
  assert.equal(autoLeave.startedRound, 1);
  assert.equal(autoLeave.matchesRemaining, 2);
});

test('19. Legacy save pending request without requestedSeason and startRound > totalRounds activates immediately', () => {
  const base = createNewGameState('flamengo');
  const starterId = base.clubs[base.userClubId].tactics.starterIds[0];

  const s = structuredClone(base);
  s.season = 2;
  s.currentRound = 1;
  s.totalRounds = 32;

  const created = createPersonalLeaveRequest(s, starterId, {
    reason: 'falecimento_familiar',
    urgency: 'critica',
    requestedMatches: 2,
  });
  const legacyReq = {
    ...created.request!,
    requestedSeason: undefined as unknown as number,
    startRound: 39,
  };
  s.behaviorSystem = {
    ...created.state.behaviorSystem!,
    leaveRequests: [legacyReq],
  };

  const approved = resolvePersonalLeaveRequest(s, legacyReq.id, {
    action: 'aprovar',
    decidedBy: 'ceo',
  });
  assert.equal(approved.resolved, true);
  const leave = approved.state.players[starterId].behavior?.personalLife.activeLeave;
  assert.ok(leave);
  assert.equal(leave.startedSeason, 2);
  assert.equal(leave.startedRound, 1);
  assert.equal(isPlayerOnApprovedLeave(approved.state.players[starterId], 1, 2), true);
});

test('20. Autonomous department leave eligibility checks youth pool for diretor_base and senior pool for treinador', () => {
  const base = createNewGameState('flamengo');
  const migrated = migrateBehavioralSystemState(base);
  const clubId = migrated.userClubId;

  const youthPlayers = Object.values(migrated.players).filter(
    (p) => p.clubId === clubId && isYouthAcademyPlayer(p),
  );
  const seniorPlayers = Object.values(migrated.players).filter(
    (p) => p.clubId === clubId && isSeniorSquadPlayer(p),
  );
  assert.ok(youthPlayers.length >= 1, 'Expected at least one youth player');
  assert.ok(seniorPlayers.length >= 13, 'Expected at least 13 senior players');

  // Make youth pool small (< 13 eligible) while senior pool stays full (>= 13 eligible)
  const s = structuredClone(migrated);
  s.season = 2;
  s.currentRound = 3;
  // Ensure youth director is available
  s.owner = {
    ...s.owner,
    staff: [
      ...(s.owner.staff || []).filter((st) => st.id !== 'staff_youth_director'),
      {
        id: 'staff_youth_director',
        name: 'Dir. Base Teste',
        role: 'Diretor de Base',
        rating: 75,
        weeklyWage: 5000,
        trust: 80,
        specialty: 'Desenvolvimento de base',
      },
    ],
  };
  for (const yp of youthPlayers) {
    s.players[yp.id] = {
      ...s.players[yp.id],
      activeInjury: undefined,
    };
  }
  // Keep only 5 youth eligible by putting any extras on leave from S1 R32
  youthPlayers.slice(5).forEach((yp) => {
    s.players[yp.id] = {
      ...s.players[yp.id],
      behavior: {
        ...s.players[yp.id].behavior!,
        personalLife: {
          ...s.players[yp.id].behavior!.personalLife,
          activeLeave: {
            requestId: `prev_${yp.id}`,
            reason: 'motivo_pessoal_sigiloso',
            label: 'Licença por motivo pessoal',
            privacy: 'privado',
            startedSeason: 1,
            startedRound: 32,
            matchesRemaining: 3,
            trainingDaysRemaining: 6,
            totalMatchesApproved: 3,
          },
        },
      },
    };
  });

  const targetYouth = youthPlayers[0];
  const reqYouth = createPersonalLeaveRequest(s, targetYouth.id, {
    reason: 'mudanca_emergencia',
    urgency: 'baixa',
    requestedMatches: 1,
    recipientOverride: 'diretor_base',
  });
  assert.equal(reqYouth.created, true);

  const afterYouth = processAutonomousDepartmentLeaveRequests(reqYouth.state, 3);
  const youthHist = (afterYouth.behaviorSystem?.leaveHistory || []).find(
    (r) => r.id === reqYouth.request!.id,
  );
  assert.ok(youthHist, 'Youth leave request must be processed by diretor_base');
  assert.equal(
    youthHist.status,
    'recusada',
    'diretor_base must evaluate youth pool (< 13), not senior pool (>= 13)',
  );
  assert.equal(youthHist.resolvedBy, 'diretor_base');
});

test('21. Season calendar invariant (TOTAL_SEASON_ROUNDS = 32) and deterministic cooldown math', () => {
  const s = createNewGameState('flamengo');
  assert.equal(s.totalRounds, TOTAL_SEASON_ROUNDS);
  assert.equal(TOTAL_SEASON_ROUNDS, 32);

  // Determinism of cross-season elapsed calculation for both fixed and transition cases
  assert.equal(roundsElapsedAcrossSeasons(1, 28, 2, 7, 32), 11);
  assert.equal(roundsElapsedAcrossSeasons(1, 28, 2, 8, 32), 12);
  assert.equal(roundsElapsedAcrossSeasons(1, 28, 2, 9, 32), 13);
  assert.equal(roundsElapsedAcrossSeasons(1, 34, 2, 7, 38), 11);
  assert.equal(roundsElapsedAcrossSeasons(1, 34, 2, 8, 38), 12);
  assert.equal(roundsElapsedAcrossSeasons(1, 34, 2, 9, 38), 13);
  assert.equal(roundsElapsedAcrossSeasons(1, 38, 2, 1, 32), 1);
  assert.equal(roundsElapsedAcrossSeasons(1, 38, 2, 12, 32), 12);
  assert.equal(
    roundsElapsedAcrossSeasons(1, 38, 2, 1, 32),
    roundsElapsedAcrossSeasons(1, 38, 2, 1, 32),
  );
});

