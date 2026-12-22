import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  startNextSeason,
} from './seasonEngine';
import {
  advanceBehavioralRound,
  advanceChainedDialogueTurn,
  applyPersonalLifeEvent,
  computeMatchBehavioralModifiers,
  getBehavioralRenewalModifiers,
  getPlayerBehavioralOverview,
  migrateBehavioralSystemState,
  onPlayerJoinedUserClub,
  recordPlayerMemory,
  startChainedDialogue,
} from './playerBehaviorEngine';
import { describePlayerPersonalityQualitative } from './playerIdentityEngine';
import { executePresidentConversation } from './presidentConversationEngine';
import { isSeniorSquadPlayer, isYouthAcademyPlayer } from './worldPopulationEngine';

test('1. Identical technical attributes + distinct personalities produce distinct reactions and renewal tolerances', () => {
  const base = createNewGameState('flamengo');
  const seniors = Object.values(base.players).filter(
    (p) => p.clubId === base.userClubId && isSeniorSquadPlayer(p),
  );
  const pA = seniors[0];
  const pB = seniors[1];

  // Make pA loyal & calm, pB ambitious, temperamental & vain (identical technical attributes)
  const cloneState = structuredClone(base);
  cloneState.players[pA.id] = {
    ...cloneState.players[pA.id],
    attributes: { ...pA.attributes },
    overall: pA.overall,
    personality: {
      archetype: 'Leal ao Clube',
      professionalism: 85,
      ambition: 48,
      temperament: 82,
      composure: 80,
      loyalty: 90,
      consistency: 80,
      leadership: 78,
      vanity: 24,
      resilience: 84,
      sociability: 78,
      discipline: 86,
      competitiveness: 66,
    },
    specialTraits: ['Leal ao clube', 'Profissional exemplar'],
    ambition: 'Aceita ser reserva',
  };
  cloneState.players[pB.id] = {
    ...cloneState.players[pB.id],
    attributes: { ...pA.attributes },
    overall: pA.overall,
    personality: {
      archetype: 'Temperamental',
      professionalism: 42,
      ambition: 92,
      temperament: 28,
      composure: 45,
      loyalty: 30,
      consistency: 48,
      leadership: 38,
      vanity: 86,
      resilience: 42,
      sociability: 44,
      discipline: 35,
      competitiveness: 90,
    },
    specialTraits: ['Temperamental', 'Ambicioso'],
    ambition: 'Quer ser a estrela do time',
  };

  // Renewal tolerance: loyal player accepts noticeably lower wage multiplier than ambitious/vain player
  const modA = getBehavioralRenewalModifiers(cloneState, pA.id);
  const modB = getBehavioralRenewalModifiers(cloneState, pB.id);
  assert.ok(
    modA.wageToleranceMultiplier < modB.wageToleranceMultiplier,
    `Expected loyal multiplier (${modA.wageToleranceMultiplier}) < ambitious/vain (${modB.wageToleranceMultiplier})`,
  );

  // Challenging professionalism in a chained conversation yields opposite reactions!
  const dlgA1 = startChainedDialogue(cloneState, { targetType: 'player', entityId: pA.id });
  const resA = advanceChainedDialogueTurn(dlgA1.state, pA.id, 'c_profissionalismo');

  const dlgB1 = startChainedDialogue(cloneState, { targetType: 'player', entityId: pB.id });
  const resB = advanceChainedDialogueTurn(dlgB1.state, pB.id, 'c_profissionalismo');

  const trustDeltaA =
    (resA.state.players[pA.id].behavior!.coachRelation.trust) -
    (cloneState.players[pA.id].behavior!.coachRelation.trust);
  const trustDeltaB =
    (resB.state.players[pB.id].behavior!.coachRelation.trust) -
    (cloneState.players[pB.id].behavior!.coachRelation.trust);

  assert.ok(trustDeltaA > 0, `Expected professional player to respond positively (delta=${trustDeltaA})`);
  assert.ok(trustDeltaB < 0, `Expected temperamental player to react poorly (delta=${trustDeltaB})`);

  // Qualitative summary never exposes raw numeric wall
  const qualA = describePlayerPersonalityQualitative(cloneState.players[pA.id]);
  assert.ok(qualA.summary.length > 20);
  assert.ok(qualA.tendencies.length >= 1);
});

test('2 & 5. Multi-turn chained conversations create promises, remember broken promises, and impact future renewals', () => {
  const base = createNewGameState('palmeiras');
  const club = base.clubs[base.userClubId];
  const benchPlayer = Object.values(base.players).find(
    (p) =>
      p.clubId === base.userClubId &&
      isSeniorSquadPlayer(p) &&
      !club.tactics.starterIds.includes(p.id),
  );
  assert.ok(benchPlayer, 'Should find a bench player');

  // Turn 1: Start dialogue & promise opportunities
  const started = startChainedDialogue(base, {
    targetType: 'player',
    entityId: benchPlayer.id,
    situationKind: 'reserva_insatisfeito',
  });
  assert.ok(started.session);
  assert.equal(started.session.turn, 1);
  assert.equal(started.session.status, 'ativa');

  const afterTurn1 = advanceChainedDialogueTurn(started.state, benchPlayer.id, 'c_prometer');
  assert.equal(afterTurn1.session?.turn, 2);
  assert.equal(afterTurn1.session?.status, 'ativa');
  assert.ok(
    afterTurn1.state.players[benchPlayer.id].behavior!.activePromises.some(
      (pr) => pr.status === 'ativa',
    ),
    'Should register an active behavioral promise',
  );

  // Turn 2: Close conversation constructively
  const afterTurn2 = advanceChainedDialogueTurn(afterTurn1.state, benchPlayer.id, 'c_t2_acordo');
  assert.equal(afterTurn2.session?.status, 'concluida');
  assert.ok((afterTurn2.session?.messages.length ?? 0) >= 5);

  // Force promise deadline breach without playing the player
  const breached = structuredClone(afterTurn2.state);
  const pr = breached.players[benchPlayer.id].behavior!.activePromises[0];
  pr.deadlineRound = breached.currentRound;
  const afterEval = advanceBehavioralRound(breached, breached.currentRound);
  const updatedP = afterEval.players[benchPlayer.id];
  assert.equal(updatedP.behavior!.activePromises[0].status, 'quebrada');
  assert.ok(
    updatedP.behavior!.memories.some((m) => m.kind === 'promessa_quebrada'),
    'Broken promise must be stored in compact memory',
  );

  // Subsequent conversation remembers the broken promise!
  const followUp = startChainedDialogue(afterEval, {
    targetType: 'player',
    entityId: benchPlayer.id,
    situationKind: 'iniciativa_treinador',
  });
  assert.ok(
    followUp.session?.messages[0].text.toLowerCase().includes('promessa'),
    'Opening line must recall broken promise from memory',
  );

  // If trust drops below 40 after broken promise, player refuses automatic contract renewal
  const lowTrustState = structuredClone(afterEval);
  lowTrustState.players[benchPlayer.id].behavior!.coachRelation.trust = 32;
  const renewAttempt = executePresidentConversation(
    lowTrustState,
    'players',
    benchPlayer.id,
    'player_renew',
  );
  assert.ok(
    (renewAttempt.impactSummary || '').toLowerCase().includes('recusou'),
    `Expected renewal refusal, got: ${renewAttempt.impactSummary}`,
  );
});

test('3. Dressing room dynamics (mentorship, friendships, conflicts & mediation) affect atmosphere and memory', () => {
  const base = createNewGameState('flamengo');
  const dr = base.behaviorSystem?.dressingRooms?.[base.userClubId];
  assert.ok(dr, 'Dressing room must be initialized');
  assert.ok(dr.captainId, 'Captain should be elected');
  assert.ok(dr.relations.length >= 3, 'Initial balanced relations should exist');
  assert.ok(dr.affinityGroups.length >= 1, 'Affinity groups should exist');

  // Inject an active conflict and verify mediation resolves it and boosts atmosphere
  const withConflict = structuredClone(base);
  const seniors = Object.values(withConflict.players).filter(
    (p) => p.clubId === withConflict.userClubId && isSeniorSquadPlayer(p),
  );
  const a = seniors[0];
  const b = seniors[1];
  withConflict.behaviorSystem!.dressingRooms[withConflict.userClubId].relations.push({
    id: `rel_test_conflict_${a.id}_${b.id}`,
    clubId: withConflict.userClubId,
    playerAId: a.id,
    playerBId: b.id,
    type: 'conflito',
    strength: -65,
    startedSeason: 1,
    startedRound: 1,
    lastUpdatedRound: 1,
    note: 'Atrito de teste',
  });

  const dlg = startChainedDialogue(withConflict, {
    targetType: 'player',
    entityId: a.id,
    situationKind: 'conflito_vestiario',
    relatedPlayerId: b.id,
  });
  const mediated = advanceChainedDialogueTurn(dlg.state, a.id, 'c_mediar');
  const resolvedRel = mediated.state.behaviorSystem!.dressingRooms[withConflict.userClubId].relations.find(
    (r) => r.id === `rel_test_conflict_${a.id}_${b.id}`,
  );
  assert.equal(resolvedRel?.type, 'respeito', 'Mediation should convert active conflict to respect');
  assert.ok(
    mediated.state.players[a.id].behavior!.memories.some((m) => m.kind === 'reconciliacao'),
    'Reconciliation must be recorded in player memory',
  );
});

test('4, 6 & 7. Multi-round simulation generates controlled personal life events, agent outreaches, and deduplicated news', () => {
  let state = createNewGameState('corinthians');
  const seenPersonalEventIds = new Set<string>();
  let agentOutreachesSeen = 0;

  for (let r = 0; r < 10; r++) {
    state = advanceRoundAndSimulateOthers(state);
    for (const p of Object.values(state.players)) {
      if (p.clubId !== state.userClubId) continue;
      for (const rec of p.behavior?.personalLife.eventHistory || []) {
        seenPersonalEventIds.add(rec.id);
      }
    }
    if ((state.behaviorSystem?.agentOutreaches.length || 0) > 0) agentOutreachesSeen++;
  }

  // Under calibrated realistic frequency (~1.44 common events per 38-round season, 13.48% empty seasons),
  // 0 events in a 10-round slice is normal; ensure sparsity (no spam) instead of forcing an event.
  assert.ok(
    seenPersonalEventIds.size <= 2,
    `Expected sparse personal life events over 10 rounds (0..2), got ${seenPersonalEventIds.size}`,
  );
  assert.ok(agentOutreachesSeen >= 1, 'Expected at least 1 proactive agent outreach over 10 rounds');

  // Deterministically verify personal life event generation, effects, memory, and history
  const targetPlayer = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  )!;
  const prevMorale = targetPlayer.morale;
  const prevStability = targetPlayer.behavior!.personalLife.familyStability;
  const eventRes = applyPersonalLifeEvent(state, targetPlayer.id, 'conquista_pessoal', {
    round: state.currentRound,
  });
  assert.equal(eventRes.applied, true, 'Deterministic personal life event must apply cleanly');
  const updatedTarget = eventRes.state.players[targetPlayer.id];
  assert.equal(updatedTarget.behavior!.personalLife.activeEffect?.kind, 'conquista_pessoal');
  assert.ok(updatedTarget.morale >= prevMorale, 'Positive personal milestone should preserve or boost morale');
  assert.ok(
    updatedTarget.behavior!.personalLife.familyStability >= prevStability,
    'Positive personal milestone should preserve or boost family stability',
  );
  assert.ok(
    updatedTarget.behavior!.memories.some((m) => m.kind === 'vida_pessoal'),
    'Personal life event must record a memory entry',
  );
  assert.ok(
    (updatedTarget.behavior!.personalLife.eventHistory || []).some((h) => h.kind === 'conquista_pessoal'),
    'Personal life event must be persisted in eventHistory',
  );

  // Verify news feed has zero duplicate IDs (including after deterministic personal event)
  const ids = eventRes.state.newsFeed.map((n) => n.id);
  assert.equal(new Set(ids).size, ids.length, 'News feed must never contain duplicate article IDs');

  // Test responding to an agent outreach updates agentRelations
  const outreach = state.behaviorSystem!.agentOutreaches[0];
  const prevScore = state.negotiations?.agentRelations?.[outreach.agentId]?.score ?? 55;
  const agDlg = startChainedDialogue(state, {
    targetType: 'agent',
    entityId: outreach.agentId,
    situationId: outreach.id,
    situationKind: outreach.kind === 'convite_social' ? 'convite_empresario' : 'abordagem_empresario',
    relatedPlayerId: outreach.playerId,
  });
  assert.ok(agDlg.session);
  const firstChoiceId = agDlg.session.availableChoices[0].id;
  const agTurn1 = advanceChainedDialogueTurn(agDlg.state, outreach.agentId, firstChoiceId);
  const nextScore = agTurn1.state.negotiations?.agentRelations?.[outreach.agentId]?.score ?? 55;
  assert.notEqual(nextScore, prevScore, 'Agent dialogue must update agentRelations score');
});

test('8, 9 & 10. Multi-season persistence, youth academy support, match modifiers, and legacy save migration', () => {
  const fresh = createNewGameState('flamengo');

  // 9. Works for youth academy players too
  const youth = Object.values(fresh.players).find(
    (p) => p.clubId === fresh.userClubId && isYouthAcademyPlayer(p),
  );
  assert.ok(youth, 'Should have youth academy players');
  assert.ok(youth.behavior, 'Youth player must have behavioral profile');
  const youthOverview = getPlayerBehavioralOverview(fresh, youth);
  assert.ok(youthOverview.coachStatusLabel.length > 3);

  const youthDlg = startChainedDialogue(fresh, {
    targetType: 'player',
    entityId: youth.id,
    situationKind: 'oportunidade_base',
  });
  assert.ok(youthDlg.session, 'Must be able to hold chained dialogue with youth academy player');

  // Match behavioral modifiers stay gradual and bounded
  const matchMods = computeMatchBehavioralModifiers(fresh, fresh.userClubId);
  assert.ok(Math.abs(matchMods.teamCohesionMod) <= 0.03);
  assert.ok(matchMods.leadershipAuraMod >= 0 && matchMods.leadershipAuraMod <= 0.025);

  // 8. Multi-season memory persistence
  const senior = Object.values(fresh.players).find(
    (p) => p.clubId === fresh.userClubId && isSeniorSquadPlayer(p) && p.age <= 26,
  )!;
  const withMemory = {
    ...fresh,
    players: {
      ...fresh.players,
      [senior.id]: recordPlayerMemory(fresh.players[senior.id], {
        id: 'mem_landmark_s1',
        season: 1,
        round: 5,
        kind: 'decisao',
        summary: 'Recebeu voto de confiança decisivo na temporada 1.',
        sentiment: 'positivo',
        impactWeight: 9,
      }),
    },
  };
  const nextSeasonState = startNextSeason(withMemory);
  assert.equal(nextSeasonState.season, 2);
  assert.ok(
    nextSeasonState.players[senior.id]?.behavior?.memories.some((m) => m.id === 'mem_landmark_s1'),
    'Important player memories must persist across seasons',
  );

  // Join integration hook works cleanly
  const afterJoin = onPlayerJoinedUserClub(nextSeasonState, youth.id, 'youth_promotion');
  assert.ok(
    afterJoin.players[youth.id].behavior!.memories.some((m) => m.kind === 'decisao'),
    'Promotion/join hook should record arrival memory',
  );

  // 10. Legacy save migration (strip behaviorSystem, player.behavior, and extended personality axes)
  const legacySave = structuredClone(fresh);
  delete legacySave.behaviorSystem;
  for (const p of Object.values(legacySave.players)) {
    delete p.behavior;
    if (p.personality) {
      delete p.personality.leadership;
      delete p.personality.vanity;
      delete p.personality.resilience;
      delete p.personality.sociability;
      delete p.personality.discipline;
      delete p.personality.competitiveness;
    }
  }

  const migrated = migrateBehavioralSystemState(legacySave);
  assert.ok(migrated.behaviorSystem, 'Legacy save must gain behaviorSystem safely');
  const migratedSenior = migrated.players[senior.id];
  assert.ok(migratedSenior.behavior, 'Legacy senior player must gain behavioral profile');
  assert.equal(typeof migratedSenior.personality.leadership, 'number');
  assert.equal(typeof migratedSenior.personality.resilience, 'number');
  assert.equal(typeof migratedSenior.personality.discipline, 'number');
});
