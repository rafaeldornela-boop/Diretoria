import type {
  ClubBehavioralSystemState,
  DialogueSituationKind,
  GameState,
  NewsArticle,
  PendingBehavioralSituation,
  Player,
  PlayerInitiativeReferral,
} from '../types/game';
import {
  ensureClubCoach,
  ensureCoachCompetencies,
  ensureCoachPersonalityTraits,
} from './coachDecisionInfrastructure';
import { clamp, createSeededRng } from './deterministicRng';
import { isPlayerUnavailableDueToInjury } from './injuryEngine';
import { getEligibleLoanDestinations } from './loanEligibility';
import { isPlayerRefusingRenewalDueToPromise } from './negotiationEngine';
import { createBehavioralNewsArticle } from './newsEngine';
import {
  deriveCoachRelationStatus,
  getBehavioralRenewalModifiers,
  getPersonalityTraits,
  MAX_PENDING_SITUATIONS,
  recordPlayerMemory,
} from './playerBehaviorCore';
import { isPlayerActive, isSeniorSquadPlayer } from './playerEligibility';
import { roundsElapsedAcrossSeasons } from './playerPersonalLeaveEngine';
import {
  canClubReleaseSeniorGoalkeeper,
  canClubReleaseSeniorPlayer,
} from './tacticsEngine';
import { canExecuteMarketOperation } from './transferWindowRules';

/**
 * Player initiative & autonomy evaluation engine.
 * Reuses existing personality traits, memories, coach relationship, promises,
 * personal life, and pendingSituations without duplicating any subsystem.
 *
 * Strict governance: this module ONLY creates/validates/expires dialogue
 * initiatives and routes referrals to official engines/coach. It NEVER executes
 * transfers, loans, renewals, lineups, or tactics unilaterally.
 */

export const MAX_INITIATIVE_COOLDOWN_ENTRIES = 120;
export const MAX_IGNORED_SITUATION_IDS = 60;
export const MAX_INITIATIVE_REFERRALS = 24;

export const INITIATIVE_COOLDOWN_ROUNDS: Partial<Record<DialogueSituationKind, number>> = {
  reserva_insatisfeito: 6,
  pedido_emprestimo: 8,
  pedido_transferencia: 9,
  pedido_renovacao: 12,
  sugestao_funcao_tatica: 8,
  apoio_relacao_comissao: 7,
  promessa_quebrada: 5,
  oportunidade_base: 7,
  substituicao_tensa: 5,
};

export function makeInitiativeCooldownKey(entityId: string, kind: DialogueSituationKind): string {
  return `${entityId}:${kind}`;
}

export function isInitiativeOnCooldown(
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

export function recordInitiativeCooldown(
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
  if (keys.length <= MAX_INITIATIVE_COOLDOWN_ENTRIES) {
    return next;
  }
  keys.sort((a, b) => {
    const ea = next[a];
    const eb = next[b];
    if (ea.season !== eb.season) return ea.season - eb.season;
    return ea.round - eb.round;
  });
  const keepCount = MAX_INITIATIVE_COOLDOWN_ENTRIES;
  const trimmed: Record<string, { season: number; round: number }> = {};
  for (const key of keys.slice(keys.length - keepCount)) {
    trimmed[key] = next[key];
  }
  return trimmed;
}

export function pruneInitiativeCooldowns(
  cooldowns: Record<string, { season: number; round: number }> | undefined,
  validEntityIds: Set<string>,
  currentSeason: number,
): Record<string, { season: number; round: number }> {
  if (!cooldowns) return {};
  const pruned: Record<string, { season: number; round: number }> = {};
  for (const [key, stamp] of Object.entries(cooldowns)) {
    const entityId = key.split(':')[0];
    if (!validEntityIds.has(entityId)) continue;
    if (currentSeason - stamp.season > 2) continue;
    pruned[key] = stamp;
  }
  return pruned;
}

/**
 * Revalidates whether a pending player situation is still legally and contextually valid
 * before presenting or resolving it.
 */
export function isPendingSituationStillValid(
  state: GameState,
  situation: PendingBehavioralSituation,
  options?: { ignoreExpiration?: boolean },
): { valid: boolean; reason?: string } {
  if (situation.resolved) {
    return { valid: false, reason: 'Esta solicitação já foi resolvida anteriormente.' };
  }
  const isExpired =
    state.season > situation.createdSeason ||
    (state.season === situation.createdSeason && state.currentRound > situation.expiresRound);
  if (!options?.ignoreExpiration && isExpired) {
    return { valid: false, reason: 'O prazo desta solicitação já expirou.' };
  }
  if (situation.targetType !== 'player') {
    return { valid: true };
  }

  const userClub = state.clubs[state.userClubId];
  const player = state.players[situation.entityId];
  if (!userClub || !player || player.clubId !== userClub.id || !isPlayerActive(player)) {
    return { valid: false, reason: 'O atleta não está mais ativo no elenco do clube.' };
  }
  if (player.activeLoan && player.activeLoan.originClubId === userClub.id) {
    return { valid: false, reason: 'O atleta está emprestado no momento.' };
  }

  const isStarter = userClub.tactics.starterIds.includes(player.id);
  const rel = player.behavior?.coachRelation;

  switch (situation.kind) {
    case 'reserva_insatisfeito':
      if (isStarter && (rel?.consecutiveBenchRounds ?? 0) === 0 && (rel?.opportunitySatisfaction ?? 0) >= 62) {
        return { valid: false, reason: 'O atleta já recuperou espaço entre os titulares.' };
      }
      if (isPlayerUnavailableDueToInjury(player)) {
        return { valid: false, reason: 'O atleta está entregue ao departamento médico.' };
      }
      break;
    case 'pedido_emprestimo':
      if (player.activeLoan) {
        return { valid: false, reason: 'O atleta já possui empréstimo ativo.' };
      }
      if (isStarter) {
        return { valid: false, reason: 'O atleta passou a atuar como titular no clube.' };
      }
      break;
    case 'pedido_transferencia':
      if (player.isTransferListed) {
        return { valid: false, reason: 'O atleta já está listado para transferência.' };
      }
      break;
    case 'pedido_renovacao':
      if (player.contractYears >= 3) {
        return { valid: false, reason: 'O contrato do atleta já foi estendido.' };
      }
      break;
    case 'oportunidade_base':
      if (player.squadLevel === 'senior') {
        return { valid: false, reason: 'O atleta já foi promovido ao elenco profissional.' };
      }
      break;
    case 'sugestao_funcao_tatica':
      if (isPlayerUnavailableDueToInjury(player)) {
        return { valid: false, reason: 'O atleta está em recuperação médica.' };
      }
      break;
    case 'apoio_relacao_comissao': {
      const hasNegPersonal =
        player.behavior?.personalLife.activeEffect?.sentiment === 'negativo';
      if (!hasNegPersonal && rel?.status === 'aliado' && (rel?.trust ?? 0) >= 82) {
        return { valid: false, reason: 'A relação do atleta com a comissão já está plenamente alinhada.' };
      }
      break;
    }
    default:
      break;
  }

  return { valid: true };
}

/**
 * Calibrated consequence when an open player initiative expires unanswered.
 * Intentionally moderate: ignoring one demand wears down trust slightly instead
 * of triggering an instant crisis.
 */
export function computeIgnoredSituationOutcome(
  player: Player,
  situation: PendingBehavioralSituation,
  season: number,
  round: number,
): Player {
  if (!player.behavior) return player;
  const traits = getPersonalityTraits(player);
  const rel = { ...player.behavior.coachRelation };

  const isHighPriority =
    situation.urgency === 'alta' ||
    situation.kind === 'promessa_quebrada' ||
    situation.kind === 'pedido_transferencia' ||
    situation.kind === 'pedido_renovacao';
  const patienceBuffer =
    traits.loyalty >= 74 || traits.professionalism >= 78 ? 0.6 : 1;
  const ambitionAmplifier =
    traits.ambition >= 74 || traits.temperament <= 46 ? 1.25 : 1;

  const isMinorInternal =
    situation.kind === 'sugestao_funcao_tatica' ||
    situation.kind === 'apoio_relacao_comissao';
  const baseTrustLoss = isHighPriority ? 5 : 2;
  const baseFairnessLoss = isMinorInternal ? 0 : isHighPriority ? 4 : 2;
  const baseMoraleLoss = isHighPriority ? 3 : 1;

  const trustLoss = Math.max(1, Math.round(baseTrustLoss * patienceBuffer * ambitionAmplifier));
  const fairnessLoss =
    baseFairnessLoss === 0
      ? 0
      : Math.max(1, Math.round(baseFairnessLoss * patienceBuffer * ambitionAmplifier));
  const moraleLoss = Math.max(1, Math.round(baseMoraleLoss * patienceBuffer));

  rel.trust = clamp(rel.trust - trustLoss, 5, 100);
  rel.fairnessPerception = clamp(rel.fairnessPerception - fairnessLoss, 5, 100);
  rel.lastUpdatedSeason = season;
  rel.lastUpdatedRound = round;
  const derived = deriveCoachRelationStatus(rel);

  const updated: Player = {
    ...player,
    morale: clamp(player.morale - moraleLoss, 18, 99),
    behavior: {
      ...player.behavior,
      coachRelation: {
        ...rel,
        status: derived.status,
        statusLabel: derived.statusLabel,
      },
    },
  };

  return recordPlayerMemory(updated, {
    id: `mem_ign_${situation.id}`,
    season,
    round,
    kind: 'conversa',
    summary: `Procurou o clube (${situation.headline.toLowerCase()}), mas não recebeu resposta no prazo.`,
    sentiment: 'negativo',
    impactWeight: isHighPriority ? 6 : 3,
  });
}

export interface InitiativeEvaluationResult {
  situations: Array<Omit<PendingBehavioralSituation, 'resolved'>>;
  newsArticles: NewsArticle[];
  cooldownUpdates: Record<string, { season: number; round: number }>;
  evaluatedKey: string;
}

/**
 * Evaluates eligible senior players for spontaneous career, contract, tactical,
 * and relationship initiatives using seeded deterministic randomness.
 *
 * Satisfied players without triggers generate zero initiatives.
 * Cooldowns, deduplication, and per-club caps keep multi-season volume healthy.
 */
export function evaluatePlayerInitiativesForRound(params: {
  state: GameState;
  system: ClubBehavioralSystemState;
  players: Record<string, Player>;
  userClubId: string;
  completedRound: number;
  starterSet: Set<string>;
  existingOpenSituations: PendingBehavioralSituation[];
}): InitiativeEvaluationResult {
  const {
    state,
    system,
    players,
    userClubId,
    completedRound,
    starterSet,
    existingOpenSituations,
  } = params;

  const evaluatedKey = `s${state.season}_r${completedRound}`;
  if (system.initiativeLastEvaluatedKey === evaluatedKey || completedRound < 2) {
    return { situations: [], newsArticles: [], cooldownUpdates: {}, evaluatedKey };
  }

  const userClub = state.clubs[userClubId];
  if (!userClub) {
    return { situations: [], newsArticles: [], cooldownUpdates: {}, evaluatedKey };
  }

  const availableSlots = MAX_PENDING_SITUATIONS - existingOpenSituations.length;
  if (availableSlots <= 0) {
    return { situations: [], newsArticles: [], cooldownUpdates: {}, evaluatedKey };
  }

  const openEntityIds = new Set(existingOpenSituations.map((s) => s.entityId));
  const cooldowns = system.initiativeCooldowns || {};

  // Build lookup of players with any prior initiative stamp (used only as gentle fairness tie-adjustment)
  const playerHasRecentInitiative = new Set<string>();
  for (const [cdKey, stamp] of Object.entries(cooldowns)) {
    const entityId = cdKey.split(':')[0];
    const elapsed = roundsElapsedAcrossSeasons(
      stamp.season,
      stamp.round,
      state.season,
      completedRound,
      state.totalRounds || 38,
    );
    if (elapsed >= 0 && elapsed < 10) {
      playerHasRecentInitiative.add(entityId);
    }
  }

  // Filter eligible senior candidates (ID order is only used before independent per-player RNG draws)
  const seniorCandidates = Object.values(players)
    .filter(
      (p) =>
        p.clubId === userClubId &&
        isSeniorSquadPlayer(p) &&
        isPlayerActive(p) &&
        !p.activeLoan &&
        Boolean(p.behavior) &&
        !isPlayerUnavailableDueToInjury(p) &&
        !openEntityIds.has(p.id),
    )
    .sort((a, b) => a.id.localeCompare(b.id));

  interface EligibleDraft {
    player: Player;
    kind: DialogueSituationKind;
    urgency: 'alta' | 'media';
    headline: string;
    summary: string;
    desiredOutcome: string;
    contextNote: string;
    consequencesPreview: string;
    requiresCEODecision: boolean;
    expiresDelta: number;
    newsHeadline?: string;
    priorityScore: number;
    urgencyRank: number;
    rotationTie: number;
    newsRoll: number;
  }

  const eligibleDrafts: EligibleDraft[] = [];

  for (const player of seniorCandidates) {
    const beh = player.behavior!;
    const rel = beh.coachRelation;
    const traits = getPersonalityTraits(player);
    const isStarter = starterSet.has(player.id);
    const hasBrokenPromiseMemory = beh.memories.some((m) => m.kind === 'promessa_quebrada');
    const hasActivePromise = beh.activePromises.some((pr) => pr.status === 'ativa');
    const activeBrokenPromise = beh.activePromises.some((pr) => pr.status === 'quebrada');
    const contractYears = player.contractYears;
    const hasNegativePersonal = beh.personalLife.activeEffect?.sentiment === 'negativo';
    const relationScore =
      rel.trust * 0.4 + rel.fairnessPerception * 0.3 + rel.opportunitySatisfaction * 0.3;

    // 1. Check satisfied baseline — calm, fulfilled athletes stay quiet.
    const hasAnyTrigger =
      rel.consecutiveBenchRounds >= 3 ||
      contractYears <= 1 ||
      hasBrokenPromiseMemory ||
      activeBrokenPromise ||
      hasNegativePersonal ||
      relationScore <= 52 ||
      rel.status === 'inquieto' ||
      rel.status === 'frustrado' ||
      rel.status === 'rompido' ||
      (isStarter && traits.professionalism >= 72 && traits.ambition >= 64 && player.morale >= 68);

    if (!hasAnyTrigger) continue;

    // Gather candidate initiatives scored by personality & real context
    interface CandidateInit {
      kind: DialogueSituationKind;
      score: number;
      urgency: 'alta' | 'media';
      headline: string;
      summary: string;
      desiredOutcome: string;
      contextNote: string;
      consequencesPreview: string;
      requiresCEODecision: boolean;
      expiresDelta: number;
      newsHeadline?: string;
    }

    const candidates: CandidateInit[] = [];
    const canTry = (kind: DialogueSituationKind) =>
      !isInitiativeOnCooldown(
        cooldowns,
        makeInitiativeCooldownKey(player.id, kind),
        state.season,
        completedRound,
        INITIATIVE_COOLDOWN_ROUNDS[kind] ?? 6,
        state.totalRounds || 38,
      );

    // A) Transfer request (ambition / frustration / broken promise / low loyalty)
    if (
      !player.isTransferListed &&
      !isStarter &&
      canTry('pedido_transferencia') &&
      ((rel.status === 'frustrado' || rel.status === 'rompido') ||
        (activeBrokenPromise && traits.ambition >= 62) ||
        (rel.consecutiveBenchRounds >= 5 && traits.ambition >= 72 && traits.loyalty < 65))
    ) {
      const score =
        0.24 +
        (traits.ambition >= 72 ? 0.22 : 0.08) +
        (traits.loyalty < 55 ? 0.16 : 0) +
        (activeBrokenPromise || hasBrokenPromiseMemory ? 0.2 : 0) +
        (rel.status === 'rompido' ? 0.2 : 0.08);
      candidates.push({
        kind: 'pedido_transferencia',
        score,
        urgency: 'alta',
        headline: `${player.name} manifesta desejo de transferência`,
        summary: `Diante do desgaste acumulado no elenco, ${player.name} pediu uma conversa direta com a diretoria para avaliar uma possível saída.`,
        desiredOutcome: 'Ouvir proposta ou autorizar a busca por um novo clube na janela.',
        contextNote:
          activeBrokenPromise || hasBrokenPromiseMemory
            ? 'Histórico recente de promessa não cumprida e falta de sequência.'
            : 'Sequência prolongada sem minutos e queda de confiança no projeto.',
        consequencesPreview:
          'Atender melhora transparência e alivia tensão; recusar sem plano pode desgastar a relação; ignorar aumenta a insatisfação.',
        requiresCEODecision: true,
        expiresDelta: 3,
        newsHeadline: `Bastidores: ${player.name} pede conversa sobre futuro no ${userClub.shortName}`,
      });
    }

    // B) Loan request (young / surplus player seeking minutes without burning bridge)
    if (
      !isStarter &&
      player.age <= 24 &&
      rel.consecutiveBenchRounds >= 3 &&
      !hasActivePromise &&
      canTry('pedido_emprestimo') &&
      (traits.ambition >= 58 || traits.professionalism >= 64)
    ) {
      const score =
        0.2 +
        (player.age <= 22 ? 0.18 : 0.08) +
        (traits.professionalism >= 68 ? 0.12 : 0) +
        (rel.consecutiveBenchRounds >= 4 ? 0.16 : 0.05) +
        (traits.loyalty >= 65 ? 0.08 : 0);
      candidates.push({
        kind: 'pedido_emprestimo',
        score,
        urgency: rel.consecutiveBenchRounds >= 5 ? 'alta' : 'media',
        headline: `${player.name} pede empréstimo para ganhar minutos`,
        summary: `Querendo evoluir com sequência em campo sem encerrar seu ciclo no ${userClub.shortName}, ${player.name} solicitou avaliar um empréstimo.`,
        desiredOutcome: 'Autorizar avaliação de empréstimo na janela para somar minutos.',
        contextNote: `Jovem atleta (${player.age} anos) com sequência de rodadas fora da equipe titular.`,
        consequencesPreview:
          'Encaminhar avaliação fortalece confiança e profissionalismo; negar sem explicar gera frustração leve; ignorar reduz motivação.',
        requiresCEODecision: true,
        expiresDelta: 3,
      });
    }

    // C) Contract renewal interest (short contract + good/loyal profile or key player)
    if (
      contractYears <= 1 &&
      !player.isTransferListed &&
      rel.status !== 'rompido' &&
      rel.status !== 'frustrado' &&
      canTry('pedido_renovacao') &&
      (isStarter || traits.loyalty >= 62 || player.morale >= 66)
    ) {
      const score =
        0.22 +
        (traits.loyalty >= 70 ? 0.2 : 0.06) +
        (isStarter ? 0.18 : 0.04) +
        (player.age >= 28 ? 0.14 : 0.05) +
        (hasNegativePersonal ? 0.08 : 0);
      candidates.push({
        kind: 'pedido_renovacao',
        score,
        urgency: completedRound >= Math.floor(state.totalRounds * 0.55) ? 'alta' : 'media',
        headline: `${player.name} quer discutir renovação contratual`,
        summary: `Com o vínculo na reta final, ${player.name} procurou a diretoria para entender os planos do clube e buscar estabilidade.`,
        desiredOutcome: 'Sinalizar abertura para negociar extensão contratual ou esclarecer o futuro.',
        contextNote: `Último ano de contrato no ${userClub.shortName} com interesse em definição.`,
        consequencesPreview:
          'Abrir conversa valoriza vínculo e segurança; adiar com franqueza mantém respeito; ignorar gera incerteza e desgaste.',
        requiresCEODecision: true,
        expiresDelta: 4,
      });
    }

    // D) Tactical role suggestion to coach (never mutates tactics automatically)
    if (
      completedRound >= 4 &&
      !hasActivePromise &&
      rel.status !== 'rompido' &&
      canTry('sugestao_funcao_tatica') &&
      traits.professionalism >= 68 &&
      traits.ambition >= 64 &&
      ((isStarter && player.morale >= 62 && rel.trust >= 58) ||
        (!isStarter && rel.consecutiveBenchRounds >= 2 && rel.fairnessPerception >= 48))
    ) {
      const score =
        0.1 +
        (traits.professionalism >= 76 ? 0.12 : 0.04) +
        (traits.competitiveness >= 70 ? 0.1 : 0) +
        (traits.temperament >= 58 ? 0.06 : -0.05);
      if (score >= 0.22) {
        candidates.push({
          kind: 'sugestao_funcao_tatica',
          score,
          urgency: 'media',
          headline: `${player.name} sugere ajuste de função ao treinador`,
          summary: `Em conversa respeitosa com a comissão, ${player.name} sugeriu atuar em uma função onde acredita render ainda melhor pela equipe.`,
          desiredOutcome: 'Comissão técnica avaliar a sugestão (a decisão esportiva permanece com o treinador).',
          contextNote: `Perfil participativo buscando contribuir com o rendimento tático do grupo.`,
          consequencesPreview:
            'Ouvir e explicar o critério fortalece respeito mútuo; descartar secamente pode esfriar o diálogo; ignorar gera pouco impacto.',
          requiresCEODecision: false,
          expiresDelta: 3,
        });
      }
    }

    // E) Support / relationship repair initiative (constructive, calm or post-event)
    if (
      canTry('apoio_relacao_comissao') &&
      (hasNegativePersonal ||
        ((rel.status === 'inquieto' || rel.trust < 58) &&
          traits.professionalism >= 62 &&
          (traits.loyalty >= 62 || traits.resilience >= 64)))
    ) {
      const score =
        0.18 +
        (hasNegativePersonal ? 0.24 : 0) +
        (traits.loyalty >= 70 ? 0.14 : 0.04) +
        (traits.resilience >= 68 ? 0.1 : 0) +
        (traits.sociability >= 66 ? 0.08 : 0);
      candidates.push({
        kind: 'apoio_relacao_comissao',
        score,
        urgency: hasNegativePersonal ? 'alta' : 'media',
        headline: hasNegativePersonal
          ? `${player.name} pede apoio em momento delicado`
          : `${player.name} busca alinhamento com a comissão`,
        summary: hasNegativePersonal
          ? `Atravessando um episódio fora de campo, ${player.name} pediu uma conversa reservada para alinhar foco e apoio junto ao clube.`
          : `Percebendo o clima mais distante nas últimas semanas, ${player.name} tomou a iniciativa de conversar para reconstruir sintonia com o comando.`,
        desiredOutcome: 'Conversar para alinhar expectativas e fortalecer a relação interna.',
        contextNote: hasNegativePersonal
          ? 'Momento pessoal sensível exigindo atenção humana do clube.'
          : 'Tentativa construtiva do próprio atleta para resolver desgaste antes de uma crise.',
        consequencesPreview:
          'Acolher melhora confiança e clima do grupo; cobrança fria pode afastar; ignorar aumenta o distanciamento.',
        requiresCEODecision: hasNegativePersonal,
        expiresDelta: 3,
      });
    }

    if (candidates.length === 0) continue;

    // Pick strongest contextual initiative (deterministic tie-break by kind)
    candidates.sort((a, b) => b.score - a.score || a.kind.localeCompare(b.kind));
    const best = candidates[0];

    // Personality-calibrated probability gate with independent per-player seeded RNG
    // (adding/removing one athlete never shifts another athlete's roll)
    const playerRng = createSeededRng(
      `init_p_${state.worldSeed || 1}_s${state.season}_r${completedRound}_${player.id}`,
    );
    const initiativeVoice =
      (traits.ambition - 55) * 0.002 +
      (55 - traits.temperament) * 0.001 +
      (traits.sociability - 55) * 0.001;
    const triggerChance = clamp(best.score * 0.55 + initiativeVoice, 0.06, 0.52);
    if (playerRng() >= triggerChance) continue;

    const sitId = `sit_init_${state.season}_${completedRound}_${best.kind}_${player.id}`;
    if (
      existingOpenSituations.some(
        (s) => s.id === sitId || (s.entityId === player.id && s.kind === best.kind),
      )
    ) {
      continue;
    }

    // Deterministic rotation score prevents permanent alphabetical ID bias while preserving urgency & relevance
    const rotationRng = createSeededRng(
      `init_rank_${state.worldSeed || 1}_s${state.season}_r${completedRound}_${player.id}`,
    );
    const rotationTie = rotationRng();
    const urgencyRank = best.urgency === 'alta' ? 1 : 0;
    const urgencyWeight = urgencyRank * 0.28;
    const recentPenalty = playerHasRecentInitiative.has(player.id) ? -0.06 : 0;
    const priorityScore = best.score + urgencyWeight + recentPenalty + rotationTie * 0.28;
    const newsRoll = playerRng();

    eligibleDrafts.push({
      player,
      kind: best.kind,
      urgency: best.urgency,
      headline: best.headline,
      summary: best.summary,
      desiredOutcome: best.desiredOutcome,
      contextNote: best.contextNote,
      consequencesPreview: best.consequencesPreview,
      requiresCEODecision: best.requiresCEODecision,
      expiresDelta: best.expiresDelta,
      newsHeadline: best.newsHeadline,
      priorityScore,
      urgencyRank,
      rotationTie,
      newsRoll,
    });
  }

  // Sort by contextual relevance + urgency + deterministic round rotation (player.id is only the final fallback)
  eligibleDrafts.sort(
    (a, b) =>
      b.priorityScore - a.priorityScore ||
      b.urgencyRank - a.urgencyRank ||
      a.rotationTie - b.rotationTie ||
      a.player.id.localeCompare(b.player.id),
  );

  const newSituations: Array<Omit<PendingBehavioralSituation, 'resolved'>> = [];
  const newsArticles: NewsArticle[] = [];
  const cooldownUpdates: Record<string, { season: number; round: number }> = {};

  for (const draft of eligibleDrafts.slice(0, availableSlots)) {
    const cooldownKey = makeInitiativeCooldownKey(draft.player.id, draft.kind);
    const sitId = `sit_init_${state.season}_${completedRound}_${draft.kind}_${draft.player.id}`;

    newSituations.push({
      id: sitId,
      targetType: 'player',
      entityId: draft.player.id,
      entityName: draft.player.name,
      entitySubtitle: `${draft.player.position} · ${draft.player.age} anos`,
      kind: draft.kind,
      urgency: draft.urgency,
      headline: draft.headline,
      summary: draft.summary,
      desiredOutcome: draft.desiredOutcome,
      contextNote: draft.contextNote,
      consequencesPreview: draft.consequencesPreview,
      requiresCEODecision: draft.requiresCEODecision,
      cooldownKey,
      createdSeason: state.season,
      createdRound: completedRound,
      expiresRound: state.currentRound + draft.expiresDelta,
    });
    cooldownUpdates[cooldownKey] = { season: state.season, round: completedRound };

    if (draft.newsHeadline && draft.urgency === 'alta' && draft.newsRoll < 0.35) {
      newsArticles.push(
        createBehavioralNewsArticle({
          id: `news_${sitId}`,
          season: state.season,
          round: completedRound,
          category: draft.kind === 'pedido_transferencia' ? 'mercado' : 'diretoria',
          headline: draft.newsHeadline,
          summary: draft.summary,
          relatedClubId: userClub.id,
          relatedPlayerId: draft.player.id,
        }),
      );
    }
  }

  return {
    situations: newSituations,
    newsArticles,
    cooldownUpdates,
    evaluatedKey,
  };
}

/**
 * Keeps initiativeReferrals deduplicated and bounded (all pending prioritized + most recent resolved).
 */
export function upsertInitiativeReferral(
  existing: PlayerInitiativeReferral[] | undefined,
  referral: PlayerInitiativeReferral,
): PlayerInitiativeReferral[] {
  const base = (existing || []).filter(
    (r) =>
      r.id !== referral.id &&
      !(r.status === 'pendente' && r.playerId === referral.playerId && r.kind === referral.kind),
  );
  const combined = [referral, ...base];
  if (combined.length <= MAX_INITIATIVE_REFERRALS) return combined;
  const pending = combined.filter((r) => r.status === 'pendente');
  const resolved = combined
    .filter((r) => r.status !== 'pendente')
    .sort((a, b) => b.createdSeason - a.createdSeason || b.updatedRound - a.updatedRound);
  return [...pending, ...resolved].slice(0, MAX_INITIATIVE_REFERRALS);
}

/**
 * Routes an approved/acknowledged player initiative to the real official flow in the game state
 * without executing unilateral deals, inventing financial offers, or mutating tactics/lineups.
 */
export function createInitiativeReferral(params: {
  state: GameState;
  player: Player;
  originInitiative: DialogueSituationKind;
  sourceSituationId?: string;
  sourceDialogueId?: string;
  season: number;
  round: number;
}): PlayerInitiativeReferral | null {
  const { state, player, originInitiative, sourceSituationId, sourceDialogueId, season, round } =
    params;
  const userClub = state.clubs[state.userClubId];
  if (!userClub) return null;

  const baseId = `ref_${originInitiative}_${player.id}_${season}_${round}`;

  if (originInitiative === 'pedido_emprestimo') {
    const windowCheck = canExecuteMarketOperation(state, 'loan');
    const destinations = getEligibleLoanDestinations(state, player.id);
    const note = !windowCheck.allowed
      ? `Encaminhado para a fila de empréstimos aguardando abertura da janela (${windowCheck.reason})`
      : destinations.length > 0
        ? `${destinations.length} clube(s) elegível(is) encontrado(s) pelo avaliador oficial de empréstimos. Aguardando decisão executiva sobre termos.`
        : 'Avaliação oficial concluída: nenhum destino elegível encontrado no momento (restrição de elenco ou demanda).';

    return {
      id: baseId,
      sourceSituationId,
      sourceDialogueId,
      playerId: player.id,
      playerName: player.name,
      kind: 'loan_evaluation',
      originInitiative,
      status: 'pendente',
      createdSeason: season,
      createdRound: round,
      updatedRound: round,
      summary: `Avaliação oficial de empréstimo aberta para ${player.name} após conversa com o CEO.`,
      officialChannel: 'loan_engine',
      eligibleDestinationsCount: destinations.length,
      suggestedDestinationClubIds: destinations.slice(0, 5).map((d) => d.club.id),
      evaluationNote: note,
    };
  }

  if (originInitiative === 'pedido_transferencia') {
    const windowCheck = canExecuteMarketOperation(state, 'transfer');
    const squad = Object.values(state.players).filter(
      (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p),
    );
    const releaseCheck = canClubReleaseSeniorPlayer(squad, player, round, season);
    const gkCheck = canClubReleaseSeniorGoalkeeper(squad, player, round, season);

    let note: string;
    if (!releaseCheck.allowed) {
      note = `Restrição esportiva: o clube precisa manter ao menos 11 profissionais aptos (restariam ${releaseCheck.eligibleAfter}).`;
    } else if (!gkCheck.allowed) {
      note = 'Restrição esportiva: o clube precisa manter ao menos 1 goleiro profissional apto.';
    } else if (!windowCheck.allowed) {
      note = `Intenção registrada para avaliação na próxima janela (${windowCheck.reason})`;
    } else {
      note =
        'Intenção encaminhada ao fluxo oficial de mercado. Nenhuma listagem ou venda foi executada automaticamente.';
    }

    return {
      id: baseId,
      sourceSituationId,
      sourceDialogueId,
      playerId: player.id,
      playerName: player.name,
      kind: 'transfer_evaluation',
      originInitiative,
      status: 'pendente',
      createdSeason: season,
      createdRound: round,
      updatedRound: round,
      summary: `Avaliação de saída registrada para ${player.name} sem alteração automática na lista de transferências.`,
      officialChannel: 'transfer_negotiation',
      evaluationNote: note,
    };
  }

  if (originInitiative === 'pedido_renovacao') {
    const windowCheck = canExecuteMarketOperation(state, 'renewal');
    const promiseCheck = isPlayerRefusingRenewalDueToPromise(state, player.id);
    const behavioralRenewal = getBehavioralRenewalModifiers(state, player.id);
    const blocked = promiseCheck.refusing || behavioralRenewal.refusingRenewal;
    const note = blocked
      ? promiseCheck.reason || behavioralRenewal.refusalReason || 'Renovação temporariamente bloqueada por pendência de confiança.'
      : windowCheck.allowed
        ? 'Atleta apto para abertura da negociação contratual oficial (nenhum salário ou prazo foi alterado automaticamente).'
        : windowCheck.reason;

    return {
      id: baseId,
      sourceSituationId,
      sourceDialogueId,
      playerId: player.id,
      playerName: player.name,
      kind: 'renewal_negotiation',
      originInitiative,
      status: 'pendente',
      createdSeason: season,
      createdRound: round,
      updatedRound: round,
      summary: `Interesse de renovação de ${player.name} encaminhado ao fluxo oficial de contratos.`,
      officialChannel: 'contract_renewal',
      renewalBlocked: blocked,
      evaluationNote: note,
    };
  }

  if (originInitiative === 'sugestao_funcao_tatica') {
    return {
      id: baseId,
      sourceSituationId,
      sourceDialogueId,
      playerId: player.id,
      playerName: player.name,
      kind: 'coach_tactical_suggestion',
      originInitiative,
      status: 'pendente',
      createdSeason: season,
      createdRound: round,
      updatedRound: round,
      summary: `Sugestão de ajuste de função de ${player.name} encaminhada para análise do treinador.`,
      officialChannel: 'coach_staff',
      evaluationNote: 'Aguardando avaliação técnica da comissão. Escalação e tática permanecem intactas.',
    };
  }

  if (originInitiative === 'apoio_relacao_comissao') {
    const rel = player.behavior?.coachRelation;
    const hasNegPersonal =
      player.behavior?.personalLife.activeEffect?.sentiment === 'negativo';
    const needsFollowup = Boolean(
      hasNegPersonal ||
        !rel ||
        rel.trust < 60 ||
        rel.status === 'inquieto' ||
        rel.status === 'frustrado' ||
        rel.status === 'rompido',
    );
    if (!needsFollowup) return null;

    return {
      id: baseId,
      sourceSituationId,
      sourceDialogueId,
      playerId: player.id,
      playerName: player.name,
      kind: 'coach_relationship_followup',
      originInitiative,
      status: 'pendente',
      createdSeason: season,
      createdRound: round,
      updatedRound: round,
      summary: `Acompanhamento relacional de ${player.name} encaminhado à comissão técnica.`,
      officialChannel: 'coach_staff',
      evaluationNote: hasNegPersonal
        ? 'Situação pessoal delicada exige acolhimento no dia a dia do CT.'
        : 'Comissão orientada a acompanhar a reaproximação nos treinamentos.',
    };
  }

  return null;
}

/**
 * Evaluates a pending tactical role suggestion using the real club coach's profile,
 * competencies, personality traits, playing system, squad depth, and player context.
 *
 * STRICT GOVERNANCE: NEVER modifies starterIds, formation, tactics, or player.position.
 */
export function evaluateCoachTacticalSuggestion(
  state: GameState,
  referralId: string,
): {
  state: GameState;
  referral: PlayerInitiativeReferral | null;
  verdict: 'considerar' | 'rejeitar' | null;
} {
  const sys = state.behaviorSystem;
  const userClub = state.clubs[state.userClubId];
  if (!sys?.initiativeReferrals || !userClub) {
    return { state, referral: null, verdict: null };
  }

  const referral = sys.initiativeReferrals.find((r) => r.id === referralId);
  if (!referral || referral.kind !== 'coach_tactical_suggestion' || referral.status !== 'pendente') {
    return { state, referral: referral || null, verdict: null };
  }

  const player = state.players[referral.playerId];
  if (!player || player.clubId !== userClub.id || !isPlayerActive(player)) {
    const closedRef: PlayerInitiativeReferral = {
      ...referral,
      status: 'encerrada',
      updatedRound: state.currentRound,
      evaluationNote: 'Sugestão encerrada porque o atleta não está mais ativo no elenco.',
    };
    return {
      state: {
        ...state,
        behaviorSystem: {
          ...sys,
          initiativeReferrals: upsertInitiativeReferral(sys.initiativeReferrals, closedRef),
        },
      },
      referral: closedRef,
      verdict: null,
    };
  }

  const rawCoach = state.owner?.coach ?? ensureClubCoach(userClub, state.worldSeed, state.season);
  const coach = ensureCoachPersonalityTraits(ensureCoachCompetencies(rawCoach));
  const traits = coach.personalityTraits!;
  const comps = coach.competencies!;
  const playerTraits = getPersonalityTraits(player);
  const isStarter = userClub.tactics.starterIds.includes(player.id);
  const squad = Object.values(state.players).filter(
    (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p) && isPlayerActive(p),
  );
  const samePosCount = squad.filter((p) => p.position === player.position).length;
  const hasSecondaryPos = (player.secondaryPositions?.length ?? 0) > 0;
  const trust = player.behavior?.coachRelation.trust ?? 60;
  const benchRounds = player.behavior?.coachRelation.consecutiveBenchRounds ?? 0;
  const seasonProgress = clamp(state.currentRound / Math.max(1, state.totalRounds || 32), 0, 1);

  // 1. Player characteristics (versatility, overall, morale, professionalism)
  let score = 0;
  if (hasSecondaryPos) score += 20;
  if (player.overall >= 76) score += 10;
  else if (player.overall <= 66) score -= 8;
  if (playerTraits.professionalism >= 72) score += 8;

  // 2. Tactical need (depth & bench opportunity)
  if (!isStarter && benchRounds >= 2) score += 10;
  if (samePosCount >= 4) score += 8; // crowded position incentivizes alternative role
  else if (samePosCount <= 2) score -= 12; // thin sector restricts experimentation

  // 3. Playing system compatibility
  if (coach.style === 'Ofensivo' || coach.style === 'Posse & Base') score += 8;
  else if (coach.style === 'Defesa Sólida') score -= 8;
  if (userClub.tactics.mentality === 'ofensiva' || userClub.tactics.mentality === 'pressao_total') {
    score += 4;
  }

  // 4. Coach competency & personality
  score += Math.round((traits.adaptability - 50) * 0.45);
  score += Math.round((traits.riskAppetite - 50) * 0.22);
  score += Math.round((traits.patience - 50) * 0.18);
  score -= Math.round((traits.demandingness - 50) * 0.28);
  score += Math.round((comps.judgment - 70) * 0.25);

  // 5. Sporting context
  score += Math.round((trust - 58) * 0.25);
  if (seasonProgress >= 0.78) score -= 10; // late-season crunch favors stability

  const verdict: 'considerar' | 'rejeitar' = score >= 14 ? 'considerar' : 'rejeitar';

  const reasons: string[] = [];
  if (verdict === 'considerar') {
    if (hasSecondaryPos) reasons.push('versatilidade em mais de uma função');
    if (traits.adaptability >= 60) reasons.push('abertura do treinador para testes táticos');
    if (samePosCount >= 4) reasons.push('concorrência elevada no setor atual');
    if (reasons.length === 0) reasons.push('encaixe plausível no modelo de jogo em treinos');
  } else {
    if (traits.adaptability < 50 || coach.style === 'Defesa Sólida') {
      reasons.push('rigidez do modelo tático atual');
    }
    if (samePosCount <= 2) reasons.push('necessidade de manter o atleta na função de origem');
    if (seasonProgress >= 0.78) reasons.push('momento decisivo da temporada exige estabilidade');
    if (!hasSecondaryPos) reasons.push('baixo histórico em funções alternativas');
    if (reasons.length === 0) reasons.push('prioridade técnica definida pela comissão');
  }

  const reasonText =
    verdict === 'considerar'
      ? `${coach.name} vai testar a sugestão nos treinos (${reasons.join(', ')}), mantendo a escalação atual intacta.`
      : `${coach.name} optou por rejeitar a mudança agora (${reasons.join(', ')}) e manteve a função definida pela comissão.`;

  const updatedReferral: PlayerInitiativeReferral = {
    ...referral,
    status: verdict === 'considerar' ? 'aceita' : 'rejeitada',
    updatedRound: state.currentRound,
    evaluationNote: reasonText,
    coachDecision: {
      coachName: coach.name,
      verdict,
      reason: reasonText,
      decidedSeason: state.season,
      decidedRound: state.currentRound,
    },
  };

  let nextPlayer = player;
  if (player.behavior) {
    const rel = { ...player.behavior.coachRelation };
    if (verdict === 'considerar') {
      rel.trust = clamp(rel.trust + 2, 5, 100);
      rel.respect = clamp(rel.respect + 3, 5, 100);
      rel.fairnessPerception = clamp(rel.fairnessPerception + 2, 5, 100);
    } else {
      rel.respect = clamp(rel.respect + 1, 5, 100);
      if (playerTraits.temperament <= 46 && playerTraits.professionalism < 70) {
        nextPlayer = { ...nextPlayer, morale: clamp(nextPlayer.morale - 1, 18, 99) };
      }
    }
    rel.lastUpdatedSeason = state.season;
    rel.lastUpdatedRound = state.currentRound;
    const derived = deriveCoachRelationStatus(rel);
    nextPlayer = recordPlayerMemory(
      {
        ...nextPlayer,
        behavior: {
          ...player.behavior,
          coachRelation: { ...rel, status: derived.status, statusLabel: derived.statusLabel },
        },
      },
      {
        id: `mem_tac_ref_${referral.id}`,
        season: state.season,
        round: state.currentRound,
        kind: 'decisao',
        summary: reasonText,
        sentiment: verdict === 'considerar' ? 'positivo' : 'neutro',
        impactWeight: 4,
      },
    );
  }

  return {
    state: {
      ...state,
      players: {
        ...state.players,
        [nextPlayer.id]: nextPlayer,
      },
      behaviorSystem: {
        ...sys,
        initiativeReferrals: upsertInitiativeReferral(sys.initiativeReferrals, updatedReferral),
      },
    },
    referral: updatedReferral,
    verdict,
  };
}

/**
 * Evaluates pending coach-bound referrals (`coach_tactical_suggestion` and
 * `coach_relationship_followup`) deterministically once per round.
 * Never mutates tactics, formation, or starterIds.
 */
export function processPendingCoachReferrals(
  state: GameState,
  completedRound: number,
): GameState {
  const sys = state.behaviorSystem;
  const userClub = state.clubs[state.userClubId];
  if (!sys?.initiativeReferrals || sys.initiativeReferrals.length === 0 || !userClub) {
    return state;
  }

  let current = state;
  const pendingIds = sys.initiativeReferrals
    .filter(
      (r) =>
        r.status === 'pendente' &&
        (r.kind === 'coach_tactical_suggestion' || r.kind === 'coach_relationship_followup') &&
        (current.season > r.createdSeason || completedRound >= r.createdRound),
    )
    .map((r) => r.id);

  for (const refId of pendingIds) {
    const curSys = current.behaviorSystem!;
    const ref = (curSys.initiativeReferrals || []).find((r) => r.id === refId);
    if (!ref || ref.status !== 'pendente') continue;

    if (ref.kind === 'coach_tactical_suggestion') {
      current = evaluateCoachTacticalSuggestion(current, refId).state;
      continue;
    }

    // Relationship follow-up acknowledgment by coach
    const player = current.players[ref.playerId];
    if (!player || player.clubId !== userClub.id || !isPlayerActive(player)) {
      const closedRef: PlayerInitiativeReferral = {
        ...ref,
        status: 'encerrada',
        updatedRound: completedRound,
        evaluationNote: 'Acompanhamento encerrado porque o atleta não está mais no elenco.',
      };
      current = {
        ...current,
        behaviorSystem: {
          ...curSys,
          initiativeReferrals: upsertInitiativeReferral(curSys.initiativeReferrals, closedRef),
        },
      };
      continue;
    }

    const rawCoach = current.owner?.coach ?? ensureClubCoach(userClub, current.worldSeed, current.season);
    const coach = ensureCoachPersonalityTraits(ensureCoachCompetencies(rawCoach));
    const patience = coach.personalityTraits!.patience;
    const trustGain = patience >= 58 ? 2 : 1;
    const note =
      patience >= 58
        ? `${coach.name} reforçou o acompanhamento próximo com ${player.name} nos treinos da semana.`
        : `${coach.name} registrou o alinhamento e manteve postura profissional com ${player.name}.`;

    const updatedRef: PlayerInitiativeReferral = {
      ...ref,
      status: 'avaliada',
      updatedRound: completedRound,
      evaluationNote: note,
      coachDecision: {
        coachName: coach.name,
        verdict: 'acompanhar',
        reason: note,
        decidedSeason: current.season,
        decidedRound: completedRound,
      },
    };

    let nextPlayer = player;
    if (player.behavior) {
      const rel = { ...player.behavior.coachRelation };
      rel.trust = clamp(rel.trust + trustGain, 5, 100);
      rel.lastUpdatedSeason = current.season;
      rel.lastUpdatedRound = completedRound;
      const derived = deriveCoachRelationStatus(rel);
      nextPlayer = recordPlayerMemory(
        {
          ...player,
          behavior: {
            ...player.behavior,
            coachRelation: { ...rel, status: derived.status, statusLabel: derived.statusLabel },
          },
        },
        {
          id: `mem_coach_fu_${ref.id}`,
          season: current.season,
          round: completedRound,
          kind: 'relacao',
          summary: note,
          sentiment: 'positivo',
          impactWeight: 3,
        },
      );
    }

    current = {
      ...current,
      players: {
        ...current.players,
        [nextPlayer.id]: nextPlayer,
      },
      behaviorSystem: {
        ...curSys,
        initiativeReferrals: upsertInitiativeReferral(curSys.initiativeReferrals, updatedRef),
      },
    };
  }

  return current;
}
