import type {
  GameState,
  PressInterviewSession,
  TechnicalMeetingRecord,
} from '../types/game';
import { applyEditorialCorrection } from '../engine/pressRepercussionEngine';
import {
  validateAIRequestGuard,
  type AIRequestStateGuard,
  type AIStateGuardRejectReason,
  type AIStateGuardRuntimeContext,
} from './aiStateGuard';
import {
  applyPlayerDialogueTurn,
  type PlayerDialogueTurnPayload,
} from './playerAI';
import {
  applyPresidentDialogueTurn,
  type PresidentDialogueTurnPayload,
} from './presidentAI';
import {
  applyStaffDialogueTurn,
  applyTechnicalMeetingResult,
  recordStaffRecommendationDecision,
  type StaffDialogueTurnPayload,
  type TechnicalMeetingApplyPayload,
} from './staffAI';
import {
  applyGeneratedPressArticle,
  applyPublishedPressInterview,
  applyStartedPressInterview,
  dismissActivePressInterview,
  type PressArticleApplyPayload,
  type PressInterviewPublishApplyPayload,
  type PressInterviewStartApplyPayload,
} from './pressAI';

/**
 * Discriminated union of all AI state mutation operations.
 * Async AI calls NEVER pass a pre-computed full GameState to React state;
 * instead they produce a validated operation that is applied functionally onto
 * the authoritative latest GameState inside `setGameState(prev => ...)`.
 */
export type AIStateMutationOperation =
  | {
      type: 'player_dialogue_turn';
      guard: AIRequestStateGuard;
      payload: PlayerDialogueTurnPayload;
    }
  | {
      type: 'staff_dialogue_turn';
      guard: AIRequestStateGuard;
      payload: StaffDialogueTurnPayload;
    }
  | {
      type: 'staff_recommendation_decision';
      recommendationId: string;
      decision: 'aceita' | 'rejeitada';
    }
  | {
      type: 'agent_dialogue_turn';
      guard: AIRequestStateGuard;
      agentAI: import('./agentAI').AgentAIState;
    }
  | {
      type: 'technical_meeting_result';
      guard: AIRequestStateGuard;
      payload: TechnicalMeetingApplyPayload;
    }
  | {
      type: 'president_dialogue_turn';
      guard: AIRequestStateGuard;
      payload: PresidentDialogueTurnPayload;
    }
  | {
      type: 'press_article_generated';
      guard: AIRequestStateGuard;
      payload: PressArticleApplyPayload;
    }
  | {
      type: 'press_interview_started';
      guard: AIRequestStateGuard;
      payload: PressInterviewStartApplyPayload;
    }
  | {
      type: 'press_interview_dismissed';
    }
  | {
      type: 'press_interview_published';
      guard: AIRequestStateGuard;
      payload: PressInterviewPublishApplyPayload;
    }
  | {
      type: 'press_editorial_correction';
      articleId: string;
      correctionNote: string;
      verifiableEvidence: string;
    };

export type AIStateOperationOutcome =
  | {
      applied: true;
      nextState: GameState;
      publishedSession?: PressInterviewSession;
      publishedMeeting?: TechnicalMeetingRecord;
      appliedEffects?: string[];
      blockedAuthorityNote?: string;
    }
  | {
      applied: false;
      nextState: GameState;
      reason: AIStateGuardRejectReason;
      errorMessage: string;
      retryable: boolean;
    };

export type DispatchAIOperationFn = (
  operation: AIStateMutationOperation,
) => Promise<AIStateOperationOutcome>;

/**
 * Pure, deterministic transactional applier for all AI flows.
 * Always executes against `currentState` (the authoritative latest state):
 * 1. Validates the request guard (career, calendar, character, session).
 * 2. On stale context, rejects cleanly and returns `currentState` untouched.
 * 3. On valid context, invokes the domain's pure applier strictly onto `currentState`,
 *    preserving all concurrent modifications in unrelated club sectors.
 */
export function applyAIStateOperation(
  currentState: GameState,
  operation: AIStateMutationOperation,
  runtimeContext?: AIStateGuardRuntimeContext,
): AIStateOperationOutcome {
  // Synchronous operations that always run on the latest `prev` state
  if (operation.type === 'staff_recommendation_decision') {
    const nextState = recordStaffRecommendationDecision(
      currentState,
      operation.recommendationId,
      operation.decision,
    );
    return { applied: true, nextState };
  }

  if (operation.type === 'press_interview_dismissed') {
    const nextState = dismissActivePressInterview(currentState);
    return { applied: true, nextState };
  }

  if (operation.type === 'press_editorial_correction') {
    const res = applyEditorialCorrection(currentState, {
      articleId: operation.articleId,
      correctionNote: operation.correctionNote,
      verifiableEvidence: operation.verifiableEvidence,
    });
    if (!res.ok) {
      return {
        applied: false,
        nextState: currentState,
        reason: 'SESSION_STALE',
        errorMessage: 'Não foi possível aplicar a retificação editorial nesta matéria.',
        retryable: false,
      };
    }
    return { applied: true, nextState: res.state };
  }

  // All asynchronous operations MUST pass the request state guard first
  const guardCheck = validateAIRequestGuard(currentState, operation.guard, runtimeContext);
  if (!guardCheck.valid) {
    return {
      applied: false,
      nextState: currentState,
      reason: guardCheck.reason,
      errorMessage: guardCheck.message,
      retryable: guardCheck.retryable,
    };
  }

  switch (operation.type) {
    case 'player_dialogue_turn': {
      const applied = applyPlayerDialogueTurn(currentState, operation.payload);
      return {
        applied: true,
        nextState: applied.nextState,
        appliedEffects: applied.appliedEffects,
      };
    }

    case 'agent_dialogue_turn': {
      return {
        applied: true,
        nextState: {
          ...currentState,
          agentAI: operation.agentAI,
        },
      };
    }
    case 'staff_dialogue_turn': {
      const applied = applyStaffDialogueTurn(currentState, operation.payload);
      return {
        applied: true,
        nextState: applied.nextState,
      };
    }

    case 'technical_meeting_result': {
      const applied = applyTechnicalMeetingResult(currentState, operation.payload);
      return {
        applied: true,
        nextState: applied.nextState,
        publishedMeeting: applied.meeting,
      };
    }

    case 'president_dialogue_turn': {
      const applied = applyPresidentDialogueTurn(currentState, operation.payload);
      return {
        applied: true,
        nextState: applied.nextState,
      };
    }

    case 'press_article_generated': {
      const applied = applyGeneratedPressArticle(currentState, operation.payload);
      if (!applied.ok) {
        return {
          applied: false,
          nextState: currentState,
          reason: 'QUOTA_EXCEEDED',
          errorMessage:
            applied.error?.message ||
            'O limite de matérias sob demanda nesta rodada foi atingido.',
          retryable: false,
        };
      }
      return {
        applied: true,
        nextState: applied.state,
        appliedEffects: applied.appliedEffects,
        blockedAuthorityNote: applied.blockedAuthorityNote,
      };
    }

    case 'press_interview_started': {
      const applied = applyStartedPressInterview(currentState, operation.payload);
      return {
        applied: true,
        nextState: applied.state,
        publishedSession: applied.session,
      };
    }

    case 'press_interview_published': {
      const applied = applyPublishedPressInterview(currentState, operation.payload);
      if (!applied.ok) {
        return {
          applied: false,
          nextState: currentState,
          reason: 'SESSION_STALE',
          errorMessage:
            applied.error?.message ||
            'Esta entrevista já foi encerrada ou substituída antes da publicação.',
          retryable: false,
        };
      }
      return {
        applied: true,
        nextState: applied.state,
        publishedSession: applied.session,
        appliedEffects: applied.appliedEffects,
        blockedAuthorityNote: applied.blockedAuthorityNote,
      };
    }
  }
}

export interface CommittedAIStateOutcome {
  txId: number;
  outcome: AIStateOperationOutcome;
}

export interface AIStateTransactionStore {
  state: GameState;
  committedOutcomes: ReadonlyArray<CommittedAIStateOutcome>;
}

const MAX_TRACKED_COMMITTED_OUTCOMES = 32;

/**
 * Pure React-safe state reducer for AI transactional operations.
 * Contains ZERO side effects (no ref mutations, no Promise resolution, no callbacks),
 * so React may safely invoke or re-evaluate the updater multiple times.
 */
export function reduceAIStateStore(
  prevStore: AIStateTransactionStore,
  operation: AIStateMutationOperation,
  txId: number,
  runtimeContext?: AIStateGuardRuntimeContext,
): AIStateTransactionStore {
  const outcome = applyAIStateOperation(prevStore.state, operation, runtimeContext);
  const nextOutcomes = [
    ...prevStore.committedOutcomes.slice(-(MAX_TRACKED_COMMITTED_OUTCOMES - 1)),
    { txId, outcome },
  ];
  return {
    state: outcome.applied ? outcome.nextState : prevStore.state,
    committedOutcomes: nextOutcomes,
  };
}
