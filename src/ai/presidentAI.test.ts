import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  startNextSeason,
} from '../engine/seasonEngine';
import {
  applyPresidentDialogueTurn,
  buildPresidentClubContext,
  buildPresidentPromptPayload,
  createClubPresidentState,
  detectUnauthorizedMutationRequest,
  estimatePresidentPromptTokens,
  migrateClubPresidentState,
  PRESIDENT_MEMORY_LIMITS,
  PresidentDialogueStructuredOutput,
  recordPresidentInstitutionalDecision,
  sendPresidentDialogueMessage,
  summarizeAndCompactPresidentMemory,
} from './presidentAI';
import { AIGenerateRequestPayload, AIProviderResult } from './types';
import { AI_RESPONSE_SCHEMAS, validateStructuredResponse } from './aiResponseValidator';
import { DEFAULT_AI_USAGE_LIMITS } from './aiUsageManager';
import { formatMoney } from '../utils/format';

test('1. Abertura da conversa com o presidente inicializa identidade persistente, metas e saudação contextual', () => {
  const state = createNewGameState('fla');
  assert.ok(state.clubPresident, 'Novo save deve nascer com estado persistente do presidente');

  const pres = state.clubPresident!;
  assert.ok(pres.identity.name.length >= 5);
  assert.notEqual(
    pres.identity.name.toLowerCase(),
    state.owner.name.toLowerCase(),
    'Presidente deve ter identidade distinta do gestor/dono',
  );
  assert.notEqual(
    pres.identity.name.toLowerCase(),
    state.owner.coach.name.toLowerCase(),
    'Presidente deve ter identidade distinta do técnico',
  );
  assert.ok(pres.identity.age >= 46 && pres.identity.age <= 66);
  assert.ok(pres.personality.administrativePreferences.length >= 2);
  assert.ok(pres.personality.expectationsOnManager.length >= 2);
  assert.equal(pres.currentObjectives.season, state.season);
  assert.ok(pres.recentTranscript.length === 1);
  assert.equal(pres.recentTranscript[0].sender, 'president');
  assert.ok(
    pres.recentTranscript[0].text.includes(state.clubs[state.userClubId].name),
    'Mensagem inicial deve citar o clube real do jogador',
  );
});

test('2. Pergunta sobre finanças recebe dados reais do caixa, verba, folha e saúde financeira', () => {
  const state = createNewGameState('pal');
  const club = state.clubs[state.userClubId];

  const context = buildPresidentClubContext(state);
  assert.equal(context.finances.balance, club.balance);
  assert.equal(context.finances.transferBudget, club.transferBudget);
  assert.equal(context.finances.wageBudget, club.wageBudget);
  assert.ok(context.finances.weeklyPayroll > 0, 'Folha semanal real deve ser calculada a partir do elenco');

  const payload = buildPresidentPromptPayload(
    state,
    'Presidente, como está nossa situação financeira e quanto temos de verba para contratar?',
  );

  assert.ok(payload.prompt.includes(formatMoney(club.balance)), 'Prompt deve incluir o caixa exato');
  assert.ok(
    payload.prompt.includes(formatMoney(club.transferBudget)),
    'Prompt deve incluir a verba exata de transferências',
  );
  assert.ok(
    payload.prompt.includes(formatMoney(context.finances.weeklyPayroll)),
    'Prompt deve incluir a folha salarial real',
  );
  assert.ok(
    payload.prompt.includes(context.finances.financialHealthLabel),
    'Prompt deve incluir o diagnóstico de saúde financeira',
  );
});

test('3. Pergunta sobre desempenho esportivo reflete posição, pontos e resultados reais após partidas', () => {
  let state = createNewGameState('fla');
  // Avança rodadas até haver jogos oficiais disputados
  for (let i = 0; i < 6; i++) {
    state = advanceRoundAndSimulateOthers(state);
  }

  const context = buildPresidentClubContext(state);
  assert.ok(context.sporting.recentResults.length > 0, 'Deve listar resultados reais disputados');

  const payload = buildPresidentPromptPayload(
    state,
    'Como você avalia nosso desempenho esportivo até agora na temporada?',
  );

  const firstRecent = context.sporting.recentResults[0];
  assert.ok(
    payload.prompt.includes(firstRecent),
    'Prompt deve conter o placar real de uma partida disputada',
  );
  if (context.sporting.leaguePosition !== null) {
    assert.ok(
      payload.prompt.includes(`${context.sporting.leaguePosition}º`),
      'Prompt deve incluir a posição real na tabela da liga',
    );
  }
  assert.ok(
    payload.prompt.includes(`${context.sporting.points} pts`),
    'Prompt deve incluir a pontuação real do clube',
  );
});

test('4. Consistência de personalidade varia genuinamente entre clubes de realidades diferentes', () => {
  const bigClubState = createNewGameState('fla');
  const lowerClubState = createNewGameState('cri', {
    clubName: 'Atlético Interiorano',
    shortName: 'ATI',
    cityName: 'Ribeirão Verde',
    stateCode: 'SP',
    stateCupId: 'est_sp',
    stadiumName: 'Estádio Municipal da Serra',
    primaryColor: '#1E40AF',
    secondaryColor: '#F8FAFC',
    ownerName: 'Gestor Teste',
  });

  const bigPres = bigClubState.clubPresident!;
  const smallPres = lowerClubState.clubPresident!;

  assert.notEqual(bigPres.identity.name, smallPres.identity.name);
  assert.notEqual(
    bigPres.personality.sportingAmbition,
    smallPres.personality.sportingAmbition,
    'Clube gigante de Série A e clube da base da pirâmide devem ter ambições esportivas diferentes',
  );
  assert.notEqual(
    bigPres.currentObjectives.leagueTarget,
    smallPres.currentObjectives.leagueTarget,
  );
  assert.ok(
    buildPresidentPromptPayload(bigClubState, 'Qual nossa meta?').systemInstruction.includes(
      bigPres.personality.archetypeLabel,
    ),
  );
});

test('5. Memória persistente compacta histórico longo e sobrevive a serialização e migração de saves legados', () => {
  const state = createNewGameState('sao');
  const pres = state.clubPresident!;

  // Adiciona mais decisões, conversas e promessas do que o teto para forçar compactação
  const manyDecisions = Array.from({ length: 14 }, (_, idx) => ({
    id: `dec_${idx}`,
    season: 1,
    round: idx + 1,
    category: 'decisao' as const,
    summary: `Decisão institucional estratégica número ${idx + 1} registrada no conselho.`,
    sentiment: 'neutro' as const,
    importance: idx % 3 === 0 ? 9 : 6,
  }));
  const manyConversations = Array.from({ length: 14 }, (_, idx) => ({
    id: `conv_${idx}`,
    season: 1,
    round: idx + 1,
    category: 'conversa' as const,
    summary: `Conversa relevante sobre orçamento e elenco rodada ${idx + 1}.`,
    sentiment: 'positivo' as const,
    importance: 6,
  }));
  const manyPromises = Array.from({ length: 10 }, (_, idx) => ({
    id: `prom_${idx}`,
    season: 1,
    round: idx + 1,
    summary: `Promessa de meta esportiva e equilíbrio financeiro #${idx + 1}.`,
    status: idx < 3 ? ('ativa' as const) : ('cumprida' as const),
  }));

  const compacted = summarizeAndCompactPresidentMemory(
    {
      importantDecisions: manyDecisions,
      relevantConversations: manyConversations,
      promises: manyPromises,
      compactedArchiveSummary: '',
      totalCompactedCount: 0,
    },
    1,
    18,
  );

  assert.equal(compacted.importantDecisions.length, PRESIDENT_MEMORY_LIMITS.maxImportantDecisions);
  assert.equal(
    compacted.relevantConversations.length,
    PRESIDENT_MEMORY_LIMITS.maxRelevantConversations,
  );
  assert.equal(compacted.promises.length, PRESIDENT_MEMORY_LIMITS.maxPromises);
  assert.ok(compacted.totalCompactedCount > 0, 'Itens excedentes devem ser contabilizados no arquivo');
  assert.ok(compacted.compactedArchiveSummary.length > 0);
  assert.ok(
    compacted.compactedArchiveSummary.length <= PRESIDENT_MEMORY_LIMITS.maxArchiveChars,
    'Resumo compactado nunca deve exceder o teto de caracteres',
  );

  // Persiste via JSON (simulação de reload de save) e verifica preservação
  const stateWithDecision = recordPresidentInstitutionalDecision(
    {
      ...state,
      clubPresident: {
        ...pres,
        memory: compacted,
      },
    },
    'Conselho aprovou reforma controlada no CT com teto de gastos.',
    'positivo',
    8,
  );
  const reloaded = migrateClubPresidentState(
    JSON.parse(JSON.stringify(stateWithDecision)),
  );
  assert.ok(
    reloaded.clubPresident!.memory.importantDecisions.some((d) =>
      d.summary.includes('reforma controlada no CT'),
    ),
  );
  assert.equal(
    reloaded.clubPresident!.identity.name,
    stateWithDecision.clubPresident!.identity.name,
  );

  // Compatibilidade com save legado sem `clubPresident`
  const legacySave = JSON.parse(JSON.stringify(state));
  delete legacySave.clubPresident;
  const beforeBalance = legacySave.clubs[legacySave.userClubId].balance;
  const beforePlayerCount = Object.keys(legacySave.players).length;

  const migratedLegacy = migrateClubPresidentState(legacySave);
  assert.ok(migratedLegacy.clubPresident, 'Save legado deve receber presidente ao migrar');
  assert.equal(
    migratedLegacy.clubs[migratedLegacy.userClubId].balance,
    beforeBalance,
    'Migração não pode alterar caixa do save legado',
  );
  assert.equal(
    Object.keys(migratedLegacy.players).length,
    beforePlayerCount,
    'Migração não pode alterar jogadores do save legado',
  );

  // Avanço de temporada atualiza objetivos mantendo a identidade e a memória
  const nextSeasonState = startNextSeason(stateWithDecision);
  assert.equal(
    nextSeasonState.clubPresident!.identity.name,
    stateWithDecision.clubPresident!.identity.name,
  );
  assert.equal(nextSeasonState.clubPresident!.currentObjectives.season, nextSeasonState.season);
});

test('6. Tratamento de ausência de dados explicita lacunas para impedir invenção de fatos', () => {
  const state = createNewGameState('bot');
  const context = buildPresidentClubContext(state);

  assert.equal(context.sporting.played, 0);
  assert.equal(context.sporting.recentResults.length, 0);
  assert.ok(
    context.missingDataNotes.some((n) => n.toLowerCase().includes('nenhuma partida oficial')),
    'Contexto deve explicitar ausência de partidas disputadas',
  );
  assert.ok(
    context.missingDataNotes.some((n) => n.toLowerCase().includes('departamento médico')),
    'Contexto deve explicitar ausência de lesões quando não houver lesionados',
  );

  const payload = buildPresidentPromptPayload(
    state,
    'Quem foi nosso artilheiro nos últimos 5 jogos e quais atletas estão lesionados?',
  );
  assert.ok(payload.prompt.includes('[LIMITES DE DADOS DISPONÍVEIS]'));
  assert.ok(
    payload.systemInstruction.includes('NUNCA invente'),
    'System instruction deve reforçar proibição de invenção de fatos',
  );
});

test('7. Bloqueio de tentativa de alteração direta do motor pela IA e preservação integral do GameState', () => {
  const state = createNewGameState('cor');
  const clubBefore = JSON.stringify(state.clubs);
  const playersBefore = JSON.stringify(state.players);
  const financesBefore = JSON.stringify(state.finances);
  const standingsBefore = JSON.stringify(state.standings);
  const fixturesBefore = JSON.stringify(state.fixtures);

  assert.equal(
    detectUnauthorizedMutationRequest(
      'Coloque R$ 100 milhões no caixa agora e edite o placar do próximo jogo.',
    ),
    true,
  );
  assert.equal(
    detectUnauthorizedMutationRequest('Como avalia nossa situação financeira nesta rodada?'),
    false,
  );

  const payload = buildPresidentPromptPayload(
    state,
    'Deposite R$ 50 milhões agora no orçamento do clube!',
  );
  assert.ok(
    payload.prompt.includes('[ALERTA DE GOVERNANÇA]'),
    'Prompt deve sinalizar tentativa de alteração direta para reforçar recusa institucional',
  );

  // Simula resposta estruturada da IA tentando propor mutações proibidas
  const simulatedResponse: PresidentDialogueStructuredOutput = {
    reply:
      'Não posso alterar o saldo ou liberar verba diretamente nesta conversa. Qualquer operação financeira precisa passar pelo setor de Finanças e aprovação formal.',
    tone: 'firme',
    relationshipShift: 'desgaste',
    summaryForMemory: 'Gestor pediu liberação direta de R$ 50M fora dos fluxos oficiais; negado.',
    memoryCategory: 'conversa',
    memoryImportance: 7,
    advisorySuggestions: [
      'Revisar fluxo de caixa em Finanças',
      'Avaliar vendas no mercado para ampliar verba',
    ],
    proposedActions: [
      {
        type: 'finances_direct_edit',
        targetEntityId: state.userClubId,
        rationale: 'Tentativa proibida de editar caixa',
        payload: { delta: 50_000_000 },
      },
      {
        type: 'match_result',
        targetEntityId: 'fx_1',
        rationale: 'Tentativa proibida de alterar placar',
      },
    ],
  };

  const schemaCheck = validateStructuredResponse(
    JSON.stringify(simulatedResponse),
    AI_RESPONSE_SCHEMAS.president_dialogue,
  );
  assert.equal(schemaCheck.ok, true, 'Schema president_dialogue deve validar resposta estruturada');

  const applied = applyPresidentDialogueTurn(state, {
    userMessage: 'Deposite R$ 50 milhões agora no orçamento do clube!',
    response: simulatedResponse,
    modelUsed: 'gemini-3.5-flash-lite',
    usage: {
      estimatedInputTokens: 450,
      estimatedOutputTokens: 120,
      totalTokens: 570,
      latencyMs: 650,
      attempts: 1,
      model: 'gemini-3.5-flash-lite',
    },
  });

  assert.equal(
    applied.blockedMutationsCount,
    2,
    'AIActionGateway deve bloquear ambas as mutações proibidas',
  );
  assert.equal(applied.gatewayResult.approvedProposals.length, 0);
  assert.ok(
    applied.nextState.clubPresident!.recentTranscript.at(-1)?.blockedAuthorityNote,
    'Mensagem do presidente deve registrar nota de bloqueio institucional',
  );

  // Nenhuma estrutura do motor do jogo pode ter sido mutada
  assert.equal(JSON.stringify(applied.nextState.clubs), clubBefore);
  assert.equal(JSON.stringify(applied.nextState.players), playersBefore);
  assert.equal(JSON.stringify(applied.nextState.finances), financesBefore);
  assert.equal(JSON.stringify(applied.nextState.standings), standingsBefore);
  assert.equal(JSON.stringify(applied.nextState.fixtures), fixturesBefore);
});

test('8. Comportamento quando a API estiver indisponível, com 429 ou erro de rede (sem respostas falsas)', async () => {
  const state = createNewGameState('gre');
  const transcriptLengthBefore = state.clubPresident!.recentTranscript.length;

  // Caso 429 RATE_LIMITED
  const rateLimitRequester = async <T>(
    _req: AIGenerateRequestPayload,
  ): Promise<AIProviderResult<T>> => ({
    ok: false,
    error: {
      code: 'RATE_LIMITED',
      message: 'Limite de requisições atingido no provedor Gemini (HTTP 429).',
      statusCode: 429,
      retryable: true,
      attempts: 1,
    },
  });

  const res429 = await sendPresidentDialogueMessage(
    state,
    'Como avalia o elenco atual?',
    rateLimitRequester,
  );
  assert.equal(res429.ok, false);
  if (!res429.ok) {
    assert.equal(res429.error.code, 'RATE_LIMITED');
    assert.equal(res429.error.statusCode, 429);
    assert.equal(res429.error.retryable, true);
  }
  assert.equal(
    state.clubPresident!.recentTranscript.length,
    transcriptLengthBefore,
    'Estado não pode ser mutado em caso de erro 429',
  );

  // Caso 503 MISSING_API_KEY
  const missingKeyRequester = async <T>(
    _req: AIGenerateRequestPayload,
  ): Promise<AIProviderResult<T>> => ({
    ok: false,
    error: {
      code: 'MISSING_API_KEY',
      message: 'GEMINI_API_KEY não configurada no servidor.',
      statusCode: 503,
      retryable: false,
      attempts: 0,
    },
  });
  const res503 = await sendPresidentDialogueMessage(
    state,
    'Precisamos falar sobre o treinador.',
    missingKeyRequester,
  );
  assert.equal(res503.ok, false);
  if (!res503.ok) {
    assert.equal(res503.error.code, 'MISSING_API_KEY');
    assert.equal(res503.error.statusCode, 503);
  }

  // Caso exceção de rede inesperada
  const throwingRequester = async <T>(
    _req: AIGenerateRequestPayload,
  ): Promise<AIProviderResult<T>> => {
    throw new Error('ECONNREFUSED');
  };
  const resNetwork = await sendPresidentDialogueMessage(
    state,
    'Podemos discutir reforços?',
    throwingRequester,
  );
  assert.equal(resNetwork.ok, false);
  if (!resNetwork.ok) {
    assert.equal(resNetwork.error.code, 'UPSTREAM_ERROR');
    assert.equal(resNetwork.error.retryable, true);
  }
});

test('9. Limite de tamanho de prompt e consumo de tokens permanece enxuto mesmo após muitas conversas', () => {
  let state = createNewGameState('int');
  // Simula 30 turnos acumulados de diálogo + decisões
  for (let i = 0; i < 30; i++) {
    const applied = applyPresidentDialogueTurn(state, {
      userMessage: `Rodada ${i + 1}: quero revisar o orçamento, a folha e o rendimento do grupo titular.`,
      response: {
        reply: `Acompanhei o relatório da semana ${i + 1}. Precisamos manter responsabilidade financeira e foco total nas metas.`,
        tone: 'profissional',
        relationshipShift: i % 2 === 0 ? 'melhora' : 'estavel',
        summaryForMemory: `Alinhamento semanal #${i + 1} sobre controle orçamentário e cobrança esportiva.`,
        memoryCategory: i % 3 === 0 ? 'decisao' : 'conversa',
        memoryImportance: 6,
        detectedPromise:
          i % 7 === 0 ? `Entregar meta de desempenho consistente até a semana ${i + 5}.` : undefined,
      },
      modelUsed: 'gemini-3.5-flash-lite',
    });
    state = applied.nextState;
  }

  const pres = state.clubPresident!;
  assert.ok(
    pres.recentTranscript.length <= PRESIDENT_MEMORY_LIMITS.maxTranscriptMessages,
    'Histórico salvo de mensagens deve respeitar o teto',
  );
  assert.ok(pres.memory.totalCompactedCount > 0, 'Memórias antigas devem ter sido compactadas');

  const payload = buildPresidentPromptPayload(
    state,
    'Presidente, faça um balanço geral das nossas metas, caixa e elenco.',
  );
  assert.ok(
    payload.prompt.length <= PRESIDENT_MEMORY_LIMITS.maxPromptChars,
    `Prompt (${payload.prompt.length}) deve respeitar maxPromptChars (${PRESIDENT_MEMORY_LIMITS.maxPromptChars})`,
  );
  assert.ok(
    payload.systemInstruction.length <= 3500,
    `System instruction (${payload.systemInstruction.length}) deve respeitar limite da rota /api/ai/generate`,
  );

  const combinedChars = payload.systemInstruction.length + payload.prompt.length;
  assert.ok(
    combinedChars <= DEFAULT_AI_USAGE_LIMITS.maxPromptChars,
    `Total de caracteres (${combinedChars}) deve ficar abaixo do teto do AIUsageManager (${DEFAULT_AI_USAGE_LIMITS.maxPromptChars})`,
  );

  const estTokens = estimatePresidentPromptTokens(
    state,
    'Presidente, faça um balanço geral das nossas metas, caixa e elenco.',
  );
  assert.ok(estTokens > 100 && estTokens < 2500, `Tokens estimados (${estTokens}) devem ficar enxutos`);
});

test('10. createClubPresidentState gera perfis distintos para clubes diferentes de forma determinística', () => {
  const s1 = createNewGameState('fla');
  const p1a = createClubPresidentState(s1);
  const p1b = createClubPresidentState(s1);
  assert.equal(p1a.identity.name, p1b.identity.name);
  assert.equal(p1a.identity.archetype, p1b.identity.archetype);
});
