import {
  calculateMarketValue,
  calculateWeeklyWage,
} from '../data/worldDatabase';
import {
  CareerTrajectoryState,
  Club,
  ClubFinancialSnapshot,
  ClubFormationStats,
  ClubManagementArchetype,
  ClubManagementProfile,
  EcosystemCompensationRules,
  FinancialRecord,
  FootballEcosystemState,
  FormationCompensationRecord,
  FormativeClubStint,
  FormativeOriginTier,
  GameState,
  HistoricalPlayerEntry,
  HistoricalTransferRecord,
  League,
  NewsArticle,
  Player,
  PlayerCareerMilestone,
  PlayerFormationRecord,
  PlayerOriginType,
  PlayerTransferEvent,
  RegionalTalentMemory,
  ScoutingRegion,
  SeasonAward,
  SeasonEcosystemChronicle,
  YouthCategoryId,
  YouthOriginSource,
} from '../types/game';
import { formatMoney } from '../utils/format';
import {
  clamp,
  createSeededRng,
  mapProfileToTacticalRole,
} from './playerIdentityEngine';
import {
  autoPickBestLineup,
  canClubReleaseSeniorPlayer,
} from './tacticsEngine';
import {
  DEFAULT_WORLD_SEED,
  inferClubRegion,
  isPlayerActive,
  isPlayerRetired,
  isSeniorSquadPlayer,
  isYouthAcademyPlayer,
} from './worldPopulationEngine';
import {
  getEligibleLoanDestinations,
  type EligibleLoanDestination,
} from './loanEligibility';
import {
  evaluateGoalkeeperProtectionAfterMove,
  MAX_AI_SQUAD_FOR_BUY,
  MAX_AI_SQUAD_FOR_LOAN_RECEIVER,
  MAX_PROFESSIONAL_SQUAD_FOR_LOAN,
  MIN_PROFESSIONAL_SQUAD_SIZE,
  PREFERRED_MIN_GOALKEEPERS,
} from './squadMinimumRule';

export const ECOSYSTEM_VERSION = 1;

/**
 * Deterministic club management profile derived from club identity, structure, and worldSeed.
 * Produces authentic differentiation across the 92 clubs (prudent, aggressive, developer/seller,
 * opportunistic, and disorganized administrations) without altering legacy save schemas.
 */
export function getClubManagementProfile(
  club: Club,
  worldSeed: number = DEFAULT_WORLD_SEED,
): ClubManagementProfile {
  const rng = createSeededRng(`club_mgmt_profile_${worldSeed}_${club.id}`);
  const roll = rng();

  let archetype: ClubManagementArchetype;
  if (club.reputation >= 84) {
    if (roll < 0.36) archetype = 'ambiciosa_agressiva';
    else if (roll < 0.68) archetype = 'gestao_disciplinada';
    else if (roll < 0.84) archetype = 'formadora_vendedora';
    else if (roll < 0.94) archetype = 'oportunista_mercado';
    else archetype = 'desorganizada';
  } else if (club.facilities.youth >= 4 && club.reputation <= 79) {
    if (roll < 0.44) archetype = 'formadora_vendedora';
    else if (roll < 0.72) archetype = 'gestao_disciplinada';
    else if (roll < 0.86) archetype = 'oportunista_mercado';
    else if (roll < 0.94) archetype = 'ambiciosa_agressiva';
    else archetype = 'desorganizada';
  } else if (club.reputation <= 66) {
    if (roll < 0.30) archetype = 'gestao_disciplinada';
    else if (roll < 0.56) archetype = 'formadora_vendedora';
    else if (roll < 0.78) archetype = 'oportunista_mercado';
    else if (roll < 0.88) archetype = 'ambiciosa_agressiva';
    else archetype = 'desorganizada';
  } else {
    if (roll < 0.28) archetype = 'gestao_disciplinada';
    else if (roll < 0.50) archetype = 'ambiciosa_agressiva';
    else if (roll < 0.70) archetype = 'formadora_vendedora';
    else if (roll < 0.86) archetype = 'oportunista_mercado';
    else archetype = 'desorganizada';
  }

  const jitter = (rng() - 0.5) * 0.08;
  switch (archetype) {
    case 'gestao_disciplinada':
      return {
        archetype,
        wageDiscipline: clamp(0.84 + jitter, 0.78, 0.92),
        spendingAppetite: clamp(0.82 + jitter, 0.72, 0.94),
        youthFocus: clamp(1.08 + jitter, 0.96, 1.2),
        riskTolerance: clamp(0.68 + jitter, 0.58, 0.78),
        valuationDiscipline: clamp(0.95 + jitter * 0.5, 0.9, 1.0),
      };
    case 'ambiciosa_agressiva':
      return {
        archetype,
        wageDiscipline: clamp(1.10 + jitter, 1.02, 1.18),
        spendingAppetite: clamp(1.22 + jitter, 1.1, 1.3),
        youthFocus: clamp(0.78 + jitter, 0.66, 0.9),
        riskTolerance: clamp(1.24 + jitter, 1.12, 1.35),
        valuationDiscipline: clamp(1.10 + jitter * 0.5, 1.04, 1.16),
      };
    case 'formadora_vendedora':
      return {
        archetype,
        wageDiscipline: clamp(0.86 + jitter, 0.78, 0.94),
        spendingAppetite: clamp(0.88 + jitter, 0.76, 0.98),
        youthFocus: clamp(1.28 + jitter, 1.16, 1.35),
        riskTolerance: clamp(0.78 + jitter, 0.68, 0.88),
        valuationDiscipline: clamp(0.94 + jitter * 0.5, 0.88, 1.0),
      };
    case 'oportunista_mercado':
      return {
        archetype,
        wageDiscipline: clamp(0.95 + jitter, 0.88, 1.04),
        spendingAppetite: clamp(0.96 + jitter, 0.85, 1.08),
        youthFocus: clamp(0.98 + jitter, 0.86, 1.1),
        riskTolerance: clamp(0.95 + jitter, 0.85, 1.08),
        valuationDiscipline: clamp(0.92 + jitter * 0.5, 0.86, 0.98),
      };
    case 'desorganizada':
      return {
        archetype,
        wageDiscipline: clamp(1.14 + jitter, 1.06, 1.22),
        spendingAppetite: clamp(1.08 + jitter, 0.95, 1.24),
        youthFocus: clamp(0.74 + jitter, 0.65, 0.86),
        riskTolerance: clamp(1.28 + jitter, 1.16, 1.38),
        valuationDiscipline: clamp(1.12 + jitter * 0.5, 1.05, 1.18),
      };
  }
}

export const DEFAULT_ECOSYSTEM_RULES: EcosystemCompensationRules = {
  solidarityPoolPct: 0.05,
  domesticSolidarityMultiplier: 0.85,
  internationalSolidarityMultiplier: 1.15,
  maxSolidarityPct: 0.065,
  minFeeForSolidarity: 250_000,
  trainingCompEnabled: true,
  trainingCompMaxAge: 23,
};

export const CAREER_TRAJECTORY_LABELS: Record<CareerTrajectoryState, string> = {
  base: 'Em Formação',
  ascensao: 'Em Ascensão',
  consolidado: 'Consolidado',
  auge: 'No Auge',
  oscilacao: 'Em Oscilação',
  recuperacao: 'Em Recuperação',
  declinio: 'Declínio Natural',
  aposentado: 'Carreira Encerrada',
};

export const ORIGIN_TIER_LABELS: Record<FormativeOriginTier, string> = {
  projeto_local: 'Projeto Social / Peneira',
  clube_pequeno: 'Clube Formador Regional',
  clube_medio: 'Clube Intermediário',
  clube_grande: 'Academia de Elite',
};

const MAX_COMPENSATION_LEDGER = 260;
const MAX_HALL_OF_FAME = 120;
const MAX_TRANSFER_RECORDS = 40;
const MAX_HIGHLIGHTS = 80;
const MAX_CHRONICLES = 60;
const MAX_PLAYER_MILESTONES = 18;
const MAX_PLAYER_TRANSFERS = 16;

function roundMoney(amount: number): number {
  return Math.max(0, Math.round(amount / 1_000) * 1_000);
}

/**
 * Fast, pure 32-bit deterministic noise in [-1, 1] with zero heap allocations.
 */
function deterministicUnitSigned(seed: number, season: number, id: string): number {
  let h = (2166136261 ^ seed ^ (season * 16777619)) >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return ((h % 10001) / 5000) - 1;
}

export function makeCityMemoryKey(cityName: string, country: string): string {
  const c = cityName.trim().toLowerCase() || 'cidade';
  const k = country.trim().toLowerCase() || 'brasil';
  return `${c}|${k}`;
}

export function classifyClubOriginTier(
  club: Club | null | undefined,
  source?: YouthOriginSource | PlayerOriginType,
): FormativeOriginTier {
  if (
    !club &&
    (source === 'community_project' ||
      source === 'open_trial' ||
      source === 'regional_capture' ||
      source === 'regional_emergence')
  ) {
    return 'projeto_local';
  }
  if (!club) {
    return 'clube_pequeno';
  }
  if (source === 'community_project' || source === 'open_trial') {
    if (club.reputation < 66) return 'projeto_local';
  }
  if (club.reputation < 66) return 'clube_pequeno';
  if (club.reputation < 78) return 'clube_medio';
  return 'clube_grande';
}

function getAgeFactorForStint(startAge: number, endAge: number): number {
  const midAge = (startAge + endAge) / 2;
  if (midAge <= 15) return 0.55;
  if (midAge <= 18.5) return 1.0;
  if (midAge <= 20.5) return 0.9;
  return 0.6;
}

export function recomputeFormativeWeights(stints: FormativeClubStint[]): FormativeClubStint[] {
  if (stints.length === 0) return [];
  const rawWeights = stints.map((stint) => {
    const ageFactor = getAgeFactorForStint(stint.startAge, stint.endAge);
    const durationFactor = Math.max(0.5, stint.seasonsCount);
    const evolutionFactor =
      1 +
      clamp(stint.ovrGain, 0, 16) * 0.045 +
      clamp((stint.trainingQuality - 50) / 250, -0.08, 0.16);
    return Math.max(0.1, ageFactor * durationFactor * evolutionFactor);
  });

  const totalRaw = rawWeights.reduce((sum, w) => sum + w, 0) || 1;
  const normalized = stints.map((stint, idx) => ({
    ...stint,
    contributionWeight: Number((rawWeights[idx] / totalRaw).toFixed(4)),
  }));

  // Exact sum preservation (adjust residual on strongest stint)
  let sumWeight = normalized.reduce((s, st) => s + st.contributionWeight, 0);
  if (Math.abs(1 - sumWeight) > 0.0001 && normalized.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < normalized.length; i++) {
      if (normalized[i].contributionWeight > normalized[bestIdx].contributionWeight) {
        bestIdx = i;
      }
    }
    normalized[bestIdx] = {
      ...normalized[bestIdx],
      contributionWeight: Number(
        clamp(normalized[bestIdx].contributionWeight + (1 - sumWeight), 0.01, 1).toFixed(4),
      ),
    };
    sumWeight = normalized.reduce((s, st) => s + st.contributionWeight, 0);
    if (sumWeight > 0 && Math.abs(1 - sumWeight) > 0.001) {
      normalized[bestIdx].contributionWeight = Number(
        (normalized[bestIdx].contributionWeight / sumWeight).toFixed(4),
      );
    }
  }

  return normalized;
}

export function appendCareerMilestone(
  existing: PlayerCareerMilestone[] | undefined,
  milestone: PlayerCareerMilestone,
): PlayerCareerMilestone[] {
  const list = existing ? [...existing] : [];
  if (list.some((m) => m.id === milestone.id)) return list;
  list.push(milestone);
  if (list.length > MAX_PLAYER_MILESTONES) {
    return list.slice(list.length - MAX_PLAYER_MILESTONES);
  }
  return list;
}

export function appendTransferEvent(
  existing: PlayerTransferEvent[] | undefined,
  event: PlayerTransferEvent,
): PlayerTransferEvent[] {
  const list = existing ? [...existing] : [];
  if (list.some((e) => e.id === event.id)) return list;
  list.push(event);
  if (list.length > MAX_PLAYER_TRANSFERS) {
    return list.slice(list.length - MAX_PLAYER_TRANSFERS);
  }
  return list;
}

export function ensurePlayerFormationRecord(
  player: Player,
  clubs: Record<string, Club>,
  currentSeason: number,
): PlayerFormationRecord {
  const existing = player.formationRecord;
  const originClub = player.clubId ? clubs[player.clubId] : undefined;

  if (existing && existing.formativeStints.length > 0) {
    return existing;
  }

  const inferredCity =
    existing?.originCity ||
    player.originCity ||
    originClub?.city ||
    (player.nationality === 'Brasil' ? 'Interior do Brasil' : player.nationality);
  const inferredProject =
    existing?.originProjectOrClub ||
    player.originClubOrProject ||
    (originClub ? `Base do ${originClub.name}` : `Projeto Regional (${inferredCity})`);
  const inferredSource =
    existing?.originSource ||
    player.youthOriginSource ||
    player.originType ||
    (player.isHomegrown ? 'club_academy' : 'initial_world');

  // Reconstruct coherent formative stints from youthDevelopmentHistory or club ownership
  const stintMap = new Map<string, FormativeClubStint>();

  if (player.youthDevelopmentHistory && player.youthDevelopmentHistory.length > 0) {
    const clubByName = new Map<string, Club>();
    for (const c of Object.values(clubs)) {
      clubByName.set(c.name, c);
    }
    const trendGainMap: Record<string, number> = {
      surpresa: 4,
      acelerada: 3,
      constante: 2,
      lenta: 1,
      estagnada: 0,
    };

    for (const h of player.youthDevelopmentHistory) {
      const stintClub = clubByName.get(h.clubName);
      const stintClubId = stintClub?.id || originClub?.id || `club_${h.clubName}`;
      const trainingQuality = stintClub
        ? clamp(45 + stintClub.facilities.youth * 9 + stintClub.reputation * 0.15, 35, 96)
        : 55;
      const estAge = clamp(player.age - Math.max(0, currentSeason - h.season), 13, 23);
      const estGain = trendGainMap[h.trend] ?? 2;
      const prev = stintMap.get(stintClubId);
      if (!prev) {
        stintMap.set(stintClubId, {
          clubId: stintClubId,
          clubName: h.clubName || stintClub?.name || 'Clube Formador',
          categories: [h.category],
          startSeason: h.season,
          endSeason: h.season,
          startAge: estAge,
          endAge: estAge,
          seasonsCount: 1,
          ovrGain: estGain,
          trainingQuality,
          contributionWeight: 1,
        });
      } else {
        stintMap.set(stintClubId, {
          ...prev,
          categories: prev.categories.includes(h.category)
            ? prev.categories
            : [...prev.categories, h.category],
          startSeason: Math.min(prev.startSeason, h.season),
          endSeason: Math.max(prev.endSeason, h.season),
          startAge: Math.min(prev.startAge, estAge),
          endAge: Math.max(prev.endAge, estAge),
          seasonsCount: prev.seasonsCount + 1,
          ovrGain: prev.ovrGain + estGain,
          trainingQuality: Math.round((prev.trainingQuality + trainingQuality) / 2),
        });
      }
    }
  }

  // Fallback for initial world players or promoted pros without detailed youth history
  if (stintMap.size === 0 && originClub) {
    const startAge = clamp(player.age - 3, 14, 18);
    const endAge = clamp(Math.min(21, player.age), startAge, 21);
    const estSeasons =
      player.squadLevel === 'youth'
        ? Math.max(1, player.age - 14)
        : clamp(21 - startAge, 2, 5);
    const trainingQuality = clamp(
      45 + originClub.facilities.youth * 9 + originClub.reputation * 0.15,
      38,
      96,
    );
    const cat: YouthCategoryId =
      player.youthCategory ||
      (endAge <= 15 ? 'sub15' : endAge <= 17 ? 'sub17' : endAge <= 18 ? 'sub18' : 'sub20');
    stintMap.set(originClub.id, {
      clubId: originClub.id,
      clubName: originClub.name,
      categories: [cat],
      startSeason: Math.max(1, currentSeason - estSeasons + 1),
      endSeason: currentSeason,
      startAge,
      endAge,
      seasonsCount: estSeasons,
      ovrGain: clamp(Math.round(estSeasons * 2.2), 2, 12),
      trainingQuality,
      contributionWeight: 1,
    });
  }

  const firstStintClub =
    stintMap.size > 0
      ? clubs[Array.from(stintMap.keys())[0]] || originClub
      : originClub;
  const originTier =
    existing?.originTier || classifyClubOriginTier(firstStintClub, inferredSource);

  const stints = recomputeFormativeWeights(Array.from(stintMap.values()));

  return {
    originCity: inferredCity,
    originRegion: existing?.originRegion || player.region,
    originProjectOrClub: inferredProject,
    originSource: inferredSource,
    originTier,
    formativeStints: stints,
    promotedFromClubId:
      existing?.promotedFromClubId ||
      (player.promotedSeason && originClub ? originClub.id : undefined),
    promotedFromClubName:
      existing?.promotedFromClubName ||
      (player.promotedSeason && originClub ? originClub.name : undefined),
  };
}

export function recordFormativeSeasonForPlayer(
  player: Player,
  club: Club,
  category: YouthCategoryId,
  season: number,
  ovrDelta: number,
  clubs: Record<string, Club>,
): PlayerFormationRecord {
  const baseRecord: PlayerFormationRecord =
    !player.formationRecord &&
    (!player.youthDevelopmentHistory || player.youthDevelopmentHistory.length === 0)
      ? {
          originCity: player.originCity || club.city,
          originRegion: player.region,
          originProjectOrClub: player.originClubOrProject || `Base do ${club.name}`,
          originSource: player.youthOriginSource || player.originType || 'club_academy',
          originTier: classifyClubOriginTier(club, player.youthOriginSource || player.originType),
          formativeStints: [],
        }
      : ensurePlayerFormationRecord(player, clubs, season);
  const trainingQuality = clamp(
    45 + club.facilities.youth * 9 + club.reputation * 0.15,
    38,
    96,
  );
  const nextStints = baseRecord.formativeStints.map((s) => ({ ...s }));
  const idx = nextStints.findIndex((s) => s.clubId === club.id);

  if (idx >= 0) {
    const prev = nextStints[idx];
    const cats = prev.categories.includes(category)
      ? prev.categories
      : [...prev.categories, category];
    const alreadyCountedThisSeason = prev.endSeason >= season;
    nextStints[idx] = {
      ...prev,
      clubName: club.name,
      categories: cats,
      startSeason: Math.min(prev.startSeason, season),
      endSeason: Math.max(prev.endSeason, season),
      startAge: Math.min(prev.startAge, player.age),
      endAge: Math.max(prev.endAge, player.age),
      seasonsCount: alreadyCountedThisSeason ? prev.seasonsCount : prev.seasonsCount + 1,
      ovrGain: prev.ovrGain + Math.max(0, ovrDelta),
      trainingQuality: Math.round((prev.trainingQuality + trainingQuality) / 2),
    };
  } else {
    nextStints.push({
      clubId: club.id,
      clubName: club.name,
      categories: [category],
      startSeason: season,
      endSeason: season,
      startAge: player.age,
      endAge: player.age,
      seasonsCount: 1,
      ovrGain: Math.max(0, ovrDelta),
      trainingQuality,
      contributionWeight: 0,
    });
  }

  if (nextStints.length === 1) {
    nextStints[0] = { ...nextStints[0], contributionWeight: 1 };
    return {
      ...baseRecord,
      formativeStints: nextStints,
    };
  }

  return {
    ...baseRecord,
    formativeStints: recomputeFormativeWeights(nextStints),
  };
}

export interface SolidarityRecipientShare {
  clubId: string;
  clubName: string;
  weight: number;
  amount: number;
  mechanism: 'solidariedade' | 'formacao';
}

export interface SolidarityPreviewResult {
  isInternational: boolean;
  effectiveRate: number;
  totalCompensation: number;
  sellerNet: number;
  shares: SolidarityRecipientShare[];
}

export function previewSolidarityDistribution(
  player: Player,
  sellingClub: Club | null,
  buyingClub: Club,
  fee: number,
  rules: EcosystemCompensationRules = DEFAULT_ECOSYSTEM_RULES,
  clubs: Record<string, Club> = {},
): SolidarityPreviewResult {
  const formation = player.formationRecord;
  const stints = formation?.formativeStints || [];

  const isInternational = Boolean(
    sellingClub
      ? sellingClub.country !== buyingClub.country
      : stints.some((s) => clubs[s.clubId] && clubs[s.clubId].country !== buyingClub.country),
  );

  // Free / nominal transfer of young player with formative clubs -> training compensation
  if (fee <= 0 && rules.trainingCompEnabled && player.age <= rules.trainingCompMaxAge) {
    const eligible = stints.filter(
      (s) => s.clubId !== buyingClub.id && s.clubId !== sellingClub?.id && clubs[s.clubId],
    );
    if (eligible.length === 0) {
      return {
        isInternational,
        effectiveRate: 0,
        totalCompensation: 0,
        sellerNet: 0,
        shares: [],
      };
    }

    const repScale = Math.pow(clamp(buyingClub.reputation, 50, 95) / 62, 2.2);
    const rawPool = roundMoney(75_000 * repScale);
    const maxAffordable = Math.max(0, Math.floor(Math.max(0, buyingClub.balance) * 0.05));
    const pool = Math.min(rawPool, maxAffordable);
    if (pool < 10_000) {
      return {
        isInternational,
        effectiveRate: 0,
        totalCompensation: 0,
        sellerNet: 0,
        shares: [],
      };
    }

    const totalWeight = eligible.reduce((s, st) => s + st.contributionWeight, 0) || 1;
    const shares: SolidarityRecipientShare[] = [];
    for (const st of eligible) {
      const sharePct = st.contributionWeight / totalWeight;
      const amt = Math.round((pool * sharePct) / 1_000) * 1_000;
      if (amt >= 5_000) {
        shares.push({
          clubId: st.clubId,
          clubName: clubs[st.clubId]?.name || st.clubName,
          weight: st.contributionWeight,
          amount: amt,
          mechanism: 'formacao',
        });
      }
    }
    const totalCompensation = shares.reduce((s, x) => s + x.amount, 0);
    return {
      isInternational,
      effectiveRate: 0,
      totalCompensation,
      sellerNet: 0,
      shares,
    };
  }

  if (fee < rules.minFeeForSolidarity || stints.length === 0) {
    return {
      isInternational,
      effectiveRate: 0,
      totalCompensation: 0,
      sellerNet: fee,
      shares: [],
    };
  }

  const multiplier = isInternational
    ? rules.internationalSolidarityMultiplier
    : rules.domesticSolidarityMultiplier;
  const effectiveRate = clamp(
    rules.solidarityPoolPct * multiplier,
    0,
    rules.maxSolidarityPct,
  );

  // Eligible third-party formative clubs (cannot pay solidarity back to buyer or directly from seller to itself)
  const eligible = stints.filter(
    (s) => s.clubId !== buyingClub.id && s.clubId !== sellingClub?.id && clubs[s.clubId],
  );
  if (eligible.length === 0) {
    return {
      isInternational,
      effectiveRate,
      totalCompensation: 0,
      sellerNet: fee,
      shares: [],
    };
  }

  const shares: SolidarityRecipientShare[] = [];
  const cap = Math.floor(fee * Math.min(0.2, rules.maxSolidarityPct));

  let accumulated = 0;
  for (const st of eligible) {
    const rawAmount = Math.round((fee * effectiveRate * st.contributionWeight) / 1_000) * 1_000;
    const clampedAmt = Math.min(rawAmount, cap - accumulated);
    if (clampedAmt >= 5_000) {
      shares.push({
        clubId: st.clubId,
        clubName: clubs[st.clubId]?.name || st.clubName,
        weight: st.contributionWeight,
        amount: clampedAmt,
        mechanism: 'solidariedade',
      });
      accumulated += clampedAmt;
    }
  }

  return {
    isInternational,
    effectiveRate,
    totalCompensation: accumulated,
    sellerNet: Math.max(0, fee - accumulated),
    shares,
  };
}

/**
 * Multi-factor market valuation integrating age, performance, experience, reputation,
 * uncertain potential signal, role/position, contract duration, multi-club interest,
 * and modest formative pedigree without exposing hidden potential or creating inflation.
 */
export function computeEcosystemMarketValue(params: {
  player: Player;
  club: Club | null;
  leagueTier: number;
  season: number;
  worldSeed: number;
  interestCount?: number;
  clubFormationReputation?: number;
  /** When true, omits true hidden `player.potential` from valuation (buyer-safe perspective). */
  hideHiddenPotential?: boolean;
  /** Optional scouted overall estimate used instead of exact hidden `player.overall`. */
  observedOverall?: number;
}): number {
  const { player, club, leagueTier, season, worldSeed, hideHiddenPotential } = params;
  if (isPlayerRetired(player)) return 0;

  const anchorOverall = params.observedOverall ?? player.overall;
  const baseAnchor = calculateMarketValue(anchorOverall, anchorOverall, player.age);

  // Youth upside premium decays quickly if prospect turns 22+ without high current overall.
  // Buyer-safe mode strictly avoids reading hidden `player.potential`.
  let upsideFactor = 1.0;
  if (!hideHiddenPotential) {
    const potentialGap = Math.max(0, player.potential - anchorOverall);
    const noiseUnit = deterministicUnitSigned(worldSeed, season, player.id);
    const exposureTrust = clamp((player.careerHistory.length + 1) / 6, 0.25, 1.0);
    const uncertaintyMultiplier = 1 + noiseUnit * (0.26 - exposureTrust * 0.14);
    const estimatedUpside = clamp(potentialGap * uncertaintyMultiplier, 0, 18);
    const upsideAgeGate =
      player.age <= 19 ? 1.0 : player.age <= 21 ? 0.72 : player.age <= 23 ? 0.36 : 0.08;
    upsideFactor = 1 + estimatedUpside * 0.022 * upsideAgeGate;
  } else if (player.age <= 21) {
    // Observable youth form signal only (no access to hidden potential)
    const obsRating =
      player.seasonStats.ratingCount > 0
        ? player.seasonStats.ratingSum / player.seasonStats.ratingCount
        : player.form.length > 0
          ? player.form.reduce((s, r) => s + r, 0) / player.form.length
          : 6.5;
    if (obsRating >= 6.9) {
      upsideFactor = clamp(1 + (obsRating - 6.7) * 0.09, 1.0, 1.08);
    }
  }

  // Age curve multiplier
  let ageFactor: number;
  if (player.age <= 18) ageFactor = 1.08;
  else if (player.age <= 22) ageFactor = 1.15;
  else if (player.age <= 26) ageFactor = 1.1;
  else if (player.age <= 28) ageFactor = 0.98;
  else if (player.age <= 31) ageFactor = 0.76;
  else if (player.age <= 34) ageFactor = 0.5;
  else ageFactor = 0.32;

  // Recent performance & career experience
  const avgForm =
    player.form.length > 0
      ? player.form.reduce((s, r) => s + r, 0) / player.form.length
      : 6.5;
  const seasonAvgRating =
    player.seasonStats.ratingCount > 0
      ? player.seasonStats.ratingSum / player.seasonStats.ratingCount
      : avgForm;
  const performanceFactor = clamp(0.84 + (seasonAvgRating - 6.3) * 0.16, 0.76, 1.28);

  const careerMatches = player.careerHistory.reduce((s, h) => s + h.matches, 0);
  const careerGoals = player.careerHistory.reduce((s, h) => s + h.goals, 0);
  const experienceFactor = clamp(
    0.94 + Math.min(0.14, careerMatches / 1600) + Math.min(0.08, careerGoals / 700),
    0.92,
    1.2,
  );

  // Club & competitive league exposure + titles
  const tierFactor = leagueTier === 1 ? 1.1 : leagueTier === 2 ? 0.96 : leagueTier === 3 ? 0.85 : 0.76;
  const repFactor = club ? clamp(0.82 + (club.reputation - 55) * 0.0085, 0.78, 1.24) : 0.84;
  const titlesFactor = 1 + Math.min(0.12, (player.titlesWon ?? 0) * 0.025);

  // Position & contract & competitive market demand
  const posFactor =
    player.position === 'ATA'
      ? 1.14
      : player.position === 'MEI' || player.position === 'PD' || player.position === 'PE'
        ? 1.09
        : player.position === 'GOL'
          ? 0.9
          : 1.0;

  const contractFactor =
    !player.clubId
      ? 0.84
      : player.contractYears <= 1
        ? 0.78
        : player.contractYears === 2
          ? 0.93
          : player.contractYears >= 4
            ? 1.06
            : 1.0;

  const interestCount = params.interestCount ?? player.marketInterestClubIds?.length ?? 0;
  const interestFactor =
    interestCount >= 3 ? 1.16 : interestCount === 2 ? 1.09 : interestCount === 1 ? 1.04 : 0.98;

  // Modest formative pedigree bonus: contributes slightly, NEVER dominates ability & performance
  const formRep = params.clubFormationReputation ?? 60;
  const pedigreeFactor = player.formationRecord
    ? clamp(0.98 + (formRep - 55) * 0.0014, 0.97, 1.05)
    : 1.0;

  const raw =
    baseAnchor *
    upsideFactor *
    ageFactor *
    performanceFactor *
    experienceFactor *
    tierFactor *
    repFactor *
    titlesFactor *
    posFactor *
    contractFactor *
    interestFactor *
    pedigreeFactor;

  return clamp(Math.round(raw / 50_000) * 50_000, 120_000, 440_000_000);
}

function createEmptyClubFormationStats(club: Club, season: number): ClubFormationStats {
  const baseRep = clamp(
    Math.round(club.reputation * 0.58 + club.facilities.youth * 6.5),
    24,
    92,
  );
  return {
    clubId: club.id,
    formativeReputation: baseRep,
    reputationHistory: [{ season, reputation: baseRep }],
    totalSolidarityEarned: 0,
    totalTrainingCompEarned: 0,
    totalAcademySalesRevenue: 0,
    totalTransferSalesRevenue: 0,
    graduatesPromoted: 0,
    graduatesSold: 0,
    topRevealedPlayerIds: [],
    recentSales: [],
  };
}

function upsertRegionalMemory(
  regionalMemory: Record<string, RegionalTalentMemory>,
  cityName: string,
  country: string,
  region: ScoutingRegion,
  update: {
    projectOrClub?: string;
    revealedProDelta?: number;
    topTierProDelta?: number;
    solidarityDelta?: number;
    notablePlayer?: {
      playerId: string;
      playerName: string;
      clubName: string;
      peakOverall: number;
      season: number;
    };
  },
): void {
  const key = makeCityMemoryKey(cityName, country);
  const prev: RegionalTalentMemory = regionalMemory[key] || {
    key,
    cityName: cityName.trim() || 'Cidade Formadora',
    country: country.trim() || 'Brasil',
    region,
    reputationScore: 32,
    revealedProCount: 0,
    topTierProCount: 0,
    totalSolidarityGenerated: 0,
    projectsReputation: {},
    notablePlayers: [],
  };

  const projects = { ...prev.projectsReputation };
  if (update.projectOrClub) {
    const cur = projects[update.projectOrClub] ?? 35;
    projects[update.projectOrClub] = clamp(
      cur + (update.revealedProDelta ? 3 : 1) + (update.topTierProDelta ? 3 : 0),
      20,
      98,
    );
  }

  let notable = prev.notablePlayers;
  if (update.notablePlayer) {
    const incoming = update.notablePlayer;
    const without = prev.notablePlayers.filter((n) => n.playerId !== incoming.playerId);
    notable = [...without, incoming]
      .sort((a, b) => b.peakOverall - a.peakOverall || b.season - a.season)
      .slice(0, 6);
  }

  const nextRevealed = prev.revealedProCount + (update.revealedProDelta || 0);
  const nextTopTier = prev.topTierProCount + (update.topTierProDelta || 0);
  const nextSolidarity = prev.totalSolidarityGenerated + (update.solidarityDelta || 0);

  const scoreBoost =
    (update.revealedProDelta ? 2.2 : 0) +
    (update.topTierProDelta ? 3.0 : 0) +
    (update.solidarityDelta ? Math.min(2.0, update.solidarityDelta / 250_000) : 0);

  regionalMemory[key] = {
    ...prev,
    revealedProCount: nextRevealed,
    topTierProCount: nextTopTier,
    totalSolidarityGenerated: nextSolidarity,
    reputationScore: clamp(Math.round(prev.reputationScore + scoreBoost), 15, 99),
    projectsReputation: projects,
    notablePlayers: notable,
  };
}

function createInitialEcosystemState(
  clubs: Record<string, Club>,
  players: Record<string, Player>,
  leagues: League[],
  season: number,
): FootballEcosystemState {
  const clubFormationStats: Record<string, ClubFormationStats> = {};
  const regionalMemory: Record<string, RegionalTalentMemory> = {};

  for (const club of Object.values(clubs)) {
    clubFormationStats[club.id] = createEmptyClubFormationStats(club, season);
    const region = inferClubRegion(club);
    const cityKey = makeCityMemoryKey(club.city, club.country);
    if (!regionalMemory[cityKey]) {
      regionalMemory[cityKey] = {
        key: cityKey,
        cityName: club.city,
        country: club.country,
        region,
        reputationScore: clamp(Math.round(club.reputation * 0.55 + 10), 20, 88),
        revealedProCount: 0,
        topTierProCount: 0,
        totalSolidarityGenerated: 0,
        projectsReputation: {
          [`Base do ${club.name}`]: clamp(Math.round(club.reputation * 0.6), 25, 92),
        },
        notablePlayers: [],
      };
    }
  }

  const leagueById: Record<string, League> = {};
  for (const lg of leagues) leagueById[lg.id] = lg;

  for (const p of Object.values(players)) {
    if (!isSeniorSquadPlayer(p) || !p.clubId || !clubs[p.clubId]) continue;
    const club = clubs[p.clubId];
    const city = p.formationRecord?.originCity || p.originCity || club.city;
    const isTierOne = leagueById[club.leagueId]?.tier === 1;
    if (p.isHomegrown && clubFormationStats[club.id]) {
      clubFormationStats[club.id].graduatesPromoted += 1;
      if (clubFormationStats[club.id].topRevealedPlayerIds.length < 8) {
        clubFormationStats[club.id].topRevealedPlayerIds.push(p.id);
      }
      upsertRegionalMemory(regionalMemory, city, club.country, p.region, {
        projectOrClub: p.originClubOrProject || `Base do ${club.name}`,
        revealedProDelta: 1,
        topTierProDelta: isTierOne && p.overall >= 74 ? 1 : 0,
        notablePlayer:
          p.overall >= 72
            ? {
                playerId: p.id,
                playerName: p.name,
                clubName: club.name,
                peakOverall: p.overall,
                season,
              }
            : undefined,
      });
    }
  }

  return {
    version: ECOSYSTEM_VERSION,
    rules: { ...DEFAULT_ECOSYSTEM_RULES },
    compensationLedger: [],
    clubFormationStats,
    regionalMemory,
    history: {
      hallOfFame: [],
      transferRecords: [],
      topAcademySales: [],
      notableHighlights: [],
      seasonChronicles: [],
    },
    sequence: 1,
  };
}

export function initializeFootballEcosystem(state: GameState): GameState {
  const worldSeed = state.worldSeed ?? DEFAULT_WORLD_SEED;
  const leagueById: Record<string, League> = {};
  for (const lg of state.leagues) leagueById[lg.id] = lg;

  const nextPlayers: Record<string, Player> = {};
  for (const pid of Object.keys(state.players)) {
    const p = state.players[pid];
    const formationRecord = ensurePlayerFormationRecord(p, state.clubs, state.season);
    const club = p.clubId ? state.clubs[p.clubId] : null;
    const isYouth = isYouthAcademyPlayer(p) || p.squadLevel === 'youth';
    const careerTrajectoryState: CareerTrajectoryState = isPlayerRetired(p)
      ? 'aposentado'
      : isYouth
        ? 'base'
        : p.age <= 22
          ? 'ascensao'
          : p.age <= 28
            ? p.overall >= 78
              ? 'auge'
              : 'consolidado'
            : p.age <= 31
              ? 'consolidado'
              : 'declinio';

    const proDebutSeason =
      !isYouth && p.proDebutSeason === undefined
        ? Math.max(1, state.season - Math.min(8, Math.max(0, p.age - 18)))
        : p.proDebutSeason;

    const leagueTier = club ? leagueById[club.leagueId]?.tier ?? 2 : 2;
    const marketValue =
      isSeniorSquadPlayer(p)
        ? computeEcosystemMarketValue({
            player: { ...p, formationRecord },
            club,
            leagueTier,
            season: state.season,
            worldSeed,
          })
        : p.marketValue;

    nextPlayers[pid] = {
      ...p,
      formationRecord,
      transferHistory: p.transferHistory ?? [],
      careerMilestones: p.careerMilestones ?? [],
      proDebutSeason,
      proDebutClubId: p.proDebutClubId ?? (club ? club.id : undefined),
      proDebutClubName: p.proDebutClubName ?? (club ? club.name : undefined),
      peakOverall: Math.max(p.peakOverall ?? p.overall, p.overall),
      peakSeason: p.peakSeason ?? state.season,
      titlesWon: p.titlesWon ?? 0,
      careerTrajectoryState: p.careerTrajectoryState ?? careerTrajectoryState,
      activeLoan: p.activeLoan ?? null,
      marketValue,
    };
  }

  const ecosystem = createInitialEcosystemState(
    state.clubs,
    nextPlayers,
    state.leagues,
    state.season,
  );

  return {
    ...state,
    players: nextPlayers,
    ecosystem,
  };
}

/**
 * Idempotent migration for older saves lacking Etapa 5 ecosystem structures.
 */
export function migrateFootballEcosystemState(state: GameState): GameState {
  const clubs = state.clubs;
  let changed = !state.ecosystem || state.ecosystem.version !== ECOSYSTEM_VERSION;
  const baseEco: FootballEcosystemState = state.ecosystem
    ? {
        version: ECOSYSTEM_VERSION,
        rules: { ...DEFAULT_ECOSYSTEM_RULES, ...(state.ecosystem.rules || {}) },
        compensationLedger: state.ecosystem.compensationLedger || [],
        clubFormationStats: { ...(state.ecosystem.clubFormationStats || {}) },
        regionalMemory: { ...(state.ecosystem.regionalMemory || {}) },
        history: {
          hallOfFame: state.ecosystem.history?.hallOfFame || [],
          transferRecords: state.ecosystem.history?.transferRecords || [],
          topAcademySales: state.ecosystem.history?.topAcademySales || [],
          notableHighlights: state.ecosystem.history?.notableHighlights || [],
          seasonChronicles: state.ecosystem.history?.seasonChronicles || [],
        },
        sequence: Math.max(1, state.ecosystem.sequence || 1),
      }
    : createInitialEcosystemState(clubs, state.players, state.leagues, state.season);

  for (const club of Object.values(clubs)) {
    if (!baseEco.clubFormationStats[club.id]) {
      baseEco.clubFormationStats[club.id] = createEmptyClubFormationStats(club, state.season);
      changed = true;
    }
    const cityKey = makeCityMemoryKey(club.city, club.country);
    if (!baseEco.regionalMemory[cityKey]) {
      baseEco.regionalMemory[cityKey] = {
        key: cityKey,
        cityName: club.city,
        country: club.country,
        region: inferClubRegion(club),
        reputationScore: clamp(Math.round(club.reputation * 0.55 + 10), 20, 88),
        revealedProCount: 0,
        topTierProCount: 0,
        totalSolidarityGenerated: 0,
        projectsReputation: {},
        notablePlayers: [],
      };
      changed = true;
    }
  }

  let playersUpdated = false;
  const nextPlayers: Record<string, Player> = { ...state.players };
  for (const pid of Object.keys(nextPlayers)) {
    const p = nextPlayers[pid];
    if (
      !p.formationRecord ||
      p.transferHistory === undefined ||
      p.careerMilestones === undefined ||
      p.peakOverall === undefined ||
      p.careerTrajectoryState === undefined
    ) {
      const formationRecord = p.formationRecord || ensurePlayerFormationRecord(p, clubs, state.season);
      const isYouth = isYouthAcademyPlayer(p) || p.squadLevel === 'youth';
      const trajectory: CareerTrajectoryState = isPlayerRetired(p)
        ? 'aposentado'
        : isYouth
          ? 'base'
          : p.age <= 22
            ? 'ascensao'
            : p.age <= 29
              ? 'consolidado'
              : 'declinio';
      nextPlayers[pid] = {
        ...p,
        formationRecord,
        transferHistory: p.transferHistory ?? [],
        careerMilestones: p.careerMilestones ?? [],
        peakOverall: Math.max(p.peakOverall ?? p.overall, p.overall),
        peakSeason: p.peakSeason ?? state.season,
        titlesWon: p.titlesWon ?? 0,
        careerTrajectoryState: p.careerTrajectoryState ?? trajectory,
        activeLoan: p.activeLoan ?? null,
      };
      playersUpdated = true;
    }
  }

  if (!changed && !playersUpdated) {
    return state;
  }

  return {
    ...state,
    players: playersUpdated ? nextPlayers : state.players,
    ecosystem: baseEco,
  };
}

function makeEcoId(eco: FootballEcosystemState, prefix: string): string {
  const id = `${prefix}_${eco.sequence}`;
  eco.sequence += 1;
  return id;
}

function upsertTopTransferRecord(
  list: HistoricalTransferRecord[],
  record: HistoricalTransferRecord,
  maxItems = MAX_TRANSFER_RECORDS,
): HistoricalTransferRecord[] {
  const filtered = list.filter((r) => r.id !== record.id);
  filtered.push(record);
  filtered.sort((a, b) => b.fee - a.fee || b.season - a.season);
  return filtered.slice(0, maxItems);
}

/**
 * Unified permanent transfer executor supporting buyer/seller accounting,
 * exact zero-sum solidarity/training compensation conservation, player history,
 * club formation ledger, historical transfer records, and regional memory.
 */
export function applyPermanentTransferWithEcosystem(params: {
  state: GameState;
  playerId: string;
  buyingClubId: string;
  fee: number;
  newWage?: number;
  contractYears?: number;
  rebuildSellerLineup?: boolean;
  addToBuyerBenchIfRoom?: boolean;
  fullUserSellerBudget?: boolean;
  financesDescriptionPrefix?: string;
  mutateStateInPlace?: boolean;
}): {
  state: GameState;
  solidarityPaid: number;
  compensationRecords: FormationCompensationRecord[];
  isInternational: boolean;
} {
  const migrated = params.state.ecosystem
    ? params.state
    : migrateFootballEcosystemState(params.state);
  const player = migrated.players[params.playerId];
  const buyingClub = migrated.clubs[params.buyingClubId];
  if (!player || !buyingClub || !isPlayerActive(player) || player.activeLoan) {
    return {
      state: migrated,
      solidarityPaid: 0,
      compensationRecords: [],
      isInternational: false,
    };
  }

  const sellingClub = player.clubId ? migrated.clubs[player.clubId] || null : null;
  if (sellingClub && sellingClub.id === buyingClub.id) {
    return {
      state: migrated,
      solidarityPaid: 0,
      compensationRecords: [],
      isInternational: false,
    };
  }

  const inPlace = Boolean(params.mutateStateInPlace && params.state.ecosystem);
  const eco: FootballEcosystemState = inPlace
    ? migrated.ecosystem!
    : {
        ...migrated.ecosystem!,
        compensationLedger: [...migrated.ecosystem!.compensationLedger],
        clubFormationStats: { ...migrated.ecosystem!.clubFormationStats },
        regionalMemory: { ...migrated.ecosystem!.regionalMemory },
        history: {
          ...migrated.ecosystem!.history,
          transferRecords: [...migrated.ecosystem!.history.transferRecords],
          topAcademySales: [...migrated.ecosystem!.history.topAcademySales],
          notableHighlights: [...migrated.ecosystem!.history.notableHighlights],
        },
      };

  const ensuredFormation = ensurePlayerFormationRecord(player, migrated.clubs, migrated.season);
  const playerWithForm: Player = {
    ...player,
    formationRecord: ensuredFormation,
  };

  const fee = Math.max(0, Math.round(params.fee));
  const preview = previewSolidarityDistribution(
    playerWithForm,
    sellingClub,
    buyingClub,
    fee,
    eco.rules,
    migrated.clubs,
  );

  const nextClubs: Record<string, Club> = inPlace ? migrated.clubs : { ...migrated.clubs };
  const nextFinances: FinancialRecord[] = inPlace ? migrated.finances : [...migrated.finances];

  // Buyer pays fee (plus training comp if fee === 0 and preview.totalCompensation > 0)
  const buyerCashOut = fee > 0 ? fee : preview.totalCompensation;
  const buyerBench =
    params.addToBuyerBenchIfRoom &&
    buyingClub.tactics.benchIds.length < 7 &&
    !buyingClub.tactics.starterIds.includes(player.id) &&
    !buyingClub.tactics.benchIds.includes(player.id)
      ? [...buyingClub.tactics.benchIds, player.id]
      : buyingClub.tactics.benchIds;

  nextClubs[buyingClub.id] = {
    ...buyingClub,
    transferBudget: buyingClub.transferBudget - fee,
    balance: buyingClub.balance - buyerCashOut,
    tactics: {
      ...buyingClub.tactics,
      benchIds: buyerBench,
    },
  };

  // Seller receives net fee (strictly zero-sum with solidarity recipients)
  if (sellingClub) {
    const budgetCredit =
      params.fullUserSellerBudget || sellingClub.id === migrated.userClubId
        ? preview.sellerNet
        : Math.round(preview.sellerNet * 0.72);
    nextClubs[sellingClub.id] = {
      ...sellingClub,
      transferBudget: sellingClub.transferBudget + budgetCredit,
      balance: sellingClub.balance + preview.sellerNet,
    };
  }

  // Distribute solidarity / training compensation to each formative club
  const compensationRecords: FormationCompensationRecord[] = [];
  for (const share of preview.shares) {
    const recipient = nextClubs[share.clubId];
    if (!recipient) continue;

    nextClubs[share.clubId] = {
      ...recipient,
      balance: recipient.balance + share.amount,
      transferBudget: recipient.transferBudget + Math.round(share.amount * 0.45),
    };

    const recStats =
      eco.clubFormationStats[share.clubId] || createEmptyClubFormationStats(recipient, migrated.season);
    eco.clubFormationStats[share.clubId] = {
      ...recStats,
      totalSolidarityEarned:
        recStats.totalSolidarityEarned +
        (share.mechanism === 'solidariedade' ? share.amount : 0),
      totalTrainingCompEarned:
        recStats.totalTrainingCompEarned +
        (share.mechanism === 'formacao' ? share.amount : 0),
      formativeReputation: clamp(recStats.formativeReputation + 1, 20, 99),
    };

    const compRecord: FormationCompensationRecord = {
      id: makeEcoId(eco, 'comp'),
      season: migrated.season,
      round: migrated.currentRound,
      mechanism: share.mechanism,
      playerId: player.id,
      playerName: player.name,
      fromClubId: sellingClub?.id || null,
      fromClubName: sellingClub?.name || 'Mercado Livre',
      toClubId: buyingClub.id,
      toClubName: buyingClub.name,
      recipientClubId: recipient.id,
      recipientClubName: recipient.name,
      transferFee: fee > 0 ? fee : buyerCashOut,
      contributionWeight: share.weight,
      amount: share.amount,
      isInternational: preview.isInternational,
    };
    compensationRecords.push(compRecord);
    eco.compensationLedger.unshift(compRecord);

    if (recipient.id === migrated.userClubId && share.amount > 0) {
      const pctLabel = Math.round(share.weight * 100);
      nextFinances.unshift({
        id: makeEcoId(eco, 'fin_comp'),
        round: migrated.currentRound,
        season: migrated.season,
        category: 'Compensação de Formação',
        description: `${
          share.mechanism === 'solidariedade' ? 'Solidariedade' : 'Comp. Formação'
        } (${pctLabel}%): ${player.name} (${sellingClub?.shortName || 'Livre'} → ${buyingClub.shortName})`,
        amount: share.amount,
      });
    }
  }

  if (eco.compensationLedger.length > MAX_COMPENSATION_LEDGER) {
    eco.compensationLedger = eco.compensationLedger.slice(0, MAX_COMPENSATION_LEDGER);
  }

  // Record user club direct transfer financial line items cleanly
  if (buyingClub.id === migrated.userClubId && (fee > 0 || buyerCashOut > 0)) {
    nextFinances.unshift({
      id: makeEcoId(eco, 'fin_buy'),
      round: migrated.currentRound,
      season: migrated.season,
      category: 'Transferência',
      description: `${
        params.financesDescriptionPrefix || 'Contratação de'
      } ${player.name} (${sellingClub?.shortName || 'Agente Livre'})`,
      amount: -(fee > 0 ? fee : buyerCashOut),
    });
  } else if (sellingClub && sellingClub.id === migrated.userClubId && fee > 0) {
    nextFinances.unshift({
      id: makeEcoId(eco, 'fin_sell'),
      round: migrated.currentRound,
      season: migrated.season,
      category: 'Transferência',
      description: `Venda de ${player.name} para ${buyingClub.shortName}${
        preview.totalCompensation > 0
          ? ` (líquido após ${formatMoney(preview.totalCompensation)} de solidariedade)`
          : ''
      }`,
      amount: preview.sellerNet,
    });
  }

  // Check if genuine academy/capture graduate is being sold by formative club
  const isAcademyGraduate = Boolean(
    player.isHomegrown ||
      player.promotedSeason ||
      ensuredFormation.promotedFromClubId ||
      (player.youthDevelopmentHistory && player.youthDevelopmentHistory.length > 0),
  );

  if (sellingClub && fee > 0) {
    const sellerStats =
      eco.clubFormationStats[sellingClub.id] ||
      createEmptyClubFormationStats(sellingClub, migrated.season);
    const wasFormedHere =
      isAcademyGraduate &&
      (ensuredFormation.promotedFromClubId === sellingClub.id ||
        ensuredFormation.formativeStints.some((s) => s.clubId === sellingClub.id));

    eco.clubFormationStats[sellingClub.id] = {
      ...sellerStats,
      totalTransferSalesRevenue: sellerStats.totalTransferSalesRevenue + preview.sellerNet,
      totalAcademySalesRevenue:
        sellerStats.totalAcademySalesRevenue + (wasFormedHere ? preview.sellerNet : 0),
      graduatesSold: sellerStats.graduatesSold + (wasFormedHere ? 1 : 0),
      formativeReputation: clamp(
        sellerStats.formativeReputation + (wasFormedHere && fee >= 1_500_000 ? 1 : 0),
        20,
        99,
      ),
      topRevealedPlayerIds:
        wasFormedHere && !sellerStats.topRevealedPlayerIds.includes(player.id)
          ? [...sellerStats.topRevealedPlayerIds, player.id].slice(0, 8)
          : sellerStats.topRevealedPlayerIds,
      recentSales: [
        {
          season: migrated.season,
          playerId: player.id,
          playerName: player.name,
          toClubName: buyingClub.name,
          fee: preview.sellerNet,
          isHomegrown: wasFormedHere,
        },
        ...sellerStats.recentSales,
      ].slice(0, 10),
    };
  }

  // Update player IN PLACE preserving ID
  const transferEvent: PlayerTransferEvent = {
    id: makeEcoId(eco, 'tr_evt'),
    season: migrated.season,
    round: migrated.currentRound,
    type: fee === 0 && !sellingClub ? 'livre' : 'transferencia',
    fromClubId: sellingClub?.id || null,
    fromClubName: sellingClub?.name || 'Agente Livre',
    toClubId: buyingClub.id,
    toClubName: buyingClub.name,
    fee,
    isInternational: preview.isInternational,
    solidarityDistributed: preview.totalCompensation,
  };

  const nextMilestones =
    fee >= 10_000_000
      ? appendCareerMilestone(player.careerMilestones, {
          id: `ms_tr_${migrated.season}_${migrated.currentRound}_${player.id}_${buyingClub.id}`,
          season: migrated.season,
          round: migrated.currentRound,
          kind: 'grande_transferencia',
          title: `Transferência para ${buyingClub.shortName}`,
          detail: `${
            sellingClub ? `Deixou o ${sellingClub.name}` : 'Chegou sem clube'
          } para defender o ${buyingClub.name} por ${formatMoney(fee)}${
            preview.totalCompensation > 0
              ? ` (${formatMoney(preview.totalCompensation)} aos formadores)`
              : ''
          }.`,
          clubId: buyingClub.id,
          clubName: buyingClub.name,
        })
      : player.careerMilestones;

  const updatedPlayer: Player = {
    ...playerWithForm,
    clubId: buyingClub.id,
    squadLevel: 'senior',
    youthCategory: undefined,
    youthContractType: 'profissional',
    ageLimitWarning: false,
    wage: params.newWage ?? player.wage,
    contractYears: params.contractYears ?? Math.max(2, player.contractYears),
    isTransferListed: false,
    activeLoan: null,
    morale: clamp(player.morale + 6, 55, 96),
    transferHistory: appendTransferEvent(player.transferHistory, transferEvent),
    careerMilestones: nextMilestones,
    careerTrajectoryState:
      player.careerTrajectoryState === 'base' ? 'ascensao' : player.careerTrajectoryState,
  };

  let nextPlayers: Record<string, Player>;
  if (inPlace) {
    migrated.players[player.id] = updatedPlayer;
    nextPlayers = migrated.players;
  } else {
    nextPlayers = {
      ...migrated.players,
      [player.id]: updatedPlayer,
    };
  }

  // Update regional memory when solidarity flows or small-origin star climbs
  if (preview.totalCompensation > 0 || buyingClub.reputation >= 78) {
    const originCountry =
      (ensuredFormation.formativeStints[0] &&
        migrated.clubs[ensuredFormation.formativeStints[0].clubId]?.country) ||
      player.nationality ||
      'Brasil';
    upsertRegionalMemory(
      eco.regionalMemory,
      ensuredFormation.originCity,
      originCountry,
      ensuredFormation.originRegion,
      {
        projectOrClub: ensuredFormation.originProjectOrClub,
        solidarityDelta: preview.totalCompensation,
        topTierProDelta: buyingClub.reputation >= 78 && player.overall >= 74 ? 1 : 0,
        notablePlayer:
          player.overall >= 74
            ? {
                playerId: player.id,
                playerName: player.name,
                clubName: buyingClub.name,
                peakOverall: Math.max(player.peakOverall ?? player.overall, player.overall),
                season: migrated.season,
              }
            : undefined,
      },
    );
  }

  // Record global notable transfer if significant fee
  if (fee >= 1_200_000) {
    const formativeClubNames = ensuredFormation.formativeStints.map((s) => s.clubName);
    const histRec: HistoricalTransferRecord = {
      id: makeEcoId(eco, 'hist_tr'),
      season: migrated.season,
      round: migrated.currentRound,
      playerId: player.id,
      playerName: player.name,
      playerAge: player.age,
      position: player.position,
      fromClubId: sellingClub?.id || null,
      fromClubName: sellingClub?.name || 'Agente Livre',
      toClubId: buyingClub.id,
      toClubName: buyingClub.name,
      fee,
      isInternational: preview.isInternational,
      isAcademyGraduate,
      solidarityTotal: preview.totalCompensation,
      formativeClubNames,
    };
    eco.history.transferRecords = upsertTopTransferRecord(eco.history.transferRecords, histRec);
    if (isAcademyGraduate) {
      eco.history.topAcademySales = upsertTopTransferRecord(eco.history.topAcademySales, histRec);
    }
  }

  // Rebuild seller lineup when requested (to replace departed player cleanly)
  if (params.rebuildSellerLineup && sellingClub && nextClubs[sellingClub.id]) {
    const sellerSquad = Object.values(nextPlayers).filter(
      (p) => p.clubId === sellingClub.id && isSeniorSquadPlayer(p),
    );
    const { starterIds, benchIds } = autoPickBestLineup(
      sellerSquad,
      nextClubs[sellingClub.id].tactics.formation,
      migrated.currentRound,
      migrated.season,
    );
    nextClubs[sellingClub.id] = {
      ...nextClubs[sellingClub.id],
      tactics: {
        ...nextClubs[sellingClub.id].tactics,
        starterIds,
        benchIds,
      },
    };
  }

  if (inPlace) {
    return {
      state: migrated,
      solidarityPaid: preview.totalCompensation,
      compensationRecords,
      isInternational: preview.isInternational,
    };
  }

  return {
    state: {
      ...migrated,
      clubs: nextClubs,
      players: nextPlayers,
      finances: nextFinances.slice(0, 95),
      ecosystem: eco,
    },
    solidarityPaid: preview.totalCompensation,
    compensationRecords,
    isInternational: preview.isInternational,
  };
}

export interface ClubEffectiveWageBreakdown {
  ownSquadWages: number;
  loanedInWages: number;
  loanedOutResidualWages: number;
  totalWeeklyWages: number;
  loanedInCount: number;
  loanedOutCount: number;
}

/**
 * Calculates weekly payroll considering active loan wage-sharing:
 * - Own non-loaned players: 100% of wage
 * - Players borrowed IN: wage * wageSharePct
 * - Players loaned OUT: wage * (1 - wageSharePct)
 */
export function computeClubEffectiveWeeklyWages(
  clubId: string,
  players: Record<string, Player>,
): ClubEffectiveWageBreakdown {
  let ownSquadWages = 0;
  let loanedInWages = 0;
  let loanedOutResidualWages = 0;
  let loanedInCount = 0;
  let loanedOutCount = 0;

  for (const pid in players) {
    const p = players[pid];
    if (!isSeniorSquadPlayer(p)) continue;
    if (p.clubId === clubId) {
      if (p.activeLoan && p.activeLoan.loanClubId === clubId) {
        loanedInWages += Math.round(p.wage * p.activeLoan.wageSharePct);
        loanedInCount += 1;
      } else {
        ownSquadWages += p.wage;
      }
    } else if (p.activeLoan && p.activeLoan.originClubId === clubId) {
      loanedOutResidualWages += Math.round(p.wage * (1 - p.activeLoan.wageSharePct));
      loanedOutCount += 1;
    }
  }

  return {
    ownSquadWages,
    loanedInWages,
    loanedOutResidualWages,
    totalWeeklyWages: ownSquadWages + loanedInWages + loanedOutResidualWages,
    loanedInCount,
    loanedOutCount,
  };
}

/**
 * Single-pass computation of effective weekly wages for every club in `players`.
 * Produces identical totals to calling `computeClubEffectiveWeeklyWages` per club.
 */
export function computeAllClubsEffectiveWeeklyWages(
  players: Record<string, Player>,
): Map<string, number> {
  const totals = new Map<string, number>();
  const add = (clubId: string, amount: number) => {
    totals.set(clubId, (totals.get(clubId) ?? 0) + amount);
  };

  for (const pid in players) {
    const p = players[pid];
    if (!isSeniorSquadPlayer(p)) continue;
    if (p.clubId) {
      if (p.activeLoan && p.activeLoan.loanClubId === p.clubId) {
        add(p.clubId, Math.round(p.wage * p.activeLoan.wageSharePct));
      } else {
        add(p.clubId, p.wage);
      }
    }
    if (p.activeLoan && p.activeLoan.originClubId && p.activeLoan.originClubId !== p.clubId) {
      add(p.activeLoan.originClubId, Math.round(p.wage * (1 - p.activeLoan.wageSharePct)));
    }
  }

  return totals;
}

export {
  getEligibleLoanDestinations,
  type EligibleLoanDestination,
};

export function evaluateManualLoanOffer(params: {
  state: GameState;
  playerId: string;
  targetClubId: string;
  durationSeasons: 1 | 2;
  wageSharePct: number;
  direction: 'in' | 'out';
}): {
  accepted: boolean;
  reason: string;
  suggestedWageSharePct?: number;
} {
  const { state, playerId, targetClubId, durationSeasons, wageSharePct, direction } = params;
  const player = state.players[playerId];
  const targetClub = state.clubs[targetClubId];

  if (!player || !isSeniorSquadPlayer(player) || !player.clubId) {
    return { accepted: false, reason: 'Atleta indisponível para empréstimo no elenco profissional.' };
  }
  if (player.activeLoan) {
    return {
      accepted: false,
      reason: `${player.name} já cumpre empréstimo até o fim da Temporada ${player.activeLoan.endSeason}.`,
    };
  }
  const originClub = state.clubs[player.clubId];
  if (!originClub || !targetClub || targetClub.id === originClub.id) {
    return { accepted: false, reason: 'Clube selecionado é inválido para esta negociação.' };
  }
  if (durationSeasons !== 1 && durationSeasons !== 2) {
    return { accepted: false, reason: 'Duração de empréstimo deve ser de 1 ou 2 temporadas.' };
  }
  if (durationSeasons > Math.max(1, player.contractYears)) {
    return {
      accepted: false,
      reason: `Contrato atual (${player.contractYears} temporada restantes) não comporta empréstimo de ${durationSeasons} temporadas.`,
    };
  }
  const share = clamp(wageSharePct, 0.3, 1.0);

  const originSquad = Object.values(state.players).filter(
    (p) => p.clubId === originClub.id && isSeniorSquadPlayer(p),
  );
  const targetSquad = Object.values(state.players).filter(
    (p) => p.clubId === targetClub.id && isSeniorSquadPlayer(p),
  );

  if (originSquad.length <= MIN_PROFESSIONAL_SQUAD_SIZE) {
    return {
      accepted: false,
      reason: `${originClub.shortName} não pode emprestar com elenco no limite mínimo (${originSquad.length}/${MIN_PROFESSIONAL_SQUAD_SIZE + 1}+ necessários).`,
    };
  }
  const releaseCheck = canClubReleaseSeniorPlayer(
    originSquad,
    player,
    state.currentRound,
    state.season,
  );
  if (!releaseCheck.allowed) {
    return {
      accepted: false,
      reason: `${originClub.shortName} não pode emprestar ${player.name}: restariam apenas ${releaseCheck.eligibleAfter} profissionais aptos a jogar (mínimo: 11).`,
    };
  }
  const gkReleaseCheck = evaluateGoalkeeperProtectionAfterMove({
    currentSquad: originSquad,
    outgoingPlayer: player,
    currentRound: state.currentRound,
    currentSeason: state.season,
    requirePreferredDepth: true,
  });
  if (!gkReleaseCheck.allowed) {
    return {
      accepted: false,
      reason:
        gkReleaseCheck.reason === 'below_preferred_depth'
          ? `${originClub.shortName} precisa manter ao menos ${PREFERRED_MIN_GOALKEEPERS} goleiros no elenco principal.`
          : `${originClub.shortName} não pode emprestar ${player.name}: ficaria sem goleiro apto a jogar (mínimo: 1).`,
    };
  }
  if (targetSquad.length >= MAX_PROFESSIONAL_SQUAD_FOR_LOAN) {
    return {
      accepted: false,
      reason: `O elenco do ${targetClub.name} já atingiu o limite máximo para empréstimos (${MAX_PROFESSIONAL_SQUAD_FOR_LOAN} atletas).`,
    };
  }

  if (direction === 'out') {
    const destOption = getEligibleLoanDestinations(state, playerId).find(
      (d) => d.club.id === targetClub.id,
    );
    const maxWilling = destOption ? destOption.maxWageSharePct : 0.7;
    const weeklyDestCost = Math.round(player.wage * share);
    if (targetClub.balance < weeklyDestCost * 8) {
      return {
        accepted: false,
        reason: `${targetClub.name} não possui fluxo de caixa suficiente para assumir essa cota salarial.`,
      };
    }
    if (share > maxWilling + 0.001) {
      return {
        accepted: false,
        reason: `${targetClub.shortName} aceita o empréstimo arcando com até ${Math.round(maxWilling * 100)}% do salário.`,
        suggestedWageSharePct: maxWilling,
      };
    }
    return {
      accepted: true,
      reason: `${targetClub.name} aceitou receber ${player.name} por ${durationSeasons} temporada${durationSeasons > 1 ? 's' : ''} (${Math.round(share * 100)}% do salário)!`,
    };
  }

  // Incoming loan (user club borrowing from another club)
  const isIndispensableCore =
    player.overall >= originClub.reputation + 4 && !player.isTransferListed && player.age >= 24;
  if (isIndispensableCore) {
    return {
      accepted: false,
      reason: `${originClub.name} considera ${player.name} peça-chave do elenco e só negocia transferência definitiva.`,
    };
  }

  const requiredShare =
    Math.round(
      clamp(
        0.55 +
          (player.overall >= originClub.reputation ? 0.15 : 0) +
          (player.age <= 22 && !player.isTransferListed ? 0.1 : 0) -
          (player.isTransferListed ? 0.15 : 0) +
          (durationSeasons === 2 ? 0.05 : 0),
        0.4,
        0.95,
      ) * 20,
    ) / 20;

  if (share + 0.001 < requiredShare) {
    return {
      accepted: false,
      reason: `${originClub.shortName} exige que o ${targetClub.shortName} cubra pelo menos ${Math.round(requiredShare * 100)}% do salário.`,
      suggestedWageSharePct: requiredShare,
    };
  }

  return {
    accepted: true,
    reason: `${originClub.name} liberou ${player.name} por empréstimo ao ${targetClub.shortName} por ${durationSeasons} temporada${durationSeasons > 1 ? 's' : ''}!`,
  };
}

/**
 * Allows the user (or engine) to loan an active senior squad player to another club
 * preserving the same Player ID and returning automatically at endSeason.
 */
export function loanPlayerToClub(params: {
  state: GameState;
  playerId: string;
  targetClubId: string;
  endSeason?: number;
  wageSharePct?: number;
}): { state: GameState; ok: boolean; message: string } {
  const migrated = params.state.ecosystem
    ? params.state
    : migrateFootballEcosystemState(params.state);
  const player = migrated.players[params.playerId];
  const targetClub = migrated.clubs[params.targetClubId];

  if (!player || !isSeniorSquadPlayer(player) || !player.clubId) {
    return { state: migrated, ok: false, message: 'Atleta indisponível para empréstimo.' };
  }
  if (!targetClub || targetClub.id === player.clubId) {
    return { state: migrated, ok: false, message: 'Clube de destino inválido para empréstimo.' };
  }
  if (player.activeLoan) {
    return { state: migrated, ok: false, message: 'Atleta já está emprestado nesta temporada.' };
  }

  const originClub = migrated.clubs[player.clubId];
  if (!originClub) {
    return { state: migrated, ok: false, message: 'Clube de origem não encontrado.' };
  }

  const originSquadBefore = Object.values(migrated.players).filter(
    (p) => p.clubId === originClub.id && isSeniorSquadPlayer(p),
  );
  const targetSquadBefore = Object.values(migrated.players).filter(
    (p) => p.clubId === targetClub.id && isSeniorSquadPlayer(p),
  );
  if (originSquadBefore.length <= MIN_PROFESSIONAL_SQUAD_SIZE) {
    return { state: migrated, ok: false, message: `${originClub.shortName} não pode emprestar: o elenco precisa manter ao menos ${MIN_PROFESSIONAL_SQUAD_SIZE} profissionais.` };
  }
  const execReleaseCheck = canClubReleaseSeniorPlayer(
    originSquadBefore,
    player,
    migrated.currentRound,
    migrated.season,
  );
  if (!execReleaseCheck.allowed) {
    return {
      state: migrated,
      ok: false,
      message: `${originClub.shortName} não pode emprestar ${player.name}: restariam apenas ${execReleaseCheck.eligibleAfter} profissionais aptos a jogar (mínimo: 11).`,
    };
  }
  const execGkReleaseCheck = evaluateGoalkeeperProtectionAfterMove({
    currentSquad: originSquadBefore,
    outgoingPlayer: player,
    currentRound: migrated.currentRound,
    currentSeason: migrated.season,
    requirePreferredDepth: true,
  });
  if (!execGkReleaseCheck.allowed) {
    return {
      state: migrated,
      ok: false,
      message:
        execGkReleaseCheck.reason === 'below_preferred_depth'
          ? `${originClub.shortName} precisa manter ao menos ${PREFERRED_MIN_GOALKEEPERS} goleiros no elenco.`
          : `${originClub.shortName} não pode emprestar ${player.name}: ficaria sem goleiro apto a jogar.`,
    };
  }
  if (targetSquadBefore.length >= MAX_PROFESSIONAL_SQUAD_FOR_LOAN) {
    return { state: migrated, ok: false, message: `${targetClub.name} atingiu o limite máximo do elenco para empréstimos (${MAX_PROFESSIONAL_SQUAD_FOR_LOAN} atletas).` };
  }

  const maxAllowedEndSeason = migrated.season + Math.max(1, player.contractYears) - 1;
  const requestedEnd = params.endSeason ?? migrated.season;
  const endSeason = clamp(requestedEnd, migrated.season, maxAllowedEndSeason);
  const wageSharePct = clamp(params.wageSharePct ?? 0.65, 0.3, 1.0);
  const eco: FootballEcosystemState = {
    ...migrated.ecosystem!,
  };

  const event: PlayerTransferEvent = {
    id: makeEcoId(eco, 'tr_loan'),
    season: migrated.season,
    round: migrated.currentRound,
    type: 'emprestimo',
    fromClubId: originClub.id,
    fromClubName: originClub.name,
    toClubId: targetClub.id,
    toClubName: targetClub.name,
    fee: 0,
    isInternational: originClub.country !== targetClub.country,
    solidarityDistributed: 0,
  };

  const milestone: PlayerCareerMilestone = {
    id: `ms_loan_${migrated.season}_${player.id}_${targetClub.id}`,
    season: migrated.season,
    round: migrated.currentRound,
    kind: 'emprestimo',
    title: `Emprestado ao ${targetClub.shortName}`,
    detail: `Cedido pelo ${originClub.shortName} até o fim da Temporada ${endSeason} (${Math.round(wageSharePct * 100)}% do salário).`,
    clubId: targetClub.id,
    clubName: targetClub.name,
  };

  const updatedPlayer: Player = {
    ...player,
    clubId: targetClub.id,
    isTransferListed: false,
    activeLoan: {
      originClubId: originClub.id,
      originClubName: originClub.name,
      loanClubId: targetClub.id,
      loanClubName: targetClub.name,
      startSeason: migrated.season,
      endSeason,
      wageSharePct,
    },
    transferHistory: appendTransferEvent(player.transferHistory, event),
    careerMilestones: appendCareerMilestone(player.careerMilestones, milestone),
  };

  const nextPlayers = {
    ...migrated.players,
    [player.id]: updatedPlayer,
  };

  const originSquad = Object.values(nextPlayers).filter(
    (p) => p.clubId === originClub.id && isSeniorSquadPlayer(p),
  );
  const targetSquad = Object.values(nextPlayers).filter(
    (p) => p.clubId === targetClub.id && isSeniorSquadPlayer(p),
  );
  const originLineup = autoPickBestLineup(originSquad, originClub.tactics.formation, migrated.currentRound, migrated.season);
  const targetLineup = autoPickBestLineup(targetSquad, targetClub.tactics.formation, migrated.currentRound, migrated.season);

  return {
    state: {
      ...migrated,
      players: nextPlayers,
      clubs: {
        ...migrated.clubs,
        [originClub.id]: {
          ...originClub,
          tactics: {
            ...originClub.tactics,
            starterIds: originLineup.starterIds,
            benchIds: originLineup.benchIds,
          },
        },
        [targetClub.id]: {
          ...targetClub,
          tactics: {
            ...targetClub.tactics,
            starterIds: targetLineup.starterIds,
            benchIds: targetLineup.benchIds,
          },
        },
      },
      ecosystem: eco,
    },
    ok: true,
    message: `${player.name} emprestado ao ${targetClub.name} até o fim da Temporada ${endSeason}.`,
  };
}

export interface AnnualEcosystemCycleParams {
  state: GameState;
  finishedSeason: number;
  nextSeason: number;
  championClubIds: Set<string>;
  /** Optional clubs relegated at the end of finishedSeason (triggers standard contractual relegation wage clauses). */
  relegatedClubIds?: Set<string>;
  finishedAwards: SeasonAward[];
  /** AI youth players promoted earlier in the same turnover by runAnnualYouthDevelopmentAndAI. */
  newlyPromotedPlayerIds?: Iterable<string>;
  /** Optional precomputed real financial snapshots across all 92 clubs. */
  financialSnapshotsByClub?: Record<string, ClubFinancialSnapshot>;
}

function buildEcosystemNewsArticle(params: {
  id: string;
  season: number;
  round: number;
  headline: string;
  summary: string;
  category: 'mercado' | 'desempenho' | 'diretoria';
  outlet?: NewsArticle['outlet'];
  relatedClubId?: string;
  relatedPlayerId?: string;
  isBreaking?: boolean;
}): NewsArticle {
  return {
    id: params.id,
    season: params.season,
    round: params.round,
    dayLabel: `T${params.season} · Sem. ${params.round} · Qui`,
    category: params.category,
    outlet: params.outlet || 'Portal Mercado FC',
    headline: params.headline,
    summary: params.summary,
    relatedClubId: params.relatedClubId,
    relatedPlayerId: params.relatedPlayerId,
    isBreaking: params.isBreaking ?? false,
    read: false,
  };
}

/**
 * Full annual world consolidation pass (O(P + C) deterministic):
 * A) Return expired loans preserving Player ID.
 * B) Sync formative records, pro debuts, titles, role evolution, slumps/recoveries, retirements & Hall of Fame.
 * C) AI contracts, market interest, AI-to-AI transfers with solidarity, AI loans, small-club organic reinvestment.
 * D) Multifactor market revaluation, formative reputation & regional memory updates, selective world press.
 */
export function runAnnualFootballEcosystemCycle(
  params: AnnualEcosystemCycleParams,
): GameState {
  const { finishedSeason, nextSeason, championClubIds, finishedAwards } = params;
  const newlyPromotedSet = new Set<string>(params.newlyPromotedPlayerIds ?? []);
  const baseState = params.state.ecosystem
    ? params.state
    : migrateFootballEcosystemState(params.state);

  const worldSeed = baseState.worldSeed ?? DEFAULT_WORLD_SEED;
  const rng = createSeededRng(`ecosystem_cycle_${worldSeed}_s${nextSeason}`);

  const eco: FootballEcosystemState = {
    ...baseState.ecosystem!,
    compensationLedger: [...baseState.ecosystem!.compensationLedger],
    clubFormationStats: { ...baseState.ecosystem!.clubFormationStats },
    regionalMemory: { ...baseState.ecosystem!.regionalMemory },
    history: {
      hallOfFame: [...baseState.ecosystem!.history.hallOfFame],
      transferRecords: [...baseState.ecosystem!.history.transferRecords],
      topAcademySales: [...baseState.ecosystem!.history.topAcademySales],
      notableHighlights: [...baseState.ecosystem!.history.notableHighlights],
      seasonChronicles: [...baseState.ecosystem!.history.seasonChronicles],
    },
  };

  const nextClubs: Record<string, Club> = { ...baseState.clubs };
  const nextPlayers: Record<string, Player> = { ...baseState.players };
  const nextFinances: FinancialRecord[] = [...baseState.finances];
  let nextTown = baseState.town;

  const leagueById: Record<string, League> = {};
  for (const lg of baseState.leagues) {
    leagueById[lg.id] = lg;
  }
  const clubByName = new Map<string, Club>();
  for (const c of Object.values(nextClubs)) {
    clubByName.set(c.name, c);
  }

  const awardMvpIds = new Set<string>();
  const awardYoungIds = new Set<string>();
  for (const aw of finishedAwards) {
    if (aw.mvp?.playerId) awardMvpIds.add(aw.mvp.playerId);
    if (aw.youngPlayer?.playerId) awardYoungIds.add(aw.youngPlayer.playerId);
  }

  const modifiedLineupClubs = new Set<string>();
  const hallOfFameMap = new Map<string, HistoricalPlayerEntry>(
    eco.history.hallOfFame.map((h) => [h.playerId, h]),
  );
  const highlightSet = new Set<string>(eco.history.notableHighlights.map((h) => h.id));

  let loansReturnedCount = 0;
  let newlyRetiredCount = 0;
  let townProDebuts = 0;
  let townTopPros = 0;
  const hometownUserKey = makeCityMemoryKey(baseState.town.cityName, 'Brasil');

  const topRevelationsThisSeason: Array<{ player: Player; club: Club; score: number }> = [];
  const retiredLegendsThisSeason: HistoricalPlayerEntry[] = [];

  // Single O(P) pass over players for loans return, formation history sync, career lifecycle & retirements
  const relevantPlayerIds: string[] = [];
  for (const pid in nextPlayers) {
    const p = nextPlayers[pid];
    // Early skip for long-retired veterans whose history was already archived in previous turns
    if (
      p.careerStatus === 'retired' &&
      p.retiredSeason !== finishedSeason &&
      p.formationRecord &&
      p.careerTrajectoryState === 'aposentado'
    ) {
      continue;
    }
    relevantPlayerIds.push(pid);
  }
  relevantPlayerIds.sort();

  for (const pid of relevantPlayerIds) {
    const p = nextPlayers[pid];
    const isRet = isPlayerRetired(p);

    let updated = p;
    let changed = false;

    // A. Return expired loans preserving same Player ID
    if (!isRet && updated.activeLoan && updated.activeLoan.endSeason <= finishedSeason) {
      const originClub = nextClubs[updated.activeLoan.originClubId];
      const loanClub = nextClubs[updated.activeLoan.loanClubId];
      if (originClub) {
        const retEvent: PlayerTransferEvent = {
          id: makeEcoId(eco, 'tr_ret'),
          season: finishedSeason,
          round: baseState.totalRounds,
          type: 'retorno_emprestimo',
          fromClubId: loanClub?.id || updated.activeLoan.loanClubId,
          fromClubName: loanClub?.name || updated.activeLoan.loanClubName,
          toClubId: originClub.id,
          toClubName: originClub.name,
          fee: 0,
          isInternational: originClub.country !== (loanClub?.country || originClub.country),
          solidarityDistributed: 0,
        };
        modifiedLineupClubs.add(originClub.id);
        if (loanClub) modifiedLineupClubs.add(loanClub.id);
        updated = {
          ...updated,
          clubId: originClub.id,
          activeLoan: null,
          transferHistory: appendTransferEvent(updated.transferHistory, retEvent),
        };
        loansReturnedCount += 1;
        changed = true;
      } else {
        updated = { ...updated, activeLoan: null };
        changed = true;
      }
    }

    // Ensure formation record & history arrays exist
    const formation = updated.formationRecord || ensurePlayerFormationRecord(updated, nextClubs, nextSeason);
    if (!updated.formationRecord || !Array.isArray(updated.transferHistory) || !Array.isArray(updated.careerMilestones)) {
      updated = {
        ...updated,
        formationRecord: formation,
        transferHistory: updated.transferHistory ?? [],
        careerMilestones: updated.careerMilestones ?? [],
      };
      changed = true;
    }

    const club = updated.clubId ? nextClubs[updated.clubId] || null : null;
    const isYouth = isYouthAcademyPlayer(updated);

    // Track newly promoted academy graduates cleanly
    if (!isRet && updated.promotedSeason === nextSeason && club && formation.promotedFromClubId !== club.id) {
      const nextForm: PlayerFormationRecord = {
        ...formation,
        promotedFromClubId: club.id,
        promotedFromClubName: club.name,
      };
      const promoEvt: PlayerTransferEvent = {
        id: `tr_promo_${nextSeason}_${pid}`,
        season: nextSeason,
        round: 1,
        type: 'promocao',
        fromClubId: club.id,
        fromClubName: `${club.name} (Base)`,
        toClubId: club.id,
        toClubName: club.name,
        fee: 0,
        isInternational: false,
        solidarityDistributed: 0,
      };
      updated = {
        ...updated,
        formationRecord: nextForm,
        transferHistory: appendTransferEvent(updated.transferHistory, promoEvt),
        careerMilestones: appendCareerMilestone(updated.careerMilestones, {
          id: `ms_promo_${nextSeason}_${pid}`,
          season: nextSeason,
          kind: 'promocao',
          title: `Promovido no ${club.shortName}`,
          detail: `Integrou o elenco profissional vindo da base (${formation.originCity}).`,
          clubId: club.id,
          clubName: club.name,
        }),
      };
      const cStats = eco.clubFormationStats[club.id];
      if (cStats) {
        eco.clubFormationStats[club.id] = {
          ...cStats,
          graduatesPromoted: cStats.graduatesPromoted + 1,
          topRevealedPlayerIds: cStats.topRevealedPlayerIds.includes(pid)
            ? cStats.topRevealedPlayerIds
            : [pid, ...cStats.topRevealedPlayerIds].slice(0, 8),
        };
      }
      changed = true;
    } else if (!isRet && newlyPromotedSet.has(pid)) {
      // AI promotions run earlier in startNextSeason (runAnnualYouthDevelopmentAndAI),
      // which already sets promotedFromClubId, transferHistory, and careerMilestones,
      // but does not update ecosystem clubFormationStats.
      const promoClubId = formation.promotedFromClubId || club?.id;
      const cStats = promoClubId ? eco.clubFormationStats[promoClubId] : undefined;
      if (promoClubId && cStats) {
        eco.clubFormationStats[promoClubId] = {
          ...cStats,
          graduatesPromoted: cStats.graduatesPromoted + 1,
          topRevealedPlayerIds: cStats.topRevealedPlayerIds.includes(pid)
            ? cStats.topRevealedPlayerIds
            : [pid, ...cStats.topRevealedPlayerIds].slice(0, 8),
        };
      }
    }

    // B1. Track Pro Debut, Titles, Peak, Position/Profile Adaptations, Slumps & Recoveries
    if (!isRet && !isYouth && isSeniorSquadPlayer(updated)) {
      const lastCareer = updated.careerHistory[updated.careerHistory.length - 1];
      const playedFinished = lastCareer && lastCareer.season === finishedSeason && lastCareer.matches > 0;
      let nextMilestones = updated.careerMilestones || [];
      let nextTitles = updated.titlesWon ?? 0;
      let nextPeakOvr = Math.max(updated.peakOverall ?? updated.overall, updated.overall);
      let nextPeakSeason = updated.peakSeason ?? finishedSeason;
      if (updated.overall > (updated.peakOverall ?? 0)) {
        nextPeakOvr = updated.overall;
        nextPeakSeason = finishedSeason;
      }

      if (playedFinished && updated.proDebutSeason === undefined && club) {
        nextMilestones = appendCareerMilestone(nextMilestones, {
          id: `ms_debut_${finishedSeason}_${pid}`,
          season: finishedSeason,
          kind: 'estreia_pro',
          title: `Estreia profissional no ${club.shortName}`,
          detail: `Disputou ${lastCareer.matches} jogos com média ${lastCareer.avgRating.toFixed(1)} aos ${updated.age - 1} anos.`,
          clubId: club.id,
          clubName: club.name,
        });
        const isTier1 = leagueById[club.leagueId]?.tier === 1;
        const originCountry =
          (formation.formativeStints[0] &&
            nextClubs[formation.formativeStints[0].clubId]?.country) ||
          updated.nationality ||
          'Brasil';
        const cityKey = makeCityMemoryKey(formation.originCity, originCountry);
        if (cityKey === hometownUserKey) {
          townProDebuts += 1;
          if (isTier1 || updated.overall >= 74) townTopPros += 1;
        }
        upsertRegionalMemory(
          eco.regionalMemory,
          formation.originCity,
          originCountry,
          formation.originRegion,
          {
            projectOrClub: formation.originProjectOrClub,
            revealedProDelta: 1,
            topTierProDelta: isTier1 ? 1 : 0,
            notablePlayer: {
              playerId: pid,
              playerName: updated.name,
              clubName: club.name,
              peakOverall: nextPeakOvr,
              season: finishedSeason,
            },
          },
        );
        updated = {
          ...updated,
          proDebutSeason: finishedSeason,
          proDebutClubId: club.id,
          proDebutClubName: club.name,
        };
        changed = true;
      }

      if (club && championClubIds.has(club.id) && playedFinished) {
        nextTitles += 1;
        nextMilestones = appendCareerMilestone(nextMilestones, {
          id: `ms_title_${finishedSeason}_${pid}`,
          season: finishedSeason,
          kind: 'titulo',
          title: `Campeão com o ${club.shortName}`,
          detail: `Conquistou título na Temporada ${finishedSeason} atuando em ${lastCareer.matches} partidas.`,
          clubId: club.id,
          clubName: club.name,
        });
        changed = true;
      }

      if (awardMvpIds.has(pid) || awardYoungIds.has(pid)) {
        nextMilestones = appendCareerMilestone(nextMilestones, {
          id: `ms_award_${finishedSeason}_${pid}`,
          season: finishedSeason,
          kind: 'premio',
          title: awardMvpIds.has(pid)
            ? `Melhor da Temporada (${finishedSeason})`
            : `Revelação da Temporada (${finishedSeason})`,
          detail: `Reconhecido entre os principais destaques da divisão pelo ${club?.name || 'clube'}.`,
          clubId: club?.id,
          clubName: club?.name,
        });
        changed = true;
      }

      // Position/function adaptation when veterans retool or versatile youngsters evolve
      let nextRole = updated.role;
      let nextSecondary = updated.secondaryPositions;
      const inferredRole = mapProfileToTacticalRole(updated.playingProfile, updated.position);
      if (inferredRole !== updated.role) {
        nextRole = inferredRole;
        nextMilestones = appendCareerMilestone(nextMilestones, {
          id: `ms_role_${finishedSeason}_${pid}`,
          season: finishedSeason,
          kind: 'mudanca_funcao',
          title: `Evolução tática: ${updated.playingProfile}`,
          detail: `Passou a atuar como ${inferredRole} nesta fase da carreira.`,
          clubId: club?.id,
          clubName: club?.name,
        });
        changed = true;
      }

      // Balanced slumps & recoveries (zero aggregate inflation across ecosystem)
      let nextOverall = updated.overall;
      let nextMorale = updated.morale;
      let nextTrajectory: CareerTrajectoryState = updated.careerTrajectoryState || 'consolidado';
      const prof = updated.personality?.professionalism ?? 65;
      const prevWasSlump = nextTrajectory === 'oscilacao';
      const avgRating = lastCareer?.avgRating || 6.5;

      if (
        updated.age >= 21 &&
        updated.age <= 29 &&
        !prevWasSlump &&
        ((playedFinished && avgRating > 0 && avgRating < 6.22) ||
          (updated.morale < 56 && deterministicUnitSigned(worldSeed, nextSeason, `${pid}_sl`) > 0.72))
      ) {
        nextTrajectory = 'oscilacao';
        if (nextOverall > 60 && rng() < 0.35) {
          nextOverall = nextOverall - 1;
        }
        nextMorale = clamp(nextMorale - 5, 42, 95);
        nextMilestones = appendCareerMilestone(nextMilestones, {
          id: `ms_slump_${finishedSeason}_${pid}`,
          season: finishedSeason,
          kind: 'oscilacao',
          title: 'Oscilação de rendimento',
          detail: 'Enfrentou sequência irregular de atuações e busca retomada de confiança.',
          clubId: club?.id,
          clubName: club?.name,
        });
        changed = true;
      } else if (
        prevWasSlump &&
        ((playedFinished && avgRating >= 6.65) || prof >= 72 || rng() < 0.45)
      ) {
        nextTrajectory = 'recuperacao';
        if (nextOverall < Math.min(updated.potential, nextPeakOvr) && rng() < 0.42) {
          nextOverall = nextOverall + 1;
        }
        nextMorale = clamp(nextMorale + 7, 55, 95);
        nextMilestones = appendCareerMilestone(nextMilestones, {
          id: `ms_rec_${finishedSeason}_${pid}`,
          season: finishedSeason,
          kind: 'recuperacao',
          title: 'Volta por cima no rendimento',
          detail: `Recuperou o bom futebol após fase turbulenta no ${club?.shortName || 'elenco'}.`,
          clubId: club?.id,
          clubName: club?.name,
        });
        changed = true;
      } else {
        const peakAgeEnd = updated.position === 'GOL' ? 32 : 29;
        nextTrajectory =
          updated.age <= 22
            ? 'ascensao'
            : updated.age <= peakAgeEnd
              ? nextOverall >= 78
                ? 'auge'
                : 'consolidado'
              : 'declinio';
      }

      // Check breakthrough revelation & promise bust for World History highlights
      if (
        club &&
        updated.age <= 22 &&
        (updated.isHomegrown || formation.originTier === 'projeto_local' || formation.originTier === 'clube_pequeno') &&
        nextOverall >= 76 &&
        nextSeason > 1
      ) {
        const revId = `hl_rev_${finishedSeason}_${pid}`;
        if (!highlightSet.has(revId)) {
          topRevelationsThisSeason.push({
            player: updated,
            club,
            score:
              nextOverall +
              (formation.originTier === 'projeto_local' || formation.originTier === 'clube_pequeno'
                ? 5
                : 0),
          });
        }
      } else if (
        club &&
        updated.age >= 24 &&
        updated.age <= 26 &&
        formation.originTier === 'clube_grande' &&
        updated.isHomegrown &&
        nextOverall <= 64 &&
        nextOverall <= nextPeakOvr - 1 &&
        rng() < 0.12
      ) {
        const bustId = `hl_bust_${pid}`;
        if (!highlightSet.has(bustId)) {
          highlightSet.add(bustId);
          eco.history.notableHighlights.unshift({
            id: bustId,
            season: finishedSeason,
            kind: 'grande_fracasso',
            playerId: pid,
            playerName: updated.name,
            clubId: club.id,
            clubName: club.name,
            originCity: formation.originCity,
            headline: `Promessa estagnada: ${updated.name} não confirma projeção no ${club.shortName}`,
            detail: `Revelado na academia do ${club.name}, chegou aos ${updated.age} anos sem corresponder às expectativas iniciais.`,
          });
        }
      }

      if (
        changed ||
        nextMilestones !== updated.careerMilestones ||
        nextTitles !== (updated.titlesWon ?? 0) ||
        nextTrajectory !== updated.careerTrajectoryState ||
        nextOverall !== updated.overall
      ) {
        updated = {
          ...updated,
          overall: nextOverall,
          morale: nextMorale,
          role: nextRole,
          secondaryPositions: nextSecondary,
          peakOverall: nextPeakOvr,
          peakSeason: nextPeakSeason,
          titlesWon: nextTitles,
          careerMilestones: nextMilestones,
          careerTrajectoryState: nextTrajectory,
        };
        changed = true;
      }
    }

    // B2. Newly retired player archival + Hall of Fame / Club Idols / Small Origin Stars
    if (isRet && updated.retiredSeason === finishedSeason) {
      newlyRetiredCount += 1;
      const totalMatches = updated.careerHistory.reduce((s, h) => s + h.matches, 0);
      const totalGoals = updated.careerHistory.reduce((s, h) => s + h.goals, 0);
      const totalAssists = updated.careerHistory.reduce((s, h) => s + h.assists, 0);
      const peakOvr = Math.max(updated.peakOverall ?? updated.overall, updated.overall);
      const titlesWon = updated.titlesWon ?? 0;

      // Determine primary club from careerHistory appearances
      const clubCounts = new Map<string, number>();
      for (const h of updated.careerHistory) {
        if (h.clubName && h.clubName !== 'Agente Livre') {
          clubCounts.set(h.clubName, (clubCounts.get(h.clubName) || 0) + Math.max(1, h.matches));
        }
      }
      let primaryClubName = updated.proDebutClubName || formation.formativeStints[0]?.clubName || 'Futebol Brasileiro';
      let bestCount = -1;
      for (const [cName, cnt] of clubCounts.entries()) {
        if (cnt > bestCount) {
          bestCount = cnt;
          primaryClubName = cName;
        }
      }
      const primaryClubObj = clubByName.get(primaryClubName);

      const retMilestones = appendCareerMilestone(updated.careerMilestones, {
        id: `ms_ret_${finishedSeason}_${pid}`,
        season: finishedSeason,
        kind: 'aposentadoria',
        title: `Aposentadoria aos ${updated.age} anos`,
        detail: `Encerrou a carreira após ${totalMatches} jogos oficiais, ${totalGoals} gols e ${titlesWon} título(s).`,
        clubId: primaryClubObj?.id,
        clubName: primaryClubName,
      });

      const isSmallOriginStar =
        (formation.originTier === 'projeto_local' || formation.originTier === 'clube_pequeno') &&
        peakOvr >= 76 &&
        totalMatches >= 60;
      const isClubIdol =
        (clubCounts.size <= 3 && totalMatches >= 115 && peakOvr >= 74) || titlesWon >= 2;
      const isWorldLegend = peakOvr >= 83 || (titlesWon >= 3 && peakOvr >= 78);

      if ((isWorldLegend || isClubIdol || isSmallOriginStar) && !hallOfFameMap.has(pid)) {
        const category: HistoricalPlayerEntry['category'] = isWorldLegend
          ? 'lenda'
          : isSmallOriginStar
            ? 'origem_modesta'
            : 'idolo';
        const hofEntry: HistoricalPlayerEntry = {
          playerId: pid,
          playerName: updated.name,
          position: updated.position,
          nationality: updated.nationality,
          originCity: formation.originCity,
          originProjectOrClub: formation.originProjectOrClub,
          originTier: formation.originTier,
          primaryClubId: primaryClubObj?.id || formation.formativeStints[0]?.clubId || '',
          primaryClubName,
          formativeClubNames: formation.formativeStints.map((s) => s.clubName),
          category,
          peakOverall: peakOvr,
          totalMatches,
          totalGoals,
          totalAssists,
          titlesWon,
          retiredSeason: finishedSeason,
          summary: `Revelado em ${formation.originCity} (${formation.originProjectOrClub}), disputou ${totalMatches} jogos (${totalGoals}G/${totalAssists}A) e marcou época no ${primaryClubName}.`,
        };
        hallOfFameMap.set(pid, hofEntry);
        if (isWorldLegend || isSmallOriginStar) {
          retiredLegendsThisSeason.push(hofEntry);
        }
      }

      updated = {
        ...updated,
        activeLoan: null,
        careerMilestones: retMilestones,
        careerTrajectoryState: 'aposentado',
      };
      changed = true;
    }

    if (changed) {
      nextPlayers[pid] = updated;
    }
  }

  // Record top 1–2 revelations of the finished season without spamming highlights
  topRevelationsThisSeason.sort((a, b) => b.score - a.score);
  for (const rev of topRevelationsThisSeason.slice(0, 2)) {
    const revId = `hl_rev_${finishedSeason}_${rev.player.id}`;
    const form = rev.player.formationRecord!;
    highlightSet.add(revId);
    eco.history.notableHighlights.unshift({
      id: revId,
      season: finishedSeason,
      kind:
        form.originTier === 'projeto_local' || form.originTier === 'clube_pequeno'
          ? 'origem_pequena'
          : 'grande_revelacao',
      playerId: rev.player.id,
      playerName: rev.player.name,
      clubId: rev.club.id,
      clubName: rev.club.name,
      originCity: form.originCity,
      headline: `${rev.player.name} brilha após sair de ${form.originCity}`,
      detail: `Originário de ${form.originProjectOrClub}, firmou-se no ${rev.club.name} com apenas ${rev.player.age} anos.`,
    });
  }

  // Merge Hall of Fame (top 120 ordered by prestige)
  eco.history.hallOfFame = Array.from(hallOfFameMap.values())
    .sort(
      (a, b) =>
        b.peakOverall * 2 +
        b.titlesWon * 6 +
        b.totalMatches * 0.04 -
        (a.peakOverall * 2 + a.titlesWon * 6 + a.totalMatches * 0.04),
    )
    .slice(0, MAX_HALL_OF_FAME);

  // Build temporary intermediate state before C (AI Market & Contracts & Reinvestment)
  // Step C1: Index active senior squads once in O(P)
  const seniorByClub = new Map<string, Player[]>();
  for (const cid of Object.keys(nextClubs)) {
    seniorByClub.set(cid, []);
  }
  const activeSeniorsList: Player[] = [];
  for (const pid of Object.keys(nextPlayers)) {
    const p = nextPlayers[pid];
    if (!isSeniorSquadPlayer(p)) continue;
    activeSeniorsList.push(p);
    if (p.clubId && seniorByClub.has(p.clubId)) {
      seniorByClub.get(p.clubId)!.push(p);
    }
  }

  // Step C2: AI Contract renewals & smart market listing (financially grounded)
  const sortedAiClubIds = Object.keys(nextClubs)
    .filter((cid) => cid !== baseState.userClubId)
    .sort();
  const effectiveWagesByClubC2 = computeAllClubsEffectiveWeeklyWages(nextPlayers);

  for (const cid of sortedAiClubIds) {
    const club = nextClubs[cid];
    const squad = seniorByClub.get(cid) || [];
    const profile = getClubManagementProfile(club, worldSeed);
    const snap = params.financialSnapshotsByClub?.[cid];
    const weeklyRev =
      snap?.totalExpectedWeeklyRevenue ??
      Math.max(120_000, club.tvRightsWeekly + club.sponsorWeekly);
    let currentWages = effectiveWagesByClubC2.get(cid) ?? 0;

    // Contractual relegation wage clause (-18%) on contracted senior players above division norm
    if (params.relegatedClubIds?.has(cid)) {
      const avgNormWage = Math.max(4_000, (weeklyRev * 0.72) / Math.max(18, squad.length));
      for (let i = 0; i < squad.length; i++) {
        const p = squad[i];
        if (p.activeLoan && p.activeLoan.loanClubId === cid) continue;
        if (p.wage > avgNormWage) {
          const reducedWage = Math.max(2_500, Math.round((p.wage * 0.82) / 500) * 500);
          const delta = p.wage - reducedWage;
          if (delta > 0) {
            const adjusted: Player = { ...p, wage: reducedWage };
            nextPlayers[p.id] = adjusted;
            squad[i] = adjusted;
            currentWages = Math.max(0, currentWages - delta);
          }
        }
      }
    }

    const sustainablePayrollCeiling = weeklyRev * 0.82 * profile.wageDiscipline;
    const isCritical =
      snap?.financialHealth === 'critica' ||
      club.balance < 0 ||
      currentWages > weeklyRev * 1.08;
    const isPressured =
      isCritical ||
      snap?.financialHealth === 'pressionada' ||
      currentWages > weeklyRev * 0.92;
    const maxAffordablePlayerWage = Math.max(
      4_000,
      Math.round((weeklyRev * 0.135 * profile.wageDiscipline) / 500) * 500,
    );

    for (let i = 0; i < squad.length; i++) {
      const p = squad[i];
      if (p.activeLoan) continue;
      // Renew valuable starters or young prospects whose contract is running down — respecting real solvency
      const isValuable =
        p.overall >= club.reputation - 5 ||
        (p.age <= 22 && p.overall >= club.reputation - 11);
      if (p.contractYears <= 1 && isValuable) {
        const marketTargetWage = calculateWeeklyWage(p.overall);
        const capWage = isCritical
          ? Math.min(p.wage, Math.round(maxAffordablePlayerWage * 0.82))
          : isPressured
            ? Math.min(Math.round(p.wage * 1.04), maxAffordablePlayerWage)
            : Math.min(maxAffordablePlayerWage, Math.round(marketTargetWage * (0.94 + (profile.wageDiscipline - 0.9) * 0.4)));
        const proposedWage = Math.max(2_500, Math.round(capWage / 500) * 500);
        const projectedPayroll = currentWages - p.wage + proposedWage;
        const canAffordRenewal =
          !isCritical &&
          club.balance > 250_000 &&
          projectedPayroll <= sustainablePayrollCeiling * 1.06 &&
          proposedWage >= marketTargetWage * 0.62;

        if (canAffordRenewal) {
          const renewed: Player = {
            ...p,
            contractYears: p.age <= 24 ? 4 : p.age <= 29 ? 3 : 2,
            wage: proposedWage,
            isTransferListed: false,
          };
          nextPlayers[p.id] = renewed;
          squad[i] = renewed;
          currentWages = projectedPayroll;
        } else if (squad.length > MIN_PROFESSIONAL_SQUAD_SIZE && p.promotedSeason !== nextSeason) {
          // Cannot afford renewal -> showcase on market instead of bleeding wages
          const listed: Player = { ...p, isTransferListed: true };
          nextPlayers[p.id] = listed;
          squad[i] = listed;
        }
      } else if (
        squad.length > MIN_PROFESSIONAL_SQUAD_SIZE &&
        p.promotedSeason !== nextSeason &&
        !p.isTransferListed &&
        p.overall >= club.reputation - 8 &&
        p.age >= 19 &&
        p.age <= 25 &&
        (club.reputation < 78 || profile.archetype === 'formadora_vendedora') &&
        rng() < (profile.archetype === 'formadora_vendedora' ? 0.24 : 0.14)
      ) {
        // Selling/developer clubs showcase emerging assets when deep enough
        const listed: Player = { ...p, isTransferListed: true };
        nextPlayers[p.id] = listed;
        squad[i] = listed;
      }
    }

    // Distressed AI clubs proactively list highest-wage sellable assets to relieve payroll
    if (isPressured && squad.length > MIN_PROFESSIONAL_SQUAD_SIZE) {
      const listTargetCount = isCritical ? 3 : 1;
      const candidates = squad
        .filter(
          (p) =>
            !p.activeLoan &&
            !p.isTransferListed &&
            p.promotedSeason !== nextSeason &&
            p.position !== 'GOL' &&
            p.age <= 32,
        )
        .sort((a, b) => b.wage - a.wage || b.marketValue - a.marketValue);
      let listedCount = 0;
      for (const cand of candidates) {
        if (listedCount >= listTargetCount) break;
        const listed: Player = { ...cand, isTransferListed: true };
        nextPlayers[cand.id] = listed;
        const idx = squad.findIndex((x) => x.id === cand.id);
        if (idx >= 0) squad[idx] = listed;
        listedCount += 1;
      }

      // Severe deficit restructuring: mutually release up to 2 highest-wage non-core surplus players
      // AND renegotiate overpaid contracts down (-12%) during formal debt restructuring (preserving min squad size)
      if (club.balance < 0 && currentWages > weeklyRev * 1.02) {
        const minRes = snap?.minCashReserve ?? 1_500_000;
        if (club.balance < -minRes * 2 && currentWages > weeklyRev * 1.05) {
          const normWage = Math.max(4_000, (weeklyRev * 0.72) / Math.max(18, squad.length));
          for (let i = 0; i < squad.length; i++) {
            const p = squad[i];
            if (p.activeLoan && p.activeLoan.loanClubId === cid) continue;
            if (p.wage > normWage * 1.05) {
              const cutWage = Math.max(2_500, Math.round((p.wage * 0.88) / 500) * 500);
              const saved = p.wage - cutWage;
              if (saved > 0) {
                const restructured: Player = { ...p, wage: cutWage };
                nextPlayers[p.id] = restructured;
                squad[i] = restructured;
                currentWages = Math.max(0, currentWages - saved);
              }
            }
          }
        }

        if (squad.length > MIN_PROFESSIONAL_SQUAD_SIZE + 2 && currentWages > weeklyRev * 1.02) {
          const starterSet = new Set(club.tactics.starterIds);
          const gkCount = squad.filter((p) => p.position === 'GOL').length;
          let releasedCount = 0;
          const releaseCandidates = [...squad]
            .filter(
              (p) =>
                !p.activeLoan &&
                p.promotedSeason !== nextSeason &&
                !starterSet.has(p.id) &&
                (p.position !== 'GOL' || gkCount > 2) &&
                p.wage > maxAffordablePlayerWage * 0.75,
            )
            .sort((a, b) => b.wage - a.wage);

          for (const rc of releaseCandidates) {
            if (releasedCount >= 2 || squad.length <= MIN_PROFESSIONAL_SQUAD_SIZE + 1) break;
            if (currentWages <= weeklyRev * 0.96) break;
            const released: Player = {
              ...rc,
              clubId: null,
              contractYears: 0,
              isTransferListed: false,
              transferRequested: false,
            };
            nextPlayers[rc.id] = released;
            const idx = squad.findIndex((x) => x.id === rc.id);
            if (idx >= 0) squad.splice(idx, 1);
            currentWages = Math.max(0, currentWages - rc.wage);
            releasedCount += 1;
          }
        }
      }
    }
  }

  // Also apply standard contractual relegation wage clause if user club was relegated (equal rules)
  const userClubId = params.state.userClubId;
  if (params.relegatedClubIds?.has(userClubId)) {
    const uClub = nextClubs[userClubId];
    const uSquad = seniorByClub.get(userClubId) || [];
    const uSnap = params.financialSnapshotsByClub?.[userClubId];
    const uRev =
      uSnap?.totalExpectedWeeklyRevenue ??
      Math.max(120_000, (uClub?.tvRightsWeekly ?? 0) + (uClub?.sponsorWeekly ?? 0));
    const uAvgNorm = Math.max(4_000, (uRev * 0.72) / Math.max(18, uSquad.length));
    for (const p of uSquad) {
      if (p.activeLoan && p.activeLoan.loanClubId === userClubId) continue;
      if (p.wage > uAvgNorm) {
        const reducedWage = Math.max(2_500, Math.round((p.wage * 0.82) / 500) * 500);
        if (reducedWage < p.wage) {
          nextPlayers[p.id] = { ...p, wage: reducedWage };
        }
      }
    }
  }

  // Step C3: Recompute multi-club market interest tags deterministically
  const buyersSorted = sortedAiClubIds
    .map((cid) => nextClubs[cid])
    .filter((c) => c.transferBudget >= 500_000 && c.balance >= 1_200_000)
    .sort((a, b) => b.transferBudget - a.transferBudget || a.id.localeCompare(b.id));

  const topTierInterest = [...activeSeniorsList]
    .filter(
      (p) =>
        !p.activeLoan &&
        p.age <= 29 &&
        p.promotedSeason !== nextSeason &&
        (p.age <= 22 ? p.overall >= 62 : p.overall >= 69),
    )
    .sort(
      (a, b) =>
        b.overall - b.age * 0.45 - (a.overall - a.age * 0.45) || a.id.localeCompare(b.id),
    )
    .slice(0, 70);

  const seenInterestIds = new Set(topTierInterest.map((p) => p.id));
  const accessibleInterest = [...activeSeniorsList]
    .filter(
      (p) =>
        !seenInterestIds.has(p.id) &&
        !p.activeLoan &&
        p.age <= 25 &&
        p.promotedSeason !== nextSeason &&
        p.overall >= 58 &&
        p.marketValue <= 12_000_000,
    )
    .sort((a, b) => b.overall - a.overall || a.age - b.age || a.id.localeCompare(b.id))
    .slice(0, 80);

  const interestTargets = [...topTierInterest, ...accessibleInterest];

  const interestMap = new Map<string, string[]>();
  for (const target of interestTargets) {
    const pickedClubs: string[] = [];
    const originCountry = target.clubId ? nextClubs[target.clubId]?.country : 'Brasil';
    for (let bIdx = 0; bIdx < buyersSorted.length && pickedClubs.length < 3; bIdx++) {
      const candBuyer = buyersSorted[(bIdx + target.overall + target.age) % buyersSorted.length];
      if (candBuyer.id === target.clubId) continue;
      if (candBuyer.transferBudget < target.marketValue * 0.65) continue;
      if (candBuyer.reputation < target.overall - 6 && originCountry !== candBuyer.country) continue;
      if (rng() < 0.45) pickedClubs.push(candBuyer.id);
    }
    if (pickedClubs.length > 0) {
      interestMap.set(target.id, pickedClubs);
    }
  }

  // Re-attach interest tags before valuing transfers
  for (const p of activeSeniorsList) {
    const nextInterest = interestMap.get(p.id) || [];
    if (
      (p.marketInterestClubIds?.length || 0) !== nextInterest.length ||
      nextInterest.some((id, idx) => p.marketInterestClubIds?.[idx] !== id)
    ) {
      const updatedP: Player = {
        ...nextPlayers[p.id],
        marketInterestClubIds: nextInterest,
      };
      nextPlayers[p.id] = updatedP;
      if (updatedP.clubId && seniorByClub.has(updatedP.clubId)) {
        const arr = seniorByClub.get(updatedP.clubId)!;
        const posIdx = arr.findIndex((x) => x.id === updatedP.id);
        if (posIdx >= 0) arr[posIdx] = updatedP;
      }
    }
  }

  // Step C4/C5 (Consolidated): AI-to-AI transfers and loans are now orchestrated exclusively
  // by autonomousMarketEngine.ts (advanceAutonomousMarketSeason / advanceAutonomousMarketRound),
  // using applyPermanentTransferWithEcosystem() and executeLoanAgreement().
  // Here we only preserve the workingState container and derive finished-season chronicle stats
  // from the single source of truth in state.autonomousMarket.moves.
  const workingState: GameState = {
    ...baseState,
    clubs: nextClubs,
    players: nextPlayers,
    finances: nextFinances,
    ecosystem: eco,
  };

  const finishedSeasonMoves = (baseState.autonomousMarket?.moves || []).filter(
    (m) => m.season === finishedSeason && !m.involvesUser,
  );
  let windowTransfersCount = 0;
  let windowLoansCount = 0;
  let windowTransferVolume = 0;
  let topWindowTransfer: { name: string; from: string; to: string; fee: number } | null = null;
  for (const mv of finishedSeasonMoves) {
    if (mv.kind === 'emprestimo') {
      windowLoansCount += 1;
    } else if (mv.kind === 'compra') {
      windowTransfersCount += 1;
      windowTransferVolume += mv.agreedFee;
      if (!topWindowTransfer || mv.agreedFee > topWindowTransfer.fee) {
        topWindowTransfer = {
          name: mv.playerName,
          from: mv.fromClubName,
          to: mv.toClubName,
          fee: mv.agreedFee,
        };
      }
    }
  }
  const windowSolidarityPaid = eco.compensationLedger
    .filter((entry) => entry.season === finishedSeason && entry.mechanism === 'solidariedade')
    .reduce((sum, entry) => sum + entry.amount, 0);

  // Step C6: Organic Infrastructure Reinvestment Across All Tiers & Real Financial Budget Calibration
  const finalClubs = workingState.clubs;
  const finalEco = workingState.ecosystem!;

  for (const cid of sortedAiClubIds) {
    let c = finalClubs[cid];
    const cStats = finalEco.clubFormationStats[cid];
    const leagueTier = leagueById[c.leagueId]?.tier ?? 2;
    const profile = getClubManagementProfile(c, worldSeed);
    const snap = params.financialSnapshotsByClub?.[cid];
    const weeklyRev =
      snap?.totalExpectedWeeklyRevenue ??
      Math.max(120_000, c.tvRightsWeekly + c.sponsorWeekly);
    const committedOutflows = snap?.totalCommittedOutflows ?? 0;

    // Solvent clubs across ALL tiers invest surplus cash into real existing structures (CT, analytics, stadium)
    const minReserve =
      snap?.minCashReserve ??
      (leagueTier === 4 ? 1_200_000 : leagueTier === 3 ? 3_000_000 : leagueTier === 2 ? 8_000_000 : 22_000_000);
    const tierCostFactor =
      leagueTier === 4 ? 0.55 : leagueTier === 3 ? 0.8 : leagueTier === 2 ? 1.15 : c.country === 'Brasil' ? 1.85 : 2.6;
    const isFinanciallySolid =
      c.balance - committedOutflows > minReserve * 1.4 &&
      (snap ? snap.expectedWeeklyNetCashflow >= -weeklyRev * 0.04 : true);

    if (isFinanciallySolid) {
      const trainingTarget = c.reputation >= 84 ? 5 : c.reputation >= 74 ? 4 : c.reputation >= 64 ? 3 : 2;
      const analyticsTarget = c.reputation >= 82 ? 5 : c.reputation >= 72 ? 4 : c.reputation >= 64 ? 3 : 2;
      const maxStadiumTarget =
        c.reputation >= 85 ? 72_000 : c.reputation >= 76 ? 54_000 : c.reputation >= 67 ? 38_000 : 24_000;

      const trainingUpgradeCost = Math.round(2_400_000 * c.facilities.training * tierCostFactor);
      const analyticsUpgradeCost = Math.round(1_800_000 * c.facilities.analytics * tierCostFactor);
      const stadiumExpansionCost = Math.round(
        (5_500_000 + Math.round(c.stadiumCapacity * 140)) * tierCostFactor,
      );

      if (
        c.facilities.training < trainingTarget &&
        c.balance - committedOutflows > minReserve * 1.5 + trainingUpgradeCost &&
        rng() < 0.42
      ) {
        c = {
          ...c,
          balance: c.balance - trainingUpgradeCost,
          facilities: { ...c.facilities, training: c.facilities.training + 1 },
          reputation: clamp(c.reputation + (c.reputation < 75 ? 1 : 0), 50, 95),
        };
      } else if (
        c.facilities.analytics < analyticsTarget &&
        c.balance - committedOutflows > minReserve * 1.5 + analyticsUpgradeCost &&
        rng() < 0.38
      ) {
        c = {
          ...c,
          balance: c.balance - analyticsUpgradeCost,
          facilities: { ...c.facilities, analytics: c.facilities.analytics + 1 },
        };
      } else if (
        c.stadiumCapacity < maxStadiumTarget &&
        c.balance - committedOutflows > minReserve * 2.2 + stadiumExpansionCost &&
        rng() < 0.25
      ) {
        const capacityGain = leagueTier === 1 ? 3_500 : leagueTier === 2 ? 2_200 : 1_400;
        c = {
          ...c,
          balance: c.balance - stadiumExpansionCost,
          stadiumCapacity: Math.min(82_000, c.stadiumCapacity + capacityGain),
        };
      }
    }

    // Calibrate AI transferBudget & wageBudget from REAL net cash after commitments and recurring revenue
    const availableAfterCommitments = Math.max(0, c.balance - committedOutflows - minReserve * 0.55);
    let nextTransferBudget = 0;
    if (c.balance > 0 && availableAfterCommitments > 0) {
      const sustainableBudget = Math.round(
        availableAfterCommitments * (0.42 * profile.spendingAppetite) +
          Math.max(0, snap?.expectedWeeklyNetCashflow ?? 0) * 6,
      );
      const blended =
        Math.round((Math.min(c.transferBudget, availableAfterCommitments) * 0.35 + sustainableBudget * 0.65) / 50_000) *
        50_000;
      nextTransferBudget = clamp(blended, 0, Math.min(260_000_000, Math.round(availableAfterCommitments * 0.85)));
    }

    const nextWageBudget = Math.max(
      80_000,
      Math.round((weeklyRev * (0.76 * profile.wageDiscipline)) / 5_000) * 5_000,
    );

    // Update formative reputation & season reputation history snapshot
    if (cStats) {
      const targetRep = clamp(
        Math.round(
          c.reputation * 0.5 +
            c.facilities.youth * 6.5 +
            Math.min(18, cStats.graduatesPromoted * 0.65) +
            Math.min(12, cStats.graduatesSold * 1.4) +
            Math.min(8, cStats.totalSolidarityEarned / 600_000),
        ),
        24,
        98,
      );
      const nextFormRep = Math.round(cStats.formativeReputation * 0.7 + targetRep * 0.3);
      const nextHistory = [
        ...cStats.reputationHistory.filter((r) => r.season !== nextSeason),
        { season: nextSeason, reputation: nextFormRep },
      ].slice(-60);
      finalEco.clubFormationStats[cid] = {
        ...cStats,
        formativeReputation: nextFormRep,
        reputationHistory: nextHistory,
      };
    }

    finalClubs[cid] = {
      ...c,
      transferBudget: nextTransferBudget,
      wageBudget: nextWageBudget,
    };
  }

  // Also record user club formative reputation snapshot for history chart
  const userStats = finalEco.clubFormationStats[baseState.userClubId];
  const finalUserClub = finalClubs[baseState.userClubId];
  if (userStats && finalUserClub) {
    const targetRep = clamp(
      Math.round(
        finalUserClub.reputation * 0.5 +
          finalUserClub.facilities.youth * 6.5 +
          Math.min(18, userStats.graduatesPromoted * 0.65) +
          Math.min(12, userStats.graduatesSold * 1.4) +
          Math.min(8, userStats.totalSolidarityEarned / 600_000),
      ),
      24,
      98,
    );
    const nextUserFormRep = Math.round(userStats.formativeReputation * 0.65 + targetRep * 0.35);
    finalEco.clubFormationStats[finalUserClub.id] = {
      ...userStats,
      formativeReputation: nextUserFormRep,
      reputationHistory: [
        ...userStats.reputationHistory.filter((r) => r.season !== nextSeason),
        { season: nextSeason, reputation: nextUserFormRep },
      ].slice(-60),
    };
  }

  // Step D1: Recompute market values across all active senior players in O(P)
  const finalPlayers = workingState.players;
  let sumSeniorMarketValue = 0;
  let countSeniorMarketValue = 0;
  const finalSeniorByClub = new Map<string, Player[]>();
  for (const cid of modifiedLineupClubs) {
    finalSeniorByClub.set(cid, []);
  }

  for (const pid in finalPlayers) {
    const p = finalPlayers[pid];
    if (p.careerStatus === 'retired' || p.squadLevel === 'youth' || !isSeniorSquadPlayer(p)) {
      continue;
    }
    const c = p.clubId ? finalClubs[p.clubId] || null : null;
    const tier = c ? leagueById[c.leagueId]?.tier ?? 2 : 2;
    const cFormRep = c ? finalEco.clubFormationStats[c.id]?.formativeReputation ?? 60 : 55;
    const mv = computeEcosystemMarketValue({
      player: p,
      club: c,
      leagueTier: tier,
      season: nextSeason,
      worldSeed,
      clubFormationReputation: cFormRep,
    });
    const updatedP = mv !== p.marketValue ? { ...p, marketValue: mv } : p;
    if (mv !== p.marketValue) {
      finalPlayers[pid] = updatedP;
    }
    if (updatedP.clubId && modifiedLineupClubs.has(updatedP.clubId)) {
      finalSeniorByClub.get(updatedP.clubId)?.push(updatedP);
    }
    sumSeniorMarketValue += mv;
    countSeniorMarketValue += 1;
  }

  // Step D2: Rebuild lineups ONLY for clubs affected by window transfers/loans using O(1) lookup
  for (const cid of modifiedLineupClubs) {
    const club = finalClubs[cid];
    if (!club) continue;
    const squad = finalSeniorByClub.get(cid) || [];
    const { starterIds, benchIds } = autoPickBestLineup(squad, club.tactics.formation, 1, nextSeason);
    finalClubs[cid] = {
      ...club,
      tactics: {
        ...club.tactics,
        starterIds,
        benchIds,
      },
    };
  }

  // Step D3: Connect city / town feedback subtly when local products shine
  if (townProDebuts > 0 || townTopPros > 0) {
    nextTown = {
      ...nextTown,
      happiness: clamp(nextTown.happiness + Math.min(3, townProDebuts + townTopPros), 10, 100),
    };
  }

  // Step D4: Trim highlights & add season chronicle
  finalEco.history.notableHighlights = finalEco.history.notableHighlights.slice(0, MAX_HIGHLIGHTS);

  const avgSeniorMarketValue =
    countSeniorMarketValue > 0 ? Math.round(sumSeniorMarketValue / countSeniorMarketValue) : 0;

  const chronicle: SeasonEcosystemChronicle = {
    season: finishedSeason,
    transfersCount: windowTransfersCount,
    loansCount: windowLoansCount,
    totalTransferVolume: windowTransferVolume,
    totalSolidarityPaid: windowSolidarityPaid,
    retirementsCount: newlyRetiredCount,
    avgSeniorMarketValue,
    topTransferHeadline: topWindowTransfer
      ? `${topWindowTransfer.name} (${topWindowTransfer.from} → ${topWindowTransfer.to} · ${formatMoney(topWindowTransfer.fee)})`
      : undefined,
    topRevelationHeadline: topRevelationsThisSeason[0]
      ? `${topRevelationsThisSeason[0].player.name} (${topRevelationsThisSeason[0].club.shortName})`
      : undefined,
  };
  finalEco.history.seasonChronicles = [
    ...finalEco.history.seasonChronicles.filter((c) => c.season !== finishedSeason),
    chronicle,
  ].slice(-MAX_CHRONICLES);

  // Step D5: Generate at most 2 selective, high-significance news articles
  const selectiveNews: NewsArticle[] = [];
  if (topWindowTransfer && topWindowTransfer.fee >= 12_000_000) {
    selectiveNews.push(
      buildEcosystemNewsArticle({
        id: `news_eco_tr_s${nextSeason}`,
        season: nextSeason,
        round: 1,
        category: 'mercado',
        outlet: 'Portal Mercado FC',
        headline: `Negócio de peso na janela: ${topWindowTransfer.name} acerta com o ${topWindowTransfer.to} por ${formatMoney(topWindowTransfer.fee)}`,
        summary: `A movimentação entre ${topWindowTransfer.from} e ${topWindowTransfer.to} puxou o giro de ${formatMoney(windowTransferVolume)} no mercado e ativou ${formatMoney(windowSolidarityPaid)} em solidariedade na última janela.`,
        isBreaking: true,
      }),
    );
  }
  if (retiredLegendsThisSeason.length > 0 && selectiveNews.length < 2) {
    const leg = retiredLegendsThisSeason[0];
    selectiveNews.push(
      buildEcosystemNewsArticle({
        id: `news_eco_hof_s${nextSeason}_${leg.playerId}`,
        season: nextSeason,
        round: 1,
        category: 'desempenho',
        outlet: 'Gazeta do Gramado',
        headline: `Despedida de um ícone: ${leg.playerName} encerra a carreira e entra para o Hall da Fama`,
        summary: leg.summary,
        relatedPlayerId: leg.playerId,
      }),
    );
  } else if (topRevelationsThisSeason.length > 0 && selectiveNews.length < 2) {
    const rev = topRevelationsThisSeason[0];
    const originCity = rev.player.formationRecord?.originCity || 'base nacional';
    selectiveNews.push(
      buildEcosystemNewsArticle({
        id: `news_eco_rev_s${nextSeason}_${rev.player.id}`,
        season: nextSeason,
        round: 1,
        category: 'desempenho',
        outlet: 'Folha Regional',
        headline: `Da raiz ao topo: revelado em ${originCity}, ${rev.player.name} explode no ${rev.club.name}`,
        summary: `Aos ${rev.player.age} anos, o atleta simboliza o peso da rede formadora regional no ecossistema profissional.`,
        relatedClubId: rev.club.id,
        relatedPlayerId: rev.player.id,
      }),
    );
  }

  // Preserve seasonTransitionArticle at index 0 by inserting selective news right after it
  const prevNews = workingState.newsFeed || [];
  const mergedNews =
    selectiveNews.length > 0 && prevNews.length > 0
      ? [prevNews[0], ...selectiveNews, ...prevNews.slice(1)].slice(0, 60)
      : prevNews;

  // Keep loansReturnedCount used for potential diagnostics (zero lint unused error)
  if (loansReturnedCount > 0 && finalEco.history.seasonChronicles.length > 0) {
    const lastIdx = finalEco.history.seasonChronicles.length - 1;
    finalEco.history.seasonChronicles[lastIdx] = {
      ...finalEco.history.seasonChronicles[lastIdx],
      loansCount: Math.max(
        finalEco.history.seasonChronicles[lastIdx].loansCount,
        loansReturnedCount,
      ),
    };
  }

  return {
    ...workingState,
    clubs: finalClubs,
    players: finalPlayers,
    town: nextTown,
    newsFeed: mergedNews,
    finances: workingState.finances.slice(0, 95),
    ecosystem: finalEco,
  };
}

export function getClubFormationReputationBonus(
  state: GameState,
  clubId: string,
): number {
  const rep = state.ecosystem?.clubFormationStats[clubId]?.formativeReputation;
  if (rep === undefined) return 0;
  return clamp(Math.round((rep - 52) * 0.16), -2, 8);
}

export function getRegionCaptureQualityBonus(
  state: GameState,
  cityName: string,
  country = 'Brasil',
): number {
  const key = makeCityMemoryKey(cityName, country);
  const mem = state.ecosystem?.regionalMemory[key];
  if (!mem) return 0;
  return clamp(Math.round((mem.reputationScore - 35) * 0.06), 0, 4);
}
