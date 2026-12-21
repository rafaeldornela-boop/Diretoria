import test from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState } from './seasonEngine';
import {
  advanceBehavioralRound,
  advanceBehavioralSeason,
  advanceChainedDialogueTurn,
  getPlayerBehavioralOverview,
  migrateBehavioralSystemState,
  startChainedDialogue,
} from './playerBehaviorEngine';
import {
  describePlayerMedicalBehaviorQualitative,
  evaluatePlayerMedicalBehaviorRound,
} from './playerMedicalBehaviorEngine';
import { evaluateAIActionProposals } from '../ai/aiActionGateway';
import {
  applyPlayerDialogueTurn,
  buildPlayerDialogueContext,
  buildPlayerPromptPayload,
  getPlayerContextualQuickTopics,
} from '../ai/playerAI';
import { buildStaffContextSnapshot } from '../ai/staffAI';
import type { Fixture, InjuryHistoryEntry, Player } from '../types/game';

function getFirstUserSenior() {
  const state = migrateBehavioralSystemState(createNewGameState('bra_fla'));
  const player = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && p.squadLevel !== 'youth',
  )!;
  return { state, player };
}

function makeHistoryEntry(overrides: Partial<InjuryHistoryEntry> = {}): InjuryHistoryEntry {
  return {
    id: 'inj_hist_1',
    season: 1,
    round: 2,
    origin: 'match',
    family: 'muscular',
    bodyArea: 'coxa posterior',
    severity: 'incapacitating',
    label: 'Estiramento muscular',
    roundsMissed: 4,
    isRecurrence: false,
    clearedSeason: 1,
    clearedRound: 6,
    ...overrides,
  };
}

function makeActiveInjury(overrides: Partial<NonNullable<Player['activeInjury']>> = {}): NonNullable<Player['activeInjury']> {
  return {
    id: 'inj_act_1',
    origin: 'match',
    family: 'muscular',
    bodyArea: 'coxa posterior',
    severity: 'long_term',
    label: 'Lesão muscular grave',
    initialRounds: 6,
    roundsRemaining: 5,
    startedSeason: 1,
    startedRound: 3,
    unavailableForMatch: true,
    aggravationRisk: 0.35,
    ...overrides,
  };
}

test('1. Personalidades diferentes reagem de forma distinta à mesma lesão', () => {
  const { state, player } = getFirstUserSenior();
  const inj = makeActiveInjury({ roundsRemaining: 5, severity: 'long_term' });

  const resilientPro: Player = {
    ...player,
    activeInjury: inj,
    ambition: 'Aceita ser reserva',
    specialTraits: ['Forte mentalmente', 'Profissional exemplar'],
    personality: {
      ...player.personality,
      resilience: 90,
      composure: 88,
      professionalism: 92,
      discipline: 90,
      ambition: 45,
      competitiveness: 48,
      temperament: 84,
      loyalty: 80,
    },
  };

  const insecureAmbitious: Player = {
    ...player,
    activeInjury: inj,
    ambition: 'Quer ser a estrela do time',
    specialTraits: ['Ambicioso', 'Temperamental', 'Treme em grandes jogos'],
    personality: {
      ...player.personality,
      resilience: 32,
      composure: 30,
      professionalism: 46,
      discipline: 44,
      ambition: 92,
      competitiveness: 90,
      temperament: 34,
      loyalty: 40,
    },
  };

  const resPro = evaluatePlayerMedicalBehaviorRound({
    state,
    player: resilientPro,
    completedRound: 3,
    playedMinutes: 0,
    matchRating: 0,
    isStarter: true,
    consecutiveBenchRounds: 0,
    coachTrust: 70,
    trainingLevel: 3,
    hasFitnessCoach: true,
    healthParkLevel: 1,
    fitnessCoachRating: 75,
    doctorRating: 75,
    physioRating: 75,
  });

  const resIns = evaluatePlayerMedicalBehaviorRound({
    state,
    player: insecureAmbitious,
    completedRound: 3,
    playedMinutes: 0,
    matchRating: 0,
    isStarter: true,
    consecutiveBenchRounds: 0,
    coachTrust: 70,
    trainingLevel: 3,
    hasFitnessCoach: true,
    healthParkLevel: 1,
    fitnessCoachRating: 75,
    doctorRating: 75,
    physioRating: 75,
  });

  assert.ok(resPro.medicalPsychology && resIns.medicalPsychology);
  assert.ok(
    resIns.medicalPsychology!.reinjuryFear > resPro.medicalPsychology!.reinjuryFear,
    'Atleta inseguro deve sentir mais receio que atleta resiliente',
  );
  assert.ok(
    resIns.medicalPsychology!.absenceFrustration > resPro.medicalPsychology!.absenceFrustration,
    'Atleta ambicioso/temperamental deve sentir mais frustração que resiliente/profissional',
  );
  assert.ok(
    resPro.medicalPsychology!.physicalConfidence > resIns.medicalPsychology!.physicalConfidence,
    'Atleta resiliente deve preservar mais confiança física diante da mesma lesão',
  );
});

test('2. Recorrência dispara receio acentuado de novas lesões e registra memória única', () => {
  const { state, player } = getFirstUserSenior();
  const recurrent: Player = {
    ...player,
    personality: { ...player.personality, composure: 48, resilience: 45 },
    specialTraits: ['Treme em grandes jogos'],
    injuryHistory: [makeHistoryEntry({ id: 'h1', season: state.season, round: 1, clearedSeason: state.season, clearedRound: 4 })],
    activeInjury: makeActiveInjury({
      id: 'h2_rec',
      recurrenceOfInjuryId: 'h1',
      severity: 'incapacitating',
      roundsRemaining: 3,
    }),
  };

  const r1 = evaluatePlayerMedicalBehaviorRound({
    state,
    player: recurrent,
    completedRound: 5,
    playedMinutes: 0,
    matchRating: 0,
    isStarter: true,
    consecutiveBenchRounds: 0,
    coachTrust: 65,
    trainingLevel: 2,
    hasFitnessCoach: false,
    healthParkLevel: 0,
    fitnessCoachRating: null,
    doctorRating: null,
    physioRating: null,
  });

  assert.ok((r1.medicalPsychology?.reinjuryFear ?? 0) >= 25);
  assert.equal(r1.memories.length, 1);
  assert.equal(r1.memories[0].kind, 'saude');
  assert.match(r1.memories[0].summary, /recidiva/i);

  // Idempotency: re-running same round must not duplicate memory or stack fear
  const r2 = evaluatePlayerMedicalBehaviorRound({
    state,
    player: {
      ...recurrent,
      behavior: { ...recurrent.behavior!, medicalPsychology: r1.medicalPsychology },
    },
    completedRound: 5,
    playedMinutes: 0,
    matchRating: 0,
    isStarter: true,
    consecutiveBenchRounds: 0,
    coachTrust: 65,
    trainingLevel: 2,
    hasFitnessCoach: false,
    healthParkLevel: 0,
    fitnessCoachRating: null,
    doctorRating: null,
    physioRating: null,
  });
  assert.equal(r2.changed, false);
  assert.equal(r2.memories.length, 0);
});

test('3. Frustração por afastamento prolongado e partida decisiva perdida', () => {
  const { state, player } = getFirstUserSenior();
  const knockoutFixture: Fixture = {
    id: 'fx_decisive_semi',
    leagueId: 'copa_brasil',
    cupId: 'copa_brasil',
    competitionName: 'Copa Nacional',
    stageName: 'Semifinal',
    isKnockout: true,
    round: 6,
    homeClubId: state.userClubId,
    awayClubId: Object.keys(state.clubs).find((id) => id !== state.userClubId)!,
    played: true,
    homeGoals: 1,
    awayGoals: 2,
    homeXg: 1.2,
    awayXg: 1.4,
  };

  const ambitious: Player = {
    ...player,
    ambition: 'Quer ser a estrela do time',
    specialTraits: ['Ambicioso', 'Decisivo'],
    personality: { ...player.personality, ambition: 88, competitiveness: 86, resilience: 52 },
    activeInjury: makeActiveInjury({ initialRounds: 5, roundsRemaining: 4, severity: 'incapacitating' }),
  };

  const out = evaluatePlayerMedicalBehaviorRound({
    state,
    player: ambitious,
    completedRound: 6,
    userFixture: knockoutFixture,
    playedMinutes: 0,
    matchRating: 0,
    isStarter: true,
    consecutiveBenchRounds: 0,
    coachTrust: 65,
    trainingLevel: 3,
    hasFitnessCoach: true,
    healthParkLevel: 1,
    fitnessCoachRating: 75,
    doctorRating: 75,
    physioRating: 75,
  });

  assert.ok((out.medicalPsychology?.absenceFrustration ?? 0) >= 20);
  assert.ok(out.moraleDelta < 0);
  assert.ok(out.memories.some((m) => /decisiva/i.test(m.summary)));
  assert.deepEqual(out.medicalPsychology?.missedDecisiveMatchIds, ['fx_decisive_semi']);

  // Next round with same fixture ID must never record missed decisive memory twice
  const outSameFx = evaluatePlayerMedicalBehaviorRound({
    state,
    player: {
      ...ambitious,
      behavior: { ...ambitious.behavior!, medicalPsychology: out.medicalPsychology },
    },
    completedRound: 7,
    userFixture: knockoutFixture,
    playedMinutes: 0,
    matchRating: 0,
    isStarter: true,
    consecutiveBenchRounds: 0,
    coachTrust: 65,
    trainingLevel: 3,
    hasFitnessCoach: true,
    healthParkLevel: 1,
    fitnessCoachRating: 75,
    doctorRating: 75,
    physioRating: 75,
  });
  assert.equal(outSameFx.memories.filter((m) => /decisiva/i.test(m.summary)).length, 0);
});

test('4 & 5. Reação ao retorno gradual vs retorno apressado depende de personalidade e relação com treinador', () => {
  const { state, player } = getFirstUserSenior();
  const recentEntry = makeHistoryEntry({
    id: 'inj_rtn_ep',
    family: 'ligament_joint',
    severity: 'long_term',
    roundsMissed: 6,
    isRecurrence: true,
    season: state.season,
    round: 1,
    clearedSeason: state.season,
    clearedRound: 7,
  });

  const baseCleared: Player = {
    ...player,
    activeInjury: null,
    injuryHistory: [recentEntry],
    specialTraits: ['Profissional exemplar'],
    personality: { ...player.personality, professionalism: 88, discipline: 85, composure: 50, resilience: 50 },
  };

  // Gradual return with good coach trust -> feels backed ("respaldado")
  const gradual = evaluatePlayerMedicalBehaviorRound({
    state,
    player: baseCleared,
    completedRound: 7,
    playedMinutes: 25,
    matchRating: 6.7,
    isStarter: false,
    consecutiveBenchRounds: 0,
    coachTrust: 78,
    trainingLevel: 3,
    hasFitnessCoach: true,
    healthParkLevel: 1,
    fitnessCoachRating: 76,
    doctorRating: 76,
    physioRating: 76,
  });
  assert.equal(gradual.medicalPsychology?.returnManagementPerception, 'respaldado');
  assert.ok(gradual.coachRelDelta.trust >= 0);

  // Rushed return (90 min while restricted) with low trust & fragile composure -> feels pressured
  const rushed = evaluatePlayerMedicalBehaviorRound({
    state,
    player: {
      ...baseCleared,
      specialTraits: ['Treme em grandes jogos'],
      personality: { ...baseCleared.personality, composure: 40, resilience: 42 },
    },
    completedRound: 7,
    playedMinutes: 90,
    matchRating: 6.0,
    isStarter: true,
    consecutiveBenchRounds: 0,
    coachTrust: 42,
    trainingLevel: 3,
    hasFitnessCoach: true,
    healthParkLevel: 1,
    fitnessCoachRating: 76,
    doctorRating: 76,
    physioRating: 76,
  });
  assert.equal(rushed.medicalPsychology?.returnManagementPerception, 'pressionado');
  assert.ok(rushed.coachRelDelta.trust < 0);
  assert.ok(rushed.memories.some((m) => m.sentiment === 'negativo' && m.kind === 'saude'));
  assert.ok(rushed.situation?.kind === 'retorno_lesao');
});

test('6. Recuperação da confiança, alívio e decaimento natural após retorno bem-sucedido', () => {
  const { state, player } = getFirstUserSenior();
  const oldEntry = makeHistoryEntry({
    id: 'inj_done_1',
    severity: 'incapacitating',
    roundsMissed: 4,
    season: 1,
    round: 1,
    clearedSeason: 1,
    clearedRound: 4,
  });

  const returning: Player = {
    ...player,
    activeInjury: null,
    injuryHistory: [oldEntry],
    behavior: {
      ...player.behavior!,
      medicalPsychology: {
        physicalConfidence: 76,
        reinjuryFear: 26,
        absenceFrustration: 20,
        returnAnxiety: 14,
        returnManagementPerception: 'respaldado',
        statusTag: 'Cauteloso com o físico',
        lastProcessedSeason: 1,
        lastProcessedRound: 11,
        postClearanceCleanAppearances: 1,
        reliefRoundsRemaining: 0,
      },
    },
  };

  // Round 12 clean appearance -> crosses 2 clean apps post-clearance -> triggers one-shot relief!
  const out = evaluatePlayerMedicalBehaviorRound({
    state: { ...state, currentRound: 12 },
    player: returning,
    completedRound: 12,
    playedMinutes: 82,
    matchRating: 7.1,
    isStarter: true,
    consecutiveBenchRounds: 0,
    coachTrust: 74,
    trainingLevel: 4,
    hasFitnessCoach: true,
    healthParkLevel: 2,
    fitnessCoachRating: 80,
    doctorRating: 80,
    physioRating: 80,
  });

  assert.ok(out.medicalPsychology);
  assert.ok(out.medicalPsychology!.physicalConfidence > 76);
  assert.ok(out.medicalPsychology!.reinjuryFear < 26);
  assert.equal(out.medicalPsychology!.lastReliefEventId, 'inj_done_1');
  assert.ok(out.moraleDelta > 0);
  assert.ok(out.memories.some((m) => /Alívio e satisfação/i.test(m.summary)));

  // Second clean round must not duplicate relief memory
  const out2 = evaluatePlayerMedicalBehaviorRound({
    state: { ...state, currentRound: 13 },
    player: {
      ...returning,
      behavior: { ...returning.behavior!, medicalPsychology: out.medicalPsychology },
    },
    completedRound: 13,
    playedMinutes: 80,
    matchRating: 7.0,
    isStarter: true,
    consecutiveBenchRounds: 0,
    coachTrust: 75,
    trainingLevel: 4,
    hasFitnessCoach: true,
    healthParkLevel: 2,
    fitnessCoachRating: 80,
    doctorRating: 80,
    physioRating: 80,
  });
  assert.equal(out2.memories.filter((m) => /Alívio e satisfação/i.test(m.summary)).length, 0);

  // Season rollover softens any remaining transient penalty
  const withSeasonEnd = advanceBehavioralSeason(
    {
      ...state,
      players: {
        ...state.players,
        [returning.id]: {
          ...returning,
          behavior: {
            ...returning.behavior!,
            medicalPsychology: {
              ...out.medicalPsychology!,
              reinjuryFear: 30,
              absenceFrustration: 30,
              returnAnxiety: 30,
              physicalConfidence: 70,
            },
          },
        },
      },
    },
    1,
    2,
  );
  const rolled = withSeasonEnd.players[returning.id].behavior!.medicalPsychology!;
  assert.ok(rolled.reinjuryFear < 30);
  assert.ok(rolled.physicalConfidence > 70);
});

test('7 & 8. Jogadores sem histórico médico não sofrem nenhum efeito e saves antigos migram limpos', () => {
  const { state, player } = getFirstUserSenior();
  const healthyPlayer: Player = {
    ...player,
    activeInjury: null,
    injuryHistory: [],
    behavior: {
      ...player.behavior!,
      medicalPsychology: undefined,
    },
  };

  const evalRes = evaluatePlayerMedicalBehaviorRound({
    state,
    player: healthyPlayer,
    completedRound: 1,
    playedMinutes: 90,
    matchRating: 6.9,
    isStarter: true,
    consecutiveBenchRounds: 0,
    coachTrust: 70,
    trainingLevel: 3,
    hasFitnessCoach: true,
    healthParkLevel: 0,
    fitnessCoachRating: 75,
    doctorRating: 75,
    physioRating: 75,
  });
  assert.equal(evalRes.changed, false);
  assert.equal(evalRes.medicalPsychology, undefined);
  assert.equal(evalRes.moraleDelta, 0);
  assert.equal(evalRes.memories.length, 0);

  // Legacy save compatibility: removing behavior & medicalPsychology still migrates cleanly
  const legacyState = {
    ...state,
    players: {
      ...state.players,
      [player.id]: { ...player, behavior: undefined, injuryHistory: undefined, activeInjury: undefined },
    },
  };
  const migrated = migrateBehavioralSystemState(legacyState);
  assert.ok(migrated.players[player.id].behavior);
  assert.equal(migrated.players[player.id].behavior!.medicalPsychology, undefined);
  const afterRound = advanceBehavioralRound(migrated, 1);
  assert.equal(afterRound.players[player.id].behavior!.medicalPsychology, undefined);
});

test('9 & 10. Integração com diálogos encadeados, playerAI, staffAI e AIActionGateway', () => {
  const { state, player } = getFirstUserSenior();
  const concernedPlayer: Player = {
    ...player,
    activeInjury: makeActiveInjury({
      id: 'inj_dlg_rec',
      roundsRemaining: 3,
      severity: 'incapacitating',
      recurrenceOfInjuryId: 'inj_prev',
    }),
    behavior: {
      ...player.behavior!,
      medicalPsychology: {
        physicalConfidence: 64,
        reinjuryFear: 58,
        absenceFrustration: 42,
        returnAnxiety: 22,
        returnManagementPerception: 'equilibrado',
        statusTag: 'Receio de nova lesão',
        lastProcessedSeason: state.season,
        lastProcessedRound: state.currentRound,
        postClearanceCleanAppearances: 0,
        reliefRoundsRemaining: 0,
      },
    },
  };
  const preparedState = {
    ...state,
    players: { ...state.players, [player.id]: concernedPlayer },
  };

  // Qualitative view & overview never leak raw physicalProfile values
  const view = describePlayerMedicalBehaviorQualitative(concernedPlayer);
  assert.equal(view.hasConcern, true);
  assert.match(view.summary, /receio/i);
  const overview = getPlayerBehavioralOverview(preparedState, concernedPlayer);
  assert.equal(overview.medicalBehaviorTag, 'Receio de nova lesão');

  // Chained dialogue flow: 'preocupacao_saude' -> 'compreensao' reduces fear & builds trust
  const started = startChainedDialogue(preparedState, {
    targetType: 'player',
    entityId: player.id,
    situationKind: 'preocupacao_saude',
  });
  assert.ok(started.session);
  assert.match(started.session!.messages[0].text, /DM|receio|segurança/i);
  const compChoice = started.session!.availableChoices.find((c) => c.intent === 'compreensao')!;
  const afterDlg = advanceChainedDialogueTurn(started.state, player.id, compChoice.id);
  assert.ok(
    afterDlg.state.players[player.id].behavior!.medicalPsychology!.reinjuryFear < 58,
    'Acolhimento na conversa deve aliviar receio de nova lesão',
  );
  assert.ok(
    afterDlg.state.players[player.id].behavior!.memories.some((m) => m.kind === 'saude'),
  );

  // playerAI context + quick topics + prompt payload
  const pCtx = buildPlayerDialogueContext(preparedState, player.id)!;
  assert.ok(pCtx.physicalAndMedical.medicalBehaviorSummary);
  const topics = getPlayerContextualQuickTopics(preparedState, concernedPlayer);
  assert.ok(topics.some((t) => t.id === 'saude_retorno'));
  const payload = buildPlayerPromptPayload(preparedState, player.id, 'Como você está se sentindo na recuperação?');
  assert.match(payload.prompt, /Estado emocional sobre saúde:/);

  // staffAI surfaces behavioral health alerts to coach & medical staff
  const staffSnap = buildStaffContextSnapshot(preparedState);
  assert.ok(
    staffSnap.squadSummary.medicalIntelligence.behavioralHealthAlerts?.some(
      (a) => a.playerId === player.id,
    ),
  );

  // AIActionGateway approves advisory suggest_medical_return_plan and blocks direct injury mutation
  const gw = evaluateAIActionProposals(preparedState, [
    {
      type: 'suggest_medical_return_plan',
      targetEntityId: player.id,
      rationale: 'Manter retorno gradual acompanhado pelo DM nas próximas duas rodadas.',
    },
    {
      type: 'set_injury',
      targetEntityId: player.id,
      rationale: 'Tentar zerar lesão diretamente via conversa.',
    },
  ]);
  assert.equal(gw.approvedProposals.length, 1);
  assert.equal(gw.rejectedProposals.length, 1);
  assert.equal(gw.rejectedProposals[0].blockedAsForbiddenMutation, true);
  assert.equal(gw.mutatedGameState, false);

  // Gateway rejects suggest_medical_return_plan for player without any medical context
  const healthyOther = Object.values(preparedState.players).find(
    (p) => p.clubId === preparedState.userClubId && p.id !== player.id && !p.activeInjury && (!p.injuryHistory || p.injuryHistory.length === 0),
  );
  if (healthyOther) {
    const gwHealthy = evaluateAIActionProposals(preparedState, [
      {
        type: 'suggest_medical_return_plan',
        targetEntityId: healthyOther.id,
        rationale: 'Plano de retorno sem lesão real.',
      },
    ]);
    assert.equal(gwHealthy.approvedProposals.length, 0);
  }

  // applyPlayerDialogueTurn turns suggest_medical_return_plan into advisoryNote without clearing injury
  const turn = applyPlayerDialogueTurn(preparedState, {
    playerId: player.id,
    userMessage: 'Vamos cuidar do seu retorno com calma.',
    response: {
      reply: 'Fico mais tranquilo sabendo que vocês vão respeitar o meu tempo junto ao DM.',
      tone: 'conciliador',
      proposedActions: [
        {
          type: 'suggest_medical_return_plan',
          rationale: 'Acompanhar evolução física antes de liberar 90 minutos.',
        },
        {
          type: 'set_injury',
          rationale: 'Curar imediatamente.',
        },
      ],
    },
    modelUsed: 'gemini-4-hydrogen',
    nowMs: 123456,
  });
  assert.equal(turn.blockedMutationsCount, 1);
  assert.ok(turn.advisoryNotes.some((n) => /retorno sugerido/i.test(n)));
  assert.ok(turn.nextState.players[player.id].activeInjury, 'Conversa nunca altera lesão ativa diretamente');
});
