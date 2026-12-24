import type {
  ClubBehavioralSystemState,
  DialogueSituationKind,
  GameState,
  NewsArticle,
  PendingBehavioralSituation,
  Player,
} from '../types/game';
import { clamp, createSeededRng } from './deterministicRng';
import { isPlayerUnavailableDueToInjury } from './injuryEngine';
import { createBehavioralNewsArticle } from './newsEngine';
import {
  deriveCoachRelationStatus,
  getPersonalityTraits,
  MAX_PENDING_SITUATIONS,
  recordPlayerMemory,
} from './playerBehaviorCore';
import { isPlayerActive, isSeniorSquadPlayer } from './playerEligibility';
import { roundsElapsedAcrossSeasons } from './playerPersonalLeaveEngine';

/**
 * Player initiative & autonomy evaluation engine.
 * Reuses existing personality traits, memories, coach relationship, promises,
 * personal life, and pendingSituations without duplicating any subsystem.
 *
 * Strict governance: this module ONLY creates/validates/expires dialogue
 * initiatives. It NEVER executes transfers, loans, renewals, lineups, or tactics.
 */

export const MAX_INITIATIVE_COOLDOWN_ENTRIES = 120;
export const MAX_IGNORED_SITUATION_IDS = 60;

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
): { valid: boolean; reason?: string } {
  if (situation.resolved) {
    return { valid: false, reason: 'Esta solicitação já foi resolvida anteriormente.' };
  }
  if (state.currentRound > situation.expiresRound && state.season >= situation.createdSeason) {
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
      if (isStarter && (rel?.consecutiveBenchRounds ?? 0) === 0) {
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
  const rng = createSeededRng(
    `init_round_${state.worldSeed || 1}_s${state.season}_r${completedRound}`,
  );

  // Deterministic order by player ID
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

  const newSituations: Array<Omit<PendingBehavioralSituation, 'resolved'>> = [];
  const newsArticles: NewsArticle[] = [];
  const cooldownUpdates: Record<string, { season: number; round: number }> = {};

  for (const player of seniorCandidates) {
    if (newSituations.length >= availableSlots) break;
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

    // Personality-calibrated probability gate (keeps quiet players reserved & prevents hyperactive spam)
    const initiativeVoice =
      (traits.ambition - 55) * 0.002 +
      (55 - traits.temperament) * 0.001 +
      (traits.sociability - 55) * 0.001;
    const triggerChance = clamp(best.score * 0.55 + initiativeVoice, 0.06, 0.52);
    if (rng() >= triggerChance) continue;

    const cooldownKey = makeInitiativeCooldownKey(player.id, best.kind);
    const sitId = `sit_init_${state.season}_${completedRound}_${best.kind}_${player.id}`;
    if (existingOpenSituations.some((s) => s.id === sitId || (s.entityId === player.id && s.kind === best.kind))) {
      continue;
    }

    newSituations.push({
      id: sitId,
      targetType: 'player',
      entityId: player.id,
      entityName: player.name,
      entitySubtitle: `${player.position} · ${player.age} anos`,
      kind: best.kind,
      urgency: best.urgency,
      headline: best.headline,
      summary: best.summary,
      desiredOutcome: best.desiredOutcome,
      contextNote: best.contextNote,
      consequencesPreview: best.consequencesPreview,
      requiresCEODecision: best.requiresCEODecision,
      cooldownKey,
      createdSeason: state.season,
      createdRound: completedRound,
      expiresRound: state.currentRound + best.expiresDelta,
    });
    cooldownUpdates[cooldownKey] = { season: state.season, round: completedRound };

    if (best.newsHeadline && best.urgency === 'alta' && rng() < 0.35) {
      newsArticles.push(
        createBehavioralNewsArticle({
          id: `news_${sitId}`,
          season: state.season,
          round: completedRound,
          category: best.kind === 'pedido_transferencia' ? 'mercado' : 'diretoria',
          headline: best.newsHeadline,
          summary: best.summary,
          relatedClubId: userClub.id,
          relatedPlayerId: player.id,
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
