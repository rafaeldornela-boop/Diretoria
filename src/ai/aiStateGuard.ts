import type { GameState } from '../types/game';
import { COACH_CONTACT_ID } from '../engine/presidentConversationEngine';

/**
 * Lightweight, immutable guard captured at the moment an async AI request starts.
 * Used when the response arrives to validate whether applying the AI result onto
 * the CURRENT GameState is still valid and safe.
 */
export type AIGuardDomain =
  | 'player'
  | 'staff'
  | 'technical_meeting'
  | 'president'
  | 'press_article'
  | 'press_interview_start'
  | 'press_interview_publish';

export type AIStateGuardRejectReason =
  | 'CAREER_CHANGED'
  | 'STALE_CALENDAR'
  | 'CHARACTER_UNAVAILABLE'
  | 'SESSION_STALE'
  | 'QUOTA_EXCEEDED';

export interface AIRequestStateGuard {
  domain: AIGuardDomain;
  /** Runtime career session counter (incremented on every new career or save load). */
  careerSessionId?: number;
  /** Structural career fingerprint (protects even in headless / non-React contexts). */
  worldSeed?: number;
  userClubId: string;
  userClubName: string;
  ownerName: string;
  /** Temporal anchor at request start. */
  season: number;
  round: number;
  /** Domain-specific entity anchors. */
  playerId?: string;
  playerClubId?: string | null;
  staffId?: string;
  staffPersonName?: string;
  meetingParticipants?: Array<{ staffId: string; personName: string }>;
  presidentId?: string;
  presidentName?: string;
  interviewSessionId?: string;
}

export interface AIStateGuardRuntimeContext {
  currentCareerSessionId?: number;
}

export type AIStateGuardValidationResult =
  | { valid: true }
  | {
      valid: false;
      reason: AIStateGuardRejectReason;
      message: string;
      retryable: boolean;
    };

export const COACH_STAFF_ANCHOR_ID = COACH_CONTACT_ID;

function resolveCurrentStaffPersonName(state: GameState, staffId: string): string | null {
  if (staffId === COACH_CONTACT_ID || staffId === 'coach_main') {
    return state.owner.coach?.name || null;
  }
  const staffMember = (state.owner.staff || []).find((member) => member.id === staffId);
  return staffMember?.name || null;
}

export function captureAIRequestGuard(
  state: GameState,
  domain: AIGuardDomain,
  options?: {
    careerSessionId?: number;
    playerId?: string;
    staffId?: string;
    meetingParticipantIds?: string[];
    interviewSessionId?: string;
  },
): AIRequestStateGuard {
  const userClub = state.clubs[state.userClubId];
  const guard: AIRequestStateGuard = {
    domain,
    careerSessionId: options?.careerSessionId,
    worldSeed: state.worldSeed,
    userClubId: state.userClubId,
    userClubName: userClub?.name || state.userClubId,
    ownerName: state.owner.name,
    season: state.season,
    round: state.currentRound,
  };

  if (domain === 'player' && options?.playerId) {
    const player = state.players[options.playerId];
    guard.playerId = options.playerId;
    guard.playerClubId = player ? player.clubId : null;
  }

  if (domain === 'staff' && options?.staffId) {
    guard.staffId = options.staffId;
    guard.staffPersonName = resolveCurrentStaffPersonName(state, options.staffId) || undefined;
  }

  if (domain === 'technical_meeting' && options?.meetingParticipantIds) {
    guard.meetingParticipants = options.meetingParticipantIds.map((staffId) => ({
      staffId,
      personName: resolveCurrentStaffPersonName(state, staffId) || '',
    }));
  }

  if (domain === 'president' && state.clubPresident) {
    guard.presidentId = state.clubPresident.identity.id;
    guard.presidentName = state.clubPresident.identity.name;
  }

  if (domain === 'press_interview_publish') {
    guard.interviewSessionId =
      options?.interviewSessionId || state.pressAI?.activeInterview?.id;
  }

  return guard;
}

/**
 * Validates whether an async AI result captured under `guard` can still be safely
 * applied to `currentState`.
 *
 * Allows legitimate concurrent modifications in unrelated sectors of the club
 * (finances, tactics, other players, other conversations, news feed, etc.),
 * while strictly rejecting stale calendar contexts, career switches, closed
 * sessions, and characters who left the club or were replaced.
 */
export function validateAIRequestGuard(
  currentState: GameState,
  guard: AIRequestStateGuard,
  runtimeContext?: AIStateGuardRuntimeContext,
): AIStateGuardValidationResult {
  // 1. Career switch or save load guard (highest priority)
  if (
    guard.careerSessionId !== undefined &&
    runtimeContext?.currentCareerSessionId !== undefined &&
    guard.careerSessionId !== runtimeContext.currentCareerSessionId
  ) {
    return {
      valid: false,
      reason: 'CAREER_CHANGED',
      message:
        'Uma nova carreira ou outro save foi carregado enquanto a resposta era processada. O retorno anterior foi descartado para proteger o clube atual.',
      retryable: false,
    };
  }

  const currentClubName = currentState.clubs[currentState.userClubId]?.name || currentState.userClubId;
  if (
    currentState.worldSeed !== guard.worldSeed ||
    currentState.userClubId !== guard.userClubId ||
    currentClubName !== guard.userClubName ||
    currentState.owner.name !== guard.ownerName
  ) {
    return {
      valid: false,
      reason: 'CAREER_CHANGED',
      message:
        'O clube ou a carreira ativa mudou durante o processamento desta resposta. O resultado anterior foi descartado.',
      retryable: false,
    };
  }

  // 2. Round / season progression guard
  if (currentState.season !== guard.season || currentState.currentRound !== guard.round) {
    return {
      valid: false,
      reason: 'STALE_CALENDAR',
      message:
        'A rodada ou temporada avançou enquanto a resposta era gerada. As consequências antigas não foram aplicadas; envie novamente no contexto atual.',
      retryable: true,
    };
  }

  // 3. Domain-specific character & session integrity guards
  if (guard.domain === 'player') {
    const player = guard.playerId ? currentState.players[guard.playerId] : undefined;
    if (
      !player ||
      player.careerStatus === 'retired' ||
      player.clubId !== currentState.userClubId ||
      (guard.playerClubId !== undefined && player.clubId !== guard.playerClubId)
    ) {
      return {
        valid: false,
        reason: 'CHARACTER_UNAVAILABLE',
        message:
          'Este jogador não faz mais parte do elenco atual do clube. A resposta anterior foi descartada sem alterar o estado.',
        retryable: false,
      };
    }
  }

  if (guard.domain === 'staff') {
    const currentName = guard.staffId
      ? resolveCurrentStaffPersonName(currentState, guard.staffId)
      : null;
    if (!currentName || (guard.staffPersonName && currentName !== guard.staffPersonName)) {
      return {
        valid: false,
        reason: 'CHARACTER_UNAVAILABLE',
        message:
          'Este integrante da comissão técnica não ocupa mais o cargo no clube. A resposta anterior foi descartada.',
        retryable: false,
      };
    }
  }

  if (guard.domain === 'technical_meeting') {
    const participants = guard.meetingParticipants || [];
    if (participants.length === 0) {
      return {
        valid: false,
        reason: 'CHARACTER_UNAVAILABLE',
        message: 'Nenhum profissional válido permaneceu vinculado a esta reunião técnica.',
        retryable: false,
      };
    }
    for (const p of participants) {
      const currentName = resolveCurrentStaffPersonName(currentState, p.staffId);
      if (!currentName || (p.personName && currentName !== p.personName)) {
        return {
          valid: false,
          reason: 'CHARACTER_UNAVAILABLE',
          message:
            'A composição da comissão técnica mudou durante a reunião. Convoque uma nova reunião com os profissionais atuais.',
          retryable: false,
        };
      }
    }
  }

  if (guard.domain === 'president') {
    const currentPresident = currentState.clubPresident;
    if (
      currentPresident &&
      guard.presidentId &&
      (currentPresident.identity.id !== guard.presidentId ||
        (guard.presidentName && currentPresident.identity.name !== guard.presidentName))
    ) {
      return {
        valid: false,
        reason: 'CHARACTER_UNAVAILABLE',
        message:
          'A presidência do clube mudou durante a conversa. Reabra o diálogo no gabinete atual.',
        retryable: false,
      };
    }
  }

  if (guard.domain === 'press_interview_start') {
    if (currentState.pressAI?.activeInterview?.status === 'aberta') {
      return {
        valid: false,
        reason: 'SESSION_STALE',
        message:
          'Já existe uma entrevista aberta na sala de imprensa. Conclua ou encerre a sessão ativa antes de iniciar outra.',
        retryable: false,
      };
    }
  }

  if (guard.domain === 'press_interview_publish') {
    const active = currentState.pressAI?.activeInterview;
    if (
      !active ||
      active.status !== 'aberta' ||
      (guard.interviewSessionId && active.id !== guard.interviewSessionId)
    ) {
      return {
        valid: false,
        reason: 'SESSION_STALE',
        message:
          'Esta entrevista já foi encerrada ou substituída antes da publicação. Nenhuma alteração foi aplicada.',
        retryable: false,
      };
    }
  }

  return { valid: true };
}
