import {
  calculateMarketValue,
  calculateWeeklyWage,
} from '../data/worldDatabase';
import type {
  AutonomousMarketMove,
  AutonomousMarketState,
  Club,
  ClubFinancialSnapshot,
  ClubMarketNeed,
  ClubMarketStrategy,
  ClubRecruitmentPolicy,
  ClubReplacementTarget,
  ClubScoutKnowledgeEntry,
  GameState,
  IncomingTransferOffer,
  LoanOfferTerms,
  MarketAgentPitch,
  MarketSector,
  MarketValuationBreakdown,
  NewsArticle,
  Player,
  Position,
  PotentialBand,
  SellOnClauseRecord,
  TransferInstallmentSchedule,
} from '../types/game';
import {
  canExecuteMarketOperation,
  getTransferWindowStatus,
  TRANSFER_WINDOWS,
} from './transferWindowRules';
export { canExecuteMarketOperation, getTransferWindowStatus, TRANSFER_WINDOWS };
import { formatMoney } from '../utils/format';
import {
  applyPermanentTransferWithEcosystem,
  computeAllClubsEffectiveWeeklyWages,
  computeClubEffectiveWeeklyWages,
  computeEcosystemMarketValue,
  getClubManagementProfile,
} from './footballEcosystemEngine';
import {
  computeAllClubsFinancialSnapshots,
  computeClubFinancialSnapshot,
} from './seasonRoundFinances';
import { executeLoanAgreement } from './loanEngine';
import { canClubReleaseSeniorPlayer } from './tacticsEngine';
import {
  adjustNegotiationRelationship,
  getAgentForPlayer,
  getAgentRelationship,
  getClubRelationship,
  getClubRivalryLevel,
  migrateNegotiationState,
  settleSellOnClauseOnSale,
} from './negotiationEngine';
import { createBehavioralNewsArticle, prependNewsArticles } from './newsEngine';
import {
  computePersonalLifeContractModifiers,
  recordPlayerMemory,
} from './playerBehaviorEngine';
import { clamp, createSeededRng } from './playerIdentityEngine';
import { estimatePotentialBand } from './scoutingEngine';
import { autoPickBestLineup } from './tacticsEngine';
import {
  DEFAULT_WORLD_SEED,
  isPlayerActive,
  isSeniorSquadPlayer,
  isUnattachedYouth,
  isYouthAcademyPlayer,
} from './worldPopulationEngine';
import {
  getClubYouthPlayers,
  promoteYouthPlayerToSenior,
} from './youthAcademyEngine';
import {
  AI_STARTER_REPLACEMENT_TRIGGER_MAX_SQUAD,
  evaluateGoalkeeperProtectionAfterMove,
  MAX_AI_SQUAD_FOR_BUY,
  MAX_AI_SQUAD_FOR_FREE_AGENT,
  MAX_AI_SQUAD_FOR_YOUTH_REPLACEMENT,
  MAX_PROFESSIONAL_SQUAD_FOR_LOAN,
  MIN_PROFESSIONAL_SQUAD_SIZE,
} from './squadMinimumRule';

export const AUTONOMOUS_MARKET_VERSION = 1;

const SECTOR_POSITIONS: Record<MarketSector, Position[]> = {
  GOL: ['GOL'],
  ZAG: ['ZAG'],
  LAT: ['LD', 'LE'],
  MEIO: ['VOL', 'MC', 'MEI'],
  ATA: ['PD', 'PE', 'ATA'],
};

const SECTOR_MIN_DEPTH: Record<MarketSector, number> = {
  GOL: 2,
  ZAG: 3,
  LAT: 2,
  MEIO: 5,
  ATA: 3,
};

const SECTOR_LABELS: Record<MarketSector, string> = {
  GOL: 'Goleiro',
  ZAG: 'Zagueiro',
  LAT: 'Lateral',
  MEIO: 'Meio-campo',
  ATA: 'Ataque',
};

const MAX_WORLD_MOVES = 180;
const MAX_PROCESSED_EVENTS = 160;
const MAX_INCOMING_OFFERS = 18;
const MAX_AGENT_PITCHES = 14;
const MAX_PENDING_REPLACEMENTS = 36;

function roundNiceMoney(amount: number): number {
  if (amount <= 0) return 0;
  if (amount < 200_000) return Math.max(25_000, Math.round(amount / 25_000) * 25_000);
  if (amount < 2_000_000) return Math.round(amount / 50_000) * 50_000;
  if (amount < 15_000_000) return Math.round(amount / 250_000) * 250_000;
  return Math.round(amount / 500_000) * 500_000;
}

function roundWageNice(amount: number): number {
  return Math.max(4_000, Math.round(amount / 1_000) * 1_000);
}

export function positionToSector(pos: Position): MarketSector {
  if (pos === 'GOL') return 'GOL';
  if (pos === 'ZAG') return 'ZAG';
  if (pos === 'LD' || pos === 'LE') return 'LAT';
  if (pos === 'VOL' || pos === 'MC' || pos === 'MEI') return 'MEIO';
  return 'ATA';
}

function absRound(season: number, round: number, totalRounds = 32): number {
  return (Math.max(1, season) - 1) * totalRounds + Math.max(1, round);
}

const MAX_CLUB_SCOUT_KNOWLEDGE = 32;

export type AcquisitionObjective =
  | 'rendimento_imediato'
  | 'desenvolvimento'
  | 'oportunidade_mercado';

export interface ClubPlayerMarketPerception {
  knowledge: number;
  judgingAccuracy: number;
  confidence: 'insuficiente' | 'baixa' | 'media' | 'alta';
  isReliableForPotential: boolean;
  estimatedOverall: number;
  overallErrorMargin: number;
  estimatedPotentialBand: PotentialBand | null;
  potentialAssessment: 'desconhecido' | 'baixo' | 'medio' | 'alto';
}

function potentialBandToAssessment(
  band: PotentialBand | null,
): ClubPlayerMarketPerception['potentialAssessment'] {
  if (!band) return 'desconhecido';
  if (band === 'Limitado' || band === 'Comum') return 'baixo';
  if (band === 'Promissor') return 'medio';
  return 'alto';
}

/**
 * Computes a deterministic overall estimate strictly from publicly observable signals
 * (club reputation, league tier, starter status, age curve, and recent match rating).
 * NEVER reads `player.overall`, `player.potential`, or `player.marketValue`.
 */
function estimateObservableOverallBaseline(
  state: GameState,
  player: Player,
  sellerClub?: Club | null,
): number {
  const club = sellerClub !== undefined ? sellerClub : player.clubId ? state.clubs[player.clubId] || null : null;
  const league = club ? state.leagues.find((l) => l.id === club.leagueId) : null;
  const tier = league?.tier ?? 2;

  const baseFromClub = club
    ? club.reputation
    : tier === 1
      ? 72
      : tier === 2
        ? 66
        : tier === 3
          ? 60
          : 55;
  const tierAdj = tier === 1 ? 0 : tier === 2 ? -2 : tier === 3 ? -4 : -6;
  const isStarter = club ? club.tactics.starterIds.includes(player.id) : false;
  const roleAdj = club ? (isStarter ? 2 : -4) : -2;

  const ageAdj =
    player.age <= 19
      ? -6
      : player.age <= 21
        ? -3
        : player.age <= 23
          ? -1
          : player.age <= 29
            ? 1
            : player.age <= 32
              ? -1
              : -3;

  const avgRating =
    player.seasonStats.ratingCount > 0
      ? player.seasonStats.ratingSum / player.seasonStats.ratingCount
      : player.form.length > 0
        ? player.form.reduce((s, r) => s + r, 0) / player.form.length
        : 6.5;
  const formAdj = clamp(Math.round((avgRating - 6.5) * 4), -4, 5);

  return clamp(Math.round(baseFromClub + tierAdj + roleAdj + ageAdj + formAdj), 42, 92);
}

/**
 * Evaluates a club's individual, fallible, deterministic perception of an external player.
 * Reuses scoutingEngine.estimatePotentialBand() and regional capture network metadata,
 * WITHOUT exposing raw true overall or potential when observation is insufficient or unreliable.
 */
export function evaluateClubPlayerPerception(params: {
  state: GameState;
  club: Club;
  player: Player;
  overrideKnowledge?: number;
  overrideJudgingAccuracy?: number;
}): ClubPlayerMarketPerception {
  const { state, club, player } = params;
  const worldSeed = state.worldSeed ?? DEFAULT_WORLD_SEED;
  const persisted = state.autonomousMarket?.clubScoutKnowledge?.[club.id]?.[player.id];
  const sellerClub = player.clubId ? state.clubs[player.clubId] : null;

  // Estimate club judging accuracy (1..20) from facilities & reputation (no new scouting system)
  const youthFac = club.facilities?.youth ?? 2;
  const analyticsFac = club.facilities?.analytics ?? 2;
  const baseAccuracy = clamp(
    Math.round(5 + youthFac * 1.4 + analyticsFac * 1.6 + Math.max(0, club.reputation - 55) * 0.12),
    4,
    20,
  );
  const judgingAccuracy = clamp(
    Math.round(params.overrideJudgingAccuracy ?? baseAccuracy),
    1,
    20,
  );

  let knowledge: number;
  if (params.overrideKnowledge !== undefined) {
    knowledge = clamp(Math.round(params.overrideKnowledge), 0, 100);
  } else if (persisted) {
    knowledge = clamp(Math.round(persisted.knowledge), 0, 100);
  } else {
    // Baseline exposure only from observable public/regional signals (never true potential)
    const sameLeague = Boolean(sellerClub && sellerClub.leagueId === club.leagueId);
    const sameCountry = Boolean(sellerClub && sellerClub.country === club.country);
    const netBonus = club.captureNetwork && sellerClub && sameCountry ? 8 : 0;
    const exposureBonus = Math.min(18, (player.careerHistory?.length ?? 0) * 4);
    const listedBonus = player.isTransferListed || player.transferRequested ? 14 : 0;
    const starterBonus = sellerClub?.tactics.starterIds.includes(player.id) ? 10 : 0;
    const rawBase =
      18 +
      (sameLeague ? 24 : sameCountry ? 12 : 4) +
      netBonus +
      exposureBonus +
      listedBonus +
      starterBonus +
      Math.round(analyticsFac * 2.5);
    knowledge = clamp(rawBase, 12, 92);
  }

  const confidence: ClubPlayerMarketPerception['confidence'] =
    knowledge < 35
      ? 'insuficiente'
      : knowledge < 65
        ? 'baixa'
        : knowledge >= 80 && judgingAccuracy >= 13
          ? 'alta'
          : 'media';
  const isReliableForPotential = confidence === 'media' || confidence === 'alta';

  // Deterministic per-(club, player) error margin inversely proportional to observation depth
  const rng = createSeededRng(`mkt_perc_${worldSeed}_${club.id}_${player.id}_k${knowledge}`);
  const overallErrorMargin = clamp(
    Math.round(8 - (knowledge / 100) * 5.2 - (judgingAccuracy / 20) * 2.2),
    1,
    7,
  );
  const overallNoise = Math.round((rng() * 2 - 1) * overallErrorMargin);

  // Without reliable scouting (knowledge < 65), NEVER read player.overall directly or indirectly.
  // With reliable scouting (knowledge >= 65), the scout has actually observed the player and only
  // carries deterministic scouting noise inversely proportional to knowledge and judging accuracy.
  const baseOverall = isReliableForPotential
    ? player.overall
    : estimateObservableOverallBaseline(state, player, sellerClub);
  const estimatedOverall = clamp(baseOverall + overallNoise, 35, 99);

  // Critical guard: insufficient knowledge NEVER yields a trusted potential band
  let estimatedPotentialBand: PotentialBand | null = null;
  if (knowledge >= 35) {
    estimatedPotentialBand = estimatePotentialBand(
      player,
      judgingAccuracy,
      knowledge,
      `mkt_pot_${worldSeed}_${club.id}_${player.id}_k${knowledge}`,
    );
  }

  const potentialAssessment = potentialBandToAssessment(estimatedPotentialBand);

  return {
    knowledge,
    judgingAccuracy,
    confidence,
    isReliableForPotential,
    estimatedOverall,
    overallErrorMargin,
    estimatedPotentialBand,
    potentialAssessment,
  };
}

/**
 * Persists a bounded club-to-player scouting knowledge snapshot inside autonomousMarket.
 */
export function recordClubPlayerObservation(
  knowledgeMap: Record<string, Record<string, ClubScoutKnowledgeEntry>>,
  clubId: string,
  playerId: string,
  perception: ClubPlayerMarketPerception,
  season: number,
  round: number,
  knowledgeGain = 10,
): void {
  const clubEntries = { ...(knowledgeMap[clubId] || {}) };
  const prev = clubEntries[playerId];
  const nextKnowledge = clamp(
    Math.max(prev?.knowledge ?? 0, perception.knowledge) + (prev ? knowledgeGain : 0),
    0,
    98,
  );
  clubEntries[playerId] = {
    knowledge: nextKnowledge,
    lastSeenSeason: season,
    lastSeenRound: round,
    estimatedOverall: perception.estimatedOverall,
    potentialBand: perception.estimatedPotentialBand,
    confidence: perception.confidence,
  };

  const keys = Object.keys(clubEntries);
  if (keys.length > MAX_CLUB_SCOUT_KNOWLEDGE) {
    keys
      .sort((a, b) => {
        const ea = clubEntries[a];
        const eb = clubEntries[b];
        return (
          ea.lastSeenSeason - eb.lastSeenSeason ||
          ea.lastSeenRound - eb.lastSeenRound ||
          a.localeCompare(b)
        );
      })
      .slice(0, keys.length - MAX_CLUB_SCOUT_KNOWLEDGE)
      .forEach((k) => {
        delete clubEntries[k];
      });
  }

  knowledgeMap[clubId] = clubEntries;
}

/**
 * Distinguishes the three legitimate acquisition objectives using ONLY perceived player info.
 */
export function classifyAcquisitionObjective(params: {
  buyer: Club;
  buyerStrat: ClubMarketStrategy;
  player: Player;
  perception: ClubPlayerMarketPerception;
}): {
  objective: AcquisitionObjective | null;
  rejectionReason: 'sportingMismatch' | 'insufficientInfo' | 'unfavorablePotential' | null;
} {
  const { buyer, buyerStrat, player, perception } = params;
  const estOvr = perception.estimatedOverall;

  // C. Market opportunity: listed, expiring, or free agent with viable perceived level
  const isMarketOpportunity =
    player.clubId === null || player.isTransferListed || player.contractYears <= 1;

  // B. Development investment: 18-23yo with RELIABLE high estimated potential & buyer capacity
  const buyerCanDevelopYouth =
    (buyer.facilities?.youth ?? 2) >= 3 || buyerStrat.policy === 'jovens_revenda';
  if (player.age >= 18 && player.age <= 23 && buyerCanDevelopYouth) {
    // Fits immediate band already -> check below as immediate/opportunity
    if (estOvr < buyer.reputation - 9) {
      if (perception.knowledge < 35) {
        return { objective: null, rejectionReason: 'insufficientInfo' };
      }
      if (!perception.isReliableForPotential) {
        return { objective: null, rejectionReason: 'insufficientInfo' };
      }
      if (perception.potentialAssessment !== 'alto') {
        return { objective: null, rejectionReason: 'unfavorablePotential' };
      }
      // Allow modest current overall (down to rep - 22) ONLY with reliable high potential evidence
      if (estOvr >= buyer.reputation - 22) {
        return { objective: 'desenvolvimento', rejectionReason: null };
      }
      return { objective: null, rejectionReason: 'sportingMismatch' };
    }
  }

  // Policy identity: youth-resale clubs focus on <=23 development or <=26 value opportunities
  if (buyerStrat.policy === 'jovens_revenda' && !isMarketOpportunity && player.age > 26) {
    return { objective: null, rejectionReason: 'sportingMismatch' };
  }

  // A. Immediate impact / C. Opportunity within perceived sporting band
  const minOvr =
    buyerStrat.policy === 'estrelas_prontas'
      ? buyer.reputation - 4
      : isMarketOpportunity
        ? buyer.reputation - 11
        : buyer.reputation - 9;
  const maxOvr = buyer.reputation + 7;

  if (estOvr >= minOvr && estOvr <= maxOvr) {
    if (isMarketOpportunity && (buyerStrat.policy === 'oportunidades_mercado' || player.isTransferListed || player.contractYears <= 1)) {
      return { objective: 'oportunidade_mercado', rejectionReason: null };
    }
    if (player.age <= 23 && buyerStrat.policy === 'jovens_revenda') {
      if (perception.isReliableForPotential && perception.potentialAssessment === 'baixo') {
        return { objective: null, rejectionReason: 'unfavorablePotential' };
      }
      return { objective: 'desenvolvimento', rejectionReason: null };
    }
    return { objective: 'rendimento_imediato', rejectionReason: null };
  }

  return { objective: null, rejectionReason: 'sportingMismatch' };
}


/**
 * Differentiates estimated fair value from asking price based on club financial stress,
 * contract length, demand, transfer request, and youth potential.
 */
export interface MarketValuationOptions {
  /** Club viewing the valuation; when different from selling club, buyer-safe mode applies automatically. */
  viewerClubId?: string | null;
  perspective?: 'seller' | 'buyer' | 'neutral';
  /** Optional scouted overall estimate used instead of exact hidden `player.overall`. */
  observedOverall?: number;
  /** Optional scouted potential estimate (only used when buyer scouting provides it). */
  observedPotential?: number | null;
  /** Optional confidence (0..100) for the buyer's scouting estimate. */
  scoutConfidence?: number;
  /** Optional precomputed seller financial snapshot to avoid redundant O(P) scans inside batch market rounds. */
  sellerFinancialSnapshot?: ClubFinancialSnapshot | null;
}

export function computeMarketValuation(
  state: GameState,
  player: Player,
  sellingClub?: Club | null,
  precomputedTotalWeeklyWages?: number,
  options?: MarketValuationOptions,
): MarketValuationBreakdown {
  const club = sellingClub !== undefined ? sellingClub : player.clubId ? state.clubs[player.clubId] || null : null;
  const league = club ? state.leagues.find((l) => l.id === club.leagueId) : null;
  const leagueTier = league?.tier ?? 2;
  const clubFormRep =
    club ? state.ecosystem?.clubFormationStats?.[club.id]?.formativeReputation ?? 60 : 60;
  const interestCount = player.marketInterestClubIds?.length ?? 0;

  const isBuyerPerspective =
    options?.perspective === 'buyer' ||
    Boolean(options?.viewerClubId && club && options.viewerClubId !== club.id);

  // Derive buyer perception strictly without falling back to exact real player.overall/potential
  let derivedPerception: ClubPlayerMarketPerception | null = null;
  if (isBuyerPerspective && options?.observedOverall === undefined) {
    const viewerClub = options?.viewerClubId ? state.clubs[options.viewerClubId] : null;
    if (viewerClub) {
      derivedPerception = evaluateClubPlayerPerception({
        state,
        club: viewerClub,
        player,
      });
    } else {
      const worldSeed = state.worldSeed ?? DEFAULT_WORLD_SEED;
      const noiseRng = createSeededRng(`mkt_blind_${worldSeed}_${player.id}`);
      const blindBaseline = estimateObservableOverallBaseline(state, player, club);
      const estOvr = clamp(blindBaseline + Math.round((noiseRng() * 2 - 1) * 5), 35, 99);
      derivedPerception = {
        knowledge: 20,
        judgingAccuracy: 8,
        confidence: 'insuficiente',
        isReliableForPotential: false,
        estimatedOverall: estOvr,
        overallErrorMargin: 5,
        estimatedPotentialBand: null,
        potentialAssessment: 'desconhecido',
      };
    }
  }

  const perceivedOverall = isBuyerPerspective
    ? (options?.observedOverall ?? derivedPerception!.estimatedOverall)
    : player.overall;

  const effectiveScoutConfidence = isBuyerPerspective
    ? (options?.scoutConfidence ?? derivedPerception?.knowledge ?? 0)
    : 100;

  // Buyer perspective strictly hides true hidden `player.potential` unless explicitly observed via scouting
  const ecoEstimated = computeEcosystemMarketValue({
    player,
    club,
    leagueTier,
    season: state.season,
    worldSeed: state.worldSeed ?? DEFAULT_WORLD_SEED,
    interestCount,
    clubFormationReputation: clubFormRep,
    hideHiddenPotential: isBuyerPerspective,
    observedOverall: isBuyerPerspective ? perceivedOverall : undefined,
  });

  // In buyer perspective, stay anchored to perceived attributes without blending raw player.marketValue
  const baseBlend = isBuyerPerspective
    ? ecoEstimated
    : player.clubId === null
      ? Math.max(100_000, Math.round(ecoEstimated * 0.72))
      : Math.round(ecoEstimated * 0.7 + player.marketValue * 0.3);

  const estimatedValue = roundNiceMoney(baseBlend);

  if (!club) {
    return {
      estimatedValue,
      askingPrice: 0,
      distressDiscountPct: 0,
      contractFactor: 1,
      demandPremiumPct: 0,
      reasonTag: 'Livre no mercado (sem taxa de transferência)',
    };
  }

  // Contract remaining factor
  const contractFactor =
    player.contractYears <= 1
      ? 0.78
      : player.contractYears === 2
        ? 0.96
        : player.contractYears >= 4
          ? 1.12
          : 1.04;

  // Club financial distress check using real recurring revenues, effective wages, youth, capture & commitments
  const sellerSnap =
    options?.sellerFinancialSnapshot !== undefined
      ? options.sellerFinancialSnapshot
      : computeClubFinancialSnapshot(state, club.id);
  const weeklyRevenue = sellerSnap
    ? sellerSnap.totalExpectedWeeklyRevenue
    : Math.max(80_000, club.tvRightsWeekly + club.sponsorWeekly);
  const effectiveWages =
    precomputedTotalWeeklyWages ??
    sellerSnap?.effectiveWeeklyWages ??
    computeClubEffectiveWeeklyWages(club.id, state.players).totalWeeklyWages;
  const totalRecurringExpenses = sellerSnap
    ? effectiveWages +
      sellerSnap.youthWeeklyCost +
      sellerSnap.captureWeeklyCost +
      sellerSnap.ownerStaffWeeklyCost
    : effectiveWages;
  const expenseRatio = totalRecurringExpenses / Math.max(1, weeklyRevenue);
  const lowCashThreshold =
    sellerSnap?.minCashReserve ??
    (leagueTier === 1 ? 5_000_000 : leagueTier === 2 ? 1_800_000 : 750_000);
  const availableCash = sellerSnap ? sellerSnap.effectiveAvailableCash : club.balance;

  let distressDiscountPct = 0;
  if (club.balance < 0 || availableCash < lowCashThreshold * 0.45 || expenseRatio > 1.14) {
    distressDiscountPct = 24;
  } else if (availableCash < lowCashThreshold || expenseRatio > 0.96) {
    distressDiscountPct = 13;
  }

  // Transfer list / player request vs key starter protection
  let statusMult = 1.0;
  let reasonTag = 'Valorização padrão de mercado';
  const isStarter = club.tactics.starterIds.includes(player.id);

  if (player.transferRequested) {
    statusMult = 0.86;
    reasonTag = 'Atleta pediu negociação';
  } else if (player.isTransferListed) {
    statusMult = 0.88;
    reasonTag = 'Listado para negociação';
  } else if (isStarter && perceivedOverall >= club.reputation - 2) {
    statusMult = 1.16;
    reasonTag = 'Peça titular protegida pelo clube';
  }

  // Youth upside premium: seller uses internal knowledge; buyer ONLY uses observed scout potential or form
  let youthPremium = 0;
  if (!isBuyerPerspective) {
    const potentialGap = player.potential - player.overall;
    if (player.age <= 21 && potentialGap >= 8) {
      youthPremium = 0.14;
      if (reasonTag === 'Valorização padrão de mercado') {
        reasonTag = 'Jovem com alto potencial valorizado';
      }
    }
  } else if (player.age <= 21) {
    const hasReliableNumericPot =
      typeof options?.observedPotential === 'number' &&
      effectiveScoutConfidence >= 60 &&
      options.observedPotential - perceivedOverall >= 8;
    const hasReliableDerivedPot =
      derivedPerception !== null &&
      derivedPerception.isReliableForPotential &&
      derivedPerception.potentialAssessment === 'alto';
    if (hasReliableNumericPot || hasReliableDerivedPot) {
      youthPremium = 0.1;
      if (reasonTag === 'Valorização padrão de mercado') {
        reasonTag = 'Jovem promessa observada no mercado';
      }
    } else {
      const obsRating =
        player.seasonStats.ratingCount > 0
          ? player.seasonStats.ratingSum / player.seasonStats.ratingCount
          : player.form.length > 0
            ? player.form.reduce((s, r) => s + r, 0) / player.form.length
            : 6.5;
      if (obsRating >= 7.0) {
        youthPremium = 0.06;
        if (reasonTag === 'Valorização padrão de mercado') {
          reasonTag = 'Jovem em boa fase recente';
        }
      }
    }
  }

  // Multi-club demand premium
  const demandPremiumPct = Math.min(18, interestCount * 6);

  if (distressDiscountPct >= 12 && !player.isTransferListed) {
    reasonTag = 'Clube pressionado financeiramente pode negociar com desconto';
  } else if (player.contractYears <= 1) {
    reasonTag = 'Último ano de contrato reduz pedida';
  }

  const rawAsking =
    estimatedValue *
    contractFactor *
    statusMult *
    (1 - distressDiscountPct / 100) *
    (1 + youthPremium + demandPremiumPct / 100);

  // Prevent runaway asking prices (bounded strictly around estimatedValue)
  const askingPrice = roundNiceMoney(
    clamp(rawAsking, estimatedValue * 0.55, estimatedValue * 1.55),
  );

  return {
    estimatedValue,
    askingPrice,
    distressDiscountPct,
    contractFactor,
    demandPremiumPct,
    reasonTag,
  };
}

/**
 * Evaluates a club's distinct market strategy, financial capacity, positional needs, and surplus.
 */
export function evaluateClubMarketStrategy(
  state: GameState,
  clubId: string,
  precomputedSeniorSquad?: Player[],
  precomputedTotalWeeklyWages?: number,
  precomputedSnapshot?: ClubFinancialSnapshot,
): ClubMarketStrategy | null {
  const club = state.clubs[clubId];
  if (!club) return null;

  const squad =
    precomputedSeniorSquad ||
    Object.values(state.players).filter((p) => p.clubId === clubId && isSeniorSquadPlayer(p));
  const league = state.leagues.find((l) => l.id === club.leagueId);
  const leagueTier = league?.tier ?? (club.leagueId === 'conmebol_ext' ? 1 : 2);

  // Standing position & season objective
  const tableObj = state.standings[club.leagueId];
  let rank = 10;
  let leagueSize = 20;
  if (tableObj) {
    const sorted = Object.values(tableObj).sort(
      (a, b) =>
        b.points - a.points ||
        b.won - a.won ||
        b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst),
    );
    leagueSize = Math.max(4, sorted.length);
    const idx = sorted.findIndex((e) => e.clubId === clubId);
    if (idx >= 0) rank = idx + 1;
  }

  const seasonObjective: ClubMarketStrategy['seasonObjective'] =
    club.reputation >= 80 || rank <= 3
      ? 'titulo'
      : club.reputation >= 72 || rank <= Math.ceil(leagueSize * 0.35)
        ? 'vaga_continental'
        : rank >= Math.floor(leagueSize * 0.78)
          ? 'permanencia'
          : 'meio_tabela';

  // Real economic reality from single-source financial snapshot + deterministic management profile
  const snap = precomputedSnapshot ?? computeClubFinancialSnapshot(state, clubId);
  const profile = getClubManagementProfile(club, state.worldSeed ?? DEFAULT_WORLD_SEED);

  const weeklyRevenue = snap
    ? snap.totalExpectedWeeklyRevenue
    : Math.max(90_000, club.tvRightsWeekly + club.sponsorWeekly);
  const effectiveWages =
    precomputedTotalWeeklyWages ??
    snap?.effectiveWeeklyWages ??
    computeClubEffectiveWeeklyWages(clubId, state.players).totalWeeklyWages;
  const nonWageRecurring = snap
    ? snap.youthWeeklyCost + snap.captureWeeklyCost + snap.ownerStaffWeeklyCost
    : 0;
  const weeklyExpenses = effectiveWages + nonWageRecurring;
  const weeklyNetCashflow = weeklyRevenue - weeklyExpenses;
  const payrollRatio = Number((weeklyExpenses / Math.max(1, weeklyRevenue)).toFixed(2));
  const minCashReserve =
    snap?.minCashReserve ??
    (leagueTier === 1 ? 6_000_000 : leagueTier === 2 ? 2_200_000 : leagueTier === 3 ? 900_000 : 400_000);
  const committedOutflows = snap?.totalCommittedOutflows ?? 0;
  const effectiveAvailableCash = club.balance - committedOutflows;
  const reserveAdjusted = minCashReserve / Math.max(0.85, Math.min(1.15, profile.riskTolerance));

  let financialHealth: ClubMarketStrategy['financialHealth'] = 'estavel';
  if (
    club.balance < 0 ||
    effectiveAvailableCash < reserveAdjusted * 0.45 ||
    payrollRatio > 1.14
  ) {
    financialHealth = 'critica';
  } else if (
    effectiveAvailableCash < reserveAdjusted ||
    payrollRatio > 0.96 ||
    weeklyNetCashflow < -weeklyRevenue * 0.04
  ) {
    financialHealth = 'pressionada';
  } else if (effectiveAvailableCash >= reserveAdjusted * 2.2 && payrollRatio <= 0.86) {
    financialHealth = 'solida';
  }

  // Recruitment policy differentiated by real financial health, reputation, youth structure & management profile
  let policy: ClubRecruitmentPolicy = 'equilibrada';
  if (financialHealth === 'critica') {
    policy = 'base_e_livres';
  } else if (
    (club.reputation >= 81 || profile.archetype === 'ambiciosa_agressiva') &&
    financialHealth === 'solida' &&
    club.reputation >= 76
  ) {
    policy = 'estrelas_prontas';
  } else if (
    profile.archetype === 'formadora_vendedora' ||
    (club.reputation <= 67 && club.facilities.youth >= 3)
  ) {
    policy = 'jovens_revenda';
  } else if (
    financialHealth === 'pressionada' ||
    profile.archetype === 'oportunista_mercado' ||
    club.reputation <= 70
  ) {
    policy = 'oportunidades_mercado';
  } else if (club.facilities.youth >= 4 && club.reputation <= 78) {
    policy = 'jovens_revenda';
  }

  // Safe max fee & max weekly wage grounded in cash after commitments, projected deficit & management profile
  const projectedDeficitReserve = Math.max(0, -weeklyNetCashflow) * 14;
  const spendableCash = Math.max(
    0,
    effectiveAvailableCash - reserveAdjusted * 0.75 - projectedDeficitReserve,
  );
  const baseFeeCapRatio =
    financialHealth === 'solida'
      ? 0.70
      : financialHealth === 'estavel'
        ? 0.52
        : financialHealth === 'pressionada'
          ? 0.24
          : 0.0;
  const feeCapRatio = Math.min(0.84, baseFeeCapRatio * profile.spendingAppetite);
  const maxSingleFee =
    financialHealth === 'critica' || club.balance <= 0
      ? 0
      : roundNiceMoney(
          Math.min(
            Math.max(0, club.transferBudget) * (0.78 * profile.spendingAppetite),
            spendableCash * feeCapRatio,
          ),
        );

  const avgSquadWage =
    squad.length > 0
      ? squad.reduce((s, p) => s + p.wage, 0) / squad.length
      : calculateWeeklyWage(club.reputation - 4);
  const baseWageHeadroomMult =
    financialHealth === 'solida'
      ? 1.50
      : financialHealth === 'estavel'
        ? 1.22
        : financialHealth === 'pressionada'
          ? 0.92
          : 0.74;
  const wageHeadroomMult = baseWageHeadroomMult * profile.wageDiscipline;
  const sustainableSingleWageCap =
    Math.max(0, weeklyRevenue - nonWageRecurring) * (0.145 * profile.wageDiscipline);
  const maxWeeklyWage = roundWageNice(
    Math.max(
      3_000,
      Math.min(sustainableSingleWageCap, avgSquadWage * wageHeadroomMult),
    ),
  );

  // Positional depth & quality analysis
  const bySector: Record<MarketSector, Player[]> = {
    GOL: [],
    ZAG: [],
    LAT: [],
    MEIO: [],
    ATA: [],
  };
  for (const p of squad) {
    bySector[positionToSector(p.position)].push(p);
  }

  const targetAvgOvr = club.reputation - 3;
  const needs: ClubMarketNeed[] = [];

  for (const sector of ['GOL', 'ZAG', 'LAT', 'MEIO', 'ATA'] as MarketSector[]) {
    const group = bySector[sector].sort((a, b) => b.overall - a.overall);
    const minDepth = SECTOR_MIN_DEPTH[sector];
    const topPlayer = group[0];
    const avgTopTwo =
      group.length >= 2
        ? (group[0].overall + group[1].overall) / 2
        : group.length === 1
          ? group[0].overall
          : 0;
    const agingSector =
      group.length > 0 && group.slice(0, 2).every((p) => p.age >= 32);

    if (group.length < minDepth) {
      needs.push({
        sector,
        positions: SECTOR_POSITIONS[sector],
        priority: 'alta',
        reason: `Carência numérica no setor de ${SECTOR_LABELS[sector]} (${group.length}/${minDepth})`,
        maxFee: maxSingleFee,
      });
    } else if (!topPlayer || avgTopTwo < targetAvgOvr - 4) {
      needs.push({
        sector,
        positions: SECTOR_POSITIONS[sector],
        priority: seasonObjective === 'titulo' || seasonObjective === 'permanencia' ? 'alta' : 'media',
        reason: `Busca salto técnico em ${SECTOR_LABELS[sector]}`,
        maxFee: roundNiceMoney(maxSingleFee * 0.9),
      });
    } else if (agingSector) {
      needs.push({
        sector,
        positions: SECTOR_POSITIONS[sector],
        priority: 'baixa',
        reason: `Renovação etária planejada em ${SECTOR_LABELS[sector]}`,
        maxFee: roundNiceMoney(maxSingleFee * 0.75),
      });
    }
  }

  // Incorporate active pending replacements for this club at high priority
  const pendingReps = (state.autonomousMarket?.pendingReplacements || []).filter(
    (r) => !r.resolved && r.clubId === clubId,
  );
  for (const rep of pendingReps) {
    const sec = positionToSector(rep.position);
    if (!needs.some((n) => n.sector === sec && n.priority === 'alta')) {
      needs.unshift({
        sector: sec,
        positions: [rep.position, ...SECTOR_POSITIONS[sec].filter((x) => x !== rep.position)],
        priority: rep.priority,
        reason: `Reposição direta para saída de ${rep.departedPlayerName}`,
        targetProfile: rep.targetProfile,
        maxFee: Math.min(maxSingleFee, rep.maxFee),
      });
    }
  }

  // Identify surplus players safely (never core starters, never under-depth sectors)
  const starterSet = new Set(club.tactics.starterIds);
  const surplusPlayerIds: string[] = [];
  if (squad.length > MIN_PROFESSIONAL_SQUAD_SIZE) {
    for (const sector of ['ZAG', 'LAT', 'MEIO', 'ATA', 'GOL'] as MarketSector[]) {
      const group = bySector[sector].sort((a, b) => b.overall - a.overall);
      const minKeep = SECTOR_MIN_DEPTH[sector] + (sector === 'GOL' ? 0 : 1);
      if (group.length > minKeep) {
        for (let i = minKeep; i < group.length; i++) {
          const cand = group[i];
          if (!cand.activeLoan && !starterSet.has(cand.id)) {
            surplusPlayerIds.push(cand.id);
          }
        }
      }
    }
  }

  const preferYouthPromotion =
    policy === 'base_e_livres' ||
    policy === 'jovens_revenda' ||
    club.facilities.youth >= 4;

  return {
    clubId,
    policy,
    financialHealth,
    seasonObjective,
    maxSingleFee,
    maxWeeklyWage,
    payrollRatio,
    weeklyRevenue,
    weeklyExpenses,
    weeklyNetCashflow,
    committedOutflows,
    managementArchetype: profile.archetype,
    needs: needs.slice(0, 4),
    surplusPlayerIds: surplusPlayerIds.slice(0, 6),
    preferYouthPromotion,
    updatedSeason: state.season,
    updatedRound: state.currentRound,
  };
}

/**
 * Evaluates a player's willingness to join a destination club based on personality,
 * coach relationship, wage, role, club prestige, league competitiveness, adaptation & contract.
 */
export function evaluatePlayerTransferWillingness(params: {
  state: GameState;
  player: Player;
  destinationClub: Club;
  offeredWage: number;
  contractYears: number;
  expectedStarter: boolean;
  isLoan?: boolean;
}): { willing: boolean; score: number; reason: string } {
  const { state, player, destinationClub, offeredWage, contractYears, expectedStarter, isLoan } = params;
  const currentClub = player.clubId ? state.clubs[player.clubId] || null : null;
  const destLeague = state.leagues.find((l) => l.id === destinationClub.leagueId);
  const currLeague = currentClub ? state.leagues.find((l) => l.id === currentClub.leagueId) : null;

  const pers = player.personality;
  const ambition = pers.ambition ?? 60;
  const loyalty = pers.loyalty ?? 60;
  const professionalism = pers.professionalism ?? 65;
  const vanity = pers.vanity ?? 50;
  const coachRel = player.behavior?.coachRelation;
  const personalMods = computePersonalLifeContractModifiers(state, player);

  // Free agents evaluate pragmatically (still refuse terrible prestige/wage mismatches)
  if (!currentClub) {
    const expectedWage = calculateWeeklyWage(player.overall) * (player.age >= 32 ? 0.78 : 0.9);
    const wageRatio = offeredWage / Math.max(4_000, expectedWage);
    const prestigeFit = destinationClub.reputation - (player.overall - 4);
    let score = 54 + (wageRatio - 1) * 32 + clamp(prestigeFit * 1.4, -18, 18);
    if (expectedStarter) score += 12;
    else score -= ambition >= 72 ? 12 : 4;
    if (contractYears >= 2 && contractYears <= 4) score += 4;
    if (personalMods.hasPersonalLifeData) {
      if (contractYears >= 3 && personalMods.longContractPreferenceAdj > 0) {
        score += Math.round(personalMods.longContractPreferenceAdj * 80);
      } else if (contractYears === 1 && personalMods.preferredYearsDelta > 0) {
        score -= 3;
      }
    }
    if (destinationClub.country === player.nationality || destinationClub.country === 'Brasil') {
      score += 5;
    } else if (loyalty >= 70 && ambition < 65) {
      score -= 6;
    }
    const willing = score >= 52 && wageRatio >= 0.72;
    const reason = willing
      ? `${player.name} gostou do projeto esportivo e aceitou a proposta do ${destinationClub.shortName}.`
      : wageRatio < 0.82
        ? `${player.name} considerou a oferta salarial abaixo do que busca no mercado livre.`
        : `${player.name} preferiu aguardar uma proposta de clube com maior competitividade ou protagonismo.`;
    return { willing, score: Math.round(score), reason };
  }

  // Already under contract
  const wageRatio = offeredWage / Math.max(4_000, player.wage);
  const repDelta = destinationClub.reputation - currentClub.reputation;
  const tierDelta = (currLeague?.tier ?? 2) - (destLeague?.tier ?? 2); // positive = moving UP a tier
  const currentlyStarter = currentClub.tactics.starterIds.includes(player.id);

  let score = 46;
  // Wage motivation
  score += clamp((wageRatio - 1) * 42, -22, 28);
  // Prestige & league competitiveness
  score += clamp(repDelta * (ambition >= 70 ? 1.55 : 1.05), -24, 24);
  score += tierDelta * 8;
  // Role & playing time
  if (expectedStarter && !currentlyStarter) {
    score += 14 + (ambition >= 68 ? 6 : 0);
  } else if (!expectedStarter && currentlyStarter) {
    score -= isLoan ? 16 : 12 + (vanity >= 68 ? 6 : 0);
  } else if (expectedStarter) {
    score += 5;
  }

  // Contract stability
  if (!isLoan) {
    if (contractYears >= 3 && player.age <= 29) score += 4;
    if (contractYears === 1 && player.age <= 27) score -= 6;
  }

  // Location & cultural adaptation
  const sameCountry = destinationClub.country === currentClub.country;
  const nativeCountry = destinationClub.country === player.nationality;
  if (nativeCountry) score += 7;
  else if (!sameCountry && ambition < 62) score -= 8;

  // Personal life, family stability & city adaptation (0 when neutral/missing)
  if (personalMods.hasPersonalLifeData) {
    score += personalMods.transferOutWillingnessDelta;
    if (!sameCountry) {
      score += personalMods.abroadRelocationPenalty;
    }
    if (!isLoan) {
      if (contractYears >= 3 && personalMods.longContractPreferenceAdj > 0) {
        score += Math.round(personalMods.longContractPreferenceAdj * 80);
      } else if (contractYears === 1 && personalMods.preferredYearsDelta > 0) {
        score -= 3;
      }
    }
  }

  // Personality & relationship with current club/coach
  if (player.transferRequested) {
    score += 22;
  } else if (player.isTransferListed) {
    score += 10;
  }

  if (coachRel) {
    if (coachRel.status === 'aliado' && !player.transferRequested) {
      score -= 10 + Math.round((loyalty - 50) * 0.16);
    } else if (coachRel.status === 'frustrado' || coachRel.status === 'rompido') {
      score += 14;
    } else if (coachRel.status === 'inquieto') {
      score += 8;
    }
  }

  // Strong loyalty anchors happy players at their current club,
  // unless a clearly superior sporting + financial step-up arrives.
  const isMajorStepUp = repDelta >= 4 && wageRatio >= 1.15 && expectedStarter;
  if (loyalty >= 74 && player.morale >= 68 && !player.transferRequested && !player.isTransferListed) {
    score -= isMajorStepUp ? 4 : 12;
  }
  if (!currentlyStarter && expectedStarter) {
    score += player.age <= 24 ? 8 : 5;
  }
  if (player.morale <= 48) {
    score += 10;
  }
  if (professionalism >= 78 && isLoan && !currentlyStarter && player.age <= 22 && expectedStarter) {
    score += 12; // young pros embrace developmental loans
  }

  // Derby rivalry resistance
  if (getClubRivalryLevel(currentClub, destinationClub) >= 2 && loyalty >= 60 && !player.transferRequested) {
    score -= 14;
  }

  const threshold = player.transferRequested ? 44 : 54;
  const willing = score >= threshold && wageRatio >= (isLoan ? 0.88 : 0.85);

  let reason =
    personalMods.transferOutWillingnessDelta >= 6 && personalMods.contextualNote
      ? `${player.name} aceitou o projeto do ${destinationClub.shortName} (${personalMods.contextualNote}).`
      : `${player.name} aceitou o projeto do ${destinationClub.shortName} e fechou contrato.`;
  if (!willing) {
    if (personalMods.transferOutWillingnessDelta <= -6 && personalMods.contextualNote) {
      reason = `${player.name} preferiu seguir no ${currentClub.shortName} por fatores pessoais (${personalMods.contextualNote}).`;
    } else if (loyalty >= 72 && player.morale >= 65 && !player.transferRequested) {
      reason = `${player.name} demonstrou forte identificação com o ${currentClub.shortName} e recusou se transferir ao ${destinationClub.shortName}.`;
    } else if (repDelta < -3 || tierDelta < 0) {
      reason = `${player.name} recusou a transferência por considerar o ${destinationClub.shortName} um passo atrás para sua ambição esportiva.`;
    } else if (wageRatio < 0.98) {
      reason = `${player.name} recusou os termos salariais oferecidos pelo ${destinationClub.shortName}.`;
    } else if (!expectedStarter && currentlyStarter) {
      reason = `${player.name} preferiu permanecer onde tem espaço garantido em campo.`;
    } else {
      reason = `${player.name} optou por permanecer no ${currentClub.shortName} após avaliar adaptação e projeto esportivo.`;
    }
  }

  return { willing, score: Math.round(score), reason };
}

export function createInitialAutonomousMarketState(season = 1, round = 1): AutonomousMarketState {
  return {
    version: AUTONOMOUS_MARKET_VERSION,
    incomingOffers: [],
    agentPitches: [],
    moves: [],
    clubStrategies: {},
    pendingReplacements: [],
    transferRequestedPlayerIds: [],
    clubOfferCooldowns: {},
    processedMarketEventIds: [],
    lastProcessedSeason: season,
    lastProcessedRound: Math.max(0, round - 1),
  };
}

/**
 * Safe, idempotent migration for legacy saves lacking autonomousMarket.
 */
export function migrateAutonomousMarketState(state: GameState): GameState {
  const existing = state.autonomousMarket;
  if (existing && existing.version === AUTONOMOUS_MARKET_VERSION) {
    return state;
  }
  const base = createInitialAutonomousMarketState(state.season, state.currentRound);
  const merged: AutonomousMarketState = existing
    ? {
        ...base,
        ...existing,
        version: AUTONOMOUS_MARKET_VERSION,
        incomingOffers: Array.isArray(existing.incomingOffers) ? existing.incomingOffers : [],
        agentPitches: Array.isArray(existing.agentPitches) ? existing.agentPitches : [],
        moves: Array.isArray(existing.moves) ? existing.moves : [],
        clubStrategies: existing.clubStrategies || {},
        pendingReplacements: Array.isArray(existing.pendingReplacements) ? existing.pendingReplacements : [],
        transferRequestedPlayerIds: Array.isArray(existing.transferRequestedPlayerIds)
          ? existing.transferRequestedPlayerIds
          : [],
        clubOfferCooldowns: existing.clubOfferCooldowns || {},
        processedMarketEventIds: Array.isArray(existing.processedMarketEventIds)
          ? existing.processedMarketEventIds
          : [],
      }
    : base;

  const nextState: GameState = {
    ...state,
    autonomousMarket: merged,
  };

  if (Object.keys(merged.clubStrategies).length === 0) {
    const seniorByClub = new Map<string, Player[]>();
    for (const p of Object.values(state.players)) {
      if (p.clubId && isSeniorSquadPlayer(p)) {
        const list = seniorByClub.get(p.clubId);
        if (list) list.push(p);
        else seniorByClub.set(p.clubId, [p]);
      }
    }
    const wagesByClub = computeAllClubsEffectiveWeeklyWages(state.players);
    const seededStrategies: Record<string, ClubMarketStrategy> = {};
    for (const cid of Object.keys(state.clubs)) {
      const strat = evaluateClubMarketStrategy(
        nextState,
        cid,
        seniorByClub.get(cid) || [],
        wagesByClub.get(cid) ?? 0,
      );
      if (strat) seededStrategies[cid] = strat;
    }
    return {
      ...nextState,
      autonomousMarket: {
        ...merged,
        clubStrategies: seededStrategies,
      },
    };
  }

  return nextState;
}

/**
 * Seeds opening-window market strategies, initial agent pitches, and a handful of
 * pre-season world transfers so opening Mercado on Day 1 already feels alive.
 */
export function initializeAutonomousMarketState(state: GameState): GameState {
  const withNeg = migrateNegotiationState(migrateAutonomousMarketState(state));
  const market = withNeg.autonomousMarket!;
  if (market.moves.length > 0 || market.agentPitches.length > 0) {
    return withNeg;
  }

  // Run a light opening-market bootstrap for Round 1 (generates initial pitches + opening window buzz)
  return runAutonomousMarketBootstrap(withNeg);
}

function appendWorldMove(
  moves: AutonomousMarketMove[],
  move: AutonomousMarketMove,
): AutonomousMarketMove[] {
  if (moves.some((m) => m.id === move.id)) return moves;
  const next = [move, ...moves];
  return next.length > MAX_WORLD_MOVES ? next.slice(0, MAX_WORLD_MOVES) : next;
}

export function recordUserMarketMove(
  state: GameState,
  params: {
    kind: AutonomousMarketMove['kind'];
    player: Player;
    fromClubId: string | null;
    fromClubName: string;
    toClubId: string | null;
    toClubName: string;
    agreedFee: number;
    installmentsTotal?: number;
    sellOnPct?: number;
    wageWeekly: number;
    contractYears: number;
    loanType?: AutonomousMarketMove['loanType'];
    rationale: string;
  },
): GameState {
  const migrated = migrateAutonomousMarketState(state);
  const market = migrated.autonomousMarket!;
  const winStatus = getTransferWindowStatus(migrated.currentRound, migrated.totalRounds || 32);
  const val = computeMarketValuation(
    migrated,
    params.player,
    params.fromClubId ? migrated.clubs[params.fromClubId] || null : null,
  );

  const move: AutonomousMarketMove = {
    id: `mv_u_${migrated.season}_${migrated.currentRound}_${params.kind}_${params.player.id}_${params.toClubId || 'free'}`,
    season: migrated.season,
    round: migrated.currentRound,
    windowId: winStatus.activeWindow?.id ?? 'fora_janela',
    kind: params.kind,
    playerId: params.player.id,
    playerName: params.player.name,
    playerPosition: params.player.position,
    playerAge: params.player.age,
    fromClubId: params.fromClubId,
    fromClubName: params.fromClubName,
    toClubId: params.toClubId,
    toClubName: params.toClubName,
    estimatedValue: val.estimatedValue,
    askingPrice: val.askingPrice,
    agreedFee: params.agreedFee,
    installmentsTotal: params.installmentsTotal,
    sellOnPct: params.sellOnPct,
    wageWeekly: params.wageWeekly,
    contractYears: params.contractYears,
    loanType: params.loanType,
    rationale: params.rationale,
    involvesUser: true,
  };

  return {
    ...migrated,
    autonomousMarket: {
      ...market,
      moves: appendWorldMove(market.moves, move),
    },
  };
}

function buildSeniorSquadMap(players: Record<string, Player>): Map<string, Player[]> {
  const map = new Map<string, Player[]>();
  for (const pid in players) {
    const p = players[pid];
    if (!isSeniorSquadPlayer(p) || !p.clubId) continue;
    let arr = map.get(p.clubId);
    if (!arr) {
      arr = [];
      map.set(p.clubId, arr);
    }
    arr.push(p);
  }
  return map;
}

function registerReplacementTarget(
  replacements: ClubReplacementTarget[],
  clubId: string,
  departed: Player,
  budgetCap: number,
  season: number,
  round: number,
): ClubReplacementTarget[] {
  const id = `rep_${season}_${round}_${clubId}_${departed.id}`;
  if (replacements.some((r) => r.id === id)) return replacements;
  const entry: ClubReplacementTarget = {
    id,
    clubId,
    departedPlayerId: departed.id,
    departedPlayerName: departed.name,
    position: departed.position,
    targetProfile: departed.playingProfile,
    priority: 'alta',
    maxFee: roundNiceMoney(Math.max(300_000, budgetCap)),
    createdSeason: season,
    createdRound: round,
    expiresRound: round + 8,
    resolved: false,
  };
  const next = [entry, ...replacements.filter((r) => !r.resolved)];
  return next.slice(0, MAX_PENDING_REPLACEMENTS);
}

function generateMarketAgentPitchesForUser(
  state: GameState,
  rng: () => number,
  maxNewPitches: number,
  financialSnapshotsByClub?: Record<string, ClubFinancialSnapshot>,
): { pitches: MarketAgentPitch[]; newNews: NewsArticle[] } {
  const market = state.autonomousMarket!;
  const userClub = state.clubs[state.userClubId];
  if (!userClub) return { pitches: market.agentPitches, newNews: [] };

  const wagesByClub = financialSnapshotsByClub
    ? new Map(Object.entries(financialSnapshotsByClub).map(([k, s]) => [k, s.effectiveWeeklyWages]))
    : computeAllClubsEffectiveWeeklyWages(state.players);
  const userWeeklyWages = wagesByClub.get(userClub.id) ?? 0;
  const userSnap = financialSnapshotsByClub?.[userClub.id] ?? computeClubFinancialSnapshot(state, userClub.id);
  const userStrategy = evaluateClubMarketStrategy(
    state,
    userClub.id,
    undefined,
    userWeeklyWages,
    userSnap ?? undefined,
  );
  const activePitches = market.agentPitches.filter(
    (p) => p.status === 'pendente' && p.expiresRound >= state.currentRound,
  );
  const existingPlayerIds = new Set(activePitches.map((p) => p.playerId));
  const nextPitches = [...market.agentPitches];
  const newNews: NewsArticle[] = [];
  let added = 0;

  // 1. Check user's own players for renewal suggestions, raise requests, or exit pressure
  const userSeniors = Object.values(state.players).filter(
    (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p) && !p.activeLoan,
  );
  for (const p of userSeniors) {
    if (added >= maxNewPitches || activePitches.length + added >= 5) break;
    if (existingPlayerIds.has(p.id)) continue;

    const agent = getAgentForPlayer(state, p);
    const agentRel = getAgentRelationship(state, agent.id);
    const val = computeMarketValuation(state, p, userClub, userWeeklyWages, {
      sellerFinancialSnapshot: userSnap,
    });

    if (p.transferRequested && rng() < 0.55) {
      const pitch: MarketAgentPitch = {
        id: `pitch_exit_${state.season}_${state.currentRound}_${p.id}`,
        agentId: agent.id,
        agentName: agent.name,
        agencyName: agent.agencyName,
        kind: 'pressionar_saida',
        playerId: p.id,
        playerName: p.name,
        playerPosition: p.position,
        playerAge: p.age,
        currentClubName: userClub.name,
        estimatedValue: val.estimatedValue,
        askingPrice: val.askingPrice,
        headline: `${agent.name} pressiona por saída de ${p.name}`,
        summary: `A ${agent.agencyName} informou que há sondagens de mercado por ${p.name} e pediu abertura para negociar a transferência nesta janela.`,
        suggestedActionLabel: 'Listar / Conversar',
        season: state.season,
        round: state.currentRound,
        expiresRound: state.currentRound + 3,
        status: 'pendente',
      };
      nextPitches.unshift(pitch);
      existingPlayerIds.add(p.id);
      added++;
      continue;
    }

    if (p.contractYears <= 1 && p.overall >= userClub.reputation - 6 && rng() < 0.25) {
      const pitch: MarketAgentPitch = {
        id: `pitch_ren_${state.season}_${state.currentRound}_${p.id}`,
        agentId: agent.id,
        agentName: agent.name,
        agencyName: agent.agencyName,
        kind: 'sugerir_renovacao',
        playerId: p.id,
        playerName: p.name,
        playerPosition: p.position,
        playerAge: p.age,
        currentClubName: userClub.name,
        estimatedValue: val.estimatedValue,
        askingPrice: val.askingPrice,
        headline: `${agent.name} sugere renovação de ${p.name}`,
        summary: `No último ano de contrato, o estafe de ${p.name} (${agent.agencyName}) abriu canal para discutir renovação${agentRel.score >= 62 ? ' com prioridade ao clube' : ' antes de ouvir o mercado'}.`,
        suggestedActionLabel: 'Ir ao Gabinete',
        season: state.season,
        round: state.currentRound,
        expiresRound: state.currentRound + 4,
        status: 'pendente',
      };
      nextPitches.unshift(pitch);
      existingPlayerIds.add(p.id);
      added++;
    } else if (
      p.seasonStats.matches >= 4 &&
      p.seasonStats.ratingCount > 0 &&
      p.seasonStats.ratingSum / p.seasonStats.ratingCount >= 7.35 &&
      p.wage < calculateWeeklyWage(p.overall) * 0.9 &&
      rng() < 0.16
    ) {
      const avgRating = p.seasonStats.ratingSum / p.seasonStats.ratingCount;
      const pitch: MarketAgentPitch = {
        id: `pitch_raise_${state.season}_${state.currentRound}_${p.id}`,
        agentId: agent.id,
        agentName: agent.name,
        agencyName: agent.agencyName,
        kind: 'reajuste_salarial',
        playerId: p.id,
        playerName: p.name,
        playerPosition: p.position,
        playerAge: p.age,
        currentClubName: userClub.name,
        estimatedValue: val.estimatedValue,
        askingPrice: val.askingPrice,
        headline: `${agent.name} pede valorização salarial para ${p.name}`,
        summary: `Destaque em campo (média ${avgRating.toFixed(1)}), ${p.name} despertou olhares de rivais e seu empresário sugere reajuste contratual.`,
        suggestedActionLabel: 'Avaliar Renovação',
        season: state.season,
        round: state.currentRound,
        expiresRound: state.currentRound + 3,
        status: 'pendente',
      };
      nextPitches.unshift(pitch);
      existingPlayerIds.add(p.id);
      added++;
    }
  }

  // 2. Agents offering external / free-agent / listed players matching user club needs & budget
  if (added < maxNewPitches && activePitches.length + added < 5) {
    const winStatus = getTransferWindowStatus(state.currentRound, state.totalRounds || 32);
    const needSectors = new Set((userStrategy?.needs || []).map((n) => n.sector));
    const maxAffordable = Math.max(1_500_000, userClub.transferBudget * 1.05);

    const externalPool = Object.values(state.players).filter((p) => {
      if (!isPlayerActive(p) || isUnattachedYouth(p) || isYouthAcademyPlayer(p)) return false;
      if (p.clubId === userClub.id || p.activeLoan) return false;
      if (existingPlayerIds.has(p.id)) return false;
      const isFree = p.clubId === null;
      if (!winStatus.isOpen && !isFree) return false;
      if (!isFree && p.marketValue > maxAffordable) return false;
      if (p.overall < userClub.reputation - 10 || p.overall > userClub.reputation + 5) return false;
      return isFree || p.isTransferListed || p.transferRequested || p.contractYears <= 1;
    });

    externalPool.sort((a, b) => {
      const aNeed = needSectors.has(positionToSector(a.position)) ? 1 : 0;
      const bNeed = needSectors.has(positionToSector(b.position)) ? 1 : 0;
      if (aNeed !== bNeed) return bNeed - aNeed;
      return b.overall - a.overall || a.id.localeCompare(b.id);
    });

    const sampleCap = Math.min(externalPool.length, 16);
    for (let i = 0; i < sampleCap && added < maxNewPitches && activePitches.length + added < 5; i++) {
      const idx = Math.floor(rng() * sampleCap);
      const cand = externalPool[idx];
      if (!cand || existingPlayerIds.has(cand.id)) continue;

      const agent = getAgentForPlayer(state, cand);
      const agentRel = getAgentRelationship(state, agent.id);
      if (agentRel.score < 28) continue; // hostile agent doesn't bring good deals

      const seller = cand.clubId ? state.clubs[cand.clubId] || null : null;
      const val = computeMarketValuation(
        state,
        cand,
        seller,
        seller ? wagesByClub.get(seller.id) ?? 0 : 0,
        {
          sellerFinancialSnapshot: seller ? financialSnapshotsByClub?.[seller.id] : null,
        },
      );
      const isFree = !seller;
      const reasonPiece = isFree
        ? 'está livre no mercado e busca projeto competitivo'
        : cand.transferRequested
          ? `pediu para deixar o ${seller.shortName}`
          : cand.contractYears <= 1
            ? `entra no último ano de vínculo no ${seller.shortName}`
            : `foi colocado à disposição pelo ${seller.shortName}`;

      const pitch: MarketAgentPitch = {
        id: `pitch_offer_${state.season}_${state.currentRound}_${cand.id}`,
        agentId: agent.id,
        agentName: agent.name,
        agencyName: agent.agencyName,
        kind: 'apresentar_atleta',
        playerId: cand.id,
        playerName: cand.name,
        playerPosition: cand.position,
        playerAge: cand.age,
        currentClubName: seller ? seller.name : 'Livre no Mercado',
        estimatedValue: val.estimatedValue,
        askingPrice: val.askingPrice,
        headline: `${agent.name} oferece ${cand.name} (${cand.position})`,
        summary: `A ${agent.agencyName} apresentou ${cand.name} (${cand.age} anos), que ${reasonPiece}. ${isFree ? 'Sem taxa de transferência.' : `Pedida estimada em torno de ${formatMoney(val.askingPrice)}.`}`,
        suggestedActionLabel: isFree ? 'Negociar Contrato' : 'Abrir Negociação',
        season: state.season,
        round: state.currentRound,
        expiresRound: state.currentRound + 3,
        status: 'pendente',
      };
      nextPitches.unshift(pitch);
      existingPlayerIds.add(cand.id);
      added++;

      if (added === 1 && rng() < 0.4) {
        newNews.push(
          createBehavioralNewsArticle({
            id: `news_mkt_pitch_${state.season}_${state.currentRound}_${cand.id}`,
            season: state.season,
            round: state.currentRound,
            category: 'mercado',
            headline: `Empresário oferece ${cand.name} ao ${userClub.shortName}`,
            summary: `${agent.name} (${agent.agencyName}) procurou a diretoria do ${userClub.name} para apresentar as condições de ${cand.name} (${cand.position}, ${cand.age} anos).`,
            relatedClubId: userClub.id,
            relatedPlayerId: cand.id,
            outlet: 'Portal Mercado FC',
          }),
        );
      }
    }
  }

  return {
    pitches: nextPitches.slice(0, MAX_AGENT_PITCHES),
    newNews,
  };
}

function generateIncomingOffersForUser(
  state: GameState,
  seniorByClub: Map<string, Player[]>,
  strategies: Record<string, ClubMarketStrategy>,
  rng: () => number,
  maxNewOffers: number,
  precomputedWagesByClub?: Map<string, number>,
  financialSnapshotsByClub?: Record<string, ClubFinancialSnapshot>,
): {
  offers: IncomingTransferOffer[];
  cooldowns: Record<string, number>;
  newNews: NewsArticle[];
} {
  const market = state.autonomousMarket!;
  const userClub = state.clubs[state.userClubId];
  const winStatus = getTransferWindowStatus(state.currentRound, state.totalRounds || 32);
  if (!userClub || !winStatus.isOpen) {
    return { offers: market.incomingOffers, cooldowns: market.clubOfferCooldowns, newNews: [] };
  }

  const userSquad = seniorByClub.get(userClub.id) || [];
  if (userSquad.length <= MIN_PROFESSIONAL_SQUAD_SIZE) {
    return { offers: market.incomingOffers, cooldowns: market.clubOfferCooldowns, newNews: [] };
  }

  const currentAbs = absRound(state.season, state.currentRound, state.totalRounds || 32);
  const nextCooldowns = { ...market.clubOfferCooldowns };
  const nextOffers = [...market.incomingOffers];
  const activeOfferPlayerIds = new Set(
    nextOffers
      .filter((o) => o.status === 'pendente' || o.status === 'contraproposta')
      .map((o) => o.playerId),
  );
  const newNews: NewsArticle[] = [];

  if (activeOfferPlayerIds.size >= 3) {
    return { offers: nextOffers, cooldowns: nextCooldowns, newNews };
  }

  // Prioritize listed, transfer-requested, expiring, young standout, or high-performing user players
  const candidateTargets = userSquad
    .filter(
      (p) =>
        !p.activeLoan &&
        !activeOfferPlayerIds.has(p.id) &&
        p.age <= 32 &&
        canClubReleaseSeniorPlayer(userSquad, p, state.currentRound, state.season).allowed &&
        evaluateGoalkeeperProtectionAfterMove({
          currentSquad: userSquad,
          outgoingPlayer: p,
          currentRound: state.currentRound,
          currentSeason: state.season,
          requirePreferredDepth: true,
        }).allowed,
    )
    .sort((a, b) => {
      const aScore =
        (a.transferRequested ? 40 : 0) +
        (a.isTransferListed ? 32 : 0) +
        (a.contractYears <= 1 ? 18 : 0) +
        (a.age <= 22 && a.potential >= 80 ? 16 : 0) +
        a.overall * 0.3;
      const bScore =
        (b.transferRequested ? 40 : 0) +
        (b.isTransferListed ? 32 : 0) +
        (b.contractYears <= 1 ? 18 : 0) +
        (b.age <= 22 && b.potential >= 80 ? 16 : 0) +
        b.overall * 0.3;
      return bScore - aScore || a.id.localeCompare(b.id);
    })
    .slice(0, 8);

  const aiClubs = Object.values(state.clubs).filter((c) => c.id !== userClub.id);
  const wagesByClub = precomputedWagesByClub ?? computeAllClubsEffectiveWeeklyWages(state.players);
  const userWeeklyWages = wagesByClub.get(userClub.id) ?? 0;
  const userSnap = financialSnapshotsByClub?.[userClub.id] ?? computeClubFinancialSnapshot(state, userClub.id);
  let created = 0;

  for (const target of candidateTargets) {
    if (created >= maxNewOffers || activeOfferPlayerIds.size + created >= 3) break;
    const isAttracting = target.isTransferListed || target.transferRequested || target.contractYears <= 1;
    if (!isAttracting && rng() > 0.38) continue;

    const val = computeMarketValuation(state, target, userClub, userWeeklyWages, {
      sellerFinancialSnapshot: userSnap,
    });
    const targetSector = positionToSector(target.position);
    const isYoungLoanCandidate =
      target.age <= 21 &&
      !userClub.tactics.starterIds.includes(target.id) &&
      (target.isTransferListed || rng() < 0.35);

    // Pick a coherent AI buyer with matching need & real financial capacity
    const eligibleBuyers = aiClubs.filter((buyer) => {
      const cdKey = `${buyer.id}|${target.id}`;
      if ((nextCooldowns[cdKey] ?? 0) > currentAbs) return false;
      const bSquad = seniorByClub.get(buyer.id) || [];
      if (bSquad.length >= MAX_AI_SQUAD_FOR_BUY) return false;
      if (getClubRivalryLevel(userClub, buyer) >= 2 && !target.transferRequested && rng() < 0.75) {
        return false;
      }
      const strat =
        strategies[buyer.id] ||
        evaluateClubMarketStrategy(state, buyer.id, bSquad, wagesByClub.get(buyer.id) ?? 0);
      if (!strat || strat.financialHealth === 'critica') return false;

      if (isYoungLoanCandidate) {
        return (
          buyer.reputation <= userClub.reputation + 2 &&
          buyer.reputation >= target.overall - 10 &&
          target.overall >= buyer.reputation - 8
        );
      }

      const needsSector = strat.needs.some((n) => n.sector === targetSector);
      const canAfford =
        strat.maxSingleFee >= Math.max(250_000, val.askingPrice * 0.72) &&
        buyer.transferBudget >= val.askingPrice * 0.5 &&
        buyer.balance >= val.askingPrice * 0.65;
      const repFit =
        target.overall >= buyer.reputation - 8 && target.overall <= buyer.reputation + 10;
      return canAfford && repFit && (needsSector || target.isTransferListed || target.transferRequested);
    });

    if (eligibleBuyers.length === 0) continue;
    const buyer = eligibleBuyers[Math.floor(rng() * eligibleBuyers.length)];
    const buyerStrat =
      strategies[buyer.id] ||
      evaluateClubMarketStrategy(
        state,
        buyer.id,
        seniorByClub.get(buyer.id),
        wagesByClub.get(buyer.id) ?? 0,
      );
    const cdKey = `${buyer.id}|${target.id}`;
    nextCooldowns[cdKey] = currentAbs + 5;

    if (isYoungLoanCandidate) {
      const buyFee = roundNiceMoney(val.estimatedValue * 1.08);
      const loanTerms: LoanOfferTerms = {
        type: rng() < 0.55 ? 'opcao_compra' : 'simples',
        durationSeasons: 1,
        loanFee: buyer.transferBudget >= 400_000 ? roundNiceMoney(Math.min(buyer.transferBudget * 0.15, val.estimatedValue * 0.06)) : 0,
        wageSharePct: buyer.reputation >= 70 ? 0.75 : 0.65,
        buyFee: buyFee,
        buyInstallmentSeasons: 1,
        sellOnPct: 10,
      };
      const offer: IncomingTransferOffer = {
        id: `inc_loan_${state.season}_${state.currentRound}_${buyer.id}_${target.id}`,
        kind: 'emprestimo',
        playerId: target.id,
        playerName: target.name,
        playerPosition: target.position,
        buyingClubId: buyer.id,
        buyingClubName: buyer.name,
        buyingClubShortName: buyer.shortName,
        season: state.season,
        round: state.currentRound,
        expiresRound: state.currentRound + 3,
        status: 'pendente',
        rationale: `${buyer.name} busca reforço imediato para ${SECTOR_LABELS[targetSector]} com minutos garantidos por empréstimo.`,
        upfrontFee: loanTerms.loanFee,
        installmentsTotal: 0,
        installmentSeasons: 1,
        performanceAddOns: 0,
        sellOnPct: loanTerms.sellOnPct ?? 0,
        offeredWage: target.wage,
        contractYears: 1,
        loanTerms,
        counterCount: 0,
        maxTotalValue: loanTerms.loanFee + buyFee,
      };
      nextOffers.unshift(offer);
      activeOfferPlayerIds.add(target.id);
      created++;
      newNews.push(
        createBehavioralNewsArticle({
          id: `news_inc_${offer.id}`,
          season: state.season,
          round: state.currentRound,
          category: 'mercado',
          headline: `${buyer.shortName} envia proposta de empréstimo por ${target.name}`,
          summary: `O ${buyer.name} formalizou interesse em receber ${target.name} (${target.position}) por empréstimo pagando ${Math.round(loanTerms.wageSharePct * 100)}% dos salários.`,
          relatedClubId: userClub.id,
          relatedPlayerId: target.id,
          outlet: 'Portal Mercado FC',
        }),
      );
      continue;
    }

    // Permanent transfer offer
    const offerFactor = target.isTransferListed || target.transferRequested ? 0.88 + rng() * 0.14 : 0.92 + rng() * 0.18;
    const totalPackage = roundNiceMoney(
      Math.min(buyerStrat?.maxSingleFee || buyer.transferBudget * 0.75, val.askingPrice * offerFactor),
    );
    if (totalPackage < 200_000) continue;

    const upfrontRatio = buyer.balance > totalPackage * 2.2 ? 0.7 : 0.55;
    const upfrontFee = roundNiceMoney(Math.min(buyer.transferBudget * 0.8, totalPackage * upfrontRatio));
    const installmentsTotal = Math.max(0, roundNiceMoney(totalPackage - upfrontFee));
    const installmentSeasons: 1 | 2 | 3 = installmentsTotal > 0 ? (installmentsTotal > 5_000_000 ? 2 : 1) : 1;
    const performanceAddOns = rng() < 0.55 ? roundNiceMoney(totalPackage * 0.1) : 0;
    const sellOnPct = target.age <= 24 ? 10 : rng() < 0.4 ? 5 : 0;
    const offeredWage = roundWageNice(
      Math.max(
        target.wage * (buyer.reputation >= userClub.reputation ? 1.12 : 1.04),
        calculateWeeklyWage(target.overall),
      ),
    );
    const maxTotalValue = roundNiceMoney(
      Math.min(buyerStrat?.maxSingleFee || buyer.transferBudget * 0.85, totalPackage * 1.22),
    );

    const matchingNeed = buyerStrat?.needs.find((n) => n.sector === targetSector);
    const offer: IncomingTransferOffer = {
      id: `inc_tr_${state.season}_${state.currentRound}_${buyer.id}_${target.id}`,
      kind: 'transferencia',
      playerId: target.id,
      playerName: target.name,
      playerPosition: target.position,
      buyingClubId: buyer.id,
      buyingClubName: buyer.name,
      buyingClubShortName: buyer.shortName,
      season: state.season,
      round: state.currentRound,
      expiresRound: state.currentRound + 3,
      status: 'pendente',
      rationale: matchingNeed
        ? `${buyer.name}: ${matchingNeed.reason}.`
        : `${buyer.name} vê ${target.name} como oportunidade estratégica para o elenco.`,
      upfrontFee,
      installmentsTotal,
      installmentSeasons,
      performanceAddOns,
      sellOnPct,
      offeredWage,
      contractYears: target.age <= 24 ? 4 : target.age <= 29 ? 3 : 2,
      counterCount: 0,
      maxTotalValue: Math.max(maxTotalValue, upfrontFee + installmentsTotal),
    };

    nextOffers.unshift(offer);
    activeOfferPlayerIds.add(target.id);
    created++;

    newNews.push(
      createBehavioralNewsArticle({
        id: `news_inc_${offer.id}`,
        season: state.season,
        round: state.currentRound,
        category: 'mercado',
        headline: `Proposta oficial: ${buyer.name} oferece ${formatMoney(upfrontFee + installmentsTotal)} por ${target.name}`,
        summary: `O ${buyer.shortName} apresentou oferta estruturada (${formatMoney(upfrontFee)} à vista${installmentsTotal > 0 ? ` + ${formatMoney(installmentsTotal)} parcelado` : ''}${sellOnPct > 0 ? ` e ${sellOnPct}% de futura venda` : ''}) ao ${userClub.shortName}.`,
        relatedClubId: userClub.id,
        relatedPlayerId: target.id,
        outlet: 'Portal Mercado FC',
        isBreaking: upfrontFee + installmentsTotal >= 18_000_000,
      }),
    );
  }

  return {
    offers: nextOffers.slice(0, MAX_INCOMING_OFFERS),
    cooldowns: nextCooldowns,
    newNews,
  };
}

function runAutonomousMarketBootstrap(state: GameState): GameState {
  const rng = createSeededRng((state.worldSeed ?? DEFAULT_WORLD_SEED) + state.season * 997 + 17);
  const seniorByClub = buildSeniorSquadMap(state.players);
  const wagesByClub = computeAllClubsEffectiveWeeklyWages(state.players);
  const strategies: Record<string, ClubMarketStrategy> = {};
  const userStrat = evaluateClubMarketStrategy(
    state,
    state.userClubId,
    seniorByClub.get(state.userClubId),
    wagesByClub.get(state.userClubId) ?? 0,
  );
  if (userStrat) strategies[state.userClubId] = userStrat;

  // Compute strategy for top 18 clubs cleanly
  const sampleClubIds = Object.keys(state.clubs)
    .filter((id) => id !== state.userClubId)
    .sort()
    .slice(0, 24);
  for (const cid of sampleClubIds) {
    const st = evaluateClubMarketStrategy(
      state,
      cid,
      seniorByClub.get(cid),
      wagesByClub.get(cid) ?? 0,
    );
    if (st) strategies[cid] = st;
  }

  let working: GameState = {
    ...state,
    autonomousMarket: {
      ...state.autonomousMarket!,
      clubStrategies: strategies,
    },
  };

  // Seed 2 initial realistic agent pitches + 1 incoming offer so the Market Hub opens alive
  const pitchRes = generateMarketAgentPitchesForUser(working, rng, 2);
  const offerRes = generateIncomingOffersForUser(working, seniorByClub, strategies, rng, 1);

  const winArticle = createBehavioralNewsArticle({
    id: `news_mkt_win_open_s${working.season}_janela_1`,
    season: working.season,
    round: working.currentRound,
    category: 'mercado',
    headline: `Janela de Abertura iniciada: clubes se movimentam até a Semana 6`,
    summary: `O mercado oficial de transferências e empréstimos está aberto até a Semana 6. Diretorias e empresários já iniciaram sondagens por reforços e oportunidades.`,
    relatedClubId: working.userClubId,
    outlet: 'Portal Mercado FC',
  });

  const processedIds = [
    ...(working.autonomousMarket?.processedMarketEventIds || []),
    `win_open_s${working.season}_janela_1`,
  ];

  working = {
    ...working,
    autonomousMarket: {
      ...working.autonomousMarket!,
      agentPitches: pitchRes.pitches,
      incomingOffers: offerRes.offers,
      clubOfferCooldowns: offerRes.cooldowns,
      processedMarketEventIds: processedIds.slice(-MAX_PROCESSED_EVENTS),
    },
    newsFeed: prependNewsArticles(working.newsFeed, [winArticle, ...offerRes.newNews]),
  };

  return working;
}

/**
 * Advances the entire autonomous transfer market along with the calendar round.
 * Runs cleanly whether or not the user ever opens TransfersView.
 */
export interface MarketOperationDiagnostics {
  sportingMismatch: number;
  insufficientInfo: number;
  unfavorablePotential: number;
  priceOrBudget: number;
  playerUnavailable: number;
  ownerRefusal: number;
  playerRefusal: number;
  squadOrGoalkeeperConstraint: number;
  wageConditions: number;
  executed: number;
}

export interface AutonomousMarketDiagnostics {
  sportingMismatch: number;
  insufficientInfo: number;
  unfavorablePotential: number;
  priceOrBudget: number;
  playerUnavailable: number;
  ownerRefusal: number;
  playerRefusal: number;
  squadOrGoalkeeperConstraint: number;
  wageConditions: number;
  transfersExecuted: number;
  loansExecuted: number;
  transferDiagnostics: MarketOperationDiagnostics;
  loanDiagnostics: MarketOperationDiagnostics;
}

export interface AutonomousMarketRoundOptions {
  /** Override the number of AI clubs scanned in this pass (defaults to 18 open / 10 closed). */
  clubsPerPass?: number;
  /** Override the max AI-to-AI permanent transfers executed in this pass (defaults to 4 open / 0 closed). */
  maxAiTransfers?: number;
  /** Override the max AI-to-AI loans executed in this pass (defaults to 2 open / 0 closed). */
  maxAiLoans?: number;
  /** Override the max free-agent signings executed in this pass (defaults to 2 open / 1 closed). */
  maxFreeSignings?: number;
  /** Deterministic seed offset used when running multiple seasonal passes for the same opening round. */
  passSeedOffset?: number;
  /** Optional lightweight diagnostic callback populated in memory (never persisted). */
  onDiagnostics?: (diag: AutonomousMarketDiagnostics) => void;
}

export function advanceAutonomousMarketRound(
  state: GameState,
  completedRound: number,
  options?: AutonomousMarketRoundOptions,
): GameState {
  let working = migrateNegotiationState(migrateAutonomousMarketState(state));
  const market = working.autonomousMarket!;

  if (
    market.lastProcessedSeason === working.season &&
    market.lastProcessedRound >= completedRound
  ) {
    return working;
  }

  const totalRounds = working.totalRounds || 32;
  const currentRound = working.currentRound;
  const rng = createSeededRng(
    (working.worldSeed ?? DEFAULT_WORLD_SEED) +
      working.season * 13_337 +
      completedRound * 419 +
      (options?.passSeedOffset ?? 0) * 997 +
      71,
  );

  const winStatus = getTransferWindowStatus(currentRound, totalRounds);
  const prevWinStatus = getTransferWindowStatus(completedRound, totalRounds);
  const processedSet = new Set(market.processedMarketEventIds);
  const newNews: NewsArticle[] = [];

  // 1. Transfer window opening / closing notifications (deduplicated)
  if (winStatus.isOpen && winStatus.activeWindow && !prevWinStatus.isOpen) {
    const evId = `win_open_s${working.season}_${winStatus.activeWindow.id}`;
    if (!processedSet.has(evId)) {
      processedSet.add(evId);
      newNews.push(
        createBehavioralNewsArticle({
          id: `news_mkt_${evId}`,
          season: working.season,
          round: currentRound,
          category: 'mercado',
          headline: `${winStatus.activeWindow.name} aberta! Mercado aquecido até S${winStatus.activeWindow.endRound}`,
          summary: `${winStatus.activeWindow.description} Clubes já registram propostas de compra, vendas e empréstimos.`,
          relatedClubId: working.userClubId,
          outlet: 'Portal Mercado FC',
          isBreaking: true,
        }),
      );
    }
  } else if (!winStatus.isOpen && prevWinStatus.isOpen && prevWinStatus.activeWindow) {
    const closedWin = prevWinStatus.activeWindow;
    const evId = `win_close_s${working.season}_${closedWin.id}`;
    if (!processedSet.has(evId)) {
      processedSet.add(evId);
      const winMoves = market.moves.filter(
        (m) => m.season === working.season && m.windowId === closedWin.id,
      );
      const totalVol = winMoves.reduce((s, m) => s + m.agreedFee, 0);
      newNews.push(
        createBehavioralNewsArticle({
          id: `news_mkt_${evId}`,
          season: working.season,
          round: currentRound,
          category: 'mercado',
          headline: `${closedWin.name} encerrada com ${winMoves.length} movimentações registradas`,
          summary: `O período oficial fechou movimentando ${formatMoney(totalVol)} em negociações. A partir de agora, apenas contratações de jogadores livres e renovações permanecem liberadas.`,
          relatedClubId: working.userClubId,
          outlet: 'Portal Mercado FC',
        }),
      );
    }
  }

  // 2. Expire stale incoming offers, agent pitches & replacements
  let nextOffers: IncomingTransferOffer[] = market.incomingOffers.map((o) => {
    if (
      (o.status === 'pendente' || o.status === 'contraproposta') &&
      (o.expiresRound < currentRound || !winStatus.isOpen)
    ) {
      return { ...o, status: 'expirada' as const };
    }
    const pl = working.players[o.playerId];
    if (
      (o.status === 'pendente' || o.status === 'contraproposta') &&
      (!pl || pl.clubId !== working.userClubId || Boolean(pl.activeLoan))
    ) {
      return { ...o, status: 'expirada' as const };
    }
    return o;
  });

  let nextPitches: MarketAgentPitch[] = market.agentPitches.map((p) =>
    p.status === 'pendente' && p.expiresRound < currentRound
      ? { ...p, status: 'expirada' as const }
      : p,
  );

  let nextReplacements: ClubReplacementTarget[] = market.pendingReplacements.filter(
    (r) => !r.resolved && r.expiresRound >= currentRound,
  );

  let nextMoves = [...market.moves];
  let nextTransferReqIds = [...market.transferRequestedPlayerIds].filter((pid) => {
    const p = working.players[pid];
    return Boolean(p && isPlayerActive(p) && p.transferRequested);
  });

  // 3. Player restlessness & transfer requests (personality + coachRelation driven)
  const userClub = working.clubs[working.userClubId];
  if (userClub) {
    const nextPlayersPatch: Record<string, Player> = {};
    let playersPatched = false;
    for (const p of Object.values(working.players)) {
      if (p.clubId !== userClub.id || !isSeniorSquadPlayer(p) || p.activeLoan) continue;
      const coachRel = p.behavior?.coachRelation;
      const ambition = p.personality.ambition ?? 60;
      const loyalty = p.personality.loyalty ?? 60;

      if (
        !p.transferRequested &&
        coachRel &&
        (coachRel.status === 'frustrado' ||
          coachRel.status === 'rompido' ||
          (coachRel.consecutiveBenchRounds >= 5 && coachRel.opportunitySatisfaction <= 38)) &&
        ambition >= 68 &&
        loyalty < 72 &&
        rng() < 0.24
      ) {
        const updatedP = recordPlayerMemory(
          { ...p, transferRequested: true, isTransferListed: true },
          {
            id: `mem_req_tr_${working.season}_${currentRound}_${p.id}`,
            season: working.season,
            round: currentRound,
            kind: 'decisao',
            summary: 'Formalizou pedido de transferência em busca de mais espaço em outro clube.',
            sentiment: 'negativo',
            impactWeight: 8,
          },
        );
        nextPlayersPatch[p.id] = updatedP;
        playersPatched = true;
        if (!nextTransferReqIds.includes(p.id)) nextTransferReqIds.push(p.id);
        newNews.push(
          createBehavioralNewsArticle({
            id: `news_mkt_req_${working.season}_${currentRound}_${p.id}`,
            season: working.season,
            round: currentRound,
            category: 'mercado',
            headline: `Pedido de saída: ${p.name} solicita transferência do ${userClub.shortName}`,
            summary: `Insatisfeito com a falta de espaço e o momento no elenco, ${p.name} pediu para ser negociado e seu empresário já busca interessados no mercado.`,
            relatedClubId: userClub.id,
            relatedPlayerId: p.id,
            outlet: 'Portal Mercado FC',
          }),
        );
      } else if (
        p.transferRequested &&
        coachRel &&
        coachRel.status === 'aliado' &&
        p.morale >= 76
      ) {
        nextPlayersPatch[p.id] = { ...p, transferRequested: false };
        playersPatched = true;
        nextTransferReqIds = nextTransferReqIds.filter((id) => id !== p.id);
      }
    }
    if (playersPatched) {
      working = {
        ...working,
        players: { ...working.players, ...nextPlayersPatch },
      };
    }
  }

  // 4. Build O(N) club squad map & sample rotating slice of AI clubs for fast O(1)-ish weekly processing
  const seniorByClub = buildSeniorSquadMap(working.players);
  const allAiClubIds = Object.keys(working.clubs)
    .filter((cid) => cid !== working.userClubId)
    .sort();
  const clubsPerRound = options?.clubsPerPass ?? (winStatus.isOpen ? 18 : 10);
  const startOffset = ((working.season * 31 + completedRound * 7) * 5) % Math.max(1, allAiClubIds.length);
  const activeSliceClubIds: string[] = [];
  for (let i = 0; i < Math.min(clubsPerRound, allAiClubIds.length); i++) {
    activeSliceClubIds.push(allAiClubIds[(startOffset + i) % allAiClubIds.length]);
  }

  // Always include clubs that have an active pending replacement
  for (const rep of nextReplacements) {
    if (rep.clubId !== working.userClubId && !activeSliceClubIds.includes(rep.clubId)) {
      activeSliceClubIds.push(rep.clubId);
    }
  }

  const nextStrategies: Record<string, ClubMarketStrategy> = { ...market.clubStrategies };
  const initialSnapshots = computeAllClubsFinancialSnapshots(working);
  const wagesByClub = new Map<string, number>();
  for (const [cid, snap] of Object.entries(initialSnapshots)) {
    wagesByClub.set(cid, snap.effectiveWeeklyWages);
  }
  const userStrat = evaluateClubMarketStrategy(
    working,
    working.userClubId,
    seniorByClub.get(working.userClubId),
    wagesByClub.get(working.userClubId) ?? 0,
    initialSnapshots[working.userClubId],
  );
  if (userStrat) nextStrategies[working.userClubId] = userStrat;
  for (const cid of activeSliceClubIds) {
    const st = evaluateClubMarketStrategy(
      working,
      cid,
      seniorByClub.get(cid),
      wagesByClub.get(cid) ?? 0,
      initialSnapshots[cid],
    );
    if (st) nextStrategies[cid] = st;
  }

  const roundSnapshotsByClub: Record<string, ClubFinancialSnapshot> = { ...initialSnapshots };
  let roundWagesByClub = wagesByClub;
  let roundWagesDirty = false;
  let lastRefreshMovesCount = -1;
  const syncRoundFinancialCaches = (): void => {
    if (!roundWagesDirty) return;
    // Fast wage-only recomputation + in-place snapshot balance/wage update (avoids full O(92*P) youth/capture/commitments rescan)
    roundWagesByClub = computeAllClubsEffectiveWeeklyWages(working.players);
    for (const cid in roundSnapshotsByClub) {
      const prev = roundSnapshotsByClub[cid];
      const c = working.clubs[cid];
      if (!prev || !c) continue;
      const effWages = roundWagesByClub.get(cid) ?? 0;
      if (effWages !== prev.effectiveWeeklyWages || c.balance !== prev.balance) {
        const totalExp =
          effWages + prev.youthWeeklyCost + prev.captureWeeklyCost + prev.ownerStaffWeeklyCost;
        const rev = Math.max(1, prev.totalExpectedWeeklyRevenue);
        const effAvail = c.balance - prev.totalCommittedOutflows;
        roundSnapshotsByClub[cid] = {
          ...prev,
          balance: c.balance,
          transferBudget: c.transferBudget,
          effectiveWeeklyWages: effWages,
          totalRecurringWeeklyExpenses: totalExp,
          expectedWeeklyNetCashflow: prev.totalExpectedWeeklyRevenue - totalExp,
          payrollToRevenueRatio: Number((effWages / rev).toFixed(2)),
          expenseToRevenueRatio: Number((totalExp / rev).toFixed(2)),
          effectiveAvailableCash: effAvail,
        };
      }
    }
    lastRefreshMovesCount = nextMoves.length;
    roundWagesDirty = false;
  };
  void lastRefreshMovesCount;
  const getRoundClubWeeklyWages = (clubId: string): number => {
    syncRoundFinancialCaches();
    return roundWagesByClub.get(clubId) ?? 0;
  };
  const getRoundClubSnapshot = (clubId: string): ClubFinancialSnapshot | null => {
    syncRoundFinancialCaches();
    return roundSnapshotsByClub[clubId] ?? null;
  };

  const movedThisRoundPlayerIds = new Set<string>();
  const modifiedLineupClubIds = new Set<string>();
  const addressedSectorsByClub = new Map<string, Set<MarketSector>>();
  const markClubSectorAddressed = (clubId: string, sector: MarketSector): void => {
    let set = addressedSectorsByClub.get(clubId);
    if (!set) {
      set = new Set<MarketSector>();
      addressedSectorsByClub.set(clubId, set);
    }
    set.add(sector);
  };

  // 5. AI Contract Renewals, Proactive Distress Asset Listing & Austerity Releases
  for (const cid of activeSliceClubIds) {
    const club = working.clubs[cid];
    const squad = seniorByClub.get(cid) || [];
    const strat = nextStrategies[cid];
    if (!club || !strat) continue;

    // Distressed clubs proactively put high-wage sellable assets on the transfer market
    if (
      (strat.financialHealth === 'critica' || strat.financialHealth === 'pressionada') &&
      squad.length > MIN_PROFESSIONAL_SQUAD_SIZE
    ) {
      const highEarnerToSell = [...squad]
        .filter(
          (p) =>
            !p.activeLoan &&
            !p.isTransferListed &&
            p.position !== 'GOL' &&
            p.age <= 32 &&
            p.wage > strat.maxWeeklyWage * (strat.financialHealth === 'critica' ? 0.72 : 1.05),
        )
        .sort((a, b) => b.wage - a.wage || b.marketValue - a.marketValue)[0];
      if (highEarnerToSell) {
        const listed: Player = { ...highEarnerToSell, isTransferListed: true };
        working = {
          ...working,
          players: { ...working.players, [highEarnerToSell.id]: listed },
        };
        const idxListed = squad.findIndex((x) => x.id === highEarnerToSell.id);
        if (idxListed >= 0) squad[idxListed] = listed;
      }
    }

    for (let i = 0; i < squad.length; i++) {
      const p = working.players[squad[i].id];
      if (!p || p.activeLoan || p.clubId !== cid || movedThisRoundPlayerIds.has(p.id)) continue;

      if (p.contractYears <= 1 && rng() < 0.22) {
        const isCore = p.overall >= club.reputation - 6 || (p.age <= 22 && p.potential >= club.reputation - 2);
        const sustainableRenewal =
          strat.financialHealth !== 'critica' &&
          (strat.weeklyNetCashflow ?? 0) >= -(strat.weeklyRevenue ?? 100_000) * 0.08;
        if (isCore && sustainableRenewal && p.wage <= strat.maxWeeklyWage * 1.15) {
          const newWage = roundWageNice(
            Math.min(
              strat.maxWeeklyWage,
              Math.max(p.wage * 1.04, calculateWeeklyWage(p.overall)),
            ),
          );
          const newYears = p.age <= 25 ? 4 : p.age <= 30 ? 3 : 2;
          const renewed: Player = {
            ...p,
            contractYears: newYears,
            wage: newWage,
            isTransferListed: false,
            transferRequested: false,
          };
          working = {
            ...working,
            players: { ...working.players, [p.id]: renewed },
          };
          roundWagesDirty = true;
          squad[i] = renewed;
          movedThisRoundPlayerIds.add(p.id);
          markClubSectorAddressed(cid, positionToSector(p.position));
          nextMoves = appendWorldMove(nextMoves, {
            id: `mv_ren_${working.season}_${currentRound}_${p.id}`,
            season: working.season,
            round: currentRound,
            windowId: winStatus.activeWindow?.id ?? 'fora_janela',
            kind: 'renovacao',
            playerId: p.id,
            playerName: p.name,
            playerPosition: p.position,
            playerAge: p.age,
            fromClubId: cid,
            fromClubName: club.name,
            toClubId: cid,
            toClubName: club.name,
            estimatedValue: p.marketValue,
            askingPrice: p.marketValue,
            agreedFee: 0,
            wageWeekly: newWage,
            contractYears: newYears,
            rationale: `${club.shortName} garantiu permanência de peça relevante em fim de contrato`,
            involvesUser: false,
          });
          break;
        } else if (
          (!isCore || strat.financialHealth === 'critica') &&
          squad.length > MIN_PROFESSIONAL_SQUAD_SIZE &&
          p.position !== 'GOL' &&
          (p.age >= 29 || (strat.financialHealth === 'critica' && p.wage > strat.maxWeeklyWage)) &&
          !club.tactics.starterIds.includes(p.id) &&
          rng() < (strat.financialHealth === 'critica' ? 0.45 : 0.25)
        ) {
          // Release aging or financially unsustainable surplus to free agent pool safely
          const released: Player = {
            ...p,
            clubId: null,
            contractYears: 0,
            isTransferListed: false,
            transferRequested: false,
          };
          working = {
            ...working,
            players: { ...working.players, [p.id]: released },
          };
          roundWagesDirty = true;
          squad.splice(i, 1);
          modifiedLineupClubIds.add(cid);
          movedThisRoundPlayerIds.add(p.id);
          nextMoves = appendWorldMove(nextMoves, {
            id: `mv_rel_${working.season}_${currentRound}_${p.id}`,
            season: working.season,
            round: currentRound,
            windowId: winStatus.activeWindow?.id ?? 'fora_janela',
            kind: 'liberacao',
            playerId: p.id,
            playerName: p.name,
            playerPosition: p.position,
            playerAge: p.age,
            fromClubId: cid,
            fromClubName: club.name,
            toClubId: null,
            toClubName: 'Livre no Mercado',
            estimatedValue: p.marketValue,
            askingPrice: 0,
            agreedFee: 0,
            wageWeekly: 0,
            contractYears: 0,
            rationale:
              strat.financialHealth === 'critica'
                ? `Contenção emergencial de folha no ${club.shortName}`
                : `Ajuste de folha e elenco no ${club.shortName}`,
            involvesUser: false,
          });
          break;
        }
      }
    }
  }

  // 6. Replacement via Youth Promotion (AI clubs can promote academy talent instead of buying!)
  for (const rep of nextReplacements) {
    if (rep.resolved || rep.clubId === working.userClubId) continue;
    const club = working.clubs[rep.clubId];
    const strat = nextStrategies[rep.clubId];
    const squad = seniorByClub.get(rep.clubId) || [];
    if (!club || !strat || squad.length >= MAX_AI_SQUAD_FOR_YOUTH_REPLACEMENT) continue;

    if (strat.preferYouthPromotion || strat.financialHealth === 'pressionada' || strat.financialHealth === 'critica') {
      const youthList = getClubYouthPlayers(working.players, club.id).filter(
        (y) =>
          y.age >= 17 &&
          (y.position === rep.position || positionToSector(y.position) === positionToSector(rep.position)) &&
          y.overall >= club.reputation - 14,
      );
      youthList.sort((a, b) => b.overall - a.overall || b.potential - a.potential);
      const topKid = youthList[0];
      if (topKid && rng() < 0.55) {
        const prom = promoteYouthPlayerToSenior(working, topKid.id);
        if (prom.ok) {
          working = prom.state;
          roundWagesDirty = true;
          rep.resolved = true;
          const promotedP = working.players[topKid.id];
          if (promotedP) {
            squad.push(promotedP);
            modifiedLineupClubIds.add(club.id);
            movedThisRoundPlayerIds.add(promotedP.id);
            nextMoves = appendWorldMove(nextMoves, {
              id: `mv_ypr_${working.season}_${currentRound}_${promotedP.id}`,
              season: working.season,
              round: currentRound,
              windowId: winStatus.activeWindow?.id ?? 'fora_janela',
              kind: 'promocao_base',
              playerId: promotedP.id,
              playerName: promotedP.name,
              playerPosition: promotedP.position,
              playerAge: promotedP.age,
              fromClubId: club.id,
              fromClubName: `Base (${club.shortName})`,
              toClubId: club.id,
              toClubName: club.name,
              estimatedValue: promotedP.marketValue,
              askingPrice: 0,
              agreedFee: 0,
              wageWeekly: promotedP.wage,
              contractYears: promotedP.contractYears,
              rationale: `Solução interna da base para repor ${rep.departedPlayerName}`,
              involvesUser: false,
            });
          }
        }
      }
    }
  }

  // 7. Selective Free Agent Market (allowed year-round, max 2 signings per round across world!)
  const freeAgents = Object.values(working.players)
    .filter(
      (p) =>
        isPlayerActive(p) &&
        !isUnattachedYouth(p) &&
        !isYouthAcademyPlayer(p) &&
        p.clubId === null &&
        !p.activeLoan &&
        !movedThisRoundPlayerIds.has(p.id),
    )
    .sort((a, b) => b.overall - a.overall || a.id.localeCompare(b.id));

  let freeSigningsThisRound = 0;
  const maxFreeSignings = options?.maxFreeSignings ?? (winStatus.isOpen ? 2 : 1);

  if (freeAgents.length > 0) {
    for (const cid of activeSliceClubIds) {
      if (freeSigningsThisRound >= maxFreeSignings) break;
      const club = working.clubs[cid];
      const strat = nextStrategies[cid];
      const squad = seniorByClub.get(cid) || [];
      if (!club || !strat || squad.length >= MAX_AI_SQUAD_FOR_FREE_AGENT || strat.needs.length === 0) continue;
      if (rng() > 0.34) continue;

      const topNeed = strat.needs[0];
      const match = freeAgents.find(
        (fa) =>
          !movedThisRoundPlayerIds.has(fa.id) &&
          positionToSector(fa.position) === topNeed.sector &&
          fa.overall >= club.reputation - 10 &&
          fa.overall <= club.reputation + 5 &&
          calculateWeeklyWage(fa.overall) <= strat.maxWeeklyWage * 1.1,
      );
      if (!match) continue;

      const offeredWage = roundWageNice(
        Math.min(strat.maxWeeklyWage, Math.max(8_000, calculateWeeklyWage(match.overall) * 0.95)),
      );
      const contractYears = match.age <= 25 ? 3 : 2;
      const expectedStarter =
        squad.filter((p) => positionToSector(p.position) === topNeed.sector).every((p) => p.overall <= match.overall + 1);

      const decision = evaluatePlayerTransferWillingness({
        state: working,
        player: match,
        destinationClub: club,
        offeredWage,
        contractYears,
        expectedStarter,
      });
      if (!decision.willing) continue;

      const res = applyPermanentTransferWithEcosystem({
        state: working,
        playerId: match.id,
        buyingClubId: club.id,
        fee: 0,
        newWage: offeredWage,
        contractYears,
        rebuildSellerLineup: false,
        addToBuyerBenchIfRoom: false,
      });
      working = res.state;
      roundWagesDirty = true;
      const signed = working.players[match.id];
      if (signed) {
        squad.push(signed);
        modifiedLineupClubIds.add(club.id);
        movedThisRoundPlayerIds.add(match.id);
        freeSigningsThisRound++;

        // Resolve matching replacement if any
        for (const rep of nextReplacements) {
          if (!rep.resolved && rep.clubId === club.id && positionToSector(rep.position) === topNeed.sector) {
            rep.resolved = true;
          }
        }

        nextMoves = appendWorldMove(nextMoves, {
          id: `mv_fa_${working.season}_${currentRound}_${match.id}_${club.id}`,
          season: working.season,
          round: currentRound,
          windowId: winStatus.activeWindow?.id ?? 'fora_janela',
          kind: 'livre',
          playerId: match.id,
          playerName: match.name,
          playerPosition: match.position,
          playerAge: match.age,
          fromClubId: null,
          fromClubName: 'Livre no Mercado',
          toClubId: club.id,
          toClubName: club.name,
          estimatedValue: match.marketValue,
          askingPrice: 0,
          agreedFee: 0,
          wageWeekly: offeredWage,
          contractYears,
          rationale: topNeed.reason,
          involvesUser: false,
        });
      }
    }
  }

  // 8. In-Window Autonomous AI-to-AI Transfers & Loans (S1–S6 and S16–S21)
  let aiTransfersThisRound = 0;
  let aiLoansThisRound = 0;
  const maxAiTransfersPerRound = winStatus.isOpen ? (options?.maxAiTransfers ?? 6) : 0;
  const maxAiLoansPerRound = winStatus.isOpen ? (options?.maxAiLoans ?? 3) : 0;

  if (winStatus.isOpen) {
    // Build a compact candidate pool from listed, expiring, surplus, or ambitious AI players
    const sellerPool = Object.values(working.players).filter((p) => {
      if (!p.clubId || p.clubId === working.userClubId) return false;
      if (!isSeniorSquadPlayer(p) || p.activeLoan || movedThisRoundPlayerIds.has(p.id)) return false;
      if (p.age < 18 || p.age > 32) return false;
      const sSquad = seniorByClub.get(p.clubId) || [];
      if (sSquad.length <= MIN_PROFESSIONAL_SQUAD_SIZE) return false;
      if (!canClubReleaseSeniorPlayer(sSquad, p, working.currentRound, working.season).allowed) return false;
      if (
        !evaluateGoalkeeperProtectionAfterMove({
          currentSquad: sSquad,
          outgoingPlayer: p,
          currentRound: working.currentRound,
          currentSeason: working.season,
          requirePreferredDepth: true,
        }).allowed
      ) return false;
      return true;
    });

    const makeEmptyOpDiag = (): MarketOperationDiagnostics => ({
      sportingMismatch: 0,
      insufficientInfo: 0,
      unfavorablePotential: 0,
      priceOrBudget: 0,
      playerUnavailable: 0,
      ownerRefusal: 0,
      playerRefusal: 0,
      squadOrGoalkeeperConstraint: 0,
      wageConditions: 0,
      executed: 0,
    });
    const transferDiag = makeEmptyOpDiag();
    const loanDiag = makeEmptyOpDiag();
    const nextClubScoutKnowledge: Record<string, Record<string, ClubScoutKnowledgeEntry>> = {
      ...(working.autonomousMarket?.clubScoutKnowledge || {}),
    };
    const perceptionCache = new Map<string, ClubPlayerMarketPerception>();
    const getCachedPerception = (buyerClub: Club, candidate: Player): ClubPlayerMarketPerception => {
      const key = `${buyerClub.id}|${candidate.id}`;
      const existing = perceptionCache.get(key);
      if (existing) return existing;
      const computed = evaluateClubPlayerPerception({
        state: working,
        club: buyerClub,
        player: candidate,
      });
      perceptionCache.set(key, computed);
      return computed;
    };
    const priorityRank: Record<ClubMarketNeed['priority'], number> = {
      alta: 0,
      media: 1,
      baixa: 2,
    };

    // Anti-repetition and anti-ping-pong (A->B->A) derived from real move history (no fixed per-club buy cap)
    const recentlyMovedPlayerIds = new Set<string>();
    const recentSellersByPlayer = new Map<string, Set<string>>();
    for (const m of nextMoves) {
      if (m.kind !== 'compra') continue;
      if (m.season === working.season) {
        recentlyMovedPlayerIds.add(m.playerId);
      }
      if (m.fromClubId && working.season - m.season <= 2) {
        let sSet = recentSellersByPlayer.get(m.playerId);
        if (!sSet) {
          sSet = new Set<string>();
          recentSellersByPlayer.set(m.playerId, sSet);
        }
        sSet.add(m.fromClubId);
      }
    }

    for (const buyerId of activeSliceClubIds) {
      if (aiTransfersThisRound >= maxAiTransfersPerRound && aiLoansThisRound >= maxAiLoansPerRound) {
        break;
      }
      const buyerStrat = nextStrategies[buyerId];
      const buyerSquad = seniorByClub.get(buyerId) || [];
      if (!working.clubs[buyerId] || !buyerStrat || buyerStrat.needs.length === 0) {
        continue;
      }
      if (buyerSquad.length >= MAX_AI_SQUAD_FOR_BUY && buyerSquad.length >= MAX_PROFESSIONAL_SQUAD_FOR_LOAN) {
        transferDiag.squadOrGoalkeeperConstraint += 1;
        continue;
      }

      const orderedNeeds = [...buyerStrat.needs].sort(
        (a, b) => priorityRank[a.priority] - priorityRank[b.priority],
      );
      const addressedSectorsThisPass =
        addressedSectorsByClub.get(buyerId) ?? new Set<MarketSector>();
      addressedSectorsByClub.set(buyerId, addressedSectorsThisPass);
      let clubPermanentDone = false;
      let clubLoanDone = false;

      for (const primaryNeed of orderedNeeds) {
        if (clubPermanentDone && clubLoanDone) break;
        if (addressedSectorsThisPass.has(primaryNeed.sector)) continue;
        if (aiTransfersThisRound >= maxAiTransfersPerRound && aiLoansThisRound >= maxAiLoansPerRound) {
          break;
        }

        const buyer = working.clubs[buyerId];
        if (!buyer) break;

        // Attempt permanent signing if budget & policy allow (no fixed per-club seasonal cap)
        if (
          !clubPermanentDone &&
          aiTransfersThisRound < maxAiTransfersPerRound &&
          buyerSquad.length < MAX_AI_SQUAD_FOR_BUY &&
          buyerStrat.financialHealth !== 'critica' &&
          buyerStrat.maxSingleFee >= 250_000
        ) {
          let sawSectorCand = false;
          let sawUnavailable = false;
          let sawSportingMismatch = false;
          let sawInsufficientInfo = false;
          let sawUnfavorablePotential = false;
          let sawPriceOrBudget = false;
          let sawSquadOrGk = false;
          const perceptionByCandId = new Map<string, ClubPlayerMarketPerception>();
          const objectiveByCandId = new Map<string, AcquisitionObjective>();
          const valuationByCandId = new Map<string, MarketValuationBreakdown>();

          const matches = sellerPool
            .filter((cand) => {
              if (cand.clubId === buyerId) return false;
              if (positionToSector(cand.position) !== primaryNeed.sector) return false;
              sawSectorCand = true;
              if (
                movedThisRoundPlayerIds.has(cand.id) ||
                recentlyMovedPlayerIds.has(cand.id) ||
                recentSellersByPlayer.get(cand.id)?.has(buyerId)
              ) {
                sawUnavailable = true;
                return false;
              }
              const sClub = cand.clubId ? working.clubs[cand.clubId] : null;
              if (!sClub) return false;
              const sSquad = seniorByClub.get(sClub.id) || [];
              if (sSquad.length <= MIN_PROFESSIONAL_SQUAD_SIZE) {
                sawSquadOrGk = true;
                return false;
              }
              if (!canClubReleaseSeniorPlayer(sSquad, cand, working.currentRound, working.season).allowed) {
                sawSquadOrGk = true;
                return false;
              }
              if (
                !evaluateGoalkeeperProtectionAfterMove({
                  currentSquad: sSquad,
                  outgoingPlayer: cand,
                  currentRound: working.currentRound,
                  currentSeason: working.season,
                  requirePreferredDepth: true,
                }).allowed
              ) {
                sawSquadOrGk = true;
                return false;
              }

              // Anti-churn cooldown: avoid immediate resale or A->B->A returns unless listed/requested
              if (!cand.isTransferListed && !cand.transferRequested && cand.transferHistory?.length) {
                const lastBuy = [...cand.transferHistory]
                  .reverse()
                  .find((ev) => ev.type === 'transferencia');
                if (lastBuy) {
                  if (lastBuy.season >= working.season - 1) {
                    sawUnavailable = true;
                    return false;
                  }
                  if (lastBuy.fromClubId === buyerId && lastBuy.season >= working.season - 3) {
                    sawUnavailable = true;
                    return false;
                  }
                }
              }

              const perception = getCachedPerception(buyer, cand);
              const cls = classifyAcquisitionObjective({
                buyer,
                buyerStrat,
                player: cand,
                perception,
              });
              if (!cls.objective) {
                if (cls.rejectionReason === 'insufficientInfo') sawInsufficientInfo = true;
                else if (cls.rejectionReason === 'unfavorablePotential') sawUnfavorablePotential = true;
                else sawSportingMismatch = true;
                return false;
              }

              const perceivedVal = computeMarketValuation(
                working,
                cand,
                sClub,
                getRoundClubWeeklyWages(sClub.id),
                {
                  viewerClubId: buyer.id,
                  perspective: 'buyer',
                  observedOverall: perception.estimatedOverall,
                  observedPotential:
                    perception.isReliableForPotential && perception.potentialAssessment === 'alto'
                      ? perception.estimatedOverall + 8
                      : null,
                  scoutConfidence: perception.knowledge,
                  sellerFinancialSnapshot: getRoundClubSnapshot(sClub.id),
                },
              );
              if (perceivedVal.estimatedValue > buyerStrat.maxSingleFee * 1.15) {
                sawPriceOrBudget = true;
                return false;
              }

              perceptionByCandId.set(cand.id, perception);
              objectiveByCandId.set(cand.id, cls.objective);
              valuationByCandId.set(cand.id, perceivedVal);
              return true;
            })
            .sort((a, b) => {
              const pa = perceptionByCandId.get(a.id)!;
              const pb = perceptionByCandId.get(b.id)!;
              const aPotBonus = pa.isReliableForPotential && pa.potentialAssessment === 'alto' && a.age <= 23 ? 6 : 0;
              const bPotBonus = pb.isReliableForPotential && pb.potentialAssessment === 'alto' && b.age <= 23 ? 6 : 0;
              const aList = (a.isTransferListed ? 4 : 0) + (a.contractYears <= 1 ? 3 : 0);
              const bList = (b.isTransferListed ? 4 : 0) + (b.contractYears <= 1 ? 3 : 0);
              return (
                pb.estimatedOverall + bPotBonus + bList - (pa.estimatedOverall + aPotBonus + aList) ||
                a.id.localeCompare(b.id)
              );
            })
            .slice(0, 6);

          if (matches.length === 0 && sawSectorCand) {
            if (sawSquadOrGk) transferDiag.squadOrGoalkeeperConstraint += 1;
            else if (sawPriceOrBudget) transferDiag.priceOrBudget += 1;
            else if (sawInsufficientInfo) transferDiag.insufficientInfo += 1;
            else if (sawUnfavorablePotential) transferDiag.unfavorablePotential += 1;
            else if (sawSportingMismatch) transferDiag.sportingMismatch += 1;
            else if (sawUnavailable) transferDiag.playerUnavailable += 1;
          }

          const target = matches.length > 0 ? matches[Math.floor(rng() * Math.min(3, matches.length))] : null;
          if (target && target.clubId) {
            const targetPerception = perceptionByCandId.get(target.id)!;
            const targetObjective = objectiveByCandId.get(target.id) ?? 'rendimento_imediato';
            recordClubPlayerObservation(
              nextClubScoutKnowledge,
              buyer.id,
              target.id,
              targetPerception,
              working.season,
              currentRound,
              10,
            );
            const seller = working.clubs[target.clubId];
            const sellerSquad = seniorByClub.get(seller.id) || [];
            const val = valuationByCandId.get(target.id)!;
            const sellerIsStarter = seller.tactics.starterIds.includes(target.id);

            // Seller willingness: protect core starters unless big fee, distress, listed, or expiring
            const sellerWilling =
              target.isTransferListed ||
              target.contractYears <= 1 ||
              val.distressDiscountPct >= 12 ||
              !sellerIsStarter ||
              (buyer.reputation >= seller.reputation + 4 && buyerStrat.maxSingleFee >= val.askingPrice * 1.05);

            const buyerProfile = getClubManagementProfile(
              buyer,
              working.worldSeed ?? DEFAULT_WORLD_SEED,
            );
            const agreedFee = roundNiceMoney(
              Math.min(
                buyerStrat.maxSingleFee,
                val.askingPrice * (0.92 + rng() * 0.14) * buyerProfile.valuationDiscipline,
              ),
            );
            // Larger AI deals can structure 30% in 2 annual installments when buyer prefers cashflow flexibility
            const useInstallments =
              agreedFee >= 10_000_000 && agreedFee > buyer.balance * 0.28;
            const installmentsTotal = useInstallments
              ? roundNiceMoney(agreedFee * 0.3)
              : 0;
            const upfrontFee = Math.max(150_000, agreedFee - installmentsTotal);
            const signingAndAgentFees = roundNiceMoney(agreedFee * 0.08);
            const effectiveBuyerCash = Math.max(
              0,
              buyer.balance - (buyerStrat.committedOutflows ?? 0),
            );
            const canPayCleanly =
              agreedFee >= 150_000 &&
              upfrontFee <= buyer.transferBudget * 0.88 &&
              upfrontFee + signingAndAgentFees <= effectiveBuyerCash * 0.72;

            if (!sellerWilling) {
              transferDiag.ownerRefusal += 1;
            } else if (!canPayCleanly) {
              transferDiag.priceOrBudget += 1;
            } else {
              const targetMinWage = Math.max(
                target.wage * (buyer.reputation > seller.reputation ? 1.08 : 1.01),
                calculateWeeklyWage(targetPerception.estimatedOverall),
              );
              const offeredWage = roundWageNice(Math.min(buyerStrat.maxWeeklyWage, targetMinWage));
              const contractYears = target.age <= 24 ? 4 : target.age <= 29 ? 3 : 2;
              const expectedStarter =
                targetObjective === 'desenvolvimento'
                  ? false
                  : buyerSquad
                      .filter((p) => positionToSector(p.position) === primaryNeed.sector)
                      .every((p) => p.overall <= targetPerception.estimatedOverall + 1);

              const playerDec = evaluatePlayerTransferWillingness({
                state: working,
                player: target,
                destinationClub: buyer,
                offeredWage,
                contractYears,
                expectedStarter,
              });

              if (!playerDec.willing) {
                if (offeredWage < target.wage * 0.85) {
                  transferDiag.wageConditions += 1;
                } else {
                  transferDiag.playerRefusal += 1;
                }
              } else {
                const res = applyPermanentTransferWithEcosystem({
                  state: working,
                  playerId: target.id,
                  buyingClubId: buyer.id,
                  fee: upfrontFee,
                  newWage: offeredWage,
                  contractYears,
                  rebuildSellerLineup: false,
                  addToBuyerBenchIfRoom: false,
                });
                working = res.state;

                // Apply realistic signing bonus & agent commission friction to AI buyer (matching user reality)
                if (signingAndAgentFees > 0 && working.clubs[buyer.id]) {
                  const postBuyer = working.clubs[buyer.id];
                  working = {
                    ...working,
                    clubs: {
                      ...working.clubs,
                      [buyer.id]: {
                        ...postBuyer,
                        balance: postBuyer.balance - signingAndAgentFees,
                      },
                    },
                  };
                }

                // Register real installment obligation when AI deal is structured with deferred payments
                if (installmentsTotal > 0) {
                  working = migrateNegotiationState(working);
                  const negState = working.negotiations!;
                  const schedule: TransferInstallmentSchedule = {
                    id: `inst_ai_${working.season}_${currentRound}_${target.id}_${buyer.id}`,
                    playerId: target.id,
                    playerName: target.name,
                    fromClubId: buyer.id,
                    toClubId: seller.id,
                    totalAmount: installmentsTotal,
                    remainingAmount: installmentsTotal,
                    perSeasonAmount: Math.round(installmentsTotal / 2),
                    seasonsRemaining: 2,
                    nextDueSeason: working.season + 1,
                    createdSeason: working.season,
                    createdRound: currentRound,
                  };
                  working = {
                    ...working,
                    negotiations: {
                      ...negState,
                      installments: [schedule, ...negState.installments],
                    },
                  };
                }

                // Settle any active sell-on clause owed by the AI selling club
                if (agreedFee > 0) {
                  working = settleSellOnClauseOnSale(working, target.id, agreedFee, seller.id);
                }

                roundWagesDirty = true;
                const movedP = working.players[target.id];
                const idxOld = sellerSquad.findIndex((x) => x.id === target.id);
                if (idxOld >= 0) sellerSquad.splice(idxOld, 1);
                if (movedP) buyerSquad.push(movedP);
                modifiedLineupClubIds.add(seller.id);
                modifiedLineupClubIds.add(buyer.id);
                movedThisRoundPlayerIds.add(target.id);
                recentlyMovedPlayerIds.add(target.id);
                {
                  let sSet = recentSellersByPlayer.get(target.id);
                  if (!sSet) {
                    sSet = new Set<string>();
                    recentSellersByPlayer.set(target.id, sSet);
                  }
                  sSet.add(seller.id);
                }
                aiTransfersThisRound++;
                transferDiag.executed += 1;
                clubPermanentDone = true;
                addressedSectorsThisPass.add(primaryNeed.sector);

                // Resolve buyer replacement if matching
                for (const rep of nextReplacements) {
                  if (!rep.resolved && rep.clubId === buyer.id && positionToSector(rep.position) === primaryNeed.sector) {
                    rep.resolved = true;
                  }
                }

                // If seller lost an important starter, queue coherent replacement target!
                if (sellerIsStarter && sellerSquad.length <= AI_STARTER_REPLACEMENT_TRIGGER_MAX_SQUAD) {
                  const updatedSeller = working.clubs[seller.id];
                  nextReplacements = registerReplacementTarget(
                    nextReplacements,
                    seller.id,
                    target,
                    Math.min(updatedSeller.transferBudget, agreedFee * 0.65),
                    working.season,
                    currentRound,
                  );
                }

                const objectiveTag =
                  targetObjective === 'desenvolvimento'
                    ? 'Investimento em desenvolvimento'
                    : targetObjective === 'oportunidade_mercado'
                      ? 'Oportunidade de mercado'
                      : 'Rendimento imediato';

                const moveRecord: AutonomousMarketMove = {
                  id: `mv_ai_${working.season}_${currentRound}_${target.id}_${buyer.id}`,
                  season: working.season,
                  round: currentRound,
                  windowId: winStatus.activeWindow!.id,
                  kind: 'compra',
                  playerId: target.id,
                  playerName: target.name,
                  playerPosition: target.position,
                  playerAge: target.age,
                  fromClubId: seller.id,
                  fromClubName: seller.name,
                  toClubId: buyer.id,
                  toClubName: buyer.name,
                  estimatedValue: val.estimatedValue,
                  askingPrice: val.askingPrice,
                  agreedFee,
                  installmentsTotal: installmentsTotal > 0 ? installmentsTotal : undefined,
                  wageWeekly: offeredWage,
                  contractYears,
                  rationale: `${objectiveTag}: ${primaryNeed.reason}`,
                  involvesUser: false,
                };
                nextMoves = appendWorldMove(nextMoves, moveRecord);

                // Publish press news for notable autonomous transfers
                if (agreedFee >= 6_000_000 || target.overall >= 79) {
                  newNews.push({
                    ...createBehavioralNewsArticle({
                      id: `news_mkt_${moveRecord.id}`,
                      season: working.season,
                      round: currentRound,
                      category: 'mercado',
                      headline: `Mercado fechado: ${buyer.shortName} contrata ${target.name} do ${seller.shortName} por ${formatMoney(agreedFee)}`,
                      summary: `Em movimento motivado por ${primaryNeed.reason.toLowerCase()}, o ${buyer.name} acertou contrato de ${contractYears} temporadas com ${target.name} (${target.position}, ${target.age} anos).`,
                      relatedClubId: buyer.id,
                      relatedPlayerId: target.id,
                      outlet: 'Portal Mercado FC',
                    }),
                    verifiedEventRef: moveRecord.id,
                  });
                }
                continue;
              }
            }
          }
        }

        // Attempt AI-to-AI loan without artificial age cap (distinct sector from any completed permanent move)
        if (
          !clubLoanDone &&
          !addressedSectorsThisPass.has(primaryNeed.sector) &&
          aiLoansThisRound < maxAiLoansPerRound &&
          buyerSquad.length < MAX_PROFESSIONAL_SQUAD_FOR_LOAN
        ) {
          let sawLoanSectorCand = false;
          let sawLoanUnavailable = false;
          let sawLoanOwnerStarter = false;
          let sawLoanSportingMismatch = false;
          let sawLoanWageCond = false;

          const loanCand = sellerPool.find((cand) => {
            if (cand.clubId === buyerId) return false;
            if (positionToSector(cand.position) !== primaryNeed.sector) return false;
            if (cand.position === 'GOL') return false;
            sawLoanSectorCand = true;
            if (movedThisRoundPlayerIds.has(cand.id)) {
              sawLoanUnavailable = true;
              return false;
            }
            const sClub = cand.clubId ? working.clubs[cand.clubId] : null;
            if (!sClub || sClub.reputation <= buyer.reputation + 1) {
              sawLoanSportingMismatch = true;
              return false;
            }
            if (sClub.tactics.starterIds.includes(cand.id)) {
              sawLoanOwnerStarter = true;
              return false;
            }
            const weeklyShareCost = Math.round(cand.wage * 0.65);
            if (
              buyerStrat.maxWeeklyWage < weeklyShareCost ||
              buyer.balance < weeklyShareCost * 6
            ) {
              sawLoanWageCond = true;
              return false;
            }
            const loanPerception = getCachedPerception(buyer, cand);
            if (
              loanPerception.estimatedOverall < buyer.reputation - 9 ||
              loanPerception.estimatedOverall > buyer.reputation + 4
            ) {
              sawLoanSportingMismatch = true;
              return false;
            }
            return true;
          });

          if (!loanCand && sawLoanSectorCand) {
            if (sawLoanWageCond) loanDiag.wageConditions += 1;
            else if (sawLoanOwnerStarter) loanDiag.ownerRefusal += 1;
            else if (sawLoanSportingMismatch) loanDiag.sportingMismatch += 1;
            else if (sawLoanUnavailable) loanDiag.playerUnavailable += 1;
          }

          if (loanCand && loanCand.clubId) {
            const seller = working.clubs[loanCand.clubId];
            const loanValPerception = getCachedPerception(buyer, loanCand);
            const val = computeMarketValuation(
              working,
              loanCand,
              seller,
              getRoundClubWeeklyWages(seller.id),
              {
                viewerClubId: buyer.id,
                perspective: 'buyer',
                observedOverall: loanValPerception.estimatedOverall,
                observedPotential:
                  loanValPerception.isReliableForPotential && loanValPerception.potentialAssessment === 'alto'
                    ? loanValPerception.estimatedOverall + 8
                    : null,
                scoutConfidence: loanValPerception.knowledge,
                sellerFinancialSnapshot: getRoundClubSnapshot(seller.id),
              },
            );
            const loanTerms: LoanOfferTerms = {
              type: rng() < 0.45 ? 'opcao_compra' : 'simples',
              durationSeasons: 1,
              loanFee: 0,
              wageSharePct: 0.65,
              buyFee: roundNiceMoney(val.estimatedValue * 1.05),
              buyInstallmentSeasons: 1,
              sellOnPct: 10,
            };
            const playerDec = evaluatePlayerTransferWillingness({
              state: working,
              player: loanCand,
              destinationClub: buyer,
              offeredWage: loanCand.wage,
              contractYears: 1,
              expectedStarter: true,
              isLoan: true,
            });
            if (playerDec.willing) {
              const loanRes = executeLoanAgreement({
                state: working,
                playerId: loanCand.id,
                targetClubId: buyer.id,
                terms: loanTerms,
              });
              if (loanRes.ok) {
                working = loanRes.state;
                roundWagesDirty = true;
                const sellerArr = seniorByClub.get(seller.id);
                if (sellerArr) {
                  const idx = sellerArr.findIndex((x) => x.id === loanCand.id);
                  if (idx >= 0) sellerArr.splice(idx, 1);
                }
                const movedP = working.players[loanCand.id];
                if (movedP) buyerSquad.push(movedP);
                modifiedLineupClubIds.add(seller.id);
                modifiedLineupClubIds.add(buyer.id);
                movedThisRoundPlayerIds.add(loanCand.id);
                aiLoansThisRound++;
                loanDiag.executed += 1;
                clubLoanDone = true;
                addressedSectorsThisPass.add(primaryNeed.sector);

                nextMoves = appendWorldMove(nextMoves, {
                  id: `mv_ailoan_${working.season}_${currentRound}_${loanCand.id}_${buyer.id}`,
                  season: working.season,
                  round: currentRound,
                  windowId: winStatus.activeWindow!.id,
                  kind: 'emprestimo',
                  playerId: loanCand.id,
                  playerName: loanCand.name,
                  playerPosition: loanCand.position,
                  playerAge: loanCand.age,
                  fromClubId: seller.id,
                  fromClubName: seller.name,
                  toClubId: buyer.id,
                  toClubName: buyer.name,
                  estimatedValue: val.estimatedValue,
                  askingPrice: loanTerms.buyFee || 0,
                  agreedFee: loanTerms.loanFee,
                  wageWeekly: Math.round(loanCand.wage * loanTerms.wageSharePct),
                  contractYears: 1,
                  loanType: loanTerms.type,
                  rationale: `Empréstimo para ganho de minutos (${primaryNeed.reason})`,
                  involvesUser: false,
                });
              } else {
                const msg = loanRes.message.toLowerCase();
                if (msg.includes('saldo') || msg.includes('orçamento') || msg.includes('taxa')) {
                  loanDiag.priceOrBudget += 1;
                } else {
                  loanDiag.squadOrGoalkeeperConstraint += 1;
                }
              }
            } else {
              loanDiag.playerRefusal += 1;
            }
          }
        }
      }
    }

    const combinedDiag: AutonomousMarketDiagnostics = {
      sportingMismatch: transferDiag.sportingMismatch + loanDiag.sportingMismatch,
      insufficientInfo: transferDiag.insufficientInfo + loanDiag.insufficientInfo,
      unfavorablePotential: transferDiag.unfavorablePotential + loanDiag.unfavorablePotential,
      priceOrBudget: transferDiag.priceOrBudget + loanDiag.priceOrBudget,
      playerUnavailable: transferDiag.playerUnavailable + loanDiag.playerUnavailable,
      ownerRefusal: transferDiag.ownerRefusal + loanDiag.ownerRefusal,
      playerRefusal: transferDiag.playerRefusal + loanDiag.playerRefusal,
      squadOrGoalkeeperConstraint:
        transferDiag.squadOrGoalkeeperConstraint + loanDiag.squadOrGoalkeeperConstraint,
      wageConditions: transferDiag.wageConditions + loanDiag.wageConditions,
      transfersExecuted: transferDiag.executed,
      loansExecuted: loanDiag.executed,
      transferDiagnostics: transferDiag,
      loanDiagnostics: loanDiag,
    };
    options?.onDiagnostics?.(combinedDiag);

    working = {
      ...working,
      autonomousMarket: {
        ...working.autonomousMarket!,
        clubScoutKnowledge: nextClubScoutKnowledge,
      },
    };
  }

  // Rebuild lineups cleanly ONLY for AI clubs modified during this round
  if (modifiedLineupClubIds.size > 0) {
    const nextClubs = { ...working.clubs };
    for (const cid of modifiedLineupClubIds) {
      if (cid === working.userClubId) continue;
      const c = nextClubs[cid];
      if (!c) continue;
      const sq = (seniorByClub.get(cid) || [])
        .map((p) => working.players[p.id])
        .filter((p): p is Player => Boolean(p && p.clubId === cid && isSeniorSquadPlayer(p)));
      const { starterIds, benchIds } = autoPickBestLineup(sq, c.tactics.formation, working.currentRound, working.season);
      nextClubs[cid] = {
        ...c,
        tactics: {
          ...c.tactics,
          starterIds,
          benchIds,
        },
      };
    }
    working = { ...working, clubs: nextClubs };
  }

  // 9. Generate incoming offers & proactive agent pitches for the user club
  working = {
    ...working,
    autonomousMarket: {
      ...working.autonomousMarket!,
      incomingOffers: nextOffers,
      agentPitches: nextPitches,
      moves: nextMoves,
      clubStrategies: nextStrategies,
      pendingReplacements: nextReplacements,
      transferRequestedPlayerIds: nextTransferReqIds,
      processedMarketEventIds: Array.from(processedSet).slice(-MAX_PROCESSED_EVENTS),
      lastProcessedSeason: working.season,
      lastProcessedRound: completedRound,
    },
  };

  syncRoundFinancialCaches();
  const offerRes = generateIncomingOffersForUser(
    working,
    seniorByClub,
    nextStrategies,
    rng,
    winStatus.isOpen ? 1 : 0,
    roundWagesByClub,
    roundSnapshotsByClub,
  );
  const pitchRes = generateMarketAgentPitchesForUser(
    working,
    rng,
    winStatus.isOpen ? 2 : 1,
    roundSnapshotsByClub,
  );

  const combinedNews = [...newNews, ...offerRes.newNews, ...pitchRes.newNews].slice(0, 4);

  return {
    ...working,
    autonomousMarket: {
      ...working.autonomousMarket!,
      incomingOffers: offerRes.offers,
      clubOfferCooldowns: offerRes.cooldowns,
      agentPitches: pitchRes.pitches,
    },
    newsFeed:
      combinedNews.length > 0
        ? prependNewsArticles(working.newsFeed, combinedNews)
        : working.newsFeed,
  };
}

/**
 * Handles user response (accept / reject / counter) to an incoming transfer or loan offer
 * from an AI club for one of the user's players.
 */
export function respondToIncomingOffer(
  state: GameState,
  offerId: string,
  action: 'accept' | 'reject' | 'counter',
  counterTerms?: {
    upfrontFee: number;
    installmentsTotal: number;
    sellOnPct: number;
  },
): { state: GameState; ok: boolean; message: string } {
  let working = migrateNegotiationState(migrateAutonomousMarketState(state));
  const market = working.autonomousMarket!;
  const offer = market.incomingOffers.find((o) => o.id === offerId);
  if (!offer || (offer.status !== 'pendente' && offer.status !== 'contraproposta')) {
    return { state: working, ok: false, message: 'Esta proposta não está mais ativa.' };
  }

  const player = working.players[offer.playerId];
  const userClub = working.clubs[working.userClubId];
  const buyerClub = working.clubs[offer.buyingClubId];
  if (!player || !userClub || !buyerClub || player.clubId !== userClub.id || player.activeLoan) {
    return {
      state: {
        ...working,
        autonomousMarket: {
          ...market,
          incomingOffers: market.incomingOffers.map((o) =>
            o.id === offerId ? { ...o, status: 'expirada' } : o,
          ),
        },
      },
      ok: false,
      message: 'O jogador não está mais disponível para esta operação.',
    };
  }

  // Reject branch
  if (action === 'reject') {
    const withRel = adjustNegotiationRelationship(working, 'club', buyerClub.id, -2, {
      recentNote: `Proposta por ${player.name} recusada.`,
    });

    // If the player requested a transfer, rejecting an offer lowers morale & coach trust
    let nextPlayers = withRel.players;
    if (player.transferRequested) {
      const updatedP = recordPlayerMemory(
        { ...player, morale: clamp(player.morale - 6, 18, 99) },
        {
          id: `mem_rej_off_${offer.id}`,
          season: working.season,
          round: working.currentRound,
          kind: 'decisao',
          summary: `Ficou frustrado com a recusa do clube à proposta do ${buyerClub.shortName}.`,
          sentiment: 'negativo',
          impactWeight: 6,
        },
      );
      nextPlayers = { ...withRel.players, [player.id]: updatedP };
    }

    return {
      state: {
        ...withRel,
        players: nextPlayers,
        autonomousMarket: {
          ...market,
          incomingOffers: market.incomingOffers.map((o) =>
            o.id === offerId ? { ...o, status: 'recusada_clube' } : o,
          ),
        },
      },
      ok: true,
      message: `Proposta do ${buyerClub.shortName} por ${player.name} recusada.`,
    };
  }

  // Counter-offer branch (for permanent transfer offers)
  if (action === 'counter' && offer.kind === 'transferencia' && counterTerms) {
    const requestedUpfront = Math.max(0, Math.round(counterTerms.upfrontFee));
    const requestedInst = Math.max(0, Math.round(counterTerms.installmentsTotal));
    const requestedSellOn = clamp(Math.round(counterTerms.sellOnPct), 0, 25);
    const totalRequested = requestedUpfront + requestedInst;
    const effectiveRequested = totalRequested * (1 + Math.max(0, requestedSellOn - offer.sellOnPct) * 0.008);

    const canBuyerPay =
      requestedUpfront <= buyerClub.transferBudget * 0.92 &&
      requestedUpfront <= buyerClub.balance * 0.8 &&
      effectiveRequested <= offer.maxTotalValue * 1.04;

    if (canBuyerPay) {
      const updatedOffer: IncomingTransferOffer = {
        ...offer,
        upfrontFee: requestedUpfront,
        installmentsTotal: requestedInst,
        sellOnPct: requestedSellOn,
        counterCount: offer.counterCount + 1,
        status: 'contraproposta',
        lastCounterNote: `${buyerClub.shortName} aceitou sua contraproposta de ${formatMoney(totalRequested)}! Clique em Aceitar para concluir.`,
      };
      return {
        state: {
          ...working,
          autonomousMarket: {
            ...market,
            incomingOffers: market.incomingOffers.map((o) =>
              o.id === offerId ? updatedOffer : o,
            ),
          },
        },
        ok: true,
        message: `${buyerClub.shortName} topou sua contraproposta (${formatMoney(totalRequested)})!`,
      };
    }

    if (offer.counterCount === 0 && effectiveRequested <= offer.maxTotalValue * 1.24) {
      // Meet partway once
      const revisedTotal = roundNiceMoney(
        Math.min(offer.maxTotalValue, (offer.upfrontFee + offer.installmentsTotal + totalRequested) / 2),
      );
      const revisedUpfront = roundNiceMoney(Math.min(buyerClub.transferBudget * 0.85, revisedTotal * 0.68));
      const revisedInst = Math.max(0, roundNiceMoney(revisedTotal - revisedUpfront));
      const revisedOffer: IncomingTransferOffer = {
        ...offer,
        upfrontFee: revisedUpfront,
        installmentsTotal: revisedInst,
        sellOnPct: Math.min(15, requestedSellOn),
        counterCount: 1,
        status: 'contraproposta',
        lastCounterNote: `${buyerClub.shortName} melhorou a proposta para ${formatMoney(revisedUpfront + revisedInst)} como limite final.`,
      };
      return {
        state: {
          ...working,
          autonomousMarket: {
            ...market,
            incomingOffers: market.incomingOffers.map((o) =>
              o.id === offerId ? revisedOffer : o,
            ),
          },
        },
        ok: true,
        message: `${buyerClub.shortName} enviou contraproposta revisada de ${formatMoney(revisedUpfront + revisedInst)}.`,
      };
    }

    // Buyer walks away
    return {
      state: {
        ...working,
        autonomousMarket: {
          ...market,
          incomingOffers: market.incomingOffers.map((o) =>
            o.id === offerId
              ? {
                  ...o,
                  status: 'recusada_clube',
                  lastCounterNote: `${buyerClub.shortName} considerou a pedida fora do orçamento e encerrou a conversa.`,
                }
              : o,
          ),
        },
      },
      ok: false,
      message: `${buyerClub.shortName} recuou diante da contraproposta e desistiu da negociação.`,
    };
  }

  // Accept branch: First enforce open transfer window & squad safety floor
  const windowCheck = canExecuteMarketOperation(
    working,
    offer.kind === 'emprestimo' ? 'loan' : 'transfer',
  );
  if (!windowCheck.allowed) {
    return {
      state: working,
      ok: false,
      message:
        windowCheck.reason ||
        'A janela de transferências está fechada para operações entre clubes.',
    };
  }

  const userSeniors = Object.values(working.players).filter(
    (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p),
  );
  if (userSeniors.length <= MIN_PROFESSIONAL_SQUAD_SIZE) {
    return {
      state: working,
      ok: false,
      message: `Elenco no limite mínimo operacional (${MIN_PROFESSIONAL_SQUAD_SIZE} atletas). Contrate antes de liberar mais jogadores.`,
    };
  }
  const userReleaseCheck = canClubReleaseSeniorPlayer(
    userSeniors,
    player,
    working.currentRound,
    working.season,
  );
  if (!userReleaseCheck.allowed) {
    return {
      state: working,
      ok: false,
      message: `Não é possível liberar ${player.name}: o elenco ficaria com apenas ${userReleaseCheck.eligibleAfter} profissionais aptos a jogar (mínimo: 11).`,
    };
  }
  const userGkReleaseCheck = evaluateGoalkeeperProtectionAfterMove({
    currentSquad: userSeniors,
    outgoingPlayer: player,
    currentRound: working.currentRound,
    currentSeason: working.season,
    requirePreferredDepth: false,
  });
  if (!userGkReleaseCheck.allowed) {
    return {
      state: working,
      ok: false,
      message: `Não é possível liberar ${player.name}: o elenco ficaria sem goleiro profissional apto a jogar (mínimo: 1).`,
    };
  }

  // Player themselves evaluates the move!
  const buyerSeniors = Object.values(working.players).filter(
    (p) => p.clubId === buyerClub.id && isSeniorSquadPlayer(p),
  );
  const expectedStarter = buyerSeniors
    .filter((p) => positionToSector(p.position) === positionToSector(player.position))
    .every((p) => p.overall <= player.overall + 1);

  const playerDecision = evaluatePlayerTransferWillingness({
    state: working,
    player,
    destinationClub: buyerClub,
    offeredWage: offer.offeredWage,
    contractYears: offer.contractYears,
    expectedStarter,
    isLoan: offer.kind === 'emprestimo',
  });

  if (!playerDecision.willing) {
    const remembered = recordPlayerMemory(player, {
      id: `mem_refused_move_${offer.id}`,
      season: working.season,
      round: working.currentRound,
      kind: 'decisao',
      summary: `Recusou transferência ao ${buyerClub.shortName} mesmo com proposta aceita pelo clube.`,
      sentiment: 'neutro',
      impactWeight: 5,
    });
    const refusalNews = createBehavioralNewsArticle({
      id: `news_mkt_refused_${offer.id}`,
      season: working.season,
      round: working.currentRound,
      category: 'mercado',
      headline: `${player.name} recusa oferta do ${buyerClub.shortName} e fica no ${userClub.shortName}`,
      summary: playerDecision.reason,
      relatedClubId: userClub.id,
      relatedPlayerId: player.id,
      outlet: 'Portal Mercado FC',
    });
    return {
      state: {
        ...working,
        players: { ...working.players, [player.id]: remembered },
        autonomousMarket: {
          ...market,
          incomingOffers: market.incomingOffers.map((o) =>
            o.id === offerId
              ? { ...o, status: 'recusada_jogador', playerDecisionNote: playerDecision.reason }
              : o,
          ),
        },
        newsFeed: prependNewsArticles(working.newsFeed, [refusalNews]),
      },
      ok: false,
      message: playerDecision.reason,
    };
  }

  // Execute Loan agreement
  if (offer.kind === 'emprestimo' && offer.loanTerms) {
    const loanRes = executeLoanAgreement({
      state: working,
      playerId: player.id,
      targetClubId: buyerClub.id,
      terms: offer.loanTerms,
    });
    if (!loanRes.ok) {
      return { state: working, ok: false, message: loanRes.message };
    }
    let nextState = loanRes.state;
    nextState = recordUserMarketMove(nextState, {
      kind: 'emprestimo',
      player,
      fromClubId: userClub.id,
      fromClubName: userClub.name,
      toClubId: buyerClub.id,
      toClubName: buyerClub.name,
      agreedFee: offer.loanTerms.loanFee,
      wageWeekly: Math.round(player.wage * offer.loanTerms.wageSharePct),
      contractYears: offer.loanTerms.durationSeasons,
      loanType: offer.loanTerms.type,
      rationale: offer.rationale,
    });
    nextState = {
      ...nextState,
      autonomousMarket: {
        ...nextState.autonomousMarket!,
        incomingOffers: nextState.autonomousMarket!.incomingOffers.map((o) =>
          o.id === offerId
            ? { ...o, status: 'concluida', playerDecisionNote: playerDecision.reason }
            : o,
        ),
      },
    };
    return {
      state: nextState,
      ok: true,
      message: `${player.name} emprestado ao ${buyerClub.name}!`,
    };
  }

  // Execute Permanent Transfer (upfront via ecosystem + installments + sell-on clause!)
  const ecoRes = applyPermanentTransferWithEcosystem({
    state: working,
    playerId: player.id,
    buyingClubId: buyerClub.id,
    fee: offer.upfrontFee,
    newWage: offer.offeredWage,
    contractYears: offer.contractYears,
    rebuildSellerLineup: true,
    addToBuyerBenchIfRoom: true,
  });
  let nextState = ecoRes.state;

  // Settle any prior sell-on clause owed by the user's club
  nextState = settleSellOnClauseOnSale(nextState, player.id, offer.upfrontFee);

  const neg = nextState.negotiations!;
  const nextInstallments: TransferInstallmentSchedule[] = [...neg.installments];
  if (offer.installmentsTotal > 0) {
    const perSeason = Math.round(offer.installmentsTotal / Math.max(1, offer.installmentSeasons));
    nextInstallments.push({
      id: `inst_inc_${offer.id}`,
      playerId: player.id,
      playerName: player.name,
      fromClubId: buyerClub.id,
      toClubId: userClub.id,
      totalAmount: offer.installmentsTotal,
      remainingAmount: offer.installmentsTotal,
      perSeasonAmount: perSeason,
      seasonsRemaining: Math.max(1, offer.installmentSeasons),
      nextDueSeason: nextState.season + 1,
      createdSeason: nextState.season,
      createdRound: nextState.currentRound,
    });
  }

  const nextSellOns: SellOnClauseRecord[] = [...neg.sellOnClauses];
  if (offer.sellOnPct > 0) {
    nextSellOns.push({
      id: `sellon_inc_${offer.id}`,
      playerId: player.id,
      playerName: player.name,
      holdingClubId: buyerClub.id,
      beneficiaryClubId: userClub.id,
      beneficiaryClubName: userClub.name,
      percentage: offer.sellOnPct,
      createdSeason: nextState.season,
      active: true,
    });
  }

  // Clear transferRequested flag on moved player
  const movedPlayer = nextState.players[player.id];
  if (movedPlayer) {
    nextState = {
      ...nextState,
      players: {
        ...nextState.players,
        [player.id]: {
          ...movedPlayer,
          isTransferListed: false,
          transferRequested: false,
        },
      },
    };
  }

  // Update negotiations + club relation
  nextState = {
    ...nextState,
    negotiations: {
      ...neg,
      installments: nextInstallments,
      sellOnClauses: nextSellOns,
    },
  };
  nextState = adjustNegotiationRelationship(nextState, 'club', buyerClub.id, 5, {
    recentNote: `Transferência concluída de ${player.name}.`,
  });

  nextState = recordUserMarketMove(nextState, {
    kind: 'compra',
    player,
    fromClubId: userClub.id,
    fromClubName: userClub.name,
    toClubId: buyerClub.id,
    toClubName: buyerClub.name,
    agreedFee: offer.upfrontFee + offer.installmentsTotal,
    installmentsTotal: offer.installmentsTotal,
    sellOnPct: offer.sellOnPct,
    wageWeekly: offer.offeredWage,
    contractYears: offer.contractYears,
    rationale: offer.rationale,
  });

  const recordedSaleMoveId = nextState.autonomousMarket?.moves?.[0]?.id;
  const saleNews = {
    ...createBehavioralNewsArticle({
      id: `news_mkt_sold_${offer.id}`,
      season: nextState.season,
      round: nextState.currentRound,
      category: 'mercado',
      headline: `Venda oficial: ${userClub.shortName} negocia ${player.name} com o ${buyerClub.name} por ${formatMoney(offer.upfrontFee + offer.installmentsTotal)}`,
      summary: `Após aval do clube e do atleta, ${player.name} assinou por ${offer.contractYears} temporadas com o ${buyerClub.shortName}.${offer.sellOnPct > 0 ? ` O ${userClub.shortName} manteve ${offer.sellOnPct}% de futura venda.` : ''}`,
      relatedClubId: userClub.id,
      relatedPlayerId: player.id,
      outlet: 'Portal Mercado FC',
      isBreaking: offer.upfrontFee + offer.installmentsTotal >= 15_000_000,
    }),
    ...(recordedSaleMoveId ? { verifiedEventRef: recordedSaleMoveId } : {}),
  };

  nextState = {
    ...nextState,
    autonomousMarket: {
      ...nextState.autonomousMarket!,
      incomingOffers: nextState.autonomousMarket!.incomingOffers.map((o) =>
        o.id === offerId
          ? { ...o, status: 'concluida', playerDecisionNote: playerDecision.reason }
          : o.playerId === player.id && (o.status === 'pendente' || o.status === 'contraproposta')
            ? { ...o, status: 'expirada' }
            : o,
      ),
      transferRequestedPlayerIds: nextState.autonomousMarket!.transferRequestedPlayerIds.filter(
        (id) => id !== player.id,
      ),
    },
    newsFeed: prependNewsArticles(nextState.newsFeed, [saleNews]),
  };

  return {
    state: nextState,
    ok: true,
    message: `${player.name} vendido ao ${buyerClub.name} por ${formatMoney(offer.upfrontFee + offer.installmentsTotal)}!`,
  };
}

/**
 * Handles user response to a proactive agent pitch in the Market Hub.
 */
export function respondToMarketAgentPitch(
  state: GameState,
  pitchId: string,
  action: 'accept' | 'decline',
): {
  state: GameState;
  ok: boolean;
  message: string;
  openNegotiationPlayerId?: string;
  openConversationPlayerId?: string;
} {
  const working = migrateNegotiationState(migrateAutonomousMarketState(state));
  const market = working.autonomousMarket!;
  const pitch = market.agentPitches.find((p) => p.id === pitchId);
  if (!pitch || pitch.status !== 'pendente') {
    return { state: working, ok: false, message: 'Esta abordagem de empresário não está mais pendente.' };
  }

  const delta = action === 'accept' ? 4 : -2;
  const withAgentRel = adjustNegotiationRelationship(working, 'agent', pitch.agentId, delta, {
    recentNote:
      action === 'accept'
        ? `Atendeu contato de ${pitch.agentName} sobre ${pitch.playerName}.`
        : `Recusou sugestão de ${pitch.agentName} sobre ${pitch.playerName}.`,
  });

  const nextState: GameState = {
    ...withAgentRel,
    autonomousMarket: {
      ...market,
      agentPitches: market.agentPitches.map((p) =>
        p.id === pitchId ? { ...p, status: action === 'accept' ? 'aceita' : 'recusada' } : p,
      ),
    },
  };

  if (action === 'decline') {
    return {
      state: nextState,
      ok: true,
      message: `Sugestão de ${pitch.agentName} (${pitch.agencyName}) arquivada.`,
    };
  }

  if (pitch.kind === 'apresentar_atleta') {
    return {
      state: nextState,
      ok: true,
      message: `Abrindo negociação por ${pitch.playerName}...`,
      openNegotiationPlayerId: pitch.playerId,
    };
  }

  return {
    state: nextState,
    ok: true,
    message: `Abrindo conversa com ${pitch.playerName} no Gabinete...`,
    openConversationPlayerId: pitch.playerId,
  };
}

/**
 * Counts urgent pending market actions (incoming offers + agent pitches) for badges/Hub.
 */
export function countPendingMarketDecisions(state: GameState): number {
  const market = state.autonomousMarket;
  if (!market) return 0;
  const offers = market.incomingOffers.filter(
    (o) => o.status === 'pendente' || o.status === 'contraproposta',
  ).length;
  const pitches = market.agentPitches.filter((p) => p.status === 'pendente').length;
  return offers + pitches;
}

/**
 * Runs the seasonal opening-window autonomous market cycle using the exact same
 * strategies, valuation, willingness checks, and official executors
 * (applyPermanentTransferWithEcosystem and executeLoanAgreement) as the weekly market.
 */
export function runSeasonalAutonomousMarketCycle(state: GameState): GameState {
  const migrated = migrateNegotiationState(migrateAutonomousMarketState(state));
  const winStatus = getTransferWindowStatus(migrated.currentRound, migrated.totalRounds || 32);
  if (!winStatus.isOpen) {
    return migrated;
  }

  const aiClubCount = Object.keys(migrated.clubs).filter((cid) => cid !== migrated.userClubId).length;
  const seasonalPasses = 6;
  let working = migrated;

  for (let pass = 0; pass < seasonalPasses; pass++) {
    const passMarket = working.autonomousMarket!;
    const prepared: GameState = {
      ...working,
      autonomousMarket: {
        ...passMarket,
        lastProcessedSeason: working.season,
        lastProcessedRound: -1,
      },
    };
    working = advanceAutonomousMarketRound(prepared, 0, {
      clubsPerPass: aiClubCount,
      maxAiTransfers: 6,
      maxAiLoans: 4,
      maxFreeSignings: 2,
      passSeedOffset: pass + 1,
    });
  }

  return {
    ...working,
    autonomousMarket: {
      ...working.autonomousMarket!,
      lastProcessedSeason: working.season,
      lastProcessedRound: 0,
    },
  };
}

/**
 * Season transition cleanup + seasonal market cycle for the autonomous market
 * (preserves world move history & strategies).
 */
export function advanceAutonomousMarketSeason(
  state: GameState,
  _finishedSeason: number,
  nextSeason: number,
): GameState {
  const migrated = migrateAutonomousMarketState(state);
  const market = migrated.autonomousMarket!;

  const expiredOffers = market.incomingOffers.map((o) =>
    o.status === 'pendente' || o.status === 'contraproposta'
      ? { ...o, status: 'expirada' as const }
      : o,
  );
  const expiredPitches = market.agentPitches.map((p) =>
    p.status === 'pendente' ? { ...p, status: 'expirada' as const } : p,
  );

  const openingNews = createBehavioralNewsArticle({
    id: `news_mkt_win_open_s${nextSeason}_janela_1`,
    season: nextSeason,
    round: 1,
    category: 'mercado',
    headline: `Nova temporada, janela aberta! Mercado oficial liberado até a Semana 6`,
    summary: `Com a abertura da Temporada ${nextSeason}, a Janela 1 está aberta para contratações, vendas e empréstimos até a Semana 6.`,
    relatedClubId: migrated.userClubId,
    outlet: 'Portal Mercado FC',
  });

  const nextState: GameState = {
    ...migrated,
    autonomousMarket: {
      ...market,
      incomingOffers: expiredOffers.slice(0, MAX_INCOMING_OFFERS),
      agentPitches: expiredPitches.slice(0, MAX_AGENT_PITCHES),
      pendingReplacements: [],
      lastProcessedSeason: nextSeason,
      lastProcessedRound: 0,
      processedMarketEventIds: [
        ...market.processedMarketEventIds,
        `win_open_s${nextSeason}_janela_1`,
      ].slice(-MAX_PROCESSED_EVENTS),
    },
    newsFeed: prependNewsArticles(migrated.newsFeed, [openingNews]),
  };

  if (migrated.season !== nextSeason) {
    return nextState;
  }

  return runSeasonalAutonomousMarketCycle(nextState);
}
