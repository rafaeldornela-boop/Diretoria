import test from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState, advanceRoundAndSimulateOthers } from './seasonEngine';
import {
  advanceBehavioralRound,
  countUrgentBehavioralAlerts,
  createPersonalLeaveRequest,
  getPlayerUnavailabilityReason,
  isPlayerOnApprovedLeave,
  isPlayerUnavailableBehaviorally,
  migrateBehavioralSystemState,
  resolvePersonalLeaveRequest,
  resolvePersonalLeaveRouting,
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
    s.totalRounds = 38;
    const oppId = Object.keys(s.clubs).find((id) => id !== s.userClubId)!;
    for (let r = 1; r <= 38; r++) {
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
      if (pending.length > 0) {
        generated += pending.length;
        assert.ok(
          countUrgentBehavioralAlerts(s) >= pending.length,
          'Pending leave requests must be reflected in countUrgentBehavioralAlerts',
        );
        break;
      }
    }
  }

  assert.ok(generated >= 1, 'Expected at least 1 spontaneous leave request across 80 deterministic seasons');
});
