import test from 'node:test';
import assert from 'node:assert/strict';
import type { GameState, PendingBehavioralSituation, Player } from '../types/game';
import { createNewGameState } from './seasonEngine';
import {
  advanceBehavioralRound,
  advanceBehavioralSeason,
  advanceChainedDialogueTurn,
  computeIgnoredSituationOutcome,
  evaluateCoachTacticalSuggestion,
  evaluatePlayerInitiativesForRound,
  INITIATIVE_COOLDOWN_ROUNDS,
  isInitiativeOnCooldown,
  isPendingSituationStillValid,
  makeInitiativeCooldownKey,
  MAX_IGNORED_SITUATION_IDS,
  MAX_INITIATIVE_COOLDOWN_ENTRIES,
  migrateBehavioralSystemState,
  processPendingCoachReferrals,
  recordInitiativeCooldown,
  startChainedDialogue,
} from './playerBehaviorEngine';
import { MAX_PENDING_SITUATIONS } from './playerBehaviorCore';
import { isPlayerActive, isSeniorSquadPlayer } from './playerEligibility';
import { migrateParsedSave } from './saveMigration';

// Build base state once to keep the test suite fast and deterministic.
const BASE_STATE = createNewGameState('flamengo');

function cloneBase(): GameState {
  return structuredClone(BASE_STATE);
}

function getSeniorPlayers(state: GameState): Player[] {
  return Object.values(state.players)
    .filter((p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p) && isPlayerActive(p))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function getNonStarters(state: GameState): Player[] {
  const starters = new Set(state.clubs[state.userClubId].tactics.starterIds);
  return getSeniorPlayers(state).filter((p) => !starters.has(p.id));
}

function getStarters(state: GameState): Player[] {
  const starters = new Set(state.clubs[state.userClubId].tactics.starterIds);
  return getSeniorPlayers(state).filter((p) => starters.has(p.id));
}

function makeCalmPlayer(p: Player): Player {
  return {
    ...p,
    contractYears: 3,
    morale: 66,
    isTransferListed: false,
    activeLoan: undefined,
    personality: {
      archetype: 'Frio & Equilibrado',
      professionalism: 60,
      ambition: 50,
      temperament: 65,
      composure: 65,
      loyalty: 65,
      consistency: 65,
      leadership: 55,
      vanity: 40,
      resilience: 65,
      sociability: 60,
      discipline: 70,
      competitiveness: 55,
    },
    behavior: p.behavior
      ? {
          ...p.behavior,
          activePromises: [],
          memories: [],
          personalLife: {
            ...p.behavior.personalLife,
            activeEffect: null,
          },
          coachRelation: {
            ...p.behavior.coachRelation,
            trust: 72,
            respect: 72,
            fairnessPerception: 72,
            opportunitySatisfaction: 72,
            projectIdentification: 72,
            consecutiveBenchRounds: 0,
            status: 'confiante',
            statusLabel: 'Confiante',
          },
        }
      : p.behavior,
  };
}

function isolateSingleCandidate(
  state: GameState,
  targetId: string,
  updater: (p: Player) => Player,
): GameState {
  const next = state;
  for (const p of getSeniorPlayers(next)) {
    next.players[p.id] = p.id === targetId ? updater(makeCalmPlayer(p)) : makeCalmPlayer(p);
  }
  return next;
}

function findRoundThatTriggers(
  state: GameState,
  starterSet: Set<string>,
  startRound = 6,
  maxRound = 38,
) {
  for (let r = startRound; r <= maxRound; r++) {
    const evalRes = evaluatePlayerInitiativesForRound({
      state: { ...state, currentRound: r + 1 },
      system: { ...state.behaviorSystem!, initiativeLastEvaluatedKey: undefined },
      players: state.players,
      userClubId: state.userClubId,
      completedRound: r,
      starterSet,
      existingOpenSituations: [],
    });
    if (evalRes.situations.length > 0) {
      return { round: r, result: evalRes };
    }
  }
  return null;
}

function makePlayerSituation(
  state: GameState,
  player: Player,
  overrides: Partial<PendingBehavioralSituation> = {},
): PendingBehavioralSituation {
  return {
    id: `sit_test_${player.id}_${overrides.kind || 'pedido_emprestimo'}`,
    targetType: 'player',
    entityId: player.id,
    entityName: player.name,
    entitySubtitle: `${player.position} · ${player.age} anos`,
    kind: 'pedido_emprestimo',
    urgency: 'media',
    headline: `${player.name} pede empréstimo para ganhar minutos`,
    summary: `Querendo ganhar ritmo em campo, ${player.name} solicitou avaliar um empréstimo.`,
    desiredOutcome: 'Autorizar avaliação de empréstimo na janela para somar minutos.',
    contextNote: `Jovem atleta (${player.age} anos) com sequência sem atuar.`,
    consequencesPreview: 'Encaminhar avaliação fortalece confiança; ignorar reduz motivação.',
    requiresCEODecision: true,
    cooldownKey: makeInitiativeCooldownKey(player.id, overrides.kind || 'pedido_emprestimo'),
    createdSeason: state.season,
    createdRound: state.currentRound,
    expiresRound: state.currentRound + 3,
    resolved: false,
    ...overrides,
  };
}

test('1. Different personalities produce distinct spontaneous initiatives', () => {
  const starters = new Set(BASE_STATE.clubs[BASE_STATE.userClubId].tactics.starterIds);
  const reserve = getNonStarters(BASE_STATE)[0];
  const starter = getStarters(BASE_STATE)[0];
  assert.ok(reserve && starter);

  // A) Ambitious, low-loyalty, frustrated reserve -> pedido_transferencia
  const sTransfer = isolateSingleCandidate(cloneBase(), reserve.id, (p) => ({
    ...p,
    age: 26,
    isTransferListed: false,
    personality: {
      ...p.personality!,
      ambition: 90,
      loyalty: 35,
      temperament: 38,
      professionalism: 55,
      sociability: 75,
    },
    behavior: {
      ...p.behavior!,
      coachRelation: {
        ...p.behavior!.coachRelation,
        trust: 34,
        fairnessPerception: 36,
        opportunitySatisfaction: 30,
        consecutiveBenchRounds: 6,
        status: 'frustrado',
        statusLabel: 'Frustrado',
      },
    },
  }));
  const hitTransfer = findRoundThatTriggers(sTransfer, starters);
  assert.ok(hitTransfer, 'Expected frustrated ambitious reserve to trigger an initiative');
  assert.equal(hitTransfer!.result.situations[0].kind, 'pedido_transferencia');

  // B) Young professional reserve seeking minutes -> pedido_emprestimo
  const sLoan = isolateSingleCandidate(cloneBase(), reserve.id, (p) => ({
    ...p,
    age: 20,
    personality: {
      ...p.personality!,
      ambition: 72,
      loyalty: 75,
      professionalism: 84,
      temperament: 70,
    },
    behavior: {
      ...p.behavior!,
      coachRelation: {
        ...p.behavior!.coachRelation,
        trust: 66,
        fairnessPerception: 64,
        opportunitySatisfaction: 50,
        consecutiveBenchRounds: 4,
        status: 'profissional',
        statusLabel: 'Profissional',
      },
    },
  }));
  const hitLoan = findRoundThatTriggers(sLoan, starters);
  assert.ok(hitLoan, 'Expected young professional reserve to trigger an initiative');
  assert.equal(hitLoan!.result.situations[0].kind, 'pedido_emprestimo');

  // C) Loyal expiring-contract starter -> pedido_renovacao
  const sRenew = isolateSingleCandidate(cloneBase(), starter.id, (p) => ({
    ...p,
    age: 29,
    contractYears: 1,
    isTransferListed: false,
    morale: 76,
    personality: {
      ...p.personality!,
      loyalty: 88,
      professionalism: 78,
      ambition: 65,
      sociability: 76,
    },
    behavior: {
      ...p.behavior!,
      coachRelation: {
        ...p.behavior!.coachRelation,
        trust: 78,
        fairnessPerception: 76,
        opportunitySatisfaction: 78,
        status: 'confiante',
        statusLabel: 'Confiante',
      },
    },
  }));
  const hitRenew = findRoundThatTriggers(sRenew, starters);
  assert.ok(hitRenew, 'Expected loyal expiring starter to trigger an initiative');
  assert.equal(hitRenew!.result.situations[0].kind, 'pedido_renovacao');
});

test('2. Satisfied players without triggers generate zero initiatives', () => {
  const state = cloneBase();
  const starters = new Set(state.clubs[state.userClubId].tactics.starterIds);
  for (const p of getSeniorPlayers(state)) {
    state.players[p.id] = makeCalmPlayer(p);
  }
  for (let r = 2; r <= 20; r++) {
    const res = evaluatePlayerInitiativesForRound({
      state: { ...state, currentRound: r + 1 },
      system: { ...state.behaviorSystem!, initiativeLastEvaluatedKey: undefined },
      players: state.players,
      userClubId: state.userClubId,
      completedRound: r,
      starterSet: starters,
      existingOpenSituations: [],
    });
    assert.equal(
      res.situations.length,
      0,
      `Expected zero initiatives on round ${r} for satisfied squad`,
    );
  }
});

test('3. Contextual initiatives include plain-language metadata without leaking numeric attributes', () => {
  const starters = new Set(BASE_STATE.clubs[BASE_STATE.userClubId].tactics.starterIds);
  const reserve = getNonStarters(BASE_STATE)[0];
  const state = isolateSingleCandidate(cloneBase(), reserve.id, (p) => ({
    ...p,
    age: 21,
    personality: {
      ...p.personality!,
      professionalism: 82,
      ambition: 75,
      loyalty: 68,
    },
    behavior: {
      ...p.behavior!,
      coachRelation: {
        ...p.behavior!.coachRelation,
        consecutiveBenchRounds: 5,
        opportunitySatisfaction: 44,
        status: 'inquieto',
        statusLabel: 'Inquieto',
      },
    },
  }));

  const hit = findRoundThatTriggers(state, starters);
  assert.ok(hit, 'Expected an initiative');
  const sit = hit!.result.situations[0];
  assert.ok(sit.desiredOutcome && sit.desiredOutcome.length > 10);
  assert.ok(sit.contextNote && sit.contextNote.length > 10);
  assert.ok(sit.consequencesPreview && sit.consequencesPreview.length > 10);
  assert.equal(typeof sit.requiresCEODecision, 'boolean');

  const combinedCopy = `${sit.headline} ${sit.summary} ${sit.desiredOutcome} ${sit.contextNote} ${sit.consequencesPreview}`;
  assert.doesNotMatch(
    combinedCopy,
    /\b(trust|fairnessPerception|overall|temperament|ambition|professionalism|loyalty|resilience|sociability|discipline|competitiveness)\b/i,
  );
  assert.doesNotMatch(combinedCopy, /\b\d+\s*\/\s*100\b/);
});

test('4. Broken promises influence initiative generation and dialogue skepticism', () => {
  const starters = new Set(BASE_STATE.clubs[BASE_STATE.userClubId].tactics.starterIds);
  const reserve = getNonStarters(BASE_STATE)[0];
  const state = isolateSingleCandidate(cloneBase(), reserve.id, (p) => ({
    ...p,
    age: 25,
    contractYears: 2,
    personality: {
      ...p.personality!,
      ambition: 78,
      loyalty: 58,
      temperament: 40,
      professionalism: 66,
    },
    behavior: {
      ...p.behavior!,
      activePromises: [
        {
          id: 'prom_test_1',
          kind: 'mais_minutos',
          description: 'Mais minutos nos jogos seguintes',
          madeSeason: BASE_STATE.season,
          madeRound: 1,
          deadlineSeason: BASE_STATE.season,
          deadlineRound: 4,
          targetMatches: 2,
          progressMatches: 0,
          status: 'quebrada',
        },
      ],
      memories: [
        {
          id: 'mem_broken_1',
          season: BASE_STATE.season,
          round: 4,
          kind: 'promessa_quebrada',
          summary: 'Promessa de minutos não foi cumprida.',
          sentiment: 'negativo',
          impactWeight: 8,
        },
      ],
      coachRelation: {
        ...p.behavior!.coachRelation,
        trust: 50,
        fairnessPerception: 48,
        opportunitySatisfaction: 46,
        consecutiveBenchRounds: 2,
        status: 'inquieto',
        statusLabel: 'Inquieto',
      },
    },
  }));

  const hit = findRoundThatTriggers(state, starters);
  assert.ok(hit, 'Expected broken promise to trigger a spontaneous initiative');
  assert.equal(hit!.result.situations[0].kind, 'pedido_transferencia');
  assert.match(hit!.result.situations[0].contextNote || '', /promessa/i);

  // Opening a broken-promise dialogue yields skeptical tone referencing the history
  const brokenSit = makePlayerSituation(state, state.players[reserve.id], {
    id: 'sit_broken_dlg',
    kind: 'promessa_quebrada',
    headline: `${reserve.name} cobra promessa não cumprida`,
  });
  state.behaviorSystem!.pendingSituations = [brokenSit];
  const started = startChainedDialogue(state, {
    targetType: 'player',
    entityId: reserve.id,
    situationId: brokenSit.id,
    situationKind: 'promessa_quebrada',
  });
  assert.ok(started.session);
  const compChoice = started.session!.availableChoices.find((c) => c.intent === 'compreensao');
  assert.ok(compChoice);
  const turn = advanceChainedDialogueTurn(started.state, reserve.id, compChoice!.id);
  const lastReply = turn.session?.messages[turn.session.messages.length - 1]?.text || '';
  assert.match(lastReply, /atitude prática|semana/i);
});

test('5. Transfer and loan initiatives respect CEO governance and never auto-execute deals', () => {
  const state = cloneBase();
  const club = state.clubs[state.userClubId];
  const reserve = getNonStarters(state)[0];
  const origListed = reserve.isTransferListed;
  const origLoan = reserve.activeLoan;
  const origClubId = reserve.clubId;
  const origBalance = club.balance;
  const origBudget = club.transferBudget;

  for (const kind of ['pedido_transferencia', 'pedido_emprestimo', 'pedido_renovacao'] as const) {
    const work = cloneBase();
    if (kind === 'pedido_renovacao') {
      work.players[reserve.id] = {
        ...work.players[reserve.id],
        contractYears: 1,
      };
    }
    const targetContract = work.players[reserve.id].contractYears;
    const sit = makePlayerSituation(work, work.players[reserve.id], {
      id: `sit_gov_${kind}`,
      kind,
    });
    work.behaviorSystem!.pendingSituations = [sit];

    const started = startChainedDialogue(work, {
      targetType: 'player',
      entityId: reserve.id,
      situationId: sit.id,
      situationKind: kind,
    });
    assert.ok(started.session, `Expected dialogue to open for ${kind}`);
    const negotiate = started.session!.availableChoices.find(
      (c) => c.intent === 'negociar_solucao',
    );
    assert.ok(negotiate, `Expected negociar_solucao choice for ${kind}`);
    const after = advanceChainedDialogueTurn(started.state, reserve.id, negotiate!.id);

    const pAfter = after.state.players[reserve.id];
    const cAfter = after.state.clubs[after.state.userClubId];
    assert.equal(pAfter.isTransferListed, origListed, `${kind} must not mutate isTransferListed`);
    assert.deepEqual(pAfter.activeLoan, origLoan, `${kind} must not mutate activeLoan`);
    assert.equal(pAfter.clubId, origClubId, `${kind} must not mutate clubId`);
    assert.equal(pAfter.contractYears, targetContract, `${kind} must not mutate contractYears`);
    assert.equal(cAfter.balance, origBalance, `${kind} must not mutate club balance`);
    assert.equal(cAfter.transferBudget, origBudget, `${kind} must not mutate transferBudget`);
  }
});

test('6. Coach retains sporting authority — initiatives never alter tactics or starterIds', () => {
  const state = cloneBase();
  const origTactics = structuredClone(state.clubs[state.userClubId].tactics);
  const starter = getStarters(state)[0];

  const sit = makePlayerSituation(state, starter, {
    id: 'sit_tac_1',
    kind: 'sugestao_funcao_tatica',
    requiresCEODecision: false,
    headline: `${starter.name} sugere ajuste de função ao treinador`,
  });
  state.behaviorSystem!.pendingSituations = [sit];

  const started = startChainedDialogue(state, {
    targetType: 'player',
    entityId: starter.id,
    situationId: sit.id,
    situationKind: 'sugestao_funcao_tatica',
  });
  assert.ok(started.session);
  const listenChoice = started.session!.availableChoices.find((c) => c.intent === 'compreensao');
  assert.ok(listenChoice);
  const after = advanceChainedDialogueTurn(started.state, starter.id, listenChoice!.id);
  assert.deepEqual(after.state.clubs[after.state.userClubId].tactics, origTactics);

  // Also test running advanceBehavioralRound does not touch tactics
  const roundAfter = advanceBehavioralRound(after.state, after.state.currentRound);
  assert.deepEqual(roundAfter.clubs[roundAfter.userClubId].tactics, origTactics);
});

test('7. Attending, refusing, and ignoring produce calibrated consequences and idempotent expiry', () => {
  const base = cloneBase();
  const reserve = getNonStarters(base)[0];
  const baseTrust = base.players[reserve.id].behavior!.coachRelation.trust;
  const baseMorale = base.players[reserve.id].morale;

  // Attending (compreensao / negociar_solucao)
  const sAttend = cloneBase();
  const sitAttend = makePlayerSituation(sAttend, sAttend.players[reserve.id], {
    id: 'sit_att',
    kind: 'pedido_emprestimo',
  });
  sAttend.behaviorSystem!.pendingSituations = [sitAttend];
  const stAttend = startChainedDialogue(sAttend, {
    targetType: 'player',
    entityId: reserve.id,
    situationId: sitAttend.id,
    situationKind: 'pedido_emprestimo',
  });
  const choiceAttend = stAttend.session!.availableChoices.find(
    (c) => c.intent === 'negociar_solucao',
  )!;
  const afterAttend = advanceChainedDialogueTurn(stAttend.state, reserve.id, choiceAttend.id);
  assert.ok(afterAttend.state.players[reserve.id].behavior!.coachRelation.trust > baseTrust);

  // Refusing / hard stance (profissionalismo on transfer request)
  const sRefuse = cloneBase();
  sRefuse.players[reserve.id] = {
    ...sRefuse.players[reserve.id],
    personality: {
      ...sRefuse.players[reserve.id].personality!,
      temperament: 36,
      professionalism: 45,
      ambition: 84,
      loyalty: 36,
    },
  };
  const sitRefuse = makePlayerSituation(sRefuse, sRefuse.players[reserve.id], {
    id: 'sit_ref',
    kind: 'pedido_transferencia',
  });
  sRefuse.behaviorSystem!.pendingSituations = [sitRefuse];
  const stRefuse = startChainedDialogue(sRefuse, {
    targetType: 'player',
    entityId: reserve.id,
    situationId: sitRefuse.id,
    situationKind: 'pedido_transferencia',
  });
  const choiceRefuse = stRefuse.session!.availableChoices.find(
    (c) => c.intent === 'profissionalismo',
  )!;
  const afterRefuse = advanceChainedDialogueTurn(stRefuse.state, reserve.id, choiceRefuse.id);
  assert.ok(afterRefuse.state.players[reserve.id].behavior!.coachRelation.trust < baseTrust);

  // Ignoring once: moderate wear (not an instant collapse) and idempotent via ignoredSituationIds
  const expiredSit = makePlayerSituation(base, base.players[reserve.id], {
    id: 'sit_exp_once',
    kind: 'pedido_emprestimo',
    urgency: 'media',
    createdRound: 1,
    expiresRound: 1,
  });
  const ignoredPlayer = computeIgnoredSituationOutcome(
    base.players[reserve.id],
    expiredSit,
    base.season,
    2,
  );
  const trustDrop = baseTrust - ignoredPlayer.behavior!.coachRelation.trust;
  const moraleDrop = baseMorale - ignoredPlayer.morale;
  assert.ok(trustDrop >= 1 && trustDrop <= 8, `Expected moderate trust drop, got ${trustDrop}`);
  assert.ok(moraleDrop >= 1 && moraleDrop <= 5, `Expected moderate morale drop, got ${moraleDrop}`);
  assert.ok(ignoredPlayer.behavior!.memories.some((m) => m.id === 'mem_ign_sit_exp_once'));

  const sIgnore = cloneBase();
  sIgnore.currentRound = 5;
  sIgnore.behaviorSystem!.pendingSituations = [expiredSit];
  const afterFirstRound = advanceBehavioralRound(sIgnore, 4);
  const trustAfterFirst = afterFirstRound.players[reserve.id].behavior!.coachRelation.trust;
  assert.ok(afterFirstRound.behaviorSystem!.ignoredSituationIds!.includes('sit_exp_once'));
  assert.equal(afterFirstRound.behaviorSystem!.pendingSituations.some((s) => s.id === 'sit_exp_once'), false);

  // Re-injecting the same expired ID must NOT penalize a second time
  afterFirstRound.behaviorSystem!.pendingSituations.push(expiredSit);
  const afterSecondRound = advanceBehavioralRound(afterFirstRound, 4);
  assert.equal(afterSecondRound.players[reserve.id].behavior!.coachRelation.trust, trustAfterFirst);
});

test('8. Cooldowns, evaluated key, and deduplication prevent spam and same-round reprocessing', () => {
  const starters = new Set(BASE_STATE.clubs[BASE_STATE.userClubId].tactics.starterIds);
  const reserve = getNonStarters(BASE_STATE)[0];
  const state = isolateSingleCandidate(cloneBase(), reserve.id, (p) => ({
    ...p,
    age: 20,
    personality: { ...p.personality!, professionalism: 84, ambition: 78, loyalty: 70 },
    behavior: {
      ...p.behavior!,
      coachRelation: {
        ...p.behavior!.coachRelation,
        consecutiveBenchRounds: 5,
        status: 'inquieto',
        statusLabel: 'Inquieto',
      },
    },
  }));

  const hit = findRoundThatTriggers(state, starters);
  assert.ok(hit);
  const { round, result } = hit!;
  const kind = result.situations[0].kind;
  const cdKey = makeInitiativeCooldownKey(reserve.id, kind);
  const minCd = INITIATIVE_COOLDOWN_ROUNDS[kind] ?? 6;

  // Same-round reprocessing guard
  const sameRound = evaluatePlayerInitiativesForRound({
    state: { ...state, currentRound: round + 1 },
    system: {
      ...state.behaviorSystem!,
      initiativeLastEvaluatedKey: result.evaluatedKey,
    },
    players: state.players,
    userClubId: state.userClubId,
    completedRound: round,
    starterSet: starters,
    existingOpenSituations: [],
  });
  assert.equal(sameRound.situations.length, 0);

  // Active cooldown blocks immediate re-trigger on next round (and across season rollover)
  const cooldowns = recordInitiativeCooldown({}, cdKey, state.season, round);
  assert.equal(
    isInitiativeOnCooldown(cooldowns, cdKey, state.season, round + 1, minCd, state.totalRounds),
    true,
  );
  assert.equal(
    isInitiativeOnCooldown(cooldowns, cdKey, state.season, round + minCd, minCd, state.totalRounds),
    false,
  );
  const endCd = recordInitiativeCooldown({}, cdKey, state.season, state.totalRounds - 1);
  assert.equal(
    isInitiativeOnCooldown(endCd, cdKey, state.season + 1, 2, minCd, state.totalRounds),
    true,
  );

  const onCdEval = evaluatePlayerInitiativesForRound({
    state: { ...state, currentRound: round + 2 },
    system: {
      ...state.behaviorSystem!,
      initiativeCooldowns: cooldowns,
      initiativeLastEvaluatedKey: undefined,
    },
    players: state.players,
    userClubId: state.userClubId,
    completedRound: round + 1,
    starterSet: starters,
    existingOpenSituations: [],
  });
  assert.equal(
    onCdEval.situations.some((s) => s.entityId === reserve.id && s.kind === kind),
    false,
  );

  // Already open situation deduplicates the player
  const dupEval = evaluatePlayerInitiativesForRound({
    state: { ...state, currentRound: round + 1 },
    system: { ...state.behaviorSystem!, initiativeLastEvaluatedKey: undefined },
    players: state.players,
    userClubId: state.userClubId,
    completedRound: round,
    starterSet: starters,
    existingOpenSituations: [
      makePlayerSituation(state, state.players[reserve.id], { kind }),
    ],
  });
  assert.equal(dupEval.situations.some((s) => s.entityId === reserve.id), false);
});

test('9. Expired or invalidated situations cannot be opened or resolved and incur no false penalty', () => {
  const state = cloneBase();
  const reserve = getNonStarters(state)[0];
  const otherClubId = Object.keys(state.clubs).find((id) => id !== state.userClubId)!;

  // A) Expired situation cannot be opened
  const expired = makePlayerSituation(state, reserve, {
    id: 'sit_exp_block',
    createdRound: 1,
    expiresRound: 1,
  });
  state.currentRound = 5;
  state.behaviorSystem!.pendingSituations = [expired];
  const blockedOpen = startChainedDialogue(state, {
    targetType: 'player',
    entityId: reserve.id,
    situationId: expired.id,
    situationKind: expired.kind,
  });
  assert.equal(blockedOpen.session, null);

  // B) Invalidated because player transferred out -> dropped with NO ignored penalty
  const sMoved = cloneBase();
  const movedSit = makePlayerSituation(sMoved, sMoved.players[reserve.id], {
    id: 'sit_moved',
    kind: 'pedido_transferencia',
    expiresRound: sMoved.currentRound + 3,
  });
  sMoved.behaviorSystem!.pendingSituations = [movedSit];
  const trustBeforeMove = sMoved.players[reserve.id].behavior!.coachRelation.trust;
  sMoved.players[reserve.id] = {
    ...sMoved.players[reserve.id],
    clubId: otherClubId,
  };
  assert.equal(isPendingSituationStillValid(sMoved, movedSit).valid, false);
  const afterMoveRound = advanceBehavioralRound(sMoved, sMoved.currentRound);
  assert.equal(afterMoveRound.players[reserve.id].behavior!.coachRelation.trust, trustBeforeMove);
  assert.equal(afterMoveRound.behaviorSystem!.ignoredSituationIds!.includes('sit_moved'), false);
  assert.equal(afterMoveRound.behaviorSystem!.pendingSituations.some((s) => s.id === 'sit_moved'), false);

  // C) Invalidated mid-dialogue (e.g., player renewed contract >= 3 before turn execution)
  const sRenewed = cloneBase();
  sRenewed.players[reserve.id] = {
    ...sRenewed.players[reserve.id],
    contractYears: 1,
  };
  const renewSit = makePlayerSituation(sRenewed, sRenewed.players[reserve.id], {
    id: 'sit_mid_renew',
    kind: 'pedido_renovacao',
    expiresRound: sRenewed.currentRound + 3,
  });
  sRenewed.behaviorSystem!.pendingSituations = [renewSit];
  const opened = startChainedDialogue(sRenewed, {
    targetType: 'player',
    entityId: reserve.id,
    situationId: renewSit.id,
    situationKind: 'pedido_renovacao',
  });
  assert.ok(opened.session);
  const trustMid = opened.state.players[reserve.id].behavior!.coachRelation.trust;
  opened.state.players[reserve.id] = {
    ...opened.state.players[reserve.id],
    contractYears: 4,
  };
  const choiceId = opened.session!.availableChoices[0].id;
  const resolved = advanceChainedDialogueTurn(opened.state, reserve.id, choiceId);
  assert.equal(resolved.session?.status, 'concluida');
  assert.equal(resolved.state.players[reserve.id].behavior!.coachRelation.trust, trustMid);

  // D) Invalidated when transfer-listed / loaned / promoted
  const sCheck = cloneBase();
  const pRef = sCheck.players[reserve.id];
  const listedSit = makePlayerSituation(sCheck, pRef, { kind: 'pedido_transferencia' });
  sCheck.players[reserve.id] = { ...pRef, isTransferListed: true };
  assert.equal(isPendingSituationStillValid(sCheck, listedSit).valid, false);
});

test('10. Legacy saves without initiative fields migrate and run cleanly', () => {
  const legacy = cloneBase();
  const beh = legacy.behaviorSystem as unknown as Record<string, unknown>;
  delete beh.initiativeCooldowns;
  delete beh.initiativeLastEvaluatedKey;
  delete beh.ignoredSituationIds;

  const migrated = migrateBehavioralSystemState(legacy);
  assert.equal(migrated.behaviorSystem!.initiativeCooldowns, undefined);
  assert.equal(migrated.behaviorSystem!.ignoredSituationIds, undefined);
  assert.equal(migrated.behaviorSystem!.initiativeLastEvaluatedKey, undefined);

  const afterSaveMig = migrateParsedSave(legacy);
  assert.ok(afterSaveMig?.behaviorSystem);

  const afterRound = advanceBehavioralRound(afterSaveMig!, 2);
  assert.ok(afterRound.behaviorSystem);
  assert.equal(typeof afterRound.behaviorSystem!.initiativeCooldowns, 'object');
  assert.ok(Array.isArray(afterRound.behaviorSystem!.ignoredSituationIds));
  assert.ok(afterRound.behaviorSystem!.pendingSituations.length <= MAX_PENDING_SITUATIONS);
});

test('11. Multi-season simulation keeps queues, cooldowns, and ignored IDs strictly bounded', () => {
  let state = cloneBase();
  for (let s = 1; s <= 6; s++) {
    state = { ...state, season: s };
    for (let r = 1; r <= 12; r++) {
      state = { ...state, currentRound: r };
      state = advanceBehavioralRound(state, r);
      const sys = state.behaviorSystem!;
      assert.ok(
        sys.pendingSituations.length <= MAX_PENDING_SITUATIONS,
        `pendingSituations exceeded cap in S${s}R${r}: ${sys.pendingSituations.length}`,
      );
      assert.ok(
        Object.keys(sys.initiativeCooldowns || {}).length <= MAX_INITIATIVE_COOLDOWN_ENTRIES,
        `initiativeCooldowns exceeded cap in S${s}R${r}`,
      );
      assert.ok(
        (sys.ignoredSituationIds || []).length <= MAX_IGNORED_SITUATION_IDS,
        `ignoredSituationIds exceeded cap in S${s}R${r}`,
      );
    }
    state = advanceBehavioralSeason(state, s, s + 1);
    assert.equal(state.behaviorSystem!.pendingSituations.length, 0);
    assert.equal((state.behaviorSystem!.ignoredSituationIds || []).length, 0);
    assert.equal(state.behaviorSystem!.initiativeLastEvaluatedKey, undefined);
  }
});

test('12. Minimum squad availability and starter count remain intact across initiatives', () => {
  let state = cloneBase();
  const origActiveCount = getSeniorPlayers(state).length;
  const origStarterCount = state.clubs[state.userClubId].tactics.starterIds.length;

  // Trigger restlessness on several reserves
  const reserves = getNonStarters(state).slice(0, 6);
  for (const r of reserves) {
    state.players[r.id] = {
      ...state.players[r.id],
      age: 22,
      personality: {
        ...state.players[r.id].personality!,
        ambition: 88,
        loyalty: 38,
        temperament: 38,
      },
      behavior: {
        ...state.players[r.id].behavior!,
        coachRelation: {
          ...state.players[r.id].behavior!.coachRelation,
          trust: 35,
          consecutiveBenchRounds: 6,
          status: 'frustrado',
          statusLabel: 'Frustrado',
        },
      },
    };
  }

  for (let r = 2; r <= 12; r++) {
    state = { ...state, currentRound: r };
    state = advanceBehavioralRound(state, r);
  }

  assert.equal(getSeniorPlayers(state).length, origActiveCount);
  assert.equal(state.clubs[state.userClubId].tactics.starterIds.length, origStarterCount);
});

test('13. Expired situation that lost validity (e.g. loan requester won starting spot) closes with ZERO penalty', () => {
  const state = cloneBase();
  const reserve = getNonStarters(state)[0];
  const club = state.clubs[state.userClubId];

  // Player requested loan on round 2 (expires round 4), then won starting spot before round 6 processing
  const expiredInvalidSit = makePlayerSituation(state, reserve, {
    id: 'sit_loan_won_starter',
    kind: 'pedido_emprestimo',
    createdSeason: state.season,
    createdRound: 2,
    expiresRound: 4,
  });
  state.currentRound = 6; // strictly expired!
  state.behaviorSystem!.pendingSituations = [expiredInvalidSit];
  state.players[reserve.id] = {
    ...state.players[reserve.id],
    behavior: {
      ...state.players[reserve.id].behavior!,
      coachRelation: {
        ...state.players[reserve.id].behavior!.coachRelation,
        trust: 62,
        fairnessPerception: 60,
        consecutiveBenchRounds: 4,
      },
    },
  };
  // Promote player into starterIds (even without a match report yet)
  state.clubs[club.id] = {
    ...club,
    tactics: {
      ...club.tactics,
      starterIds: [reserve.id, ...club.tactics.starterIds.slice(1)],
    },
  };

  const trustBefore = state.players[reserve.id].behavior!.coachRelation.trust;
  const moraleBefore = state.players[reserve.id].morale;
  const after = advanceBehavioralRound(state, 5);

  assert.equal(after.players[reserve.id].behavior!.coachRelation.trust, trustBefore);
  assert.equal(after.players[reserve.id].morale, moraleBefore);
  assert.equal(
    (after.behaviorSystem!.ignoredSituationIds || []).includes('sit_loan_won_starter'),
    false,
    'Invalidated expired situation must NOT be recorded in ignoredSituationIds',
  );
  assert.equal(
    after.behaviorSystem!.pendingSituations.some((s) => s.id === 'sit_loan_won_starter'),
    false,
  );
});

test('14. Multi-round initiative distribution does not systematically favor earliest alphabetical IDs and stays deterministic', () => {
  const buildCrowdedState = (seed: number) => {
    const s = cloneBase();
    s.worldSeed = seed;
    const reserves = getNonStarters(s).slice(0, 8);
    assert.ok(reserves.length >= 6, 'Expected at least 6 reserves');
    for (const r of reserves) {
      s.players[r.id] = {
        ...s.players[r.id],
        age: 21,
        contractYears: 1,
        personality: {
          ...s.players[r.id].personality!,
          ambition: 86,
          loyalty: 42,
          professionalism: 72,
          temperament: 44,
          sociability: 70,
        },
        behavior: {
          ...s.players[r.id].behavior!,
          coachRelation: {
            ...s.players[r.id].behavior!.coachRelation,
            trust: 38,
            fairnessPerception: 40,
            opportunitySatisfaction: 30,
            consecutiveBenchRounds: 5,
            status: 'frustrado',
            statusLabel: 'Frustrado',
          },
        },
      };
    }
    return { state: s, reserves };
  };

  const { state: s1, reserves } = buildCrowdedState(918273);
  const starters = new Set(s1.clubs[s1.userClubId].tactics.starterIds);
  const sortedIds = reserves.map((r) => r.id).sort((a, b) => a.localeCompare(b));
  const firstHalfSet = new Set(sortedIds.slice(0, Math.floor(sortedIds.length / 2)));
  const secondHalfSet = new Set(sortedIds.slice(Math.floor(sortedIds.length / 2)));

  let firstHalfWins = 0;
  let secondHalfWins = 0;
  const runRounds = (baseState: GameState) => {
    const pickedOrder: string[] = [];
    for (let r = 2; r <= 25; r++) {
      const res = evaluatePlayerInitiativesForRound({
        state: { ...baseState, currentRound: r + 1 },
        system: {
          ...baseState.behaviorSystem!,
          initiativeCooldowns: {},
          initiativeLastEvaluatedKey: undefined,
        },
        players: baseState.players,
        userClubId: baseState.userClubId,
        completedRound: r,
        starterSet: starters,
        existingOpenSituations: Array.from({ length: MAX_PENDING_SITUATIONS - 1 }, (_, i) =>
          makePlayerSituation(baseState, getStarters(baseState)[i], {
            id: `filler_${i}`,
            kind: 'apoio_relacao_comissao',
          }),
        ),
      });
      for (const sit of res.situations) {
        pickedOrder.push(`${r}:${sit.entityId}`);
        if (firstHalfSet.has(sit.entityId)) firstHalfWins++;
        if (secondHalfSet.has(sit.entityId)) secondHalfWins++;
      }
    }
    return pickedOrder;
  };

  const seqA = runRounds(s1);
  firstHalfWins = 0;
  secondHalfWins = 0;
  const { state: s2 } = buildCrowdedState(918273);
  const seqB = runRounds(s2);

  assert.deepEqual(seqA, seqB, 'Selection order must be 100% deterministic for the same seed');
  assert.ok(firstHalfWins > 0 && secondHalfWins > 0, `Both halves of IDs must be selected (first=${firstHalfWins}, second=${secondHalfWins})`);
});

test('15. Administrative initiatives (loan, transfer, renewal) create official referrals without auto-executing deals', () => {
  const cases: Array<{
    kind: 'pedido_emprestimo' | 'pedido_transferencia' | 'pedido_renovacao';
    expectedRefKind: 'loan_evaluation' | 'transfer_evaluation' | 'renewal_negotiation';
    expectedChannel: 'loan_engine' | 'transfer_negotiation' | 'contract_renewal';
  }> = [
    { kind: 'pedido_emprestimo', expectedRefKind: 'loan_evaluation', expectedChannel: 'loan_engine' },
    { kind: 'pedido_transferencia', expectedRefKind: 'transfer_evaluation', expectedChannel: 'transfer_negotiation' },
    { kind: 'pedido_renovacao', expectedRefKind: 'renewal_negotiation', expectedChannel: 'contract_renewal' },
  ];

  for (const c of cases) {
    const state = cloneBase();
    const reserve = getNonStarters(state)[0];
    state.players[reserve.id] = {
      ...state.players[reserve.id],
      contractYears: 1,
      isTransferListed: false,
      activeLoan: undefined,
    };
    const origWage = state.players[reserve.id].wage;
    const origClubId = state.players[reserve.id].clubId;

    const sit = makePlayerSituation(state, state.players[reserve.id], {
      id: `sit_ref_${c.kind}`,
      kind: c.kind,
    });
    state.behaviorSystem!.pendingSituations = [sit];

    const opened = startChainedDialogue(state, {
      targetType: 'player',
      entityId: reserve.id,
      situationId: sit.id,
      situationKind: c.kind,
    });
    assert.ok(opened.session);
    const negChoice = opened.session!.availableChoices.find((ch) => ch.intent === 'negociar_solucao');
    assert.ok(negChoice, `Expected negociar_solucao choice for ${c.kind}`);

    const after = advanceChainedDialogueTurn(opened.state, reserve.id, negChoice!.id);
    const refs = after.state.behaviorSystem?.initiativeReferrals || [];
    const created = refs.find((r) => r.playerId === reserve.id && r.kind === c.expectedRefKind);
    assert.ok(created, `Expected ${c.expectedRefKind} referral for ${c.kind}`);
    assert.equal(created!.officialChannel, c.expectedChannel);
    assert.equal(created!.status, 'pendente');
    assert.ok(created!.evaluationNote && created!.evaluationNote.length > 10);

    // Strict governance: NO automatic loan, transfer listing, sale, or contract mutation
    const pAfter = after.state.players[reserve.id];
    assert.equal(pAfter.clubId, origClubId);
    assert.equal(pAfter.activeLoan, undefined);
    assert.equal(pAfter.isTransferListed, false);
    assert.equal(pAfter.contractYears, 1);
    assert.equal(pAfter.wage, origWage);
  }
});

test('16. Tactical suggestion routes to real club coach who can consider or reject without mutating lineup or tactics', () => {
  const runScenario = (coachStyle: 'Ofensivo' | 'Defesa Sólida', adaptability: number, secondaryPositions: Player['secondaryPositions']) => {
    const state = cloneBase();
    const club = state.clubs[state.userClubId];
    const starter = getStarters(state)[2];
    const origStarters = [...club.tactics.starterIds];
    const origFormation = club.tactics.formation;
    const origMentality = club.tactics.mentality;
    const origPosition = starter.position;

    state.owner = {
      ...state.owner,
      coach: {
        ...state.owner.coach,
        name: coachStyle === 'Ofensivo' ? 'Técnico Flexível' : 'Técnico Conservador',
        style: coachStyle,
        personalityTraits: {
          adaptability,
          riskAppetite: adaptability,
          patience: adaptability,
          demandingness: 100 - adaptability,
        },
        competencies: {
          ...state.owner.coach.competencies!,
          judgment: 80,
        },
      },
    };
    state.players[starter.id] = {
      ...state.players[starter.id],
      overall: 80,
      secondaryPositions,
      personality: { ...state.players[starter.id].personality!, professionalism: 82 },
    };

    const sit = makePlayerSituation(state, state.players[starter.id], {
      id: `sit_tac_${coachStyle}`,
      kind: 'sugestao_funcao_tatica',
    });
    state.behaviorSystem!.pendingSituations = [sit];

    const opened = startChainedDialogue(state, {
      targetType: 'player',
      entityId: starter.id,
      situationId: sit.id,
      situationKind: 'sugestao_funcao_tatica',
    });
    const choice = opened.session!.availableChoices.find((ch) => ch.intent === 'compreensao')!;
    const afterTurn = advanceChainedDialogueTurn(opened.state, starter.id, choice.id);

    const ref = (afterTurn.state.behaviorSystem?.initiativeReferrals || []).find(
      (r) => r.playerId === starter.id && r.kind === 'coach_tactical_suggestion',
    );
    assert.ok(ref, 'Expected coach_tactical_suggestion referral');

    const evaluated = evaluateCoachTacticalSuggestion(afterTurn.state, ref!.id);
    assert.ok(evaluated.referral?.coachDecision);
    assert.equal(evaluated.referral!.coachDecision!.coachName, state.owner.coach.name);

    // Strict governance: starterIds, formation, mentality, and player.position MUST NOT change
    const clubAfter = evaluated.state.clubs[club.id];
    assert.deepEqual(clubAfter.tactics.starterIds, origStarters);
    assert.equal(clubAfter.tactics.formation, origFormation);
    assert.equal(clubAfter.tactics.mentality, origMentality);
    assert.equal(evaluated.state.players[starter.id].position, origPosition);
    return evaluated.verdict;
  };

  const verdictAccept = runScenario('Ofensivo', 85, ['MC', 'PD']);
  const verdictReject = runScenario('Defesa Sólida', 20, []);
  assert.equal(verdictAccept, 'considerar');
  assert.equal(verdictReject, 'rejeitar');
});

test('17. Staff relationship support produces coherent trust gain and coach followup processed by real coach', () => {
  const state = cloneBase();
  const player = getStarters(state)[1];
  state.players[player.id] = {
    ...state.players[player.id],
    behavior: {
      ...state.players[player.id].behavior!,
      coachRelation: {
        ...state.players[player.id].behavior!.coachRelation,
        trust: 45,
        status: 'inquieto',
        statusLabel: 'Inquieto',
      },
    },
  };
  const sit = makePlayerSituation(state, state.players[player.id], {
    id: 'sit_staff_support',
    kind: 'apoio_relacao_comissao',
  });
  state.behaviorSystem!.pendingSituations = [sit];

  const opened = startChainedDialogue(state, {
    targetType: 'player',
    entityId: player.id,
    situationId: sit.id,
    situationKind: 'apoio_relacao_comissao',
  });
  const choice = opened.session!.availableChoices.find((ch) => ch.intent === 'compreensao')!;
  const afterTurn = advanceChainedDialogueTurn(opened.state, player.id, choice.id);

  assert.ok(
    afterTurn.state.players[player.id].behavior!.coachRelation.trust > 45,
    'Supportive response must improve player trust',
  );
  const pendingFollowup = (afterTurn.state.behaviorSystem?.initiativeReferrals || []).find(
    (r) => r.playerId === player.id && r.kind === 'coach_relationship_followup',
  );
  assert.ok(pendingFollowup, 'Expected coach_relationship_followup referral');
  assert.equal(pendingFollowup!.status, 'pendente');

  const afterCoach = processPendingCoachReferrals(afterTurn.state, afterTurn.state.currentRound);
  const resolvedFollowup = (afterCoach.behaviorSystem?.initiativeReferrals || []).find(
    (r) => r.id === pendingFollowup!.id,
  );
  assert.equal(resolvedFollowup?.status, 'avaliada');
  assert.equal(resolvedFollowup?.coachDecision?.coachName, state.owner.coach.name);
});

test('18. Legacy saves without initiativeReferrals migrate and process cleanly', () => {
  const legacy = cloneBase();
  const beh = legacy.behaviorSystem as unknown as Record<string, unknown>;
  delete beh.initiativeReferrals;

  const migrated = migrateBehavioralSystemState(legacy);
  assert.equal(migrated.behaviorSystem!.initiativeReferrals, undefined);
  const afterRound = advanceBehavioralRound(migrated, migrated.currentRound);
  assert.ok(afterRound.behaviorSystem);
});

