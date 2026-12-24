import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  sellUserPlayer,
} from '../engine/seasonEngine';
import { hireClubCoach } from '../engine/hometownEngine';
import { migrateBehavioralSystemState } from '../engine/playerBehaviorEngine';
import {
  clearPlayerDialogueCache,
  migratePlayerAIDialoguesState,
  resetPlayerDialogueCooldowns,
  sendPlayerDialogueMessage,
  type PlayerDialogueStructuredOutput,
} from './playerAI';
import {
  clearStaffAIRuntimeCache,
  migrateStaffAIState,
  runTechnicalMeeting,
  sendStaffDialogueMessage,
  type StaffDialogueTurnPayload,
  type TechnicalMeetingApplyPayload,
} from './staffAI';
import {
  migrateClubPresidentState,
  sendPresidentDialogueMessage,
  type PresidentDialogueStructuredOutput,
} from './presidentAI';
import {
  clearPressAIRuntimeCaches,
  generatePressArticle,
  migratePressAIState,
  startPressInterview,
  submitPressInterviewAnswers,
  type PressArticleAIResponse,
  type PressInterviewPublishAIResponse,
  type PressInterviewStartAIResponse,
} from './pressAI';
import {
  applyAIStateOperation,
  reduceAIStateStore,
  type AIStateMutationOperation,
  type AIStateOperationOutcome,
  type AIStateTransactionStore,
} from './aiStateTransaction';
import type { AIProviderResult } from './types';
import type { GameState } from '../types/game';
import { COACH_CONTACT_ID } from '../engine/presidentConversationEngine';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * Minimal React-equivalent functional state harness mirroring App.tsx's
 * `setGameState(prev => ...)` + `careerSessionIdRef` transactional store.
 */
function createFunctionalStateHarness(initialState: GameState) {
  let current = initialState;
  let careerSessionId = 1;

  return {
    getState: () => current,
    getCareerSessionId: () => careerSessionId,
    mutate: (updater: (prev: GameState) => GameState) => {
      current = updater(current);
      return current;
    },
    startNewCareer: (nextState: GameState) => {
      careerSessionId += 1;
      current = nextState;
      return current;
    },
    dispatchAI: (op: AIStateMutationOperation): AIStateOperationOutcome => {
      const outcome = applyAIStateOperation(current, op, {
        currentCareerSessionId: careerSessionId,
      });
      if (outcome.applied) {
        current = outcome.nextState;
      }
      return outcome;
    },
  };
}

function makeSuccessResult<T>(data: T): AIProviderResult<T> {
  return {
    ok: true,
    data,
    rawText: JSON.stringify(data),
    model: 'gemini-3.5-flash-lite',
    usage: {
      estimatedInputTokens: 120,
      estimatedOutputTokens: 80,
      totalTokens: 200,
      latencyMs: 45,
      attempts: 1,
      model: 'gemini-3.5-flash-lite',
    },
  };
}

type StaffDialogueModelOutput = StaffDialogueTurnPayload['modelData'];
type StaffMeetingModelOutput = TechnicalMeetingApplyPayload['modelData'];

function createPreparedState(clubId = 'flamengo', worldSeed = 777001): GameState {
  clearPlayerDialogueCache();
  resetPlayerDialogueCooldowns();
  clearStaffAIRuntimeCache();
  clearPressAIRuntimeCaches();

  let state = createNewGameState(clubId, undefined, { worldSeed });
  state = migrateClubPresidentState(state);
  state = migratePlayerAIDialoguesState(state);
  state = migrateStaffAIState(state);
  state = migratePressAIState(state);
  return state;
}

function findFirstUserSeniorPlayerId(state: GameState): string {
  const player = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && p.squadLevel !== 'youth',
  );
  assert.ok(player, 'Expected at least one senior player at user club');
  return player.id;
}

describe('AI GameState Integrity — Regression Suite (Tests A–F + Character/Session Guards)', () => {
  it('Teste A: player conversation resolves after unrelated club mutations -> both changes survive intact', async () => {
    const store = createFunctionalStateHarness(createPreparedState('flamengo', 1001));
    const playerId = findFirstUserSeniorPlayerId(store.getState());
    const initialMorale = store.getState().players[playerId].morale;

    const deferred = createDeferred<AIProviderResult<PlayerDialogueStructuredOutput>>();
    const pendingCall = sendPlayerDialogueMessage(
      store.getState(),
      playerId,
      'Conto com a sua entrega na sequência da temporada.',
      {
        requester: async () => deferred.promise as Promise<AIProviderResult<any>>,
        bypassCache: true,
        bypassCooldown: true,
        careerSessionId: store.getCareerSessionId(),
      },
    );

    // Concurrent mutation in another club sector while Gemini call is in flight:
    // finances + tactics + news feed change
    const initialBalance = store.getState().clubs[store.getState().userClubId].balance;
    store.mutate((prev) => ({
      ...prev,
      clubs: {
        ...prev.clubs,
        [prev.userClubId]: {
          ...prev.clubs[prev.userClubId],
          balance: initialBalance + 1_250_000,
          tactics: {
            ...prev.clubs[prev.userClubId].tactics,
            formation: '3-5-2',
            mentality: 'ofensiva',
          },
        },
      },
    }));

    // Now the async AI response arrives
    deferred.resolve(
      makeSuccessResult<PlayerDialogueStructuredOutput>({
        reply: 'Pode contar comigo, professor. Vou responder em campo todos os dias.',
        tone: 'confiante',
        summaryForMemory: 'Treinador reforçou confiança no atleta para a sequência.',
        memoryCategory: 'elogio',
        memoryImportance: 7,
        proposedActions: [
          {
            type: 'adjust_player_relationship',
            targetEntityId: playerId,
            direction: 'positiva',
            rationale: 'Conversa motivacional produtiva com o treinador.',
          },
        ],
      }),
    );

    const res = await pendingCall;
    assert.equal(res.ok, true);
    if (!res.ok) return;

    const outcome = store.dispatchAI({
      type: 'player_dialogue_turn',
      guard: res.guard,
      payload: res.turnPayload,
    });

    assert.equal(outcome.applied, true);
    const finalState = store.getState();

    // 1. Concurrent club mutations MUST survive
    assert.equal(finalState.clubs[finalState.userClubId].balance, initialBalance + 1_250_000);
    assert.equal(finalState.clubs[finalState.userClubId].tactics.formation, '3-5-2');
    assert.equal(finalState.clubs[finalState.userClubId].tactics.mentality, 'ofensiva');

    // 2. Player AI dialogue & bounded consequence MUST also be applied
    const conv = finalState.playerAIDialogues?.[playerId];
    assert.ok(conv, 'Player conversation should exist');
    assert.ok(
      conv.recentTranscript.some((m) => m.text.includes('Pode contar comigo, professor')),
      'Player reply should be persisted in transcript',
    );
    assert.ok(
      finalState.players[playerId].morale >= initialMorale,
      'Player morale/relationship update should be applied on latest state',
    );
  });

  it('Teste B: staff conversation and technical meeting resolve after advancing round -> stale responses rejected cleanly', async () => {
    const store = createFunctionalStateHarness(createPreparedState('flamengo', 2002));
    const staffDeferred = createDeferred<AIProviderResult<StaffDialogueModelOutput>>();
    const meetingDeferred = createDeferred<AIProviderResult<StaffMeetingModelOutput>>();

    const pendingStaff = sendStaffDialogueMessage(
      store.getState(),
      COACH_CONTACT_ID,
      'Qual sua leitura tática para o jogo desta rodada?',
      {
        requester: async () => staffDeferred.promise as Promise<AIProviderResult<any>>,
        bypassCooldown: true,
        careerSessionId: store.getCareerSessionId(),
      },
    );

    const pendingMeeting = runTechnicalMeeting(
      store.getState(),
      {
        topicId: 'desempenho_recente',
        participantIds: [COACH_CONTACT_ID, 'staff_fitness'],
      },
      {
        requester: async () => meetingDeferred.promise as Promise<AIProviderResult<any>>,
        bypassCooldown: true,
        careerSessionId: store.getCareerSessionId(),
      },
    );

    // Advance the round BEFORE either AI request resolves
    const roundBefore = store.getState().currentRound;
    store.mutate((prev) => advanceRoundAndSimulateOthers(prev));
    assert.equal(store.getState().currentRound, roundBefore + 1);
    const stateAfterAdvance = store.getState();

    staffDeferred.resolve(
      makeSuccessResult<StaffDialogueModelOutput>({
        reply: 'Sugiro pressionar a saída de bola nesta rodada.',
        tone: 'analitico',
        stance: 'alinhado',
        recommendationTitle: 'Pressão alta',
        recommendationDetail: 'Subir a marcação nos primeiros 20 minutos.',
        summaryForMemory: 'Sugeriu pressão alta.',
        memoryCategory: 'recomendacao',
        memoryImportance: 6,
        proposedActions: [
          {
            type: 'adjust_staff_trust',
            targetEntityId: COACH_CONTACT_ID,
            direction: 'positiva',
            rationale: 'Alinhamento tático.',
          },
        ],
      }),
    );

    meetingDeferred.resolve(
      makeSuccessResult<StaffMeetingModelOutput>({
        meetingHeadline: 'Reunião sobre desempenho da rodada antiga',
        executiveSynthesis: 'Síntese da rodada antiga.',
        contributions: [
          {
            staffId: COACH_CONTACT_ID,
            staffName: stateAfterAdvance.owner.coach.name,
            roleLabel: 'Técnico',
            stance: 'alinhado',
            analysis: 'Análise antiga.',
            keyDataPoint: 'Rodada antiga',
            specificRecommendation: 'Ajustar linha média.',
          },
        ],
        divergences: [],
        agreedNextSteps: ['Revisar bolas paradas'],
      }),
    );

    const [staffRes, meetingRes] = await Promise.all([pendingStaff, pendingMeeting]);
    assert.equal(staffRes.ok, true);
    assert.equal(meetingRes.ok, true);
    if (!staffRes.ok || !meetingRes.ok) return;

    const staffOutcome = store.dispatchAI({
      type: 'staff_dialogue_turn',
      guard: staffRes.guard,
      payload: staffRes.turnPayload,
    });
    assert.equal(staffOutcome.applied, false);
    if (!staffOutcome.applied) {
      assert.equal(staffOutcome.reason, 'STALE_CALENDAR');
    }

    const meetingOutcome = store.dispatchAI({
      type: 'technical_meeting_result',
      guard: meetingRes.guard,
      payload: meetingRes.meetingPayload,
    });
    assert.equal(meetingOutcome.applied, false);
    if (!meetingOutcome.applied) {
      assert.equal(meetingOutcome.reason, 'STALE_CALENDAR');
    }

    // Latest state MUST be completely untouched (identical reference)
    assert.equal(store.getState(), stateAfterAdvance);
    assert.equal(store.getState().currentRound, roundBefore + 1);
    assert.equal(store.getState().staffAI?.meetings.length ?? 0, 0);
  });

  it('Teste C: conversation resolves after starting a new career -> new career stays 100% intact', async () => {
    const store = createFunctionalStateHarness(createPreparedState('flamengo', 3003));
    const oldPlayerId = findFirstUserSeniorPlayerId(store.getState());

    const playerDeferred = createDeferred<AIProviderResult<PlayerDialogueStructuredOutput>>();
    const presDeferred = createDeferred<AIProviderResult<PresidentDialogueStructuredOutput>>();

    const pendingPlayer = sendPlayerDialogueMessage(
      store.getState(),
      oldPlayerId,
      'Vamos focar no título do campeonato.',
      {
        requester: async () => playerDeferred.promise as Promise<AIProviderResult<any>>,
        bypassCache: true,
        bypassCooldown: true,
        careerSessionId: store.getCareerSessionId(),
      },
    );

    const pendingPres = sendPresidentDialogueMessage(
      store.getState(),
      'Presidente, quero confirmar as metas da temporada.',
      (async () => presDeferred.promise) as any,
      { careerSessionId: store.getCareerSessionId() },
    );

    // User starts a BRAND-NEW career before either response returns
    const newCareerState = createPreparedState('palmeiras', 999999);
    store.startNewCareer(newCareerState);
    const snapshotNewCareer = JSON.stringify(store.getState());

    playerDeferred.resolve(
      makeSuccessResult<PlayerDialogueStructuredOutput>({
        reply: 'Estou focado no Flamengo.',
        tone: 'confiante',
        summaryForMemory: 'Foco no título pelo clube antigo.',
        memoryCategory: 'conversa',
        memoryImportance: 6,
      }),
    );

    presDeferred.resolve(
      makeSuccessResult<PresidentDialogueStructuredOutput>({
        reply: 'As metas do Flamengo são claras.',
        tone: 'firme',
        relationshipShift: 'melhora',
        summaryForMemory: 'Alinhamento com presidência antiga.',
        memoryCategory: 'conversa',
      }),
    );

    const [playerRes, presRes] = await Promise.all([pendingPlayer, pendingPres]);
    assert.equal(playerRes.ok, true);
    assert.equal(presRes.ok, true);
    if (!playerRes.ok || !presRes.ok) return;

    const pOut = store.dispatchAI({
      type: 'player_dialogue_turn',
      guard: playerRes.guard,
      payload: playerRes.turnPayload,
    });
    assert.equal(pOut.applied, false);
    if (!pOut.applied) assert.equal(pOut.reason, 'CAREER_CHANGED');

    const prOut = store.dispatchAI({
      type: 'president_dialogue_turn',
      guard: presRes.guard,
      payload: presRes.turnPayload,
    });
    assert.equal(prOut.applied, false);
    if (!prOut.applied) assert.equal(prOut.reason, 'CAREER_CHANGED');

    // New career MUST be byte-for-byte identical
    assert.equal(store.getState().userClubId, 'palmeiras');
    assert.equal(JSON.stringify(store.getState()), snapshotNewCareer);
  });

  it('Teste D: two (and four) independent async AI operations finish at different times -> none overwrites another', async () => {
    const store = createFunctionalStateHarness(createPreparedState('flamengo', 4004));
    const playerId = findFirstUserSeniorPlayerId(store.getState());

    const dPlayer = createDeferred<AIProviderResult<PlayerDialogueStructuredOutput>>();
    const dStaff = createDeferred<AIProviderResult<StaffDialogueModelOutput>>();
    const dPres = createDeferred<AIProviderResult<PresidentDialogueStructuredOutput>>();
    const dArt1 = createDeferred<AIProviderResult<PressArticleAIResponse>>();
    const dArt2 = createDeferred<AIProviderResult<PressArticleAIResponse>>();

    // All 5 async AI operations start from the SAME initial GameState snapshot!
    const snap = store.getState();
    const sid = store.getCareerSessionId();

    const p1 = sendPlayerDialogueMessage(snap, playerId, 'Excelente semana de treinos.', {
      requester: async () => dPlayer.promise as Promise<AIProviderResult<any>>,
      bypassCache: true,
      bypassCooldown: true,
      careerSessionId: sid,
    });
    const p2 = sendStaffDialogueMessage(snap, COACH_CONTACT_ID, 'Como está a transição defensiva?', {
      requester: async () => dStaff.promise as Promise<AIProviderResult<any>>,
      bypassCooldown: true,
      careerSessionId: sid,
    });
    const p3 = sendPresidentDialogueMessage(
      snap,
      'Como avalia o equilíbrio financeiro atual?',
      (async () => dPres.promise) as any,
      { careerSessionId: sid },
    );
    const p4 = generatePressArticle(
      snap,
      { outlet: 'Gazeta do Gramado', journalistId: 'journ_gazeta', editorialKind: 'analise' },
      {
        requester: async () => dArt1.promise as Promise<AIProviderResult<any>>,
        bypassCache: true,
        bypassCooldown: true,
        nowMs: 1_700_000_100,
        careerSessionId: sid,
      },
    );
    const p5 = generatePressArticle(
      snap,
      { outlet: 'Diário da Bola BR', journalistId: 'journ_diario', editorialKind: 'opiniao' },
      {
        requester: async () => dArt2.promise as Promise<AIProviderResult<any>>,
        bypassCache: true,
        bypassCooldown: true,
        nowMs: 1_700_000_200,
        careerSessionId: sid,
      },
    );

    // Resolve out-of-order: President -> Press 1 -> Player -> Staff -> Press 2
    dPres.resolve(
      makeSuccessResult<PresidentDialogueStructuredOutput>({
        reply: 'Estamos atentos ao caixa e mantemos responsabilidade.',
        tone: 'profissional',
        relationshipShift: 'melhora',
        summaryForMemory: 'Alinhamento financeiro na presidência.',
        memoryCategory: 'conversa',
        detectedPromise: 'Manter a folha salarial equilibrada nesta temporada.',
      }),
    );
    const resPres = await p3;
    assert.equal(resPres.ok, true);
    if (resPres.ok) {
      assert.equal(
        store.dispatchAI({
          type: 'president_dialogue_turn',
          guard: resPres.guard,
          payload: resPres.turnPayload,
        }).applied,
        true,
      );
    }

    dArt1.resolve(
      makeSuccessResult<PressArticleAIResponse>({
        editorialKind: 'analise',
        headline: 'Análise Tática: Equipe busca consistência no meio-campo',
        subheadline: 'Dados apontam foco na organização.',
        body: 'A comissão técnica avalia ajustes pontuais sem abrir mão do equilíbrio.',
        category: 'desempenho',
        sentiment: 'neutro',
        verifiedEventNote: 'Preparação do elenco na rodada atual.',
        summaryForMemory: 'Publicou análise tática sobre consistência.',
      }),
    );
    const resArt1 = await p4;
    assert.equal(resArt1.ok, true);
    if (resArt1.ok && resArt1.guard && resArt1.articlePayload) {
      assert.equal(
        store.dispatchAI({
          type: 'press_article_generated',
          guard: resArt1.guard,
          payload: resArt1.articlePayload,
        }).applied,
        true,
      );
    }

    dPlayer.resolve(
      makeSuccessResult<PlayerDialogueStructuredOutput>({
        reply: 'Obrigado pelo retorno, vou manter o ritmo forte nos treinos.',
        tone: 'entusiasmado',
        summaryForMemory: 'Recebeu elogio pela semana de treinos.',
        memoryCategory: 'elogio',
        memoryImportance: 6,
      }),
    );
    const resPlayer = await p1;
    assert.equal(resPlayer.ok, true);
    if (resPlayer.ok) {
      assert.equal(
        store.dispatchAI({
          type: 'player_dialogue_turn',
          guard: resPlayer.guard,
          payload: resPlayer.turnPayload,
        }).applied,
        true,
      );
    }

    dStaff.resolve(
      makeSuccessResult<StaffDialogueModelOutput>({
        reply: 'A recomposição dos volantes melhorou, mas exige atenção nas costas dos laterais.',
        tone: 'analitico',
        stance: 'ressalva',
        recommendationTitle: 'Cobertura dos laterais',
        recommendationDetail: 'Reforçar cobertura do primeiro volante nas subidas laterais.',
        summaryForMemory: 'Alertou sobre cobertura nas costas dos laterais.',
        memoryCategory: 'avaliacao',
        memoryImportance: 7,
      }),
    );
    const resStaff = await p2;
    assert.equal(resStaff.ok, true);
    if (resStaff.ok) {
      assert.equal(
        store.dispatchAI({
          type: 'staff_dialogue_turn',
          guard: resStaff.guard,
          payload: resStaff.turnPayload,
        }).applied,
        true,
      );
    }

    dArt2.resolve(
      makeSuccessResult<PressArticleAIResponse>({
        editorialKind: 'opiniao',
        headline: 'Opinião: Arquibancada acompanha de perto o projeto do clube',
        subheadline: 'Torcida cobra regularidade dentro de casa.',
        body: 'O ambiente na arquibancada reflete expectativa moderada para a sequência.',
        category: 'diretoria',
        sentiment: 'neutro',
        verifiedEventNote: 'Ambiente da torcida na temporada atual.',
        summaryForMemory: 'Publicou coluna sobre expectativa da torcida.',
      }),
    );
    const resArt2 = await p5;
    assert.equal(resArt2.ok, true);
    if (resArt2.ok && resArt2.guard && resArt2.articlePayload) {
      assert.equal(
        store.dispatchAI({
          type: 'press_article_generated',
          guard: resArt2.guard,
          payload: resArt2.articlePayload,
        }).applied,
        true,
      );
    }

    // Verify ALL FIVE independent async AI results survived on the final GameState!
    const finalState = store.getState();
    assert.ok(
      finalState.clubPresident?.recentTranscript.some((m) =>
        m.text.includes('Estamos atentos ao caixa'),
      ),
      'President dialogue must survive',
    );
    assert.ok(
      finalState.playerAIDialogues?.[playerId]?.recentTranscript.some((m) =>
        m.text.includes('manter o ritmo forte'),
      ),
      'Player dialogue must survive',
    );
    assert.ok(
      finalState.staffAI?.conversations[COACH_CONTACT_ID]?.recentTranscript.some((m) =>
        m.text.includes('recomposição dos volantes'),
      ),
      'Staff dialogue must survive',
    );
    assert.ok(
      finalState.staffAI?.recommendations.some((r) => r.topic === 'Cobertura dos laterais'),
      'Staff recommendation must survive',
    );
    assert.ok(
      finalState.newsFeed.some((a) =>
        a.headline.includes('Análise Tática: Equipe busca consistência'),
      ),
      'First AI press article must survive',
    );
    assert.ok(
      finalState.newsFeed.some((a) =>
        a.headline.includes('Opinião: Arquibancada acompanha de perto'),
      ),
      'Second AI press article must survive',
    );
    assert.equal(
      finalState.pressAI?.articlesGeneratedThisRound?.count,
      2,
      'Per-round AI article counter must accurately accumulate to 2',
    );
  });

  it('Teste E: communication failures apply zero partial or corrupted state', async () => {
    const store = createFunctionalStateHarness(createPreparedState('flamengo', 5005));
    const playerId = findFirstUserSeniorPlayerId(store.getState());
    const initialSerialized = JSON.stringify(store.getState());

    const failingRequester = async (): Promise<AIProviderResult<any>> => ({
      ok: false,
      error: {
        code: 'RATE_LIMITED',
        message: 'Limite temporário de requisições atingido (HTTP 429).',
        statusCode: 429,
        retryable: true,
        attempts: 1,
      },
    });

    const throwingRequester = async (): Promise<AIProviderResult<any>> => {
      throw new Error('ECONNRESET');
    };

    const rPlayer = await sendPlayerDialogueMessage(store.getState(), playerId, 'Teste erro', {
      requester: failingRequester,
      bypassCache: true,
      bypassCooldown: true,
    });
    assert.equal(rPlayer.ok, false);

    const rStaff = await sendStaffDialogueMessage(store.getState(), COACH_CONTACT_ID, 'Teste erro', {
      requester: failingRequester,
      bypassCooldown: true,
    });
    assert.equal(rStaff.ok, false);

    const rPres = await sendPresidentDialogueMessage(
      store.getState(),
      'Teste erro',
      throwingRequester as any,
    );
    assert.equal(rPres.ok, false);

    const rPress = await generatePressArticle(
      store.getState(),
      { outlet: 'Gazeta do Gramado', editorialKind: 'noticia' },
      { requester: failingRequester, bypassCache: true, bypassCooldown: true },
    );
    assert.equal(rPress.ok, false);

    assert.equal(JSON.stringify(store.getState()), initialSerialized);
  });

  it('Teste F: applied AI changes across all domains survive JSON save/load and all migrations intact', async () => {
    const store = createFunctionalStateHarness(createPreparedState('flamengo', 6006));
    const playerId = findFirstUserSeniorPlayerId(store.getState());
    const sid = store.getCareerSessionId();

    // 1. Player dialogue
    const pRes = await sendPlayerDialogueMessage(
      store.getState(),
      playerId,
      'Conto com você como referência técnica.',
      {
        requester: async () =>
          makeSuccessResult<PlayerDialogueStructuredOutput>({
            reply: 'Assumo essa responsabilidade com tranquilidade.',
            tone: 'confiante',
            summaryForMemory: 'Assumiu papel de referência técnica.',
            memoryCategory: 'expectativa',
            memoryImportance: 8,
          }) as any,
        bypassCache: true,
        bypassCooldown: true,
        careerSessionId: sid,
      },
    );
    assert.equal(pRes.ok, true);
    if (pRes.ok) {
      assert.equal(
        store.dispatchAI({
          type: 'player_dialogue_turn',
          guard: pRes.guard,
          payload: pRes.turnPayload,
        }).applied,
        true,
      );
    }

    // 2. President dialogue
    const prRes = await sendPresidentDialogueMessage(
      store.getState(),
      'Quero alinhar metas do projeto.',
      (async () =>
        makeSuccessResult<PresidentDialogueStructuredOutput>({
          reply: 'Nosso compromisso é combinar competitividade com saúde financeira.',
          tone: 'alinhado',
          relationshipShift: 'melhora',
          summaryForMemory: 'Alinhamento estratégico com a presidência.',
          memoryCategory: 'decisao',
        })) as any,
      { careerSessionId: sid },
    );
    assert.equal(prRes.ok, true);
    if (prRes.ok) {
      assert.equal(
        store.dispatchAI({
          type: 'president_dialogue_turn',
          guard: prRes.guard,
          payload: prRes.turnPayload,
        }).applied,
        true,
      );
    }

    // 3. Staff dialogue + recommendation decision
    const stRes = await sendStaffDialogueMessage(
      store.getState(),
      COACH_CONTACT_ID,
      'Como ajustamos a bola parada?',
      {
        requester: async () =>
          makeSuccessResult<StaffDialogueModelOutput>({
            reply: 'Podemos trabalhar marcação mista nos escanteios.',
            tone: 'propositivo',
            stance: 'alinhado',
            recommendationTitle: 'Bola parada mista',
            recommendationDetail: 'Treinar posicionamento misto na área defensiva.',
            summaryForMemory: 'Propôs marcação mista na bola parada.',
            memoryCategory: 'recomendacao',
            memoryImportance: 7,
          }) as any,
        bypassCooldown: true,
        careerSessionId: sid,
      },
    );
    assert.equal(stRes.ok, true);
    if (stRes.ok) {
      assert.equal(
        store.dispatchAI({
          type: 'staff_dialogue_turn',
          guard: stRes.guard,
          payload: stRes.turnPayload,
        }).applied,
        true,
      );
      const recId = store.getState().staffAI?.recommendations.at(-1)?.id;
      assert.ok(recId);
      assert.equal(
        store.dispatchAI({
          type: 'staff_recommendation_decision',
          recommendationId: recId!,
          decision: 'aceita',
        }).applied,
        true,
      );
    }

    // 4. Press interview start + publish
    const startRes = await startPressInterview(
      store.getState(),
      { kind: 'individual', journalistIds: ['journ_diario'] },
      {
        requester: async () =>
          makeSuccessResult<PressInterviewStartAIResponse>({
            sessionTitle: 'Exclusiva no CT',
            contextSummary: 'Conversa sobre o início de trabalho.',
            questions: [
              {
                journalistId: 'journ_diario',
                topic: 'Planejamento',
                question: 'O clube vai priorizar estabilidade nesta temporada?',
                suggestedAngles: ['Sim, trabalho sólido passo a passo.'],
              },
            ],
          }) as any,
        bypassCooldown: true,
        nowMs: 1_700_001_000,
        careerSessionId: sid,
      },
    );
    assert.equal(startRes.ok, true);
    assert.ok(startRes.guard && startRes.interviewStartPayload);
    const startOut = store.dispatchAI({
      type: 'press_interview_started',
      guard: startRes.guard!,
      payload: startRes.interviewStartPayload!,
    });
    assert.equal(startOut.applied, true);

    const activeQId = store.getState().pressAI?.activeInterview?.questions[0].id;
    assert.ok(activeQId);

    const pubRes = await submitPressInterviewAnswers(
      store.getState(),
      { [activeQId!]: 'Nosso foco é evolução constante dentro de campo.' },
      {
        requester: async () =>
          makeSuccessResult<PressInterviewPublishAIResponse>({
            headline: 'Presidente reforça foco em evolução constante',
            articleSummary: 'Em entrevista exclusiva, direção destacou trabalho contínuo.',
            highlightedQuote: 'Nosso foco é evolução constante dentro de campo.',
            category: 'diretoria',
            sentiment: 'positivo',
            repercussionSummary: 'Declaração bem recebida no ambiente interno.',
            detectedStatementSummary: 'Reforçou foco em evolução constante.',
            isPublicPromise: false,
            journalistReactions: [
              {
                journalistId: 'journ_diario',
                memorySummary: 'Entrevista exclusiva produtiva sobre planejamento.',
                relationShift: 'melhora',
              },
            ],
          }) as any,
        bypassCooldown: true,
        nowMs: 1_700_001_500,
        careerSessionId: sid,
      },
    );
    assert.equal(pubRes.ok, true);
    assert.ok(pubRes.guard && pubRes.interviewPublishPayload);
    assert.equal(
      store.dispatchAI({
        type: 'press_interview_published',
        guard: pubRes.guard!,
        payload: pubRes.interviewPublishPayload!,
      }).applied,
      true,
    );

    // Simulate save -> reload -> full migration pipeline (identical to App.tsx restoreSaveState)
    const serialized = JSON.stringify(store.getState());
    let restored: GameState = JSON.parse(serialized);
    restored = migrateBehavioralSystemState(restored);
    restored = migrateClubPresidentState(restored);
    restored = migratePlayerAIDialoguesState(restored);
    restored = migrateStaffAIState(restored);
    restored = migratePressAIState(restored);

    assert.ok(
      restored.playerAIDialogues?.[playerId]?.recentTranscript.some((m) =>
        m.text.includes('Assumo essa responsabilidade'),
      ),
    );
    assert.ok(
      restored.clubPresident?.recentTranscript.some((m) =>
        m.text.includes('competitividade com saúde financeira'),
      ),
    );
    assert.equal(restored.staffAI?.recommendations.at(-1)?.status, 'aceita');
    assert.equal(restored.pressAI?.activeInterview, null);
    assert.equal(restored.pressAI?.completedInterviews.length, 1);
    assert.ok(
      restored.newsFeed.some((a) =>
        a.headline.includes('Presidente reforça foco em evolução constante'),
      ),
    );
  });

  it('Proteção adicional P6: character leaving club or replaced mid-flight rejects stale AI consequences', async () => {
    const store = createFunctionalStateHarness(createPreparedState('flamengo', 7007));
    const playerId = findFirstUserSeniorPlayerId(store.getState());
    const sid = store.getCareerSessionId();

    const dPlayer = createDeferred<AIProviderResult<PlayerDialogueStructuredOutput>>();
    const dCoach = createDeferred<AIProviderResult<StaffDialogueModelOutput>>();

    const pPlayer = sendPlayerDialogueMessage(store.getState(), playerId, 'Fica conosco?', {
      requester: async () => dPlayer.promise as Promise<AIProviderResult<any>>,
      bypassCache: true,
      bypassCooldown: true,
      careerSessionId: sid,
    });

    const pCoach = sendStaffDialogueMessage(store.getState(), COACH_CONTACT_ID, 'Planos do mês?', {
      requester: async () => dCoach.promise as Promise<AIProviderResult<any>>,
      bypassCooldown: true,
      careerSessionId: sid,
    });

    // Add a 33rd senior player so selling playerId respects the Etapa 2.2 minimum of 32
    store.mutate((prev) => {
      const template = prev.players[playerId];
      const extraId = 'p_test_p6_depth_33';
      return {
        ...prev,
        players: {
          ...prev.players,
          [extraId]: {
            ...template,
            id: extraId,
            name: 'Reserva Profundidade P6',
            activeLoan: undefined,
            squadLevel: 'senior',
            isTransferListed: false,
          },
        },
      };
    });
    // Sell the player AND replace the head coach BEFORE either AI reply resolves
    store.mutate((prev) => sellUserPlayer(prev, playerId));
    const currentCoachName = store.getState().owner.coach.name;
    store.mutate((prev) => {
      const replacementCoach = {
        ...prev.owner.coach,
        name: `${currentCoachName} Substituto`,
      };
      return hireClubCoach(prev, replacementCoach);
    });

    const stateAfterChanges = store.getState();

    dPlayer.resolve(
      makeSuccessResult<PlayerDialogueStructuredOutput>({
        reply: 'Quero continuar aqui.',
        tone: 'profissional',
        summaryForMemory: 'Conversa obsoleta.',
        memoryCategory: 'conversa',
        memoryImportance: 5,
      }),
    );
    dCoach.resolve(
      makeSuccessResult<StaffDialogueModelOutput>({
        reply: 'Vamos manter o esquema.',
        tone: 'analitico',
        stance: 'alinhado',
        summaryForMemory: 'Conversa obsoleta com técnico demitido.',
        memoryCategory: 'conversa',
        memoryImportance: 5,
      }),
    );

    const [playerRes, coachRes] = await Promise.all([pPlayer, pCoach]);
    assert.equal(playerRes.ok, true);
    assert.equal(coachRes.ok, true);
    if (!playerRes.ok || !coachRes.ok) return;

    const pOut = store.dispatchAI({
      type: 'player_dialogue_turn',
      guard: playerRes.guard,
      payload: playerRes.turnPayload,
    });
    assert.equal(pOut.applied, false);
    if (!pOut.applied) assert.equal(pOut.reason, 'CHARACTER_UNAVAILABLE');

    const cOut = store.dispatchAI({
      type: 'staff_dialogue_turn',
      guard: coachRes.guard,
      payload: coachRes.turnPayload,
    });
    assert.equal(cOut.applied, false);
    if (!cOut.applied) assert.equal(cOut.reason, 'CHARACTER_UNAVAILABLE');

    assert.equal(store.getState(), stateAfterChanges);
  });

  it('Proteção adicional: dismissing an open press interview mid-flight blocks stale publication', async () => {
    const store = createFunctionalStateHarness(createPreparedState('flamengo', 8008));
    const sid = store.getCareerSessionId();

    const startRes = await startPressInterview(
      store.getState(),
      { kind: 'individual', journalistIds: ['journ_gazeta'] },
      {
        requester: async () =>
          makeSuccessResult<PressInterviewStartAIResponse>({
            sessionTitle: 'Entrevista Pré-Rodada',
            contextSummary: 'Pergunta rápida.',
            questions: [
              {
                journalistId: 'journ_gazeta',
                topic: 'Escalação',
                question: 'Há dúvidas para o time titular?',
                suggestedAngles: ['Decidiremos após o último treino.'],
              },
            ],
          }) as any,
        bypassCooldown: true,
        nowMs: 1_700_002_000,
        careerSessionId: sid,
      },
    );
    assert.equal(startRes.ok, true);
    store.dispatchAI({
      type: 'press_interview_started',
      guard: startRes.guard!,
      payload: startRes.interviewStartPayload!,
    });

    const qId = store.getState().pressAI!.activeInterview!.questions[0].id;
    const dPub = createDeferred<AIProviderResult<PressInterviewPublishAIResponse>>();

    const pendingPub = submitPressInterviewAnswers(
      store.getState(),
      { [qId]: 'Definiremos após a última atividade.' },
      {
        requester: async () => dPub.promise as Promise<AIProviderResult<any>>,
        bypassCooldown: true,
        nowMs: 1_700_002_100,
        careerSessionId: sid,
      },
    );

    // User dismisses the open interview while publication is still in flight
    store.dispatchAI({ type: 'press_interview_dismissed' });
    assert.equal(store.getState().pressAI?.activeInterview, null);
    const stateAfterDismiss = store.getState();

    dPub.resolve(
      makeSuccessResult<PressInterviewPublishAIResponse>({
        headline: 'Matéria que não deveria ser publicada',
        articleSummary: 'Sessão encerrada.',
        highlightedQuote: 'Definiremos após a última atividade.',
        category: 'desempenho',
        sentiment: 'neutro',
        repercussionSummary: 'Nenhuma.',
        journalistReactions: [],
      }),
    );

    const pubRes = await pendingPub;
    assert.equal(pubRes.ok, true);
    if (!pubRes.ok || !pubRes.guard || !pubRes.interviewPublishPayload) return;

    const pubOut = store.dispatchAI({
      type: 'press_interview_published',
      guard: pubRes.guard,
      payload: pubRes.interviewPublishPayload,
    });
    assert.equal(pubOut.applied, false);
    if (!pubOut.applied) assert.equal(pubOut.reason, 'SESSION_STALE');
    assert.equal(store.getState(), stateAfterDismiss);
  });
});

describe('React Transaction Purity & Determinism (Etapa 1 — Correção Final)', () => {
  it('applying the exact same operation twice with the same state and context produces structurally identical outcomes', async () => {
    clearPlayerDialogueCache();
    resetPlayerDialogueCooldowns();
    clearStaffAIRuntimeCache();
    clearPressAIRuntimeCaches();

    const base = createPreparedState('flamengo', 5001);
    const playerId = findFirstUserSeniorPlayerId(base);

    // 1. Player dialogue turn
    const playerRes = await sendPlayerDialogueMessage(base, playerId, 'Foco total para o próximo jogo.', {
      requester: async () =>
        makeSuccessResult<PlayerDialogueStructuredOutput>({
          reply: 'Estou focado e pronto para ajudar a equipe.',
          tone: 'confiante',
          summaryForMemory: 'Atleta reafirmou foco total para a rodada.',
          memoryCategory: 'relacao',
          memoryImportance: 7,
          proposedActions: [
            {
              type: 'adjust_coach_relationship',
              direction: 'positiva',
              intensity: 'leve',
              rationale: 'Conversa positiva de alinhamento.',
            },
          ],
        }) as any,
      bypassCooldown: true,
      bypassCache: true,
      nowMs: 1_700_010_000,
      careerSessionId: 1,
    });
    assert.equal(playerRes.ok, true);
    if (!playerRes.ok) return;
    const playerOp: AIStateMutationOperation = {
      type: 'player_dialogue_turn',
      guard: playerRes.guard,
      payload: playerRes.turnPayload,
    };
    const pOut1 = applyAIStateOperation(base, playerOp, { currentCareerSessionId: 1 });
    const pOut2 = applyAIStateOperation(base, playerOp, { currentCareerSessionId: 1 });
    assert.deepEqual(pOut1, pOut2);

    // 2. President dialogue turn
    const presRes = await sendPresidentDialogueMessage(
      base,
      'Presidente, alinhando metas da temporada.',
      async () =>
        makeSuccessResult<PresidentDialogueStructuredOutput>({
          reply: 'Seguimos alinhados com o planejamento financeiro e esportivo.',
          tone: 'firme',
          relationshipShift: 'melhora',
          advisorySuggestions: ['Manter equilíbrio salarial'],
          summaryForMemory: 'Reunião de alinhamento com a presidência.',
          memoryCategory: 'decisao',
          memoryImportance: 7,
          detectedPromise: 'Manter equilíbrio financeiro no trimestre.',
          proposedActions: [],
        }) as any,
      { careerSessionId: 1, nowMs: 1_700_010_100 },
    );
    assert.equal(presRes.ok, true);
    if (!presRes.ok) return;
    const presOp: AIStateMutationOperation = {
      type: 'president_dialogue_turn',
      guard: presRes.guard,
      payload: presRes.turnPayload,
    };
    const prOut1 = applyAIStateOperation(base, presOp, { currentCareerSessionId: 1 });
    const prOut2 = applyAIStateOperation(base, presOp, { currentCareerSessionId: 1 });
    assert.deepEqual(prOut1, prOut2);

    // 3. Staff dialogue turn + recommendation
    const staffRes = await sendStaffDialogueMessage(
      base,
      COACH_CONTACT_ID,
      'Como está a intensidade dos treinos?',
      {
        requester: async () =>
          makeSuccessResult<StaffDialogueModelOutput>({
            reply: 'O grupo respondeu bem, mas recomendo dosar a carga.',
            tone: 'analitico',
            stance: 'alinhado',
            divergencePoint: '',
            recommendationTitle: 'Dosar carga semanal',
            recommendationDetail: 'Reduzir volume físico na quinta-feira.',
            summaryForMemory: 'Treinador recomendou dosar carga física.',
            memoryCategory: 'recomendacao',
            memoryImportance: 7,
            proposedActions: [],
          }) as any,
        bypassCooldown: true,
        nowMs: 1_700_010_200,
        careerSessionId: 1,
      },
    );
    assert.equal(staffRes.ok, true);
    if (!staffRes.ok) return;
    const staffOp: AIStateMutationOperation = {
      type: 'staff_dialogue_turn',
      guard: staffRes.guard,
      payload: staffRes.turnPayload,
    };
    const sOut1 = applyAIStateOperation(base, staffOp, { currentCareerSessionId: 1 });
    const sOut2 = applyAIStateOperation(base, staffOp, { currentCareerSessionId: 1 });
    assert.deepEqual(sOut1, sOut2);

    // 4. Technical meeting
    const meetingRes = await runTechnicalMeeting(
      base,
      {
        topicId: 'desempenho_recente',
        participantIds: [COACH_CONTACT_ID, 'staff_fitness'],
      },
      {
        requester: async () =>
          makeSuccessResult<StaffMeetingModelOutput>({
            meetingHeadline: 'Planejamento integrado da semana',
            executiveSynthesis: 'Alinhamento entre parte tática e controle de carga.',
            contributions: [
              {
                staffId: COACH_CONTACT_ID,
                staffName: base.owner.coach.name,
                roleLabel: 'Treinador Principal',
                stance: 'alinhado',
                analysis: 'Compactação defensiva é prioridade.',
                keyDataPoint: 'Últimos 3 jogos sem sofrer gols no 1º tempo.',
                specificRecommendation: 'Treinar saída sob pressão.',
              },
            ],
            divergences: [],
            agreedNextSteps: ['Aplicar treino tático reduzido'],
            proposedActions: [],
          }) as any,
        bypassCooldown: true,
        nowMs: 1_700_010_300,
        careerSessionId: 1,
      },
    );
    assert.equal(meetingRes.ok, true);
    if (!meetingRes.ok) return;
    const meetOp: AIStateMutationOperation = {
      type: 'technical_meeting_result',
      guard: meetingRes.guard,
      payload: meetingRes.meetingPayload,
    };
    const mOut1 = applyAIStateOperation(base, meetOp, { currentCareerSessionId: 1 });
    const mOut2 = applyAIStateOperation(base, meetOp, { currentCareerSessionId: 1 });
    assert.deepEqual(mOut1, mOut2);
  });

  it('React StrictMode / concurrent updater re-evaluation never generates different IDs, duplicates effects, or resolves success when rejected', async () => {
    const base = createPreparedState('flamengo', 5002);

    const staffRes = await sendStaffDialogueMessage(
      base,
      COACH_CONTACT_ID,
      'Avaliação do elenco para a próxima rodada.',
      {
        requester: async () =>
          makeSuccessResult<StaffDialogueModelOutput>({
            reply: 'Recomendo atenção à recuperação muscular.',
            tone: 'analitico',
            stance: 'alinhado',
            divergencePoint: '',
            recommendationTitle: 'Recuperação ativa',
            recommendationDetail: 'Sessão leve pós-jogo.',
            summaryForMemory: 'Recomendação de recuperação ativa.',
            memoryCategory: 'recomendacao',
            memoryImportance: 6,
            proposedActions: [],
          }) as any,
        bypassCooldown: true,
        nowMs: 1_700_020_000,
        careerSessionId: 1,
      },
    );
    assert.equal(staffRes.ok, true);
    if (!staffRes.ok) return;

    const op: AIStateMutationOperation = {
      type: 'staff_dialogue_turn',
      guard: staffRes.guard,
      payload: staffRes.turnPayload,
    };

    // Simulate React StrictMode invoking the pure updater twice on the same prevStore
    const initialStore: AIStateTransactionStore = {
      state: base,
      committedOutcomes: [],
    };
    const eval1 = reduceAIStateStore(initialStore, op, 1, { currentCareerSessionId: 1 });
    const eval2 = reduceAIStateStore(initialStore, op, 1, { currentCareerSessionId: 1 });
    assert.deepEqual(eval1, eval2);
    assert.equal(eval1.state.staffAI?.conversations[COACH_CONTACT_ID]?.recentTranscript.length, 2);

    // Simulate React discarding a speculative evaluation on an old state and re-evaluating
    // after the round advanced (meaning the committed outcome MUST be rejected, never resolved as success)
    const advancedState = advanceRoundAndSimulateOthers(base);
    const advancedStore: AIStateTransactionStore = {
      state: advancedState,
      committedOutcomes: [],
    };
    const speculativeEval = reduceAIStateStore(initialStore, op, 2, { currentCareerSessionId: 1 });
    assert.equal(speculativeEval.committedOutcomes[0].outcome.applied, true);

    const committedEval = reduceAIStateStore(advancedStore, op, 2, { currentCareerSessionId: 1 });
    const committedOutcome = committedEval.committedOutcomes[0].outcome;
    assert.equal(committedOutcome.applied, false);
    if (!committedOutcome.applied) {
      assert.equal(committedOutcome.reason, 'STALE_CALENDAR');
      assert.equal(committedOutcome.retryable, true);
      assert.ok(committedOutcome.errorMessage.length > 0);
    }
    assert.equal(committedEval.state, advancedState);
  });

  it('two concurrent operations in the same React batch preserve both changes and resolve after commit', async () => {
    const base = createPreparedState('flamengo', 5003);
    const playerId = findFirstUserSeniorPlayerId(base);

    const [playerRes, presRes] = await Promise.all([
      sendPlayerDialogueMessage(base, playerId, 'Vamos manter a concentração.', {
        requester: async () =>
          makeSuccessResult<PlayerDialogueStructuredOutput>({
            reply: 'Com certeza, professor.',
            tone: 'confiante',
            summaryForMemory: 'Comprometimento mantido.',
            memoryCategory: 'relacao',
            memoryImportance: 6,
            proposedActions: [],
          }) as any,
        bypassCooldown: true,
        bypassCache: true,
        nowMs: 1_700_030_000,
        careerSessionId: 1,
      }),
      sendPresidentDialogueMessage(
        base,
        'Presidente, seguimos fortes.',
        async () =>
          makeSuccessResult<PresidentDialogueStructuredOutput>({
            reply: 'Excelente postura da comissão.',
            tone: 'firme',
            relationshipShift: 'melhora',
            advisorySuggestions: [],
            summaryForMemory: 'Diálogo positivo.',
            memoryCategory: 'conversa',
            memoryImportance: 6,
            detectedPromise: '',
            proposedActions: [],
          }) as any,
        { careerSessionId: 1, nowMs: 1_700_030_100 },
      ),
    ]);
    assert.equal(playerRes.ok, true);
    assert.equal(presRes.ok, true);
    if (!playerRes.ok || !presRes.ok) return;

    // Simulate React batching two setGameStore updaters sequentially before commit
    let store: AIStateTransactionStore = { state: base, committedOutcomes: [] };
    store = reduceAIStateStore(
      store,
      { type: 'player_dialogue_turn', guard: playerRes.guard, payload: playerRes.turnPayload },
      10,
      { currentCareerSessionId: 1 },
    );
    store = reduceAIStateStore(
      store,
      { type: 'president_dialogue_turn', guard: presRes.guard, payload: presRes.turnPayload },
      11,
      { currentCareerSessionId: 1 },
    );

    assert.equal(store.committedOutcomes.length, 2);
    assert.equal(store.committedOutcomes[0].txId, 10);
    assert.equal(store.committedOutcomes[0].outcome.applied, true);
    assert.equal(store.committedOutcomes[1].txId, 11);
    assert.equal(store.committedOutcomes[1].outcome.applied, true);

    const playerTranscript = store.state.playerAIDialogues?.[playerId]?.recentTranscript ?? [];
    assert.ok(playerTranscript.some((m) => m.text === 'Vamos manter a concentração.'));
    assert.ok(playerTranscript.some((m) => m.text === 'Com certeza, professor.'));
    const presidentTranscript = store.state.clubPresident?.recentTranscript ?? [];
    assert.ok(presidentTranscript.some((m) => m.text === 'Presidente, seguimos fortes.'));
    assert.ok(presidentTranscript.some((m) => m.text === 'Excelente postura da comissão.'));
  });
});

