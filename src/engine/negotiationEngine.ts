import {
  Club,
  ClubTransferOffer,
  ConditionalBonusObligation,
  FinancialRecord,
  GameState,
  NegotiationHiddenLimits,
  NegotiationProximitySignal,
  NegotiationSession,
  NegotiationSystemState,
  NegotiationTurnEntry,
  PersonalContractOffer,
  Player,
  PlayerAgent,
  PlayerContractDetails,
  PlayerRolePromiseTracker,
  PromisedSquadRole,
  RelationshipQualityLabel,
  RelationshipRecord,
  SellOnClauseRecord,
  SquadImportanceLevel,
  TransferInstallmentSchedule,
} from '../types/game';
import { formatMoney } from '../utils/format';
import { clamp, createSeededRng } from './playerIdentityEngine';
import {
  isPlayerActive,
  isSeniorSquadPlayer,
  isUnattachedYouth,
  isYouthAcademyPlayer,
} from './worldPopulationEngine';
import { applyPermanentTransferWithEcosystem, computeClubEffectiveWeeklyWages } from './footballEcosystemEngine';
import { createConversationNewsArticle, createTransferNewsArticle, prependNewsArticles } from './newsEngine';
import { canExecuteMarketOperation } from './transferWindowRules';
import { canClubReleaseSeniorPlayer } from './tacticsEngine';
import { computePersonalLifeContractModifiers } from './playerBehaviorCore';
import {
  evaluateGoalkeeperProtectionAfterMove,
  evaluateSquadBalanceAfterMove,
  MIN_PROFESSIONAL_SQUAD_SIZE,
  PREFERRED_MIN_GOALKEEPERS,
} from './squadMinimumRule';

export const NEGOTIATION_SYSTEM_VERSION = 1;

export const PROMISED_ROLE_META: Record<
  PromisedSquadRole,
  {
    label: string;
    importance: SquadImportanceLevel;
    rank: number;
    expectedStartShare: number;
    description: string;
  }
> = {
  titular_importante: {
    label: 'Titular Importante',
    importance: 'Pilar do Elenco',
    rank: 5,
    expectedStartShare: 0.72,
    description: 'Referência técnica do time titular na maioria absoluta dos jogos.',
  },
  titular_regular: {
    label: 'Titular Regular',
    importance: 'Peça Central',
    rank: 4,
    expectedStartShare: 0.55,
    description: 'Presença frequente entre os 11 iniciais ao longo da temporada.',
  },
  rotacao: {
    label: 'Rotação',
    importance: 'Opção Frequente',
    rank: 3,
    expectedStartShare: 0.3,
    description: 'Alterna titularidade e banco conforme calendário e estratégia.',
  },
  reserva: {
    label: 'Reserva',
    importance: 'Composição de Elenco',
    rank: 2,
    expectedStartShare: 0.1,
    description: 'Opção de elenco para suprir ausências e entrar no decorrer das partidas.',
  },
  jovem_desenvolvimento: {
    label: 'Jovem em Desenvolvimento',
    importance: 'Projeto de Base',
    rank: 1,
    expectedStartShare: 0.08,
    description: 'Integração gradual ao profissional com foco em evolução esportiva.',
  },
};

export const PROMISED_ROLE_ORDER: PromisedSquadRole[] = [
  'titular_importante',
  'titular_regular',
  'rotacao',
  'reserva',
  'jovem_desenvolvimento',
];

export const PROXIMITY_SIGNAL_LABELS: Record<
  NegotiationProximitySignal,
  { label: string; tone: 'red' | 'amber' | 'sky' | 'emerald' | 'slate' }
> = {
  muito_distante: { label: 'Muito distante das expectativas', tone: 'red' },
  pouco_interessante: { label: 'Proposta pouco interessante', tone: 'amber' },
  considerando: { label: 'Estamos considerando', tone: 'sky' },
  proximo_acordo: { label: 'Estamos próximos de um acordo', tone: 'emerald' },
  ultima_oportunidade: { label: 'Última oportunidade', tone: 'red' },
  encerrada: { label: 'Negociação encerrada', tone: 'slate' },
  acordo_fechado: { label: 'Acordo fechado', tone: 'emerald' },
};

const AGENT_POOL: PlayerAgent[] = [
  { id: 'ag_mendes_br', name: 'Ricardo Bertolucci', agencyName: 'Atlântico Sports', feeAppetite: 0.11, patience: 3, loyaltyBias: 55, careerFocus: 70 },
  { id: 'ag_castro', name: 'Eduardo Castilho', agencyName: 'Vanguarda Futebol', feeAppetite: 0.08, patience: 4, loyaltyBias: 72, careerFocus: 78 },
  { id: 'ag_ferreira', name: 'Marcelo Nogueira', agencyName: 'Nogueira & Associados', feeAppetite: 0.1, patience: 3, loyaltyBias: 60, careerFocus: 62 },
  { id: 'ag_costa', name: 'Juliana Siqueira', agencyName: 'Horizonte Gestão', feeAppetite: 0.07, patience: 5, loyaltyBias: 82, careerFocus: 85 },
  { id: 'ag_prado', name: 'Fábio Rezende', agencyName: 'Apex Carreira', feeAppetite: 0.13, patience: 2, loyaltyBias: 35, careerFocus: 50 },
  { id: 'ag_valverde', name: 'Mateo Villalobos', agencyName: 'Cono Sur Football', feeAppetite: 0.09, patience: 4, loyaltyBias: 66, careerFocus: 74 },
  { id: 'ag_lopes', name: 'Henrique Tavares', agencyName: 'Tavares Pro', feeAppetite: 0.08, patience: 4, loyaltyBias: 75, careerFocus: 68 },
  { id: 'ag_silva', name: 'André Lacerda', agencyName: 'Lacerda Global', feeAppetite: 0.12, patience: 3, loyaltyBias: 48, careerFocus: 60 },
  { id: 'ag_moretti', name: 'Lorenzo Moretti', agencyName: 'Europa Prime', feeAppetite: 0.12, patience: 3, loyaltyBias: 52, careerFocus: 76 },
  { id: 'ag_beck', name: 'Lukas Schneider', agencyName: 'Rhein Talent Group', feeAppetite: 0.09, patience: 4, loyaltyBias: 70, careerFocus: 82 },
  { id: 'ag_diallo', name: 'Ibrahima Konaté Sr.', agencyName: 'AfriStar Management', feeAppetite: 0.08, patience: 4, loyaltyBias: 74, careerFocus: 79 },
  { id: 'ag_duarte', name: 'Camila Vasconcelos', agencyName: 'Planalto Esportes', feeAppetite: 0.07, patience: 5, loyaltyBias: 80, careerFocus: 80 },
];

const CLASSIC_DERBY_PAIRS: Array<[string, string]> = [
  ['flamengo', 'fluminense'],
  ['flamengo', 'vasco'],
  ['flamengo', 'botafogo'],
  ['fluminense', 'vasco'],
  ['palmeiras', 'corinthians'],
  ['palmeiras', 'sao_paulo'],
  ['corinthians', 'sao_paulo'],
  ['corinthians', 'santos'],
  ['gremio', 'internacional'],
  ['atletico_mg', 'cruzeiro'],
  ['bahia', 'vitoria'],
  ['athletico_pr', 'coritiba'],
  ['fortaleza', 'ceara'],
  ['real_madrid', 'barcelona'],
  ['real_madrid', 'atletico_madrid'],
  ['arsenal', 'chelsea'],
  ['arsenal', 'tottenham'],
  ['man_city', 'man_united'],
  ['liverpool', 'man_united'],
  ['milan', 'inter'],
  ['bayern', 'dortmund'],
];

function roundMoneyStep(amount: number, step = 10_000): number {
  if (amount <= 0) return 0;
  return Math.max(0, Math.round(amount / step) * step);
}

function roundWageStep(amount: number): number {
  if (amount <= 0) return 0;
  return Math.max(2_000, Math.round(amount / 1_000) * 1_000);
}

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

export function getClubRivalryLevel(clubA: Club | null | undefined, clubB: Club | null | undefined): number {
  if (!clubA || !clubB || clubA.id === clubB.id) return 0;
  const a = clubA.id.toLowerCase();
  const b = clubB.id.toLowerCase();
  for (const [x, y] of CLASSIC_DERBY_PAIRS) {
    if ((a === x && b === y) || (a === y && b === x)) return 2;
  }
  if (clubA.city && clubB.city && clubA.city.toLowerCase() === clubB.city.toLowerCase()) {
    return 2;
  }
  if (clubA.stateCode && clubB.stateCode && clubA.stateCode === clubB.stateCode && clubA.leagueId === clubB.leagueId) {
    return 1;
  }
  return 0;
}

export function getRelationshipQualitativeStatus(score: number): {
  label: RelationshipQualityLabel;
  tone: 'emerald' | 'sky' | 'slate' | 'amber' | 'red';
  description: string;
} {
  if (score >= 76) {
    return {
      label: 'Excelente',
      tone: 'emerald',
      description: 'Canal aberto e alto nível de confiança mútua.',
    };
  }
  if (score >= 60) {
    return {
      label: 'Boa',
      tone: 'sky',
      description: 'Histórico construtivo facilita conversas e flexibilidade.',
    };
  }
  if (score >= 42) {
    return {
      label: 'Neutra',
      tone: 'slate',
      description: 'Relação profissional padrão, guiada pelas condições da proposta.',
    };
  }
  if (score >= 26) {
    return {
      label: 'Desgastada',
      tone: 'amber',
      description: 'Atritos recentes ou rivalidade exigem propostas mais convincentes.',
    };
  }
  return {
    label: 'Ruim',
    tone: 'red',
    description: 'Forte desconfiança; pouca tolerância para ofertas abaixo do esperado.',
  };
}

export function createInitialNegotiationState(): NegotiationSystemState {
  const agents: Record<string, PlayerAgent> = {};
  for (const ag of AGENT_POOL) {
    agents[ag.id] = { ...ag };
  }
  return {
    version: NEGOTIATION_SYSTEM_VERSION,
    agents,
    playerAgentMap: {},
    agentRelations: {},
    playerRelations: {},
    clubRelations: {},
    sessions: {},
    installments: [],
    activeBonuses: [],
    sellOnClauses: [],
    processedLoanEventIds: [],
  };
}

export function migrateNegotiationState(state: GameState): GameState {
  const existing = state.negotiations;
  const base = createInitialNegotiationState();
  if (!existing) {
    return {
      ...state,
      negotiations: base,
    };
  }

  const mergedAgents: Record<string, PlayerAgent> = {
    ...base.agents,
    ...(existing.agents || {}),
  };

  return {
    ...state,
    negotiations: {
      version: NEGOTIATION_SYSTEM_VERSION,
      agents: mergedAgents,
      playerAgentMap: { ...(existing.playerAgentMap || {}) },
      agentRelations: { ...(existing.agentRelations || {}) },
      playerRelations: { ...(existing.playerRelations || {}) },
      clubRelations: { ...(existing.clubRelations || {}) },
      sessions: { ...(existing.sessions || {}) },
      installments: Array.isArray(existing.installments) ? [...existing.installments] : [],
      activeBonuses: Array.isArray(existing.activeBonuses) ? [...existing.activeBonuses] : [],
      sellOnClauses: Array.isArray(existing.sellOnClauses) ? [...existing.sellOnClauses] : [],
      processedLoanEventIds: Array.isArray(existing.processedLoanEventIds)
        ? [...existing.processedLoanEventIds]
        : [],
    },
  };
}

export function getAgentForPlayer(state: GameState, player: Player): PlayerAgent {
  const neg = state.negotiations;
  const mappedId = player.agentId || neg?.playerAgentMap?.[player.id];
  if (mappedId && neg?.agents?.[mappedId]) {
    return neg.agents[mappedId];
  }
  const idx = hashString(`agent_${player.id}_${player.region}`) % AGENT_POOL.length;
  return neg?.agents?.[AGENT_POOL[idx].id] || AGENT_POOL[idx];
}

export function getAgentRelationship(state: GameState, agentId: string): RelationshipRecord {
  const existing = state.negotiations?.agentRelations?.[agentId];
  if (existing) return existing;
  const userClub = state.clubs[state.userClubId];
  const repBonus = userClub ? clamp(Math.round((userClub.reputation - 68) * 0.28), -6, 8) : 0;
  return {
    entityId: agentId,
    entityType: 'agent',
    score: clamp(52 + repBonus, 32, 70),
    completedDeals: 0,
    failedNegotiations: 0,
    rejectedOffers: 0,
    promisesKept: 0,
    promisesBroken: 0,
    rivalryLevel: 0,
    lastInteractionSeason: state.season,
    lastInteractionRound: state.currentRound,
  };
}

export function getPlayerRelationship(state: GameState, playerId: string): RelationshipRecord {
  const existing = state.negotiations?.playerRelations?.[playerId];
  const trustScore = state.playerTrust?.[playerId];
  if (existing) {
    // Sync gently with president conversation trust if player is in user's club
    if (trustScore !== undefined && state.players[playerId]?.clubId === state.userClubId) {
      const blended = clamp(Math.round(existing.score * 0.65 + trustScore * 0.35), 5, 98);
      return { ...existing, score: blended };
    }
    return existing;
  }

  const player = state.players[playerId];
  const userClub = state.clubs[state.userClubId];
  const currentClub = player?.clubId ? state.clubs[player.clubId] : null;
  const rivalry = getClubRivalryLevel(userClub, currentClub);
  let baseScore = trustScore !== undefined ? trustScore : 52;
  if (rivalry === 2) baseScore -= 14;
  else if (rivalry === 1) baseScore -= 5;
  if (player && userClub && userClub.reputation >= (currentClub?.reputation ?? 60) + 10) {
    baseScore += 5;
  }

  return {
    entityId: playerId,
    entityType: 'player',
    score: clamp(baseScore, 15, 90),
    completedDeals: 0,
    failedNegotiations: 0,
    rejectedOffers: 0,
    promisesKept: 0,
    promisesBroken: 0,
    rivalryLevel: rivalry,
    lastInteractionSeason: state.season,
    lastInteractionRound: state.currentRound,
  };
}

export function getClubRelationship(state: GameState, otherClubId: string): RelationshipRecord {
  const existing = state.negotiations?.clubRelations?.[otherClubId];
  if (existing) return existing;
  const userClub = state.clubs[state.userClubId];
  const otherClub = state.clubs[otherClubId];
  const rivalry = getClubRivalryLevel(userClub, otherClub);
  const baseScore = rivalry === 2 ? 24 : rivalry === 1 ? 42 : 52;
  return {
    entityId: otherClubId,
    entityType: 'club',
    score: baseScore,
    completedDeals: 0,
    failedNegotiations: 0,
    rejectedOffers: 0,
    promisesKept: 0,
    promisesBroken: 0,
    rivalryLevel: rivalry,
    lastInteractionSeason: state.season,
    lastInteractionRound: state.currentRound,
    recentNote:
      rivalry === 2
        ? 'Rivalidade histórica pesa nas conversas entre as diretorias.'
        : rivalry === 1
          ? 'Concorrente regional direto.'
          : undefined,
  };
}

function updateRelationMap(
  map: Record<string, RelationshipRecord>,
  record: RelationshipRecord,
  delta: number,
  season: number,
  round: number,
  patch?: Partial<RelationshipRecord>,
): Record<string, RelationshipRecord> {
  return {
    ...map,
    [record.entityId]: {
      ...record,
      ...patch,
      score: clamp(record.score + delta, 5, 98),
      lastInteractionSeason: season,
      lastInteractionRound: round,
    },
  };
}

/**
 * Helper to adjust any of the 3 independent relationships cleanly in state (also exported for tests/events).
 */
export function adjustNegotiationRelationship(
  state: GameState,
  entityType: 'agent' | 'player' | 'club',
  entityId: string,
  delta: number,
  patch?: Partial<RelationshipRecord>,
): GameState {
  const migrated = migrateNegotiationState(state);
  const neg = migrated.negotiations!;
  if (entityType === 'agent') {
    const rec = getAgentRelationship(migrated, entityId);
    return {
      ...migrated,
      negotiations: {
        ...neg,
        agentRelations: updateRelationMap(neg.agentRelations, rec, delta, state.season, state.currentRound, patch),
      },
    };
  }
  if (entityType === 'player') {
    const rec = getPlayerRelationship(migrated, entityId);
    const nextMap = updateRelationMap(neg.playerRelations, rec, delta, state.season, state.currentRound, patch);
    const nextTrust = { ...(migrated.playerTrust || {}) };
    if (migrated.players[entityId]?.clubId === migrated.userClubId) {
      nextTrust[entityId] = nextMap[entityId].score;
    }
    return {
      ...migrated,
      playerTrust: nextTrust,
      negotiations: {
        ...neg,
        playerRelations: nextMap,
      },
    };
  }
  const rec = getClubRelationship(migrated, entityId);
  return {
    ...migrated,
    negotiations: {
      ...neg,
      clubRelations: updateRelationMap(neg.clubRelations, rec, delta, state.season, state.currentRound, patch),
    },
  };
}

export function validateNegotiationEligibility(
  state: GameState,
  playerId: string,
): { ok: boolean; reason?: string } {
  const player = state.players[playerId];
  if (!player) {
    return { ok: false, reason: 'Jogador não encontrado na base de dados.' };
  }
  if (!isPlayerActive(player)) {
    return { ok: false, reason: `${player.name} já encerrou a carreira e não pode receber propostas.` };
  }
  if (player.clubId === state.userClubId) {
    return { ok: false, reason: `${player.name} já possui contrato ativo com o seu clube (evitando contrato duplicado).` };
  }
  if (player.activeLoan) {
    return {
      ok: false,
      reason: `${player.name} está emprestado ao ${player.activeLoan.loanClubName} até o fim da Temporada ${player.activeLoan.endSeason}.`,
    };
  }
  if (isUnattachedYouth(player)) {
    return {
      ok: false,
      reason: `${player.name} pertence à rede de captação de base e deve ser abordado pelo painel de Captação Regional.`,
    };
  }
  if (isYouthAcademyPlayer(player) && player.age < 17) {
    return {
      ok: false,
      reason: `${player.name} ainda está em formação inicial (${player.age} anos) e não está liberado para negociação profissional.`,
    };
  }

  // Enforce seasonal transfer window for inter-club negotiations; free agents stay open year-round
  if (player.clubId !== null) {
    const winCheck = canExecuteMarketOperation(state, 'transfer');
    if (!winCheck.allowed) {
      return {
        ok: false,
        reason: winCheck.reason,
      };
    }
    if (isSeniorSquadPlayer(player)) {
      const sellingClub = state.clubs[player.clubId];
      const sellerSquad = Object.values(state.players).filter(
        (p) => p.clubId === player.clubId && isSeniorSquadPlayer(p),
      );
      const releaseCheck = canClubReleaseSeniorPlayer(
        sellerSquad,
        player,
        state.currentRound,
        state.season,
      );
      if (!releaseCheck.allowed) {
        return {
          ok: false,
          reason: `${sellingClub?.shortName || 'O clube vendedor'} não pode negociar ${player.name}: ficaria com apenas ${releaseCheck.eligibleAfter} profissionais aptos a jogar (mínimo: 11).`,
        };
      }
      const gkReleaseCheck = evaluateGoalkeeperProtectionAfterMove({
        currentSquad: sellerSquad,
        outgoingPlayer: player,
        currentRound: state.currentRound,
        currentSeason: state.season,
        requirePreferredDepth: false,
      });
      if (!gkReleaseCheck.allowed) {
        return {
          ok: false,
          reason: `${sellingClub?.shortName || 'O clube vendedor'} não pode negociar ${player.name}: ficaria sem goleiro profissional apto a jogar (mínimo: 1).`,
        };
      }
    }
  }

  const existing = state.negotiations?.sessions?.[playerId];
  if (
    existing &&
    existing.stage === 'encerrada' &&
    existing.cooldownUntilSeason !== undefined &&
    existing.cooldownUntilRound !== undefined
  ) {
    const expired =
      state.season > existing.cooldownUntilSeason ||
      (state.season === existing.cooldownUntilSeason && state.currentRound >= existing.cooldownUntilRound);
    if (!expired) {
      return {
        ok: false,
        reason: `As conversas por ${player.name} foram encerradas recentemente. Aguarde até T${existing.cooldownUntilSeason} · S${existing.cooldownUntilRound} para retomar contato.`,
      };
    }
  }

  return { ok: true };
}

export function getEligibleSwapPlayers(
  state: GameState,
  sellingClub: Club | null,
  targetPlayer?: Player | null,
): Player[] {
  if (!sellingClub) return [];
  const userClub = state.clubs[state.userClubId];
  const userSquad = Object.values(state.players).filter(
    (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p),
  );
  const incomingPlayers =
    targetPlayer && isSeniorSquadPlayer(targetPlayer) ? [targetPlayer] : [];
  // A 1-for-1 swap is squad-size neutral (net 0), so clubs at the 32-player floor can still propose swaps.
  // GK-for-GK swaps justify releasing a 2nd GK because a replacement arrives atomically.
  return userSquad
    .filter((p) => {
      if (p.activeLoan) return false;
      if (!canClubReleaseSeniorPlayer(userSquad, p, state.currentRound, state.season).allowed) {
        return false;
      }
      if (
        !evaluateGoalkeeperProtectionAfterMove({
          currentSquad: userSquad,
          outgoingPlayer: p,
          incomingPlayers,
          currentRound: state.currentRound,
          currentSeason: state.season,
          requirePreferredDepth: true,
        }).allowed
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => b.marketValue - a.marketValue);
}

function getLeagueStandingRank(state: GameState, club: Club): number {
  const table = state.standings[club.leagueId];
  if (!table) return 6;
  const sorted = Object.values(table).sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.won !== a.won) return b.won - a.won;
    return (b.goalsFor - b.goalsAgainst) - (a.goalsFor - a.goalsAgainst);
  });
  const idx = sorted.findIndex((s) => s.clubId === club.id);
  return idx >= 0 ? idx + 1 : 6;
}

function computeHiddenLimits(
  state: GameState,
  player: Player,
  sellingClub: Club | null,
  agent: PlayerAgent,
  clubRel: RelationshipRecord | null,
  playerRel: RelationshipRecord,
  agentRel: RelationshipRecord,
): NegotiationHiddenLimits {
  const buyingClub = state.clubs[state.userClubId];
  const buyerLeague = state.leagues.find((l) => l.id === buyingClub.leagueId);
  const sellerLeague = sellingClub
    ? state.leagues.find((l) => l.id === sellingClub.leagueId)
    : null;
  const rng = createSeededRng(`neg_limits_${player.id}_${buyingClub.id}_${state.season}`);
  const jitter = 0.96 + rng() * 0.08;

  // 1. Seller hidden valuation
  let sellerMinNetValue = 0;
  let sellerTargetValue = 0;
  let sellerMaxInstallmentShare = 0.55;
  let sellerPrefersCash = false;
  let sellerMaxPatience = 4;

  if (sellingClub) {
    const isStarterAtSeller = sellingClub.tactics.starterIds.includes(player.id);
    const sellerSquad = Object.values(state.players).filter(
      (p) => p.clubId === sellingClub.id && isSeniorSquadPlayer(p),
    );
    const samePosCount = sellerSquad.filter((p) => p.position === player.position).length;
    const sellerWageBill = computeClubEffectiveWeeklyWages(sellingClub.id, state.players).totalWeeklyWages;
    const financiallyStressed =
      sellingClub.balance < sellerWageBill * 8 || sellingClub.balance < 1_500_000;
    sellerPrefersCash = financiallyStressed || sellingClub.balance < 4_000_000;

    let mult = 1.05;
    if (player.isTransferListed) mult -= 0.16;
    if (isStarterAtSeller) mult += 0.14;
    if (samePosCount <= 2) mult += 0.09; // scarce position
    if (player.contractYears <= 1) mult -= 0.18;
    else if (player.contractYears === 2) mult -= 0.06;
    else if (player.contractYears >= 4) mult += 0.08;
    if (player.age <= 22 && player.potential >= 80) mult += 0.1;
    if (financiallyStressed) mult -= 0.1;

    // Rivalry & club relationship (influences, never sole factor)
    const relScore = clubRel?.score ?? 50;
    const rivalry = clubRel?.rivalryLevel ?? getClubRivalryLevel(buyingClub, sellingClub);
    if (rivalry === 2) mult += 0.14;
    else if (rivalry === 1) mult += 0.05;
    // Relationship shifts valuation by at most +/- 9%
    mult += clamp((50 - relScore) * 0.0018, -0.09, 0.09);

    sellerMinNetValue = roundMoneyStep(player.marketValue * clamp(mult, 0.72, 1.55) * jitter);
    sellerTargetValue = roundMoneyStep(sellerMinNetValue * (1.14 + (rivalry === 2 ? 0.06 : 0)));
    sellerMaxInstallmentShare = sellerPrefersCash ? 0.35 : 0.6;
    sellerMaxPatience = clamp(
      3 + (relScore >= 65 ? 1 : 0) - (rivalry === 2 ? 1 : 0) + (player.isTransferListed ? 1 : 0),
      2,
      5,
    );
  }

  // 2. Player sporting interest, minimum role & wage expectations
  const buyerSquad = Object.values(state.players).filter(
    (p) => p.clubId === buyingClub.id && isSeniorSquadPlayer(p),
  );
  const buyerAvgOvr =
    buyerSquad.length > 0
      ? buyerSquad.reduce((s, p) => s + p.overall, 0) / buyerSquad.length
      : 68;
  const samePosAtBuyer = buyerSquad
    .filter((p) => p.position === player.position)
    .sort((a, b) => b.overall - a.overall);
  const topRivalAtPos = samePosAtBuyer[0]?.overall ?? 60;

  const buyerRank = getLeagueStandingRank(state, buyingClub);
  const repDiff = buyingClub.reputation - (sellingClub?.reputation ?? Math.max(55, player.overall - 6));
  const tierDiff = (sellerLeague?.tier ?? 2) - (buyerLeague?.tier ?? 2); // positive = moving UP a tier

  let sportingInterest = 56;
  sportingInterest += clamp(repDiff * 1.15, -24, 24);
  sportingInterest += clamp(tierDiff * 9, -18, 18);
  sportingInterest += buyerRank <= 3 ? 8 : buyerRank <= 6 ? 3 : buyerRank >= 10 ? -6 : 0;
  sportingInterest += (buyingClub.facilities.training - 3) * 3;
  if (!sellingClub) sportingInterest += 14; // free agents are motivated to find a club
  if (player.isTransferListed) sportingInterest += 10;
  if (player.overall >= topRivalAtPos - 1) sportingInterest += 7; // clear path to playing time
  else if (player.overall < topRivalAtPos - 6) sportingInterest -= 8;

  if (player.ambition === 'Quer jogar em um clube maior') {
    sportingInterest += repDiff >= 4 ? 10 : repDiff <= -5 ? -14 : -3;
  }
  if (player.specialTraits?.includes('Leal ao clube') && sellingClub) {
    sportingInterest -= 12;
  }
  if (playerRel.rivalryLevel === 2) {
    sportingInterest -= 12;
  }
  // Relationship with player shifts sporting openness by up to +/-12
  sportingInterest += clamp(Math.round((playerRel.score - 50) * 0.24), -12, 12);

  // Personal life & family stability influence relocation openness modestly (0 when neutral/missing)
  const personalMods = computePersonalLifeContractModifiers(state, player);
  if (personalMods.hasPersonalLifeData) {
    if (sellingClub) {
      sportingInterest += clamp(Math.round(personalMods.transferOutWillingnessDelta * 0.65), -10, 10);
      if (buyingClub.country !== sellingClub.country) {
        sportingInterest += Math.round(personalMods.abroadRelocationPenalty * 0.75);
      }
    } else {
      sportingInterest += clamp(Math.round(personalMods.sportingInterestDelta * 0.5), -6, 6);
    }
  }
  sportingInterest = clamp(sportingInterest, 12, 96);

  // Expected minimum squad role rank (1..5)
  let playerMinRoleRank = 3; // rotacao default
  const ovrGapVsTeam = player.overall - buyerAvgOvr;
  if (ovrGapVsTeam >= 5 || player.ambition === 'Quer ser a estrela do time') {
    playerMinRoleRank = 5; // titular_importante
  } else if (ovrGapVsTeam >= 0 || player.ambition === 'Quer ser titular') {
    playerMinRoleRank = 4; // titular_regular
  } else if (player.age <= 20 && ovrGapVsTeam <= -4) {
    playerMinRoleRank = 1; // jovem_desenvolvimento
  } else if (player.ambition === 'Aceita ser reserva' || ovrGapVsTeam <= -5) {
    playerMinRoleRank = 2; // reserva
  }

  // Wage expectations
  const isFreeAgent = !sellingClub;
  let wageMult = isFreeAgent ? 1.02 : 1.08;
  if (player.ambition === 'Deseja aumentar seu salário') wageMult += 0.14;
  if (sportingInterest < 45) wageMult += 0.12;
  else if (sportingInterest >= 75) wageMult -= 0.06;
  // Player & agent relationship shifts wage expectation modestly (max +/- 9%)
  wageMult += clamp((50 - playerRel.score) * 0.0014 + (50 - agentRel.score) * 0.0008, -0.09, 0.09);
  // Bounded personal life wage expectation multiplier (1.0 when neutral/missing)
  wageMult *= personalMods.wageExpectationMultiplier;

  const playerMinWage = roundWageStep(Math.max(4_000, player.wage * clamp(wageMult, 0.88, 1.48) * jitter));
  const playerTargetWage = roundWageStep(playerMinWage * 1.15);

  // Luvas (signing bonus) — especially meaningful for free agents!
  const baseSigningBonus = isFreeAgent
    ? Math.max(playerMinWage * 10, Math.round(player.marketValue * 0.14))
    : Math.max(playerMinWage * 3, Math.round(player.marketValue * 0.04));
  const playerMinSigningBonus = roundMoneyStep(
    baseSigningBonus * (player.ambition === 'Deseja aumentar seu salário' ? 1.18 : 1.0) * (1 + (50 - agentRel.score) * 0.002),
    5_000,
  );

  // Agent commission expectations (scaled to club liquidity & agent feeAppetite)
  const annualWageBase = playerMinWage * 32;
  const rawAgentComm = roundMoneyStep(
    (annualWageBase * agent.feeAppetite + playerMinSigningBonus * 0.25) *
      (1 + clamp((50 - agentRel.score) * 0.003, -0.15, 0.18)),
    5_000,
  );
  const clubLiquidRef = Math.max(0, Math.min(buyingClub.balance, buyingClub.transferBudget + buyingClub.balance * 0.25));
  const agentMinCommission =
    clubLiquidRef < 150_000 ? 0 : Math.min(rawAgentComm, roundMoneyStep(clubLiquidRef * 0.08, 5_000));
  const agentTargetCommission = roundMoneyStep(agentMinCommission * 1.25, 5_000);
  const agentMinPackageValue = Math.round(
    annualWageBase * 2 + playerMinSigningBonus + agentMinCommission,
  );

  const playerMaxPatience = clamp(
    3 + (playerRel.score >= 65 ? 1 : 0) - (player.specialTraits?.includes('Temperamental') ? 1 : 0),
    2,
    5,
  );
  const agentPatienceLeft = clamp(
    agent.patience + (agentRel.score >= 70 ? 1 : agentRel.score <= 30 ? -1 : 0),
    2,
    5,
  );

  return {
    sellerMinNetValue,
    sellerTargetValue,
    sellerMaxInstallmentShare,
    sellerPrefersCash,
    sellerPatienceLeft: sellerMaxPatience,
    sellerMaxPatience,
    playerMinWage,
    playerTargetWage,
    playerMinSigningBonus,
    playerMinRoleRank,
    playerSportingInterest: sportingInterest,
    playerPatienceLeft: playerMaxPatience,
    playerMaxPatience,
    agentMinCommission,
    agentTargetCommission,
    agentMinPackageValue,
    agentPatienceLeft,
  };
}

export function getDefaultClubOffer(state: GameState, player: Player): ClubTransferOffer {
  const buyingClub = state.clubs[state.userClubId];
  const baseTarget = Math.max(100_000, roundMoneyStep(player.marketValue * (player.isTransferListed ? 0.85 : 0.98)));
  const maxCash = Math.max(0, Math.min(buyingClub.transferBudget, buyingClub.balance));
  const upfront = Math.min(roundMoneyStep(baseTarget * 0.7), roundMoneyStep(maxCash * 0.85));
  const remaining = Math.max(0, roundMoneyStep(baseTarget - upfront));
  return {
    upfrontFee: upfront,
    installmentsTotal: remaining,
    installmentSeasons: 2,
    performanceAddOns: roundMoneyStep(baseTarget * 0.08),
    sellOnPct: player.age <= 23 ? 10 : 0,
    includedPlayerId: null,
  };
}

export function getDefaultPersonalOffer(state: GameState, player: Player): PersonalContractOffer {
  const isFreeAgent = player.clubId === null;
  const buyingClub = state.clubs[state.userClubId];
  const squad = Object.values(state.players).filter(
    (p) => p.clubId === buyingClub.id && isSeniorSquadPlayer(p),
  );
  const avgOvr = squad.length > 0 ? squad.reduce((s, p) => s + p.overall, 0) / squad.length : 68;
  const suggestedRole: PromisedSquadRole =
    player.overall >= avgOvr + 5
      ? 'titular_importante'
      : player.overall >= avgOvr
        ? 'titular_regular'
        : player.age <= 20
          ? 'jovem_desenvolvimento'
          : 'rotacao';

  const weeklyWage = roundWageStep(Math.max(4_000, player.wage * 1.08));
  const signingBonus = isFreeAgent
    ? roundMoneyStep(Math.max(weeklyWage * 10, player.marketValue * 0.14), 5_000)
    : roundMoneyStep(Math.max(weeklyWage * 3, player.marketValue * 0.04), 5_000);
  const agentCommission = buyingClub.balance >= 200_000
    ? roundMoneyStep(weeklyWage * 3, 5_000)
    : 0;

  const personalMods = computePersonalLifeContractModifiers(state, player);
  const baseYears = player.age >= 32 ? 2 : 3;
  const suggestedYears =
    personalMods.preferredYearsDelta > 0 && player.age <= 31
      ? clamp(baseYears + 1, 1, 4)
      : baseYears;

  return {
    weeklyWage,
    contractYears: suggestedYears,
    signingBonus,
    agentCommission,
    appearanceBonus: roundMoneyStep(weeklyWage * 2, 5_000),
    goalAssistBonus:
      player.position === 'ATA' || player.position === 'PD' || player.position === 'PE' || player.position === 'MEI'
        ? roundMoneyStep(weeklyWage * 2.5, 5_000)
        : 0,
    titleBonus: roundMoneyStep(weeklyWage * 3, 5_000),
    performanceBonus: roundMoneyStep(weeklyWage * 2, 5_000),
    promisedRole: suggestedRole,
    squadImportance: PROMISED_ROLE_META[suggestedRole].importance,
    releaseClause: 0,
    promotionWageRisePct: buyingClub.leagueId !== 'br_a' && buyingClub.leagueId.startsWith('br_') ? 10 : 0,
  };
}

export function openOrResumeNegotiation(
  state: GameState,
  playerId: string,
): { state: GameState; session: NegotiationSession | null; error?: string } {
  const migrated = migrateNegotiationState(state);
  const check = validateNegotiationEligibility(migrated, playerId);
  if (!check.ok) {
    return { state: migrated, session: null, error: check.reason };
  }

  const neg = migrated.negotiations!;
  const player = migrated.players[playerId];
  const sellingClub = player.clubId ? migrated.clubs[player.clubId] || null : null;
  const existing = neg.sessions[playerId];

  // Reuse active in-progress session if still matching the player's current club status
  if (
    existing &&
    (existing.stage === 'clube' || existing.stage === 'pessoal') &&
    existing.sellingClubId === (sellingClub?.id ?? null)
  ) {
    return { state: migrated, session: existing };
  }

  const agent = getAgentForPlayer(migrated, player);
  const agentRel = getAgentRelationship(migrated, agent.id);
  const playerRel = getPlayerRelationship(migrated, player.id);
  const clubRel = sellingClub ? getClubRelationship(migrated, sellingClub.id) : null;
  const hiddenLimits = computeHiddenLimits(
    migrated,
    player,
    sellingClub,
    agent,
    clubRel,
    playerRel,
    agentRel,
  );

  const isFreeAgent = !sellingClub;
  const session: NegotiationSession = {
    id: `neg_${migrated.season}_${migrated.currentRound}_${player.id}`,
    playerId: player.id,
    sellingClubId: sellingClub?.id ?? null,
    agentId: agent.id,
    isFreeAgent,
    stage: isFreeAgent ? 'pessoal' : 'clube',
    startedSeason: migrated.season,
    startedRound: migrated.currentRound,
    lastUpdatedSeason: migrated.season,
    lastUpdatedRound: migrated.currentRound,
    clubAttempts: 0,
    personalAttempts: 0,
    clubSignal: isFreeAgent ? 'acordo_fechado' : 'considerando',
    personalSignal: 'considerando',
    clubReaction: isFreeAgent
      ? 'Atleta sem vínculo contratual — negociação direta com jogador e empresário.'
      : `${sellingClub.name} aguarda sua proposta oficial pelos direitos de ${player.name}.`,
    playerReaction: isFreeAgent
      ? `${player.name} está livre no mercado e aberto a ouvir o projeto esportivo e salarial.`
      : `Aguardando liberação entre os clubes para iniciar conversas sobre termos pessoais.`,
    agentReaction: `${agent.name} (${agent.agencyName}) representa ${player.name} nesta tratativa.`,
    lastClubOffer: null,
    clubCounterOffer: null,
    agreedClubOffer: isFreeAgent
      ? {
          upfrontFee: 0,
          installmentsTotal: 0,
          installmentSeasons: 1,
          performanceAddOns: 0,
          sellOnPct: 0,
          includedPlayerId: null,
        }
      : null,
    lastPersonalOffer: null,
    personalCounterOffer: null,
    agreedPersonalOffer: null,
    history: [
      {
        id: `nt_open_${player.id}_${migrated.season}_${migrated.currentRound}`,
        round: migrated.currentRound,
        season: migrated.season,
        phase: isFreeAgent ? 'pessoal' : 'clube',
        actor: 'sistema',
        signal: 'considerando',
        message: isFreeAgent
          ? `Mesa aberta diretamente com ${player.name} e seu representante ${agent.name} (jogador livre, sem taxa de transferência).`
          : `Mesa aberta com ${sellingClub.name} pelos direitos federativos de ${player.name}.`,
      },
    ],
    hiddenLimits,
  };

  const nextState: GameState = {
    ...migrated,
    players: {
      ...migrated.players,
      [player.id]: player.agentId ? player : { ...player, agentId: agent.id },
    },
    negotiations: {
      ...neg,
      playerAgentMap: {
        ...neg.playerAgentMap,
        [player.id]: agent.id,
      },
      agentRelations: {
        ...neg.agentRelations,
        [agent.id]: agentRel,
      },
      playerRelations: {
        ...neg.playerRelations,
        [player.id]: playerRel,
      },
      clubRelations: sellingClub && clubRel
        ? { ...neg.clubRelations, [sellingClub.id]: clubRel }
        : neg.clubRelations,
      sessions: {
        ...neg.sessions,
        [player.id]: session,
      },
    },
  };

  return { state: nextState, session };
}

export interface FinancialCommitmentSummary {
  upfrontTransferFee: number;
  futureInstallmentsTotal: number;
  installmentsPerSeason: number;
  installmentSeasons: number;
  signingBonus: number;
  agentCommission: number;
  totalImmediateCashOut: number;
  weeklyWage: number;
  contractYears: number;
  totalGuaranteedWages: number;
  conditionalBonusesMax: number;
  totalGuaranteedCommitment: number;
  totalMaximumCommitment: number;
  sellOnPct: number;
  includedPlayerName: string | null;
}

export function computeFinancialCommitmentSummary(
  state: GameState,
  clubOffer: ClubTransferOffer | null,
  personalOffer: PersonalContractOffer | null,
): FinancialCommitmentSummary {
  const upfrontTransferFee = Math.max(0, Math.round(clubOffer?.upfrontFee ?? 0));
  const futureInstallmentsTotal = Math.max(0, Math.round(clubOffer?.installmentsTotal ?? 0));
  const installmentSeasons = clubOffer?.installmentSeasons ?? 1;
  const installmentsPerSeason =
    futureInstallmentsTotal > 0 ? Math.round(futureInstallmentsTotal / installmentSeasons) : 0;
  const clubAddOns = Math.max(0, Math.round(clubOffer?.performanceAddOns ?? 0));

  const signingBonus = Math.max(0, Math.round(personalOffer?.signingBonus ?? 0));
  const agentCommission = Math.max(0, Math.round(personalOffer?.agentCommission ?? 0));
  const weeklyWage = Math.max(0, Math.round(personalOffer?.weeklyWage ?? 0));
  const contractYears = Math.max(1, Math.round(personalOffer?.contractYears ?? 3));
  const totalGuaranteedWages = weeklyWage * 32 * contractYears;

  const playerCondBonuses =
    Math.max(0, Math.round(personalOffer?.appearanceBonus ?? 0)) +
    Math.max(0, Math.round(personalOffer?.goalAssistBonus ?? 0)) +
    Math.max(0, Math.round(personalOffer?.titleBonus ?? 0)) +
    Math.max(0, Math.round(personalOffer?.performanceBonus ?? 0));

  const conditionalBonusesMax = clubAddOns + playerCondBonuses;
  const totalImmediateCashOut = upfrontTransferFee + signingBonus + agentCommission;
  const totalGuaranteedCommitment =
    totalImmediateCashOut + futureInstallmentsTotal + totalGuaranteedWages;
  const totalMaximumCommitment = totalGuaranteedCommitment + conditionalBonusesMax;
  const includedPlayerName = clubOffer?.includedPlayerId
    ? state.players[clubOffer.includedPlayerId]?.name ?? null
    : null;

  return {
    upfrontTransferFee,
    futureInstallmentsTotal,
    installmentsPerSeason,
    installmentSeasons,
    signingBonus,
    agentCommission,
    totalImmediateCashOut,
    weeklyWage,
    contractYears,
    totalGuaranteedWages,
    conditionalBonusesMax,
    totalGuaranteedCommitment,
    totalMaximumCommitment,
    sellOnPct: clubOffer?.sellOnPct ?? 0,
    includedPlayerName,
  };
}

function evaluateClubOfferNetValue(
  state: GameState,
  player: Player,
  sellingClub: Club,
  offer: ClubTransferOffer,
  limits: NegotiationHiddenLimits,
): {
  effectiveValue: number;
  swapValue: number;
  installmentPenalty: number;
  bottleneck: 'valor' | 'parcelamento' | 'avista';
} {
  const upfront = Math.max(0, offer.upfrontFee);
  const inst = Math.max(0, offer.installmentsTotal);
  const totalFixed = upfront + inst;
  const instShare = totalFixed > 0 ? inst / totalFixed : 0;

  // Discount future installments depending on seller liquidity preference
  const instDiscount = limits.sellerPrefersCash
    ? offer.installmentSeasons === 3
      ? 0.72
      : offer.installmentSeasons === 2
        ? 0.8
        : 0.88
    : offer.installmentSeasons === 3
      ? 0.84
      : offer.installmentSeasons === 2
        ? 0.9
        : 0.94;

  const excessInstPenalty =
    instShare > limits.sellerMaxInstallmentShare
      ? (instShare - limits.sellerMaxInstallmentShare) * totalFixed * 0.45
      : 0;

  const addOnValue = Math.round(Math.max(0, offer.performanceAddOns) * 0.58);

  // Sell-on clause value is higher for younger players with resale upside
  const resaleFactor = player.age <= 21 ? 0.0085 : player.age <= 25 ? 0.0055 : 0.0022;
  const sellOnValue = Math.round(player.marketValue * clamp(offer.sellOnPct, 0, 30) * resaleFactor);

  // Included swap player valuation
  let swapValue = 0;
  if (offer.includedPlayerId) {
    const swapPlayer = state.players[offer.includedPlayerId];
    if (swapPlayer && swapPlayer.clubId === state.userClubId && isSeniorSquadPlayer(swapPlayer) && !swapPlayer.activeLoan) {
      const sellerSquad = Object.values(state.players).filter(
        (p) => p.clubId === sellingClub.id && isSeniorSquadPlayer(p),
      );
      const sellerSamePos = sellerSquad.filter((p) => p.position === swapPlayer.position);
      const sellerPosNeed = sellerSamePos.length <= 2 ? 0.88 : 0.74;
      const repFit = Math.abs(swapPlayer.overall - sellingClub.reputation) <= 12 ? 1.0 : 0.82;
      swapValue = Math.round(swapPlayer.marketValue * sellerPosNeed * repFit);
    }
  }

  const effectiveValue = Math.round(
    upfront + inst * instDiscount + addOnValue + sellOnValue + swapValue - excessInstPenalty,
  );

  let bottleneck: 'valor' | 'parcelamento' | 'avista' = 'valor';
  if (excessInstPenalty > 0 && upfront + inst >= limits.sellerMinNetValue * 0.92) {
    bottleneck = 'parcelamento';
  } else if (limits.sellerPrefersCash && upfront < limits.sellerMinNetValue * 0.55) {
    bottleneck = 'avista';
  }

  return {
    effectiveValue,
    swapValue,
    installmentPenalty: Math.round(excessInstPenalty),
    bottleneck,
  };
}

function buildCoherentClubCounterOffer(
  offer: ClubTransferOffer,
  limits: NegotiationHiddenLimits,
  relScore: number,
  effectiveValue: number,
  swapValue: number,
  attempts: number,
): ClubTransferOffer {
  // Concession toward user's offer scales with relationship and rounds without dropping below sellerMinNetValue
  const flexibility = clamp(0.28 + (relScore - 50) * 0.003 + attempts * 0.08, 0.18, 0.62);
  const desiredNet = Math.max(
    limits.sellerMinNetValue,
    Math.round(limits.sellerTargetValue - (limits.sellerTargetValue - Math.max(effectiveValue, limits.sellerMinNetValue * 0.85)) * flexibility),
  );
  const cashGap = Math.max(50_000, desiredNet - swapValue);
  const preferredUpfrontRatio = limits.sellerPrefersCash ? 0.78 : 0.62;
  const counterUpfront = roundMoneyStep(cashGap * preferredUpfrontRatio);
  const counterInst = Math.max(0, roundMoneyStep(cashGap - counterUpfront));
  const counterAddOns = roundMoneyStep(
    Math.max(offer.performanceAddOns, cashGap * 0.08),
  );
  const counterSellOn =
    offer.sellOnPct > 0
      ? Math.min(25, offer.sellOnPct)
      : limits.sellerPrefersCash
        ? 10
        : 5;

  return {
    upfrontFee: counterUpfront,
    installmentsTotal: counterInst,
    installmentSeasons: limits.sellerPrefersCash ? 1 : offer.installmentSeasons,
    performanceAddOns: counterAddOns,
    sellOnPct: counterSellOn,
    includedPlayerId: offer.includedPlayerId,
  };
}

export function submitClubOffer(
  state: GameState,
  playerId: string,
  rawOffer: ClubTransferOffer,
): {
  state: GameState;
  session: NegotiationSession | null;
  accepted: boolean;
  error?: string;
} {
  const opened = openOrResumeNegotiation(state, playerId);
  if (!opened.session) {
    return { state: opened.state, session: null, accepted: false, error: opened.error };
  }
  const working = opened.state;
  const neg = working.negotiations!;
  const session = opened.session;

  if (session.stage !== 'clube' || !session.sellingClubId) {
    return {
      state: working,
      session,
      accepted: session.stage === 'pessoal',
      error: session.isFreeAgent
        ? 'Jogador livre não exige negociação entre clubes.'
        : 'A etapa entre clubes já foi encerrada.',
    };
  }

  const player = working.players[playerId];
  const buyingClub = working.clubs[working.userClubId];
  const sellingClub = working.clubs[session.sellingClubId];
  if (!player || !sellingClub) {
    return { state: working, session, accepted: false, error: 'Clube vendedor indisponível.' };
  }
  if (isSeniorSquadPlayer(player)) {
    const sellerSquad = Object.values(working.players).filter(
      (p) => p.clubId === sellingClub.id && isSeniorSquadPlayer(p),
    );
    const releaseCheck = canClubReleaseSeniorPlayer(
      sellerSquad,
      player,
      working.currentRound,
      working.season,
    );
    if (!releaseCheck.allowed) {
      return {
        state: working,
        session,
        accepted: false,
        error: `${sellingClub.shortName} não pode liberar ${player.name}: restariam apenas ${releaseCheck.eligibleAfter} profissionais aptos a jogar (mínimo: 11).`,
      };
    }
    // Seller GK operational check runs below once swap replacement is resolved
  }

  const offer: ClubTransferOffer = {
    upfrontFee: Math.max(0, Math.round(rawOffer.upfrontFee)),
    installmentsTotal: Math.max(0, Math.round(rawOffer.installmentsTotal)),
    installmentSeasons: ([1, 2, 3].includes(rawOffer.installmentSeasons)
      ? rawOffer.installmentSeasons
      : 2) as 1 | 2 | 3,
    performanceAddOns: Math.max(0, Math.round(rawOffer.performanceAddOns)),
    sellOnPct: clamp(Math.round(rawOffer.sellOnPct), 0, 30),
    includedPlayerId: rawOffer.includedPlayerId || null,
  };

  // Validate budget & swap eligibility before consuming patience
  if (offer.upfrontFee > buyingClub.transferBudget) {
    return {
      state: working,
      session,
      accepted: false,
      error: `Pagamento à vista (${formatMoney(offer.upfrontFee)}) excede o orçamento de transferências (${formatMoney(buyingClub.transferBudget)}).`,
    };
  }
  if (offer.upfrontFee > buyingClub.balance) {
    return {
      state: working,
      session,
      accepted: false,
      error: `Saldo em caixa insuficiente (${formatMoney(buyingClub.balance)}) para o pagamento à vista proposto.`,
    };
  }
  if (offer.includedPlayerId) {
    const eligibleSwaps = getEligibleSwapPlayers(working, sellingClub, player);
    if (!eligibleSwaps.some((p) => p.id === offer.includedPlayerId)) {
      return {
        state: working,
        session,
        accepted: false,
        error: 'O jogador incluído na troca não está elegível (verifique empréstimos ou proteções do elenco).',
      };
    }
  }

  // Evaluate net final squad balance for BOTH clubs (1-for-1 swap is neutral: -1 + 1 = 0)
  if (isSeniorSquadPlayer(player)) {
    const sellerSquadCount = Object.values(working.players).filter(
      (p) => p.clubId === sellingClub.id && isSeniorSquadPlayer(p),
    ).length;
    const buyerSquadCount = Object.values(working.players).filter(
      (p) => p.clubId === buyingClub.id && isSeniorSquadPlayer(p),
    ).length;
    const swapPlayer = offer.includedPlayerId ? working.players[offer.includedPlayerId] : null;
    const hasSeniorSwap = Boolean(
      swapPlayer &&
        swapPlayer.clubId === buyingClub.id &&
        isSeniorSquadPlayer(swapPlayer) &&
        !swapPlayer.activeLoan,
    );
    const sellerBalance = evaluateSquadBalanceAfterMove({
      currentCount: sellerSquadCount,
      outgoingCount: 1,
      incomingCount: hasSeniorSwap ? 1 : 0,
    });
    if (!sellerBalance.allowed) {
      return {
        state: working,
        session,
        accepted: false,
        error: `${sellingClub.shortName} não pode concluir a negociação: ficaria com ${sellerBalance.afterCount} profissionais (mínimo: ${MIN_PROFESSIONAL_SQUAD_SIZE}). Inclua um jogador na troca.`,
      };
    }
    const buyerBalance = evaluateSquadBalanceAfterMove({
      currentCount: buyerSquadCount,
      outgoingCount: hasSeniorSwap ? 1 : 0,
      incomingCount: 1,
    });
    if (!buyerBalance.allowed) {
      return {
        state: working,
        session,
        accepted: false,
        error: `${buyingClub.shortName} não pode concluir a troca: ficaria com ${buyerBalance.afterCount} profissionais (mínimo: ${MIN_PROFESSIONAL_SQUAD_SIZE}).`,
      };
    }
    const sellerSquad = Object.values(working.players).filter(
      (p) => p.clubId === sellingClub.id && isSeniorSquadPlayer(p),
    );
    const sellerGkCheck = evaluateGoalkeeperProtectionAfterMove({
      currentSquad: sellerSquad,
      outgoingPlayer: player,
      incomingPlayers: hasSeniorSwap && swapPlayer ? [swapPlayer] : [],
      currentRound: working.currentRound,
      currentSeason: working.season,
      requirePreferredDepth: false,
    });
    if (!sellerGkCheck.allowed) {
      return {
        state: working,
        session,
        accepted: false,
        error: `${sellingClub.shortName} não pode liberar ${player.name}: ficaria sem goleiro profissional apto a jogar (mínimo: 1).`,
      };
    }
    if (hasSeniorSwap && swapPlayer) {
      const buyerSquad = Object.values(working.players).filter(
        (p) => p.clubId === buyingClub.id && isSeniorSquadPlayer(p),
      );
      const buyerGkCheck = evaluateGoalkeeperProtectionAfterMove({
        currentSquad: buyerSquad,
        outgoingPlayer: swapPlayer,
        incomingPlayers: [player],
        currentRound: working.currentRound,
        currentSeason: working.season,
        requirePreferredDepth: true,
      });
      if (!buyerGkCheck.allowed) {
        return {
          state: working,
          session,
          accepted: false,
          error: `${buyingClub.shortName} precisa manter ao menos ${PREFERRED_MIN_GOALKEEPERS} goleiros no elenco (ou incluir reposição de goleiro na troca).`,
        };
      }
    }
  }

  const clubRel = getClubRelationship(working, sellingClub.id);
  const limits = { ...session.hiddenLimits };
  const evalRes = evaluateClubOfferNetValue(working, player, sellingClub, offer, limits);
  const ratio = limits.sellerMinNetValue > 0 ? evalRes.effectiveValue / limits.sellerMinNetValue : 1.2;
  const attempts = session.clubAttempts + 1;

  // Check if user worsened the offer relative to their previous offer
  const prevValue = session.lastClubOffer
    ? evaluateClubOfferNetValue(working, player, sellingClub, session.lastClubOffer, limits).effectiveValue
    : 0;
  const worsenedOffer = session.lastClubOffer !== null && evalRes.effectiveValue < prevValue * 0.96;

  // Acceptance check
  if (ratio >= 1.0 && evalRes.installmentPenalty <= limits.sellerMinNetValue * 0.05) {
    const entry: NegotiationTurnEntry = {
      id: `nt_c_ok_${working.season}_${working.currentRound}_${attempts}`,
      round: working.currentRound,
      season: working.season,
      phase: 'clube',
      actor: 'clube_vendedor',
      signal: 'acordo_fechado',
      message: `${sellingClub.name} aceitou os termos da transferência e autorizou você a negociar salário e contrato diretamente com ${player.name} e seu empresário.`,
      summary: `À vista ${formatMoney(offer.upfrontFee)}${offer.installmentsTotal > 0 ? ` + ${formatMoney(offer.installmentsTotal)} parcelado` : ''}${offer.sellOnPct > 0 ? ` · ${offer.sellOnPct}% revenda` : ''}`,
    };

    const nextSession: NegotiationSession = {
      ...session,
      stage: 'pessoal',
      clubAttempts: attempts,
      clubSignal: 'acordo_fechado',
      clubReaction: entry.message,
      playerReaction: `${player.name} recebeu liberação do ${sellingClub.shortName} para ouvir sua proposta contratual.`,
      lastClubOffer: offer,
      agreedClubOffer: offer,
      clubCounterOffer: null,
      lastUpdatedSeason: working.season,
      lastUpdatedRound: working.currentRound,
      history: [...session.history, entry],
      hiddenLimits: limits,
    };

    const nextState: GameState = {
      ...working,
      negotiations: {
        ...neg,
        clubRelations: updateRelationMap(neg.clubRelations, clubRel, 3, working.season, working.currentRound, {
          recentNote: `Acordo entre clubes alcançado por ${player.name}.`,
        }),
        sessions: {
          ...neg.sessions,
          [playerId]: nextSession,
        },
      },
    };
    return { state: nextState, session: nextSession, accepted: true };
  }

  // Rejection -> deduct patience & relationship based on how distant or insulting the offer is
  let patienceCost = 1;
  let relDelta = -1;
  if (ratio < 0.65 || worsenedOffer) {
    patienceCost = 2;
    relDelta = worsenedOffer ? -8 : -6;
  } else if (ratio < 0.82) {
    patienceCost = 1;
    relDelta = -3;
  } else if (ratio >= 0.92) {
    relDelta = 0;
  }

  limits.sellerPatienceLeft = Math.max(0, limits.sellerPatienceLeft - patienceCost);

  let signal: NegotiationProximitySignal;
  let reaction: string;
  let closed = false;
  let counterOffer: ClubTransferOffer | null = null;

  if (limits.sellerPatienceLeft <= 0) {
    closed = true;
    signal = 'encerrada';
    relDelta -= 5;
    reaction = `${sellingClub.name} perdeu a paciência com a falta de avanço nas conversas e encerrou a negociação por ${player.name}.`;
  } else {
    counterOffer = buildCoherentClubCounterOffer(
      offer,
      limits,
      clubRel.score,
      evalRes.effectiveValue,
      evalRes.swapValue,
      attempts,
    );

    if (limits.sellerPatienceLeft === 1) {
      signal = 'ultima_oportunidade';
      reaction = `${sellingClub.name} avisou que esta é a última oportunidade antes de encerrar as tratativas. Eles enviaram uma contraproposta firme.`;
    } else if (ratio >= 0.9) {
      signal = 'proximo_acordo';
      reaction =
        evalRes.bottleneck === 'parcelamento'
          ? `${sellingClub.name} gostou do valor global, mas pede uma parcela maior à vista para fechar o negócio.`
          : `${sellingClub.name} sinalizou que estamos próximos de um acordo e devolveu um pequeno ajuste de valores.`;
    } else if (ratio >= 0.78) {
      signal = 'considerando';
      reaction =
        evalRes.bottleneck === 'avista'
          ? `${sellingClub.name} está considerando negociar, mas exige reforço no pagamento à vista.`
          : `${sellingClub.name} considera a abertura de conversa válida, porém apresentou uma contraproposta mais alinhada ao valor do atleta.`;
    } else if (ratio >= 0.64) {
      signal = 'pouco_interessante';
      reaction = `${sellingClub.name} achou a proposta pouco interessante para liberar ${player.name} e respondeu com sua pedida atual.`;
    } else {
      signal = 'muito_distante';
      reaction = worsenedOffer
        ? `${sellingClub.name} reagiu mal ao recuo na proposta — o clima esfriou na mesa de negociação.`
        : `${sellingClub.name} considerou a oferta muito distante das expectativas e sinalizou forte resistência.`;
    }
  }

  const entry: NegotiationTurnEntry = {
    id: `nt_c_rej_${working.season}_${working.currentRound}_${attempts}`,
    round: working.currentRound,
    season: working.season,
    phase: 'clube',
    actor: 'clube_vendedor',
    signal,
    message: reaction,
  };

  const cooldownRound = working.currentRound + 3;
  const nextSession: NegotiationSession = {
    ...session,
    stage: closed ? 'encerrada' : 'clube',
    clubAttempts: attempts,
    clubSignal: signal,
    clubReaction: reaction,
    lastClubOffer: offer,
    clubCounterOffer: closed ? null : counterOffer,
    closedReason: closed ? reaction : undefined,
    cooldownUntilSeason: closed
      ? cooldownRound > working.totalRounds
        ? working.season + 1
        : working.season
      : undefined,
    cooldownUntilRound: closed
      ? cooldownRound > working.totalRounds
        ? 1
        : cooldownRound
      : undefined,
    lastUpdatedSeason: working.season,
    lastUpdatedRound: working.currentRound,
    history: [...session.history, entry],
    hiddenLimits: limits,
  };

  const nextState: GameState = {
    ...working,
    negotiations: {
      ...neg,
      clubRelations: updateRelationMap(neg.clubRelations, clubRel, relDelta, working.season, working.currentRound, {
        rejectedOffers: clubRel.rejectedOffers + 1,
        failedNegotiations: clubRel.failedNegotiations + (closed ? 1 : 0),
        recentNote: closed
          ? `Negociação por ${player.name} encerrada sem acordo.`
          : `Contraproposta enviada por ${player.name}.`,
      }),
      sessions: {
        ...neg.sessions,
        [playerId]: nextSession,
      },
    },
  };

  return { state: nextState, session: nextSession, accepted: false };
}

function evaluatePersonalOfferParties(
  state: GameState,
  player: Player,
  agent: PlayerAgent,
  offer: PersonalContractOffer,
  limits: NegotiationHiddenLimits,
  playerRel: RelationshipRecord,
  agentRel: RelationshipRecord,
): {
  playerAccepted: boolean;
  agentAccepted: boolean;
  playerRatio: number;
  agentRatio: number;
  roleBlocked: boolean;
  sportingBlocked: boolean;
  agentCommissionBlocked: boolean;
  playerNote: string;
  agentNote: string;
} {
  const roleMeta = PROMISED_ROLE_META[offer.promisedRole];
  const roleDiff = roleMeta.rank - limits.playerMinRoleRank;

  // Player evaluates sporting project + role + compensation
  const bonusAnnualized =
    offer.appearanceBonus * 0.45 +
    offer.goalAssistBonus * 0.3 +
    offer.titleBonus * 0.22 +
    offer.performanceBonus * 0.35;
  const luvasAnnualized = offer.signingBonus / Math.max(1, offer.contractYears);
  const effectiveWeeklyComp = offer.weeklyWage + (luvasAnnualized + bonusAnnualized * 0.65) / 32;

  // Relationship nudges required threshold modestly (max +/- 8%)
  const playerRelMult = 1 + clamp((50 - playerRel.score) * 0.0016, -0.08, 0.08);
  const wageNeed = limits.playerMinWage * playerRelMult;
  const wageRatio = wageNeed > 0 ? effectiveWeeklyComp / wageNeed : 1.1;

  // Role & sporting project non-negotiables (money alone cannot guarantee acceptance!)
  const rolePenalty = roleDiff < 0 ? Math.abs(roleDiff) * 0.16 : roleDiff > 0 ? Math.min(0.08, roleDiff * 0.04) : 0;
  const roleBlocked = roleDiff <= -2 || (roleDiff === -1 && (player.ambition === 'Quer ser a estrela do time' || player.ambition === 'Quer ser titular'));
  const sportingBlocked =
    limits.playerSportingInterest < 28 &&
    roleDiff <= 0 &&
    playerRel.score < 70;

  // Contract length preference (age, promotion protection & personal/family stability)
  const personalMods = computePersonalLifeContractModifiers(state, player);
  let lengthAdj = 0;
  if (player.age >= 32 && offer.contractYears >= 3) lengthAdj += 0.04;
  if (player.age <= 23 && offer.contractYears === 5 && offer.releaseClause === 0) lengthAdj -= 0.04;
  if (offer.promotionWageRisePct >= 10) lengthAdj += 0.03;
  if (personalMods.hasPersonalLifeData) {
    if (offer.contractYears >= 3) {
      lengthAdj += personalMods.longContractPreferenceAdj;
    } else if (offer.contractYears === 1 && personalMods.longContractPreferenceAdj >= 0.025) {
      lengthAdj -= 0.025;
    }
  }

  const sportingAdj = clamp((limits.playerSportingInterest - 55) * 0.0035, -0.14, 0.12);
  const playerRatio = wageRatio - rolePenalty + sportingAdj + lengthAdj;
  const playerAccepted = !roleBlocked && !sportingBlocked && playerRatio >= 1.0 && offer.weeklyWage >= limits.playerMinWage * 0.88;

  // Agent evaluates guaranteed money + luvas + commission + career/relationship
  const totalContractValue =
    offer.weeklyWage * 32 * offer.contractYears +
    offer.signingBonus +
    offer.agentCommission +
    bonusAnnualized * 0.5 * offer.contractYears;
  const agentRelMult = 1 + clamp((50 - agentRel.score) * 0.002, -0.1, 0.1);
  const luvasNeed = limits.playerMinSigningBonus * agentRelMult;
  const commNeed = limits.agentMinCommission * agentRelMult;

  const luvasRatio = luvasNeed > 0 ? offer.signingBonus / luvasNeed : 1.0;
  const commRatio = commNeed > 0 ? offer.agentCommission / commNeed : 1.0;
  const pkgRatio = limits.agentMinPackageValue > 0 ? totalContractValue / limits.agentMinPackageValue : 1.0;

  const agentCommissionBlocked = commNeed >= 25_000 && offer.agentCommission < commNeed * 0.65 && luvasRatio < 1.15;
  const agentRatio =
    pkgRatio * 0.55 +
    clamp(luvasRatio, 0.3, 1.35) * 0.25 +
    clamp(commRatio, 0.3, 1.35) * 0.2;
  const agentAccepted =
    !agentCommissionBlocked &&
    agentRatio >= 0.98 &&
    (luvasNeed <= 10_000 || offer.signingBonus >= luvasNeed * 0.78);

  // Distinct contextual reactions
  let playerNote: string;
  if (sportingBlocked) {
    playerNote = `${player.name} deixou claro que o dinheiro sozinho não resolve: ele tem receio quanto ao projeto esportivo e espaço no elenco.`;
  } else if (roleBlocked) {
    playerNote = `${player.name} não aceita o papel de "${roleMeta.label}" — exige uma função de maior protagonismo no elenco.`;
  } else if (!playerAccepted) {
    if (
      offer.contractYears <= 2 &&
      personalMods.preferredYearsDelta > 0 &&
      personalMods.contextualNote
    ) {
      playerNote = `${player.name} ${personalMods.contextualNote} e gostaria de um vínculo mais longo além do ajuste nas condições.`;
    } else {
      playerNote =
        wageRatio < 0.85
          ? `${player.name} considera o salário e os prêmios abaixo do patamar que busca neste momento da carreira.`
          : `${player.name} gostou do projeto, mas pede um ajuste salarial ou nos bônus por rendimento.`;
    }
  } else {
    playerNote =
      personalMods.contextualNote && offer.contractYears >= 3 && personalMods.longContractPreferenceAdj > 0
        ? `${player.name} aprovou o projeto esportivo, a função de ${roleMeta.label} e a segurança contratual (${personalMods.contextualNote}).`
        : `${player.name} aprovou o projeto esportivo, a função de ${roleMeta.label} e as condições salariais.`;
  }

  let agentNote: string;
  if (agentCommissionBlocked) {
    agentNote = `${agent.name} (${agent.agencyName}) barrou a assinatura enquanto a comissão de intermediação não for ajustada.`;
  } else if (!agentAccepted) {
    agentNote =
      luvasRatio < 0.85
        ? `${agent.name} insiste em luvas mais compatíveis com o mercado para fechar o pacote do cliente.`
        : `${agent.name} avalia que o pacote global (luvas, comissão e duração) ainda precisa melhorar.`;
  } else {
    agentNote = `${agent.name} deu sinal verde aos valores de luvas, remuneração e cláusulas contratuais.`;
  }

  return {
    playerAccepted,
    agentAccepted,
    playerRatio,
    agentRatio,
    roleBlocked,
    sportingBlocked,
    agentCommissionBlocked,
    playerNote,
    agentNote,
  };
}

function buildCoherentPersonalCounterOffer(
  offer: PersonalContractOffer,
  limits: NegotiationHiddenLimits,
  playerRel: RelationshipRecord,
  agentRel: RelationshipRecord,
  attempts: number,
  evalRes: ReturnType<typeof evaluatePersonalOfferParties>,
): PersonalContractOffer {
  const flex = clamp(0.25 + ((playerRel.score + agentRel.score) / 2 - 50) * 0.003 + attempts * 0.1, 0.18, 0.65);
  const desiredWage = roundWageStep(
    Math.max(
      offer.weeklyWage,
      Math.max(
        limits.playerMinWage,
        limits.playerTargetWage - (limits.playerTargetWage - Math.max(offer.weeklyWage, limits.playerMinWage * 0.9)) * flex,
      ),
    ),
  );
  const desiredLuvas = roundMoneyStep(
    Math.max(
      offer.signingBonus,
      limits.playerMinSigningBonus * (1.12 - flex * 0.15),
    ),
    5_000,
  );
  const desiredComm =
    limits.agentMinCommission > 0
      ? roundMoneyStep(
          Math.max(
            offer.agentCommission,
            limits.agentMinCommission * (1.15 - flex * 0.15),
          ),
          5_000,
        )
      : offer.agentCommission;

  // Recommend minimum acceptable role if role was blocked
  let counterRole = offer.promisedRole;
  if (evalRes.roleBlocked || PROMISED_ROLE_META[offer.promisedRole].rank < limits.playerMinRoleRank) {
    const match = PROMISED_ROLE_ORDER.find((r) => PROMISED_ROLE_META[r].rank >= limits.playerMinRoleRank);
    if (match) counterRole = match;
  }

  return {
    ...offer,
    weeklyWage: desiredWage,
    signingBonus: desiredLuvas,
    agentCommission: desiredComm,
    promisedRole: counterRole,
    squadImportance: PROMISED_ROLE_META[counterRole].importance,
    appearanceBonus: Math.max(offer.appearanceBonus, roundMoneyStep(desiredWage * 2, 5_000)),
  };
}

function finalizeAgreedNegotiation(
  state: GameState,
  session: NegotiationSession,
  clubOffer: ClubTransferOffer,
  personalOffer: PersonalContractOffer,
): GameState {
  const player = state.players[session.playerId];
  const buyingClub = state.clubs[state.userClubId];
  const sellingClub = session.sellingClubId ? state.clubs[session.sellingClubId] || null : null;
  if (!player || !buyingClub) return state;

  let validatedSwapPlayer: Player | null = null;
  if (sellingClub && clubOffer.includedPlayerId) {
    const candidateSwap = state.players[clubOffer.includedPlayerId];
    if (candidateSwap && candidateSwap.clubId === buyingClub.id && !candidateSwap.activeLoan) {
      const buyerSquadBefore = Object.values(state.players).filter(
        (p) => p.clubId === buyingClub.id && isSeniorSquadPlayer(p),
      );
      const swapAllowedBefore =
        canClubReleaseSeniorPlayer(
          buyerSquadBefore,
          candidateSwap,
          state.currentRound,
          state.season,
        ).allowed &&
        evaluateGoalkeeperProtectionAfterMove({
          currentSquad: buyerSquadBefore,
          outgoingPlayer: candidateSwap,
          incomingPlayers: isSeniorSquadPlayer(player) ? [player] : [],
          currentRound: state.currentRound,
          currentSeason: state.season,
          requirePreferredDepth: true,
        }).allowed;
      if (swapAllowedBefore) {
        validatedSwapPlayer = candidateSwap;
      }
    }
  }

  if (sellingClub && isSeniorSquadPlayer(player)) {
    const sellerSquad = Object.values(state.players).filter(
      (p) => p.clubId === sellingClub.id && isSeniorSquadPlayer(p),
    );
    const buyerSquad = Object.values(state.players).filter(
      (p) => p.clubId === buyingClub.id && isSeniorSquadPlayer(p),
    );
    const hasSeniorSwap = Boolean(validatedSwapPlayer && isSeniorSquadPlayer(validatedSwapPlayer));
    const sellerBalance = evaluateSquadBalanceAfterMove({
      currentCount: sellerSquad.length,
      outgoingCount: 1,
      incomingCount: hasSeniorSwap ? 1 : 0,
    });
    const buyerBalance = evaluateSquadBalanceAfterMove({
      currentCount: buyerSquad.length,
      outgoingCount: hasSeniorSwap ? 1 : 0,
      incomingCount: 1,
    });
    if (!sellerBalance.allowed || !buyerBalance.allowed) {
      return state;
    }
    const sellerReleaseCheck = canClubReleaseSeniorPlayer(
      sellerSquad,
      player,
      state.currentRound,
      state.season,
    );
    if (!sellerReleaseCheck.allowed) return state;
    if (
      !evaluateGoalkeeperProtectionAfterMove({
        currentSquad: sellerSquad,
        outgoingPlayer: player,
        incomingPlayers: hasSeniorSwap && validatedSwapPlayer ? [validatedSwapPlayer] : [],
        currentRound: state.currentRound,
        currentSeason: state.season,
        requirePreferredDepth: false,
      }).allowed
    ) {
      return state;
    }
  }

  // 1. Execute core permanent transfer via existing ecosystem engine (preserves solidarity, milestones, lineups, history!)
  const ecoRes = applyPermanentTransferWithEcosystem({
    state,
    playerId: player.id,
    buyingClubId: buyingClub.id,
    fee: clubOffer.upfrontFee,
    newWage: personalOffer.weeklyWage, // strictly recurring weekly wage (NEVER includes luvas!)
    contractYears: personalOffer.contractYears,
    rebuildSellerLineup: Boolean(sellingClub),
    addToBuyerBenchIfRoom: true,
    financesDescriptionPrefix:
      clubOffer.installmentsTotal > 0 ? 'Entrada de contratação de' : 'Contratação de',
  });

  let nextState = migrateNegotiationState(ecoRes.state);

  // 2. If a validated swap player was included in club-to-club agreement, transfer atomically to sellingClub
  if (sellingClub && validatedSwapPlayer) {
    const swapRes = applyPermanentTransferWithEcosystem({
      state: nextState,
      playerId: validatedSwapPlayer.id,
      buyingClubId: sellingClub.id,
      fee: 0,
      rebuildSellerLineup: true,
      addToBuyerBenchIfRoom: true,
      financesDescriptionPrefix: 'Troca envolvendo',
    });
    nextState = migrateNegotiationState(swapRes.state);
  }

  // 3. Account upfront signing bonus (luvas) & agent commission distinctly (never as weekly wage!)
  const luvas = Math.max(0, Math.round(personalOffer.signingBonus));
  const commission = Math.max(0, Math.round(personalOffer.agentCommission));
  const upfrontContractCosts = luvas + commission;

  const updatedBuyer = nextState.clubs[buyingClub.id];
  const nextFinances: FinancialRecord[] = [...nextState.finances];

  if (luvas > 0) {
    nextFinances.unshift({
      id: `fin_luvas_${nextState.season}_${nextState.currentRound}_${player.id}`,
      round: nextState.currentRound,
      season: nextState.season,
      category: 'Luvas & Comissões',
      description: `Luvas de assinatura: ${player.name}${session.isFreeAgent ? ' (Jogador Livre)' : ''}`,
      amount: -luvas,
    });
  }
  if (commission > 0) {
    const agent = getAgentForPlayer(nextState, player);
    nextFinances.unshift({
      id: `fin_comm_${nextState.season}_${nextState.currentRound}_${player.id}`,
      round: nextState.currentRound,
      season: nextState.season,
      category: 'Luvas & Comissões',
      description: `Comissão de intermediação (${agent.name}) — ${player.name}`,
      amount: -commission,
    });
  }

  const nextClubs: Record<string, Club> = {
    ...nextState.clubs,
    [buyingClub.id]: {
      ...updatedBuyer,
      balance: updatedBuyer.balance - upfrontContractCosts,
      transferBudget: Math.max(0, updatedBuyer.transferBudget - upfrontContractCosts),
    },
  };

  // 4. Register future transfer installments, conditional bonuses, and sell-on clauses
  const neg = nextState.negotiations!;
  const nextInstallments: TransferInstallmentSchedule[] = [...neg.installments];
  if (sellingClub && clubOffer.installmentsTotal > 0) {
    const perSeason = Math.round(clubOffer.installmentsTotal / clubOffer.installmentSeasons);
    nextInstallments.push({
      id: `inst_${nextState.season}_${nextState.currentRound}_${player.id}`,
      playerId: player.id,
      playerName: player.name,
      fromClubId: buyingClub.id,
      toClubId: sellingClub.id,
      totalAmount: clubOffer.installmentsTotal,
      remainingAmount: clubOffer.installmentsTotal,
      perSeasonAmount: perSeason,
      seasonsRemaining: clubOffer.installmentSeasons,
      nextDueSeason: nextState.season + 1,
      createdSeason: nextState.season,
      createdRound: nextState.currentRound,
    });
  }

  const nextBonuses: ConditionalBonusObligation[] = [...neg.activeBonuses];
  if (sellingClub && clubOffer.performanceAddOns > 0) {
    nextBonuses.push({
      id: `bon_club_${nextState.season}_${player.id}`,
      kind: 'club_appearances',
      playerId: player.id,
      playerName: player.name,
      payerClubId: buyingClub.id,
      recipientClubId: sellingClub.id,
      amount: clubOffer.performanceAddOns,
      threshold: 18,
      description: `Meta entre clubes (${sellingClub.shortName}): ${player.name} atingir 18 jogos`,
      recurringAnnual: false,
      paidSeasons: [],
      settled: false,
      createdSeason: nextState.season,
    });
  }
  if (personalOffer.appearanceBonus > 0) {
    nextBonuses.push({
      id: `bon_app_${nextState.season}_${player.id}`,
      kind: 'player_appearances',
      playerId: player.id,
      playerName: player.name,
      payerClubId: buyingClub.id,
      recipientClubId: null,
      amount: personalOffer.appearanceBonus,
      threshold: 15,
      description: `Bônus por jogos: ${player.name} atingir 15 partidas na temporada`,
      recurringAnnual: true,
      paidSeasons: [],
      settled: false,
      createdSeason: nextState.season,
    });
  }
  if (personalOffer.goalAssistBonus > 0) {
    const gaThreshold = player.position === 'ATA' ? 12 : 8;
    nextBonuses.push({
      id: `bon_ga_${nextState.season}_${player.id}`,
      kind: 'player_goal_assist',
      playerId: player.id,
      playerName: player.name,
      payerClubId: buyingClub.id,
      recipientClubId: null,
      amount: personalOffer.goalAssistBonus,
      threshold: gaThreshold,
      description: `Bônus de gols/assistências: ${player.name} somar ${gaThreshold}+ participações em gols`,
      recurringAnnual: true,
      paidSeasons: [],
      settled: false,
      createdSeason: nextState.season,
    });
  }
  if (personalOffer.titleBonus > 0) {
    nextBonuses.push({
      id: `bon_title_${nextState.season}_${player.id}`,
      kind: 'player_title',
      playerId: player.id,
      playerName: player.name,
      payerClubId: buyingClub.id,
      recipientClubId: null,
      amount: personalOffer.titleBonus,
      threshold: 1,
      description: `Bônus por título coletivo: ${player.name}`,
      recurringAnnual: true,
      paidSeasons: [],
      settled: false,
      createdSeason: nextState.season,
    });
  }
  if (personalOffer.performanceBonus > 0) {
    nextBonuses.push({
      id: `bon_perf_${nextState.season}_${player.id}`,
      kind: 'player_performance',
      playerId: player.id,
      playerName: player.name,
      payerClubId: buyingClub.id,
      recipientClubId: null,
      amount: personalOffer.performanceBonus,
      threshold: 10,
      description: `Bônus por desempenho: ${player.name} manter nota >= 7,2 em 10+ jogos`,
      recurringAnnual: true,
      paidSeasons: [],
      settled: false,
      createdSeason: nextState.season,
    });
  }

  const nextSellOn: SellOnClauseRecord[] = [...neg.sellOnClauses];
  if (sellingClub && clubOffer.sellOnPct > 0) {
    nextSellOn.push({
      id: `sellon_${nextState.season}_${player.id}`,
      playerId: player.id,
      playerName: player.name,
      holdingClubId: buyingClub.id,
      beneficiaryClubId: sellingClub.id,
      beneficiaryClubName: sellingClub.name,
      percentage: clubOffer.sellOnPct,
      createdSeason: nextState.season,
      active: true,
    });
  }

  // 5. Attach structured contract details & role promise tracker onto Player
  const promiseTracker: PlayerRolePromiseTracker = {
    promisedRole: personalOffer.promisedRole,
    squadImportance: PROMISED_ROLE_META[personalOffer.promisedRole].importance,
    assignedSeason: nextState.season,
    assignedRound: nextState.currentRound,
    status: 'em_avaliacao',
    eligibleTeamMatches: 0,
    matchesStarted: 0,
    matchesPlayed: 0,
    consecutiveSnubs: 0,
    breachCount: 0,
    transferRequested: false,
    lastEvaluatedRound: nextState.currentRound,
    lastEvaluatedSeason: nextState.season,
    note: `Promessa firmada: ${PROMISED_ROLE_META[personalOffer.promisedRole].label}.`,
  };

  const contractDetails: PlayerContractDetails = {
    signedSeason: nextState.season,
    signedRound: nextState.currentRound,
    weeklyWage: personalOffer.weeklyWage,
    contractYears: personalOffer.contractYears,
    signingBonus: luvas,
    agentCommission: commission,
    appearanceBonus: personalOffer.appearanceBonus,
    goalAssistBonus: personalOffer.goalAssistBonus,
    titleBonus: personalOffer.titleBonus,
    performanceBonus: personalOffer.performanceBonus,
    promisedRole: personalOffer.promisedRole,
    squadImportance: PROMISED_ROLE_META[personalOffer.promisedRole].importance,
    releaseClause: personalOffer.releaseClause,
    promotionWageRisePct: personalOffer.promotionWageRisePct,
    sellOnClubId: sellingClub && clubOffer.sellOnPct > 0 ? sellingClub.id : null,
    sellOnPct: sellingClub && clubOffer.sellOnPct > 0 ? clubOffer.sellOnPct : 0,
    promiseTracker,
  };

  const movedPlayer = nextState.players[player.id];
  const updatedPlayer: Player = {
    ...movedPlayer,
    wage: personalOffer.weeklyWage, // strictly recurring wage, NEVER includes luvas!
    contractYears: personalOffer.contractYears,
    morale: 90,
    agentId: session.agentId,
    contract: contractDetails,
  };

  // 6. Update all 3 relationships positively on completed deal
  const agentRel = getAgentRelationship(nextState, session.agentId);
  const playerRel = getPlayerRelationship(nextState, player.id);
  const nextAgentRelations = updateRelationMap(
    neg.agentRelations,
    agentRel,
    6,
    nextState.season,
    nextState.currentRound,
    {
      completedDeals: agentRel.completedDeals + 1,
      recentNote: `Assinatura concluída de ${player.name}.`,
    },
  );
  const nextPlayerRelations = updateRelationMap(
    neg.playerRelations,
    playerRel,
    10,
    nextState.season,
    nextState.currentRound,
    {
      completedDeals: playerRel.completedDeals + 1,
      recentNote: `Contratado com promessa de ${PROMISED_ROLE_META[personalOffer.promisedRole].label}.`,
    },
  );
  let nextClubRelations = neg.clubRelations;
  if (sellingClub) {
    const clubRel = getClubRelationship(nextState, sellingClub.id);
    nextClubRelations = updateRelationMap(
      neg.clubRelations,
      clubRel,
      4,
      nextState.season,
      nextState.currentRound,
      {
        completedDeals: clubRel.completedDeals + 1,
        recentNote: `Transferência concluída de ${player.name}.`,
      },
    );
  }

  const totalDealHeadlineFee = clubOffer.upfrontFee + clubOffer.installmentsTotal;
  const transferArticle = createTransferNewsArticle(
    nextState,
    'buy',
    updatedPlayer,
    sellingClub,
    totalDealHeadlineFee,
  );

  const completedSession: NegotiationSession = {
    ...session,
    stage: 'concluida',
    personalSignal: 'acordo_fechado',
    agreedClubOffer: clubOffer,
    agreedPersonalOffer: personalOffer,
    lastPersonalOffer: personalOffer,
    personalCounterOffer: null,
    lastUpdatedSeason: nextState.season,
    lastUpdatedRound: nextState.currentRound,
  };

  return {
    ...nextState,
    clubs: nextClubs,
    players: {
      ...nextState.players,
      [player.id]: updatedPlayer,
    },
    playerTrust: {
      ...(nextState.playerTrust || {}),
      [player.id]: nextPlayerRelations[player.id].score,
    },
    finances: nextFinances.slice(0, 120),
    newsFeed: prependNewsArticles(nextState.newsFeed, [transferArticle]),
    negotiations: {
      ...neg,
      agentRelations: nextAgentRelations,
      playerRelations: nextPlayerRelations,
      clubRelations: nextClubRelations,
      sessions: {
        ...neg.sessions,
        [player.id]: completedSession,
      },
      installments: nextInstallments,
      activeBonuses: nextBonuses,
      sellOnClauses: nextSellOn,
    },
  };
}

export function submitPersonalOffer(
  state: GameState,
  playerId: string,
  rawOffer: PersonalContractOffer,
): {
  state: GameState;
  session: NegotiationSession | null;
  accepted: boolean;
  error?: string;
} {
  const opened = openOrResumeNegotiation(state, playerId);
  if (!opened.session) {
    return { state: opened.state, session: null, accepted: false, error: opened.error };
  }
  const working = opened.state;
  const neg = working.negotiations!;
  const session = opened.session;

  if (session.stage !== 'pessoal') {
    return {
      state: working,
      session,
      accepted: false,
      error:
        session.stage === 'clube'
          ? 'Conclua primeiro o acordo entre clubes antes de negociar salário e contrato com o atleta.'
          : 'Esta negociação não está mais aberta.',
    };
  }

  const player = working.players[playerId];
  const buyingClub = working.clubs[working.userClubId];
  if (!player || !buyingClub || player.clubId === buyingClub.id) {
    return {
      state: working,
      session,
      accepted: false,
      error: 'Atleta indisponível ou já contratado pelo seu clube.',
    };
  }

  const agreedClubOffer: ClubTransferOffer = session.agreedClubOffer ?? {
    upfrontFee: 0,
    installmentsTotal: 0,
    installmentSeasons: 1,
    performanceAddOns: 0,
    sellOnPct: 0,
    includedPlayerId: null,
  };

  const offer: PersonalContractOffer = {
    weeklyWage: Math.max(2_000, Math.round(rawOffer.weeklyWage)),
    contractYears: clamp(Math.round(rawOffer.contractYears), 1, 5),
    signingBonus: Math.max(0, Math.round(rawOffer.signingBonus)),
    agentCommission: Math.max(0, Math.round(rawOffer.agentCommission)),
    appearanceBonus: Math.max(0, Math.round(rawOffer.appearanceBonus)),
    goalAssistBonus: Math.max(0, Math.round(rawOffer.goalAssistBonus)),
    titleBonus: Math.max(0, Math.round(rawOffer.titleBonus)),
    performanceBonus: Math.max(0, Math.round(rawOffer.performanceBonus)),
    promisedRole: rawOffer.promisedRole,
    squadImportance: PROMISED_ROLE_META[rawOffer.promisedRole].importance,
    releaseClause: Math.max(0, Math.round(rawOffer.releaseClause)),
    promotionWageRisePct: [0, 10, 15].includes(rawOffer.promotionWageRisePct)
      ? rawOffer.promotionWageRisePct
      : 0,
  };

  // Financial validation before evaluating (don't consume patience on invalid funds)
  const immediateCashNeeded =
    agreedClubOffer.upfrontFee + offer.signingBonus + offer.agentCommission;
  if (immediateCashNeeded > buyingClub.balance) {
    return {
      state: working,
      session,
      accepted: false,
      error: `Caixa insuficiente: o desembolso imediato (${formatMoney(immediateCashNeeded)}, incluindo luvas e comissão) supera o saldo disponível (${formatMoney(buyingClub.balance)}).`,
    };
  }
  if (immediateCashNeeded > buyingClub.transferBudget && agreedClubOffer.upfrontFee > 0) {
    return {
      state: working,
      session,
      accepted: false,
      error: `Verba de transferências insuficiente para cobrir entrada + luvas + comissão (${formatMoney(immediateCashNeeded)} vs ${formatMoney(buyingClub.transferBudget)}).`,
    };
  }
  if (session.isFreeAgent && offer.signingBonus + offer.agentCommission > Math.max(buyingClub.transferBudget, buyingClub.balance * 0.45)) {
    return {
      state: working,
      session,
      accepted: false,
      error: `Luvas e comissão (${formatMoney(offer.signingBonus + offer.agentCommission)}) excedem o limite financeiro imediato do clube.`,
    };
  }

  const currentWages = computeClubEffectiveWeeklyWages(buyingClub.id, working.players).totalWeeklyWages;
  if (currentWages + offer.weeklyWage > buyingClub.wageBudget * 1.25) {
    return {
      state: working,
      session,
      accepted: false,
      error: `O salário semanal proposto (${formatMoney(offer.weeklyWage, false)}/sem) estoura com folga o teto salarial do clube (${formatMoney(buyingClub.wageBudget, false)}/sem). Realoque orçamento em Finanças.`,
    };
  }

  const agent = getAgentForPlayer(working, player);
  const playerRel = getPlayerRelationship(working, player.id);
  const agentRel = getAgentRelationship(working, agent.id);
  const limits = { ...session.hiddenLimits };
  const attempts = session.personalAttempts + 1;

  const evalRes = evaluatePersonalOfferParties(
    working,
    player,
    agent,
    offer,
    limits,
    playerRel,
    agentRel,
  );

  // Both Player AND Agent must accept!
  if (evalRes.playerAccepted && evalRes.agentAccepted) {
    const entry: NegotiationTurnEntry = {
      id: `nt_p_ok_${working.season}_${working.currentRound}_${attempts}`,
      round: working.currentRound,
      season: working.season,
      phase: 'pessoal',
      actor: 'jogador',
      signal: 'acordo_fechado',
      message: `${player.name} e ${agent.name} aceitaram o contrato! Vínculo de ${offer.contractYears} temporada(s), salário de ${formatMoney(offer.weeklyWage, false)}/sem${offer.signingBonus > 0 ? ` e ${formatMoney(offer.signingBonus)} em luvas` : ''}.`,
    };

    const preFinalSession: NegotiationSession = {
      ...session,
      personalAttempts: attempts,
      personalSignal: 'acordo_fechado',
      playerReaction: evalRes.playerNote,
      agentReaction: evalRes.agentNote,
      history: [...session.history, entry],
      hiddenLimits: limits,
    };

    const finalState = finalizeAgreedNegotiation(
      working,
      preFinalSession,
      agreedClubOffer,
      offer,
    );
    return {
      state: finalState,
      session: finalState.negotiations?.sessions[playerId] || preFinalSession,
      accepted: true,
    };
  }

  // Rejection logic
  const combinedRatio = Math.min(evalRes.playerRatio, evalRes.agentRatio);
  const prevOffer = session.lastPersonalOffer;
  const worsened =
    prevOffer !== null &&
    offer.weeklyWage + offer.signingBonus / 32 < (prevOffer.weeklyWage + prevOffer.signingBonus / 32) * 0.96;

  let playerPatienceDrop = evalRes.playerAccepted ? 0 : 1;
  let agentPatienceDrop = evalRes.agentAccepted ? 0 : 1;
  let playerRelDelta = evalRes.playerAccepted ? 0 : -2;
  let agentRelDelta = evalRes.agentAccepted ? 0 : -2;

  if (combinedRatio < 0.72 || worsened) {
    playerPatienceDrop = Math.max(playerPatienceDrop, 2);
    agentPatienceDrop = Math.max(agentPatienceDrop, 2);
    playerRelDelta = worsened ? -7 : -5;
    agentRelDelta = worsened ? -7 : -5;
  } else if (evalRes.roleBlocked || evalRes.sportingBlocked) {
    playerPatienceDrop = Math.max(playerPatienceDrop, 1);
    playerRelDelta -= 3;
  }

  limits.playerPatienceLeft = Math.max(0, limits.playerPatienceLeft - playerPatienceDrop);
  limits.agentPatienceLeft = Math.max(0, limits.agentPatienceLeft - agentPatienceDrop);
  const minPatience = Math.min(limits.playerPatienceLeft, limits.agentPatienceLeft);

  let signal: NegotiationProximitySignal;
  let closed = false;
  let counterOffer: PersonalContractOffer | null = null;
  let summaryMsg: string;

  if (minPatience <= 0) {
    closed = true;
    signal = 'encerrada';
    playerRelDelta -= 4;
    agentRelDelta -= 4;
    summaryMsg =
      limits.playerPatienceLeft <= 0
        ? `${player.name} encerrou as negociações pessoais por falta de alinhamento.`
        : `${agent.name} (${agent.agencyName}) retirou ${player.name} da mesa de negociações.`;
  } else {
    counterOffer = buildCoherentPersonalCounterOffer(
      offer,
      limits,
      playerRel,
      agentRel,
      attempts,
      evalRes,
    );

    if (minPatience === 1) {
      signal = 'ultima_oportunidade';
      summaryMsg = 'Última oportunidade antes de jogador e empresário encerrarem as conversas.';
    } else if (evalRes.sportingBlocked || evalRes.roleBlocked) {
      signal = 'pouco_interessante';
      summaryMsg = evalRes.playerNote;
    } else if (combinedRatio >= 0.9) {
      signal = 'proximo_acordo';
      summaryMsg = 'As partes estão próximas de um acordo — ajuste fino enviado em contraproposta.';
    } else if (combinedRatio >= 0.8) {
      signal = 'considerando';
      summaryMsg = 'Jogador e agente estão considerando a proposta, mas apresentaram contraproposta.';
    } else if (combinedRatio >= 0.68) {
      signal = 'pouco_interessante';
      summaryMsg = 'A proposta foi considerada pouco interessante frente às expectativas.';
    } else {
      signal = 'muito_distante';
      summaryMsg = 'Proposta muito distante das expectativas do atleta e de seu representante.';
    }
  }

  const entry: NegotiationTurnEntry = {
    id: `nt_p_rej_${working.season}_${working.currentRound}_${attempts}`,
    round: working.currentRound,
    season: working.season,
    phase: 'pessoal',
    actor: !evalRes.playerAccepted ? 'jogador' : 'agente',
    signal,
    message: summaryMsg,
  };

  const cooldownRound = working.currentRound + 3;
  const nextSession: NegotiationSession = {
    ...session,
    stage: closed ? 'encerrada' : 'pessoal',
    personalAttempts: attempts,
    personalSignal: signal,
    playerReaction: closed && limits.playerPatienceLeft <= 0 ? summaryMsg : evalRes.playerNote,
    agentReaction: closed && limits.agentPatienceLeft <= 0 ? summaryMsg : evalRes.agentNote,
    lastPersonalOffer: offer,
    personalCounterOffer: closed ? null : counterOffer,
    closedReason: closed ? summaryMsg : undefined,
    cooldownUntilSeason: closed
      ? cooldownRound > working.totalRounds
        ? working.season + 1
        : working.season
      : undefined,
    cooldownUntilRound: closed
      ? cooldownRound > working.totalRounds
        ? 1
        : cooldownRound
      : undefined,
    lastUpdatedSeason: working.season,
    lastUpdatedRound: working.currentRound,
    history: [...session.history, entry],
    hiddenLimits: limits,
  };

  const nextState: GameState = {
    ...working,
    negotiations: {
      ...neg,
      playerRelations: updateRelationMap(
        neg.playerRelations,
        playerRel,
        playerRelDelta,
        working.season,
        working.currentRound,
        {
          rejectedOffers: playerRel.rejectedOffers + 1,
          failedNegotiations: playerRel.failedNegotiations + (closed ? 1 : 0),
          recentNote: closed ? 'Negociação contratual encerrada.' : evalRes.playerNote,
        },
      ),
      agentRelations: updateRelationMap(
        neg.agentRelations,
        agentRel,
        agentRelDelta,
        working.season,
        working.currentRound,
        {
          rejectedOffers: agentRel.rejectedOffers + 1,
          failedNegotiations: agentRel.failedNegotiations + (closed ? 1 : 0),
          recentNote: closed ? 'Conversas encerradas sem acordo.' : evalRes.agentNote,
        },
      ),
      sessions: {
        ...neg.sessions,
        [playerId]: nextSession,
      },
    },
  };

  return { state: nextState, session: nextSession, accepted: false };
}

export function cancelActiveNegotiation(state: GameState, playerId: string): GameState {
  const migrated = migrateNegotiationState(state);
  const neg = migrated.negotiations!;
  const session = neg.sessions[playerId];
  if (!session || session.stage === 'concluida' || session.stage === 'encerrada') {
    return migrated;
  }

  const nextSessions = { ...neg.sessions };
  delete nextSessions[playerId];
  return {
    ...migrated,
    negotiations: {
      ...neg,
      sessions: nextSessions,
    },
  };
}

/**
 * Evaluates squad role promises AND conditional bonuses after a calendar round.
 * Respects injuries/fatigue, recent signing grace period, and poor performance context
 * so players are never punished unfairly without sporting context.
 */
export function processRoundNegotiationConsequences(
  state: GameState,
  completedRound: number,
): GameState {
  const migrated = migrateNegotiationState(state);
  const neg = migrated.negotiations!;
  const userClub = migrated.clubs[migrated.userClubId];
  if (!userClub) return migrated;

  const userPlayedThisRound = migrated.fixtures.some(
    (f) =>
      f.round === completedRound &&
      f.played &&
      (f.homeClubId === userClub.id || f.awayClubId === userClub.id),
  );
  const starterSet = new Set(userClub.tactics.starterIds);
  const benchSet = new Set(userClub.tactics.benchIds);

  let nextPlayers = { ...migrated.players };
  let nextPlayerRelations = { ...neg.playerRelations };
  let nextAgentRelations = { ...neg.agentRelations };
  let nextPlayerTrust = { ...(migrated.playerTrust || {}) };
  let nextNews = migrated.newsFeed;
  let nextClubs = { ...migrated.clubs };
  let nextFinances = [...migrated.finances];

  // 1. Evaluate Role Promises for user squad players with active contract promises
  if (userPlayedThisRound) {
    for (const p of Object.values(nextPlayers)) {
      if (p.clubId !== userClub.id || !isSeniorSquadPlayer(p) || !p.contract?.promiseTracker) {
        continue;
      }

      const tracker = { ...p.contract.promiseTracker };
      if (tracker.lastEvaluatedSeason === migrated.season && tracker.lastEvaluatedRound === completedRound) {
        continue;
      }

      const started = starterSet.has(p.id);
      const onBench = benchSet.has(p.id);
      const avgRating =
        p.seasonStats.ratingCount >= 3
          ? p.seasonStats.ratingSum / p.seasonStats.ratingCount
          : 6.7;

      // Context protection: fatigue/injury or poor form excuses benching!
      const isPhysicallyLimited =
        p.fitness < 72 || (p.activeInjury?.roundsRemaining ?? 0) > 0;
      const isPoorSportingForm = !started && p.seasonStats.ratingCount >= 3 && avgRating < 6.0;

      if (!isPhysicallyLimited) {
        tracker.eligibleTeamMatches += 1;
      }
      if (started) {
        tracker.matchesStarted += 1;
        tracker.matchesPlayed += 1;
        tracker.consecutiveSnubs = 0;
      } else if (onBench) {
        if (!isPhysicallyLimited && !isPoorSportingForm) {
          tracker.consecutiveSnubs += 1;
        }
      } else if (!isPhysicallyLimited && !isPoorSportingForm) {
        tracker.consecutiveSnubs += 1;
      }

      tracker.lastEvaluatedRound = completedRound;
      tracker.lastEvaluatedSeason = migrated.season;

      let moraleDelta = 0;
      let playerRelDelta = 0;
      let agentRelDelta = 0;
      let keptIncrement = 0;
      let brokenIncrement = 0;

      const roleSpec = PROMISED_ROLE_META[tracker.promisedRole];
      const startShare =
        tracker.eligibleTeamMatches > 0
          ? tracker.matchesStarted / tracker.eligibleTeamMatches
          : 1;

      if (isPhysicallyLimited && !started) {
        tracker.note = `Ausência compreendida por condição física/recuperação (${p.fitness}%).`;
      } else if (isPoorSportingForm) {
        tracker.note = `Banco justificado pelo rendimento recente (nota ${avgRating.toFixed(1)}).`;
      } else if (tracker.eligibleTeamMatches >= 3) {
        if (startShare >= roleSpec.expectedStartShare) {
          tracker.status = 'cumprida';
          tracker.transferRequested = false;
          tracker.note = `Promessa de "${roleSpec.label}" está sendo cumprida (${Math.round(startShare * 100)}% titular).`;
          if (started && tracker.eligibleTeamMatches % 3 === 0) {
            moraleDelta += 2;
            playerRelDelta += 2;
            agentRelDelta += 1;
            keptIncrement = 1;
          }
        } else if (
          roleSpec.rank >= 3 &&
          (tracker.consecutiveSnubs >= 4 ||
            (tracker.eligibleTeamMatches >= 5 && startShare < roleSpec.expectedStartShare * 0.55))
        ) {
          const newlyBroken = tracker.status !== 'descumprida';
          tracker.status = 'descumprida';
          tracker.breachCount += 1;
          tracker.note = `Promessa de "${roleSpec.label}" descumprida (${Math.round(startShare * 100)}% como titular).`;
          moraleDelta -= newlyBroken ? 10 : 5;
          playerRelDelta -= newlyBroken ? 12 : 6;
          agentRelDelta -= newlyBroken ? 7 : 3;
          brokenIncrement = 1;

          if (tracker.breachCount >= 2 || (tracker.consecutiveSnubs >= 5 && roleSpec.rank >= 4)) {
            if (!tracker.transferRequested) {
              tracker.transferRequested = true;
              tracker.note = `Insatisfeito com a promessa descumprida de "${roleSpec.label}", ${p.name} pediu para ser negociado!`;
              const alertArticle = createConversationNewsArticle(
                migrated,
                `Clima tenso: ${p.name} cobra espaço e pede para sair do ${userClub.name}`,
                `Contratado sob promessa de atuar como ${roleSpec.label}, ${p.name} perdeu confiança após sequência fora dos titulares e sinalizou desejo de transferência.`,
                'diretoria',
              );
              nextNews = prependNewsArticles(nextNews, [alertArticle]);
            }
          }
        } else if (roleSpec.rank >= 3 && tracker.consecutiveSnubs >= 2) {
          tracker.status = 'em_risco';
          tracker.note = `Atenção: ${p.name} espera mais jogos como "${roleSpec.label}" (${tracker.consecutiveSnubs} jogos seguidos fora dos 11).`;
          moraleDelta -= 3;
          playerRelDelta -= 3;
        }
      }

      nextPlayers[p.id] = {
        ...p,
        morale: clamp(p.morale + moraleDelta, 20, 100),
        isTransferListed: tracker.transferRequested ? true : p.isTransferListed,
        contract: {
          ...p.contract,
          promiseTracker: tracker,
        },
      };

      if (playerRelDelta !== 0 || keptIncrement > 0 || brokenIncrement > 0) {
        const pRel = nextPlayerRelations[p.id] ?? getPlayerRelationship(migrated, p.id);
        nextPlayerRelations = updateRelationMap(
          nextPlayerRelations,
          pRel,
          playerRelDelta,
          migrated.season,
          completedRound,
          {
            promisesKept: pRel.promisesKept + keptIncrement,
            promisesBroken: pRel.promisesBroken + brokenIncrement,
            recentNote: tracker.note,
          },
        );
        nextPlayerTrust[p.id] = nextPlayerRelations[p.id].score;
      }

      if (agentRelDelta !== 0 || keptIncrement > 0 || brokenIncrement > 0) {
        const agent = getAgentForPlayer(migrated, p);
        const aRel = nextAgentRelations[agent.id] ?? getAgentRelationship(migrated, agent.id);
        nextAgentRelations = updateRelationMap(
          nextAgentRelations,
          aRel,
          agentRelDelta,
          migrated.season,
          completedRound,
          {
            promisesKept: aRel.promisesKept + keptIncrement,
            promisesBroken: aRel.promisesBroken + brokenIncrement,
            recentNote:
              brokenIncrement > 0
                ? `Promessa descumprida com cliente ${p.name}.`
                : `Clube honrando promessa com ${p.name}.`,
          },
        );
      }
    }
  }

  // 2. Evaluate Conditional Bonuses (appearances, goal+assist, performance, cup titles)
  const userWonCupThisRound = migrated.cups.some(
    (c) =>
      c.championClubId === userClub.id &&
      c.rounds[c.rounds.length - 1]?.calendarRound === completedRound,
  );

  const nextBonuses: ConditionalBonusObligation[] = neg.activeBonuses.map((bon) => {
    if (bon.settled) return bon;
    if (bon.paidSeasons.includes(migrated.season)) return bon;
    const p = nextPlayers[bon.playerId];
    if (!p || !isPlayerActive(p) || p.clubId !== bon.payerClubId) return bon;

    let triggered = false;
    if (bon.kind === 'club_appearances' || bon.kind === 'player_appearances') {
      triggered = p.seasonStats.matches >= bon.threshold;
    } else if (bon.kind === 'player_goal_assist') {
      triggered = p.seasonStats.goals + p.seasonStats.assists >= bon.threshold;
    } else if (bon.kind === 'player_performance') {
      const avg =
        p.seasonStats.ratingCount > 0
          ? p.seasonStats.ratingSum / p.seasonStats.ratingCount
          : 0;
      triggered = p.seasonStats.ratingCount >= bon.threshold && avg >= 7.2;
    } else if (bon.kind === 'player_title') {
      triggered = bon.payerClubId === userClub.id && userWonCupThisRound;
    }

    if (!triggered) return bon;

    const payer = nextClubs[bon.payerClubId];
    if (payer) {
      nextClubs[payer.id] = {
        ...payer,
        balance: payer.balance - bon.amount,
      };
      if (payer.id === userClub.id) {
        nextFinances.unshift({
          id: `fin_bon_${bon.id}_s${migrated.season}_r${completedRound}`,
          round: completedRound,
          season: migrated.season,
          category: 'Bônus Contratuais',
          description: bon.description,
          amount: -bon.amount,
        });
      }
    }
    if (bon.recipientClubId && nextClubs[bon.recipientClubId]) {
      const rec = nextClubs[bon.recipientClubId];
      nextClubs[rec.id] = {
        ...rec,
        balance: rec.balance + bon.amount,
        transferBudget: rec.transferBudget + Math.round(bon.amount * 0.65),
      };
    }

    return {
      ...bon,
      paidSeasons: [...bon.paidSeasons, migrated.season],
      settled: !bon.recurringAnnual,
    };
  });

  return {
    ...migrated,
    clubs: nextClubs,
    players: nextPlayers,
    playerTrust: nextPlayerTrust,
    finances: nextFinances.slice(0, 120),
    newsFeed: nextNews,
    negotiations: {
      ...neg,
      playerRelations: nextPlayerRelations,
      agentRelations: nextAgentRelations,
      activeBonuses: nextBonuses,
    },
  };
}

/**
 * Processes annual installments, title bonuses on league title, promotion wage-rise clauses,
 * and cleans up inactive/retired entries at season transition.
 */
export function processAnnualNegotiationCommitments(
  state: GameState,
  params: {
    finishedSeason: number;
    nextSeason: number;
    userWonLeague: boolean;
    userPromoted: boolean;
  },
): GameState {
  const migrated = migrateNegotiationState(state);
  const neg = migrated.negotiations!;
  const userClubId = migrated.userClubId;

  const nextClubs = { ...migrated.clubs };
  const nextPlayers = { ...migrated.players };
  const nextFinances = [...migrated.finances];

  // 1. League title conditional bonuses for finished season
  const bonusesAfterTitles = neg.activeBonuses.map((bon) => {
    if (
      bon.kind === 'player_title' &&
      !bon.settled &&
      !bon.paidSeasons.includes(params.finishedSeason) &&
      bon.payerClubId === userClubId &&
      params.userWonLeague
    ) {
      const p = nextPlayers[bon.playerId];
      if (p && p.clubId === userClubId) {
        const payer = nextClubs[userClubId];
        nextClubs[userClubId] = { ...payer, balance: payer.balance - bon.amount };
        nextFinances.unshift({
          id: `fin_bon_lg_${bon.id}_s${params.finishedSeason}`,
          round: 1,
          season: params.nextSeason,
          category: 'Bônus Contratuais',
          description: `${bon.description} (Título da Liga T${params.finishedSeason})`,
          amount: -bon.amount,
        });
        return {
          ...bon,
          paidSeasons: [...bon.paidSeasons, params.finishedSeason],
        };
      }
    }
    return bon;
  });

  // 2. Annual transfer installment payments due in nextSeason
  const nextInstallments: TransferInstallmentSchedule[] = [];
  for (const inst of neg.installments) {
    if (inst.seasonsRemaining <= 0 || inst.remainingAmount <= 0) continue;
    if (inst.nextDueSeason <= params.nextSeason) {
      const due =
        inst.seasonsRemaining === 1
          ? inst.remainingAmount
          : Math.min(inst.remainingAmount, inst.perSeasonAmount);
      const payer = nextClubs[inst.fromClubId];
      const seller = nextClubs[inst.toClubId];
      if (payer) {
        nextClubs[payer.id] = {
          ...payer,
          balance: payer.balance - due,
        };
        if (payer.id === userClubId) {
          nextFinances.unshift({
            id: `fin_inst_${inst.id}_s${params.nextSeason}`,
            round: 1,
            season: params.nextSeason,
            category: 'Parcelas de Transferência',
            description: `Parcela anual por ${inst.playerName} (${seller?.shortName || 'Clube'})`,
            amount: -due,
          });
        }
      }
      if (seller) {
        nextClubs[seller.id] = {
          ...seller,
          balance: seller.balance + due,
          transferBudget: seller.transferBudget + Math.round(due * 0.6),
        };
      }

      const remainingAmount = Math.max(0, inst.remainingAmount - due);
      const seasonsRemaining = inst.seasonsRemaining - 1;
      if (seasonsRemaining > 0 && remainingAmount > 0) {
        nextInstallments.push({
          ...inst,
          remainingAmount,
          seasonsRemaining,
          nextDueSeason: params.nextSeason + 1,
        });
      }
    } else {
      nextInstallments.push(inst);
    }
  }

  // 3. Apply promotion wage-rise clauses & reset per-season promise counters softly
  for (const p of Object.values(nextPlayers)) {
    if (p.clubId !== userClubId || !isPlayerActive(p) || !p.contract) continue;
    let nextWage = p.wage;
    if (params.userPromoted && p.contract.promotionWageRisePct > 0) {
      nextWage = roundWageStep(p.wage * (1 + p.contract.promotionWageRisePct / 100));
    }
    nextPlayers[p.id] = {
      ...p,
      wage: nextWage,
      contract: {
        ...p.contract,
        weeklyWage: nextWage,
        contractYears: p.contractYears,
      },
    };
  }

  // Filter out retired players from active bonuses & sell-on clauses
  const cleanedBonuses = bonusesAfterTitles.filter((b) => {
    const p = nextPlayers[b.playerId];
    return Boolean(p && isPlayerActive(p) && p.clubId === b.payerClubId && !b.settled);
  });
  const cleanedSellOn = neg.sellOnClauses.filter((s) => {
    const p = nextPlayers[s.playerId];
    return Boolean(s.active && p && isPlayerActive(p));
  });

  return {
    ...migrated,
    clubs: nextClubs,
    players: nextPlayers,
    finances: nextFinances.slice(0, 120),
    negotiations: {
      ...neg,
      installments: nextInstallments,
      activeBonuses: cleanedBonuses,
      sellOnClauses: cleanedSellOn,
    },
  };
}

/**
 * Pays out an active sell-on clause when the user sells a player who had a future sale percentage clause.
 */
export function settleSellOnClauseOnSale(
  state: GameState,
  playerId: string,
  grossSaleFee: number,
  sellingClubId?: string,
): GameState {
  const migrated = migrateNegotiationState(state);
  const neg = migrated.negotiations!;
  const sellerId = sellingClubId ?? migrated.userClubId;
  const clause = neg.sellOnClauses.find(
    (c) => c.playerId === playerId && c.active && c.holdingClubId === sellerId,
  );
  if (!clause || grossSaleFee <= 0) return migrated;

  const payout = Math.round((grossSaleFee * clause.percentage) / 100);
  if (payout <= 0) return migrated;

  const sellingClub = migrated.clubs[sellerId];
  const beneficiary = migrated.clubs[clause.beneficiaryClubId];
  if (!sellingClub) return migrated;

  const nextClubs = { ...migrated.clubs };
  nextClubs[sellingClub.id] = {
    ...sellingClub,
    balance: sellingClub.balance - payout,
    transferBudget: Math.max(0, sellingClub.transferBudget - payout),
  };
  if (beneficiary) {
    const isUserBeneficiary = beneficiary.id === migrated.userClubId;
    nextClubs[beneficiary.id] = {
      ...beneficiary,
      balance: beneficiary.balance + payout,
      transferBudget:
        beneficiary.transferBudget +
        (isUserBeneficiary || beneficiary.balance + payout > 0 ? Math.round(payout * 0.6) : 0),
    };
  }

  let nextFinances: FinancialRecord[] = migrated.finances;
  if (sellingClub.id === migrated.userClubId) {
    nextFinances = [
      {
        id: `fin_sellon_pay_${migrated.season}_${migrated.currentRound}_${playerId}`,
        round: migrated.currentRound,
        season: migrated.season,
        category: 'Transferência' as const,
        description: `Cláusula de revenda (${clause.percentage}%) paga ao ${clause.beneficiaryClubName} por ${clause.playerName}`,
        amount: -payout,
      },
      ...nextFinances,
    ].slice(0, 120);
  } else if (beneficiary && beneficiary.id === migrated.userClubId) {
    nextFinances = [
      {
        id: `fin_sellon_rec_${migrated.season}_${migrated.currentRound}_${playerId}`,
        round: migrated.currentRound,
        season: migrated.season,
        category: 'Transferência' as const,
        description: `Cláusula de revenda (${clause.percentage}%) recebida do ${sellingClub.shortName} por ${clause.playerName}`,
        amount: payout,
      },
      ...nextFinances,
    ].slice(0, 120);
  }

  return {
    ...migrated,
    clubs: nextClubs,
    finances: nextFinances,
    negotiations: {
      ...neg,
      sellOnClauses: neg.sellOnClauses.map((c) =>
        c.id === clause.id ? { ...c, active: false } : c,
      ),
    },
  };
}

/**
 * Checks whether a player with a broken role promise refuses an automatic renewal in President Conversations.
 */
export function isPlayerRefusingRenewalDueToPromise(state: GameState, playerId: string): {
  refusing: boolean;
  reason?: string;
} {
  const player = state.players[playerId];
  const tracker = player?.contract?.promiseTracker;
  if (!tracker) return { refusing: false };
  const rel = getPlayerRelationship(state, playerId);
  if (tracker.transferRequested || (tracker.status === 'descumprida' && rel.score < 42)) {
    return {
      refusing: true,
      reason: `${player.name} recusou renovar no momento por causa da promessa descumprida de "${PROMISED_ROLE_META[tracker.promisedRole].label}". Dê sequência em campo ou recupere a confiança primeiro.`,
    };
  }
  return { refusing: false };
}
