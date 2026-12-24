import type {
  AgentOutreachItem,
  AgentOutreachKind,
  ChainedDialogueSession,
  ClubBehavioralSystemState,
  GameState,
  NegotiationSystemState,
  NewsArticle,
  Player,
  PlayerAgent,
  RelationshipRecord,
} from '../types/game';
import { clamp, createSeededRng } from './deterministicRng';
import { getEligibleLoanDestinations } from './loanEligibility';
import {
  getAgentForPlayer,
  isPlayerRefusingRenewalDueToPromise,
  validateNegotiationEligibility,
} from './negotiationEngine';
import { createBehavioralNewsArticle } from './newsEngine';
import { getBehavioralRenewalModifiers, MAX_AGENT_OUTREACHES } from './playerBehaviorCore';
import { isPlayerActive, isSeniorSquadPlayer } from './playerEligibility';
import { roundsElapsedAcrossSeasons } from './playerPersonalLeaveEngine';
import { canExecuteMarketOperation } from './transferWindowRules';

/**
 * Cohesive agent relationship & spontaneous outreach engine (Etapa 7).
 * Reuses existing PlayerAgent, RelationshipRecord, AgentOutreachItem, and
 * negotiationEngine data without creating parallel negotiation or finance engines.
 *
 * Strict governance: agents can NEVER execute transfers, loans, or contract
 * renewals unilaterally. All official deals remain inside negotiationEngine.ts.
 */

export const MAX_AGENT_OUTREACH_COOLDOWN_ENTRIES = 120;
export const MAX_IGNORED_OUTREACH_IDS = 60;
export const MAX_RETAINED_OUTREACHES = 10;

export const AGENT_OUTREACH_COOLDOWN_ROUNDS: Record<AgentOutreachKind, number> = {
  apresentar_jogador: 7,
  questionar_situacao: 6,
  sugerir_transferencia: 8,
  sondar_renovacao: 10,
  interesse_mercado: 8,
  alerta_insatisfacao: 6,
  reacao_negociacao: 5,
  convite_social: 9,
};

export type AgentArchetypeId =
  | 'conciliador'
  | 'comercial_agressivo'
  | 'gestor_carreira'
  | 'pragmatico';

export interface DerivedAgentProfile {
  archetype: AgentArchetypeId;
  archetypeLabel: string;
  credibility: number; // 0-100 internal
  credibilityLabel: 'Alta credibilidade' | 'Credibilidade moderada' | 'Tendência a exagerar sondagens';
  commercialAggressiveness: 'Alta' | 'Moderada' | 'Baixa';
  preferredMarkets: string[];
  negotiationSummary: string;
  /** Multiplier for how strongly the agent reacts to hard refusal or broken promises. */
  frictionSensitivity: number;
  /** Multiplier for how strongly the agent values respectful dialogue and transparency. */
  trustGainSensitivity: number;
}

/**
 * Derives a rich, deterministic behavioral profile directly from the existing PlayerAgent record.
 * Works seamlessly on legacy saves without requiring stored extra fields.
 */
export function deriveAgentProfile(agent: PlayerAgent): DerivedAgentProfile {
  const aggressiveFee = agent.feeAppetite >= 0.115;
  const lowLoyalty = agent.loyaltyBias < 52;
  const highLoyalty = agent.loyaltyBias >= 72;
  const highCareer = agent.careerFocus >= 74;

  const baseCredibility =
    agent.credibility ??
    clamp(
      Math.round(
        52 +
          (agent.loyaltyBias - 55) * 0.45 +
          (agent.careerFocus - 60) * 0.25 -
          (agent.feeAppetite - 0.09) * 260,
      ),
      28,
      94,
    );

  const preferredMarkets =
    agent.preferredMarkets && agent.preferredMarkets.length > 0
      ? agent.preferredMarkets
      : /europa|rhein/i.test(agent.agencyName)
        ? ['Europa', 'Brasil']
        : /cono sur/i.test(agent.agencyName)
          ? ['América do Sul', 'Brasil']
          : /afristar/i.test(agent.agencyName)
            ? ['Mercado Internacional', 'Europa']
            : highCareer && agent.feeAppetite >= 0.1
              ? ['Brasil', 'Europa']
              : ['Brasil', 'América do Sul'];

  let archetype: AgentArchetypeId;
  let archetypeLabel: string;
  let negotiationSummary: string;
  let frictionSensitivity: number;
  let trustGainSensitivity: number;

  if (aggressiveFee || (lowLoyalty && agent.patience <= 3)) {
    archetype = 'comercial_agressivo';
    archetypeLabel = 'Comercial agressivo';
    negotiationSummary =
      'Pressiona por valorização financeira e usa concorrência de mercado como alavanca.';
    frictionSensitivity = 1.3;
    trustGainSensitivity = 0.85;
  } else if (highLoyalty && agent.patience >= 4) {
    archetype = 'conciliador';
    archetypeLabel = 'Conciliador e parceiro';
    negotiationSummary =
      'Valoriza transparência, estabilidade e bom relacionamento de longo prazo com clubes confiáveis.';
    frictionSensitivity = 0.78;
    trustGainSensitivity = 1.2;
  } else if (highCareer) {
    archetype = 'gestor_carreira';
    archetypeLabel = 'Focado em projeto esportivo';
    negotiationSummary =
      'Prioriza minutos, visibilidade técnica e progressão de carreira acima de ganhos imediatos.';
    frictionSensitivity = 1.05;
    trustGainSensitivity = 1.1;
  } else {
    archetype = 'pragmatico';
    archetypeLabel = 'Pragmático de mercado';
    negotiationSummary =
      'Busca equilíbrio objetivo entre pacote financeiro, segurança contratual e espaço em campo.';
    frictionSensitivity = 1.0;
    trustGainSensitivity = 1.0;
  }

  const credibilityLabel: DerivedAgentProfile['credibilityLabel'] =
    baseCredibility >= 74
      ? 'Alta credibilidade'
      : baseCredibility >= 52
        ? 'Credibilidade moderada'
        : 'Tendência a exagerar sondagens';

  const commercialAggressiveness: DerivedAgentProfile['commercialAggressiveness'] = aggressiveFee
    ? 'Alta'
    : agent.feeAppetite <= 0.08
      ? 'Baixa'
      : 'Moderada';

  return {
    archetype,
    archetypeLabel,
    credibility: baseCredibility,
    credibilityLabel,
    commercialAggressiveness,
    preferredMarkets,
    negotiationSummary,
    frictionSensitivity,
    trustGainSensitivity,
  };
}

export function makeAgentOutreachCooldownKey(
  agentId: string,
  kind: AgentOutreachKind,
  playerId?: string,
): string {
  return playerId ? `${agentId}:${kind}:${playerId}` : `${agentId}:${kind}`;
}

export function isAgentOutreachOnCooldown(
  cooldowns: Record<string, { season: number; round: number }> | undefined,
  cooldownKey: string,
  currentSeason: number,
  currentRound: number,
  minRounds: number,
  seasonLength = 38,
): boolean {
  if (!cooldowns) return false;
  const last = cooldowns[cooldownKey];
  if (!last) return false;
  const elapsed = roundsElapsedAcrossSeasons(
    last.season,
    last.round,
    currentSeason,
    currentRound,
    seasonLength,
  );
  return elapsed >= 0 && elapsed < minRounds;
}

export function recordAgentOutreachCooldown(
  cooldowns: Record<string, { season: number; round: number }> | undefined,
  cooldownKey: string,
  season: number,
  round: number,
): Record<string, { season: number; round: number }> {
  const next: Record<string, { season: number; round: number }> = {
    ...(cooldowns || {}),
    [cooldownKey]: { season, round },
  };
  const keys = Object.keys(next);
  if (keys.length <= MAX_AGENT_OUTREACH_COOLDOWN_ENTRIES) return next;
  keys.sort((a, b) => {
    const ea = next[a];
    const eb = next[b];
    if (ea.season !== eb.season) return ea.season - eb.season;
    return ea.round - eb.round;
  });
  const trimmed: Record<string, { season: number; round: number }> = {};
  for (const key of keys.slice(keys.length - MAX_AGENT_OUTREACH_COOLDOWN_ENTRIES)) {
    trimmed[key] = next[key];
  }
  return trimmed;
}

export function pruneAgentOutreachCooldowns(
  cooldowns: Record<string, { season: number; round: number }> | undefined,
  validAgentIds: Set<string>,
  validPlayerIds: Set<string>,
  currentSeason: number,
): Record<string, { season: number; round: number }> {
  if (!cooldowns) return {};
  const pruned: Record<string, { season: number; round: number }> = {};
  for (const [key, stamp] of Object.entries(cooldowns)) {
    const [agentId, , playerId] = key.split(':');
    if (!validAgentIds.has(agentId)) continue;
    if (playerId && !validPlayerIds.has(playerId)) continue;
    if (currentSeason - stamp.season > 2) continue;
    pruned[key] = stamp;
  }
  return pruned;
}

/**
 * Checks whether an existing agent outreach is still contextually valid
 * before opening or resolving a conversation.
 */
export function isAgentOutreachStillValid(
  state: GameState,
  outreach: AgentOutreachItem,
  options?: { ignoreExpiration?: boolean },
): { valid: boolean; reason?: string } {
  if (outreach.status === 'respondida') {
    return { valid: false, reason: 'Este contato do empresário já foi respondido.' };
  }
  if (outreach.status === 'expirada') {
    return { valid: false, reason: 'O prazo deste contato já expirou.' };
  }
  const isExpired =
    state.season > outreach.season ||
    (state.season === outreach.season && state.currentRound > outreach.expiresRound);
  if (!options?.ignoreExpiration && isExpired) {
    return { valid: false, reason: 'O prazo deste contato já expirou.' };
  }

  const agent = state.negotiations?.agents?.[outreach.agentId];
  if (!agent) {
    return { valid: false, reason: 'O empresário não está mais ativo no mercado.' };
  }

  if (outreach.playerId) {
    const player = state.players[outreach.playerId];
    const userClub = state.clubs[state.userClubId];
    if (!player || !isPlayerActive(player)) {
      return { valid: false, reason: 'O atleta mencionado não está mais ativo no mercado.' };
    }

    if (outreach.kind === 'apresentar_jogador') {
      if (player.clubId === userClub.id) {
        return { valid: false, reason: 'O atleta já faz parte do elenco do clube.' };
      }
    } else if (
      outreach.kind === 'questionar_situacao' ||
      outreach.kind === 'sugerir_transferencia' ||
      outreach.kind === 'sondar_renovacao' ||
      outreach.kind === 'interesse_mercado' ||
      outreach.kind === 'alerta_insatisfacao'
    ) {
      if (player.clubId !== userClub.id) {
        return { valid: false, reason: 'O atleta já não pertence mais ao elenco do clube.' };
      }
      if (player.activeLoan && player.activeLoan.originClubId === userClub.id) {
        return { valid: false, reason: 'O atleta está emprestado no momento.' };
      }
      if (outreach.kind === 'sondar_renovacao' && player.contractYears >= 3) {
        return { valid: false, reason: 'O contrato do atleta já foi estendido.' };
      }
      if (outreach.kind === 'sugerir_transferencia' && player.isTransferListed) {
        return { valid: false, reason: 'O atleta já está listado para transferência.' };
      }
    }
  }

  return { valid: true };
}

/**
 * Checks if there is already an incompatible active official negotiation session for a player.
 */
export function hasActiveOfficialNegotiation(
  state: GameState,
  playerId: string | undefined,
): boolean {
  if (!playerId) return false;
  const session = state.negotiations?.sessions?.[playerId];
  return Boolean(session && (session.stage === 'clube' || session.stage === 'pessoal'));
}

export type SuggestedNegotiationActionKind =
  | 'external_transfer'
  | 'outgoing_loan'
  | 'internal_renewal'
  | 'internal_market_talk';

export interface SuggestedNegotiationAction {
  kind: SuggestedNegotiationActionKind;
  playerId: string;
  playerName: string;
  mode: 'transfer' | 'loan' | 'renewal';
  label: string;
  resuming?: boolean;
}

/**
 * Pure resolver that maps a concluded chained dialogue's suggested negotiation
 * onto the exact existing official mechanism compatible with the player's
 * current club link, contract state, loan status, and transfer window.
 * Never mutates state or executes any deal.
 */
export function resolveSuggestedNegotiationAction(
  state: GameState,
  session: ChainedDialogueSession | null | undefined,
): SuggestedNegotiationAction | null {
  if (!session?.suggestedNegotiationPlayerId || !session.suggestedNegotiationMode) {
    return null;
  }

  const player = state.players[session.suggestedNegotiationPlayerId];
  const userClub = state.clubs[state.userClubId];
  if (!player || !userClub || !isPlayerActive(player)) {
    return null;
  }

  const mode = session.suggestedNegotiationMode;
  const isOwnPlayer = player.clubId === userClub.id;

  if (mode === 'transfer') {
    if (!isOwnPlayer) {
      if (!validateNegotiationEligibility(state, player.id).ok) {
        return null;
      }
      const resuming = hasActiveOfficialNegotiation(state, player.id);
      return {
        kind: 'external_transfer',
        playerId: player.id,
        playerName: player.name,
        mode: 'transfer',
        label: resuming ? 'Retomar Negociação Oficial' : `Abrir Mesa Oficial · ${player.name}`,
        resuming,
      };
    }

    if (!isSeniorSquadPlayer(player) || player.activeLoan || player.isTransferListed) {
      return null;
    }
    return {
      kind: 'internal_market_talk',
      playerId: player.id,
      playerName: player.name,
      mode: 'transfer',
      label: `Definir Situação no Mercado · ${player.name}`,
    };
  }

  if (mode === 'loan') {
    if (!isOwnPlayer || !isSeniorSquadPlayer(player) || player.activeLoan) {
      return null;
    }
    if (!canExecuteMarketOperation(state, 'loan').allowed) {
      return null;
    }
    if (getEligibleLoanDestinations(state, player.id).length === 0) {
      return null;
    }
    return {
      kind: 'outgoing_loan',
      playerId: player.id,
      playerName: player.name,
      mode: 'loan',
      label: `Abrir Empréstimo · ${player.name}`,
    };
  }

  // mode === 'renewal'
  if (!isOwnPlayer || !isSeniorSquadPlayer(player) || player.activeLoan) {
    return null;
  }
  if (player.contractYears >= 3) {
    return null;
  }
  if (!canExecuteMarketOperation(state, 'renewal').allowed) {
    return null;
  }
  const promiseCheck = isPlayerRefusingRenewalDueToPromise(state, player.id);
  const behavioralRenewal = getBehavioralRenewalModifiers(state, player.id);
  if (promiseCheck.refusing || behavioralRenewal.refusingRenewal) {
    return null;
  }
  return {
    kind: 'internal_renewal',
    playerId: player.id,
    playerName: player.name,
    mode: 'renewal',
    label: `Abrir Renovação Oficial · ${player.name}`,
  };
}

/**
 * Applies a moderate, calibrated relationship wear when an agent outreach expires unanswered.
 */
export function computeIgnoredOutreachOutcome(
  relation: RelationshipRecord | undefined,
  agent: PlayerAgent,
  outreach: AgentOutreachItem,
  season: number,
  round: number,
): RelationshipRecord {
  const profile = deriveAgentProfile(agent);
  const isUrgent =
    outreach.kind === 'alerta_insatisfacao' ||
    outreach.kind === 'sugerir_transferencia' ||
    outreach.kind === 'sondar_renovacao' ||
    outreach.kind === 'interesse_mercado';
  const baseDrop = isUrgent ? 4 : 2;
  const drop = Math.max(1, Math.round(baseDrop * profile.frictionSensitivity));
  const prevScore = relation?.score ?? 55;

  return {
    entityId: agent.id,
    entityType: 'agent',
    score: clamp(prevScore - drop, 10, 100),
    completedDeals: relation?.completedDeals ?? 0,
    failedNegotiations: relation?.failedNegotiations ?? 0,
    rejectedOffers: relation?.rejectedOffers ?? 0,
    promisesKept: relation?.promisesKept ?? 0,
    promisesBroken: relation?.promisesBroken ?? 0,
    rivalryLevel: relation?.rivalryLevel ?? 0,
    lastInteractionSeason: season,
    lastInteractionRound: round,
    recentNote: `Contato sem resposta (${outreach.headline}).`,
  };
}

export interface AgentOutreachEvaluationResult {
  outreaches: AgentOutreachItem[];
  newsArticles: NewsArticle[];
  cooldownUpdates: Record<string, { season: number; round: number }>;
  evaluatedKey: string;
}

/**
 * Generates contextual, personality-driven spontaneous agent outreaches with
 * cooldowns, deduplication, and bounded cadence.
 *
 * Never creates empty/random contacts without a real sporting, contractual, or relationship reason.
 */
export function evaluateAgentOutreachesForRound(params: {
  state: GameState;
  system: ClubBehavioralSystemState;
  negotiations: NegotiationSystemState;
  players: Record<string, Player>;
  userClubId: string;
  completedRound: number;
  existingPendingOutreaches: AgentOutreachItem[];
}): AgentOutreachEvaluationResult {
  const {
    state,
    system,
    negotiations,
    players,
    userClubId,
    completedRound,
    existingPendingOutreaches,
  } = params;

  const evaluatedKey = `ag_s${state.season}_r${completedRound}`;
  if (system.agentOutreachLastEvaluatedKey === evaluatedKey || completedRound < 2) {
    return { outreaches: [], newsArticles: [], cooldownUpdates: {}, evaluatedKey };
  }

  const userClub = state.clubs[userClubId];
  if (!userClub) {
    return { outreaches: [], newsArticles: [], cooldownUpdates: {}, evaluatedKey };
  }

  const pendingSlots = MAX_AGENT_OUTREACHES - existingPendingOutreaches.length;
  if (pendingSlots <= 0) {
    return { outreaches: [], newsArticles: [], cooldownUpdates: {}, evaluatedKey };
  }

  // Global cadence guard: keep spontaneous agent contacts meaningful (at most every 2-3 rounds)
  const lastRound = system.lastAgentOutreachRound;
  if (lastRound > 0 && completedRound >= lastRound && completedRound - lastRound < 3) {
    return { outreaches: [], newsArticles: [], cooldownUpdates: {}, evaluatedKey };
  }

  const cooldowns = system.agentOutreachCooldowns || {};
  const seasonLen = state.totalRounds || 38;
  const rng = createSeededRng(
    `ag_out_${state.worldSeed || 1}_s${state.season}_r${completedRound}`,
  );
  const openAgentIds = new Set(existingPendingOutreaches.map((o) => o.agentId));
  const openPlayerIds = new Set(
    existingPendingOutreaches.map((o) => o.playerId).filter((id): id is string => Boolean(id)),
  );

  const userSeniors = Object.values(players)
    .filter(
      (p) =>
        p.clubId === userClubId &&
        isSeniorSquadPlayer(p) &&
        isPlayerActive(p) &&
        !p.activeLoan,
    )
    .sort((a, b) => a.id.localeCompare(b.id));

  const otherClubs = Object.values(state.clubs)
    .filter((c) => c.id !== userClubId && c.reputation >= Math.max(55, userClub.reputation - 10))
    .sort((a, b) => a.id.localeCompare(b.id));

  interface CandidateOutreach {
    score: number;
    item: AgentOutreachItem;
    cooldownKey: string;
    publishNews: boolean;
  }

  const candidates: CandidateOutreach[] = [];
  const canTry = (agentId: string, kind: AgentOutreachKind, playerId?: string) => {
    const key = makeAgentOutreachCooldownKey(agentId, kind, playerId);
    if (
      isAgentOutreachOnCooldown(
        cooldowns,
        key,
        state.season,
        completedRound,
        AGENT_OUTREACH_COOLDOWN_ROUNDS[kind],
        seasonLen,
      )
    ) {
      return null;
    }
    return key;
  };

  // 1. Club-client contextual outreaches (dissatisfaction, renewal, market interest, transfer suggestion)
  for (const player of userSeniors) {
    const resolvedAgent = getAgentForPlayer({ ...state, negotiations }, player);
    const agent = negotiations.agents[resolvedAgent.id];
    if (!agent || openAgentIds.has(agent.id) || openPlayerIds.has(player.id)) continue;
    // Skip players already inside an active official negotiation session
    if (hasActiveOfficialNegotiation(state, player.id)) continue;

    const profile = deriveAgentProfile(agent);
    const agRel = negotiations.agentRelations?.[agent.id];
    const agScore = agRel?.score ?? 55;
    const beh = player.behavior;
    const rel = beh?.coachRelation;
    const benchRounds = rel?.consecutiveBenchRounds ?? 0;
    const hasBrokenPromise =
      Boolean(beh?.activePromises.some((pr) => pr.status === 'quebrada')) ||
      Boolean(beh?.memories.some((m) => m.kind === 'promessa_quebrada'));
    const starterSet = new Set(userClub.tactics.starterIds);
    const isStarter = starterSet.has(player.id);

    // A) Alerta de insatisfação / promessa quebrada
    if (
      hasBrokenPromise ||
      rel?.status === 'frustrado' ||
      rel?.status === 'rompido' ||
      (benchRounds >= 4 && !isStarter)
    ) {
      const kind: AgentOutreachKind =
        profile.archetype === 'comercial_agressivo' && !player.isTransferListed
          ? 'sugerir_transferencia'
          : rel?.status === 'frustrado' || rel?.status === 'rompido' || hasBrokenPromise
            ? 'alerta_insatisfacao'
            : 'questionar_situacao';
      const cdKey = canTry(agent.id, kind, player.id);
      if (cdKey) {
        candidates.push({
          score:
            0.5 +
            (hasBrokenPromise ? 0.25 : 0) +
            (rel?.status === 'rompido' ? 0.2 : rel?.status === 'frustrado' ? 0.14 : 0.05) +
            (profile.archetype === 'comercial_agressivo' ? 0.1 : 0),
          cooldownKey: cdKey,
          publishNews: kind === 'sugerir_transferencia' || hasBrokenPromise,
          item: {
            id: `ag_out_${state.season}_${completedRound}_${kind}_${agent.id}_${player.id}`,
            agentId: agent.id,
            agentName: agent.name,
            agencyName: agent.agencyName,
            kind,
            playerId: player.id,
            playerName: player.name,
            headline:
              kind === 'sugerir_transferencia'
                ? `${agent.name} sugere avaliar saída de ${player.name}`
                : kind === 'alerta_insatisfacao'
                  ? `${agent.name} alerta sobre desgaste de ${player.name}`
                  : `${agent.name} questiona utilização de ${player.name}`,
            summary:
              kind === 'sugerir_transferencia'
                ? `${agent.name} (${agent.agencyName}) procurou a diretoria afirmando que o mercado monitora ${player.name} e pediu abertura para negociar uma transferência.`
                : kind === 'alerta_insatisfacao'
                  ? `O representante de ${player.name} sinalizou desconforto do atleta com o cenário atual${hasBrokenPromise ? ' e com compromissos anteriores não cumpridos' : ''}.`
                  : `${agent.name} (${agent.agencyName}) pediu esclarecimentos sobre o plano esportivo para ${player.name} após sequência com poucos minutos.`,
            contextNote: hasBrokenPromise
              ? 'Histórico recente de promessa não cumprida com o atleta.'
              : `Sequência sem espaço regular para ${player.name}.`,
            desiredOutcome:
              kind === 'sugerir_transferencia'
                ? 'Avaliar abertura de mercado ou apresentar plano claro de permanência.'
                : 'Explicar o planejamento do clube e recuperar confiança do representado.',
            credibilityHint: profile.credibilityLabel,
            cooldownKey: cdKey,
            season: state.season,
            round: completedRound,
            expiresRound: state.currentRound + 3,
            status: 'pendente',
          },
        });
      }
    }

    // B) Sondagem de renovação (contrato curto + jogador importante ou bom relacionamento)
    if (
      player.contractYears <= 1 &&
      !player.isTransferListed &&
      (isStarter || player.overall >= userClub.reputation - 4)
    ) {
      const cdKey = canTry(agent.id, 'sondar_renovacao', player.id);
      if (cdKey) {
        candidates.push({
          score:
            0.46 +
            (isStarter ? 0.16 : 0) +
            (profile.archetype === 'conciliador' ? 0.1 : 0) +
            (agScore >= 65 ? 0.08 : 0) +
            (completedRound >= Math.floor(seasonLen * 0.45) ? 0.12 : 0),
          cooldownKey: cdKey,
          publishNews: false,
          item: {
            id: `ag_out_${state.season}_${completedRound}_sondar_renovacao_${agent.id}_${player.id}`,
            agentId: agent.id,
            agentName: agent.name,
            agencyName: agent.agencyName,
            kind: 'sondar_renovacao',
            playerId: player.id,
            playerName: player.name,
            headline: `${agent.name} sonda renovação de ${player.name}`,
            summary: `Com o vínculo de ${player.name} entrando na reta final, ${agent.name} (${agent.agencyName}) procurou o CEO para saber se há interesse em abrir negociação de renovação.`,
            contextNote: `Último ano de contrato de ${player.name} no ${userClub.shortName}.`,
            desiredOutcome: 'Definir se o clube quer iniciar negociação contratual oficial ou aguardar a janela.',
            credibilityHint: profile.credibilityLabel,
            cooldownKey: cdKey,
            season: state.season,
            round: completedRound,
            expiresRound: state.currentRound + 4,
            status: 'pendente',
          },
        });
      }
    }

    // C) Interesse de outros clubes (mais forte para agentes comerciais ou atletas em boa fase)
    if (
      otherClubs.length > 0 &&
      !player.isTransferListed &&
      (player.morale >= 66 || isStarter) &&
      (profile.archetype === 'comercial_agressivo' || player.overall >= userClub.reputation - 2) &&
      (agScore >= 40 || profile.archetype === 'comercial_agressivo')
    ) {
      const cdKey = canTry(agent.id, 'interesse_mercado', player.id);
      if (cdKey && rng() < 0.35) {
        const clubIdx = Math.floor(rng() * otherClubs.length);
        const interestedClub = otherClubs[clubIdx];
        candidates.push({
          score:
            0.34 +
            (profile.archetype === 'comercial_agressivo' ? 0.16 : 0.04) +
            (player.contractYears <= 1 ? 0.12 : 0),
          cooldownKey: cdKey,
          publishNews: profile.credibility >= 68,
          item: {
            id: `ag_out_${state.season}_${completedRound}_interesse_mercado_${agent.id}_${player.id}`,
            agentId: agent.id,
            agentName: agent.name,
            agencyName: agent.agencyName,
            kind: 'interesse_mercado',
            playerId: player.id,
            playerName: player.name,
            interestedClubName: interestedClub.name,
            headline: `${agent.name} relata interesse do ${interestedClub.shortName} em ${player.name}`,
            summary: `${agent.name} informou que representantes ligados ao ${interestedClub.name} consultaram as condições de ${player.name} para a próxima janela.`,
            contextNote:
              profile.credibility < 52
                ? 'Atenção: o histórico do agente indica tendência a inflar sondagens para valorizar clientes.'
                : `Sondagem contextualizada no mercado (${profile.preferredMarkets.join(' / ')}).`,
            desiredOutcome: 'Alinhar postura do clube: segurar o atleta, negociar valorização ou pedir tempo.',
            credibilityHint: profile.credibilityLabel,
            cooldownKey: cdKey,
            season: state.season,
            round: completedRound,
            expiresRound: state.currentRound + 3,
            status: 'pendente',
          },
        });
      }
    }
  }

  // 2. External player pitch or relationship-building contact (only with contextual fit)
  if (candidates.length === 0) {
    const agents = Object.values(negotiations.agents || {}).sort((a, b) => a.id.localeCompare(b.id));
    if (agents.length > 0 && rng() < 0.65) {
      const pick = agents[Math.floor(rng() * agents.length)];
      if (!openAgentIds.has(pick.id)) {
        const profile = deriveAgentProfile(pick);
        const agRel = negotiations.agentRelations?.[pick.id];
        const agScore = agRel?.score ?? 55;

        const pitchCandidate = Object.values(players)
          .filter(
            (p) =>
              p.clubId !== userClubId &&
              isSeniorSquadPlayer(p) &&
              isPlayerActive(p) &&
              !p.activeLoan &&
              getAgentForPlayer({ ...state, negotiations }, p).id === pick.id &&
              !openPlayerIds.has(p.id) &&
              !hasActiveOfficialNegotiation(state, p.id) &&
              p.overall >= Math.max(58, userClub.reputation - 8) &&
              p.overall <= userClub.reputation + 8,
          )
          .sort((a, b) => a.id.localeCompare(b.id))[0];

        if (pitchCandidate) {
          const cdKey = canTry(pick.id, 'apresentar_jogador', pitchCandidate.id);
          if (cdKey) {
            candidates.push({
              score: 0.36 + (agScore >= 62 ? 0.1 : 0),
              cooldownKey: cdKey,
              publishNews: true,
              item: {
                id: `ag_out_${state.season}_${completedRound}_apresentar_${pick.id}_${pitchCandidate.id}`,
                agentId: pick.id,
                agentName: pick.name,
                agencyName: pick.agencyName,
                kind: 'apresentar_jogador',
                playerId: pitchCandidate.id,
                playerName: pitchCandidate.name,
                headline: `${pick.name} oferece ${pitchCandidate.name} (${pitchCandidate.position}) ao clube`,
                summary: `${pick.name} (${pick.agencyName}) indicou ${pitchCandidate.name} (${pitchCandidate.age} anos) como oportunidade compatível com o perfil do ${userClub.shortName}.`,
                contextNote: `Perfil ${profile.archetypeLabel.toLowerCase()} · mercados: ${profile.preferredMarkets.join(', ')}.`,
                desiredOutcome: 'Pedir mais informações, abrir negociação oficial ou recusar com justificativa.',
                credibilityHint: profile.credibilityLabel,
                cooldownKey: cdKey,
                season: state.season,
                round: completedRound,
                expiresRound: state.currentRound + 4,
                status: 'pendente',
              },
            });
          }
        } else if (agScore >= 52 || (agRel?.completedDeals ?? 0) > 0) {
          // Only agents with respectful/established relationship reach out to build rapport
          const cdKey = canTry(pick.id, 'convite_social');
          if (cdKey) {
            candidates.push({
              score: 0.25 + (profile.archetype === 'conciliador' ? 0.12 : 0),
              cooldownKey: cdKey,
              publishNews: false,
              item: {
                id: `ag_out_${state.season}_${completedRound}_convite_${pick.id}`,
                agentId: pick.id,
                agentName: pick.name,
                agencyName: pick.agencyName,
                kind: 'convite_social',
                headline: `Convite de ${pick.name} (${pick.agencyName}) para encontro de mercado`,
                summary: `${pick.name} propôs um encontro reservado para fortalecer a relação institucional e discutir tendências da janela.`,
                contextNote:
                  (agRel?.completedDeals ?? 0) > 0
                    ? 'Agente mantém histórico de negócios concluídos com o clube.'
                    : 'Agente busca estreitar diálogo profissional com a gestão.',
                desiredOutcome: 'Estreitar confiança de longo prazo ou declinar com cordialidade.',
                credibilityHint: profile.credibilityLabel,
                cooldownKey: cdKey,
                season: state.season,
                round: completedRound,
                expiresRound: state.currentRound + 3,
                status: 'pendente',
              },
            });
          }
        }
      }
    }
  }

  if (candidates.length === 0) {
    return { outreaches: [], newsArticles: [], cooldownUpdates: {}, evaluatedKey };
  }

  candidates.sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id));
  const best = candidates[0];

  const newsArticles: NewsArticle[] = [];
  if (best.publishNews && rng() < 0.55) {
    newsArticles.push(
      createBehavioralNewsArticle({
        id: `news_${best.item.id}`,
        season: state.season,
        round: completedRound,
        category: 'mercado',
        headline: `Bastidores: empresário ${best.item.agentName} procura a cúpula do ${userClub.shortName}`,
        summary: best.item.summary,
        relatedClubId: userClub.id,
        relatedPlayerId: best.item.playerId,
      }),
    );
  }

  return {
    outreaches: [best.item],
    newsArticles,
    cooldownUpdates: {
      [best.cooldownKey]: { season: state.season, round: completedRound },
    },
    evaluatedKey,
  };
}
