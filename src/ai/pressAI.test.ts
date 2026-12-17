import assert from 'node:assert/strict';
import test from 'node:test';
import { createNewGameState } from '../engine/seasonEngine';
import { publishBoardStatement } from '../engine/newsEngine';
import { evaluateAIActionProposals } from './aiActionGateway';
import { AI_RESPONSE_SCHEMAS, validateStructuredResponse } from './aiResponseValidator';
import { DEFAULT_AI_USAGE_LIMITS } from './aiUsageManager';
import {
  ALL_PRESS_JOURNALISTS,
  ALL_PRESS_OUTLETS,
  MAX_AI_ARTICLES_PER_ROUND,
  buildPressArticlePromptPayload,
  buildStartInterviewPromptPayload,
  clearPressAIRuntimeCaches,
  dismissActivePressInterview,
  extractVerifiableClubEvents,
  generatePressArticle,
  getLeadJournalistForOutlet,
  getPressOutletProfile,
  getRemainingAIArticlesThisRound,
  migratePressAIState,
  recordOfficialBoardStatementInPressMemory,
  startPressInterview,
  submitPressInterviewAnswers,
  summarizeAndCompactJournalistMemory,
  type PressArticleAIResponse,
  type PressInterviewPublishAIResponse,
  type PressInterviewStartAIResponse,
} from './pressAI';
import type { GameState, JournalistMemoryState } from '../types/game';
import type { AIProviderResponse, AIProviderResult } from './types';

function makeFreshState(): GameState {
  clearPressAIRuntimeCaches();
  return createNewGameState('fla');
}

function makeOkResult<T>(data: T, totalTokens = 320): AIProviderResponse<T> {
  return {
    ok: true,
    model: 'gemini-3.5-flash-lite',
    rawText: JSON.stringify(data),
    data,
    usage: {
      estimatedInputTokens: Math.round(totalTokens * 0.65),
      estimatedOutputTokens: Math.round(totalTokens * 0.35),
      totalTokens,
      latencyMs: 120,
      attempts: 1,
      model: 'gemini-3.5-flash-lite',
    },
  };
}

test('1. Notícias baseadas em eventos reais e integração direta com state.newsFeed', async () => {
  const state = makeFreshState();
  const club = state.clubs[state.userClubId];

  const firstUserFixture = state.fixtures.find(
    (f) => f.homeClubId === club.id || f.awayClubId === club.id,
  );
  assert.ok(firstUserFixture, 'Deve existir ao menos uma partida no calendário');
  firstUserFixture.played = true;
  firstUserFixture.homeGoals = 2;
  firstUserFixture.awayGoals = 1;

  const ctx = extractVerifiableClubEvents(state);
  const matchEvent = ctx.events.find((e) => e.kind === 'partida_recente');
  assert.ok(matchEvent, 'Deve extrair o último jogo real como evento verificável');
  assert.ok(matchEvent.facts.includes('2x1') || matchEvent.facts.includes('1x2'));

  const prevFeedCount = state.newsFeed.length;
  const result = await generatePressArticle(
    state,
    {
      outlet: 'Gazeta do Gramado',
      journalistId: 'journ_gazeta',
      editorialKind: 'noticia',
      eventId: matchEvent.id,
    },
    {
      bypassCooldown: true,
      requester: async <T,>(): Promise<AIProviderResult<T>> =>
        makeOkResult<T>(
          {
            headline: `${club.shortName} vence na estreia e mostra organização tática`,
            subheadline: 'Equipe sustenta vantagem construída no tempo regulamentar',
            body: `O ${club.name} confirmou resultado importante na rodada inicial com desempenho consistente no esquema ${club.tactics.formation}.`,
            editorialKind: 'noticia',
            category: 'desempenho',
            sentiment: 'positivo',
            verifiedEventNote: matchEvent.title,
            repercussionNote: 'Estreia reduz pressão inicial na arquibancada.',
            summaryForMemory: `Cobertura da partida ${matchEvent.title}.`,
            proposedActions: [
              {
                type: 'adjust_press_relationship',
                rationale: 'Acesso claro às informações pós-jogo.',
                direction: 'positiva',
              },
            ],
          } as PressArticleAIResponse as T,
          320,
        ),
    },
  );

  assert.equal(result.ok, true);
  assert.ok(result.article);
  assert.equal(result.state.newsFeed.length, prevFeedCount + 1);
  assert.equal(result.state.newsFeed[0].id, result.article.id);
  assert.equal(result.state.newsFeed[0].editorialKind, 'noticia');
  assert.equal(result.state.newsFeed[0].journalistName, 'Henrique Bastos');
  assert.equal(result.state.newsFeed[0].outlet, 'Gazeta do Gramado');
  assert.equal(result.state.newsFeed[0].aiGenerated, true);
  assert.equal(result.state.newsFeed[0].verifiedEventRef, matchEvent.title);
});

test('2 & 3. Diferenciação entre os 5 veículos existentes e personalidades dos 5 jornalistas', () => {
  const state = makeFreshState();
  assert.equal(ALL_PRESS_OUTLETS.length, 5);
  assert.equal(ALL_PRESS_JOURNALISTS.length, 5);

  const scopes = new Set(ALL_PRESS_OUTLETS.map((o) => getPressOutletProfile(o).scope));
  assert.ok(scopes.has('nacional'));
  assert.ok(scopes.has('regional'));

  const credibilities = new Set(
    ALL_PRESS_OUTLETS.map((o) => getPressOutletProfile(o).credibility),
  );
  assert.equal(credibilities.size, 5, 'Cada veículo deve ter credibilidade distinta');

  const names = new Set(ALL_PRESS_JOURNALISTS.map((j) => j.name));
  assert.equal(names.size, 5, 'Cada jornalista deve ter nome próprio distinto');

  const ctx = extractVerifiableClubEvents(state);
  const sharedEvent = ctx.events[0];

  const builtGazeta = buildPressArticlePromptPayload(state, {
    outlet: 'Gazeta do Gramado',
    editorialKind: 'analise',
    eventId: sharedEvent.id,
  });
  const builtArena = buildPressArticlePromptPayload(state, {
    outlet: 'Arena 360',
    editorialKind: 'opiniao',
    eventId: sharedEvent.id,
  });

  assert.ok(!('error' in builtGazeta));
  assert.ok(!('error' in builtArena));
  const sysGazeta = builtGazeta.payload.systemInstruction ?? '';
  const sysArena = builtArena.payload.systemInstruction ?? '';
  assert.notEqual(sysGazeta, sysArena);
  assert.ok(sysGazeta.includes('Henrique Bastos'));
  assert.ok(sysGazeta.includes('Gazeta do Gramado'));
  assert.ok(sysArena.includes('Eduardo Salles'));
  assert.ok(sysArena.includes('Arena 360'));

  for (const outlet of ALL_PRESS_OUTLETS) {
    const j = getLeadJournalistForOutlet(outlet);
    assert.equal(j.outlet, outlet);
  }
});

test('4. Memória de declarações oficiais anteriores, resgate em entrevista e compactação segura', () => {
  const state = makeFreshState();
  const boardRes = publishBoardStatement(state, 'back_squad');
  assert.equal(boardRes.error, undefined);

  const synced = recordOfficialBoardStatementInPressMemory(boardRes.state, 'back_squad');
  assert.equal(synced.pressAI?.publicStatements.length, 1);
  assert.equal(synced.pressAI?.publicStatements[0].source, 'nota_oficial');
  assert.equal(synced.pressAI?.publicStatements[0].isPromise, true);

  const diarioMem = synced.pressAI?.journalistMemories.journ_diario;
  assert.ok(diarioMem && diarioMem.memories.length >= 1);
  assert.ok(diarioMem.memories[0].summary.includes('respaldo total'));

  const interviewPrompt = buildStartInterviewPromptPayload(synced, {
    kind: 'coletiva',
  });
  assert.ok(
    interviewPrompt.payload.prompt.includes('DECLARAÇÕES PÚBLICAS ANTERIORES'),
  );
  assert.ok(interviewPrompt.payload.prompt.includes('respaldo total'));

  let overstuffed: JournalistMemoryState = {
    ...diarioMem,
    memories: Array.from({ length: 14 }, (_, idx) => ({
      id: `m_${idx}`,
      season: 1,
      round: idx + 1,
      category: 'declaracao',
      summary: `Declaração número ${idx + 1} sobre planejamento esportivo e orçamento do clube.`,
      sentiment: 'neutro',
      importance: 5,
    })),
  };
  overstuffed = summarizeAndCompactJournalistMemory(overstuffed);
  assert.equal(overstuffed.memories.length, 8);
  assert.equal(overstuffed.totalCompactedCount, 6);
  assert.ok(overstuffed.compactedArchiveSummary.length > 0);
  assert.ok(overstuffed.compactedArchiveSummary.length <= 480);
});

test('5. Entrevistas e coletivas contextualizadas: abertura, respostas, publicação e contradição', async () => {
  const base = makeFreshState();
  const withBoardNote = recordOfficialBoardStatementInPressMemory(
    publishBoardStatement(base, 'back_squad').state,
    'back_squad',
  );

  const startRes = await startPressInterview(
    withBoardNote,
    { kind: 'coletiva', focusTopic: 'Início de temporada e pressão' },
    {
      bypassCooldown: true,
      nowMs: 10_000,
      requester: async <T,>(): Promise<AIProviderResult<T>> =>
        makeOkResult<T>(
          {
            sessionTitle: 'Coletiva no CT antes da rodada',
            contextSummary: 'Três setoristas acompanham a preparação da equipe.',
            questions: [
              {
                journalistId: 'journ_diario',
                topic: 'Respaldo ao técnico',
                question:
                  'Presidente, o senhor emitiu nota garantindo respaldo total ao técnico. Essa confiança segue inabalável?',
                referencesPastStatement: 'Nota oficial garantindo respaldo total ao técnico.',
                suggestedAngles: [
                  'Reafirmar confiança plena no trabalho',
                  'Condicionar continuidade aos resultados em campo',
                ],
              },
              {
                journalistId: 'journ_gazeta',
                topic: 'Ajuste tático',
                question: 'O esquema atual oferece equilíbrio defensivo suficiente para a sequência?',
                suggestedAngles: [
                  'Defender a ideia de jogo atual',
                  'Sinalizar ajustes pontuais com a comissão',
                ],
              },
              {
                journalistId: 'journ_arena',
                topic: 'Cobrança da torcida',
                question: 'O clube tem elenco para responder à expectativa da arquibancada?',
                suggestedAngles: [
                  'Assumir ambição alta na competição',
                  'Pedir paciência com o projeto',
                ],
              },
            ],
          } as PressInterviewStartAIResponse as T,
          410,
        ),
    },
  );

  assert.equal(startRes.ok, true);
  assert.ok(startRes.session);
  assert.equal(startRes.session.status, 'aberta');
  assert.equal(startRes.session.questions.length, 3);
  assert.ok(startRes.session.questions[0].referencesPastStatement);

  const incompleteRes = await submitPressInterviewAnswers(startRes.state, {
    [startRes.session.questions[0].id]: 'Apenas uma resposta',
  });
  assert.equal(incompleteRes.ok, false);
  assert.equal(incompleteRes.error?.code, 'INVALID_REQUEST');

  const answers: Record<string, string> = {
    [startRes.session.questions[0].id]:
      'Na verdade, ninguém tem cargo garantido se os resultados não vierem rapidamente.',
    [startRes.session.questions[1].id]:
      'Estamos ajustando a compactação defensiva com a comissão técnica.',
    [startRes.session.questions[2].id]:
      'Vamos brigar na parte de cima e honrar cada torcedor no estádio.',
  };

  const prevFeedLen = startRes.state.newsFeed.length;
  const pubRes = await submitPressInterviewAnswers(startRes.state, answers, {
    nowMs: 20_000,
    requester: async <T,>(): Promise<AIProviderResult<T>> =>
      makeOkResult<T>(
        {
          headline: 'Presidente muda tom sobre comando técnico em coletiva tensa',
          articleSummary:
            'Após ter emitido nota de respaldo total ao treinador, o dirigente afirmou em coletiva que a permanência depende de resultados rápidos, gerando debate nos bastidores.',
          highlightedQuote:
            'Ninguém tem cargo garantido se os resultados não vierem rapidamente.',
          category: 'diretoria',
          sentiment: 'tenso',
          repercussionSummary:
            'A mudança de discurso repercutiu imediatamente entre setoristas e torcedores.',
          detectedStatementSummary:
            'Condicionou permanência da comissão técnica a resultados rápidos e prometeu brigar na parte de cima.',
          isPublicPromise: true,
          contradictionDetected:
            'Contradisse a nota oficial anterior que garantia respaldo total e incondicional ao técnico.',
          journalistReactions: [
            {
              journalistId: 'journ_diario',
              memorySummary: 'Dirigente recuou do respaldo incondicional ao técnico durante coletiva.',
              relationShift: 'desgaste',
            },
            {
              journalistId: 'journ_gazeta',
              memorySummary: 'Reconheceu necessidade de ajuste na compactação defensiva.',
              relationShift: 'estavel',
            },
            {
              journalistId: 'journ_arena',
              memorySummary: 'Assumiu cobrança alta e prometeu briga na parte de cima.',
              relationShift: 'melhora',
            },
          ],
          proposedActions: [
            {
              type: 'propose_press_repercussion',
              rationale: 'Mudança de discurso gera pressão sobre o técnico.',
              direction: 'negativa',
              repercussionChannel: 'tecnico',
            },
          ],
        } as PressInterviewPublishAIResponse as T,
        480,
      ),
  });

  assert.equal(pubRes.ok, true);
  assert.ok(pubRes.publishedArticle);
  assert.equal(pubRes.publishedArticle.editorialKind, 'coletiva');
  assert.equal(pubRes.state.newsFeed.length, prevFeedLen + 1);
  assert.equal(pubRes.state.newsFeed[0].id, pubRes.publishedArticle.id);
  assert.equal(pubRes.state.pressAI?.activeInterview, null);
  assert.equal(pubRes.state.pressAI?.completedInterviews.length, 1);

  const stmts = pubRes.state.pressAI!.publicStatements;
  assert.equal(stmts.length, 2);
  assert.equal(stmts[0].isPromise, true);
  assert.equal(stmts[1].status, 'contradita');

  const dismissed = dismissActivePressInterview(startRes.state);
  assert.equal(dismissed.pressAI?.activeInterview, null);
});

test('6. Prevenção de alucinações: ausências sinalizadas e rejeição de notícia sem fato verificável', async () => {
  const state = makeFreshState();
  const ctx = extractVerifiableClubEvents(state);

  assert.ok(
    ctx.missingDataNotes.some((n) => n.includes('Nenhuma partida oficial')),
    'Deve informar explicitamente ausência de partidas disputadas',
  );
  assert.ok(
    ctx.missingDataNotes.some((n) => n.includes('Nenhum jogador está lesionado')),
    'Deve informar explicitamente ausência de lesões',
  );
  assert.ok(
    ctx.missingDataNotes.some((n) => n.includes('ainda não conquistou títulos')),
    'Deve informar explicitamente ausência de títulos',
  );

  let requesterCalled = false;
  const rejected = await generatePressArticle(
    state,
    {
      outlet: 'Gazeta do Gramado',
      editorialKind: 'noticia',
      eventId: 'evt_inventado_goleada_5x0',
    },
    {
      bypassCooldown: true,
      requester: async () => {
        requesterCalled = true;
        throw new Error('Não deveria ter sido chamado');
      },
    },
  );
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error?.code, 'INVALID_REQUEST');
  assert.equal(requesterCalled, false);

  const specRes = await generatePressArticle(
    state,
    {
      outlet: 'Portal Mercado FC',
      editorialKind: 'especulacao',
      eventId: ctx.events[0].id,
    },
    {
      bypassCooldown: true,
      requester: async <T,>(): Promise<AIProviderResult<T>> =>
        makeOkResult<T>({
          headline: 'Cenário de janela: setor ofensivo pode entrar no radar do clube',
          body: 'Com o orçamento atual disponível, analistas de mercado avaliam possíveis movimentos futuros sem confirmação oficial.',
          editorialKind: 'noticia',
          category: 'mercado',
          sentiment: 'neutro',
          verifiedEventNote: ctx.events[0].title,
        } as PressArticleAIResponse as T),
    },
  );
  assert.equal(specRes.ok, true);
  assert.equal(
    specRes.article?.editorialKind,
    'especulacao',
    'Especulação nunca pode ser publicada disfarçada de notícia factual',
  );
});

test('7. Controle de consequências e proteção do motor contra mutações proibidas', async () => {
  const state = makeFreshState();
  const clubBefore = { ...state.clubs[state.userClubId] };
  const playerIds = Object.keys(state.players).slice(0, 5);
  const playerSnapBefore = playerIds.map((id) => ({
    id,
    overall: state.players[id].overall,
    wage: state.players[id].wage,
    contractYears: state.players[id].contractYears,
  }));
  const coachTrustBefore = state.owner.coach.trust ?? 76;

  const gateway = evaluateAIActionProposals(state, [
    { type: 'set_reputation', rationale: 'Aumentar reputação na marra' },
    { type: 'invent_transfer', rationale: 'Criar contratação fictícia' },
    { type: 'create_injury', rationale: 'Lesionar artilheiro' },
    { type: 'finances_direct_edit', rationale: 'Mudar saldo do clube' },
    { type: 'edit_contract', rationale: 'Renovar contrato sem motor' },
    { type: 'match_result', rationale: 'Mudar placar' },
    { type: 'player_attributes', rationale: 'Alterar overall' },
    {
      type: 'propose_press_repercussion',
      rationale: 'Repercussão válida na mídia',
      payload: { direction: 'negativa', repercussionChannel: 'tecnico' },
    },
  ]);

  assert.equal(gateway.mutatedGameState, false);
  assert.equal(gateway.approvedProposals.length, 1);
  assert.equal(gateway.rejectedProposals.length, 7);
  assert.ok(gateway.rejectedProposals.every((r) => r.blockedAsForbiddenMutation));

  const ctx = extractVerifiableClubEvents(state);
  const artRes = await generatePressArticle(
    state,
    {
      outlet: 'Diário da Bola BR',
      editorialKind: 'opiniao',
      eventId: ctx.events[0].id,
    },
    {
      bypassCooldown: true,
      requester: async <T,>(): Promise<AIProviderResult<T>> =>
        makeOkResult<T>({
          headline: 'Coluna: transparência financeira será chave na temporada',
          body: 'A gestão entra na temporada sob olhar atento da imprensa e da arquibancada.',
          editorialKind: 'opiniao',
          category: 'diretoria',
          sentiment: 'critico',
          verifiedEventNote: ctx.events[0].title,
          proposedActions: [
            {
              type: 'set_reputation',
              rationale: 'Reduzir reputação do clube diretamente',
              direction: 'negativa',
            },
            {
              type: 'propose_press_repercussion',
              rationale: 'Pressionar confiança do técnico de forma controlada',
              direction: 'negativa',
              repercussionChannel: 'tecnico',
            },
          ],
        } as PressArticleAIResponse as T),
    },
  );

  assert.equal(artRes.ok, true);
  assert.ok(
    artRes.blockedAuthorityNote && artRes.blockedAuthorityNote.includes('bloqueada'),
    'Deve reportar bloqueio de tentativa proibida',
  );

  const clubAfter = artRes.state.clubs[artRes.state.userClubId];
  assert.equal(clubAfter.reputation, clubBefore.reputation);
  assert.equal(clubAfter.balance, clubBefore.balance);
  assert.equal(clubAfter.transferBudget, clubBefore.transferBudget);
  for (const snap of playerSnapBefore) {
    assert.equal(artRes.state.players[snap.id].overall, snap.overall);
    assert.equal(artRes.state.players[snap.id].wage, snap.wage);
    assert.equal(artRes.state.players[snap.id].contractYears, snap.contractYears);
  }
  assert.equal(artRes.state.owner.coach.trust, coachTrustBefore - 2);
});

test('8. Persistência no save (JSON round-trip) e compatibilidade com saves antigos', () => {
  const state = makeFreshState();
  const withNote = recordOfficialBoardStatementInPressMemory(
    publishBoardStatement(state, 'market_ambition').state,
    'market_ambition',
  );

  const serialized = JSON.stringify(withNote);
  const restored = migratePressAIState(JSON.parse(serialized) as GameState);
  assert.equal(restored.pressAI?.publicStatements.length, 1);
  assert.equal(
    restored.pressAI?.journalistMemories.journ_mercado.memories.length,
    1,
  );
  assert.equal(Object.keys(restored.pressAI!.outletRelations).length, 5);

  const legacy = JSON.parse(JSON.stringify(state)) as GameState;
  delete legacy.pressAI;
  legacy.newsFeed = legacy.newsFeed.map((a) => ({
    id: a.id,
    season: a.season,
    round: a.round,
    dayLabel: a.dayLabel,
    category: a.category,
    outlet: a.outlet,
    headline: a.headline,
    summary: a.summary,
  }));

  const migratedLegacy = migratePressAIState(legacy);
  assert.ok(migratedLegacy.pressAI);
  assert.equal(Object.keys(migratedLegacy.pressAI.outletRelations).length, 5);
  assert.equal(Object.keys(migratedLegacy.pressAI.journalistMemories).length, 5);
  assert.equal(migratedLegacy.newsFeed.length, legacy.newsFeed.length);
});

test('9. Controle de consumo, limite de prompt, cache, cooldown, limite semanal e erros reais (429/503)', async () => {
  let state = makeFreshState();
  const ctx = extractVerifiableClubEvents(state);
  const evtId = ctx.events[0].id;

  const built = buildPressArticlePromptPayload(state, {
    outlet: 'Folha Regional',
    editorialKind: 'analise',
    eventId: evtId,
  });
  assert.ok(!('error' in built));
  assert.ok(
    built.payload.prompt.length <= DEFAULT_AI_USAGE_LIMITS.maxPromptChars,
    'Prompt deve respeitar limite máximo configurado',
  );

  let callCount = 0;
  const mockRequester = async <T,>(): Promise<AIProviderResult<T>> => {
    callCount++;
    return makeOkResult<T>(
      {
        headline: `Análise da rodada #${callCount}`,
        body: 'Leitura editorial baseada exclusivamente nos dados reais do clube nesta semana.',
        editorialKind: 'analise',
        category: 'diretoria',
        sentiment: 'neutro',
        verifiedEventNote: ctx.events[0].title,
      } as PressArticleAIResponse as T,
      250,
    );
  };

  const r1 = await generatePressArticle(
    state,
    { outlet: 'Folha Regional', editorialKind: 'analise', eventId: evtId },
    { nowMs: 1000, requester: mockRequester },
  );
  assert.equal(r1.ok, true);
  assert.equal(r1.fromCache, false);
  assert.equal(callCount, 1);

  const rCooldown = await generatePressArticle(
    r1.state,
    { outlet: 'Folha Regional', editorialKind: 'analise', eventId: evtId },
    { nowMs: 1200, requester: mockRequester },
  );
  assert.equal(rCooldown.ok, false);
  assert.equal(rCooldown.error?.code, 'RATE_LIMITED');
  assert.equal(callCount, 1);

  const rCached = await generatePressArticle(
    r1.state,
    { outlet: 'Folha Regional', editorialKind: 'analise', eventId: evtId },
    { nowMs: 5000, requester: mockRequester },
  );
  assert.equal(rCached.ok, true);
  assert.equal(rCached.fromCache, true);
  assert.equal(rCached.estimatedTokens, 0);
  assert.equal(callCount, 1, 'Cache deve evitar nova chamada ao Gemini');

  state = rCached.state;
  for (let i = 2; i < MAX_AI_ARTICLES_PER_ROUND; i++) {
    const nextRes = await generatePressArticle(
      state,
      {
        outlet: 'Arena 360',
        editorialKind: 'opiniao',
        eventId: evtId,
        customAngle: `Enfoque ${i}`,
      },
      { nowMs: 10_000 + i * 5000, requester: mockRequester },
    );
    assert.equal(nextRes.ok, true);
    state = nextRes.state;
  }
  assert.equal(getRemainingAIArticlesThisRound(state), 0);

  const overCap = await generatePressArticle(
    state,
    { outlet: 'Gazeta do Gramado', editorialKind: 'analise', eventId: evtId },
    { bypassCooldown: true, bypassCache: true, requester: mockRequester },
  );
  assert.equal(overCap.ok, false);
  assert.equal(overCap.error?.code, 'RATE_LIMITED');

  const freshState = makeFreshState();
  const prevLen = freshState.newsFeed.length;
  const err429 = await generatePressArticle(
    freshState,
    { outlet: 'Arena 360', editorialKind: 'opiniao', eventId: evtId },
    {
      bypassCooldown: true,
      bypassCache: true,
      requester: async () => ({
        ok: false,
        error: {
          code: 'RATE_LIMITED',
          message: 'Cota temporariamente excedida (HTTP 429).',
          statusCode: 429,
          retryable: true,
          attempts: 1,
        },
      }),
    },
  );
  assert.equal(err429.ok, false);
  assert.equal(err429.error?.statusCode, 429);
  assert.equal(err429.state.newsFeed.length, prevLen, 'Erro real nunca deve publicar matéria falsa');
});

test('10. Validação estrita dos 3 JSON schemas de imprensa (press_article, press_interview_start, press_interview_publish)', () => {
  const validArticle = validateStructuredResponse(
    JSON.stringify({
      headline: 'Coluna analisa equilíbrio defensivo do time',
      body: 'Equipe mostrou compactação consistente nos treinos da semana e organização clara.',
      editorialKind: 'analise',
      category: 'desempenho',
      sentiment: 'neutro',
      verifiedEventNote: 'Treino e preparação da rodada',
    }),
    AI_RESPONSE_SCHEMAS.press_article,
  );
  assert.equal(validArticle.ok, true);

  const invalidExtraProp = validateStructuredResponse(
    JSON.stringify({
      headline: 'Matéria inválida',
      body: 'Corpo suficientemente longo para passar no minLength.',
      editorialKind: 'noticia',
      category: 'desempenho',
      sentiment: 'neutro',
      verifiedEventNote: 'Fato real',
      secretBalanceHack: 9999999,
    }),
    AI_RESPONSE_SCHEMAS.press_article,
  );
  assert.equal(invalidExtraProp.ok, false);

  const validStart = validateStructuredResponse(
    JSON.stringify({
      sessionTitle: 'Entrevista pré-jogo',
      contextSummary: 'Imprensa acompanha a preparação para o duelo da semana.',
      questions: [
        {
          journalistId: 'journ_gazeta',
          topic: 'Tática',
          question: 'Como a equipe pretende neutralizar a transição do adversário?',
          suggestedAngles: ['Defender posse de bola', 'Priorizar solidez defensiva'],
        },
      ],
    }),
    AI_RESPONSE_SCHEMAS.press_interview_start,
  );
  assert.equal(validStart.ok, true);

  const validPublish = validateStructuredResponse(
    JSON.stringify({
      headline: 'Dirigente destaca equilíbrio antes da rodada',
      articleSummary:
        'Em conversa com os setoristas, o dirigente reforçou foco na organização coletiva e respeito ao planejamento.',
      highlightedQuote: 'Vamos competir com equilíbrio e pés no chão.',
      category: 'desempenho',
      sentiment: 'positivo',
      repercussionSummary: 'Declaração bem recebida pela imprensa local.',
      journalistReactions: [
        {
          journalistId: 'journ_gazeta',
          memorySummary: 'Postura serena e coerente com a proposta tática.',
          relationShift: 'melhora',
        },
      ],
    }),
    AI_RESPONSE_SCHEMAS.press_interview_publish,
  );
  assert.equal(validPublish.ok, true);
});
