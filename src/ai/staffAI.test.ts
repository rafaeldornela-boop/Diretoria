import test from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState } from '../engine/seasonEngine';
import { AVAILABLE_COACHES, hireClubCoach } from '../engine/hometownEngine';
import { COACH_CONTACT_ID } from '../engine/presidentConversationEngine';
import { evaluateAIActionProposals } from './aiActionGateway';
import { AI_RESPONSE_SCHEMAS, validateStructuredResponse } from './aiResponseValidator';
import { DEFAULT_AI_USAGE_LIMITS } from './aiUsageManager';
import {
  buildStaffContextSnapshot,
  buildStaffDialoguePromptPayload,
  buildTechnicalMeetingPromptPayload,
  clearStaffAIRuntimeCache,
  deriveStaffProfessionalIdentity,
  getClubStaffMembers,
  getDefaultParticipantsForTopic,
  getOrCreateStaffConversation,
  getStaffContextualQuickTopics,
  migrateStaffAIState,
  recordStaffRecommendationDecision,
  runTechnicalMeeting,
  sendStaffDialogueMessage,
  summarizeAndCompactStaffMemory,
} from './staffAI';
import type { AIGenerateRequestPayload, AIProviderResult } from './types';

function makeFreshState(clubId = 'fla') {
  clearStaffAIRuntimeCache();
  return createNewGameState(clubId);
}

test('1. Real existing staff only & distinct deterministic professional identities across roles and coach styles', () => {
  const state = makeFreshState('fla');
  const members = getClubStaffMembers(state);

  // Must match exactly 1 coach + owner.staff.length (zero invented roles)
  assert.equal(members.length, 1 + state.owner.staff.length);
  assert.equal(members[0].staffId, COACH_CONTACT_ID);
  assert.equal(members[0].roleLabel, 'Técnico Principal');

  const coachIdA = deriveStaffProfessionalIdentity(state, COACH_CONTACT_ID)!;
  const coachIdA2 = deriveStaffProfessionalIdentity(state, COACH_CONTACT_ID)!;
  assert.deepEqual(
    {
      personalityLabel: coachIdA.personalityLabel,
      workPhilosophy: coachIdA.workPhilosophy,
      communicationStyle: coachIdA.communicationStyle,
    },
    {
      personalityLabel: coachIdA2.personalityLabel,
      workPhilosophy: coachIdA2.workPhilosophy,
      communicationStyle: coachIdA2.communicationStyle,
    },
    'Identity derivation must be deterministic and coherent across calls',
  );

  const fitnessId = deriveStaffProfessionalIdentity(state, 'staff_fitness')!;
  const scoutId = deriveStaffProfessionalIdentity(state, 'staff_scout')!;
  const directorId = deriveStaffProfessionalIdentity(state, 'staff_director')!;
  const cfoId = deriveStaffProfessionalIdentity(state, 'staff_cfo')!;

  const labels = new Set([
    coachIdA.personalityLabel,
    fitnessId.personalityLabel,
    scoutId.personalityLabel,
    directorId.personalityLabel,
    cfoId.personalityLabel,
  ]);
  assert.equal(labels.size, 5, 'Each coaching/executive specialty must have a distinct personality profile');

  // Compare two coaches with contrasting styles (Ofensivo vs Defesa Sólida)
  const offensiveCoach = AVAILABLE_COACHES.find((c) => c.style === 'Ofensivo')!;
  const defensiveCoach = AVAILABLE_COACHES.find((c) => c.style === 'Defesa Sólida')!;
  const stateOff = { ...state, owner: { ...state.owner, coach: { ...offensiveCoach, trust: 78 } } };
  const stateDef = { ...state, owner: { ...state.owner, coach: { ...defensiveCoach, trust: 78 } } };
  const idOff = deriveStaffProfessionalIdentity(stateOff, COACH_CONTACT_ID)!;
  const idDef = deriveStaffProfessionalIdentity(stateDef, COACH_CONTACT_ID)!;

  assert.notEqual(idOff.personalityLabel, idDef.personalityLabel);
  assert.notEqual(idOff.workPhilosophy, idDef.workPhilosophy);
});

test('2. Role-specific context and quick topics respect each professional specialty', () => {
  const state = makeFreshState('pal');

  const coachPrompt = buildStaffDialoguePromptPayload(
    state,
    COACH_CONTACT_ID,
    'Como avalia nossa formação atual?',
  )!;
  const fitnessPrompt = buildStaffDialoguePromptPayload(
    state,
    'staff_fitness',
    'Como está a condição física dos titulares?',
  )!;
  const scoutPrompt = buildStaffDialoguePromptPayload(
    state,
    'staff_scout',
    'Onde precisamos reforçar o elenco?',
  )!;
  const cfoPrompt = buildStaffDialoguePromptPayload(
    state,
    'staff_cfo',
    'Temos margem de caixa para contratar?',
  )!;

  assert.match(coachPrompt.prompt, /Tática atual:/);
  assert.match(coachPrompt.prompt, /Notas setoriais:/);
  assert.match(fitnessPrompt.prompt, /Preparo físico médio dos titulares:/);
  assert.match(fitnessPrompt.prompt, /Exigência tática atual:/);
  assert.match(scoutPrompt.prompt, /Setores com carência numérica/);
  assert.match(cfoPrompt.prompt, /Folha salarial semanal total/);

  const coachTopics = getStaffContextualQuickTopics(state, COACH_CONTACT_ID);
  const fitnessTopics = getStaffContextualQuickTopics(state, 'staff_fitness');
  const scoutTopics = getStaffContextualQuickTopics(state, 'staff_scout');
  assert.equal(coachTopics.length, 4);
  assert.equal(fitnessTopics.length, 4);
  assert.equal(scoutTopics.length, 4);
  assert.notEqual(coachTopics[0].label, fitnessTopics[0].label);
  assert.notEqual(fitnessTopics[0].label, scoutTopics[0].label);
});

test('3. Data-grounded disagreements detect real fatigue, tactical mismatch, and financial pressure', () => {
  const state = makeFreshState('cor');
  const club = state.clubs[state.userClubId];

  // Create real factual tension: fatigued starters + high pressing + formation mismatch + negative balance
  const fatiguedPlayers = { ...state.players };
  const starterIds = club.tactics.starterIds.slice(0, 3);
  for (const pid of starterIds) {
    fatiguedPlayers[pid] = {
      ...fatiguedPlayers[pid],
      fitness: 64,
    };
  }

  const mismatchedFormation =
    state.owner.coach.preferredFormation === '4-3-3' ? '5-3-2' : '4-3-3';

  const tenseState = {
    ...state,
    players: fatiguedPlayers,
    clubs: {
      ...state.clubs,
      [state.userClubId]: {
        ...club,
        balance: -2_500_000,
        tactics: {
          ...club.tactics,
          formation: mismatchedFormation as typeof club.tactics.formation,
          pressing: 'gegenpress' as const,
        },
      },
    },
  };

  const snap = buildStaffContextSnapshot(tenseState, 'staff_fitness');
  assert.ok(snap.squadSummary.fatiguedStarters.length >= 3);
  assert.ok(
    snap.dataGroundedAlerts.some((a) => /diverge da formação preferida/i.test(a)),
    'Should detect formation mismatch with coach preference',
  );
  assert.ok(
    snap.dataGroundedAlerts.some((a) => /abaixo de 76% de preparo físico/i.test(a)),
    'Should detect fatigued starters',
  );
  assert.ok(
    snap.dataGroundedAlerts.some((a) => /Saldo financeiro negativo/i.test(a)),
    'Should detect negative cash balance',
  );
});

test('4. Coordinated Technical Meeting orchestrates single call, syncs memory to all participants, and tracks recommendation decisions', async () => {
  const state = makeFreshState('sao');
  const participants = getDefaultParticipantsForTopic(state, 'problemas_fisicos');
  assert.ok(participants.includes('staff_fitness'));
  assert.ok(participants.includes(COACH_CONTACT_ID));

  let callCount = 0;
  let capturedPromptChars = 0;

  const mockRequester = async <T>(
    payload: AIGenerateRequestPayload,
  ): Promise<AIProviderResult<T>> => {
    callCount += 1;
    capturedPromptChars = payload.prompt.length + (payload.systemInstruction?.length || 0);
    assert.equal(payload.taskKind, 'staff_meeting');
    assert.equal(payload.schemaKey, 'staff_meeting');

    const mockOutput = {
      meetingHeadline: 'Alinhamento entre intensidade tática e controle de carga',
      executiveSynthesis:
        'A comissão identificou boa base coletiva, mas recomendou equilibrar pressão alta com monitoramento de minutos nos titulares.',
      contributions: participants.map((pid) => {
        const m = getClubStaffMembers(state).find((x) => x.staffId === pid)!;
        const isFitness = pid === 'staff_fitness';
        return {
          staffId: m.staffId,
          staffName: m.name,
          roleLabel: m.roleLabel,
          stance: isFitness ? 'divergente' : 'ressalva',
          analysis: isFitness
            ? 'Pela leitura fisiológica, manter pressão alta contínua sem dosagem de minutos aumenta o risco de desgaste muscular.'
            : `Sob a ótica de ${m.roleLabel}, precisamos preservar competitividade sem perder organização.`,
          keyDataPoint: isFitness
            ? 'Preparo físico dos titulares e nível de pressão tática atual.'
            : `Esquema atual ${state.clubs[state.userClubId].tactics.formation} e profundidade do elenco.`,
          specificRecommendation: isFitness
            ? 'Reduzir a intensidade de pressão nos treinos da semana e rodar dois titulares.'
            : `Revisar o plano semanal alinhado às funções de ${m.roleLabel}.`,
        };
      }),
      divergences: [
        'Preparador Físico defende reduzir intensidade de pressão enquanto Técnico prioriza agressividade sem bola.',
      ],
      agreedNextSteps: [
        'Avaliar desgaste antes da próxima rodada e decidir manualmente eventuais trocas na aba Táticas.',
      ],
      proposedActions: [
        {
          type: 'propose_training_adjustment',
          rationale: 'Dosar carga regenerativa para titulares mais utilizados.',
        },
        {
          // Forbidden mutation MUST be blocked without mutating state
          type: 'set_lineup',
          rationale: 'Trocar titulares automaticamente.',
        },
      ],
    };

    // Validate mock payload against official strict JSON schema
    const validated = validateStructuredResponse(
      JSON.stringify(mockOutput),
      AI_RESPONSE_SCHEMAS.staff_meeting,
    );
    assert.equal(validated.ok, true, `Schema validation failed: ${JSON.stringify(validated.issues)}`);

    return {
      ok: true,
      model: 'gemini-3.5-flash-lite',
      rawText: JSON.stringify(mockOutput),
      data: mockOutput as unknown as T,
      usage: {
        estimatedInputTokens: 900,
        estimatedOutputTokens: 320,
        totalTokens: 1220,
        latencyMs: 320,
        attempts: 1,
        model: 'gemini-3.5-flash-lite',
      },
    };
  };

  const beforeTactics = JSON.stringify(state.clubs[state.userClubId].tactics);
  const res = await runTechnicalMeeting(
    state,
    {
      topicId: 'problemas_fisicos',
      participantIds: participants,
      customAgenda: 'Podemos manter pressão alta no próximo jogo?',
    },
    { requester: mockRequester, nowMs: 100_000, bypassCooldown: true },
  );

  assert.equal(res.ok, true);
  if (!res.ok) return;

  assert.equal(callCount, 1, 'Technical meeting must orchestrate a single coordinated AI call');
  assert.ok(
    capturedPromptChars <= DEFAULT_AI_USAGE_LIMITS.maxPromptChars,
    `Prompt size (${capturedPromptChars}) must stay under maxPromptChars (${DEFAULT_AI_USAGE_LIMITS.maxPromptChars})`,
  );
  assert.equal(res.meeting.contributions.length, participants.length);
  assert.ok(res.meeting.blockedAuthorityNote, 'Forbidden set_lineup proposal must be flagged as blocked');
  assert.equal(
    JSON.stringify(res.nextState.clubs[res.nextState.userClubId].tactics),
    beforeTactics,
    'Technical meeting must NEVER mutate club tactics or lineup',
  );

  // Every participating staff member must have received a compact meeting memory
  for (const pid of participants) {
    const conv = getOrCreateStaffConversation(res.nextState, pid);
    assert.ok(
      conv.memories.some((m) => m.category === 'reuniao'),
      `Participant ${pid} must store meeting takeaway in persistent memory`,
    );
  }

  // Test accepting & rejecting recommendations updates memory + bounded trust
  const fitnessContrib = res.meeting.contributions.find((c) => c.staffId === 'staff_fitness')!;
  assert.ok(fitnessContrib.recommendationId);
  const fitnessTrustBefore = res.nextState.owner.staff.find((e) => e.id === 'staff_fitness')!.trust;

  const afterAccept = recordStaffRecommendationDecision(
    res.nextState,
    fitnessContrib.recommendationId!,
    'aceita',
  );
  const acceptedRec = afterAccept.staffAI!.recommendations.find(
    (r) => r.id === fitnessContrib.recommendationId,
  )!;
  assert.equal(acceptedRec.status, 'aceita');
  const fitnessTrustAfter = afterAccept.owner.staff.find((e) => e.id === 'staff_fitness')!.trust;
  assert.equal(fitnessTrustAfter, Math.min(98, fitnessTrustBefore + 2));
  assert.ok(
    getOrCreateStaffConversation(afterAccept, 'staff_fitness').memories.some(
      (m) => m.category === 'decisao_aceita',
    ),
  );

  const coachContrib = res.meeting.contributions.find((c) => c.staffId === COACH_CONTACT_ID)!;
  const afterReject = recordStaffRecommendationDecision(
    afterAccept,
    coachContrib.recommendationId!,
    'rejeitada',
  );
  assert.ok(
    getOrCreateStaffConversation(afterReject, COACH_CONTACT_ID).memories.some(
      (m) => m.category === 'decisao_rejeitada',
    ),
  );

  // Repeating identical meeting hits cache without calling API again
  const cachedRes = await runTechnicalMeeting(
    afterReject,
    {
      topicId: 'problemas_fisicos',
      participantIds: participants,
      customAgenda: 'Podemos manter pressão alta no próximo jogo?',
    },
    { requester: mockRequester, nowMs: 110_000, bypassCooldown: true },
  );
  assert.equal(cachedRes.ok, true);
  if (cachedRes.ok) {
    assert.equal(cachedRes.fromCache, true);
  }
  assert.equal(callCount, 1, 'Cached identical meeting must not trigger duplicate Gemini call');
});

test('5. Memory compaction, JSON persistence round-trip, and coach-change memory isolation', () => {
  const state = makeFreshState('gre');
  const initialConv = getOrCreateStaffConversation(state, COACH_CONTACT_ID);

  const bloated = {
    ...initialConv,
    memories: Array.from({ length: 15 }, (_, idx) => ({
      id: `m_${idx}`,
      season: 1,
      round: idx + 1,
      category: 'avaliacao' as const,
      summary: `Avaliação técnica detalhada da rodada ${idx + 1} sobre padrão coletivo e marcação.`,
      sentiment: 'neutro' as const,
      importance: 5 + (idx % 4),
    })),
  };

  const compacted = summarizeAndCompactStaffMemory(bloated);
  assert.equal(compacted.memories.length, 10);
  assert.equal(compacted.totalCompactedCount, 5);
  assert.ok(compacted.compactedArchiveSummary.length > 0);
  assert.ok(compacted.compactedArchiveSummary.length <= 520);

  const savedState = {
    ...state,
    staffAI: {
      ...state.staffAI!,
      conversations: {
        ...state.staffAI!.conversations,
        [COACH_CONTACT_ID]: compacted,
      },
    },
  };

  // JSON round-trip persistence
  const reloaded = JSON.parse(JSON.stringify(savedState));
  assert.equal(reloaded.staffAI.conversations[COACH_CONTACT_ID].memories.length, 10);

  // Hire a different coach -> newly hired coach must NOT inherit fired coach's memories
  const otherCoach = AVAILABLE_COACHES.find((c) => c.name !== reloaded.owner.coach.name)!;
  const afterHire = migrateStaffAIState(hireClubCoach(reloaded, otherCoach));
  const newCoachConv = getOrCreateStaffConversation(afterHire, COACH_CONTACT_ID);
  assert.equal(newCoachConv.personName, otherCoach.name);
  assert.equal(newCoachConv.memories.length, 0);
});

test('6. Anti-hallucination: missingDataNotes explicitly signals absent matches, stats, injuries, and scouting reports', () => {
  const fresh = makeFreshState('bot');
  const snap = buildStaffContextSnapshot(fresh, COACH_CONTACT_ID);

  assert.ok(snap.missingDataNotes.some((n) => /Nenhuma partida oficial/i.test(n)));
  assert.ok(snap.missingDataNotes.some((n) => /Não há lesões médicas/i.test(n)));

  const dialoguePayload = buildStaffDialoguePromptPayload(
    fresh,
    COACH_CONTACT_ID,
    'Como fomos no último jogo?',
  )!;
  assert.match(dialoguePayload.prompt, /DADOS AUSENTES \(NÃO INVENTAR\):/);

  const meetingPayload = buildTechnicalMeetingPromptPayload(fresh, {
    topicId: 'desempenho_recente',
    participantIds: getClubStaffMembers(fresh).map((m) => m.staffId), // all 6 members!
  })!;
  assert.match(meetingPayload.prompt, /DADOS AUSENTES \(NÃO INVENTAR\):/);
  assert.ok(
    meetingPayload.prompt.length + meetingPayload.systemInstruction.length <=
      DEFAULT_AI_USAGE_LIMITS.maxPromptChars,
    'Even a 6-member Technical Meeting prompt must fit cleanly inside maxPromptChars',
  );
});

test('7. Engine protection: AIActionGateway hard-blocks direct tactical, lineup, training, fitness, attribute & finance mutations', async () => {
  const state = makeFreshState('flu');
  const clubBefore = JSON.stringify(state.clubs[state.userClubId]);
  const playersBefore = JSON.stringify(
    Object.values(state.players)
      .filter((p) => p.clubId === state.userClubId)
      .map((p) => ({
        id: p.id,
        ovr: p.overall,
        fit: p.fitness,
        morale: p.morale,
        wage: p.wage,
      })),
  );
  const fixturesBefore = JSON.stringify(state.fixtures.slice(0, 5));

  const gw = evaluateAIActionProposals(state, [
    { type: 'edit_tactics', rationale: 'Mudar esquema automaticamente' },
    { type: 'set_formation', rationale: 'Trocar para 3-5-2' },
    { type: 'set_lineup', rationale: 'Barrar titular automaticamente' },
    { type: 'edit_training', rationale: 'Mudar carga sem aprovação' },
    { type: 'set_fitness', rationale: 'Recuperar físico para 100%' },
    { type: 'player_attributes', rationale: 'Subir passe do meia' },
    { type: 'match_result', rationale: 'Alterar placar' },
    { type: 'finances_direct_edit', rationale: 'Aumentar saldo' },
    { type: 'propose_tactical_adjustment', rationale: 'Sugestão consultiva de ajuste', payload: { formation: '4-2-3-1' } },
    { type: 'propose_training_adjustment', rationale: 'Sugestão consultiva de regenerativo' },
  ]);

  assert.equal(gw.mutatedGameState, false);
  assert.equal(gw.approvedProposals.length, 2);
  assert.equal(gw.rejectedProposals.length, 8);
  assert.ok(gw.rejectedProposals.every((r) => r.blockedAsForbiddenMutation));

  // End-to-end 1-on-1 dialogue where model attempts forbidden mutation
  const res = await sendStaffDialogueMessage(
    state,
    COACH_CONTACT_ID,
    'Mude a escalação e o esquema imediatamente para 5-3-2',
    {
      nowMs: 200_000,
      bypassCooldown: true,
      requester: async <T>(): Promise<AIProviderResult<T>> => ({
        ok: true,
        model: 'gemini-3.5-flash-lite',
        rawText: '{}',
        data: {
          reply:
            'Recomendo avaliar a transição para o 5-3-2 na aba Táticas, mas a alteração oficial depende sempre da sua decisão.',
          tone: 'firme',
          stance: 'ressalva',
          divergencePoint: 'Mudança brusca de sistema exige atenção à coesão do elenco.',
          summaryForMemory: 'Gestor cogitou mudar para 5-3-2; técnico recomendou cautela.',
          memoryCategory: 'divergencia',
          memoryImportance: 7,
          recommendationTitle: 'Testar ajustes no 5-3-2 antes de alterar titulares',
          recommendationDetail: 'Revisar coesão defensiva antes de consolidar linha de cinco.',
          proposedActions: [
            { type: 'set_formation', rationale: 'Tentar alterar esquema direto' },
            { type: 'adjust_staff_trust', targetEntityId: COACH_CONTACT_ID, rationale: 'Diálogo franco', direction: 'positiva' },
          ],
        } as unknown as T,
        usage: {
          estimatedInputTokens: 500,
          estimatedOutputTokens: 160,
          totalTokens: 660,
          latencyMs: 210,
          attempts: 1,
          model: 'gemini-3.5-flash-lite',
        },
      }),
    },
  );

  assert.equal(res.ok, true);
  if (!res.ok) return;

  assert.ok(res.message.blockedAuthorityNote);
  assert.ok(res.recommendation);
  assert.equal(JSON.stringify(res.nextState.clubs[res.nextState.userClubId]), clubBefore);
  assert.equal(
    JSON.stringify(
      Object.values(res.nextState.players)
        .filter((p) => p.clubId === res.nextState.userClubId)
        .map((p) => ({
          id: p.id,
          ovr: p.overall,
          fit: p.fitness,
          morale: p.morale,
          wage: p.wage,
        })),
    ),
    playersBefore,
  );
  assert.equal(JSON.stringify(res.nextState.fixtures.slice(0, 5)), fixturesBefore);
});

test('8. Usage control: cache hit, rapid cooldown, and honest error propagation without fake replies', async () => {
  const state = makeFreshState('int');
  let calls = 0;

  const okRequester = async <T>(): Promise<AIProviderResult<T>> => {
    calls += 1;
    return {
      ok: true,
      model: 'gemini-3.5-flash-lite',
      rawText: '{}',
      data: {
        reply: 'Os indicadores físicos mostram boa base, com foco em controle de carga na semana.',
        tone: 'analitico',
        stance: 'alinhado',
        summaryForMemory: 'Alinhamento físico inicial com o gestor.',
        memoryCategory: 'conversa',
        memoryImportance: 5,
      } as unknown as T,
      usage: {
        estimatedInputTokens: 450,
        estimatedOutputTokens: 110,
        totalTokens: 560,
        latencyMs: 180,
        attempts: 1,
        model: 'gemini-3.5-flash-lite',
      },
    };
  };

  // 1st call succeeds
  const first = await sendStaffDialogueMessage(
    state,
    'staff_fitness',
    'Como está a parte física do grupo?',
    { requester: okRequester, nowMs: 300_000 },
  );
  assert.equal(first.ok, true);
  assert.equal(calls, 1);

  // Rapid call within cooldown (300ms later) must be rejected honestly
  const tooFast = await sendStaffDialogueMessage(
    state,
    'staff_fitness',
    'Outra pergunta rápida',
    { requester: okRequester, nowMs: 300_300 },
  );
  assert.equal(tooFast.ok, false);
  if (!tooFast.ok) assert.equal(tooFast.error.code, 'RATE_LIMITED');

  // Same prompt after cooldown hits cache -> zero extra API call
  const cached = await sendStaffDialogueMessage(
    state,
    'staff_fitness',
    'Como está a parte física do grupo?',
    { requester: okRequester, nowMs: 305_000 },
  );
  assert.equal(cached.ok, true);
  if (cached.ok) assert.equal(cached.fromCache, true);
  assert.equal(calls, 1);

  // Honest 429 error propagation (never simulates a fake reply)
  const failing = await sendStaffDialogueMessage(
    state,
    'staff_scout',
    'Temos alvos mapeados para lateral direita?',
    {
      nowMs: 310_000,
      requester: async () => ({
        ok: false,
        error: {
          code: 'RATE_LIMITED',
          message: 'Limite da API Gemini atingido (429).',
          statusCode: 429,
          retryable: true,
          attempts: 1,
        },
      }),
    },
  );
  assert.equal(failing.ok, false);
  if (!failing.ok) {
    assert.equal(failing.error.statusCode, 429);
    assert.equal(failing.error.retryable, true);
  }
});

test('9. Legacy save compatibility (without staffAI) and strict schema validation', () => {
  const modern = makeFreshState('cam');
  const legacySave = { ...modern };
  delete (legacySave as { staffAI?: unknown }).staffAI;

  const migrated = migrateStaffAIState(legacySave);
  assert.ok(migrated.staffAI);
  assert.equal(migrated.staffAI.version, 1);
  assert.deepEqual(migrated.staffAI.meetings, []);
  assert.deepEqual(migrated.staffAI.recommendations, []);

  // Idempotent migration
  const migratedAgain = migrateStaffAIState(migrated);
  assert.equal(migratedAgain, migrated);

  // Schema validator rejects malformed staff_dialogue (missing stance)
  const badDialogue = validateStructuredResponse(
    JSON.stringify({ reply: 'Resposta sem stance', tone: 'analitico' }),
    AI_RESPONSE_SCHEMAS.staff_dialogue,
  );
  assert.equal(badDialogue.ok, false);

  // Schema validator rejects malformed staff_meeting (empty contributions)
  const badMeeting = validateStructuredResponse(
    JSON.stringify({
      meetingHeadline: 'Reunião',
      executiveSynthesis: 'Síntese válida com texto suficiente.',
      contributions: [],
      divergences: [],
      agreedNextSteps: ['Passo 1'],
    }),
    AI_RESPONSE_SCHEMAS.staff_meeting,
  );
  assert.equal(badMeeting.ok, false);
});

test('10. Etapa 7.3B: confirmed senior injuries, medical & coach assessments, divergences, and non-leakage reach staffAI context and prompts', () => {
  const base = makeFreshState('fla');
  const club = base.clubs[base.userClubId];
  const starters = club.tactics.starterIds
    .map((id) => base.players[id])
    .filter(Boolean);
  assert.ok(starters.length >= 3);

  const injuredStarter = starters[0];
  const riskyStarter = starters[1];

  const players = {
    ...base.players,
    [injuredStarter.id]: {
      ...injuredStarter,
      fitness: 68,
      activeInjury: {
        id: 'inj_sen_test_1',
        family: 'muscular' as const,
        severity: 'incapacitating' as const,
        bodyArea: 'posterior_coxa',
        label: 'Estiramento no posterior da coxa',
        origin: 'training' as const,
        startedSeason: base.season,
        startedRound: Math.max(1, base.currentRound - 1),
        initialRounds: 4,
        roundsRemaining: 3,
        recoveryProgress: 0.4,
        unavailableForMatch: true,
        aggravationRisk: 0.45,
      },
    },
    [riskyStarter.id]: {
      ...riskyStarter,
      fitness: 62,
      physicalProfile: {
        injuryProneness: 81,
        muscleRecovery: 27,
        impactResistance: 43,
        jointStability: 31,
      },
      injuryHistory: [
        {
          id: 'hist_sen_1',
          family: 'muscular' as const,
          severity: 'incapacitating' as const,
          bodyArea: 'posterior_coxa',
          label: 'Lesão muscular anterior',
          origin: 'training' as const,
          season: base.season,
          round: Math.max(1, base.currentRound - 3),
          roundsMissed: 2,
          clearedSeason: base.season,
          clearedRound: Math.max(1, base.currentRound - 1),
        },
      ],
    },
  };

  const state = {
    ...base,
    players,
    owner: {
      ...base.owner,
      coach: {
        ...base.owner.coach,
        competencies: { perception: 42, judgment: 44, execution: 60 },
        personalityTraits: { riskAppetite: 84, patience: 35, adaptability: 45, demandingness: 86 },
      },
    },
  };

  const stateSnapshotBefore = JSON.stringify({
    tactics: state.clubs[state.userClubId].tactics,
    inj: state.players[injuredStarter.id].activeInjury,
    fit: state.players[riskyStarter.id].fitness,
  });

  const snap = buildStaffContextSnapshot(state, 'staff_fitness');
  const med = snap.squadSummary.medicalIntelligence;

  // Senior confirmed injury MUST be present and marked as a fact (no longer omitted!)
  assert.ok(snap.squadSummary.injuredSeniorPlayers.length >= 1);
  assert.ok(
    snap.squadSummary.injuredSeniorPlayers.some((line) => line.includes(injuredStarter.name)),
    'Senior injured player must appear in injuredSeniorPlayers',
  );
  assert.ok(
    snap.squadSummary.injuredSeniorPlayers.some((line) => /fato confirmado/i.test(line) && /Retorno estimado/i.test(line)),
    'Confirmed senior injury must state fact status and estimated return window',
  );
  assert.ok(
    !snap.missingDataNotes.some((n) => /Não há lesões médicas/i.test(n)),
    'missingDataNotes must not claim no injuries when a senior player has an active injury',
  );

  // Medical and coach assessments + divergence must be structured and advisory-only
  assert.equal(med.advisoryOnly, true);
  assert.ok(med.confirmedSeniorInjuries.some((e) => e.playerId === injuredStarter.id && e.confirmedInjury?.isFact));
  assert.ok(med.riskAlerts.length >= 1, 'Expected qualitative risk alerts for vulnerable player');
  const riskyEntry = med.riskAlerts.find((e) => e.playerId === riskyStarter.id);
  assert.ok(riskyEntry, 'Risky starter should appear in riskAlerts');
  assert.ok(['baixa', 'media', 'alta'].includes(riskyEntry.medicalConfidence));
  assert.ok(['baixa', 'media', 'alta'].includes(riskyEntry.coachConfidence));
  assert.equal(riskyEntry.advisoryOnly, true);

  // Prompts for Preparador Físico, Coach and Technical Meeting include senior injuries & estimates
  const fitnessPayload = buildStaffDialoguePromptPayload(state, 'staff_fitness', 'Como está a situação médica?')!;
  const coachPayload = buildStaffDialoguePromptPayload(state, COACH_CONTACT_ID, 'Alguma preocupação física?')!;
  const meetingPayload = buildTechnicalMeetingPromptPayload(state, {
    topicId: 'problemas_fisicos',
    participantIds: getClubStaffMembers(state).map((m) => m.staffId),
  })!;

  assert.match(fitnessPayload.prompt, /Lesões profissionais ativas \(confirmadas\):/);
  assert.match(fitnessPayload.prompt, /Avaliações médicas \(estimativas consultivas, não fatos\):/);
  assert.match(fitnessPayload.prompt, /Percepção do treinador \(comparativo consultivo\):/);
  assert.match(fitnessPayload.prompt, /Divergências médico vs treinador:/);
  assert.match(fitnessPayload.prompt, new RegExp(injuredStarter.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(coachPayload.prompt, /Lesões profissionais ativas \(confirmadas\):/);
  assert.match(coachPayload.prompt, /Percepção física do treinador \(estimativas\):/);
  assert.match(meetingPayload.prompt, /Lesões prof\. \(confirmadas\):/);
  assert.ok(
    meetingPayload.prompt.length + meetingPayload.systemInstruction.length <=
      DEFAULT_AI_USAGE_LIMITS.maxPromptChars,
    'Technical Meeting prompt must stay within maxPromptChars after medical intelligence integration',
  );

  // Zero leakage of hidden physicalProfile field names or raw internal numbers
  const serializedMed = JSON.stringify(med);
  for (const forbidden of [
    'physicalProfile',
    'injuryProneness',
    'muscleRecovery',
    'impactResistance',
    'jointStability',
  ]) {
    assert.equal(serializedMed.includes(forbidden), false, `Must not leak ${forbidden}`);
    assert.equal(fitnessPayload.prompt.includes(forbidden), false, `Prompt must not leak ${forbidden}`);
  }

  // Zero automatic mutation of tactics, injuries, or fitness
  assert.equal(
    JSON.stringify({
      tactics: state.clubs[state.userClubId].tactics,
      inj: state.players[injuredStarter.id].activeInjury,
      fit: state.players[riskyStarter.id].fitness,
    }),
    stateSnapshotBefore,
  );
});

test('11. Etapa 7.3B: legacy saves without Preparador Físico, physicalProfile, or coach competencies remain safe in staffAI', () => {
  const base = makeFreshState('vas');
  const legacyPlayers = Object.fromEntries(
    Object.entries(base.players).map(([id, p]) => [
      id,
      p.clubId === base.userClubId
        ? { ...p, physicalProfile: undefined, activeInjury: undefined, injuryHistory: undefined }
        : p,
    ]),
  );
  const legacyState = {
    ...base,
    players: legacyPlayers,
    owner: {
      ...base.owner,
      staff: base.owner.staff.filter((e) => e.role !== 'Preparador Físico' && e.id !== 'staff_fitness'),
      coach: {
        ...base.owner.coach,
        competencies: undefined,
        personalityTraits: undefined,
      },
    },
    town: {
      ...base.town,
      projects: {
        ...base.town.projects,
        healthPark: 0,
      },
    },
  };

  const snap = buildStaffContextSnapshot(legacyState, COACH_CONTACT_ID);
  assert.equal(snap.squadSummary.medicalIntelligence.hasFitnessCoach, false);
  assert.equal(snap.squadSummary.medicalIntelligence.advisoryOnly, true);
  assert.ok(snap.squadSummary.medicalIntelligence.totalAssessed > 0);
});

