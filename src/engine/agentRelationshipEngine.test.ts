import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  AgentOutreachItem,
  ChainedDialogueSession,
  GameState,
  Player,
  PlayerAgent,
} from '../types/game';
import { createNewGameState } from './seasonEngine';
import {
  advanceBehavioralRound,
  advanceBehavioralSeason,
  advanceChainedDialogueTurn,
  AGENT_OUTREACH_COOLDOWN_ROUNDS,
  computeIgnoredOutreachOutcome,
  deriveAgentProfile,
  evaluateAgentOutreachesForRound,
  hasActiveOfficialNegotiation,
  isAgentOutreachOnCooldown,
  isAgentOutreachStillValid,
  makeAgentOutreachCooldownKey,
  MAX_AGENT_OUTREACH_COOLDOWN_ENTRIES,
  MAX_IGNORED_OUTREACH_IDS,
  MAX_RETAINED_OUTREACHES,
  migrateBehavioralSystemState,
  recordAgentOutreachCooldown,
  resolveSuggestedNegotiationAction,
  startChainedDialogue,
} from './playerBehaviorEngine';
import { getEligibleLoanDestinations } from './loanEligibility';
import { getAgentForPlayer, openOrResumeNegotiation } from './negotiationEngine';
import { isPlayerActive, isSeniorSquadPlayer } from './playerEligibility';
import { migrateParsedSave } from './saveMigration';
import { sendAgentConversationTurn } from '../ai/agentAI';

const BASE_STATE = createNewGameState('flamengo');

function cloneBase(): GameState {
  return structuredClone(BASE_STATE);
}

function getSeniorWithAgent(state: GameState): { player: Player; agent: PlayerAgent } {
  const player = Object.values(state.players)
    .filter(
      (p) =>
        p.clubId === state.userClubId &&
        isSeniorSquadPlayer(p) &&
        isPlayerActive(p) &&
        !p.activeLoan,
    )
    .sort((a, b) => a.id.localeCompare(b.id))[0];
  assert.ok(player);
  return { player, agent: getAgentForPlayer(state, player) };
}

function getExternalPlayerWithAgent(state: GameState): { player: Player; agent: PlayerAgent } {
  const userClub = state.clubs[state.userClubId];
  const player = Object.values(state.players)
    .filter(
      (p) =>
        p.clubId !== state.userClubId &&
        isSeniorSquadPlayer(p) &&
        isPlayerActive(p) &&
        !p.activeLoan &&
        p.overall >= Math.max(58, userClub.reputation - 8) &&
        p.overall <= userClub.reputation + 8,
    )
    .sort((a, b) => a.id.localeCompare(b.id))[0];
  assert.ok(player);
  return { player, agent: getAgentForPlayer(state, player) };
}

function makeOutreach(
  state: GameState,
  agent: PlayerAgent,
  overrides: Partial<AgentOutreachItem> = {},
): AgentOutreachItem {
  return {
    id: `out_test_${agent.id}_${overrides.kind || 'sondar_renovacao'}`,
    agentId: agent.id,
    agentName: agent.name,
    agencyName: agent.agencyName,
    kind: 'sondar_renovacao',
    headline: `${agent.name} entra em contato`,
    summary: 'Contato contextualizado de teste.',
    contextNote: 'Último ano de vínculo com o clube.',
    desiredOutcome: 'Alinhar interesse em renovação contratual oficial.',
    credibilityHint: 'Credibilidade moderada',
    season: state.season,
    round: state.currentRound,
    expiresRound: state.currentRound + 3,
    status: 'pendente',
    ...overrides,
  };
}

test('1. Spontaneous agent outreaches always carry factual contextual justification', () => {
  const state = cloneBase();
  const { player, agent } = getSeniorWithAgent(state);

  // Trigger renewal outreach by putting client in final contract year
  state.players[player.id] = {
    ...player,
    contractYears: 1,
    isTransferListed: false,
  };
  state.clubs[state.userClubId].tactics.starterIds = [
    player.id,
    ...state.clubs[state.userClubId].tactics.starterIds.filter((id) => id !== player.id),
  ];

  const evalRes = evaluateAgentOutreachesForRound({
    state: { ...state, currentRound: 10 },
    system: {
      ...state.behaviorSystem!,
      lastAgentOutreachRound: 0,
      agentOutreachLastEvaluatedKey: undefined,
    },
    negotiations: state.negotiations!,
    players: state.players,
    userClubId: state.userClubId,
    completedRound: 9,
    existingPendingOutreaches: [],
  });

  assert.equal(evalRes.outreaches.length, 1);
  const item = evalRes.outreaches[0];
  assert.ok(item.contextNote && item.contextNote.length > 8);
  assert.ok(item.desiredOutcome && item.desiredOutcome.length > 8);
  assert.ok(item.credibilityHint && item.credibilityHint.length > 5);
  assert.ok(agent.id.length > 0);
});

test('2. Agents exhibit genuinely distinct behavioral profiles and negotiation reactions', () => {
  const state = cloneBase();
  const agents = Object.values(state.negotiations!.agents);
  const aggressive = agents.find((a) => deriveAgentProfile(a).archetype === 'comercial_agressivo')!;
  const conciliator = agents.find((a) => deriveAgentProfile(a).archetype === 'conciliador')!;
  assert.ok(aggressive && conciliator);
  assert.notEqual(deriveAgentProfile(aggressive).archetype, deriveAgentProfile(conciliator).archetype);
  assert.ok(
    deriveAgentProfile(aggressive).frictionSensitivity >
      deriveAgentProfile(conciliator).frictionSensitivity,
  );

  // Same CEO boundary message causes harder friction on commercial_agressivo than conciliador
  const sAgg = cloneBase();
  sAgg.negotiations!.agentRelations[aggressive.id] = {
    ...(sAgg.negotiations!.agentRelations[aggressive.id] || {
      entityId: aggressive.id,
      entityType: 'agent',
      completedDeals: 0,
      failedNegotiations: 0,
      rejectedOffers: 0,
      promisesKept: 0,
      promisesBroken: 0,
      rivalryLevel: 0,
      lastInteractionSeason: 1,
      lastInteractionRound: 1,
    }),
    score: 55,
  };
  const sCon = cloneBase();
  sCon.negotiations!.agentRelations[conciliator.id] = {
    ...(sCon.negotiations!.agentRelations[conciliator.id] || {
      entityId: conciliator.id,
      entityType: 'agent',
      completedDeals: 0,
      failedNegotiations: 0,
      rejectedOffers: 0,
      promisesKept: 0,
      promisesBroken: 0,
      rivalryLevel: 0,
      lastInteractionSeason: 1,
      lastInteractionRound: 1,
    }),
    score: 55,
  };

  const dAgg = startChainedDialogue(sAgg, { targetType: 'agent', entityId: aggressive.id });
  const dCon = startChainedDialogue(sCon, { targetType: 'agent', entityId: conciliator.id });
  const limAgg = dAgg.session!.availableChoices.find((c) => c.intent === 'estabelecer_limites')!;
  const limCon = dCon.session!.availableChoices.find((c) => c.intent === 'estabelecer_limites')!;
  const rAgg = advanceChainedDialogueTurn(dAgg.state, aggressive.id, limAgg.id);
  const rCon = advanceChainedDialogueTurn(dCon.state, conciliator.id, limCon.id);

  const aggDrop = 55 - rAgg.state.negotiations!.agentRelations[aggressive.id].score;
  const conDrop = 55 - rCon.state.negotiations!.agentRelations[conciliator.id].score;
  assert.ok(aggDrop > conDrop, `Expected aggressive drop (${aggDrop}) > conciliator (${conDrop})`);
});

test('3. Multi-turn agent dialogues preserve history, unveil new info, and terminate at maxTurns', () => {
  const state = cloneBase();
  const { player, agent } = getSeniorWithAgent(state);
  state.players[player.id] = { ...player, contractYears: 1 };
  const outreach = makeOutreach(state, agent, {
    kind: 'interesse_mercado',
    playerId: player.id,
    playerName: player.name,
    interestedClubName: 'Clube Europeu',
  });
  state.behaviorSystem!.agentOutreaches = [outreach];

  const opened = startChainedDialogue(state, {
    targetType: 'agent',
    entityId: agent.id,
    situationId: outreach.id,
  });
  assert.ok(opened.session);
  assert.equal(opened.session!.maxTurns, 3);
  assert.equal(opened.session!.infoRevealed, false);

  // Turn 1: solicitar_informacoes reveals new info and continues to turn 2
  const askInfo = opened.session!.availableChoices.find(
    (c) => c.intent === 'solicitar_informacoes',
  )!;
  const t1 = advanceChainedDialogueTurn(opened.state, agent.id, askInfo.id);
  assert.equal(t1.session!.status, 'ativa');
  assert.equal(t1.session!.turn, 2);
  assert.equal(t1.session!.infoRevealed, true);
  assert.equal(t1.session!.messages.length, 3);

  // Turn 2: contraproposta continues to turn 3
  const counter = t1.session!.availableChoices.find((c) => c.intent === 'contraproposta')!;
  const t2 = advanceChainedDialogueTurn(t1.state, agent.id, counter.id);
  assert.equal(t2.session!.status, 'ativa');
  assert.equal(t2.session!.turn, 3);
  assert.equal(t2.session!.messages.length, 5);

  // Turn 3: closes cleanly (no infinite loop)
  const endChoice = t2.session!.availableChoices[0];
  const t3 = advanceChainedDialogueTurn(t2.state, agent.id, endChoice.id);
  assert.equal(t3.session!.status, 'concluida');
  assert.equal(t3.session!.availableChoices.length, 0);
  assert.deepEqual(t3.session!.chosenIntents, [
    'solicitar_informacoes',
    'contraproposta',
    endChoice.intent,
  ]);
});

test('4. CEO responses produce calibrated, coherent consequences across relationship records', () => {
  const state = cloneBase();
  const agents = Object.values(state.negotiations!.agents);
  const patient = agents.find((a) => a.patience >= 4)!;
  const impatient = agents.find((a) => a.patience <= 2)!;
  assert.ok(patient && impatient);

  const runTimeCheck = (agent: PlayerAgent) => {
    const work = cloneBase();
    work.negotiations!.agentRelations[agent.id] = {
      entityId: agent.id,
      entityType: 'agent',
      score: 55,
      completedDeals: 0,
      failedNegotiations: 0,
      rejectedOffers: 0,
      promisesKept: 0,
      promisesBroken: 0,
      rivalryLevel: 0,
      lastInteractionSeason: 1,
      lastInteractionRound: 1,
    };
    const opened = startChainedDialogue(work, { targetType: 'agent', entityId: agent.id });
    const askTime = opened.session!.availableChoices.find((c) => c.intent === 'pedir_tempo')!;
    const after = advanceChainedDialogueTurn(opened.state, agent.id, askTime.id);
    return after.state.negotiations!.agentRelations[agent.id].score - 55;
  };

  assert.ok(runTimeCheck(patient) >= 0);
  assert.ok(runTimeCheck(impatient) < 0);
});

test('5. Promises are recorded for valid players and impossible promises are prevented', () => {
  const state = cloneBase();
  const club = state.clubs[state.userClubId];
  const bench = Object.values(state.players).find(
    (p) =>
      p.clubId === state.userClubId &&
      isSeniorSquadPlayer(p) &&
      !club.tactics.starterIds.includes(p.id) &&
      p.behavior &&
      p.behavior.activePromises.length === 0,
  )!;
  assert.ok(bench);

  // Valid player gets promise registered
  const sValid = cloneBase();
  sValid.currentRound = 3;
  const dValid = startChainedDialogue(sValid, {
    targetType: 'player',
    entityId: bench.id,
    situationKind: 'reserva_insatisfeito',
  });
  const promChoice = dValid.session!.availableChoices.find(
    (c) => c.intent === 'prometer_oportunidades',
  )!;
  const afterValid = advanceChainedDialogueTurn(dValid.state, bench.id, promChoice.id);
  assert.equal(afterValid.state.players[bench.id].behavior!.activePromises.length, 1);

  // Transfer-listed player must NOT receive an impossible opportunity promise
  const sListed = cloneBase();
  sListed.currentRound = 3;
  sListed.players[bench.id] = { ...sListed.players[bench.id], isTransferListed: true };
  const dListed = startChainedDialogue(sListed, {
    targetType: 'player',
    entityId: bench.id,
    situationKind: 'reserva_insatisfeito',
  });
  const promChoice2 = dListed.session!.availableChoices.find(
    (c) => c.intent === 'prometer_oportunidades',
  )!;
  const afterListed = advanceChainedDialogueTurn(dListed.state, bench.id, promChoice2.id);
  assert.equal(afterListed.state.players[bench.id].behavior!.activePromises.length, 0);
});

test('6. Negotiations route through official negotiationEngine without duplicating financial logic', () => {
  const state = cloneBase();
  const { player: extPlayer, agent } = getExternalPlayerWithAgent(state);
  const outreach = makeOutreach(state, agent, {
    kind: 'apresentar_jogador',
    playerId: extPlayer.id,
    playerName: extPlayer.name,
  });
  state.behaviorSystem!.agentOutreaches = [outreach];

  const opened = startChainedDialogue(state, {
    targetType: 'agent',
    entityId: agent.id,
    situationId: outreach.id,
  });
  assert.equal(opened.session!.suggestedNegotiationPlayerId, extPlayer.id);
  assert.equal(opened.session!.suggestedNegotiationMode, 'transfer');

  const routeChoice = opened.session!.availableChoices.find(
    (c) => c.intent === 'encaminhar_negociacao',
  )!;
  const afterDlg = advanceChainedDialogueTurn(opened.state, agent.id, routeChoice.id);
  assert.equal(afterDlg.state.players[extPlayer.id].clubId, extPlayer.clubId);
  assert.equal(hasActiveOfficialNegotiation(afterDlg.state, extPlayer.id), false);

  // Official negotiation opens via negotiationEngine.ts
  const official = openOrResumeNegotiation(afterDlg.state, extPlayer.id);
  assert.ok(official.session, official.error || 'Expected official session');
  assert.equal(hasActiveOfficialNegotiation(official.state, extPlayer.id), true);
});

test('7. Zero unauthorized administrative or sporting mutations occur during agent dialogues', () => {
  const state = cloneBase();
  const { player, agent } = getSeniorWithAgent(state);
  state.players[player.id] = { ...player, contractYears: 1 };
  const club = state.clubs[state.userClubId];
  const origBalance = club.balance;
  const origBudget = club.transferBudget;
  const origTactics = structuredClone(club.tactics);
  const origContract = state.players[player.id].contractYears;
  const origWage = state.players[player.id].wage;
  const origListed = state.players[player.id].isTransferListed;

  const outreach = makeOutreach(state, agent, {
    kind: 'sondar_renovacao',
    playerId: player.id,
    playerName: player.name,
  });
  state.behaviorSystem!.agentOutreaches = [outreach];

  const opened = startChainedDialogue(state, {
    targetType: 'agent',
    entityId: agent.id,
    situationId: outreach.id,
  });
  const choice = opened.session!.availableChoices.find(
    (c) => c.intent === 'encaminhar_negociacao',
  )!;
  const after = advanceChainedDialogueTurn(opened.state, agent.id, choice.id);

  assert.equal(after.state.clubs[state.userClubId].balance, origBalance);
  assert.equal(after.state.clubs[state.userClubId].transferBudget, origBudget);
  assert.deepEqual(after.state.clubs[state.userClubId].tactics, origTactics);
  assert.equal(after.state.players[player.id].contractYears, origContract);
  assert.equal(after.state.players[player.id].wage, origWage);
  assert.equal(after.state.players[player.id].isTransferListed, origListed);
});

test('8. Closed conversations are strictly idempotent and never reapply effects', () => {
  const state = cloneBase();
  const { agent } = getSeniorWithAgent(state);
  const opened = startChainedDialogue(state, { targetType: 'agent', entityId: agent.id });
  const closeChoice = opened.session!.availableChoices.find(
    (c) => c.intent === 'estabelecer_limites',
  )!;
  const t1 = advanceChainedDialogueTurn(opened.state, agent.id, closeChoice.id);
  const endChoice = t1.session!.availableChoices.find(
    (c) => c.intent === 'recusar_justificativa',
  )!;
  const closed = advanceChainedDialogueTurn(t1.state, agent.id, endChoice.id);
  assert.equal(closed.session!.status, 'concluida');

  const scoreAfterClose = closed.state.negotiations!.agentRelations[agent.id].score;
  const msgCountAfterClose = closed.session!.messages.length;

  const replay = advanceChainedDialogueTurn(closed.state, agent.id, endChoice.id);
  assert.equal(replay.state.negotiations!.agentRelations[agent.id].score, scoreAfterClose);
  assert.equal(replay.session!.messages.length, msgCountAfterClose);
});

test('9. Cooldowns and cadence guards prevent excessive agent outreach spam', () => {
  const state = cloneBase();
  const { player, agent } = getSeniorWithAgent(state);
  const kind = 'sondar_renovacao' as const;
  const cdKey = makeAgentOutreachCooldownKey(agent.id, kind, player.id);
  const cd = recordAgentOutreachCooldown({}, cdKey, state.season, 5);
  const minCd = AGENT_OUTREACH_COOLDOWN_ROUNDS[kind];

  assert.equal(isAgentOutreachOnCooldown(cd, cdKey, state.season, 7, minCd, state.totalRounds), true);
  assert.equal(
    isAgentOutreachOnCooldown(cd, cdKey, state.season, 5 + minCd, minCd, state.totalRounds),
    false,
  );
  // Cross-season rollover cooldown respected
  const endCd = recordAgentOutreachCooldown({}, cdKey, state.season, state.totalRounds - 1);
  assert.equal(
    isAgentOutreachOnCooldown(endCd, cdKey, state.season + 1, 2, minCd, state.totalRounds),
    true,
  );

  // Same-round reprocessing guard
  const dup = evaluateAgentOutreachesForRound({
    state: { ...state, currentRound: 10 },
    system: { ...state.behaviorSystem!, agentOutreachLastEvaluatedKey: `ag_s${state.season}_r9` },
    negotiations: state.negotiations!,
    players: state.players,
    userClubId: state.userClubId,
    completedRound: 9,
    existingPendingOutreaches: [],
  });
  assert.equal(dup.outreaches.length, 0);
});

test('10. Expired or invalidated outreaches and conversations cannot be opened or concluded', () => {
  const state = cloneBase();
  const { player, agent } = getSeniorWithAgent(state);
  const otherClubId = Object.keys(state.clubs).find((id) => id !== state.userClubId)!;

  // Expired outreach cannot open
  const expiredOut = makeOutreach(state, agent, {
    id: 'out_exp_1',
    playerId: player.id,
    season: state.season,
    round: 1,
    expiresRound: 1,
  });
  state.currentRound = 5;
  state.behaviorSystem!.agentOutreaches = [expiredOut];
  assert.equal(
    startChainedDialogue(state, {
      targetType: 'agent',
      entityId: agent.id,
      situationId: expiredOut.id,
    }).session,
    null,
  );

  // Outreach for transferred player is invalid
  const sMoved = cloneBase();
  const moveOut = makeOutreach(sMoved, agent, {
    id: 'out_moved_1',
    playerId: player.id,
    kind: 'questionar_situacao',
    expiresRound: sMoved.currentRound + 3,
  });
  sMoved.players[player.id] = { ...sMoved.players[player.id], clubId: otherClubId };
  assert.equal(isAgentOutreachStillValid(sMoved, moveOut).valid, false);

  // Expired active dialogue blocks late mutations
  const sDlgExp = cloneBase();
  const opened = startChainedDialogue(sDlgExp, { targetType: 'agent', entityId: agent.id });
  opened.state.currentRound = (opened.session!.expiresRound ?? 1) + 2;
  const prevScore = opened.state.negotiations!.agentRelations[agent.id]?.score ?? 55;
  const firstChoice = opened.session!.availableChoices[0];
  const blocked = advanceChainedDialogueTurn(opened.state, agent.id, firstChoice.id);
  assert.equal(blocked.session!.status, 'concluida');
  assert.equal(
    blocked.state.negotiations!.agentRelations[agent.id]?.score ?? 55,
    prevScore,
  );
});

test('11. Legacy saves without Etapa 7 agent fields migrate and execute cleanly', () => {
  const legacy = cloneBase();
  const beh = legacy.behaviorSystem as unknown as Record<string, unknown>;
  delete beh.agentOutreachCooldowns;
  delete beh.agentOutreachLastEvaluatedKey;
  delete beh.ignoredOutreachIds;

  const migrated = migrateBehavioralSystemState(legacy);
  assert.equal(migrated.behaviorSystem!.agentOutreachCooldowns, undefined);
  assert.equal(migrated.behaviorSystem!.ignoredOutreachIds, undefined);

  const fullMigrated = migrateParsedSave(legacy);
  assert.ok(fullMigrated?.behaviorSystem);

  const afterRound = advanceBehavioralRound(fullMigrated!, 2);
  assert.ok(afterRound.behaviorSystem);
  assert.equal(typeof afterRound.behaviorSystem!.agentOutreachCooldowns, 'object');
  assert.ok(Array.isArray(afterRound.behaviorSystem!.ignoredOutreachIds));
});

test('12. System works completely without generative AI availability', async () => {
  const state = cloneBase();
  const { agent } = getSeniorWithAgent(state);

  const aiFailure = await sendAgentConversationTurn({
    state,
    agentId: agent.id,
    userMessage: 'Qual a situação atual?',
    client: async () => ({
      ok: false,
      error: {
        code: 'MISSING_API_KEY',
        message: 'IA indisponível',
        statusCode: 503,
        retryable: false,
        attempts: 1,
      },
    }),
  });
  assert.equal(aiFailure.ok, false);

  // Deterministic chained dialogue fallback runs end-to-end with zero AI calls
  const dlg = startChainedDialogue(state, { targetType: 'agent', entityId: agent.id });
  assert.ok(dlg.session);
  const c1 = dlg.session!.availableChoices.find((c) => c.intent === 'solicitar_informacoes')!;
  const t1 = advanceChainedDialogueTurn(dlg.state, agent.id, c1.id);
  const c2 = t1.session!.availableChoices.find((c) => c.intent === 'recusar_justificativa')!;
  const t2 = advanceChainedDialogueTurn(t1.state, agent.id, c2.id);
  assert.equal(t2.session!.status, 'concluida');
  assert.ok(t2.impactSummary.length > 0);
});

test('13. Multi-season simulation keeps outreaches, cooldowns, and ignored logs strictly bounded', () => {
  let state = cloneBase();
  const { agent } = getSeniorWithAgent(state);

  // Verify ignored outreach wear is moderate and calibrated
  const worn = computeIgnoredOutreachOutcome(
    state.negotiations!.agentRelations[agent.id],
    agent,
    makeOutreach(state, agent, { kind: 'alerta_insatisfacao' }),
    state.season,
    2,
  );
  const baseScore = state.negotiations!.agentRelations[agent.id]?.score ?? 55;
  assert.ok(baseScore - worn.score >= 1 && baseScore - worn.score <= 8);

  for (let s = 1; s <= 6; s++) {
    state = { ...state, season: s };
    for (let r = 1; r <= 12; r++) {
      state = { ...state, currentRound: r };
      state = advanceBehavioralRound(state, r);
      const sys = state.behaviorSystem!;
      assert.ok(sys.agentOutreaches.length <= MAX_RETAINED_OUTREACHES);
      assert.ok(
        Object.keys(sys.agentOutreachCooldowns || {}).length <= MAX_AGENT_OUTREACH_COOLDOWN_ENTRIES,
      );
      assert.ok((sys.ignoredOutreachIds || []).length <= MAX_IGNORED_OUTREACH_IDS);
      assert.ok(sys.recentDialogueSummaries.length <= 20);
    }
    state = advanceBehavioralSeason(state, s, s + 1);
    assert.equal(state.behaviorSystem!.agentOutreaches.length, 0);
    assert.equal((state.behaviorSystem!.ignoredOutreachIds || []).length, 0);
    assert.equal(state.behaviorSystem!.agentOutreachLastEvaluatedKey, undefined);
  }
});

test('14. Squad availability and governance remain intact across agent outreaches', () => {
  let state = cloneBase();
  const origActive = Object.values(state.players).filter(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p) && isPlayerActive(p),
  ).length;
  const origStarters = structuredClone(state.clubs[state.userClubId].tactics.starterIds);

  for (let r = 2; r <= 12; r++) {
    state = { ...state, currentRound: r };
    state = advanceBehavioralRound(state, r);
  }

  const afterActive = Object.values(state.players).filter(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p) && isPlayerActive(p),
  ).length;
  assert.equal(afterActive, origActive);
  assert.deepEqual(state.clubs[state.userClubId].tactics.starterIds, origStarters);
});

function makeConcludedDialogue(
  state: GameState,
  overrides: Partial<ChainedDialogueSession>,
): ChainedDialogueSession {
  return {
    id: 'dlg_test_fwd',
    targetType: 'agent',
    entityId: 'ag_test',
    entityName: 'Empresário Teste',
    entitySubtitle: 'Agência Teste',
    situationKind: 'abordagem_empresario',
    initiatedBy: 'character',
    title: 'Teste de encaminhamento',
    season: state.season,
    round: state.currentRound,
    turn: 2,
    maxTurns: 2,
    status: 'concluida',
    messages: [],
    availableChoices: [],
    chosenIntents: [],
    ...overrides,
  };
}

function addUserDepthPlayer(state: GameState, id = 'p_test_agent_depth_33'): void {
  const template = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p) && isPlayerActive(p) && !p.activeLoan,
  );
  assert.ok(template, 'Expected template senior player');
  state.players[id] = {
    ...structuredClone(template),
    id,
    name: 'Reserva Profundidade Teste',
    activeLoan: undefined,
    squadLevel: 'senior',
  };
}

function getOwnLoanEligiblePlayer(state: GameState): Player {
  const player = Object.values(state.players)
    .filter(
      (p) =>
        p.clubId === state.userClubId &&
        isSeniorSquadPlayer(p) &&
        isPlayerActive(p) &&
        !p.activeLoan &&
        getEligibleLoanDestinations(state, p.id).length > 0,
    )
    .sort((a, b) => a.id.localeCompare(b.id))[0];
  assert.ok(player, 'Expected at least one senior player eligible for outgoing loan');
  return player;
}

test('15. Expired agent outreach that lost contextual validity closes with zero penalty', () => {
  const state = cloneBase();
  const { player, agent } = getSeniorWithAgent(state);
  // Contract already extended (>= 3 years) invalidates sondar_renovacao
  state.players[player.id] = { ...player, contractYears: 4 };
  const initialScore = 62;
  state.negotiations!.agentRelations[agent.id] = {
    entityId: agent.id,
    entityType: 'agent',
    score: initialScore,
    completedDeals: 0,
    failedNegotiations: 0,
    rejectedOffers: 0,
    promisesKept: 0,
    promisesBroken: 0,
    rivalryLevel: 0,
    lastInteractionSeason: state.season,
    lastInteractionRound: 1,
  };
  const outreach = makeOutreach(state, agent, {
    id: 'out_exp_invalid_renew',
    kind: 'sondar_renovacao',
    playerId: player.id,
    playerName: player.name,
    season: state.season,
    round: 1,
    expiresRound: 2,
    cooldownKey: makeAgentOutreachCooldownKey(agent.id, 'sondar_renovacao', player.id),
  });
  state.currentRound = 6;
  state.behaviorSystem!.agentOutreaches = [outreach];
  state.behaviorSystem!.ignoredOutreachIds = [];
  state.behaviorSystem!.agentOutreachCooldowns = {};

  const after = advanceBehavioralRound(state, 5);
  const resolved = after.behaviorSystem!.agentOutreaches.find((o) => o.id === outreach.id);
  assert.equal(resolved?.status, 'expirada');
  assert.equal(after.negotiations!.agentRelations[agent.id].score, initialScore);
  assert.equal((after.behaviorSystem!.ignoredOutreachIds || []).includes(outreach.id), false);
  assert.equal(after.behaviorSystem!.agentOutreachCooldowns?.[outreach.cooldownKey!], undefined);
});

test('16. Agent outreach for a transferred player closes with zero penalty even past expiration', () => {
  const state = cloneBase();
  const { player, agent } = getSeniorWithAgent(state);
  const otherClubId = Object.keys(state.clubs).find((id) => id !== state.userClubId)!;
  state.players[player.id] = { ...player, clubId: otherClubId };
  const initialScore = 58;
  state.negotiations!.agentRelations[agent.id] = {
    entityId: agent.id,
    entityType: 'agent',
    score: initialScore,
    completedDeals: 0,
    failedNegotiations: 0,
    rejectedOffers: 0,
    promisesKept: 0,
    promisesBroken: 0,
    rivalryLevel: 0,
    lastInteractionSeason: state.season,
    lastInteractionRound: 1,
  };
  const outreach = makeOutreach(state, agent, {
    id: 'out_moved_before_exp',
    kind: 'questionar_situacao',
    playerId: player.id,
    playerName: player.name,
    season: state.season,
    round: 1,
    expiresRound: 2,
    cooldownKey: makeAgentOutreachCooldownKey(agent.id, 'questionar_situacao', player.id),
  });
  state.currentRound = 6;
  state.behaviorSystem!.agentOutreaches = [outreach];
  state.behaviorSystem!.ignoredOutreachIds = [];
  state.behaviorSystem!.agentOutreachCooldowns = {};

  const after = advanceBehavioralRound(state, 5);
  const resolved = after.behaviorSystem!.agentOutreaches.find((o) => o.id === outreach.id);
  assert.equal(resolved?.status, 'expirada');
  assert.equal(after.negotiations!.agentRelations[agent.id].score, initialScore);
  assert.equal((after.behaviorSystem!.ignoredOutreachIds || []).includes(outreach.id), false);
  assert.equal(after.behaviorSystem!.agentOutreachCooldowns?.[outreach.cooldownKey!], undefined);
});

test('17. Valid expired agent outreach applies consequence once (including cross-season rollover)', () => {
  const state = cloneBase();
  const { player, agent } = getSeniorWithAgent(state);
  state.players[player.id] = { ...player, contractYears: 1, isTransferListed: false };
  const initialScore = 65;
  state.negotiations!.agentRelations[agent.id] = {
    entityId: agent.id,
    entityType: 'agent',
    score: initialScore,
    completedDeals: 0,
    failedNegotiations: 0,
    rejectedOffers: 0,
    promisesKept: 0,
    promisesBroken: 0,
    rivalryLevel: 0,
    lastInteractionSeason: state.season,
    lastInteractionRound: 1,
  };
  const cdKey = makeAgentOutreachCooldownKey(agent.id, 'sondar_renovacao', player.id);
  const outreach = makeOutreach(state, agent, {
    id: 'out_valid_exp',
    kind: 'sondar_renovacao',
    playerId: player.id,
    playerName: player.name,
    season: state.season,
    round: 1,
    expiresRound: 3,
    cooldownKey: cdKey,
  });
  state.currentRound = 5;
  state.behaviorSystem!.agentOutreaches = [outreach];
  state.behaviorSystem!.ignoredOutreachIds = [];
  state.behaviorSystem!.agentOutreachCooldowns = {};

  const after = advanceBehavioralRound(state, 4);
  const resolved = after.behaviorSystem!.agentOutreaches.find((o) => o.id === outreach.id);
  assert.equal(resolved?.status, 'expirada');
  const afterScore = after.negotiations!.agentRelations[agent.id].score;
  assert.ok(afterScore < initialScore, `Expected score drop from ${initialScore}, got ${afterScore}`);
  assert.deepEqual(
    (after.behaviorSystem!.ignoredOutreachIds || []).filter((id) => id === outreach.id),
    [outreach.id],
  );
  assert.ok(after.behaviorSystem!.agentOutreachCooldowns?.[cdKey]);

  // Cross-season expiration check: season + 1 with smaller currentRound is expired
  const crossSeasonState = cloneBase();
  crossSeasonState.players[player.id] = { ...player, contractYears: 1, isTransferListed: false };
  crossSeasonState.season = state.season + 1;
  crossSeasonState.currentRound = 1;
  const crossOutreach = makeOutreach(state, agent, {
    id: 'out_cross_exp',
    kind: 'sondar_renovacao',
    playerId: player.id,
    playerName: player.name,
    season: state.season,
    round: 30,
    expiresRound: 32,
  });
  assert.equal(isAgentOutreachStillValid(crossSeasonState, crossOutreach).valid, false);
  assert.equal(
    isAgentOutreachStillValid(crossSeasonState, crossOutreach, { ignoreExpiration: true }).valid,
    true,
  );
});

test('18. Reprocessing expired agent outreach is strictly idempotent with zero duplicated penalty', () => {
  const state = cloneBase();
  const { player, agent } = getSeniorWithAgent(state);
  state.players[player.id] = { ...player, contractYears: 1, isTransferListed: false };
  const initialScore = 65;
  state.negotiations!.agentRelations[agent.id] = {
    entityId: agent.id,
    entityType: 'agent',
    score: initialScore,
    completedDeals: 0,
    failedNegotiations: 0,
    rejectedOffers: 0,
    promisesKept: 0,
    promisesBroken: 0,
    rivalryLevel: 0,
    lastInteractionSeason: state.season,
    lastInteractionRound: 1,
  };
  const outreach = makeOutreach(state, agent, {
    id: 'out_idem_1',
    kind: 'sondar_renovacao',
    playerId: player.id,
    playerName: player.name,
    season: state.season,
    round: 1,
    expiresRound: 2,
  });
  state.currentRound = 4;
  state.behaviorSystem!.agentOutreaches = [outreach];
  state.behaviorSystem!.ignoredOutreachIds = [];

  const firstPass = advanceBehavioralRound(state, 3);
  const scoreAfterFirst = firstPass.negotiations!.agentRelations[agent.id].score;
  assert.ok(scoreAfterFirst < initialScore);

  // Re-inject the same outreach ID as pendente to verify ignoredOutreachIds idempotency guard
  const replayedInput: GameState = {
    ...firstPass,
    behaviorSystem: {
      ...firstPass.behaviorSystem!,
      agentOutreaches: [outreach],
    },
  };
  const secondPass = advanceBehavioralRound(replayedInput, 3);
  assert.equal(secondPass.negotiations!.agentRelations[agent.id].score, scoreAfterFirst);
  assert.equal(
    (secondPass.behaviorSystem!.ignoredOutreachIds || []).filter((id) => id === outreach.id).length,
    1,
  );
});

test('19. Valid unexpired agent outreach remains pending with zero penalty', () => {
  const state = cloneBase();
  const { player, agent } = getSeniorWithAgent(state);
  state.players[player.id] = { ...player, contractYears: 1, isTransferListed: false };
  const initialScore = 60;
  state.negotiations!.agentRelations[agent.id] = {
    entityId: agent.id,
    entityType: 'agent',
    score: initialScore,
    completedDeals: 0,
    failedNegotiations: 0,
    rejectedOffers: 0,
    promisesKept: 0,
    promisesBroken: 0,
    rivalryLevel: 0,
    lastInteractionSeason: state.season,
    lastInteractionRound: 1,
  };
  const outreach = makeOutreach(state, agent, {
    id: 'out_active_pending',
    kind: 'sondar_renovacao',
    playerId: player.id,
    playerName: player.name,
    season: state.season,
    round: 2,
    expiresRound: 8,
  });
  state.currentRound = 4;
  state.behaviorSystem!.agentOutreaches = [outreach];
  state.behaviorSystem!.ignoredOutreachIds = [];

  const after = advanceBehavioralRound(state, 3);
  const resolved = after.behaviorSystem!.agentOutreaches.find((o) => o.id === outreach.id);
  assert.equal(resolved?.status, 'pendente');
  assert.equal(after.negotiations!.agentRelations[agent.id].score, initialScore);
  assert.equal((after.behaviorSystem!.ignoredOutreachIds || []).includes(outreach.id), false);
});

test('20. Concluded dialogue routes external transfer to official mesa and never treats own player as external buy', () => {
  const state = cloneBase();
  state.currentRound = 1; // Transfer window open
  const { player: extPlayer } = getExternalPlayerWithAgent(state);
  const extSession = makeConcludedDialogue(state, {
    suggestedNegotiationPlayerId: extPlayer.id,
    suggestedNegotiationMode: 'transfer',
  });
  const extAction = resolveSuggestedNegotiationAction(state, extSession);
  assert.ok(extAction);
  assert.equal(extAction!.kind, 'external_transfer');
  assert.equal(extAction!.playerId, extPlayer.id);
  assert.equal(extAction!.resuming, false);

  // When an official negotiation already exists, label switches to resume
  const openedOfficial = openOrResumeNegotiation(state, extPlayer.id);
  assert.ok(openedOfficial.session);
  const resumedAction = resolveSuggestedNegotiationAction(openedOfficial.state, extSession);
  assert.equal(resumedAction?.kind, 'external_transfer');
  assert.equal(resumedAction?.resuming, true);
  assert.equal(resumedAction?.label, 'Retomar Negociação Oficial');

  // Own-club player with transfer mode must NEVER route to external buyer modal
  const { player: ownPlayer } = getSeniorWithAgent(state);
  state.players[ownPlayer.id] = { ...ownPlayer, isTransferListed: false };
  const ownSession = makeConcludedDialogue(state, {
    suggestedNegotiationPlayerId: ownPlayer.id,
    suggestedNegotiationMode: 'transfer',
  });
  const ownAction = resolveSuggestedNegotiationAction(state, ownSession);
  assert.equal(ownAction?.kind, 'internal_market_talk');

  // Already transfer-listed own-club player produces no redundant listing action
  state.players[ownPlayer.id] = { ...ownPlayer, isTransferListed: true };
  assert.equal(resolveSuggestedNegotiationAction(state, ownSession), null);
});

test('21. Concluded dialogue routes own-club loan suggestion to outgoing loan flow', () => {
  const state = cloneBase();
  state.currentRound = 1; // Transfer window open
  addUserDepthPlayer(state, 'p_test_agent_depth_t21');
  const loanPlayer = getOwnLoanEligiblePlayer(state);
  const loanSession = makeConcludedDialogue(state, {
    targetType: 'player',
    entityId: loanPlayer.id,
    situationKind: 'pedido_emprestimo',
    suggestedNegotiationPlayerId: loanPlayer.id,
    suggestedNegotiationMode: 'loan',
  });
  const action = resolveSuggestedNegotiationAction(state, loanSession);
  assert.ok(action);
  assert.equal(action!.kind, 'outgoing_loan');
  assert.equal(action!.playerId, loanPlayer.id);
  assert.equal(action!.mode, 'loan');
});

test('22. Concluded dialogue routes own-club renewal (including agent sondar_renovacao) to official renewal flow', () => {
  const state = cloneBase();
  const { player, agent } = getSeniorWithAgent(state);
  state.players[player.id] = { ...player, contractYears: 1, isTransferListed: false };
  const outreach = makeOutreach(state, agent, {
    kind: 'sondar_renovacao',
    playerId: player.id,
    playerName: player.name,
  });
  state.behaviorSystem!.agentOutreaches = [outreach];

  const opened = startChainedDialogue(state, {
    targetType: 'agent',
    entityId: agent.id,
    situationId: outreach.id,
  });
  assert.ok(opened.session);
  const routeChoice = opened.session!.availableChoices.find(
    (c) => c.intent === 'encaminhar_negociacao',
  )!;
  const closed = advanceChainedDialogueTurn(opened.state, agent.id, routeChoice.id);
  assert.equal(closed.session!.status, 'concluida');

  const action = resolveSuggestedNegotiationAction(closed.state, closed.session);
  assert.ok(action);
  assert.equal(action!.kind, 'internal_renewal');
  assert.equal(action!.playerId, player.id);
  assert.equal(action!.mode, 'renewal');
});

test('23. Forwarding hides incompatible actions for ineligible players and closed windows', () => {
  const state = cloneBase();
  const { player: ownPlayer } = getSeniorWithAgent(state);
  const { player: extPlayer } = getExternalPlayerWithAgent(state);

  // External player cannot receive outgoing loan or internal renewal
  assert.equal(
    resolveSuggestedNegotiationAction(
      state,
      makeConcludedDialogue(state, {
        suggestedNegotiationPlayerId: extPlayer.id,
        suggestedNegotiationMode: 'loan',
      }),
    ),
    null,
  );
  assert.equal(
    resolveSuggestedNegotiationAction(
      state,
      makeConcludedDialogue(state, {
        suggestedNegotiationPlayerId: extPlayer.id,
        suggestedNegotiationMode: 'renewal',
      }),
    ),
    null,
  );

  // Already extended own-club player (>= 3 years) is ineligible for renewal shortcut
  state.players[ownPlayer.id] = { ...ownPlayer, contractYears: 3 };
  assert.equal(
    resolveSuggestedNegotiationAction(
      state,
      makeConcludedDialogue(state, {
        suggestedNegotiationPlayerId: ownPlayer.id,
        suggestedNegotiationMode: 'renewal',
      }),
    ),
    null,
  );

  // Loaned-out own player is ineligible for loan and renewal
  const otherClubId = Object.keys(state.clubs).find((id) => id !== state.userClubId)!;
  state.players[ownPlayer.id] = {
    ...ownPlayer,
    contractYears: 1,
    activeLoan: {
      originClubId: state.userClubId,
      originClubName: state.clubs[state.userClubId].name,
      loanClubId: otherClubId,
      loanClubName: state.clubs[otherClubId].name,
      startSeason: state.season,
      endSeason: state.season,
      wageSharePct: 0.7,
    },
  };
  assert.equal(
    resolveSuggestedNegotiationAction(
      state,
      makeConcludedDialogue(state, {
        suggestedNegotiationPlayerId: ownPlayer.id,
        suggestedNegotiationMode: 'loan',
      }),
    ),
    null,
  );
  assert.equal(
    resolveSuggestedNegotiationAction(
      state,
      makeConcludedDialogue(state, {
        suggestedNegotiationPlayerId: ownPlayer.id,
        suggestedNegotiationMode: 'renewal',
      }),
    ),
    null,
  );

  // Closed transfer window suppresses outgoing loan and non-free external transfer
  const closedState = cloneBase();
  closedState.currentRound = 12; // Mid-season closed window
  addUserDepthPlayer(closedState, 'p_test_agent_depth_t23');
  const loanPlayer = getOwnLoanEligiblePlayer(closedState);
  assert.equal(
    resolveSuggestedNegotiationAction(
      closedState,
      makeConcludedDialogue(closedState, {
        suggestedNegotiationPlayerId: loanPlayer.id,
        suggestedNegotiationMode: 'loan',
      }),
    ),
    null,
  );
  assert.equal(
    resolveSuggestedNegotiationAction(
      closedState,
      makeConcludedDialogue(closedState, {
        suggestedNegotiationPlayerId: extPlayer.id,
        suggestedNegotiationMode: 'transfer',
      }),
    ),
    null,
  );

  // Player refusing renewal due to broken promise suppresses renewal shortcut
  const refusedState = cloneBase();
  const refPlayer = getSeniorWithAgent(refusedState).player;
  refusedState.players[refPlayer.id] = {
    ...refPlayer,
    contractYears: 1,
    behavior: {
      ...refPlayer.behavior!,
      coachRelation: {
        ...refPlayer.behavior!.coachRelation,
        trust: 18,
        statusLabel: 'Tenso',
      },
      activePromises: [
        {
          id: 'prom_broken_test',
          kind: 'mais_minutos',
          description: 'Mais minutos em campo',
          madeSeason: refusedState.season,
          madeRound: 1,
          deadlineSeason: refusedState.season,
          deadlineRound: 4,
          status: 'quebrada',
        },
      ],
    },
  };
  assert.equal(
    resolveSuggestedNegotiationAction(
      refusedState,
      makeConcludedDialogue(refusedState, {
        suggestedNegotiationPlayerId: refPlayer.id,
        suggestedNegotiationMode: 'renewal',
      }),
    ),
    null,
  );
});

test('24. Dialogue without suggested negotiation never exposes a forwarding button', () => {
  const state = cloneBase();
  const { player, agent } = getSeniorWithAgent(state);
  assert.equal(
    resolveSuggestedNegotiationAction(
      state,
      makeConcludedDialogue(state, {
        suggestedNegotiationPlayerId: undefined,
        suggestedNegotiationMode: undefined,
      }),
    ),
    null,
  );
  assert.equal(
    resolveSuggestedNegotiationAction(
      state,
      makeConcludedDialogue(state, {
        suggestedNegotiationPlayerId: player.id,
        suggestedNegotiationMode: undefined,
      }),
    ),
    null,
  );

  // Agent questionar_situacao outreach does not attach suggested negotiation fields
  const infoOutreach = makeOutreach(state, agent, {
    id: 'out_q_sit',
    kind: 'questionar_situacao',
    playerId: player.id,
    playerName: player.name,
  });
  state.behaviorSystem!.agentOutreaches = [infoOutreach];
  const opened = startChainedDialogue(state, {
    targetType: 'agent',
    entityId: agent.id,
    situationId: infoOutreach.id,
  });
  assert.ok(opened.session);
  assert.equal(opened.session!.suggestedNegotiationPlayerId, undefined);
  assert.equal(opened.session!.suggestedNegotiationMode, undefined);
  assert.equal(resolveSuggestedNegotiationAction(opened.state, opened.session), null);
});

test('25. Resolving suggested negotiation actions never mutates state or auto-executes operations', () => {
  const state = cloneBase();
  state.currentRound = 1;
  addUserDepthPlayer(state, 'p_test_agent_depth_t25');
  const { player: extPlayer } = getExternalPlayerWithAgent(state);
  const loanPlayer = getOwnLoanEligiblePlayer(state);
  const { player: renewPlayer } = getSeniorWithAgent(state);
  state.players[renewPlayer.id] = { ...renewPlayer, contractYears: 1, isTransferListed: false };

  const snapshot = structuredClone(state);
  resolveSuggestedNegotiationAction(
    state,
    makeConcludedDialogue(state, {
      suggestedNegotiationPlayerId: extPlayer.id,
      suggestedNegotiationMode: 'transfer',
    }),
  );
  resolveSuggestedNegotiationAction(
    state,
    makeConcludedDialogue(state, {
      suggestedNegotiationPlayerId: loanPlayer.id,
      suggestedNegotiationMode: 'loan',
    }),
  );
  resolveSuggestedNegotiationAction(
    state,
    makeConcludedDialogue(state, {
      suggestedNegotiationPlayerId: renewPlayer.id,
      suggestedNegotiationMode: 'renewal',
    }),
  );

  assert.deepEqual(state.clubs[state.userClubId], snapshot.clubs[state.userClubId]);
  assert.deepEqual(state.players[extPlayer.id], snapshot.players[extPlayer.id]);
  assert.deepEqual(state.players[loanPlayer.id], snapshot.players[loanPlayer.id]);
  assert.deepEqual(state.players[renewPlayer.id], snapshot.players[renewPlayer.id]);
  assert.equal(hasActiveOfficialNegotiation(state, extPlayer.id), false);
});
