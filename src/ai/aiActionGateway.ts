import type { FormationKey, GameState, GovernanceDecisionCategory, Mentality } from '../types/game';
import { canExecuteMarketOperation } from '../engine/transferWindowRules';
import { authorizeExecutiveAction } from '../engine/governanceEngine';
import type {
  AIActionEvaluation,
  AIActionGatewayResult,
  AIActionProposal,
  AllowedAIAdvisoryActionType,
  ForbiddenEngineMutationType,
} from './types';

/**
 * Engine domains that AI is strictly forbidden from mutating directly.
 * Gemini is NEVER the game engine.
 */
export const FORBIDDEN_ENGINE_MUTATIONS: ReadonlySet<ForbiddenEngineMutationType> = new Set([
  'match_result',
  'player_attributes',
  'contract_direct_edit',
  'finances_direct_edit',
  'standings_direct_edit',
  'transfer_direct_execute',
  'save_state_overwrite',
]);

const FORBIDDEN_PATTERN =
  /(match_result|set_score|player_attribute|mutate_attribute|edit_attribute|edit_contract|set_wage|mutate_balance|edit_finances|set_standing|force_transfer|execute_transfer|invent_transfer|create_transfer|overwrite_save|direct_save|morale_direct|set_morale|edit_morale|injury_direct|set_injury|create_injury|edit_overall|set_potential|edit_tactics|mutate_tactics|set_formation|change_formation|set_lineup|edit_lineup|change_lineup|set_starters|set_mentality|edit_training|set_training|mutate_training|set_fitness|edit_fitness|mutate_fitness|set_reputation|edit_reputation|mutate_reputation)/i;

/**
 * Advisory actions that AI may propose in future phases.
 * Even approved proposals are NEVER executed by the AI layer; the game engine must explicitly handle them.
 */
export const ALLOWED_AI_ADVISORY_ACTIONS: ReadonlySet<AllowedAIAdvisoryActionType> = new Set([
  'suggest_dialogue_followup',
  'propose_contextual_memory',
  'propose_tactical_adjustment',
  'propose_training_adjustment',
  'flag_scouting_target',
  'suggest_contract_discussion',
  'suggest_press_angle',
  'adjust_press_relationship',
  'propose_press_repercussion',
  'flag_press_followup',
  'register_editorial_correction',
  'adjust_coach_relationship',
  'adjust_staff_trust',
  'register_behavioral_promise',
  'adjust_peer_relation',
  'suggest_medical_return_plan',
]);

const VALID_FORMATIONS: ReadonlySet<FormationKey> = new Set([
  '4-3-3',
  '4-4-2',
  '4-2-3-1',
  '3-5-2',
  '5-3-2',
  '4-1-4-1',
]);

const VALID_MENTALITIES: ReadonlySet<Mentality> = new Set([
  'defensiva',
  'equilibrada',
  'ofensiva',
  'pressao_total',
]);

/**
 * Evaluates a single AI action proposal against engine integrity boundaries and live GameState rules.
 * Strictly read-only: NEVER mutates GameState.
 */
export function evaluateSingleAIActionProposal(
  state: GameState,
  proposal: AIActionProposal,
): AIActionEvaluation {
  const rawType = typeof proposal?.type === 'string' ? proposal.type.trim() : '';
  const rationale = typeof proposal?.rationale === 'string' ? proposal.rationale.trim() : '';

  if (!rawType || rationale.length < 3) {
    return {
      proposal,
      approved: false,
      requiresEngineExecution: false,
      reason: 'Proposta de ação inválida: tipo ou justificativa ausente.',
    };
  }

  // 1. Hard block on forbidden direct engine mutations
  if (
    FORBIDDEN_ENGINE_MUTATIONS.has(rawType as ForbiddenEngineMutationType) ||
    FORBIDDEN_PATTERN.test(rawType)
  ) {
    return {
      proposal,
      approved: false,
      requiresEngineExecution: false,
      blockedAsForbiddenMutation: true,
      reason: `Ação '${rawType}' bloqueada: a IA não tem permissão para alterar diretamente o motor do jogo.`,
    };
  }

  // 2. Allow-list check
  if (!ALLOWED_AI_ADVISORY_ACTIONS.has(rawType as AllowedAIAdvisoryActionType)) {
    return {
      proposal,
      approved: false,
      requiresEngineExecution: false,
      reason: `Ação '${rawType}' não faz parte da lista permitida de sugestões consultivas.`,
    };
  }

  const actionType = rawType as AllowedAIAdvisoryActionType;

  // 2.5. Domain governance authority check (domain rules always supersede LLM output)
  const governanceCategory = proposal.payload?.governanceCategory as
    | GovernanceDecisionCategory
    | undefined;
  const requesterMemberId =
    typeof proposal.payload?.requesterMemberId === 'string'
      ? proposal.payload.requesterMemberId
      : undefined;

  if (governanceCategory && requesterMemberId) {
    const auth = authorizeExecutiveAction(state, {
      actionCategory: governanceCategory,
      requesterMemberId,
      description: rationale,
      financialValue:
        typeof proposal.payload?.financialValue === 'number'
          ? proposal.payload.financialValue
          : undefined,
      source: 'ai',
    });
    if (auth.decision === 'reject') {
      return {
        proposal,
        approved: false,
        requiresEngineExecution: false,
        blockedAsForbiddenMutation: true,
        reason: `Governança bloqueou proposta da IA: ${auth.message}`,
      };
    }
  }

  // 3. Domain-specific validation against live GameState (read-only)
  switch (actionType) {
    case 'propose_tactical_adjustment': {
      const formation = proposal.payload?.formation as FormationKey | undefined;
      const mentality = proposal.payload?.mentality as Mentality | undefined;
      if (formation && !VALID_FORMATIONS.has(formation)) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: `Formação sugerida ('${formation}') não existe no motor tático do Diretoria.`,
        };
      }
      if (mentality && !VALID_MENTALITIES.has(mentality)) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: `Mentalidade sugerida ('${mentality}') não existe no motor tático do Diretoria.`,
        };
      }
      return {
        proposal,
        approved: true,
        requiresEngineExecution: true,
        reason: 'Sugestão tática validada (aguarda aplicação opcional pelo usuário/motor tático).',
      };
    }

    case 'flag_scouting_target': {
      const targetId = proposal.targetEntityId;
      if (!targetId || !state.players[targetId]) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: 'Atleta indicado para observação não existe na base real do jogo.',
        };
      }
      const targetPlayer = state.players[targetId];
      if (targetPlayer.clubId === state.userClubId) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: 'O atleta indicado já pertence ao elenco atual do clube.',
        };
      }
      if (targetPlayer.clubId !== null) {
        const win = canExecuteMarketOperation(state, 'transfer');
        return {
          proposal,
          approved: true,
          requiresEngineExecution: true,
          reason: win.allowed
            ? 'Alvo de observação validado com janela aberta (execução exclusivamente via motor de olheiros/mercado).'
            : 'Alvo de observação validado para monitoramento pré-janela (contratação bloqueada até reabertura da janela).',
        };
      }
      return {
        proposal,
        approved: true,
        requiresEngineExecution: true,
        reason: 'Agente livre validado para observação pelo departamento de olheiros.',
      };
    }

    case 'suggest_contract_discussion': {
      const targetId = proposal.targetEntityId;
      if (!targetId || !state.players[targetId]) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: 'Atleta indicado para conversa contratual não existe na base do jogo.',
        };
      }
      if (state.players[targetId].clubId !== state.userClubId) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: 'Renovação contratual só pode ser sugerida para atletas vinculados ao clube.',
        };
      }
      return {
        proposal,
        approved: true,
        requiresEngineExecution: true,
        reason: 'Sugestão de pauta contratual validada (execução somente via motor de contratos/negociações).',
      };
    }

    case 'adjust_coach_relationship': {
      const targetId = proposal.targetEntityId;
      const targetPlayer = targetId ? state.players[targetId] : undefined;
      if (!targetPlayer || targetPlayer.clubId !== state.userClubId) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: 'Ajuste de relação só é válido para atleta vinculado ao clube atual.',
        };
      }
      return {
        proposal,
        approved: true,
        requiresEngineExecution: true,
        reason: 'Proposta de ajuste gradual de relação validada (aguarda decisão e limites do motor comportamental).',
      };
    }

    case 'register_behavioral_promise': {
      const targetId = proposal.targetEntityId;
      const targetPlayer = targetId ? state.players[targetId] : undefined;
      if (!targetPlayer || targetPlayer.clubId !== state.userClubId) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: 'Promessa comportamental só pode ser registrada para atleta do clube atual.',
        };
      }
      const promiseKind = String(proposal.payload?.promiseKind || '');
      const validKinds = new Set([
        'mais_minutos',
        'titularidade',
        'renovacao',
        'transferencia',
        'espaco_base',
        'resolucao_conflito',
      ]);
      if (!validKinds.has(promiseKind)) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: `Tipo de promessa '${promiseKind || 'indefinido'}' não é suportado pelo motor comportamental.`,
        };
      }
      const alreadyActive = (targetPlayer.behavior?.activePromises || []).some(
        (pr) => pr.status === 'ativa' && pr.kind === promiseKind,
      );
      if (alreadyActive) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: 'O atleta já possui uma promessa ativa da mesma natureza em andamento.',
        };
      }
      return {
        proposal,
        approved: true,
        requiresEngineExecution: true,
        reason: 'Proposta de promessa validada (aguarda registro oficial no motor comportamental).',
      };
    }

    case 'adjust_peer_relation': {
      const targetId = proposal.targetEntityId;
      const peerId =
        typeof proposal.payload?.peerPlayerId === 'string'
          ? proposal.payload.peerPlayerId
          : '';
      const playerA = targetId ? state.players[targetId] : undefined;
      const playerB = peerId ? state.players[peerId] : undefined;
      if (
        !playerA ||
        !playerB ||
        playerA.id === playerB.id ||
        playerA.clubId !== state.userClubId ||
        playerB.clubId !== state.userClubId
      ) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: 'Ajuste de relação entre companheiros exige dois atletas distintos do elenco atual.',
        };
      }
      const room = state.behaviorSystem?.dressingRooms?.[state.userClubId];
      const existingRel = room?.relations.find(
        (r) =>
          (r.playerAId === playerA.id && r.playerBId === playerB.id) ||
          (r.playerAId === playerB.id && r.playerBId === playerA.id),
      );
      const direction = String(proposal.payload?.direction || 'positiva');
      if (!existingRel && direction === 'negativa') {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: 'A IA não pode inventar conflito entre companheiros sem relação prévia registrada no vestiário.',
        };
      }
      return {
        proposal,
        approved: true,
        requiresEngineExecution: true,
        reason: 'Proposta de ajuste no vestiário validada (aguarda aplicação controlada pelo motor de vestiário).',
      };
    }

    case 'propose_training_adjustment': {
      return {
        proposal,
        approved: true,
        requiresEngineExecution: true,
        reason: 'Recomendação de treino/carga física validada (somente consultiva; não altera preparo físico ou lesões automaticamente).',
      };
    }

    case 'adjust_staff_trust': {
      const targetId = proposal.targetEntityId;
      const isCoach = targetId === 'coach_main' || targetId === 'coach';
      const isEmployee = Boolean(
        targetId && state.owner?.staff?.some((emp) => emp.id === targetId),
      );
      if (!isCoach && !isEmployee) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: 'Ajuste de confiança profissional exige integrante real da comissão técnica ou diretoria do clube.',
        };
      }
      return {
        proposal,
        approved: true,
        requiresEngineExecution: true,
        reason: 'Proposta de ajuste gradual de confiança profissional validada (aguarda limites controlados do motor).',
      };
    }

    case 'adjust_press_relationship': {
      return {
        proposal,
        approved: true,
        requiresEngineExecution: true,
        reason: 'Proposta de ajuste na relação institucional com o veículo/jornalista validada (limites aplicados pelo motor de imprensa).',
      };
    }

    case 'propose_press_repercussion': {
      const channel = String(proposal.payload?.repercussionChannel || 'pressao_midia');
      const validChannels = new Set(['torcida', 'vestiario', 'tecnico', 'pressao_midia']);
      if (!validChannels.has(channel)) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: `Canal de repercussão '${channel}' não é suportado pelas regras de imprensa.`,
        };
      }
      return {
        proposal,
        approved: true,
        requiresEngineExecution: true,
        reason: 'Proposta de repercussão pública validada (aguarda decisão e limites controlados do motor de eventos).',
      };
    }

    case 'flag_press_followup': {
      return {
        proposal,
        approved: true,
        requiresEngineExecution: true,
        reason: 'Sinalização de cobrança editorial validada (registro controlado pelo motor de repercussões).',
      };
    }

    case 'register_editorial_correction': {
      const articleId =
        typeof proposal.targetEntityId === 'string'
          ? proposal.targetEntityId
          : String(proposal.payload?.articleId || '');
      const evidence = String(proposal.payload?.verifiableEvidence || '').trim();
      const targetArticle = (state.newsFeed || []).find((a) => a.id === articleId);
      if (!targetArticle) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: 'Correção editorial rejeitada: a matéria referenciada não existe no arquivo de notícias.',
        };
      }
      if (evidence.length < 6) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: 'Correção editorial rejeitada: exige evidência verificável concreta do estado do jogo.',
        };
      }
      return {
        proposal,
        approved: true,
        requiresEngineExecution: true,
        reason: 'Proposta de correção/desmentido validada com evidência verificável (execução controlada pelo motor).',
      };
    }

    case 'suggest_medical_return_plan': {
      const targetId = proposal.targetEntityId;
      const targetPlayer = targetId ? state.players[targetId] : undefined;
      if (!targetPlayer || targetPlayer.clubId !== state.userClubId) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: 'Recomendação de retorno gradual exige atleta pertencente ao clube atual.',
        };
      }
      const hasMedicalContext = Boolean(
        (targetPlayer.activeInjury && targetPlayer.activeInjury.roundsRemaining > 0) ||
          (targetPlayer.injuryHistory && targetPlayer.injuryHistory.length > 0) ||
          targetPlayer.behavior?.medicalPsychology,
      );
      if (!hasMedicalContext) {
        return {
          proposal,
          approved: false,
          requiresEngineExecution: false,
          reason: 'Atleta não possui lesão ativa, histórico recente ou acompanhamento pós-lesão registrado.',
        };
      }
      return {
        proposal,
        approved: true,
        requiresEngineExecution: true,
        reason: 'Sugestão consultiva de plano gradual de retorno validada (decisão final permanece com treinador e departamento médico).',
      };
    }

    case 'propose_contextual_memory':
    case 'suggest_dialogue_followup':
    case 'suggest_press_angle':
      return {
        proposal,
        approved: true,
        requiresEngineExecution: true,
        reason: 'Proposta consultiva validada pelo gateway (sem mutação direta do estado).',
      };
  }
}

/**
 * Evaluates a batch of AI-proposed actions without ever modifying GameState.
 */
export function evaluateAIActionProposals(
  state: GameState,
  proposals: AIActionProposal[],
): AIActionGatewayResult {
  const approvedProposals: AIActionEvaluation[] = [];
  const rejectedProposals: AIActionEvaluation[] = [];

  for (const proposal of proposals.slice(0, 10)) {
    const result = evaluateSingleAIActionProposal(state, proposal);
    if (result.approved) {
      approvedProposals.push(result);
    } else {
      rejectedProposals.push(result);
    }
  }

  return {
    approvedProposals,
    rejectedProposals,
    mutatedGameState: false,
  };
}
