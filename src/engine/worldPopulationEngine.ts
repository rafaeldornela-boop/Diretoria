import {
  ALL_SCOUTING_REGIONS,
  buildAttributesForPosition,
  calculateMarketValue,
  calculateWeeklyWage,
  NATIONALITIES_BY_REGION,
  SQUAD_POSITION_TEMPLATE,
} from '../data/worldDatabase';
import {
  generatePersonNameForNationality,
  pickNationalityForRegion,
} from '../data/nameDatabase';
import {
  Club,
  League,
  ObserverReport,
  Player,
  PlayerAttributes,
  PlayerOriginType,
  Position,
  ScoutReport,
  ScoutingRegion,
  SeasonHistoryEntry,
  SquadLevel,
  YouthCategoryId,
  YouthContractType,
  YouthOriginSource,
} from '../types/game';
import {
  AttributeKey,
  computeHiddenOverallFromAttributes,
  createSeededRng,
  derivePositionalIdentity,
  generateCoherentPersonalityAndTraits,
  inferPlayingProfile,
  mapProfileToTacticalRole,
} from './playerIdentityEngine';
import { autoPickBestLineup } from './tacticsEngine';
import { ensurePlayerPhysicalProfile } from './injuryEngine';
import {
  isPlayerActive,
  isSeniorSquadPlayer,
  isYouthAcademyPlayer,
} from './playerEligibility';
import {
  computeProfessionalSquadDeficits,
  countClubProfessionalPlayers,
  getClubProfessionalSquad,
  isClubProfessionalPlayer,
  MIN_PROFESSIONAL_SQUAD_SIZE,
  PROFESSIONAL_SQUAD_POSITION_DISTRIBUTION,
  PROFESSIONAL_SQUAD_POSITION_TEMPLATE,
} from './squadMinimumRule';
export { isPlayerActive, isSeniorSquadPlayer, isYouthAcademyPlayer };
export {
  computeProfessionalSquadDeficits,
  countClubProfessionalPlayers,
  getClubProfessionalSquad,
  isClubProfessionalPlayer,
  MIN_PROFESSIONAL_SQUAD_SIZE,
  PROFESSIONAL_SQUAD_POSITION_DISTRIBUTION,
  PROFESSIONAL_SQUAD_POSITION_TEMPLATE,
};

export const DEFAULT_WORLD_SEED = 20260712;

export function isPlayerRetired(player: Player | undefined | null): boolean {
  return Boolean(player && player.careerStatus === 'retired');
}
export function isUnattachedYouth(player: Player | undefined | null): boolean {
  return Boolean(
    player &&
      player.careerStatus !== 'retired' &&
      player.squadLevel === 'youth' &&
      player.clubId === null,
  );
}

export function deriveCareerWorldSeed(userClubId: string, customKey?: string): number {
  const input = `diretoria_career_seed_${customKey ? `${userClubId}::${customKey}` : userClubId}`;
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h % 2_000_000_000) + 1;
}

export interface RegionalProductionProfile {
  region: ScoutingRegion;
  /** Relative share in global/free-agent generation */
  globalWeight: number;
  /** Slight shift to starting quality baseline */
  baseOvrMod: number;
  /** Slight shift to upper-tail ceiling */
  ceilingMod: number;
  /** Subtle regional attribute identity (not rigid clones) */
  attributeBias: Partial<Record<AttributeKey, number>>;
}

export const REGIONAL_PRODUCTION_PROFILES: Record<ScoutingRegion, RegionalProductionProfile> = {
  'América do Sul': {
    region: 'América do Sul',
    globalWeight: 0.28,
    baseOvrMod: 1,
    ceilingMod: 2,
    attributeBias: { dribbling: 3, finishing: 2, passing: 1 },
  },
  'Europa Ocidental': {
    region: 'Europa Ocidental',
    globalWeight: 0.27,
    baseOvrMod: 2,
    ceilingMod: 2,
    attributeBias: { passing: 2, vision: 2, marking: 2 },
  },
  'África': {
    region: 'África',
    globalWeight: 0.16,
    baseOvrMod: -1,
    ceilingMod: 1,
    attributeBias: { pace: 3, stamina: 3, strength: 2 },
  },
  'Europa Oriental': {
    region: 'Europa Oriental',
    globalWeight: 0.12,
    baseOvrMod: 0,
    ceilingMod: 0,
    attributeBias: { strength: 2, tackling: 2, passing: 1 },
  },
  'América do Norte': {
    region: 'América do Norte',
    globalWeight: 0.09,
    baseOvrMod: -2,
    ceilingMod: -2,
    attributeBias: { pace: 2, stamina: 2 },
  },
  'Ásia & Oceania': {
    region: 'Ásia & Oceania',
    globalWeight: 0.08,
    baseOvrMod: -2,
    ceilingMod: -2,
    attributeBias: { stamina: 3, passing: 2, vision: 1 },
  },
};

export type TalentTier =
  | 'very_weak'
  | 'average'
  | 'good_pro'
  | 'interesting_prospect'
  | 'rare_big_talent'
  | 'extraordinary';

interface TalentTierSpec {
  tier: TalentTier;
  cumulativeProb: number;
  ovrRange: [number, number];
  potRange: [number, number];
}

/**
 * Realistic pyramid: most players are weak/average/solid pros;
 * high-potential gems are scarce and extraordinary players (~1%) are truly rare.
 */
const TALENT_TIERS: TalentTierSpec[] = [
  { tier: 'very_weak', cumulativeProb: 0.17, ovrRange: [44, 54], potRange: [49, 61] },
  { tier: 'average', cumulativeProb: 0.56, ovrRange: [52, 63], potRange: [60, 70] },
  { tier: 'good_pro', cumulativeProb: 0.82, ovrRange: [58, 69], potRange: [69, 77] },
  { tier: 'interesting_prospect', cumulativeProb: 0.945, ovrRange: [54, 67], potRange: [76, 82] },
  { tier: 'rare_big_talent', cumulativeProb: 0.99, ovrRange: [58, 72], potRange: [83, 88] },
  { tier: 'extraordinary', cumulativeProb: 1.0, ovrRange: [62, 75], potRange: [89, 95] },
];

const COUNTRY_TO_REGION: Record<string, ScoutingRegion> = {
  Brasil: 'América do Sul',
  Argentina: 'América do Sul',
  Uruguai: 'América do Sul',
  Colômbia: 'América do Sul',
  Equador: 'América do Sul',
  Paraguai: 'América do Sul',
  França: 'Europa Ocidental',
  Espanha: 'Europa Ocidental',
  Inglaterra: 'Europa Ocidental',
  Itália: 'Europa Ocidental',
  Alemanha: 'Europa Ocidental',
  Portugal: 'Europa Ocidental',
  Holanda: 'Europa Ocidental',
  Croácia: 'Europa Oriental',
  Sérvia: 'Europa Oriental',
  Polônia: 'Europa Oriental',
  'Rep. Tcheca': 'Europa Oriental',
  Ucrânia: 'Europa Oriental',
  Geórgia: 'Europa Oriental',
  Marrocos: 'África',
  Senegal: 'África',
  Nigéria: 'África',
  'Costa do Marfim': 'África',
  Camarões: 'África',
  Gana: 'África',
  Japão: 'Ásia & Oceania',
  'Coreia do Sul': 'Ásia & Oceania',
  Austrália: 'Ásia & Oceania',
  Irã: 'Ásia & Oceania',
  'Arábia Saudita': 'Ásia & Oceania',
  'Estados Unidos': 'América do Norte',
  Canadá: 'América do Norte',
  México: 'América do Norte',
};

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function emptySeasonStats(): Player['seasonStats'] {
  return {
    matches: 0,
    minutes: 0,
    goals: 0,
    assists: 0,
    xg: 0,
    xa: 0,
    shots: 0,
    shotsOnTarget: 0,
    passesAttempted: 0,
    passesCompleted: 0,
    tackles: 0,
    interceptions: 0,
    saves: 0,
    yellowCards: 0,
    redCards: 0,
    ratingSum: 0,
    ratingCount: 0,
    ovrDelta: 0,
  };
}

export function inferClubRegion(club: Club): ScoutingRegion {
  return COUNTRY_TO_REGION[club.country] ?? 'América do Sul';
}

export function pickWeightedRegion(rng: () => number): ScoutingRegion {
  const roll = rng();
  let acc = 0;
  for (const region of ALL_SCOUTING_REGIONS) {
    acc += REGIONAL_PRODUCTION_PROFILES[region].globalWeight;
    if (roll <= acc) return region;
  }
  return 'América do Sul';
}

function sampleTalentTier(
  rng: () => number,
  contextBonus = 0, // slight shift for elite clubs vs lower-tier clubs (-0.06 to +0.06)
): TalentTierSpec {
  const raw = clamp(rng() + contextBonus, 0, 0.9999);
  for (const spec of TALENT_TIERS) {
    if (raw <= spec.cumulativeProb) return spec;
  }
  return TALENT_TIERS[TALENT_TIERS.length - 1];
}

function applyAttributeBiases(
  attrs: PlayerAttributes,
  bias: Partial<Record<AttributeKey, number>>,
  pos: Position,
  rng: () => number,
): PlayerAttributes {
  const next: PlayerAttributes = { ...attrs };
  const keys = Object.keys(bias) as AttributeKey[];
  for (const key of keys) {
    if (pos === 'GOL' && key !== 'goalkeeping' && key !== 'passing' && key !== 'vision') {
      continue;
    }
    const delta = bias[key] ?? 0;
    const jitter = Math.round((rng() - 0.5) * 2);
    next[key] = clamp(next[key] + delta + jitter, 24, 97);
  }
  return next;
}

export interface GenerateProceduralPlayerParams {
  id: string;
  season: number;
  region: ScoutingRegion;
  position: Position;
  clubId: string | null;
  clubCountry?: string;
  clubReputation?: number;
  leagueTier?: number;
  originType: PlayerOriginType;
  ageOverride?: number;
  squadLevel?: SquadLevel;
  youthCategory?: YouthCategoryId;
  youthOriginSource?: YouthOriginSource;
  youthContractType?: YouthContractType;
  /** When true, generates a realistic backup/depth player instead of a starter-level roll. */
  isSquadDepth?: boolean;
  /** Optional upper OVR ceiling applied when anchoring depth players to a club's current squad. */
  maxOverallOverride?: number;
  rng: () => number;
}

/**
 * Generates a single procedural player reusing worldDatabase lists & attribute builder
 * plus playerIdentityEngine's four-layer identity pipeline.
 */
export function generateProceduralPlayer(params: GenerateProceduralPlayerParams): Player {
  const {
    id,
    season,
    region,
    position,
    clubId,
    clubCountry,
    clubReputation,
    leagueTier = 2,
    originType,
    ageOverride,
    squadLevel = 'senior',
    youthCategory,
    youthOriginSource,
    youthContractType,
    isSquadDepth = false,
    maxOverallOverride,
    rng,
  } = params;

  const profile = REGIONAL_PRODUCTION_PROFILES[region];

  // Determine nationality FIRST so the generated name is strictly coherent with it.
  // Brazil stays strongly dominant for Brazilian clubs and South America in general.
  const nationality = pickNationalityForRegion(
    region,
    NATIONALITIES_BY_REGION,
    rng,
    clubCountry,
    COUNTRY_TO_REGION,
  );
  const name = generatePersonNameForNationality(nationality, rng, {
    allowNickname: true,
  });

  // Coherent entry age by origin
  let age = ageOverride ?? 17;
  if (ageOverride === undefined) {
    if (originType === 'club_youth_intake') {
      const r = rng();
      age = r < 0.25 ? 16 : r < 0.65 ? 17 : r < 0.9 ? 18 : 19;
    } else {
      const r = rng();
      age = r < 0.2 ? 17 : r < 0.48 ? 18 : r < 0.72 ? 19 : r < 0.88 ? 20 : r < 0.96 ? 21 : 22;
    }
  }

  // Context bonus shifts talent probabilities moderately without turning big clubs into star factories
  const contextBonus =
    clubReputation !== undefined
      ? clamp((clubReputation - 72) * 0.0022, -0.055, 0.055)
      : 0;
  const tierSpec = sampleTalentTier(rng, contextBonus);

  const [minOvr, maxOvr] = tierSpec.ovrRange;
  const [minPot, maxPot] = tierSpec.potRange;

  let targetOvr =
    minOvr + Math.round(rng() * (maxOvr - minOvr)) + profile.baseOvrMod;
  let targetPot =
    minPot + Math.round(rng() * (maxPot - minPot)) + profile.ceilingMod;

  // Club tier anchor (soft pull so lower-tier clubs get realistic intakes while keeping surprises)
  if (clubReputation !== undefined) {
    const repShift = Math.round((clubReputation - 72) * 0.22);
    targetOvr += repShift;
    targetPot += Math.round(repShift * 0.65);
  }

  // Decouple initial OVR from Potential via development profiles:
  // 1) Raw high-ceiling youngster (starts low OVR, large headroom)
  // 2) Ready-early low-ceiling player (starts higher OVR, small headroom)
  // 3) Standard curve
  const devRoll = rng();
  if (devRoll < 0.28 && age <= 18) {
    // Raw prospect: lower starting OVR, untouched/slightly boosted ceiling
    targetOvr -= 4 + Math.round(rng() * 4);
    targetPot += Math.round(rng() * 3);
  } else if (devRoll < 0.50 && tierSpec.tier !== 'extraordinary') {
    // Ready-early: higher current level, minimal headroom
    targetOvr += 3 + Math.round(rng() * 4);
    const smallHeadroom = 1 + Math.round(rng() * 4);
    targetPot = Math.min(targetPot, targetOvr + smallHeadroom);
  }

  // Younger players start rawer (especially 13-15yo academy entrants)
  if (age <= 14) {
    targetOvr -= 8 + Math.round(rng() * 4);
  } else if (age === 15) {
    targetOvr -= 6 + Math.round(rng() * 3);
  } else if (age === 16) {
    targetOvr -= 3 + Math.round(rng() * 2);
  } else if (age === 17 && squadLevel === 'youth') {
    targetOvr -= 2 + Math.round(rng() * 2);
  } else if (age >= 21) {
    targetOvr += 2 + Math.round(rng() * 2);
  }

  if (isSquadDepth) {
    targetOvr -= 2 + Math.round(rng() * 4);
  }

  const effectiveMaxOvr =
    maxOverallOverride !== undefined ? clamp(Math.round(maxOverallOverride), 42, 82) : 80;
  targetOvr = clamp(Math.round(targetOvr), 42, effectiveMaxOvr);
  targetPot = clamp(Math.round(targetPot), targetOvr, 95);

  // Reuse worldDatabase.ts buildAttributesForPosition directly + subtle regional tilt
  const baseAttrs = buildAttributesForPosition(position, targetOvr, rng);
  const attrs = applyAttributeBiases(baseAttrs, profile.attributeBias, position, rng);

  // Keep overall coherent with generated attributes while staying inside realistic tier bounds
  const computedOvr = computeHiddenOverallFromAttributes(position, attrs);
  const overall = clamp(
    Math.round(targetOvr * 0.55 + computedOvr * 0.45),
    42,
    maxOverallOverride !== undefined ? effectiveMaxOvr : 82,
  );
  const potential = clamp(Math.max(overall, targetPot), overall, 95);

  const playingProfile = inferPlayingProfile(position, attrs);
  const { secondaryPositions, positionFamiliarity } = derivePositionalIdentity(
    position,
    attrs,
    rng,
  );
  const isHomegrown = Boolean(clubId && originType === 'club_youth_intake');
  const { personality, specialTraits, ambition } = generateCoherentPersonalityAndTraits({
    age,
    hiddenLevel: overall,
    potential,
    position,
    attributes: attrs,
    isHomegrown,
    leagueTier,
    rng,
  });

  const isYouth = squadLevel === 'youth';
  const resolvedYouthContract: YouthContractType | undefined = isYouth
    ? youthContractType ?? (age >= 18 ? 'profissional' : 'formacao')
    : undefined;
  const rawMarketValue = calculateMarketValue(overall, potential, age);
  const marketValue = isYouth
    ? Math.max(100_000, Math.round(rawMarketValue * (age <= 15 ? 0.35 : age <= 17 ? 0.55 : 0.78)))
    : rawMarketValue;
  const rawWage = calculateWeeklyWage(overall);
  const wage = isYouth
    ? Math.max(
        2_500,
        Math.round(
          rawWage *
            (resolvedYouthContract === 'formacao'
              ? age <= 15
                ? 0.25
                : 0.38
              : 0.6),
        ),
      )
    : rawWage;

  return {
    id,
    name,
    nationality,
    region,
    age,
    position,
    secondaryPositions,
    positionFamiliarity,
    playingProfile,
    overall,
    potential,
    marketValue,
    wage,
    contractYears: clubId ? 2 + Math.floor(rng() * 3) : 0,
    morale: 70 + Math.floor(rng() * 18),
    fitness: 90 + Math.floor(rng() * 10),
    form: [6.5, 6.6, 6.7, 6.6, 6.8],
    attributes: attrs,
    role: mapProfileToTacticalRole(playingProfile, position),
    trait: specialTraits[0],
    specialTraits,
    personality,
    ambition,
    physicalProfile: ensurePlayerPhysicalProfile({
      id,
      age,
      position,
      specialTraits,
    }),
    clubId,
    isTransferListed: clubId === null && !isYouth,
    isHomegrown,
    careerStatus: 'active',
    originType,
    generatedSeason: season,
    squadLevel,
    youthCategory: isYouth ? youthCategory : undefined,
    youthContractType: resolvedYouthContract,
    youthOriginSource: isYouth ? youthOriginSource ?? 'club_academy' : undefined,
    youthDevelopmentHistory: isYouth ? [] : undefined,
    seasonStats: emptySeasonStats(),
    careerHistory: [],
  };
}

/**
 * Progressive retirement probability considering age, position (goalkeepers last longer),
 * club status, overall level, playing time, and professionalism.
 */
export function computeRetirementProbability(
  player: Player,
  lastSeasonMatches: number,
): number {
  if (!isPlayerActive(player)) return 0;

  const isGK = player.position === 'GOL';
  const age = player.age;
  let prob: number;

  if (isGK) {
    if (age <= 32) {
      prob = player.clubId === null && player.overall <= 55 && age >= 29 ? 0.03 : 0;
    } else if (age === 33) prob = 0.02;
    else if (age === 34) prob = 0.05;
    else if (age === 35) prob = 0.10;
    else if (age === 36) prob = 0.18;
    else if (age === 37) prob = 0.30;
    else if (age === 38) prob = 0.46;
    else if (age === 39) prob = 0.64;
    else if (age === 40) prob = 0.80;
    else if (age === 41) prob = 0.92;
    else prob = 1.0;
  } else {
    if (age <= 29) {
      // Early sporting career exit for uncontracted very low-level fringe players
      if (player.clubId === null && age >= 26 && player.overall <= 56) {
        prob = 0.16;
      } else if (player.clubId === null && age >= 24 && player.overall <= 51) {
        prob = 0.10;
      } else {
        prob = 0;
      }
    } else if (age === 30) prob = 0.015;
    else if (age === 31) prob = 0.04;
    else if (age === 32) prob = 0.09;
    else if (age === 33) prob = 0.17;
    else if (age === 34) prob = 0.29;
    else if (age === 35) prob = 0.45;
    else if (age === 36) prob = 0.62;
    else if (age === 37) prob = 0.78;
    else if (age === 38) prob = 0.90;
    else if (age === 39) prob = 0.96;
    else prob = 1.0;
  }

  // Situational modifiers
  if (player.clubId === null && age >= (isGK ? 33 : 30)) {
    prob += 0.22;
  } else if (player.clubId === null && age >= 27 && player.overall <= 61) {
    prob += 0.14;
  }

  if (lastSeasonMatches <= 2 && age >= (isGK ? 34 : 31)) {
    prob += 0.10;
  }

  if (player.overall <= 58 && age >= (isGK ? 33 : 30)) {
    prob += 0.12;
  }

  // High-performing or exemplary professionals can stretch their careers slightly
  if (player.overall >= 78 && lastSeasonMatches >= 10 && age < (isGK ? 41 : 38)) {
    prob -= 0.08;
  }
  const professionalism = player.personality?.professionalism ?? 65;
  if (
    (professionalism >= 82 || player.specialTraits?.includes('Profissional exemplar')) &&
    age < (isGK ? 41 : 39)
  ) {
    prob -= 0.04;
  }

  // Mandatory upper cap so veterans cannot become immortal
  if (isGK && age >= 42) return 1.0;
  if (!isGK && age >= 40) return 1.0;

  return clamp(prob, 0, 1);
}

export function shouldPlayerRetire(
  player: Player,
  lastSeasonMatches: number,
  rng: () => number,
): boolean {
  const prob = computeRetirementProbability(player, lastSeasonMatches);
  if (prob <= 0) return false;
  if (prob >= 1) return true;
  return rng() < prob;
}

function adjustAttributesForSeasonChange(
  attrs: PlayerAttributes,
  pos: Position,
  ovrDelta: number,
  ageAfter: number,
  rng: () => number,
): PlayerAttributes {
  const next: PlayerAttributes = { ...attrs };
  const keys = Object.keys(next) as AttributeKey[];

  for (const key of keys) {
    if (pos !== 'GOL' && key === 'goalkeeping') continue;
    if (pos === 'GOL' && key === 'finishing') continue;

    let delta = 0;
    if (ovrDelta > 0) {
      // Growth spreads across relevant attributes with slight variance
      delta = ovrDelta + (rng() < 0.35 ? 1 : rng() < 0.2 ? -1 : 0);
    } else if (ovrDelta < 0) {
      // Physical attributes decline faster with age than mental/technical ones
      const isPhysical = key === 'pace' || key === 'stamina' || key === 'strength';
      const isMental = key === 'vision' || key === 'passing';
      if (ageAfter >= 32 && isPhysical) {
        delta = ovrDelta - (rng() < 0.55 ? 1 : 0);
      } else if (ageAfter >= 32 && isMental) {
        delta = Math.min(0, Math.round(ovrDelta * 0.4));
      } else {
        delta = ovrDelta;
      }
    } else if (ageAfter >= 33 && (key === 'pace' || key === 'stamina')) {
      delta = rng() < 0.5 ? -1 : 0;
    }

    next[key] = clamp(next[key] + delta, 24, 97);
  }

  return next;
}

/**
 * Steps 1-3 for a single active player:
 * 1) Archive finished season into careerHistory
 * 2) Process realistic development / busts / late bloomers / age regression
 * 3) Age player (+1) and update contract
 */
function evolveAndAgeSinglePlayer(
  player: Player,
  finishedSeason: number,
  club: Club | undefined,
  leagueName: string,
  rng: () => number,
): { player: Player; lastSeasonMatches: number } {
  const matches = player.seasonStats.matches;
  const avgRating =
    player.seasonStats.ratingCount > 0
      ? Number((player.seasonStats.ratingSum / player.seasonStats.ratingCount).toFixed(2))
      : 6.5;

  // Step 1: Archive finished season stats
  let nextCareerHistory = player.careerHistory;
  if (matches > 0 || club) {
    const entry: SeasonHistoryEntry = {
      season: finishedSeason,
      clubName: club?.name || 'Agente Livre',
      leagueName: club ? leagueName : 'Mercado Livre',
      matches,
      goals: player.seasonStats.goals,
      assists: player.seasonStats.assists,
      avgRating: matches > 0 ? avgRating : 0,
      xg: Number(player.seasonStats.xg.toFixed(2)),
    };
    nextCareerHistory = [...player.careerHistory, entry];
  }

  // Step 2: Evolution & regression (potential is NOT guaranteed!)
  let nextOverall = player.overall;
  let nextPotential = player.potential;
  const isGK = player.position === 'GOL';
  const rawProf = player.personality?.professionalism ?? 65;
  const isProExemplar = Boolean(player.specialTraits?.includes('Profissional exemplar'));
  const professionalism = rawProf;
  const consistency = player.personality?.consistency ?? 65;
  const hasGoodEnv = Boolean(club && club.reputation >= 74);
  const playedRegularly = matches >= 10;
  const playedSome = matches >= 4;
  const headroom = Math.max(0, nextPotential - nextOverall);

  if (player.age <= 24) {
    // Bust / plateau risk for prospects (higher if uncontracted, low minutes, or low professionalism)
    let bustChance = 0.16;
    if (!club) bustChance += 0.16;
    else if (!playedSome) bustChance += 0.08;
    if (professionalism < 58 || player.specialTraits?.includes('Inconsistente')) bustChance += 0.10;
    if (professionalism >= 80 || isProExemplar) bustChance -= 0.06;
    if (isProExemplar && hasGoodEnv && matches >= 18 && headroom >= 5 && avgRating >= 6.3) {
      bustChance = 0;
    }

    // Late-bloomer / surprise overachiever chance
    let breakthroughChance = 0.025;
    if (player.age >= 19 && player.age <= 24 && playedRegularly && avgRating >= 6.85) {
      breakthroughChance = 0.075;
    } else if (player.age >= 18 && player.age <= 23 && professionalism >= 78) {
      breakthroughChance = 0.045;
    }

    const roll = rng();
    if (roll < breakthroughChance && nextOverall < 90) {
      // Unexpected breakthrough: exceeds prior ceiling
      const boost = 2 + (rng() < 0.45 ? 1 : 0);
      nextOverall = clamp(nextOverall + boost, 42, 94);
      nextPotential = clamp(Math.max(nextPotential + 2, nextOverall + 1), nextOverall, 95);
    } else if (headroom > 0 && roll < breakthroughChance + bustChance) {
      // Stalled season: fails to realize part of potential (realistic flop trajectory)
      const potLoss = Math.min(headroom, 2 + Math.floor(rng() * 4));
      nextPotential = Math.max(nextOverall, nextPotential - potLoss);
      if (!club && rng() < 0.35) {
        nextOverall = Math.max(42, nextOverall - 1);
      }
    } else if (headroom > 0) {
      // Normal probabilistic progression toward potential
      const devFactor =
        (playedRegularly ? 1.15 : playedSome ? 0.9 : club ? 0.65 : 0.35) *
        (0.75 + professionalism / 200) *
        (hasGoodEnv ? 1.1 : 0.95);
      const maxStep = player.age <= 20 ? 4 : 3;
      const minGain =
        isProExemplar && hasGoodEnv && matches >= 18 && headroom >= 5 && avgRating >= 6.3 ? 1 : 0;
      const expectedGain = Math.min(headroom, Math.round(rng() * maxStep * devFactor));
      const gain = clamp(expectedGain, minGain, Math.min(headroom, maxStep));
      nextOverall = clamp(nextOverall + gain, 42, 95);
      // Slight ceiling convergence as players enter mid-20s
      if (player.age >= 22 && gain === 0 && rng() < 0.45) {
        nextPotential = Math.max(nextOverall, nextPotential - 1);
      }
    }
  } else if (player.age <= (isGK ? 32 : 29)) {
    // Peak plateau: minor form/consistency adjustments, potential converges toward current ability
    if (playedRegularly && avgRating >= 7.15 && rng() < 0.35) {
      nextOverall = clamp(nextOverall + 1, 42, Math.max(nextOverall, nextPotential));
    } else if (!club && rng() < 0.45) {
      nextOverall = Math.max(42, nextOverall - 1);
    } else if (consistency < 55 && rng() < 0.25) {
      nextOverall = Math.max(42, nextOverall - 1);
    }
    if (nextPotential > nextOverall) {
      nextPotential = Math.max(nextOverall, nextPotential - 1);
    }
  } else {
    // Progressive decline for veterans (slower for goalkeepers)
    const declineStart = isGK ? 33 : 30;
    const yearsPast = Math.max(0, player.age - declineStart);
    const baseDecline =
      yearsPast === 0
        ? rng() < 0.45 ? 1 : 0
        : yearsPast <= 2
          ? 1 + (rng() < 0.45 ? 1 : 0)
          : 2 + (rng() < 0.55 ? 1 : 0);
    const profProtection = professionalism >= 82 && rng() < 0.35 ? 1 : 0;
    const decline = Math.max(0, baseDecline - profProtection);
    nextOverall = clamp(nextOverall - decline, 40, 95);
    nextPotential = nextOverall;
  }

  const ovrDelta = nextOverall - player.overall;

  // Step 3: Age player (+1)
  const nextAge = player.age + 1;
  const nextAttrs = adjustAttributesForSeasonChange(
    player.attributes,
    player.position,
    ovrDelta,
    nextAge,
    rng,
  );
  const playingProfile = inferPlayingProfile(player.position, nextAttrs);

  return {
    lastSeasonMatches: matches,
    player: {
      ...player,
      age: nextAge,
      overall: nextOverall,
      potential: Math.max(nextOverall, nextPotential),
      attributes: nextAttrs,
      playingProfile,
      role: mapProfileToTacticalRole(playingProfile, player.position),
      contractYears: player.clubId ? Math.max(1, player.contractYears - 1) : 0,
      fitness: 96,
      morale: clamp(player.morale + 2, 55, 86),
      seasonStats: emptySeasonStats(),
      careerHistory: nextCareerHistory,
    },
  };
}

function allocateUniqueGeneratedPlayerId(
  season: number,
  startSeq: number,
  existingPlayers: Record<string, Player>,
): { id: string; nextSeq: number } {
  let seq = Math.max(1, startSeq);
  let candidate = `p_gen_s${season}_${seq}`;
  while (existingPlayers[candidate]) {
    seq += 1;
    candidate = `p_gen_s${season}_${seq}`;
  }
  return { id: candidate, nextSeq: seq + 1 };
}

function computeDepthOverallCeiling(club: Club, squad: readonly Player[], leagueTier: number): number {
  if (squad.length > 0) {
    let ovrSum = 0;
    for (let i = 0; i < squad.length; i++) {
      ovrSum += squad[i].overall;
    }
    const avgOvr = ovrSum / squad.length;
    return clamp(Math.round(avgOvr - 2), 48, 74);
  }
  if (leagueTier >= 4) return 56;
  if (leagueTier === 3) return 60;
  if (leagueTier === 2) return 65;
  return clamp(Math.round(club.reputation - 10), 62, 74);
}

export interface EnsureMinimumProfessionalSquadsParams {
  season: number;
  worldSeed: number;
  populationSequence: number;
  clubs: Record<string, Club>;
  players: Record<string, Player>;
  leagues?: League[];
  minSquadSize?: number;
  rngSeedTag?: string;
  originType?: PlayerOriginType;
  rebuildInvalidLineups?: boolean;
  initializeInjuryDefaults?: boolean;
}

export interface EnsureMinimumProfessionalSquadsResult {
  clubs: Record<string, Club>;
  players: Record<string, Player>;
  populationSequence: number;
  generatedPlayerIds: string[];
  replenishedClubIds: string[];
}

/**
 * Ensures every club has at least `minSquadSize` (default 32) professional players
 * linked via `clubId` (counting injured, suspended, on-leave, and loaned-in players;
 * excluding retired and unpromoted youth academy players).
 *
 * Strictly idempotent: if every club already meets the minimum, returns input references
 * untouched with zero players generated and zero sequence increments.
 */
export function ensureMinimumProfessionalSquads(
  params: EnsureMinimumProfessionalSquadsParams,
): EnsureMinimumProfessionalSquadsResult {
  const {
    season,
    worldSeed,
    clubs,
    players,
    leagues = [],
    minSquadSize = MIN_PROFESSIONAL_SQUAD_SIZE,
    rngSeedTag = 'min_squad',
    originType = 'club_youth_intake',
    rebuildInvalidLineups = true,
    initializeInjuryDefaults = false,
  } = params;

  const clubIdsSorted = Object.keys(clubs).sort();
  if (clubIdsSorted.length === 0) {
    return {
      clubs,
      players,
      populationSequence: Math.max(1, params.populationSequence || 1),
      generatedPlayerIds: [],
      replenishedClubIds: [],
    };
  }

  const squadsByClub = new Map<string, Player[]>();
  for (const clubId of clubIdsSorted) {
    squadsByClub.set(clubId, []);
  }
  for (const pid of Object.keys(players).sort()) {
    const p = players[pid];
    if (!p || !p.clubId || !squadsByClub.has(p.clubId)) continue;
    if (isClubProfessionalPlayer(p, p.clubId)) {
      squadsByClub.get(p.clubId)!.push(p);
    }
  }

  const clubsBelowMin = clubIdsSorted.filter(
    (clubId) => (squadsByClub.get(clubId)?.length ?? 0) < minSquadSize,
  );
  if (clubsBelowMin.length === 0) {
    return {
      clubs,
      players,
      populationSequence: Math.max(1, params.populationSequence || 1),
      generatedPlayerIds: [],
      replenishedClubIds: [],
    };
  }

  const leagueById: Record<string, League> = {};
  for (const lg of leagues) {
    leagueById[lg.id] = lg;
  }

  const rng = createSeededRng(`ensure_min_squad_${rngSeedTag}_${worldSeed}_s${season}`);
  let nextSeq = Math.max(1, params.populationSequence || 1);
  const nextPlayers: Record<string, Player> = { ...players };
  let nextClubs: Record<string, Club> = clubs;
  const generatedPlayerIds: string[] = [];

  for (const clubId of clubsBelowMin) {
    const club = clubs[clubId];
    const squad = squadsByClub.get(clubId) ?? [];
    const leagueTier = leagueById[club.leagueId]?.tier ?? (club.leagueId === 'br_d' ? 4 : club.leagueId === 'br_c' ? 3 : club.leagueId === 'br_b' ? 2 : 1);
    const deficits = computeProfessionalSquadDeficits(squad, minSquadSize);
    const maxOverallOverride = computeDepthOverallCeiling(club, squad, leagueTier);
    const clubRegion = inferClubRegion(club);

    for (const neededPos of deficits) {
      const intakeRegion =
        leagueTier === 1 && rng() < 0.14 ? pickWeightedRegion(rng) : clubRegion;
      const alloc = allocateUniqueGeneratedPlayerId(season, nextSeq, nextPlayers);
      nextSeq = alloc.nextSeq;

      const generated = generateProceduralPlayer({
        id: alloc.id,
        season,
        region: intakeRegion,
        position: neededPos,
        clubId: club.id,
        clubCountry: intakeRegion === clubRegion ? club.country : undefined,
        clubReputation: club.reputation,
        leagueTier,
        originType,
        isSquadDepth: true,
        maxOverallOverride,
        rng,
      });

      const finalPlayer: Player = initializeInjuryDefaults
        ? {
            ...generated,
            activeInjury: null,
            injuryHistory: [],
          }
        : generated;

      nextPlayers[finalPlayer.id] = finalPlayer;
      squad.push(finalPlayer);
      generatedPlayerIds.push(finalPlayer.id);
    }

    if (rebuildInvalidLineups) {
      const activeIdsSet = new Set(squad.map((p) => p.id));
      const validStarters = club.tactics.starterIds.filter((id) => activeIdsSet.has(id));
      if (validStarters.length < 11) {
        const picked = autoPickBestLineup(squad, club.tactics.formation, 1, season);
        if (nextClubs === clubs) {
          nextClubs = { ...clubs };
        }
        nextClubs[clubId] = {
          ...club,
          tactics: {
            ...club.tactics,
            starterIds: picked.starterIds,
            benchIds: picked.benchIds,
          },
        };
      }
    }
  }

  return {
    clubs: nextClubs,
    players: nextPlayers,
    populationSequence: nextSeq,
    generatedPlayerIds,
    replenishedClubIds: clubsBelowMin,
  };
}

export interface AnnualPopulationCycleParams {
  finishedSeason: number;
  nextSeason: number;
  worldSeed: number;
  populationSequence: number;
  userClubId: string;
  leagues: League[];
  clubs: Record<string, Club>;
  players: Record<string, Player>;
  scoutReports: ScoutReport[];
  observedPlayerIds: string[];
  observerReports: Record<string, ObserverReport>;
}

export interface AnnualPopulationCycleSummary {
  retiredPlayerIds: string[];
  generatedPlayerIds: string[];
  signedFreeAgentIds: string[];
  releasedToFreeAgencyIds: string[];
  activeCountAfter: number;
  retiredTotalAfter: number;
  freeAgentsAfter: number;
}

export interface AnnualPopulationCycleResult {
  players: Record<string, Player>;
  clubs: Record<string, Club>;
  scoutReports: ScoutReport[];
  observedPlayerIds: string[];
  observerReports: Record<string, ObserverReport>;
  populationSequence: number;
  summary: AnnualPopulationCycleSummary;
}

/**
 * Executes the complete annual world population pipeline in exact order:
 * 1. Archive season stats into careerHistory
 * 2. Process evolution & regression (active players only)
 * 3. Age active players
 * 4. Process progressive retirements (preserving career history)
 * 5. Replenish AI/user club squads & global free-agent market in equilibrium
 * 6. Update market values & weekly wages
 * 7. Remove retired players from scouting/observation and rebuild affected lineups
 */
export function runAnnualWorldPopulationCycle(
  params: AnnualPopulationCycleParams,
): AnnualPopulationCycleResult {
  const {
    finishedSeason,
    nextSeason,
    worldSeed,
    userClubId,
    leagues,
    clubs,
    players,
    scoutReports,
    observedPlayerIds,
    observerReports,
  } = params;

  const rng = createSeededRng(`world_pop_seed_${worldSeed}_season_${nextSeason}`);
  let nextSeq = Math.max(1, params.populationSequence || 1);

  const leagueById: Record<string, League> = {};
  for (const lg of leagues) {
    leagueById[lg.id] = lg;
  }

  const nextPlayers: Record<string, Player> = {};
  const lastMatchesByPlayerId: Record<string, number> = {};

  // Sort IDs deterministically so RNG consumption order never depends on insertion quirks
  const sortedPlayerIds = Object.keys(players).sort();

  // STEPS 1, 2, 3: Archive, Evolve/Regress, and Age ACTIVE SENIOR players only
  // (Youth academy players & newly promoted academy graduates for nextSeason are processed by youthAcademyEngine)
  for (const pid of sortedPlayerIds) {
    const p = players[pid];
    if (!isSeniorSquadPlayer(p)) {
      // Preserve retired players & academy youth verbatim here
      nextPlayers[pid] = p;
      continue;
    }
    if (p.promotedSeason === nextSeason) {
      // Already developed and aged during this turnover's youth academy cycle
      nextPlayers[pid] = p;
      lastMatchesByPlayerId[pid] = p.seasonStats.matches;
      continue;
    }

    const club = p.clubId ? clubs[p.clubId] : undefined;
    const leagueName = club ? leagueById[club.leagueId]?.name || 'Liga' : 'Mercado Livre';
    const { player: updated, lastSeasonMatches } = evolveAndAgeSinglePlayer(
      p,
      finishedSeason,
      club,
      leagueName,
      rng,
    );
    nextPlayers[pid] = updated;
    lastMatchesByPlayerId[pid] = lastSeasonMatches;
  }

  // STEP 4: Progressive retirements (senior players only; academy youth never retire into veteran pool)
  const retiredThisSeason: string[] = [];
  const retiredSet = new Set<string>();

  for (const pid of sortedPlayerIds) {
    const p = nextPlayers[pid];
    if (isPlayerRetired(p)) {
      retiredSet.add(pid);
      continue;
    }
    if (!isSeniorSquadPlayer(p)) {
      continue;
    }
    const matches = lastMatchesByPlayerId[pid] ?? 0;
    if (shouldPlayerRetire(p, matches, rng)) {
      nextPlayers[pid] = {
        ...p,
        careerStatus: 'retired',
        retiredSeason: finishedSeason,
        clubId: null,
        activeLoan: null,
        squadLevel: 'senior',
        youthCategory: undefined,
        isTransferListed: false,
        contractYears: 0,
        wage: 0,
        marketValue: 0,
      };
      retiredThisSeason.push(pid);
      retiredSet.add(pid);
    }
  }

  // Optional healthy market circulation: surplus aging/unused AI club senior players (>19 active)
  // whose contract hit 1 year have a modest chance of entering the free-agent pool
  const releasedToFreeAgencyIds: string[] = [];
  const activeByClub = new Map<string, Player[]>();
  for (const clubId of Object.keys(clubs)) {
    activeByClub.set(clubId, []);
  }
  const activeFreeAgents: Player[] = [];

  for (const pid of Object.keys(nextPlayers).sort()) {
    const p = nextPlayers[pid];
    if (!isSeniorSquadPlayer(p)) continue;
    if (p.clubId && activeByClub.has(p.clubId)) {
      activeByClub.get(p.clubId)!.push(p);
    } else if (!p.clubId) {
      activeFreeAgents.push(p);
    }
  }

  const surplusReleaseFloor = MIN_PROFESSIONAL_SQUAD_SIZE + 1;
  for (const clubId of Object.keys(clubs).sort()) {
    if (clubId === userClubId) continue;
    const squad = activeByClub.get(clubId) || [];
    if (squad.length <= surplusReleaseFloor) continue;

    // Candidate surplus players (never leave < 2 GKs or drop below minimum squad floor)
    const gkCount = squad.filter((p) => p.position === 'GOL').length;
    const sortedWeakest = [...squad].sort((a, b) => a.overall - b.overall);
    let currentGks = gkCount;
    let remainingCount = squad.length;
    for (const candidate of sortedWeakest) {
      if (remainingCount <= surplusReleaseFloor) break;
      if (candidate.activeLoan) continue;
      if (candidate.position === 'GOL' && currentGks <= 2) continue;
      if (candidate.contractYears <= 1 && candidate.age >= 24 && rng() < 0.45) {
        if (activeFreeAgents.length < 95) {
          const released: Player = {
            ...candidate,
            clubId: null,
            activeLoan: null,
            isTransferListed: true,
            contractYears: 0,
          };
          nextPlayers[candidate.id] = released;
          activeFreeAgents.push(released);
          releasedToFreeAgencyIds.push(candidate.id);
        } else if (candidate.age >= 28 && candidate.overall <= 62) {
          // Moves to lower/amateur leagues outside the 92-club pro pyramid
          nextPlayers[candidate.id] = {
            ...candidate,
            careerStatus: 'retired',
            retiredSeason: finishedSeason,
            clubId: null,
            activeLoan: null,
            isTransferListed: false,
            contractYears: 0,
            wage: 0,
            marketValue: 0,
          };
          retiredThisSeason.push(candidate.id);
          retiredSet.add(candidate.id);
        } else {
          continue;
        }
        remainingCount -= 1;
        if (candidate.position === 'GOL') currentGks -= 1;
      }
    }
  }

  // Rebuild activeByClub cleanly after releases (senior squads only)
  for (const clubId of Object.keys(clubs)) {
    activeByClub.set(clubId, []);
  }
  const freeAgentPool: Player[] = [];
  for (const pid of Object.keys(nextPlayers).sort()) {
    const p = nextPlayers[pid];
    if (!isSeniorSquadPlayer(p)) continue;
    if (p.clubId && activeByClub.has(p.clubId)) {
      activeByClub.get(p.clubId)!.push(p);
    } else if (!p.clubId) {
      freeAgentPool.push(p);
    }
  }

  // STEP 5: Annual player generation & club/market equilibrium replenishment
  const generatedPlayerIds: string[] = [];
  const signedFreeAgentIds: string[] = [];
  const availableFreeAgentIds = new Set<string>(freeAgentPool.map((p) => p.id));

  const clubIdsSorted = Object.keys(clubs).sort();
  const TARGET_CLUB_SQUAD_SIZE = MIN_PROFESSIONAL_SQUAD_SIZE;
  const MIN_USER_CLUB_FLOOR = MIN_PROFESSIONAL_SQUAD_SIZE;

  for (const clubId of clubIdsSorted) {
    const club = clubs[clubId];
    const league = leagueById[club.leagueId];
    const leagueTier = league?.tier ?? 2;
    const squad = activeByClub.get(clubId) || [];
    const targetSize = clubId === userClubId ? MIN_USER_CLUB_FLOOR : TARGET_CLUB_SQUAD_SIZE;
    const deficits = computeProfessionalSquadDeficits(squad, targetSize);
    if (deficits.length === 0) continue;
    const maxOverallOverride = computeDepthOverallCeiling(club, squad, leagueTier);

    for (const neededPos of deficits) {
      // AI clubs try signing compatible active free agents first (~45% chance when available)
      let filledByFreeAgent = false;
      if (clubId !== userClubId && freeAgentPool.length > 35 && rng() < 0.45) {
        const minAcceptOvr = Math.max(46, club.reputation - 16);
        const maxAcceptOvr = club.reputation + 6;
        const matchIdx = freeAgentPool.findIndex(
          (fa) =>
            availableFreeAgentIds.has(fa.id) &&
            fa.position === neededPos &&
            fa.age <= 31 &&
            fa.overall >= minAcceptOvr &&
            fa.overall <= maxAcceptOvr,
        );
        if (matchIdx >= 0) {
          const picked = freeAgentPool[matchIdx];
          availableFreeAgentIds.delete(picked.id);
          const signed: Player = {
            ...picked,
            clubId: club.id,
            isTransferListed: false,
            contractYears: 2 + Math.floor(rng() * 3),
          };
          nextPlayers[signed.id] = signed;
          squad.push(signed);
          signedFreeAgentIds.push(signed.id);
          filledByFreeAgent = true;
        }
      }

      if (!filledByFreeAgent) {
        const clubRegion = inferClubRegion(club);
        // Top-tier clubs have a modest realistic international youth intake share (~16%)
        const intakeRegion =
          leagueTier === 1 && rng() < 0.16 ? pickWeightedRegion(rng) : clubRegion;
        const alloc = allocateUniqueGeneratedPlayerId(nextSeason, nextSeq, nextPlayers);
        nextSeq = alloc.nextSeq;
        const newPlayer = generateProceduralPlayer({
          id: alloc.id,
          season: nextSeason,
          region: intakeRegion,
          position: neededPos,
          clubId: club.id,
          clubCountry: intakeRegion === clubRegion ? club.country : undefined,
          clubReputation: club.reputation,
          leagueTier,
          originType: 'club_youth_intake',
          isSquadDepth: true,
          maxOverallOverride,
          rng,
        });
        nextPlayers[newPlayer.id] = newPlayer;
        squad.push(newPlayer);
        generatedPlayerIds.push(newPlayer.id);
      }
    }
  }

  // Replenish global free-agent / regional emergence pool in equilibrium (senior population)
  const currentActivePlayers = Object.values(nextPlayers).filter(isSeniorSquadPlayer);
  const currentFreeAgentCount = currentActivePlayers.filter((p) => p.clubId === null).length;

  // World baseline target: ~92 clubs * 32 (~2,944) + ~72 free agents = ~3,016 active senior players
  const TARGET_FREE_AGENTS = 72;
  const TARGET_TOTAL_ACTIVE = clubIdsSorted.length * TARGET_CLUB_SQUAD_SIZE + TARGET_FREE_AGENTS;

  const freeAgentGap = TARGET_FREE_AGENTS - currentFreeAgentCount;
  const totalGap = TARGET_TOTAL_ACTIVE - currentActivePlayers.length;
  // Blend free-agent target with total active cap so the universe neither starves nor bloats
  const desiredGlobalBatch = Math.round(freeAgentGap * 0.75 + totalGap * 0.25);
  const globalGenerationCount =
    currentFreeAgentCount >= 115
      ? 2
      : currentFreeAgentCount >= 95
        ? 6
        : clamp(Math.max(14, desiredGlobalBatch), 12, 60);

  for (let i = 0; i < globalGenerationCount; i++) {
    const region = pickWeightedRegion(rng);
    const pos = SQUAD_POSITION_TEMPLATE[Math.floor(rng() * SQUAD_POSITION_TEMPLATE.length)];
    const alloc = allocateUniqueGeneratedPlayerId(nextSeason, nextSeq, nextPlayers);
    nextSeq = alloc.nextSeq;
    const originType: PlayerOriginType = rng() < 0.55 ? 'regional_emergence' : 'free_agent_pool';
    const newPlayer = generateProceduralPlayer({
      id: alloc.id,
      season: nextSeason,
      region,
      position: pos,
      clubId: null,
      leagueTier: 2,
      originType,
      rng,
    });
    nextPlayers[newPlayer.id] = newPlayer;
    generatedPlayerIds.push(newPlayer.id);
  }

  // STEP 6: Recompute market values for all active senior players; preserve contracted wages
  // (recalculate asking wage for free agents; apply realistic performance escalation only when a
  // contracted player's salary falls far below their market OVR tier, e.g. academy breakout stars)
  for (const pid of Object.keys(nextPlayers)) {
    const p = nextPlayers[pid];
    if (!isSeniorSquadPlayer(p)) continue;
    const marketWage = calculateWeeklyWage(p.overall);
    let nextWage = p.wage;
    if (p.clubId === null || p.wage <= 0) {
      nextWage = marketWage;
    } else if (p.wage < marketWage * 0.68) {
      nextWage = Math.max(2_500, Math.round((p.wage * 0.45 + marketWage * 0.55) / 500) * 500);
    }
    nextPlayers[pid] = {
      ...p,
      marketValue: calculateMarketValue(p.overall, p.potential, p.age),
      wage: nextWage,
    };
  }

  // STEP 7: Remove retired players from scouting/observation and rebuild affected SENIOR lineups
  const nextScoutReports = scoutReports.filter((r) => isPlayerActive(nextPlayers[r.playerId]));
  const nextObservedPlayerIds = observedPlayerIds.filter((pid) =>
    isPlayerActive(nextPlayers[pid]),
  );
  const nextObserverReports: Record<string, ObserverReport> = {};
  for (const [pid, report] of Object.entries(observerReports)) {
    if (isPlayerActive(nextPlayers[pid])) {
      nextObserverReports[pid] = report;
    }
  }

  const nextClubs: Record<string, Club> = {};
  const squadsByClub = new Map<string, Player[]>();
  for (const p of Object.values(nextPlayers)) {
    if (p.clubId && isSeniorSquadPlayer(p)) {
      let arr = squadsByClub.get(p.clubId);
      if (!arr) {
        arr = [];
        squadsByClub.set(p.clubId, arr);
      }
      arr.push(p);
    }
  }
  for (const clubId of clubIdsSorted) {
    const club = clubs[clubId];
    const activeSquad = squadsByClub.get(clubId) ?? [];
    const activeIdsSet = new Set(activeSquad.map((p) => p.id));

    const validStarters = club.tactics.starterIds.filter((id) => activeIdsSet.has(id));
    const validBench = club.tactics.benchIds.filter((id) => activeIdsSet.has(id));
    const needsLineupRebuild =
      validStarters.length < 11 ||
      validStarters.length !== club.tactics.starterIds.length ||
      validBench.length !== club.tactics.benchIds.length;

    if (needsLineupRebuild || clubId !== userClubId) {
      const picked = autoPickBestLineup(activeSquad, club.tactics.formation, 1, nextSeason);
      nextClubs[clubId] = {
        ...club,
        tactics: {
          ...club.tactics,
          starterIds: picked.starterIds,
          benchIds: picked.benchIds,
        },
      };
    } else {
      nextClubs[clubId] = club;
    }
  }

  const finalActive = Object.values(nextPlayers).filter(isSeniorSquadPlayer);
  const finalRetired = Object.values(nextPlayers).filter(isPlayerRetired);
  const finalFreeAgents = finalActive.filter((p) => p.clubId === null);

  return {
    players: nextPlayers,
    clubs: nextClubs,
    scoutReports: nextScoutReports,
    observedPlayerIds: nextObservedPlayerIds,
    observerReports: nextObserverReports,
    populationSequence: nextSeq,
    summary: {
      retiredPlayerIds: retiredThisSeason,
      generatedPlayerIds,
      signedFreeAgentIds,
      releasedToFreeAgencyIds,
      activeCountAfter: finalActive.length,
      retiredTotalAfter: finalRetired.length,
      freeAgentsAfter: finalFreeAgents.length,
    },
  };
}

export interface PopulationSnapshot {
  activeCount: number;
  retiredCount: number;
  freeAgentCount: number;
  youthAcademyCount: number;
  youthByCategory: Record<YouthCategoryId, number>;
  averageAge: number;
  averageOverall: number;
  averagePotential: number;
  ageBrackets: {
    u20: number; // <= 20
    age21to25: number;
    age26to30: number;
    age31to35: number;
    age36plus: number;
  };
  regionDistribution: Record<ScoutingRegion, number>;
  overallBrackets: {
    under55: number;
    ovr55to64: number;
    ovr65to74: number;
    ovr75to82: number;
    ovr83plus: number;
  };
  potentialBrackets: {
    under65: number;
    pot65to74: number;
    pot75to82: number;
    pot83to88: number;
    pot89plus: number;
  };
  clubSquadDepth: {
    min: number;
    avg: number;
    max: number;
    clubsUnder16: number;
    clubsUnderMinimum: number;
    clubsWithInvalidLineup: number;
  };
}

export function computePopulationSnapshot(
  players: Record<string, Player>,
  clubs: Record<string, Club>,
): PopulationSnapshot {
  const all = Object.values(players);
  const active = all.filter(isSeniorSquadPlayer);
  const retired = all.filter(isPlayerRetired);
  const youth = all.filter(isYouthAcademyPlayer);
  const freeAgents = active.filter((p) => p.clubId === null);

  const youthByCategory: Record<YouthCategoryId, number> = {
    sub15: 0,
    sub17: 0,
    sub18: 0,
    sub20: 0,
  };
  for (const yp of youth) {
    if (yp.youthCategory) {
      youthByCategory[yp.youthCategory] += 1;
    }
  }

  const regionDistribution: Record<ScoutingRegion, number> = {
    'América do Sul': 0,
    'Europa Ocidental': 0,
    'Europa Oriental': 0,
    'África': 0,
    'Ásia & Oceania': 0,
    'América do Norte': 0,
  };

  const ageBrackets = { u20: 0, age21to25: 0, age26to30: 0, age31to35: 0, age36plus: 0 };
  const overallBrackets = { under55: 0, ovr55to64: 0, ovr65to74: 0, ovr75to82: 0, ovr83plus: 0 };
  const potentialBrackets = { under65: 0, pot65to74: 0, pot75to82: 0, pot83to88: 0, pot89plus: 0 };

  let ageSum = 0;
  let ovrSum = 0;
  let potSum = 0;

  for (const p of active) {
    ageSum += p.age;
    ovrSum += p.overall;
    potSum += p.potential;
    regionDistribution[p.region] = (regionDistribution[p.region] || 0) + 1;

    if (p.age <= 20) ageBrackets.u20++;
    else if (p.age <= 25) ageBrackets.age21to25++;
    else if (p.age <= 30) ageBrackets.age26to30++;
    else if (p.age <= 35) ageBrackets.age31to35++;
    else ageBrackets.age36plus++;

    if (p.overall < 55) overallBrackets.under55++;
    else if (p.overall <= 64) overallBrackets.ovr55to64++;
    else if (p.overall <= 74) overallBrackets.ovr65to74++;
    else if (p.overall <= 82) overallBrackets.ovr75to82++;
    else overallBrackets.ovr83plus++;

    if (p.potential < 65) potentialBrackets.under65++;
    else if (p.potential <= 74) potentialBrackets.pot65to74++;
    else if (p.potential <= 82) potentialBrackets.pot75to82++;
    else if (p.potential <= 88) potentialBrackets.pot83to88++;
    else potentialBrackets.pot89plus++;
  }

  let minSquad = Infinity;
  let maxSquad = 0;
  let totalClubPlayers = 0;
  let clubsUnder16 = 0;
  let clubsUnderMinimum = 0;
  let clubsWithInvalidLineup = 0;

  const clubList = Object.values(clubs);
  for (const club of clubList) {
    const squad = active.filter((p) => p.clubId === club.id);
    const sz = squad.length;
    minSquad = Math.min(minSquad, sz);
    maxSquad = Math.max(maxSquad, sz);
    totalClubPlayers += sz;
    if (sz < 16) clubsUnder16++;
    if (sz < MIN_PROFESSIONAL_SQUAD_SIZE) clubsUnderMinimum++;

    const activeIds = new Set(squad.map((p) => p.id));
    const validStarters = club.tactics.starterIds.filter((id) => activeIds.has(id));
    if (validStarters.length < 11) clubsWithInvalidLineup++;
  }

  return {
    activeCount: active.length,
    retiredCount: retired.length,
    freeAgentCount: freeAgents.length,
    youthAcademyCount: youth.length,
    youthByCategory,
    averageAge: active.length > 0 ? Number((ageSum / active.length).toFixed(2)) : 0,
    averageOverall: active.length > 0 ? Number((ovrSum / active.length).toFixed(2)) : 0,
    averagePotential: active.length > 0 ? Number((potSum / active.length).toFixed(2)) : 0,
    ageBrackets,
    regionDistribution,
    overallBrackets,
    potentialBrackets,
    clubSquadDepth: {
      min: clubList.length > 0 ? minSquad : 0,
      avg: clubList.length > 0 ? Number((totalClubPlayers / clubList.length).toFixed(2)) : 0,
      max: maxSquad,
      clubsUnder16,
      clubsUnderMinimum,
      clubsWithInvalidLineup,
    },
  };
}
