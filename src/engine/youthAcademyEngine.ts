import {
  calculateMarketValue,
  calculateWeeklyWage,
  FIRST_NAMES_BY_REGION,
  LAST_NAMES_BY_REGION,
} from '../data/worldDatabase';
import {
  AttributeRange,
  Club,
  ClubYouthAcademy,
  FinancialRecord,
  GameState,
  League,
  Player,
  PlayerAttributes,
  PlayerSpecialTrait,
  Position,
  PotentialBand,
  YouthCategoryId,
  YouthCategoryStaff,
  YouthCategoryState,
  YouthContractType,
  YouthDevelopmentTrend,
  YouthOriginSource,
  YouthSeasonDevelopmentEntry,
  YouthStaffTier,
} from '../types/game';
import {
  ATTRIBUTE_LABELS_PT,
  AttributeKey,
  clamp,
  computeHiddenOverallFromAttributes,
  createSeededRng,
  derivePositionalIdentity,
  formatTenScale,
  inferPlayingProfile,
  mapProfileToTacticalRole,
} from './playerIdentityEngine';
import {
  estimateAttributesWithUncertainty,
  estimatePotentialBand,
} from './scoutingEngine';
import {
  generateProceduralPlayer,
  inferClubRegion,
  isPlayerActive,
  isPlayerRetired,
  isSeniorSquadPlayer,
  isUnattachedYouth,
  isYouthAcademyPlayer,
} from './worldPopulationEngine';

export const YOUTH_CATEGORY_ORDER: YouthCategoryId[] = [
  'sub15',
  'sub17',
  'sub18',
  'sub20',
];

export interface YouthCategorySpec {
  id: YouthCategoryId;
  label: string;
  minAge: number;
  maxAge: number;
  alertAge: number;
  entryAges: number[];
  unlockFacilityLevel: number;
  baseWeeklyOpCost: number;
  description: string;
}

export const YOUTH_CATEGORY_SPECS: Record<YouthCategoryId, YouthCategorySpec> = {
  sub15: {
    id: 'sub15',
    label: 'Sub-15',
    minAge: 13,
    maxAge: 15,
    alertAge: 15,
    entryAges: [13, 14, 15],
    unlockFacilityLevel: 4,
    baseWeeklyOpCost: 12_000,
    description: 'Iniciação competitiva, fundamentos técnicos e adaptação esportiva.',
  },
  sub17: {
    id: 'sub17',
    label: 'Sub-17',
    minAge: 15,
    maxAge: 17,
    alertAge: 17,
    entryAges: [15, 16],
    unlockFacilityLevel: 2,
    baseWeeklyOpCost: 19_000,
    description: 'Consolidação de perfil tático, leitura de jogo e maturação inicial.',
  },
  sub18: {
    id: 'sub18',
    label: 'Sub-18',
    minAge: 16,
    maxAge: 18,
    alertAge: 18,
    entryAges: [16, 17],
    unlockFacilityLevel: 3,
    baseWeeklyOpCost: 24_000,
    description: 'Transição competitiva intensa, definição posicional e carga física.',
  },
  sub20: {
    id: 'sub20',
    label: 'Sub-20',
    minAge: 18,
    maxAge: 20,
    alertAge: 20,
    entryAges: [18, 19],
    unlockFacilityLevel: 1,
    baseWeeklyOpCost: 30_000,
    description: 'Último degrau pré-profissional e vitrine direta para o elenco principal.',
  },
};

export interface YouthInfrastructureTierSpec {
  level: 1 | 2 | 3 | 4 | 5;
  name: string;
  unlockedCategories: YouthCategoryId[];
  capacityPerCategory: number;
  trainingBonus: number;
  devMultiplier: number;
  recoveryBonus: number;
  retentionBonus: number;
  weeklyMaintenance: number;
  baseUpgradeCost: number;
  summary: string;
}

export const YOUTH_INFRASTRUCTURE_TIERS: Record<number, YouthInfrastructureTierSpec> = {
  1: {
    level: 1,
    name: 'Base Rudimentar',
    unlockedCategories: ['sub20'],
    capacityPerCategory: 14,
    trainingBonus: 0,
    devMultiplier: 0.90,
    recoveryBonus: 2,
    retentionBonus: 0,
    weeklyMaintenance: 14_000,
    baseUpgradeCost: 1_200_000,
    summary: 'Campo simples e alojamento básico para manter o elenco Sub-20.',
  },
  2: {
    level: 2,
    name: 'Base Estruturada',
    unlockedCategories: ['sub17', 'sub20'],
    capacityPerCategory: 16,
    trainingBonus: 8,
    devMultiplier: 1.00,
    recoveryBonus: 4,
    retentionBonus: 8,
    weeklyMaintenance: 28_000,
    baseUpgradeCost: 2_200_000,
    summary: 'Campos dedicados e departamento juvenil para Sub-17 e Sub-20.',
  },
  3: {
    level: 3,
    name: 'Academia Regional',
    unlockedCategories: ['sub17', 'sub18', 'sub20'],
    capacityPerCategory: 18,
    trainingBonus: 16,
    devMultiplier: 1.10,
    recoveryBonus: 6,
    retentionBonus: 16,
    weeklyMaintenance: 48_000,
    baseUpgradeCost: 3_800_000,
    summary: 'Estrutura completa de transição com Sub-17, Sub-18 e Sub-20 simultâneos.',
  },
  4: {
    level: 4,
    name: 'Centro de Formação Nacional',
    unlockedCategories: ['sub15', 'sub17', 'sub18', 'sub20'],
    capacityPerCategory: 20,
    trainingBonus: 24,
    devMultiplier: 1.20,
    recoveryBonus: 8,
    retentionBonus: 26,
    weeklyMaintenance: 78_000,
    baseUpgradeCost: 6_200_000,
    summary: 'Ciclo completo da base (Sub-15 ao Sub-20) com fisiologia e metodologia própria.',
  },
  5: {
    level: 5,
    name: 'Academia de Referência',
    unlockedCategories: ['sub15', 'sub17', 'sub18', 'sub20'],
    capacityPerCategory: 22,
    trainingBonus: 32,
    devMultiplier: 1.30,
    recoveryBonus: 10,
    retentionBonus: 38,
    weeklyMaintenance: 115_000,
    baseUpgradeCost: 0,
    summary: 'Excelência em formação integral, retenção de talentos e acompanhamento individual.',
  },
};

export interface YouthStaffTierSpec {
  tier: YouthStaffTier;
  label: string;
  description: string;
  ratingRange: [number, number];
  weeklyCostMultiplier: number;
}

export const YOUTH_STAFF_TIERS: Record<YouthStaffTier, YouthStaffTierSpec> = {
  basica: {
    tier: 'basica',
    label: 'Comissão Básica',
    description: 'Treinadores locais de custo reduzido, foco em rotina competitiva básica.',
    ratingRange: [48, 63],
    weeklyCostMultiplier: 0.65,
  },
  qualificada: {
    tier: 'qualificada',
    label: 'Comissão Qualificada',
    description: 'Profissionais formadores experientes com bom equilíbrio técnico e físico.',
    ratingRange: [65, 79],
    weeklyCostMultiplier: 1.15,
  },
  especialista: {
    tier: 'especialista',
    label: 'Comissão Especialista',
    description: 'Corpo técnico de alto nível focado em lapidação individual e transição.',
    ratingRange: [80, 93],
    weeklyCostMultiplier: 1.85,
  },
};

const YOUTH_POSITION_WEIGHTS: Position[] = [
  'GOL',
  'ZAG',
  'ZAG',
  'LD',
  'LE',
  'VOL',
  'VOL',
  'MC',
  'MC',
  'MEI',
  'PD',
  'PE',
  'ATA',
  'ATA',
];

const ALL_POSITIONS: Position[] = [
  'GOL',
  'ZAG',
  'LD',
  'LE',
  'VOL',
  'MC',
  'MEI',
  'PD',
  'PE',
  'ATA',
];

export function getYouthInfrastructureSpec(level: number): YouthInfrastructureTierSpec {
  const clamped = clamp(Math.round(level || 1), 1, 5);
  return YOUTH_INFRASTRUCTURE_TIERS[clamped];
}

export function getYouthFacilityUpgradeCost(club: Club): number {
  const currentLvl = clamp(club.facilities.youth || 1, 1, 5);
  if (currentLvl >= 5) return 0;
  const spec = getYouthInfrastructureSpec(currentLvl);
  // Scale modestly for lower-reputation clubs so Série C/D clubs can still grow their academy
  const repScale = clamp(0.45 + (club.reputation / 100) * 0.65, 0.52, 1.12);
  return Math.round((spec.baseUpgradeCost * repScale) / 50_000) * 50_000;
}

export function computeCategoryTrainingLevel(
  facilityLevel: number,
  staff: YouthCategoryStaff,
): number {
  const infraSpec = getYouthInfrastructureSpec(facilityLevel);
  const staffAvg =
    (staff.technicalQuality +
      staff.physicalPrep +
      staff.individualDevelopment +
      staff.workingWithYouth) /
    4;
  return clamp(Math.round(staffAvg * 0.68 + infraSpec.trainingBonus + 10), 28, 99);
}

function getClubEconomyScale(club: Club): number {
  // Keeps Serie D / small clubs financially viable while big clubs pay realistic costs
  return clamp(0.28 + Math.max(0, club.reputation - 50) * 0.019, 0.30, 1.25);
}

export function buildYouthCategoryStaff(
  club: Club,
  categoryId: YouthCategoryId,
  tier: YouthStaffTier,
  seedSuffix = '',
): YouthCategoryStaff {
  const rng = createSeededRng(`ystaff_${club.id}_${categoryId}_${tier}_${seedSuffix}`);
  const region = inferClubRegion(club);
  const firsts = FIRST_NAMES_BY_REGION[region];
  const lasts = LAST_NAMES_BY_REGION[region];
  const headName = `${firsts[Math.floor(rng() * firsts.length)]} ${lasts[Math.floor(rng() * lasts.length)]}`;
  const spec = YOUTH_STAFF_TIERS[tier];
  const [lo, hi] = spec.ratingRange;
  const rollStat = () => Math.round(lo + rng() * (hi - lo));

  const catSpec = YOUTH_CATEGORY_SPECS[categoryId];
  const econScale = getClubEconomyScale(club);
  const weeklyCost = Math.max(
    4_000,
    Math.round((catSpec.baseWeeklyOpCost * 0.62 * spec.weeklyCostMultiplier * econScale) / 500) * 500,
  );

  return {
    headName,
    tier,
    technicalQuality: rollStat(),
    physicalPrep: rollStat(),
    individualDevelopment: rollStat(),
    workingWithYouth: rollStat(),
    weeklyCost,
  };
}

export function buildClubYouthAcademy(club: Club, seedPrefix = 'init'): ClubYouthAcademy {
  const facLvl = clamp(club.facilities.youth || 1, 1, 5);
  const infraSpec = getYouthInfrastructureSpec(facLvl);
  const econScale = getClubEconomyScale(club);

  const defaultTier: YouthStaffTier =
    facLvl >= 4 && club.reputation >= 80
      ? 'especialista'
      : facLvl >= 2 && club.reputation >= 66
        ? 'qualificada'
        : 'basica';

  const categories = {} as Record<YouthCategoryId, YouthCategoryState>;
  for (const catId of YOUTH_CATEGORY_ORDER) {
    const active = infraSpec.unlockedCategories.includes(catId);
    const staff = buildYouthCategoryStaff(club, catId, defaultTier, seedPrefix);
    const catSpec = YOUTH_CATEGORY_SPECS[catId];
    const weeklyOperationalCost = active
      ? Math.max(
          5_000,
          Math.round((catSpec.baseWeeklyOpCost * econScale) / 500) * 500,
        )
      : 0;
    categories[catId] = {
      id: catId,
      active,
      maxCapacity: infraSpec.capacityPerCategory,
      trainingLevel: computeCategoryTrainingLevel(facLvl, staff),
      weeklyOperationalCost,
      staff,
      lastSeasonPromotions: 0,
      lastSeasonReleases: 0,
      lastSeasonIntakes: 0,
    };
  }

  return { categories };
}

export function syncClubYouthAcademyWithFacilities(club: Club): Club {
  const facLvl = clamp(club.facilities.youth || 1, 1, 5);
  const infraSpec = getYouthInfrastructureSpec(facLvl);
  const econScale = getClubEconomyScale(club);
  const existing = club.youthAcademy ?? buildClubYouthAcademy(club, 'sync');

  const nextCategories = {} as Record<YouthCategoryId, YouthCategoryState>;
  for (const catId of YOUTH_CATEGORY_ORDER) {
    const prevCat = existing.categories[catId];
    const active = infraSpec.unlockedCategories.includes(catId);
    const catSpec = YOUTH_CATEGORY_SPECS[catId];
    const weeklyOperationalCost = active
      ? Math.max(
          5_000,
          Math.round((catSpec.baseWeeklyOpCost * econScale) / 500) * 500,
        )
      : 0;
    nextCategories[catId] = {
      ...prevCat,
      active,
      maxCapacity: infraSpec.capacityPerCategory,
      trainingLevel: computeCategoryTrainingLevel(facLvl, prevCat.staff),
      weeklyOperationalCost,
    };
  }

  return {
    ...club,
    youthAcademy: {
      ...existing,
      categories: nextCategories,
    },
  };
}

export interface YouthWeeklyCostBreakdown {
  infrastructureMaintenance: number;
  categoriesOperational: number;
  staffWages: number;
  youthPlayerWages: number;
  totalWeeklyCost: number;
  activeCategoryCount: number;
  totalYouthPlayers: number;
}

export function computeClubYouthWeeklyCost(
  club: Club,
  players: Record<string, Player> | Player[],
): YouthWeeklyCostBreakdown {
  const academy = club.youthAcademy ?? buildClubYouthAcademy(club, 'cost');
  const infraSpec = getYouthInfrastructureSpec(club.facilities.youth);
  const econScale = getClubEconomyScale(club);

  const infrastructureMaintenance = Math.max(
    4_000,
    Math.round((infraSpec.weeklyMaintenance * econScale) / 500) * 500,
  );

  let categoriesOperational = 0;
  let staffWages = 0;
  let activeCategoryCount = 0;
  for (const catId of YOUTH_CATEGORY_ORDER) {
    const cat = academy.categories[catId];
    if (!cat.active) continue;
    activeCategoryCount++;
    categoriesOperational += cat.weeklyOperationalCost;
    staffWages += cat.staff.weeklyCost;
  }

  const list = Array.isArray(players) ? players : Object.values(players);
  const clubYouth = list.filter((p) => p.clubId === club.id && isYouthAcademyPlayer(p));
  const youthPlayerWages = clubYouth.reduce((sum, p) => sum + p.wage, 0);

  return {
    infrastructureMaintenance,
    categoriesOperational,
    staffWages,
    youthPlayerWages,
    totalWeeklyCost:
      infrastructureMaintenance + categoriesOperational + staffWages + youthPlayerWages,
    activeCategoryCount,
    totalYouthPlayers: clubYouth.length,
  };
}

export function getClubYouthPlayers(
  players: Record<string, Player>,
  clubId: string,
  categoryId?: YouthCategoryId,
): Player[] {
  return Object.values(players).filter(
    (p) =>
      p.clubId === clubId &&
      isYouthAcademyPlayer(p) &&
      (categoryId ? p.youthCategory === categoryId : true),
  );
}

export function getCategoryPositionCounts(roster: Player[]): Record<Position, number> {
  const counts: Record<Position, number> = {
    GOL: 0,
    ZAG: 0,
    LD: 0,
    LE: 0,
    VOL: 0,
    MC: 0,
    MEI: 0,
    PD: 0,
    PE: 0,
    ATA: 0,
  };
  for (const p of roster) {
    counts[p.position] = (counts[p.position] || 0) + 1;
  }
  return counts;
}

/**
 * Checks if a player can play in a given category.
 * Respects natural age brackets with coherent overlap, allows 1-year early promotion
 * (e.g., 14yo -> Sub-17, 17yo -> Sub-20) and 1-year temporary stay with sporting justification.
 */
export function canAssignYouthToCategory(
  age: number,
  categoryId: YouthCategoryId,
  allowFlexibleWindow = true,
): boolean {
  const spec = YOUTH_CATEGORY_SPECS[categoryId];
  const minAllowed = allowFlexibleWindow ? Math.max(13, spec.minAge - 1) : spec.minAge;
  const maxAllowed = allowFlexibleWindow ? spec.maxAge + 1 : spec.maxAge;
  return age >= minAllowed && age <= maxAllowed;
}

export function isPlayerNearAgeLimit(player: Player): boolean {
  if (!isYouthAcademyPlayer(player) || !player.youthCategory) return false;
  const spec = YOUTH_CATEGORY_SPECS[player.youthCategory];
  return player.age >= spec.alertAge;
}

export function isPlayerOverCategoryAgeLimit(player: Player): boolean {
  if (!isYouthAcademyPlayer(player) || !player.youthCategory) return false;
  const spec = YOUTH_CATEGORY_SPECS[player.youthCategory];
  return player.age > spec.maxAge;
}

export function getNextActiveCategoryUp(
  academy: ClubYouthAcademy,
  currentCat: YouthCategoryId,
): YouthCategoryId | null {
  const idx = YOUTH_CATEGORY_ORDER.indexOf(currentCat);
  for (let i = idx + 1; i < YOUTH_CATEGORY_ORDER.length; i++) {
    const candidate = YOUTH_CATEGORY_ORDER[i];
    if (academy.categories[candidate]?.active) {
      return candidate;
    }
  }
  return null;
}

function pickBalancedYouthPosition(
  existingRoster: Player[],
  rng: () => number,
): Position {
  const counts = getCategoryPositionCounts(existingRoster);
  // Ensure at least 1 GK, ideally 2 if roster >= 8
  if (counts.GOL === 0 || (existingRoster.length >= 8 && counts.GOL < 2)) {
    return 'GOL';
  }
  // Prefer positions with 0 coverage first
  const missing = ALL_POSITIONS.filter((pos) => pos !== 'GOL' && counts[pos] === 0);
  if (missing.length > 0 && rng() < 0.72) {
    return missing[Math.floor(rng() * missing.length)];
  }
  const pos = YOUTH_POSITION_WEIGHTS[Math.floor(rng() * YOUTH_POSITION_WEIGHTS.length)];
  if (pos === 'GOL' && counts.GOL >= 2) {
    return 'MC';
  }
  return pos;
}

/**
 * Extensible intake entry point (ready for Etapa 3 municipal/regional/trial origins)
 * that strictly reuses Etapa 1's generateProceduralPlayer and respects category capacity.
 */
export function enrollYouthPlayerInAcademy(params: {
  id: string;
  season: number;
  club: Club;
  leagueTier: number;
  categoryId: YouthCategoryId;
  existingCategoryRoster: Player[];
  originSource?: YouthOriginSource;
  ageOverride?: number;
  rng: () => number;
}): Player | null {
  const {
    id,
    season,
    club,
    leagueTier,
    categoryId,
    existingCategoryRoster,
    originSource = 'club_academy',
    ageOverride,
    rng,
  } = params;

  const academy = club.youthAcademy ?? buildClubYouthAcademy(club, 'enroll');
  const catState = academy.categories[categoryId];
  if (!catState || !catState.active) return null;
  if (existingCategoryRoster.length >= catState.maxCapacity) return null;

  const catSpec = YOUTH_CATEGORY_SPECS[categoryId];
  const age =
    ageOverride ??
    catSpec.entryAges[Math.floor(rng() * catSpec.entryAges.length)];
  const pos = pickBalancedYouthPosition(existingCategoryRoster, rng);
  const clubRegion = inferClubRegion(club);
  const intlChance =
    club.facilities.youth >= 4 && leagueTier === 1
      ? 0.26
      : club.facilities.youth >= 3 && leagueTier <= 2
        ? 0.14
        : 0;
  let intakeRegion = clubRegion;
  if (intlChance > 0 && rng() < intlChance) {
    const intlOptions: Array<{ region: typeof clubRegion; weight: number }> = [
      { region: 'América do Sul', weight: clubRegion === 'América do Sul' ? 0 : 14 },
      { region: 'Europa Ocidental', weight: clubRegion === 'Europa Ocidental' ? 0 : 14 },
      { region: 'África', weight: clubRegion === 'África' ? 0 : 20 },
      { region: 'Europa Oriental', weight: clubRegion === 'Europa Oriental' ? 0 : 18 },
      { region: 'Ásia & Oceania', weight: clubRegion === 'Ásia & Oceania' ? 0 : 18 },
      { region: 'América do Norte', weight: clubRegion === 'América do Norte' ? 0 : 18 },
    ];
    const totalWeight = intlOptions.reduce((sum, opt) => sum + opt.weight, 0);
    let r = rng() * totalWeight;
    for (const opt of intlOptions) {
      r -= opt.weight;
      if (r <= 0) {
        intakeRegion = opt.region;
        break;
      }
    }
  }

  // Infrastructure improves training/development/recovery, NEVER inflates raw talent into a superstar factory
  const rawPlayer = generateProceduralPlayer({
    id,
    season,
    region: intakeRegion,
    position: pos,
    clubId: club.id,
    clubCountry: intakeRegion === clubRegion ? club.country : undefined,
    clubReputation: clamp(club.reputation - 10, 45, 76),
    leagueTier: Math.max(leagueTier, 3),
    originType: 'club_youth_intake',
    ageOverride: age,
    squadLevel: 'youth',
    youthCategory: categoryId,
    youthOriginSource: originSource,
    youthContractType: age >= 18 ? 'profissional' : 'formacao',
    rng,
  });

  // Account for academy-to-senior survivorship selection so generational 89+ ceilings stay ultra-rare (~1.5-2.8% of pros)
  const calibratedPot =
    rawPlayer.potential >= 87 && rng() < 0.65
      ? Math.max(rawPlayer.overall + 3, rawPlayer.potential - (3 + Math.floor(rng() * 4)))
      : rawPlayer.potential;

  return {
    ...rawPlayer,
    potential: clamp(calibratedPot, rawPlayer.overall, 95),
    ageLimitWarning: age >= catSpec.alertAge,
  };
}

/**
 * Seeds initial academies and youth players for all clubs at career creation
 * or during legacy save migration.
 */
export function initializeWorldYouthAcademies(params: {
  clubs: Record<string, Club>;
  players: Record<string, Player>;
  leagues: League[];
  season: number;
  worldSeed: number;
  populationSequence: number;
  userClubId?: string;
}): {
  clubs: Record<string, Club>;
  players: Record<string, Player>;
  populationSequence: number;
} {
  const { clubs, players, leagues, season, worldSeed } = params;
  const rng = createSeededRng(`init_youth_academies_${worldSeed}_s${season}`);
  let nextSeq = Math.max(1, params.populationSequence || 1);

  const leagueTierById: Record<string, number> = {};
  for (const lg of leagues) {
    leagueTierById[lg.id] = lg.tier;
  }

  const nextClubs: Record<string, Club> = {};
  const nextPlayers: Record<string, Player> = { ...players };

  // Ensure all existing non-youth players explicitly carry squadLevel: 'senior'
  // and pre-index existing youth players once in O(P)
  const existingYouthByClubCat = new Map<string, Player[]>();
  for (const [pid, p] of Object.entries(nextPlayers)) {
    if (!p.squadLevel) {
      nextPlayers[pid] = { ...p, squadLevel: 'senior' };
    } else if (p.clubId && isYouthAcademyPlayer(p) && p.youthCategory) {
      const k = `${p.clubId}::${p.youthCategory}`;
      if (!existingYouthByClubCat.has(k)) existingYouthByClubCat.set(k, []);
      existingYouthByClubCat.get(k)!.push(p);
    }
  }

  const sortedClubIds = Object.keys(clubs).sort();
  for (const clubId of sortedClubIds) {
    const rawClub = clubs[clubId];
    const syncedClub = syncClubYouthAcademyWithFacilities(rawClub);
    nextClubs[clubId] = syncedClub;
    const academy = syncedClub.youthAcademy!;
    const leagueTier = leagueTierById[syncedClub.leagueId] ?? 2;

    for (const catId of YOUTH_CATEGORY_ORDER) {
      const catState = academy.categories[catId];
      if (!catState.active) continue;

      const existingRoster = existingYouthByClubCat.get(`${clubId}::${catId}`) || [];

      // Seed ~55-70% of max capacity initially (more depth for user club, lean & realistic for AI)
      const isUser = clubId === params.userClubId;
      const targetFillRatio = isUser ? 0.68 : 0.45;
      const targetCount = Math.min(
        catState.maxCapacity - 2,
        Math.max(isUser ? 8 : 5, Math.round(catState.maxCapacity * targetFillRatio)),
      );

      const catSpec = YOUTH_CATEGORY_SPECS[catId];
      const workingRoster = [...existingRoster];
      while (workingRoster.length < targetCount) {
        const spreadAge =
          catSpec.minAge +
          Math.floor(rng() * (catSpec.maxAge - catSpec.minAge + 1));
        const newId = `p_yinit_${clubId}_${catId}_${nextSeq++}`;
        const created = enrollYouthPlayerInAcademy({
          id: newId,
          season,
          club: syncedClub,
          leagueTier,
          categoryId: catId,
          existingCategoryRoster: workingRoster,
          originSource: 'club_academy',
          ageOverride: spreadAge,
          rng,
        });
        if (!created) break;
        nextPlayers[newId] = created;
        workingRoster.push(created);
      }
    }
  }

  return {
    clubs: nextClubs,
    players: nextPlayers,
    populationSequence: nextSeq,
  };
}

/**
 * Idempotent migration for older saved careers that lack youthAcademy or squadLevel.
 */
export function migrateYouthAcademyState(state: GameState): GameState {
  const needsClubInit = Object.values(state.clubs).some((c) => !c.youthAcademy);
  const needsPlayerSquadLevel = Object.values(state.players).some((p) => !p.squadLevel);
  const hasAnyYouth = Object.values(state.players).some(isYouthAcademyPlayer);

  if (!needsClubInit && !needsPlayerSquadLevel && hasAnyYouth) {
    return state;
  }

  const seeded = initializeWorldYouthAcademies({
    clubs: state.clubs,
    players: state.players,
    leagues: state.leagues,
    season: state.season || 1,
    worldSeed: state.worldSeed ?? 20260712,
    populationSequence: state.populationSequence ?? 1,
    userClubId: state.userClubId,
  });

  return {
    ...state,
    clubs: seeded.clubs,
    players: seeded.players,
    populationSequence: seeded.populationSequence,
  };
}

function tryYouthPositionShift(
  player: Player,
  attrs: PlayerAttributes,
  rng: () => number,
): {
  position: Position;
  secondaryPositions: Position[];
  positionFamiliarity: Partial<Record<Position, number>>;
  positionChange?: { from: Position; to: Position };
} {
  // Goalkeepers never shift outfield
  if (player.position === 'GOL') {
    return {
      position: player.position,
      secondaryPositions: player.secondaryPositions,
      positionFamiliarity: player.positionFamiliarity,
    };
  }

  // Only youngsters 14-19 with a compatible secondary position can organically shift (~8.5% per season)
  if (player.age >= 14 && player.age <= 19 && player.secondaryPositions.length > 0 && rng() < 0.085) {
    const candidate = player.secondaryPositions[0];
    if (candidate !== 'GOL' && candidate !== player.position) {
      const currentOvr = computeHiddenOverallFromAttributes(player.position, attrs);
      const candidateOvr = computeHiddenOverallFromAttributes(candidate, attrs);
      if (candidateOvr >= currentOvr - 6) {
        const derived = derivePositionalIdentity(candidate, attrs, rng);
        const mergedSecondaries = Array.from(
          new Set([player.position, ...derived.secondaryPositions]),
        )
          .filter((p) => p !== candidate)
          .slice(0, 2);
        const familiarity: Partial<Record<Position, number>> = {
          ...derived.positionFamiliarity,
          [candidate]: 100,
          [player.position]: Math.max(82, player.positionFamiliarity?.[player.position] ?? 85),
        };
        return {
          position: candidate,
          secondaryPositions: mergedSecondaries,
          positionFamiliarity: familiarity,
          positionChange: { from: player.position, to: candidate },
        };
      }
    }
  }

  return {
    position: player.position,
    secondaryPositions: player.secondaryPositions,
    positionFamiliarity: player.positionFamiliarity,
  };
}

function tryDevelopYouthTrait(
  player: Player,
  trend: YouthDevelopmentTrend,
  rng: () => number,
): {
  specialTraits: PlayerSpecialTrait[];
  traitDeveloped?: PlayerSpecialTrait;
} {
  const existing = [...(player.specialTraits || [])];
  if (existing.length >= 3) return { specialTraits: existing };

  const chance = trend === 'surpresa' || trend === 'acelerada' ? 0.18 : trend === 'estagnada' ? 0.14 : 0.08;
  if (rng() >= chance) return { specialTraits: existing };

  const pers = player.personality;
  const candidates: PlayerSpecialTrait[] = [];

  if (trend === 'surpresa' || trend === 'acelerada') {
    if (pers.professionalism >= 72 && !existing.includes('Temperamental')) {
      candidates.push('Profissional exemplar');
    }
    if (pers.composure >= 70 && !existing.includes('Treme em grandes jogos')) {
      candidates.push('Forte mentalmente', 'Decisivo');
    }
    if (pers.ambition >= 74 && !existing.includes('Leal ao clube')) {
      candidates.push('Ambicioso');
    }
    if (pers.loyalty >= 72 && !existing.includes('Ambicioso')) {
      candidates.push('Leal ao clube');
    }
    if (pers.composure >= 74 && pers.professionalism >= 72 && player.age >= 17) {
      candidates.push('Líder nato');
    }
  } else if (trend === 'estagnada') {
    if (pers.consistency < 58 && !existing.includes('Profissional exemplar')) {
      candidates.push('Inconsistente');
    }
    if (pers.temperament < 54 && !existing.includes('Forte mentalmente')) {
      candidates.push('Temperamental');
    }
    if (pers.composure < 54 && !existing.includes('Decisivo')) {
      candidates.push('Propenso a perder a concentração');
    }
  } else {
    if (pers.loyalty >= 70 && !existing.includes('Ambicioso')) candidates.push('Leal ao clube');
    if (pers.professionalism >= 70 && !existing.includes('Inconsistente')) candidates.push('Profissional exemplar');
    if (
      (player.position === 'PD' || player.position === 'PE' || player.position === 'ATA') &&
      player.attributes.dribbling >= player.attributes.passing + 5
    ) {
      candidates.push('Individualista');
    }
  }

  const available = candidates.filter((t) => !existing.includes(t));
  if (available.length === 0) return { specialTraits: existing };

  const picked = available[Math.floor(rng() * available.length)];
  return {
    specialTraits: [...existing, picked],
    traitDeveloped: picked,
  };
}

/**
 * Non-linear seasonal youth development model.
 * Factors: age, hidden potential, current overall, personality (professionalism, consistency,
 * ambition), special traits, category coaching staff (4 pillars), club youth infrastructure,
 * and simulated playing minutes (crowded squads share minutes).
 */
export function developYouthPlayerForSeason(params: {
  player: Player;
  club: Club;
  categoryState: YouthCategoryState;
  categoryRosterSize: number;
  finishedSeason: number;
  rng: () => number;
}): {
  player: Player;
  entry: YouthSeasonDevelopmentEntry;
} {
  const { player, club, categoryState, categoryRosterSize, finishedSeason, rng } = params;
  const infraSpec = getYouthInfrastructureSpec(club.facilities.youth);
  const staff = categoryState.staff;
  const pers = player.personality;

  // Estimate youth competition minutes (22 youth games ~ 1,980 max minutes; overcrowding dilutes minutes)
  const crowdingFactor = clamp(15 / Math.max(11, categoryRosterSize), 0.55, 1.1);
  const qualityShare = clamp(0.62 + (player.overall - 50) * 0.015 + (rng() - 0.5) * 0.25, 0.35, 1.15);
  const estimatedMinutes = clamp(Math.round(1450 * crowdingFactor * qualityShare), 180, 2100);

  // Environment quality combining infrastructure + 4 coaching staff pillars + playing time
  const staffQuality =
    staff.technicalQuality * 0.28 +
    staff.physicalPrep * 0.18 +
    staff.individualDevelopment * 0.30 +
    staff.workingWithYouth * 0.24;
  const envMultiplier =
    infraSpec.devMultiplier *
    clamp(0.76 + (staffQuality / 100) * 0.48, 0.78, 1.28) *
    clamp(0.72 + (estimatedMinutes / 1600) * 0.38, 0.72, 1.16);

  // Personality & mentality factor
  const prof = pers?.professionalism ?? 62;
  const cons = pers?.consistency ?? 62;
  const amb = pers?.ambition ?? 62;
  const mentalityFactor = clamp(
    0.72 +
      (prof / 100) * 0.32 +
      (cons / 100) * 0.14 +
      (amb / 100) * 0.10 +
      (player.specialTraits?.includes('Profissional exemplar') ? 0.10 : 0) -
      (player.specialTraits?.includes('Inconsistente') ? 0.08 : 0) -
      (player.specialTraits?.includes('Temperamental') ? 0.05 : 0),
    0.65,
    1.32,
  );

  let nextOverall = player.overall;
  let nextPotential = player.potential;
  const headroom = Math.max(0, nextPotential - nextOverall);

  // Non-linear trajectory roll:
  // - Stagnation/bust risk (higher for low professionalism/consistency/minutes; most teens never hit full ceiling)
  // - Positive surprise / breakthrough (rare, especially above 84 POT so world never becomes a superstar factory)
  // - Fast, steady, or slow growth
  let stallChance = 0.22;
  if (prof < 55) stallChance += 0.11;
  if (cons < 52) stallChance += 0.06;
  if (estimatedMinutes < 650) stallChance += 0.08;
  if (staff.individualDevelopment >= 78 && club.facilities.youth >= 3) stallChance -= 0.04;
  if (player.specialTraits?.includes('Profissional exemplar')) stallChance -= 0.05;
  stallChance = clamp(stallChance, 0.12, 0.42);

  let surpriseChance = 0.032;
  if (prof >= 76 && amb >= 70 && estimatedMinutes >= 1100) surpriseChance += 0.022;
  if (staff.workingWithYouth >= 80 && club.facilities.youth >= 3) surpriseChance += 0.014;
  if (nextPotential >= 82) surpriseChance *= 0.35;
  surpriseChance = clamp(surpriseChance, 0.01, 0.07);

  const roll = rng();
  let trend: YouthDevelopmentTrend = 'constante';
  let ovrDelta = 0;

  if (roll < surpriseChance && nextOverall < 80) {
    // Positive surprise: exceeds expectations and lifts ceiling modestly (never turns common kids into 89+ generational legends)
    trend = 'surpresa';
    const boost = clamp(Math.round((2.5 + rng() * 2.5) * Math.min(1.2, envMultiplier)), 2, 5);
    nextOverall = clamp(nextOverall + boost, 42, 82);
    const potGain = nextPotential >= 84 ? 0 : 1 + Math.floor(rng() * 3);
    const maxBreakthroughPot = Math.max(nextPotential, 87);
    nextPotential = clamp(Math.max(nextPotential + potGain, nextOverall + 1), nextOverall, maxBreakthroughPot);
    ovrDelta = nextOverall - player.overall;
  } else if (roll < surpriseChance + stallChance) {
    // Stagnation / disappointed expectation (potential is NOT guaranteed)
    trend = 'estagnada';
    if (headroom > 0) {
      const potDrop = Math.min(headroom, 2 + Math.floor(rng() * 5));
      nextPotential = Math.max(nextOverall, nextPotential - potDrop);
    }
    ovrDelta = rng() < 0.25 && nextOverall > 43 ? -1 : 0;
    nextOverall = clamp(nextOverall + ovrDelta, 42, nextPotential);
  } else if (headroom > 0) {
    const ageFactor = player.age <= 16 ? 1.08 : player.age <= 18 ? 0.96 : 0.82;
    const rawStep = (0.6 + rng() * 3.0) * envMultiplier * mentalityFactor * ageFactor;
    const gain = clamp(Math.round(rawStep), 0, Math.min(headroom, 5));
    nextOverall = clamp(nextOverall + gain, 42, nextPotential);
    ovrDelta = nextOverall - player.overall;

    if (ovrDelta >= 4) trend = 'acelerada';
    else if (ovrDelta >= 2) trend = 'constante';
    else trend = 'lenta';
  } else {
    trend = 'lenta';
    ovrDelta = 0;
  }

  // Distribute attribute updates weighted by position + coaching pillars
  const nextAttrs: PlayerAttributes = { ...player.attributes };
  const keys = Object.keys(nextAttrs) as AttributeKey[];
  const attrChanges: Array<{ key: AttributeKey; delta: number }> = [];

  for (const key of keys) {
    if (player.position !== 'GOL' && key === 'goalkeeping') continue;
    if (player.position === 'GOL' && key === 'finishing') continue;

    const isPhysical = key === 'pace' || key === 'stamina' || key === 'strength';
    const isTechnical = key === 'finishing' || key === 'passing' || key === 'dribbling' || key === 'vision';
    const pillarBonus =
      isPhysical && staff.physicalPrep >= 76 && rng() < 0.35
        ? 1
        : isTechnical && staff.technicalQuality >= 76 && rng() < 0.35
          ? 1
          : 0;

    let d = 0;
    if (ovrDelta > 0) {
      d = ovrDelta + pillarBonus + (rng() < 0.3 ? 1 : rng() < 0.28 ? -1 : 0);
      d = clamp(d, 0, 7);
    } else if (ovrDelta < 0) {
      d = rng() < 0.5 ? -1 : 0;
    } else if (trend === 'lenta' && pillarBonus > 0 && rng() < 0.35) {
      d = 1;
    }

    const updatedVal = clamp(nextAttrs[key] + d, 24, 96);
    const actualDelta = updatedVal - nextAttrs[key];
    nextAttrs[key] = updatedVal;
    if (actualDelta !== 0) {
      attrChanges.push({ key, delta: actualDelta });
    }
  }

  // Re-sync overall gently with evolved attributes
  const computedOvr = computeHiddenOverallFromAttributes(player.position, nextAttrs);
  nextOverall = clamp(
    Math.round(nextOverall * 0.65 + computedOvr * 0.35),
    42,
    Math.max(nextOverall, nextPotential),
  );
  nextPotential = clamp(Math.max(nextOverall, nextPotential), nextOverall, 95);

  // Position evolution & individual trait development
  const posShift = tryYouthPositionShift(player, nextAttrs, rng);
  const playingProfile = inferPlayingProfile(posShift.position, nextAttrs);
  const traitResult = tryDevelopYouthTrait(player, trend, rng);

  const nextAge = player.age + 1;
  const highlights = attrChanges
    .filter((c) => c.delta > 0)
    .sort((a, b) => b.delta - a.delta)
    .slice(0, 3)
    .map((c) => `${ATTRIBUTE_LABELS_PT[c.key]} +${formatTenScale(c.delta)}`);

  const summaryMap: Record<YouthDevelopmentTrend, string> = {
    surpresa: 'Superou todas as expectativas da comissão técnica na temporada.',
    acelerada: 'Salto técnico e competitivo marcante nos treinamentos e jogos.',
    constante: 'Progressão consistente dentro do planejamento formativo da categoria.',
    lenta: 'Evolução discreta; ainda precisa de mais regularidade e minutagem.',
    estagnada: 'Temporada abaixo do esperado, sem confirmar a projeção inicial.',
  };

  const entry: YouthSeasonDevelopmentEntry = {
    season: finishedSeason,
    category: player.youthCategory || categoryState.id,
    clubName: club.name,
    estimatedMinutes,
    trend,
    attributeHighlights: highlights,
    positionChange: posShift.positionChange,
    traitDeveloped: traitResult.traitDeveloped,
    summary: summaryMap[trend],
  };

  // Preserve careerHistory with a concise youth-category formation entry
  const youthMatches = Math.max(2, Math.round(estimatedMinutes / 76));
  const youthAvgRating = Number(
    clamp(
      6.15 +
        (trend === 'surpresa' ? 0.95 : trend === 'acelerada' ? 0.65 : trend === 'constante' ? 0.35 : trend === 'lenta' ? 0.05 : -0.25) +
        (rng() - 0.5) * 0.3,
      5.5,
      8.2,
    ).toFixed(2),
  );

  const historyEntry = {
    season: finishedSeason,
    clubName: club.name,
    leagueName: `Base · ${YOUTH_CATEGORY_SPECS[categoryState.id].label}`,
    matches: youthMatches,
    goals:
      posShift.position === 'ATA'
        ? Math.max(1, Math.round(youthMatches * (0.28 + rng() * 0.35)))
        : posShift.position === 'PD' || posShift.position === 'PE' || posShift.position === 'MEI'
          ? Math.round(youthMatches * (0.14 + rng() * 0.2))
          : Math.round(youthMatches * rng() * 0.07),
    assists:
      posShift.position === 'MEI' || posShift.position === 'MC' || posShift.position === 'PD' || posShift.position === 'PE'
        ? Math.round(youthMatches * (0.12 + rng() * 0.22))
        : Math.round(youthMatches * rng() * 0.08),
    avgRating: youthAvgRating,
    xg: 0,
  };

  const nextMarketValue = Math.max(
    100_000,
    Math.round(
      calculateMarketValue(nextOverall, nextPotential, nextAge) *
        (nextAge <= 15 ? 0.35 : nextAge <= 17 ? 0.55 : 0.78),
    ),
  );

  const updatedPlayer: Player = {
    ...player,
    age: nextAge,
    position: posShift.position,
    secondaryPositions: posShift.secondaryPositions,
    positionFamiliarity: posShift.positionFamiliarity,
    overall: nextOverall,
    potential: nextPotential,
    attributes: nextAttrs,
    playingProfile,
    role: mapProfileToTacticalRole(playingProfile, posShift.position),
    specialTraits: traitResult.specialTraits,
    trait: traitResult.specialTraits[0] || player.trait,
    marketValue: nextMarketValue,
    contractYears: Math.max(1, player.contractYears - 1),
    fitness: clamp(92 + Math.round(infraSpec.recoveryBonus * 0.7), 90, 100),
    morale: clamp(
      player.morale +
        (trend === 'surpresa' || trend === 'acelerada'
          ? 5 + Math.round(infraSpec.retentionBonus / 16)
          : trend === 'estagnada'
            ? -Math.max(2, 6 - Math.round(infraSpec.retentionBonus / 10))
            : 1 + Math.round(infraSpec.retentionBonus / 20)),
      45,
      98,
    ),
    youthDevelopmentHistory: [...(player.youthDevelopmentHistory || []), entry],
    careerHistory: [...player.careerHistory, historyEntry],
  };

  return { player: updatedPlayer, entry };
}

/**
 * Observable youth assessment for UI display — NEVER leaks true hidden potential or probabilities.
 */
export interface YouthObservableAssessment {
  estimatedPotentialBand: PotentialBand;
  attributeRanges: Record<AttributeKey, AttributeRange>;
  uncertaintyTenScale: number;
  staffReliability: number;
  readyForPromotion: boolean;
  strengths: string[];
  readinessLabel:
    | 'Em Formação'
    | 'Em Evolução'
    | 'Próximo da Transição'
    | 'Pronto para o Profissional';
  ageStatusLabel:
    | 'Dentro da Faixa'
    | 'Último Ano na Categoria'
    | 'Acima do Limite Etário';
  latestEntry: YouthSeasonDevelopmentEntry | null;
}

export function getYouthObservableAssessment(
  player: Player,
  club: Club | null,
  season = 1,
): YouthObservableAssessment {
  const fallbackFac = club?.facilities.youth ?? 2;
  const clubRep = club?.reputation ?? 65;
  const clubKey = club?.id ?? 'free';
  const academy = club
    ? (club.youthAcademy ?? buildClubYouthAcademy(club, 'obs'))
    : null;
  const catId = player.youthCategory ?? 'sub20';
  const staff = academy?.categories[catId]?.staff ?? {
    headName: 'Comissão Técnica',
    tier: 'basica' as YouthStaffTier,
    technicalQuality: 58,
    physicalPrep: 58,
    individualDevelopment: 58,
    workingWithYouth: 58,
    weeklyCost: 8_000,
  };

  // Coaching staff accuracy on 1-20 scale (realistic fallibility: never 100% omniscient!)
  const coachEvalSkill = clamp(
    Math.round(
      ((staff.workingWithYouth * 0.45 +
        staff.individualDevelopment * 0.35 +
        staff.technicalQuality * 0.2) /
        100) *
        18 +
        fallbackFac * 0.4,
    ),
    6,
    19,
  );
  // Longer tenure in the academy narrows estimation error slightly
  const seasonsTracked = (player.youthDevelopmentHistory?.length ?? 0) + 1;
  const knowledge = clamp(56 + seasonsTracked * 8 + fallbackFac * 4, 55, 92);
  const seedKey = `youth_eval_${clubKey}_${player.id}_s${season}`;

  const estimatedPotentialBand = estimatePotentialBand(
    player,
    coachEvalSkill,
    knowledge,
    seedKey,
  );
  const { ranges, uncertaintyTenScale } = estimateAttributesWithUncertainty(
    player,
    coachEvalSkill,
    knowledge,
    seedKey,
  );

  // Readiness assessed strictly by observable current performance vs club level (never hidden POT)
  const clubBaseline = clamp(clubRep - 10, 52, 78);
  let readinessLabel: YouthObservableAssessment['readinessLabel'] = 'Em Formação';
  if (player.age >= 17 && player.overall >= clubBaseline - 4) {
    readinessLabel = 'Pronto para o Profissional';
  } else if (player.age >= 16 && player.overall >= clubBaseline - 10) {
    readinessLabel = 'Próximo da Transição';
  } else if (player.age >= 15) {
    readinessLabel = 'Em Evolução';
  }

  let ageStatusLabel: YouthObservableAssessment['ageStatusLabel'] = 'Dentro da Faixa';
  if (isPlayerOverCategoryAgeLimit(player)) {
    ageStatusLabel = 'Acima do Limite Etário';
  } else if (isPlayerNearAgeLimit(player)) {
    ageStatusLabel = 'Último Ano na Categoria';
  }

  // Observable top strengths formatted on the 0-10 estimated range scale (never raw hidden stats)
  const attrKeys = (Object.keys(ranges) as AttributeKey[]).filter((k) =>
    player.position === 'GOL' ? k !== 'finishing' : k !== 'goalkeeping',
  );
  const strengths = attrKeys
    .map((k) => {
      const r = ranges[k];
      return {
        key: k,
        mid: (r.min + r.max) / 2,
        text:
          r.min === r.max
            ? formatTenScale(r.min)
            : `${formatTenScale(r.min)}–${formatTenScale(r.max)}`,
      };
    })
    .sort((a, b) => b.mid - a.mid)
    .slice(0, 3)
    .map((item) => `${ATTRIBUTE_LABELS_PT[item.key]} ${item.text}`);

  const hist = player.youthDevelopmentHistory || [];
  const latestEntry = hist.length > 0 ? hist[hist.length - 1] : null;

  return {
    estimatedPotentialBand,
    attributeRanges: ranges,
    uncertaintyTenScale,
    staffReliability: knowledge,
    readyForPromotion: readinessLabel === 'Pronto para o Profissional',
    strengths,
    readinessLabel,
    ageStatusLabel,
    latestEntry,
  };
}

// ============================================================================
// USER & SHARED MANAGEMENT ACTIONS
// ============================================================================

export function moveYouthPlayerCategory(
  state: GameState,
  playerId: string,
  targetCategory: YouthCategoryId,
): { state: GameState; ok: boolean; message: string } {
  const player = state.players[playerId];
  if (!player || !isYouthAcademyPlayer(player) || !player.clubId) {
    return { state, ok: false, message: 'Atleta não encontrado nas categorias de base.' };
  }
  const club = syncClubYouthAcademyWithFacilities(state.clubs[player.clubId]);
  const academy = club.youthAcademy!;
  const targetState = academy.categories[targetCategory];

  if (!targetState?.active) {
    return {
      state,
      ok: false,
      message: `A categoria ${YOUTH_CATEGORY_SPECS[targetCategory].label} ainda não está desbloqueada pela infraestrutura da base.`,
    };
  }
  if (player.youthCategory === targetCategory) {
    return { state, ok: false, message: 'O atleta já integra essa categoria.' };
  }
  if (!canAssignYouthToCategory(player.age, targetCategory, true)) {
    const spec = YOUTH_CATEGORY_SPECS[targetCategory];
    return {
      state,
      ok: false,
      message: `Idade de ${player.name} (${player.age} anos) incompatível com o ${spec.label} (${spec.minAge}–${spec.maxAge} anos).`,
    };
  }

  const currentRoster = getClubYouthPlayers(state.players, club.id, targetCategory);
  if (currentRoster.length >= targetState.maxCapacity) {
    return {
      state,
      ok: false,
      message: `${YOUTH_CATEGORY_SPECS[targetCategory].label} atingiu a capacidade máxima (${targetState.maxCapacity} atletas).`,
    };
  }

  const nextSpec = YOUTH_CATEGORY_SPECS[targetCategory];
  const updatedPlayer: Player = {
    ...player,
    youthCategory: targetCategory,
    ageLimitWarning: player.age >= nextSpec.alertAge,
    morale: clamp(
      player.morale +
        (YOUTH_CATEGORY_ORDER.indexOf(targetCategory) >
        YOUTH_CATEGORY_ORDER.indexOf(player.youthCategory || 'sub15')
          ? 4
          : -2),
      40,
      98,
    ),
  };

  return {
    state: {
      ...state,
      clubs: { ...state.clubs, [club.id]: club },
      players: { ...state.players, [playerId]: updatedPlayer },
    },
    ok: true,
    message: `${player.name} transferido para o ${nextSpec.label}.`,
  };
}

/**
 * Promotes an existing academy player to the club's senior squad IN-PLACE.
 * Preserves the exact same Player ID, careerHistory, and youthDevelopmentHistory (never copies).
 */
export function promoteYouthPlayerToSenior(
  state: GameState,
  playerId: string,
  options?: { promotedSeasonOverride?: number },
): { state: GameState; ok: boolean; message: string } {
  const player = state.players[playerId];
  if (!player || !isYouthAcademyPlayer(player) || !player.clubId) {
    return { state, ok: false, message: 'Atleta inválido para promoção ao profissional.' };
  }
  if (player.age < 15) {
    return {
      state,
      ok: false,
      message: `${player.name} tem apenas ${player.age} anos. Aguarde atingir ao menos 15 anos para integrar o elenco profissional.`,
    };
  }

  const club = syncClubYouthAcademyWithFacilities(state.clubs[player.clubId]);
  const prevCategory = player.youthCategory;
  const seniorWage = Math.max(player.wage, calculateWeeklyWage(player.overall));
  const seniorMarketValue = calculateMarketValue(player.overall, player.potential, player.age);
  const promotedSeason = options?.promotedSeasonOverride ?? state.season;

  const promotedPlayer: Player = {
    ...player,
    squadLevel: 'senior',
    youthCategory: undefined,
    youthContractType: 'profissional',
    ageLimitWarning: false,
    promotedSeason,
    isHomegrown: true,
    wage: seniorWage,
    marketValue: seniorMarketValue,
    contractYears: Math.max(3, player.contractYears),
    morale: clamp(player.morale + 10, 60, 99),
    isTransferListed: false,
  };

  const updatedBench =
    club.tactics.benchIds.length < 7 &&
    !club.tactics.starterIds.includes(playerId) &&
    !club.tactics.benchIds.includes(playerId)
      ? [...club.tactics.benchIds, playerId]
      : club.tactics.benchIds;

  const academy = club.youthAcademy!;
  const nextCategories = { ...academy.categories };
  if (prevCategory && nextCategories[prevCategory]) {
    nextCategories[prevCategory] = {
      ...nextCategories[prevCategory],
      lastSeasonPromotions: nextCategories[prevCategory].lastSeasonPromotions + 1,
    };
  }

  const updatedClub: Club = {
    ...club,
    tactics: {
      ...club.tactics,
      benchIds: updatedBench,
    },
    youthAcademy: {
      ...academy,
      categories: nextCategories,
    },
  };

  return {
    state: {
      ...state,
      clubs: { ...state.clubs, [club.id]: updatedClub },
      players: { ...state.players, [playerId]: promotedPlayer },
    },
    ok: true,
    message: `${player.name} promovido ao elenco principal do ${club.shortName}!`,
  };
}

/**
 * Releases a youth player coherently with age and contract rules:
 * - Age >= 17: enters free-agent market (senior free agent pool, available to clubs)
 * - Age <= 16: leaves club without polluting adult pro market (unattached amateur youth)
 */
export function releaseYouthPlayer(
  state: GameState,
  playerId: string,
): { state: GameState; ok: boolean; message: string } {
  const player = state.players[playerId];
  if (!player || !isYouthAcademyPlayer(player) || !player.clubId) {
    return { state, ok: false, message: 'Atleta não pertence às categorias de base.' };
  }

  const club = syncClubYouthAcademyWithFacilities(state.clubs[player.clubId]);
  const prevCategory = player.youthCategory;
  const entersFreeMarket = player.age >= 17;

  const releasedPlayer: Player = entersFreeMarket
    ? {
        ...player,
        clubId: null,
        squadLevel: 'senior',
        youthCategory: undefined,
        ageLimitWarning: false,
        contractYears: 0,
        isTransferListed: true,
        wage: calculateWeeklyWage(player.overall),
        marketValue: calculateMarketValue(player.overall, player.potential, player.age),
        morale: clamp(player.morale - 12, 35, 85),
      }
    : {
        ...player,
        clubId: null,
        squadLevel: 'youth',
        youthCategory: undefined,
        ageLimitWarning: false,
        contractYears: 0,
        wage: 0,
        isTransferListed: false,
        morale: clamp(player.morale - 10, 35, 85),
      };

  const academy = club.youthAcademy!;
  const nextCategories = { ...academy.categories };
  if (prevCategory && nextCategories[prevCategory]) {
    nextCategories[prevCategory] = {
      ...nextCategories[prevCategory],
      lastSeasonReleases: nextCategories[prevCategory].lastSeasonReleases + 1,
    };
  }

  return {
    state: {
      ...state,
      clubs: {
        ...state.clubs,
        [club.id]: {
          ...club,
          youthAcademy: {
            ...academy,
            categories: nextCategories,
          },
        },
      },
      players: { ...state.players, [playerId]: releasedPlayer },
    },
    ok: true,
    message: entersFreeMarket
      ? `${player.name} dispensado da base e liberado como agente livre no mercado.`
      : `${player.name} desligado das categorias de base (${player.age} anos).`,
  };
}

export function offerYouthContract(
  state: GameState,
  playerId: string,
  contractType: YouthContractType,
  years = 3,
): { state: GameState; ok: boolean; message: string } {
  const player = state.players[playerId];
  if (!player || !isYouthAcademyPlayer(player) || !player.clubId) {
    return { state, ok: false, message: 'Atleta não encontrado na base.' };
  }
  if (contractType === 'profissional' && player.age < 16) {
    return {
      state,
      ok: false,
      message: 'Contrato profissional só pode ser assinado a partir dos 16 anos.',
    };
  }

  const clampedYears = clamp(Math.round(years), 2, 5);
  const rawWage = calculateWeeklyWage(player.overall);
  const nextWage =
    contractType === 'profissional'
      ? Math.max(player.wage, Math.round(rawWage * 0.72))
      : Math.max(2_500, Math.round(rawWage * 0.36));

  const updatedPlayer: Player = {
    ...player,
    youthContractType: contractType,
    contractYears: clampedYears,
    wage: nextWage,
    morale: clamp(player.morale + 7, 50, 99),
  };

  return {
    state: {
      ...state,
      players: { ...state.players, [playerId]: updatedPlayer },
    },
    ok: true,
    message:
      contractType === 'profissional'
        ? `Contrato profissional juvenil (${clampedYears} anos) assinado com ${player.name}.`
        : `Vínculo de formação renovado por ${clampedYears} anos com ${player.name}.`,
  };
}

export function upgradeClubYouthInfrastructure(
  state: GameState,
  clubId = state.userClubId,
): { state: GameState; ok: boolean; message: string } {
  const rawClub = state.clubs[clubId];
  if (!rawClub) return { state, ok: false, message: 'Clube não encontrado.' };

  const currentLvl = clamp(rawClub.facilities.youth || 1, 1, 5);
  if (currentLvl >= 5) {
    return { state, ok: false, message: 'A academia já está no nível máximo (5/5).' };
  }

  const cost = getYouthFacilityUpgradeCost(rawClub);
  if (rawClub.balance < cost) {
    return {
      state,
      ok: false,
      message: 'Saldo bancário insuficiente para expandir a infraestrutura da base.',
    };
  }

  const nextLvl = currentLvl + 1;
  const upgradedClub = syncClubYouthAcademyWithFacilities({
    ...rawClub,
    balance: rawClub.balance - cost,
    facilities: {
      ...rawClub.facilities,
      youth: nextLvl,
    },
  });

  const nextSpec = getYouthInfrastructureSpec(nextLvl);
  const upgradeRecord: FinancialRecord = {
    id: `fin_youth_infra_s${state.season}_r${state.currentRound}_l${nextLvl}`,
    round: state.currentRound,
    season: state.season,
    category: 'Base & Formação',
    description: `Expansão da Academia para Nível ${nextLvl}/5 (${nextSpec.name})`,
    amount: -cost,
  };
  const nextFinances: FinancialRecord[] =
    clubId === state.userClubId
      ? [upgradeRecord, ...state.finances].slice(0, 90)
      : state.finances;

  return {
    state: {
      ...state,
      clubs: { ...state.clubs, [clubId]: upgradedClub },
      finances: nextFinances,
    },
    ok: true,
    message: `Academia expandida para Nível ${nextLvl}/5 — ${nextSpec.name}!`,
  };
}

export function updateYouthCategoryStaffTier(
  state: GameState,
  categoryId: YouthCategoryId,
  tier: YouthStaffTier,
): { state: GameState; ok: boolean; message: string } {
  const club = syncClubYouthAcademyWithFacilities(state.clubs[state.userClubId]);
  const academy = club.youthAcademy!;
  const catState = academy.categories[categoryId];
  if (!catState?.active) {
    return { state, ok: false, message: 'Categoria ainda não está ativa no clube.' };
  }
  if (catState.staff.tier === tier) {
    return { state, ok: false, message: 'A comissão técnica já atua nesse nível.' };
  }

  const nextStaff = buildYouthCategoryStaff(
    club,
    categoryId,
    tier,
    `s${state.season}_r${state.currentRound}`,
  );
  const nextTrainingLevel = computeCategoryTrainingLevel(club.facilities.youth, nextStaff);

  const updatedClub: Club = {
    ...club,
    youthAcademy: {
      ...academy,
      categories: {
        ...academy.categories,
        [categoryId]: {
          ...catState,
          staff: nextStaff,
          trainingLevel: nextTrainingLevel,
        },
      },
    },
  };

  return {
    state: {
      ...state,
      clubs: { ...state.clubs, [club.id]: updatedClub },
    },
    ok: true,
    message: `${YOUTH_CATEGORY_SPECS[categoryId].label} agora conta com ${YOUTH_STAFF_TIERS[tier].label} (${nextStaff.headName}).`,
  };
}

// ============================================================================
// ANNUAL YOUTH ACADEMY CYCLE (ALL CLUBS: USER + AI)
// ============================================================================

export interface AnnualYouthCyclePreResult {
  clubs: Record<string, Club>;
  players: Record<string, Player>;
  promotedToSeniorIds: string[];
  releasedToFreeAgencyIds: string[];
  aiInfrastructureUpgrades: string[];
  breakthroughCount: number;
  stalledCount: number;
}

/**
 * Phase A of seasonal turnover (runs BEFORE senior worldPopulationEngine cycle):
 * 1. Develops & ages all active youth academy players (+1 age, non-linear evolution)
 * 2. Transitions youth players upward between active categories by age (NO auto-promotion to senior!)
 * 3. Runs AI clubs' youth decisions: infrastructure upgrades, promotions by merit, releases, market listing
 * 4. Cleans up unattached amateur youth aged 19+ so the world stays clean
 */
export function runAnnualYouthDevelopmentAndAI(params: {
  finishedSeason: number;
  nextSeason: number;
  worldSeed: number;
  userClubId: string;
  leagues: League[];
  clubs: Record<string, Club>;
  players: Record<string, Player>;
}): AnnualYouthCyclePreResult {
  const { finishedSeason, nextSeason, worldSeed, userClubId, clubs, players } = params;
  const rng = createSeededRng(`youth_annual_dev_${worldSeed}_s${nextSeason}`);

  const nextClubs: Record<string, Club> = {};
  const nextPlayers: Record<string, Player> = { ...players };
  const promotedToSeniorIds: string[] = [];
  const releasedToFreeAgencyIds: string[] = [];
  const aiInfrastructureUpgrades: string[] = [];
  let breakthroughCount = 0;
  let stalledCount = 0;

  const sortedClubIds = Object.keys(clubs).sort();

  // Ensure every club has a synced youthAcademy and reset per-season counters
  for (const clubId of sortedClubIds) {
    const synced = syncClubYouthAcademyWithFacilities(clubs[clubId]);
    const ac = synced.youthAcademy!;
    const resetCats = {} as Record<YouthCategoryId, YouthCategoryState>;
    for (const catId of YOUTH_CATEGORY_ORDER) {
      resetCats[catId] = {
        ...ac.categories[catId],
        lastSeasonPromotions: 0,
        lastSeasonReleases: 0,
        lastSeasonIntakes: 0,
      };
    }
    nextClubs[clubId] = {
      ...synced,
      youthAcademy: { ...ac, categories: resetCats },
    };
  }

  // Step 1: Index youth players and senior squad counts ONCE in O(P), then develop & age youth
  const youthByClubCat = new Map<string, Player[]>();
  const seniorCountByClub = new Map<string, number>();
  let currentSeniorFreeAgents = 0;
  const sortedPlayerIds = Object.keys(nextPlayers).sort();

  for (const pid of sortedPlayerIds) {
    const p = nextPlayers[pid];
    if (isPlayerRetired(p)) continue;

    // Handle previously released unattached amateur youth (13-16yo)
    if (isUnattachedYouth(p)) {
      const nextAge = p.age + 1;
      if (nextAge >= 18) {
        if (p.overall >= 62 && currentSeniorFreeAgents < 85 && rng() < 0.25) {
          nextPlayers[pid] = {
            ...p,
            age: nextAge,
            squadLevel: 'senior',
            isTransferListed: true,
            wage: calculateWeeklyWage(p.overall),
          };
          currentSeniorFreeAgents++;
        } else {
          delete nextPlayers[pid];
        }
      } else {
        nextPlayers[pid] = { ...p, age: nextAge };
      }
      continue;
    }

    if (isSeniorSquadPlayer(p)) {
      if (p.clubId) {
        seniorCountByClub.set(p.clubId, (seniorCountByClub.get(p.clubId) ?? 0) + 1);
      } else {
        currentSeniorFreeAgents++;
      }
      continue;
    }

    if (!isYouthAcademyPlayer(p) || !p.clubId || !nextClubs[p.clubId]) continue;
    const key = `${p.clubId}::${p.youthCategory || 'sub20'}`;
    if (!youthByClubCat.has(key)) youthByClubCat.set(key, []);
    youthByClubCat.get(key)!.push(p);
  }

  const clubSeasonStats: Record<
    string,
    { promotions: number; releases: number; breakthroughs: number; stalled: number }
  > = {};

  const evolvedByClubCat = new Map<string, Player[]>();

  for (const clubId of sortedClubIds) {
    clubSeasonStats[clubId] = { promotions: 0, releases: 0, breakthroughs: 0, stalled: 0 };
    const club = nextClubs[clubId];
    const academy = club.youthAcademy!;

    for (const catId of YOUTH_CATEGORY_ORDER) {
      const key = `${clubId}::${catId}`;
      const roster = youthByClubCat.get(key) || [];
      const catState = academy.categories[catId];
      const evolvedRoster: Player[] = [];
      for (const yp of roster) {
        const { player: evolved, entry } = developYouthPlayerForSeason({
          player: yp,
          club,
          categoryState: catState,
          categoryRosterSize: roster.length,
          finishedSeason,
          rng,
        });
        nextPlayers[yp.id] = evolved;
        evolvedRoster.push(evolved);
        if (entry.trend === 'surpresa') {
          breakthroughCount++;
          clubSeasonStats[clubId].breakthroughs++;
        } else if (entry.trend === 'estagnada') {
          stalledCount++;
          clubSeasonStats[clubId].stalled++;
        }
      }
      evolvedByClubCat.set(key, evolvedRoster);
    }
  }

  // Step 2: Category age transitions using O(1) club/category buckets
  // (NEVER auto-promotes to senior solely due to age!)
  for (const clubId of sortedClubIds) {
    const club = nextClubs[clubId];
    const isAI = clubId !== userClubId;

    // 2A. AI Club Infrastructure Investment
    if (isAI) {
      const currentLvl = club.facilities.youth;
      const upgradeCost = getYouthFacilityUpgradeCost(club);
      const desiredLvl =
        club.reputation >= 84
          ? 5
          : club.reputation >= 76
            ? 4
            : club.reputation >= 67
              ? 3
              : club.reputation >= 59
                ? 2
                : 1;
      if (
        currentLvl < desiredLvl &&
        currentLvl < 5 &&
        club.balance >= upgradeCost * 1.45 &&
        rng() < 0.35
      ) {
        nextClubs[clubId] = syncClubYouthAcademyWithFacilities({
          ...club,
          balance: club.balance - upgradeCost,
          facilities: {
            ...club.facilities,
            youth: currentLvl + 1,
          },
        });
        aiInfrastructureUpgrades.push(clubId);
      }
    }

    const activeClub = nextClubs[clubId];
    const activeAcademy = activeClub.youthAcademy!;

    const getBucket = (catId: YouthCategoryId): Player[] =>
      evolvedByClubCat.get(`${clubId}::${catId}`) || [];
    const setBucket = (catId: YouthCategoryId, list: Player[]) => {
      evolvedByClubCat.set(`${clubId}::${catId}`, list);
    };

    // 2B. Move players aging out of lower categories into the next active category
    const moveOrder: YouthCategoryId[] = ['sub18', 'sub17', 'sub15'];
    for (const catId of moveOrder) {
      const spec = YOUTH_CATEGORY_SPECS[catId];
      const nextCat = getNextActiveCategoryUp(activeAcademy, catId);
      if (!nextCat) continue;

      const catPlayers = [...getBucket(catId)].sort(
        (a, b) => b.age - a.age || b.overall - a.overall,
      );
      const nextBucket = [...getBucket(nextCat)];
      const remainingBucket: Player[] = [];
      const nextCap = activeAcademy.categories[nextCat].maxCapacity;

      for (const yp of catPlayers) {
        const mustMove = yp.age > spec.maxAge;
        const earlyReady =
          yp.age === spec.maxAge &&
          yp.overall >= (catId === 'sub15' ? 54 : catId === 'sub17' ? 60 : 64) &&
          rng() < 0.35;

        if ((mustMove || earlyReady) && nextBucket.length < nextCap) {
          const nextSpec = YOUTH_CATEGORY_SPECS[nextCat];
          const moved: Player = {
            ...yp,
            youthCategory: nextCat,
            ageLimitWarning: yp.age >= nextSpec.alertAge,
          };
          nextPlayers[yp.id] = moved;
          nextBucket.push(moved);
        } else {
          const stayed: Player = {
            ...yp,
            ageLimitWarning: yp.age >= spec.alertAge,
          };
          nextPlayers[yp.id] = stayed;
          remainingBucket.push(stayed);
        }
      }

      setBucket(catId, remainingBucket);
      setBucket(nextCat, nextBucket);
    }

    // Update ageLimitWarning for Sub-20
    const sub20Updated = getBucket('sub20').map((yp) => {
      const u: Player = {
        ...yp,
        ageLimitWarning: yp.age >= YOUTH_CATEGORY_SPECS.sub20.alertAge,
      };
      nextPlayers[yp.id] = u;
      return u;
    });
    setBucket('sub20', sub20Updated);

    // 2C. AI Club Promotions, Market Listings, and Over-Age / Surplus Releases
    if (isAI) {
      const seniorCount = seniorCountByClub.get(clubId) ?? 0;
      const seniorNeeds = Math.max(0, 19 - seniorCount);
      const minPromoOvr = clamp(activeClub.reputation - 13, 52, 75);

      // AI evaluates observable readiness (current overall + age maturity + slight scouting noise), NEVER omniscient hidden potential
      const candidates = [...getBucket('sub20'), ...getBucket('sub18')]
        .filter((p) => p.age >= 17)
        .sort((a, b) => b.overall - a.overall || b.age - a.age);

      let promotedHere = 0;
      const maxAiPromos = Math.min(2, Math.max(1, seniorNeeds));
      const promotedIdSet = new Set<string>();

      for (const cand of candidates) {
        if (promotedHere >= maxAiPromos) break;
        if (seniorCount + promotedHere >= 20) break;
        const fillsNeed = seniorCount + promotedHere < 19 && cand.overall >= minPromoOvr - 2;
        const standout =
          cand.overall >= minPromoOvr + 1 && (cand.age >= 19 || cand.overall >= minPromoOvr + 4);

        if (fillsNeed || standout) {
          const prevCat = cand.youthCategory!;
          nextPlayers[cand.id] = {
            ...cand,
            squadLevel: 'senior',
            youthCategory: undefined,
            youthContractType: 'profissional',
            ageLimitWarning: false,
            promotedSeason: nextSeason,
            isHomegrown: true,
            contractYears: 3 + Math.floor(rng() * 2),
            wage: Math.max(cand.wage, calculateWeeklyWage(cand.overall)),
            marketValue: calculateMarketValue(cand.overall, cand.potential, cand.age),
            isTransferListed: seniorCount + promotedHere >= 19 && rng() < 0.25,
          };
          promotedToSeniorIds.push(cand.id);
          promotedIdSet.add(cand.id);
          promotedHere++;
          clubSeasonStats[clubId].promotions++;
          activeAcademy.categories[prevCat].lastSeasonPromotions++;
        }
      }

      if (promotedIdSet.size > 0) {
        setBucket('sub20', getBucket('sub20').filter((p) => !promotedIdSet.has(p.id)));
        setBucket('sub18', getBucket('sub18').filter((p) => !promotedIdSet.has(p.id)));
      }

      // Release over-age (21+) and excess surplus youth so AI categories never bloat;
      // low-infrastructure clubs also face higher talent-retention attrition on expiring formation contracts.
      const aiInfraSpec = getYouthInfrastructureSpec(activeClub.facilities.youth);
      for (const catId of YOUTH_CATEGORY_ORDER) {
        const spec = YOUTH_CATEGORY_SPECS[catId];
        const catState = activeAcademy.categories[catId];
        const roster = [...getBucket(catId)].sort((a, b) => a.overall - b.overall);

        let currentCount = roster.length;
        const kept: Player[] = [];
        for (const yp of roster) {
          const isOverMaxAge = yp.age > spec.maxAge;
          const isSub20AgedOut = catId === 'sub20' && yp.age >= 21;
          const isSurplusWeak =
            currentCount > Math.round(catState.maxCapacity * 0.72) &&
            yp.age >= spec.alertAge &&
            yp.overall < minPromoOvr - 6;

          const retentionFailureChance = clamp(
            0.22 - aiInfraSpec.retentionBonus / 180 - (catState.staff.workingWithYouth - 60) / 400,
            0.02,
            0.26,
          );
          const failedRetentionExit =
            yp.age >= 18 &&
            yp.youthContractType !== 'profissional' &&
            yp.contractYears <= 1 &&
            yp.morale < 56 &&
            rng() < retentionFailureChance;

          if (
            isSub20AgedOut ||
            (isOverMaxAge && yp.age >= spec.maxAge + 2) ||
            isSurplusWeak ||
            failedRetentionExit
          ) {
            // Only genuinely pro-level youngsters enter the 92-club pro free-agent market,
            // within a sustainable market ceiling so semi-pro exits don't flood the pro database.
            const entersFreeMarket =
              yp.age >= 17 &&
              yp.overall >= 65 &&
              currentSeniorFreeAgents < 80 &&
              (failedRetentionExit || rng() < 0.35);
            if (entersFreeMarket) {
              nextPlayers[yp.id] = {
                ...yp,
                clubId: null,
                squadLevel: 'senior',
                youthCategory: undefined,
                ageLimitWarning: false,
                contractYears: 0,
                isTransferListed: true,
                wage: calculateWeeklyWage(yp.overall),
                marketValue: calculateMarketValue(yp.overall, yp.potential, yp.age),
              };
              releasedToFreeAgencyIds.push(yp.id);
              currentSeniorFreeAgents++;
            } else {
              delete nextPlayers[yp.id];
            }
            currentCount--;
            clubSeasonStats[clubId].releases++;
            catState.lastSeasonReleases++;
          } else {
            kept.push(yp);
          }
        }
        setBucket(catId, kept);
      }
    } else {
      // User club: NEVER auto-promote; give 1 grace season with alert at age 20->21 in Sub-20,
      // then enforce hard over-age exit at age >= 22 (Sub-20) or maxAge + 2 (blocked lower categories).
      for (const catId of YOUTH_CATEGORY_ORDER) {
        const spec = YOUTH_CATEGORY_SPECS[catId];
        const kept: Player[] = [];
        for (const yp of getBucket(catId)) {
          const exceededHardAgeLimit =
            (catId === 'sub20' && yp.age >= 22) || yp.age >= spec.maxAge + 2;
          if (exceededHardAgeLimit) {
            if (yp.age >= 17 && yp.overall >= 60) {
              nextPlayers[yp.id] = {
                ...yp,
                clubId: null,
                squadLevel: 'senior',
                youthCategory: undefined,
                ageLimitWarning: false,
                contractYears: 0,
                isTransferListed: true,
                wage: calculateWeeklyWage(yp.overall),
                marketValue: calculateMarketValue(yp.overall, yp.potential, yp.age),
              };
              releasedToFreeAgencyIds.push(yp.id);
              currentSeniorFreeAgents++;
            } else {
              delete nextPlayers[yp.id];
            }
            clubSeasonStats[clubId].releases++;
            activeAcademy.categories[catId].lastSeasonReleases++;
          } else {
            kept.push(yp);
          }
        }
        setBucket(catId, kept);
      }
    }

    nextClubs[clubId] = {
      ...activeClub,
      youthAcademy: {
        ...activeAcademy,
        lastSeasonSummary: {
          season: finishedSeason,
          intakes: 0, // populated in intake phase
          promotions: clubSeasonStats[clubId].promotions,
          releases: clubSeasonStats[clubId].releases,
          breakthroughs: clubSeasonStats[clubId].breakthroughs,
          stalled: clubSeasonStats[clubId].stalled,
        },
      },
    };
  }

  return {
    clubs: nextClubs,
    players: nextPlayers,
    promotedToSeniorIds,
    releasedToFreeAgencyIds,
    aiInfrastructureUpgrades,
    breakthroughCount,
    stalledCount,
  };
}

/**
 * Phase B of seasonal turnover (runs AFTER senior worldPopulationEngine cycle):
 * Generates annual fresh youth intakes for all clubs' active categories strictly within maxCapacity,
 * reusing generateProceduralPlayer and populationSequence with zero duplication.
 */
export function replenishAnnualYouthIntakes(params: {
  nextSeason: number;
  worldSeed: number;
  populationSequence: number;
  userClubId: string;
  leagues: League[];
  clubs: Record<string, Club>;
  players: Record<string, Player>;
}): {
  clubs: Record<string, Club>;
  players: Record<string, Player>;
  populationSequence: number;
  generatedYouthIds: string[];
} {
  const { nextSeason, worldSeed, userClubId, leagues, clubs, players } = params;
  const rng = createSeededRng(`youth_annual_intake_${worldSeed}_s${nextSeason}`);
  let nextSeq = Math.max(1, params.populationSequence || 1);

  const leagueTierById: Record<string, number> = {};
  for (const lg of leagues) {
    leagueTierById[lg.id] = lg.tier;
  }

  const nextClubs: Record<string, Club> = { ...clubs };
  const nextPlayers: Record<string, Player> = { ...players };
  const generatedYouthIds: string[] = [];

  // Pre-index youth players once in O(P)
  const youthByClubCat = new Map<string, Player[]>();
  for (const p of Object.values(nextPlayers)) {
    if (p.clubId && isYouthAcademyPlayer(p) && p.youthCategory) {
      const k = `${p.clubId}::${p.youthCategory}`;
      if (!youthByClubCat.has(k)) youthByClubCat.set(k, []);
      youthByClubCat.get(k)!.push(p);
    }
  }

  for (const clubId of Object.keys(nextClubs).sort()) {
    const club = syncClubYouthAcademyWithFacilities(nextClubs[clubId]);
    const academy = club.youthAcademy!;
    const leagueTier = leagueTierById[club.leagueId] ?? 2;
    const isUser = clubId === userClubId;

    let clubIntakes = 0;
    const updatedCategories = { ...academy.categories };

    for (const catId of YOUTH_CATEGORY_ORDER) {
      const catState = updatedCategories[catId];
      if (!catState.active) continue;

      const roster = youthByClubCat.get(`${clubId}::${catId}`) || [];
      const freeSlots = Math.max(0, catState.maxCapacity - roster.length);
      if (freeSlots === 0) continue;

      // Target healthy occupancy without filling 100% blindly; lower categories get primary fresh blood
      const targetRatio = isUser ? 0.72 : 0.56;
      const desiredSize = Math.min(
        catState.maxCapacity,
        Math.max(isUser ? 8 : 5, Math.round(catState.maxCapacity * targetRatio)),
      );
      const deficit = Math.max(0, desiredSize - roster.length);

      // Lowest active category receives natural new cohort every season (2–4 athletes if space)
      const isEntryCategory =
        YOUTH_CATEGORY_ORDER.find((c) => updatedCategories[c].active) === catId;
      const annualCohort = isEntryCategory
        ? Math.min(freeSlots, Math.max(deficit, isUser ? 3 : 2))
        : Math.min(freeSlots, deficit);

      const workingRoster = [...roster];
      let catIntakes = 0;

      for (let i = 0; i < annualCohort; i++) {
        const newId = `p_gen_s${nextSeason}_${nextSeq++}`;
        const created = enrollYouthPlayerInAcademy({
          id: newId,
          season: nextSeason,
          club,
          leagueTier,
          categoryId: catId,
          existingCategoryRoster: workingRoster,
          originSource: 'club_academy',
          rng,
        });
        if (!created) break;
        nextPlayers[newId] = created;
        workingRoster.push(created);
        generatedYouthIds.push(newId);
        catIntakes++;
        clubIntakes++;
      }

      updatedCategories[catId] = {
        ...catState,
        lastSeasonIntakes: catIntakes,
      };
    }

    nextClubs[clubId] = {
      ...club,
      youthAcademy: {
        ...academy,
        categories: updatedCategories,
        lastSeasonSummary: academy.lastSeasonSummary
          ? {
              ...academy.lastSeasonSummary,
              intakes: clubIntakes,
            }
          : {
              season: nextSeason - 1,
              intakes: clubIntakes,
              promotions: 0,
              releases: 0,
              breakthroughs: 0,
              stalled: 0,
            },
      },
    };
  }

  return {
    clubs: nextClubs,
    players: nextPlayers,
    populationSequence: nextSeq,
    generatedYouthIds,
  };
}
