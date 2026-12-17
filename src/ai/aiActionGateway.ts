import type { FormationKey, GameState, Mentality } from '../types/game';
import { canExecuteMarketOperation } from '../engine/transferWindowRules';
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
  /(match_result|set_score|player_attribute|mutate_attribute|edit_contract|set_wage|mutate_balance|edit_finances|set_standing|force_transfer|execute_transfer|overwrite_save|direct_save)/i;

/**
 * Advisory actions that AI may propose in future phases.
 * Even approved proposals are NEVER executed by the AI layer; the game engine must explicitly handle them.
 */
export const ALLOWED_AI_ADVISORY_ACTIONS: ReadonlySet<AllowedAIAdvisoryActionType> = new Set([
  'suggest_dialogue_followup',
  'propose_contextual_memory',
  'propose_tactical_adjustment',
  'flag_scouting_target',
  'suggest_contract_discussion',
  'suggest_press_angle',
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
