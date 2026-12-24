import type {
  ActivePersonalLeave,
  ClubBehavioralSystemState,
  GameState,
  NewsArticle,
  PersonalEventPrivacyLevel,
  PersonalLeaveReason,
  PersonalLeaveRecipient,
  PersonalLeaveRequest,
  PersonalLeaveUrgency,
  Player,
} from '../types/game';
import { clamp } from './deterministicRng';
import {
  hasLeaveStarted,
  isPlayerActive,
  isPlayerUnavailableBehaviorally,
  isSeniorSquadPlayer,
  isYouthAcademyPlayer,
} from './playerEligibility';
import { isPlayerUnavailableDueToInjury } from './injuryEngine';
import { createBehavioralNewsArticle, prependNewsArticles } from './newsEngine';
import {
  getPersonalityTraits,
  deriveCoachRelationStatus,
  recordPlayerMemory,
  migrateBehavioralSystemState,
} from './playerBehaviorCore';

/**
 * Personal leave routing, requests, approvals/denials, cooldowns,
 * autonomous department handling, and leave-based unavailability queries.
 */

const MAX_LEAVE_HISTORY = 40;

export const PERSONAL_LEAVE_LABELS: Record<PersonalLeaveReason, string> = {
  casamento: 'Licença para casamento',
  nascimento_adocao: 'Licença-paternidade (nascimento/adoção)',
  saude_familiar: 'Acompanhamento de saúde familiar',
  falecimento_familiar: 'Licença por luto familiar',
  mudanca_emergencia: 'Mudança ou emergência familiar',
  motivo_pessoal_sigiloso: 'Licença por motivo pessoal',
};

export function isPlayerOnApprovedLeave(
  player: Player,
  currentRound?: number,
  currentSeason?: number,
): boolean {
  const leave = player.behavior?.personalLife.activeLeave;
  if (!leave) return false;
  if (!hasLeaveStarted(leave, currentRound, currentSeason)) return false;
  return leave.matchesRemaining > 0 || leave.trainingDaysRemaining > 0;
}

/**
 * Pure read-only check: player is currently absent from training due to approved personal leave.
 * Strictly keyed on `trainingDaysRemaining` (never conflated with `matchesRemaining`).
 */
export function isPlayerAbsentFromTrainingByLeave(
  player: Player,
  currentRound?: number,
  currentSeason?: number,
): boolean {
  const leave = player.behavior?.personalLife.activeLeave;
  if (!leave) return false;
  if (!hasLeaveStarted(leave, currentRound, currentSeason)) return false;
  return leave.trainingDaysRemaining > 0;
}

/**
 * Pure read-only check: player is currently unavailable for matches due to approved personal leave.
 * Strictly keyed on `matchesRemaining` (never conflated with `trainingDaysRemaining`).
 */
export function isPlayerUnavailableForMatchByLeave(
  player: Player,
  currentRound?: number,
  currentSeason?: number,
): boolean {
  const leave = player.behavior?.personalLife.activeLeave;
  if (!leave) return false;
  if (!hasLeaveStarted(leave, currentRound, currentSeason)) return false;
  return leave.matchesRemaining > 0;
}

/**
 * Returns the canonical non-overlapping unavailability reason for a player,
 * never conflating personal leave with medical injury or disciplinary action.
 */
export function getPlayerUnavailabilityReason(
  player: Player,
  currentRound?: number,
  currentSeason?: number,
): 'lesao' | 'licenca_pessoal' | 'afastamento_disciplinar' | null {
  if (isPlayerUnavailableDueToInjury(player)) return 'lesao';
  const leave = player.behavior?.personalLife.activeLeave;
  if (leave && leave.matchesRemaining > 0 && hasLeaveStarted(leave, currentRound, currentSeason)) {
    return 'licenca_pessoal';
  }
  if ((player.behavior?.personalLife.activeEffect?.unavailableRoundsRemaining ?? 0) > 0) {
    return 'afastamento_disciplinar';
  }
  return null;
}

/**
 * Determines who the player approaches, whether personal details are disclosed,
 * and whether the request requires direct CEO approval (respecting department autonomy).
 */
export function resolvePersonalLeaveRouting(
  player: Player,
  reason: PersonalLeaveReason,
  urgency: PersonalLeaveUrgency,
  requestedMatches: number,
): {
  recipient: PersonalLeaveRecipient;
  disclosedReason: boolean;
  requiresCEODecision: boolean;
  privacy: PersonalEventPrivacyLevel;
  playerMessage: string;
} {
  const traits = getPersonalityTraits(player);
  const trust = player.behavior?.coachRelation.trust ?? 62;
  const isYouth = player.squadLevel === 'youth';

  // Reserved or low-trust players may withhold personal details
  const disclosedReason =
    reason === 'motivo_pessoal_sigiloso'
      ? false
      : traits.sociability >= 40 || trust >= 52 || urgency === 'critica';

  const requiresCEODecision =
    requestedMatches >= 3 || urgency === 'critica' || reason === 'falecimento_familiar';

  let recipient: PersonalLeaveRecipient;
  if (isYouth && !requiresCEODecision) {
    recipient = 'diretor_base';
  } else if (requiresCEODecision || (trust >= 74 && traits.sociability >= 60)) {
    recipient = 'ceo';
  } else if (requestedMatches <= 1 && urgency !== 'alta') {
    recipient = 'treinador';
  } else {
    recipient = 'diretor_futebol';
  }

  const privacy: PersonalEventPrivacyLevel =
    !disclosedReason || reason === 'saude_familiar' || reason === 'motivo_pessoal_sigiloso'
      ? 'privado'
      : reason === 'mudanca_emergencia'
        ? 'clube'
        : 'clube';

  const reasonText = disclosedReason
    ? PERSONAL_LEAVE_LABELS[reason].toLowerCase()
    : 'um assunto pessoal que prefiro manter em reserva';
  const tonePrefix =
    trust >= 70
      ? 'Tenho total confiança no clube, por isso estou sendo transparente:'
      : traits.sociability < 44
        ? 'Com todo respeito e discrição,'
        : 'Gostaria de alinhar um pedido com o clube:';

  const playerMessage = `${tonePrefix} solicito ${requestedMatches} partida(s) de ${reasonText}.`;

  return {
    recipient,
    disclosedReason,
    requiresCEODecision,
    privacy,
    playerMessage,
  };
}

/**
 * Creates a personal leave request without applying any punishment, morale loss,
 * or contractual penalty. Prevents duplicate pending requests and overlapping leaves.
 */
export function createPersonalLeaveRequest(
  state: GameState,
  playerId: string,
  params: {
    reason: PersonalLeaveReason;
    urgency: PersonalLeaveUrgency;
    requestedMatches: number;
    requestedTrainingDays?: number;
    startRound?: number;
    recipientOverride?: PersonalLeaveRecipient;
    discloseReasonOverride?: boolean;
    privacyOverride?: PersonalEventPrivacyLevel;
  },
): {
  state: GameState;
  created: boolean;
  request?: PersonalLeaveRequest;
  error?: string;
} {
  const migrated = migrateBehavioralSystemState(state);
  const system = migrated.behaviorSystem;
  const player = migrated.players[playerId];
  const userClub = migrated.clubs[migrated.userClubId];
  if (!system || !player || !player.behavior || !userClub) {
    return { state: migrated, created: false, error: 'Atleta indisponível.' };
  }
  if (player.clubId !== userClub.id) {
    return {
      state: migrated,
      created: false,
      error: 'Apenas atletas pertencentes ao clube podem solicitar licença aqui.',
    };
  }

  if (isPlayerOnApprovedLeave(player)) {
    return { state: migrated, created: false, error: 'Atleta já possui uma licença pessoal ativa.' };
  }

  const existingPending = (system.leaveRequests || []).find(
    (r) => r.playerId === playerId && r.status === 'pendente',
  );
  if (existingPending) {
    return { state: migrated, created: false, error: 'Já existe uma solicitação de licença pendente para este atleta.' };
  }

  const requestedMatches = Math.max(1, Math.min(8, Math.round(params.requestedMatches)));
  const requestedTrainingDays = Math.max(
    1,
    Math.min(24, Math.round(params.requestedTrainingDays ?? requestedMatches * 3)),
  );
  const startRound = Math.max(
    migrated.currentRound,
    params.startRound ?? migrated.currentRound,
  );
  const routing = resolvePersonalLeaveRouting(player, params.reason, params.urgency, requestedMatches);
  const disclosedReason =
    params.discloseReasonOverride !== undefined
      ? params.discloseReasonOverride && params.reason !== 'motivo_pessoal_sigiloso'
      : routing.disclosedReason;
  const privacy: PersonalEventPrivacyLevel =
    params.privacyOverride ?? (disclosedReason ? routing.privacy : 'privado');

  const request: PersonalLeaveRequest = {
    id: `leave_${migrated.season}_${migrated.currentRound}_${playerId}_${params.reason}`,
    playerId,
    playerName: player.name,
    clubId: userClub.id,
    reason: disclosedReason ? params.reason : 'motivo_pessoal_sigiloso',
    disclosedReason,
    urgency: params.urgency,
    requestedMatches,
    requestedTrainingDays,
    requestedSeason: migrated.season,
    requestedRound: migrated.currentRound,
    startRound,
    recipient: params.recipientOverride ?? routing.recipient,
    requiresCEODecision: routing.requiresCEODecision,
    privacy,
    status: 'pendente',
    playerMessage: routing.playerMessage,
  };

  // No morale loss, trust loss, or contractual penalty for requesting leave
  const nextBehaviorSystem: ClubBehavioralSystemState = {
    ...system,
    leaveRequests: [request, ...(system.leaveRequests || [])],
  };

  return {
    state: {
      ...migrated,
      behaviorSystem: nextBehaviorSystem,
    },
    created: true,
    request,
  };
}

/**
 * Resolves a pending personal leave request: approve, negotiate duration, or refuse with justification.
 * Respects club hierarchy (requiresCEODecision requests require 'ceo'), avoids double-counting
 * overlapping absences, and publishes news strictly when justified and privacy permits.
 */
export function resolvePersonalLeaveRequest(
  state: GameState,
  requestId: string,
  decision: {
    action: 'aprovar' | 'negociar' | 'recusar';
    decidedBy: PersonalLeaveRecipient;
    approvedMatches?: number;
    approvedTrainingDays?: number;
    decisionNote?: string;
    publishNews?: boolean;
  },
): {
  state: GameState;
  resolved: boolean;
  request?: PersonalLeaveRequest;
  newsArticle?: NewsArticle;
  error?: string;
} {
  const migrated = migrateBehavioralSystemState(state);
  const system = migrated.behaviorSystem;
  const userClub = migrated.clubs[migrated.userClubId];
  if (!system || !userClub) {
    return { state: migrated, resolved: false, error: 'Sistema indisponível.' };
  }

  const req = (system.leaveRequests || []).find((r) => r.id === requestId && r.status === 'pendente');
  if (!req) {
    return { state: migrated, resolved: false, error: 'Solicitação de licença não encontrada ou já resolvida.' };
  }

  // Strict hierarchy enforcement: do not allow any role (including CEO) to decide on behalf of another department
  if (req.requiresCEODecision && decision.decidedBy !== 'ceo') {
    return {
      state: migrated,
      resolved: false,
      error: 'Esta licença exige decisão direta do CEO.',
    };
  }
  if (!req.requiresCEODecision && decision.decidedBy !== req.recipient) {
    return {
      state: migrated,
      resolved: false,
      error: `Esta solicitação rotineira compete exclusivamente ao responsável designado (${req.recipient}).`,
    };
  }

  // Refusals must be grounded/justified
  if (decision.action === 'recusar' && (!decision.decisionNote || decision.decisionNote.trim().length < 5)) {
    return {
      state: migrated,
      resolved: false,
      error: 'A recusa de licença pessoal precisa de justificativa fundamentada.',
    };
  }

  const player = migrated.players[req.playerId];
  if (!player || !player.behavior || !isPlayerActive(player) || player.clubId !== userClub.id) {
    return { state: migrated, resolved: false, error: 'Atleta indisponível ou fora do clube.' };
  }

  const remainingRequests = (system.leaveRequests || []).filter((r) => r.id !== requestId);
  const nextPlayers = { ...migrated.players };
  let newsArticle: NewsArticle | undefined;
  let updatedReq: PersonalLeaveRequest;

  if (decision.action === 'recusar') {
    const traits = getPersonalityTraits(player);
    updatedReq = {
      ...req,
      status: 'recusada',
      resolvedBy: decision.decidedBy,
      decisionNote: decision.decisionNote!.trim(),
      resolvedSeason: migrated.season,
      resolvedRound: migrated.currentRound,
    };
    const trustDelta = req.urgency === 'critica' ? -8 : traits.professionalism >= 72 ? -2 : -4;
    const nextRel = { ...player.behavior.coachRelation };
    nextRel.trust = clamp(nextRel.trust + trustDelta, 5, 100);
    const derived = deriveCoachRelationStatus(nextRel);
    nextRel.status = derived.status;
    nextRel.statusLabel = derived.statusLabel;

    let updatedPlayer: Player = {
      ...player,
      behavior: {
        ...player.behavior,
        coachRelation: nextRel,
      },
    };
    updatedPlayer = recordPlayerMemory(updatedPlayer, {
      id: `mem_leave_ref_${req.id}`,
      season: migrated.season,
      round: migrated.currentRound,
      kind: 'vida_pessoal',
      summary: `Pedido de licença pessoal recusado com justificativa (${updatedReq.decisionNote}).`,
      sentiment: req.urgency === 'critica' ? 'negativo' : 'neutro',
      impactWeight: req.urgency === 'critica' ? 7 : 4,
    });
    nextPlayers[player.id] = updatedPlayer;
  } else {
    const approvedMatches = Math.max(
      1,
      Math.min(
        8,
        Math.round(
          decision.action === 'negociar'
            ? decision.approvedMatches ?? req.requestedMatches
            : req.requestedMatches,
        ),
      ),
    );
    const approvedTrainingDays = Math.max(
      1,
      Math.min(
        24,
        Math.round(
          decision.approvedTrainingDays ?? approvedMatches * 3,
        ),
      ),
    );

    // If approved on/after the originally planned start date (including cross-season late
    // approval of a pending S1 R38 request approved in S2 R1), start immediately so the
    // leave never gets stuck waiting for an unreachable round (e.g., S2 R39).
    // Legacy saves missing requestedSeason with startRound past totalRounds also start now.
    const reqSeason = req.requestedSeason ?? migrated.season;
    const seasonLen = Math.max(1, migrated.totalRounds || 32);
    const approvedAfterPlannedStart =
      migrated.season > reqSeason ||
      (migrated.season === reqSeason && migrated.currentRound >= req.startRound) ||
      (req.requestedSeason === undefined && req.startRound > seasonLen);
    const startedSeason = approvedAfterPlannedStart ? migrated.season : reqSeason;
    const startedRound = approvedAfterPlannedStart ? migrated.currentRound : req.startRound;

    // Do NOT subtract activeInjury.roundsRemaining upfront.
    // advanceBehavioralRound applies a single unified rule: leave is paused while medically injured
    // (whether the injury started before or after approval) and resumes once cleared.
    const activeLeave: ActivePersonalLeave = {
      requestId: req.id,
      reason: req.reason,
      label: PERSONAL_LEAVE_LABELS[req.reason],
      privacy: req.privacy,
      startedSeason,
      startedRound,
      matchesRemaining: approvedMatches,
      trainingDaysRemaining: approvedTrainingDays,
      totalMatchesApproved: approvedMatches,
    };

    updatedReq = {
      ...req,
      status: decision.action === 'negociar' ? 'negociada' : 'aprovada',
      approvedMatches,
      approvedTrainingDays,
      endRound: req.startRound + approvedMatches - 1,
      resolvedBy: decision.decidedBy,
      decisionNote: decision.decisionNote?.trim(),
      resolvedSeason: migrated.season,
      resolvedRound: migrated.currentRound,
    };

    const nextRel = { ...player.behavior.coachRelation };
    nextRel.trust = clamp(nextRel.trust + (decision.action === 'aprovar' ? 3 : 1), 5, 100);
    const derived = deriveCoachRelationStatus(nextRel);
    nextRel.status = derived.status;
    nextRel.statusLabel = derived.statusLabel;

    let updatedPlayer: Player = {
      ...player,
      morale: clamp(player.morale + 2, 18, 99),
      behavior: {
        ...player.behavior,
        coachRelation: nextRel,
        personalLife: {
          ...player.behavior.personalLife,
          activeLeave,
        },
        currentSituationTag: activeLeave.label,
      },
    };
    updatedPlayer = recordPlayerMemory(updatedPlayer, {
      id: `mem_leave_app_${req.id}`,
      season: migrated.season,
      round: migrated.currentRound,
      kind: 'vida_pessoal',
      summary:
        decision.action === 'negociar'
          ? `Clube negociou licença pessoal (${approvedMatches} partida(s)).`
          : `Clube aprovou licença pessoal (${approvedMatches} partida(s)).`,
      sentiment: 'positivo',
      impactWeight: 6,
    });
    nextPlayers[player.id] = updatedPlayer;

    // Publish news ONLY when justified, disclosed, and privacy permits (never for private/undisclosed reasons)
    const canPublish =
      Boolean(decision.publishNews || req.privacy === 'publico') &&
      req.disclosedReason &&
      req.privacy !== 'privado' &&
      req.reason !== 'motivo_pessoal_sigiloso' &&
      req.reason !== 'saude_familiar';

    if (canPublish) {
      newsArticle = createBehavioralNewsArticle({
        id: `news_leave_${req.id}`,
        season: migrated.season,
        round: migrated.currentRound,
        category: 'diretoria',
        headline: `${userClub.shortName} libera ${player.name} em licença pessoal (${approvedMatches} ${approvedMatches === 1 ? 'partida' : 'partidas'})`,
        summary: `A diretoria autorizou a liberação temporária de ${player.name} por ${PERSONAL_LEAVE_LABELS[req.reason].toLowerCase()}, respeitando o período acordado.`,
        relatedClubId: userClub.id,
        relatedPlayerId: player.id,
        privacy: req.privacy === 'publico' ? 'publico' : 'imprensa',
        verificationStatus: 'fato_confirmado',
      });
    }
  }

  const nextNewsFeed = newsArticle
    ? prependNewsArticles(migrated.newsFeed, [newsArticle])
    : migrated.newsFeed;
  const nextBehaviorSystem: ClubBehavioralSystemState = {
    ...system,
    leaveRequests: remainingRequests,
    leaveHistory: [updatedReq, ...(system.leaveHistory || [])].slice(0, MAX_LEAVE_HISTORY),
    processedEventIds: newsArticle
      ? Array.from(new Set([...system.processedEventIds, newsArticle.id])).slice(-80)
      : system.processedEventIds,
  };

  return {
    state: {
      ...migrated,
      players: nextPlayers,
      newsFeed: nextNewsFeed,
      behaviorSystem: nextBehaviorSystem,
    },
    resolved: true,
    request: updatedReq,
    newsArticle,
  };
}

/**
 * Checks whether the competent club authority exists and is not vacant,
 * reusing `owner.coach`, `owner.staff`, `owner.sportingDirector`, and `owner.vacantStaffRoles`.
 */
export function isLeaveDepartmentAvailable(
  state: GameState,
  recipient: PersonalLeaveRecipient,
): boolean {
  if (recipient === 'ceo') return true;
  const owner = state.owner;
  const vacantSet = new Set(owner.vacantStaffRoles || []);
  const staff = Array.isArray(owner.staff) ? owner.staff : [];

  if (recipient === 'treinador') {
    return Boolean(owner.coach && owner.coach.name?.trim());
  }
  if (recipient === 'diretor_futebol') {
    if (vacantSet.has('Diretor de Futebol')) return false;
    return (
      staff.some((s) => s.role === 'Diretor de Futebol' || s.id === 'staff_director') ||
      Boolean(owner.sportingDirector?.name?.trim())
    );
  }
  if (recipient === 'diretor_base') {
    if (vacantSet.has('Diretor de Base')) return false;
    return staff.some((s) => s.role === 'Diretor de Base' || s.id === 'staff_youth_director');
  }
  return false;
}

/**
 * Computes rounds elapsed between two (season, round) points across season rollovers,
 * supporting variable calendar lengths (e.g., 32- and 38-round seasons).
 */
export function roundsElapsedAcrossSeasons(
  prevSeason: number,
  prevRound: number,
  curSeason: number,
  curRound: number,
  seasonLength: number,
): number {
  if (curSeason < prevSeason) return 0;
  if (curSeason === prevSeason) return Math.max(0, curRound - prevRound);
  const safeLen = Math.max(1, seasonLength);
  const fullSeasonsBetween = curSeason - prevSeason - 1;
  const remainingInPrev = Math.max(0, safeLen - prevRound);
  return Math.max(0, fullSeasonsBetween * safeLen + remainingInPrev + curRound);
}

export const SPONTANEOUS_LEAVE_COOLDOWN_ROUNDS = 12;

/**
 * Returns true if the player already has a pending/recent personal leave request
 * within the continuous 12-round cooldown (preserved across season boundaries).
 */
export function isPlayerOnLeaveRequestCooldown(
  state: GameState,
  playerId: string,
  currentRound: number = state.currentRound,
  extraRequests: PersonalLeaveRequest[] = [],
): boolean {
  const sys = state.behaviorSystem;
  const allRequests = [
    ...extraRequests,
    ...(sys?.leaveRequests || []),
    ...(sys?.leaveHistory || []),
  ];
  const seasonLen = Math.max(1, state.totalRounds || 38);
  return allRequests.some((lr) => {
    if (lr.playerId !== playerId) return false;
    const reqSeason = lr.requestedSeason ?? state.season;
    const reqRound = lr.requestedRound ?? 1;
    const elapsed = roundsElapsedAcrossSeasons(
      reqSeason,
      reqRound,
      state.season,
      currentRound,
      seasonLen,
    );
    return elapsed < SPONTANEOUS_LEAVE_COOLDOWN_ROUNDS;
  });
}

/**
 * Autonomously evaluates and resolves routine department-owned personal leave requests
 * using the true responsible authority (`decidedBy: req.recipient`).
 * If the designated department authority is vacant/unavailable, escalates the request
 * to the CEO instead of leaving it stuck pending indefinitely.
 * Requests with `requiresCEODecision === true` or `recipient === 'ceo'` are never touched.
 */
export function processAutonomousDepartmentLeaveRequests(
  state: GameState,
  currentRound: number = state.currentRound,
  skipMigration: boolean = false,
): GameState {
  const migrated = skipMigration ? state : migrateBehavioralSystemState(state);
  const system = migrated.behaviorSystem;
  if (!system) return migrated;

  const pendingRoutine = (system.leaveRequests || []).filter(
    (r) => r.status === 'pendente' && !r.requiresCEODecision && r.recipient !== 'ceo',
  );
  if (pendingRoutine.length === 0) return migrated;

  let working: GameState = migrated;
  const userClubId = working.userClubId;

  for (const req of pendingRoutine) {
    // Re-read current pending item in case prior iterations mutated state
    const currentReq = (working.behaviorSystem?.leaveRequests || []).find(
      (r) => r.id === req.id && r.status === 'pendente',
    );
    if (!currentReq || currentReq.requiresCEODecision || currentReq.recipient === 'ceo') {
      continue;
    }
    const reqPlayer = working.players[currentReq.playerId];
    if (!reqPlayer || !isPlayerActive(reqPlayer) || reqPlayer.clubId !== userClubId) {
      working = {
        ...working,
        behaviorSystem: {
          ...working.behaviorSystem!,
          leaveRequests: (working.behaviorSystem?.leaveRequests || []).filter(
            (r) => r.id !== currentReq.id,
          ),
        },
      };
      continue;
    }

    // Fallback when department authority is missing/vacant: escalate to CEO
    if (!isLeaveDepartmentAvailable(working, currentReq.recipient)) {
      const updatedRequests = (working.behaviorSystem?.leaveRequests || []).map((r) =>
        r.id === currentReq.id
          ? {
              ...r,
              recipient: 'ceo' as const,
              requiresCEODecision: true,
              decisionNote: `Encaminhado ao CEO por ausência de responsável disponível (${currentReq.recipient}).`,
            }
          : r,
      );
      working = {
        ...working,
        behaviorSystem: {
          ...working.behaviorSystem!,
          leaveRequests: updatedRequests,
        },
      };
      continue;
    }

    const isYouthPool = currentReq.recipient === 'diretor_base';
    const eligibleCount = Object.values(working.players).filter(
      (p) =>
        p.clubId === userClubId &&
        (isYouthPool ? isYouthAcademyPlayer(p) : isSeniorSquadPlayer(p)) &&
        !isPlayerUnavailableDueToInjury(p) &&
        !isPlayerUnavailableBehaviorally(p, currentRound, working.season),
    ).length;

    let action: 'aprovar' | 'negociar' | 'recusar' = 'aprovar';
    let approvedMatches: number | undefined;
    let decisionNote = 'Aprovado pelo departamento responsável após avaliação do pedido pessoal.';

    if (
      currentReq.reason === 'casamento' ||
      currentReq.reason === 'nascimento_adocao' ||
      currentReq.urgency === 'alta'
    ) {
      action = 'aprovar';
      decisionNote = `Aprovado por ${currentReq.recipient} considerando a natureza e urgência do pedido pessoal.`;
    } else if (currentReq.requestedMatches >= 2 && currentReq.urgency === 'baixa') {
      action = 'negociar';
      approvedMatches = 1;
      decisionNote = `Duração ajustada por ${currentReq.recipient} para 1 partida, conciliando o pedido com o calendário.`;
    } else if (currentReq.urgency === 'baixa' && eligibleCount < 13) {
      action = 'recusar';
      decisionNote = `Recusado temporariamente por ${currentReq.recipient} devido ao elenco reduzido disponível nesta rodada.`;
    }

    const result = resolvePersonalLeaveRequest(working, currentReq.id, {
      action,
      decidedBy: currentReq.recipient,
      approvedMatches,
      decisionNote,
    });
    if (result.resolved) {
      working = result.state;
    }
  }

  return working;
}
