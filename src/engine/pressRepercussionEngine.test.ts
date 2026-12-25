import assert from 'node:assert/strict';
import test from 'node:test';
import { createNewGameState } from './seasonEngine';
import {
  advancePressRepercussionsRound,
  applyEditorialCorrection,
  applyNewsRepercussionOnCharacters,
  computeContextualEditorialLeads,
  enforceSpeculationBoundary,
  evaluatePublicPromisesForRound,
  findVerifiableCorrectionEvidence,
  getEffectiveOutletCredibility,
  recordJournalistInteractionEvent,
  registerPublicStatementWithRepercussion,
  resolveArticleVerificationStatus,
} from './pressRepercussionEngine';
import {
  buildStartInterviewPromptPayload,
  clearPressAIRuntimeCaches,
  dismissActivePressInterview,
  migratePressAIState,
  recordOfficialBoardStatementInPressMemory,
  startPressInterview,
  submitPressInterviewAnswers,
  type PressAIRequester,
  type PressInterviewPublishAIResponse,
  type PressInterviewStartAIResponse,
} from '../ai/pressAI';
import type { GameState, NewsArticle } from '../types/game';

function createBaseState(): GameState {
  clearPressAIRuntimeCaches();
  return migratePressAIState(createNewGameState('fla'));
}

test('1. Promessa cumprida: promessa tática cumprida dentro do prazo atualiza status e histórico positivo do jornalista', () => {
  let state = createBaseState();
  const club = state.clubs[state.userClubId];
  const initialFormation = club.tactics.formation;
  const nextFormation = initialFormation === '4-3-3' ? '4-4-2' : '4-3-3';

  const reg = registerPublicStatementWithRepercussion(state, {
    source: 'coletiva',
    topic: 'Mudança tática no time',
    statementSummary: 'Vamos mudar o esquema tático nas próximas rodadas para dar mais equilíbrio.',
    isPromise: true,
    promiseCategory: 'mudanca_tatica',
    deadlineRoundsFromNow: 3,
    outlet: 'Gazeta do Gramado',
    journalistName: 'Henrique Bastos',
  });
  state = reg.state;

  // Apply real tactical change in GameState
  state = {
    ...state,
    currentRound: state.currentRound + 1,
    clubs: {
      ...state.clubs,
      [club.id]: {
        ...club,
        tactics: {
          ...club.tactics,
          formation: nextFormation,
        },
      },
    },
  };

  const evalRes = evaluatePublicPromisesForRound(state);
  assert.equal(evalRes.fulfilledIds.length, 1);
  assert.equal(evalRes.brokenIds.length, 0);

  const stmt = evalRes.state.pressAI!.publicStatements.find(
    (s) => s.id === reg.statement.id,
  );
  assert.equal(stmt?.status, 'cumprida');
  assert.ok(stmt?.evaluationNote?.includes(nextFormation));
  assert.equal(
    evalRes.state.pressAI!.journalistMemories.journ_gazeta.interactionStats?.promisesFulfilled,
    1,
  );
});

test('2. Promessa não cumprida após o prazo: vira descumprida, gera cobrança pendente e afeta postura do jornalista', () => {
  let state = createBaseState();
  const club = state.clubs[state.userClubId];
  // Ensure positive finances so it is NOT excused as financial crisis
  state = {
    ...state,
    clubs: {
      ...state.clubs,
      [club.id]: {
        ...club,
        balance: 25_000_000,
        transferBudget: 12_000_000,
      },
    },
  };

  const reg = registerPublicStatementWithRepercussion(state, {
    source: 'nota_oficial',
    topic: 'Reforços prometidos na janela',
    statementSummary: 'Garantimos reforços imediatos para qualificar o elenco.',
    isPromise: true,
    promiseCategory: 'reforco_elenco',
    deadlineRoundsFromNow: 2,
    outlet: 'Portal Mercado FC',
    journalistName: 'Rodrigo Vasconcelos',
  });
  state = reg.state;

  // Advance past deadline without signing anyone
  state = {
    ...state,
    currentRound: state.currentRound + 3,
  };

  const evalRes = evaluatePublicPromisesForRound(state);
  assert.equal(evalRes.brokenIds.length, 1);
  const stmt = evalRes.state.pressAI!.publicStatements.find(
    (s) => s.id === reg.statement.id,
  );
  assert.equal(stmt?.status, 'descumprida');

  const pending = evalRes.state.pressAI!.pendingRepercussions || [];
  assert.ok(
    pending.some(
      (p) => p.kind === 'promessa_descumprida' && p.relatedStatementId === reg.statement.id,
    ),
  );
  assert.equal(
    evalRes.state.pressAI!.journalistMemories.journ_mercado.interactionStats?.contradictionsCaught,
    1,
  );
  assert.equal(
    evalRes.state.pressAI!.journalistMemories.journ_mercado.interviewDisposition,
    'exigente',
  );
});

test('3. Promessa ainda dentro do prazo NÃO é marcada como descumprida e mudança justificada não penaliza', () => {
  let state = createBaseState();
  const reg = registerPublicStatementWithRepercussion(state, {
    source: 'coletiva',
    topic: 'Espaço para jovens da base',
    statementSummary: 'Vamos dar mais minutos aos garotos da base ao longo do mês.',
    isPromise: true,
    promiseCategory: 'espaco_base',
    deadlineRoundsFromNow: 5,
    outlet: 'Folha Regional',
    journalistName: 'Márcia Azevedo',
  });
  state = reg.state;

  // Advance only 2 rounds (still before deadline +5)
  state = {
    ...state,
    currentRound: state.currentRound + 2,
  };
  const midEval = evaluatePublicPromisesForRound(state);
  assert.equal(midEval.brokenIds.length, 0);
  const stillActive = midEval.state.pressAI!.publicStatements.find(
    (s) => s.id === reg.statement.id,
  );
  assert.equal(stillActive?.status, 'ativa');

  // Test justified condition change: market reinforcement promise when balance turns negative
  const marketReg = registerPublicStatementWithRepercussion(midEval.state, {
    source: 'nota_oficial',
    topic: 'Busca de reforço',
    statementSummary: 'Buscaremos reforço para o setor ofensivo.',
    isPromise: true,
    promiseCategory: 'reforco_elenco',
    deadlineRoundsFromNow: 2,
  });
  const club = marketReg.state.clubs[marketReg.state.userClubId];
  const crisisState: GameState = {
    ...marketReg.state,
    currentRound: marketReg.state.currentRound + 3,
    clubs: {
      ...marketReg.state.clubs,
      [club.id]: { ...club, balance: -2_000_000 },
    },
  };
  const crisisEval = evaluatePublicPromisesForRound(crisisState);
  assert.equal(crisisEval.brokenIds.includes(marketReg.statement.id), false);
  assert.ok(crisisEval.conditionChangedIds.includes(marketReg.statement.id));
  const excused = crisisEval.state.pressAI!.publicStatements.find(
    (s) => s.id === marketReg.statement.id,
  );
  assert.equal(excused?.status, 'condicao_alterada');
});

test('4. Contradição entre declarações: respaldo ao técnico seguido de cobrança pública registra contradição', () => {
  let state = createBaseState();
  state = recordOfficialBoardStatementInPressMemory(state, 'back_squad');

  const backingStmt = state.pressAI!.publicStatements[0];
  assert.equal(backingStmt.status, 'ativa');
  assert.equal(backingStmt.promiseCategory, 'respaldo_tecnico');

  // Next round, board switches tone to harsh public pressure
  state = { ...state, currentRound: state.currentRound + 1 };
  state = recordOfficialBoardStatementInPressMemory(state, 'demand_response');

  const updatedBacking = state.pressAI!.publicStatements.find(
    (s) => s.id === backingStmt.id,
  );
  assert.equal(updatedBacking?.status, 'contradita');
  assert.ok(
    (state.pressAI!.pendingRepercussions || []).some(
      (p) => p.kind === 'contradicao' && p.relatedStatementId === backingStmt.id,
    ),
  );
  assert.ok(
    (state.pressAI!.journalistMemories.journ_diario.interactionStats?.contradictionsCaught || 0) >= 1,
  );
});

test('5. Jornalista retoma declaração anterior em entrevista e recusa de entrevista impacta postura', async () => {
  let state = createBaseState();
  state = recordOfficialBoardStatementInPressMemory(state, 'market_ambition');

  // Verify prompt explicitly injects prior statement and pending items for journalist recall
  const built = buildStartInterviewPromptPayload(state, {
    kind: 'individual',
    journalistIds: ['journ_mercado'],
  });
  assert.ok(built.payload.prompt.includes('DECLARAÇÕES PÚBLICAS ANTERIORES'));
  assert.ok(built.payload.prompt.includes('Ambição na janela') || built.payload.prompt.includes('reforços'));

  const mockStartRequester: PressAIRequester = async <T,>() => ({
    ok: true,
    model: 'gemini-3.5-flash-lite',
    rawText: '{}',
    data: {
      sessionTitle: 'Exclusiva com Portal Mercado FC',
      contextSummary: 'Rodrigo Vasconcelos cobra coerência sobre promessa de reforços.',
      questions: [
        {
          journalistId: 'journ_mercado',
          topic: 'Reforços prometidos',
          question: 'Presidente, o senhor prometeu reforços na nota oficial. Quando chegam?',
          referencesPastStatement: 'Nota oficial da T1R1 prometendo postura firme por reforços.',
          suggestedAngles: ['Estamos negociando com critério financeiro.'],
        },
        {
          journalistId: 'journ_mercado',
          topic: 'Orçamento',
          question: 'Há margem real na folha salarial?',
          suggestedAngles: ['Mantemos responsabilidade nas contas.'],
        },
      ],
    } as PressInterviewStartAIResponse as T,
    usage: {
      estimatedInputTokens: 120,
      estimatedOutputTokens: 80,
      totalTokens: 200,
      latencyMs: 50,
      attempts: 1,
      model: 'gemini-3.5-flash-lite',
    },
  });

  const started = await startPressInterview(
    state,
    { kind: 'individual', journalistIds: ['journ_mercado'] },
    { requester: mockStartRequester, bypassCooldown: true, nowMs: 1000 },
  );
  assert.equal(started.ok, true);
  assert.ok(started.session?.questions[0].referencesPastStatement);

  // Branch A: dismissing an opened interview records refusal & lowers internal score
  const beforeScore = started.state.pressAI!.journalistMemories.journ_mercado.relationshipScore;
  const dismissed = dismissActivePressInterview(started.state);
  assert.equal(dismissed.pressAI!.activeInterview, null);
  assert.equal(
    dismissed.pressAI!.journalistMemories.journ_mercado.interactionStats?.interviewsDeclined,
    1,
  );
  assert.ok(
    dismissed.pressAI!.journalistMemories.journ_mercado.relationshipScore < beforeScore,
  );

  // Branch B: answering & publishing exclusive grants exclusive_granted stat
  const mockPublishRequester: PressAIRequester = async <T,>() => ({
    ok: true,
    model: 'gemini-3.5-flash-lite',
    rawText: '{}',
    data: {
      headline: 'Presidente reforça critério financeiro em exclusiva ao Portal Mercado FC',
      articleSummary: 'Roberto Diretoria explicou o plano de reforços mantendo o orçamento equilibrado.',
      highlightedQuote: 'Estamos negociando com critério financeiro e sem loucuras.',
      category: 'mercado',
      sentiment: 'neutro',
      repercussionSummary: 'Declaração traz clareza sobre o ritmo das contratações.',
      journalistReactions: [
        {
          journalistId: 'journ_mercado',
          memorySummary: 'Dirigente atendeu exclusiva e detalhou critério de mercado.',
          relationShift: 'melhora',
        },
      ],
    } as PressInterviewPublishAIResponse as T,
    usage: {
      estimatedInputTokens: 140,
      estimatedOutputTokens: 90,
      totalTokens: 230,
      latencyMs: 60,
      attempts: 1,
      model: 'gemini-3.5-flash-lite',
    },
  });

  const answers: Record<string, string> = {};
  for (const q of started.session!.questions) {
    answers[q.id] = 'Estamos negociando com critério financeiro e transparência.';
  }
  const published = await submitPressInterviewAnswers(started.state, answers, {
    requester: mockPublishRequester,
    nowMs: 2000,
  });
  assert.equal(published.ok, true);
  assert.equal(
    published.state.pressAI!.journalistMemories.journ_mercado.interactionStats?.exclusivesGranted,
    1,
  );
});

test('6. Reação de personagem a notícia: jogador e técnico reagem a notícias reais sem afetar personagens sem relação', () => {
  let state = createBaseState();
  const clubPlayers = Object.values(state.players).filter(
    (p) => p.clubId === state.userClubId,
  );
  const namedPlayer = clubPlayers[0];
  const unrelatedPlayer = clubPlayers[1];
  const initialNamedMorale = namedPlayer.morale;
  const initialUnrelatedMorale = unrelatedPlayer.morale;
  const initialCoachTrust = state.owner.coach.trust ?? 76;

  const criticalArticle: NewsArticle = {
    id: 'art_crit_test_1',
    season: state.season,
    round: state.currentRound,
    dayLabel: 'T1 · Sem. 1',
    category: 'desempenho',
    outlet: 'Arena 360',
    headline: `Pressão sobre ${namedPlayer.name} e técnico ${state.owner.coach.name} após tropeço`,
    summary: `A atuação gerou forte cobrança sobre ${namedPlayer.name} e questionamento ao esquema do técnico ${state.owner.coach.name}.`,
    relatedClubId: state.userClubId,
    relatedPlayerId: namedPlayer.id,
    editorialKind: 'analise',
    verificationStatus: 'analise',
  };

  state = {
    ...state,
    newsFeed: [criticalArticle, ...state.newsFeed],
  };

  const res = applyNewsRepercussionOnCharacters(state, criticalArticle);
  assert.ok(res.reactions.some((r) => r.characterType === 'player' && r.characterId === namedPlayer.id));
  assert.ok(res.reactions.some((r) => r.characterType === 'coach'));
  assert.equal(
    res.reactions.some((r) => r.characterId === unrelatedPlayer.id),
    false,
  );

  // Bounded micro-effects on linked characters only
  assert.equal(res.state.players[namedPlayer.id].morale, Math.max(20, initialNamedMorale - 1));
  assert.equal(res.state.players[unrelatedPlayer.id].morale, initialUnrelatedMorale);
  assert.equal(res.state.owner.coach.trust, Math.max(10, initialCoachTrust - 2));
});

test('7. Especulação não confirmada nunca vira fato automaticamente e não aplica punição injusta', () => {
  let state = createBaseState();
  const targetPlayer = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId,
  )!;
  const initialMorale = targetPlayer.morale;

  const specArticle = enforceSpeculationBoundary({
    id: 'art_spec_1',
    season: state.season,
    round: state.currentRound,
    dayLabel: 'T1 · Sem. 1',
    category: 'mercado',
    outlet: 'Portal Mercado FC',
    headline: `Especulação aponta sondagem por ${targetPlayer.name}`,
    summary: `Bastidores de mercado falam em possível interesse sem proposta oficial registrada.`,
    relatedClubId: state.userClubId,
    relatedPlayerId: targetPlayer.id,
    editorialKind: 'especulacao',
    verificationStatus: 'fato_confirmado', // attempted promotion must be blocked!
    isBreaking: true,
  });

  assert.equal(specArticle.verificationStatus, 'especulacao');
  assert.equal(specArticle.isBreaking, false);
  assert.equal(resolveArticleVerificationStatus(specArticle), 'especulacao');

  state = { ...state, newsFeed: [specArticle, ...state.newsFeed] };
  const reactRes = applyNewsRepercussionOnCharacters(state, specArticle);
  // Speculation must NOT penalize player morale
  assert.equal(reactRes.state.players[targetPlayer.id].morale, initialMorale);

  // Advancing editorial round keeps it as speculation (never promotes to confirmed fact)
  const afterRound = advancePressRepercussionsRound(reactRes.state, state.currentRound);
  const stored = afterRound.newsFeed.find((a) => a.id === specArticle.id)!;
  assert.equal(resolveArticleVerificationStatus(stored), 'especulacao');
});

test('8. Correção de informação incorreta: exige evidência verificável, preserva histórico e ajusta credibilidade', () => {
  let state = createBaseState();
  const targetPlayer = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId,
  )!;
  const specArticle: NewsArticle = enforceSpeculationBoundary({
    id: 'art_spec_corr_1',
    season: state.season,
    round: state.currentRound,
    dayLabel: 'T1 · Sem. 1',
    category: 'mercado',
    outlet: 'Portal Mercado FC',
    headline: `Rumor coloca ${targetPlayer.name} de saída imediata`,
    summary: `Especulação de bastidores sem confirmação oficial.`,
    relatedClubId: state.userClubId,
    relatedPlayerId: targetPlayer.id,
    editorialKind: 'especulacao',
  });
  state = { ...state, newsFeed: [specArticle, ...state.newsFeed] };

  // Reject correction without verifiable evidence
  const rejected = applyEditorialCorrection(state, {
    articleId: specArticle.id,
    correctionNote: 'Não gostei da matéria.',
    verifiableEvidence: '',
  });
  assert.equal(rejected.ok, false);

  // Verify deterministic evidence lookup finds real club contract proof
  const candidate = findVerifiableCorrectionEvidence(state, specArticle);
  assert.ok(candidate && candidate.canCorrect);

  const credBefore = getEffectiveOutletCredibility(
    'Portal Mercado FC',
    state.pressAI!.outletRelations['Portal Mercado FC'],
  );

  const corrected = applyEditorialCorrection(state, {
    articleId: specArticle.id,
    correctionNote: candidate!.defaultNote,
    verifiableEvidence: candidate!.evidence,
  });
  assert.equal(corrected.ok, true);
  assert.equal(corrected.correction?.resultingStatus, 'desmentida');

  const updatedArt = corrected.state.newsFeed.find((a) => a.id === specArticle.id)!;
  assert.equal(updatedArt.verificationStatus, 'desmentida');
  assert.ok(updatedArt.correctionNote);
  assert.equal(corrected.state.pressAI!.correctionHistory?.length, 1);

  const credAfter = getEffectiveOutletCredibility(
    'Portal Mercado FC',
    corrected.state.pressAI!.outletRelations['Portal Mercado FC'],
  );
  assert.ok(credAfter < credBefore);
});

test('9. Prevenção de repercussões duplicadas: reprocessar mesma notícia ou promessa não duplica penalidade', () => {
  let state = createBaseState();
  const namedPlayer = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId,
  )!;
  const initialMorale = namedPlayer.morale;

  const article: NewsArticle = {
    id: 'art_dedupe_1',
    season: state.season,
    round: state.currentRound,
    dayLabel: 'T1 · Sem. 1',
    category: 'desempenho',
    outlet: 'Arena 360',
    headline: `Cobrança intensa sobre ${namedPlayer.name} após derrota`,
    summary: `Desempenho abaixo do esperado coloca ${namedPlayer.name} sob pressão.`,
    relatedClubId: state.userClubId,
    relatedPlayerId: namedPlayer.id,
    editorialKind: 'analise',
  };
  state = { ...state, newsFeed: [article, ...state.newsFeed] };

  const first = applyNewsRepercussionOnCharacters(state, article);
  const second = applyNewsRepercussionOnCharacters(first.state, article);

  assert.ok(first.reactions.length >= 1);
  assert.equal(second.reactions.length, 0);
  assert.equal(second.state.players[namedPlayer.id].morale, first.state.players[namedPlayer.id].morale);
  assert.equal(second.state.players[namedPlayer.id].morale, Math.max(20, initialMorale - 1));

  // Also check round cycle idempotence
  const roundRun1 = advancePressRepercussionsRound(second.state, state.currentRound);
  const roundRun2 = advancePressRepercussionsRound(roundRun1, state.currentRound);
  assert.deepEqual(
    roundRun2.pressAI!.processedRepercussionKeys,
    roundRun1.pressAI!.processedRepercussionKeys,
  );
  assert.ok((computeContextualEditorialLeads(roundRun2)).length >= 1);
});

test('10. Persistência após salvar e carregar o jogo (incluindo compatibilidade com saves legados)', () => {
  let state = createBaseState();
  state = recordJournalistInteractionEvent(
    state,
    'journ_diario',
    'exclusive_granted',
    'Exclusiva concedida sobre transparência financeira.',
  );
  state = recordOfficialBoardStatementInPressMemory(state, 'market_ambition');

  // Round-trip JSON serialization simulating save/load
  const serialized = JSON.stringify(state);
  const reloaded: GameState = migratePressAIState(JSON.parse(serialized));

  assert.equal(
    reloaded.pressAI!.journalistMemories.journ_diario.interactionStats?.exclusivesGranted,
    1,
  );
  assert.equal(reloaded.pressAI!.publicStatements.length, 1);
  assert.equal(reloaded.pressAI!.publicStatements[0].promiseCategory, 'reforco_elenco');
  assert.ok(reloaded.pressAI!.publicStatements[0].deadlineRound);

  // Legacy save compatibility: strip pressAI completely and migrate
  const legacyRaw = JSON.parse(serialized) as GameState;
  delete legacyRaw.pressAI;
  const migratedLegacy = migratePressAIState(legacyRaw);
  assert.ok(migratedLegacy.pressAI);
  assert.equal(Object.keys(migratedLegacy.pressAI!.journalistMemories).length, 5);
  assert.equal(
    migratedLegacy.pressAI!.journalistMemories.journ_gazeta.interviewDisposition,
    'profissional',
  );
  assert.ok(Array.isArray(migratedLegacy.pressAI!.pendingRepercussions));
  assert.ok(Array.isArray(migratedLegacy.pressAI!.correctionHistory));
});

test('11. Sondagem sem confirmação em applyNewsRepercussionOnCharacters não altera moral nem cria memória factual', () => {
  let state = createBaseState();
  const targetPlayer = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && p.behavior,
  ) || Object.values(state.players).find((p) => p.clubId === state.userClubId)!;
  const initialMorale = targetPlayer.morale;
  const initialCoachTrust = state.owner.coach.trust ?? 76;
  const initialMemories = [...(targetPlayer.behavior?.memories || [])];

  // Article without editorialKind/verificationStatus/verifiedEventRef describing an unconfirmed inquiry
  const inquiryArticle: NewsArticle = {
    id: `news_mkt_inquiry_iso_${state.season}_${state.currentRound}_${targetPlayer.id}`,
    season: state.season,
    round: state.currentRound,
    dayLabel: 'T1 · Sem. 1',
    category: 'mercado',
    outlet: 'Portal Mercado FC',
    headline: `Sondagem por destaque: clube rival observa ${targetPlayer.name}`,
    summary: `As boas atuações de ${targetPlayer.name} despertam interesse, sem proposta oficial registrada.`,
    relatedClubId: state.userClubId,
    relatedPlayerId: targetPlayer.id,
  };

  assert.equal(resolveArticleVerificationStatus(inquiryArticle), 'especulacao');

  state = { ...state, newsFeed: [inquiryArticle, ...state.newsFeed] };
  const reactRes = applyNewsRepercussionOnCharacters(state, inquiryArticle);

  // Must NOT alter player morale, coach trust, or create any factual memory
  assert.equal(reactRes.state.players[targetPlayer.id].morale, initialMorale);
  assert.equal(reactRes.state.owner.coach.trust ?? 76, initialCoachTrust);
  assert.deepEqual(reactRes.state.players[targetPlayer.id].behavior?.memories || [], initialMemories);
  assert.equal(
    (reactRes.state.players[targetPlayer.id].behavior?.memories || []).some(
      (m) => m.id === `pmem_news_${inquiryArticle.id}_${targetPlayer.id}`,
    ),
    false,
    'Unconfirmed inquiry must NOT create a factual memory entry',
  );
});

test('12. Negações comuns em português mantêm sondagem como especulação sem afetar negócios confirmados', () => {
  const state = createBaseState();
  const baseArticle = {
    season: state.season,
    round: state.currentRound,
    dayLabel: 'T1 · Sem. 1',
    category: 'mercado' as const,
    outlet: 'Portal Mercado FC' as const,
    relatedClubId: state.userClubId,
  };

  const negatedPhrases = [
    'sem proposta oficial',
    'sem qualquer proposta oficial',
    'não há proposta oficial',
    'não existe proposta oficial',
    'não houve proposta oficial',
    'sem negociação avançada',
    'não há negociação avançada',
    'não existe negociação avançada',
    'não houve negociação avançada',
    'sem transferência concluída',
    'não há transferência concluída',
    'não existe transferência concluída',
    'não houve transferência concluída',
  ];

  for (let i = 0; i < negatedPhrases.length; i++) {
    const phrase = negatedPhrases[i];
    const art: NewsArticle = {
      ...baseArticle,
      id: `news_mkt_neg_${i}`,
      headline: `Sondagem: clube rival monitora atacante do elenco`,
      summary: `Interesse de bastidores, ${phrase} até o momento.`,
    };
    assert.equal(
      resolveArticleVerificationStatus(art),
      'especulacao',
      `Expected '${phrase}' to remain 'especulacao'`,
    );
  }

  const confirmedDeals: NewsArticle[] = [
    {
      ...baseArticle,
      id: 'news_mkt_conf_1',
      headline: 'Proposta oficial enviada por atacante',
      summary: 'Diretoria formalizou proposta oficial pelo jogador.',
    },
    {
      ...baseArticle,
      id: 'news_mkt_conf_2',
      headline: 'Negociação avançada por meia',
      summary: 'Clubes estão em negociação avançada e ajustam últimos detalhes.',
    },
    {
      ...baseArticle,
      id: 'news_mkt_conf_3',
      headline: 'Transferência concluída entre clubes',
      summary: 'Operação fechada e transferência concluída com sucesso.',
    },
  ];

  for (const art of confirmedDeals) {
    assert.equal(
      resolveArticleVerificationStatus(art),
      'fato_confirmado',
      `Expected confirmed deal '${art.headline}' to stay 'fato_confirmado'`,
    );
  }
});
