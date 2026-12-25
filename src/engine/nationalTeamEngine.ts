import {
  NAME_POOLS_BY_NATIONALITY,
  generatePersonNameForNationality,
} from '../data/nameDatabase';
import { NATIONALITIES_BY_REGION } from '../data/worldDatabase';
import type {
  GameState,
  NationalTeam,
  NationalTeamCallUpCriterionTag,
  NationalTeamCallUpEntry,
  NationalTeamCallUpRecord,
  NationalTeamCallUpWindow,
  NationalTeamCoach,
  NationalTeamCoachStyle,
  NationalTeamPoolSummary,
  NationalTeamSector,
  NationalTeamsState,
  Player,
  PlayerInternationalCareerStats,
  Position,
  ScoutingRegion,
} from '../types/game';
import { isPlayerUnavailableDueToInjury } from './injuryEngine';
import { createMatchRng, deriveMatchSeed } from './matchSeed';
import {
  isPlayerActive,
  isPlayerUnavailableBehaviorally,
  isSeniorSquadPlayer,
} from './playerEligibility';
import { DEFAULT_WORLD_SEED } from './worldPopulationEngine';

export const NATIONAL_TEAMS_SCHEMA_VERSION = 1;
export const DEFAULT_NATIONAL_SQUAD_SIZE = 23;
export const MIN_GOALKEEPERS_TARGET = 2;

export const ALL_POSITIONS: Position[] = [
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

export const DEFAULT_POSITION_QUOTAS: Record<Position, number> = {
  GOL: 3,
  ZAG: 4,
  LD: 2,
  LE: 2,
  VOL: 2,
  MC: 3,
  MEI: 2,
  PD: 1,
  PE: 1,
  ATA: 3,
};

const SECTOR_TARGETS: Record<NationalTeamSector, number> = {
  GOL: 3,
  DEF: 8,
  MEI: 7,
  ATA: 5,
};

const COACH_STYLES: NationalTeamCoachStyle[] = [
  'equilibrado',
  'ofensivo',
  'defensivo',
  'posicional',
  'renovador',
  'pragmatico',
];

const NATIONALITY_CODES: Record<string, string> = {
  Brasil: 'BRA',
  Argentina: 'ARG',
  Uruguai: 'URU',
  Colômbia: 'COL',
  Equador: 'ECU',
  Paraguai: 'PAR',
  França: 'FRA',
  Espanha: 'ESP',
  Inglaterra: 'ENG',
  Itália: 'ITA',
  Alemanha: 'GER',
  Portugal: 'POR',
  Holanda: 'NED',
  Croácia: 'CRO',
  Sérvia: 'SRB',
  Polônia: 'POL',
  'Rep. Tcheca': 'CZE',
  Ucrânia: 'UKR',
  Geórgia: 'GEO',
  Marrocos: 'MAR',
  Senegal: 'SEN',
  Nigéria: 'NGA',
  'Costa do Marfim': 'CIV',
  Camarões: 'CMR',
  Gana: 'GHA',
  Japão: 'JPN',
  'Coreia do Sul': 'KOR',
  Austrália: 'AUS',
  Irã: 'IRN',
  'Arábia Saudita': 'KSA',
  'Estados Unidos': 'USA',
  Canadá: 'CAN',
  México: 'MEX',
};

const BASELINE_REPUTATION_BY_REGION: Record<ScoutingRegion, number> = {
  'América do Sul': 78,
  'Europa Ocidental': 84,
  'Europa Oriental': 72,
  África: 69,
  'Ásia & Oceania': 66,
  'América do Norte': 70,
};

const BASELINE_REPUTATION_OVERRIDES: Record<string, number> = {
  Brasil: 92,
  Argentina: 93,
  França: 92,
  Espanha: 90,
  Inglaterra: 89,
  Alemanha: 87,
  Portugal: 87,
  Holanda: 85,
  Itália: 85,
  Uruguai: 83,
  Colômbia: 81,
  Croácia: 82,
  Marrocos: 79,
  Senegal: 78,
  Japão: 78,
  'Estados Unidos': 76,
  México: 76,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function slugifyNationality(nationality: string): string {
  return nationality
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Returns the canonical list of all nationalities from `src/data/nameDatabase.ts`
 * without maintaining a parallel list.
 */
export function getCanonicalNationalities(): string[] {
  return Object.keys(NAME_POOLS_BY_NATIONALITY);
}

/**
 * Resolves the stable, deterministic identifier for a national team.
 */
export function getNationalTeamId(nationality: string): string {
  return `nt_${slugifyNationality(nationality)}`;
}

/**
 * Resolves the FIFA-style 3-letter code for a nationality.
 */
export function getNationalTeamCode(nationality: string): string {
  const mapped = NATIONALITY_CODES[nationality];
  if (mapped) return mapped;
  return slugifyNationality(nationality).replace(/_/g, '').slice(0, 3).toUpperCase().padEnd(3, 'X');
}

/**
 * Maps a nationality to its `ScoutingRegion` using `NATIONALITIES_BY_REGION`
 * as the single source of truth.
 */
export function getRegionForNationality(nationality: string): ScoutingRegion {
  for (const [region, list] of Object.entries(NATIONALITIES_BY_REGION) as Array<
    [ScoutingRegion, string[]]
  >) {
    if (list.includes(nationality)) {
      return region;
    }
  }
  return 'América do Sul';
}

export function getSectorForPosition(position: Position): NationalTeamSector {
  if (position === 'GOL') return 'GOL';
  if (position === 'ZAG' || position === 'LD' || position === 'LE') return 'DEF';
  if (position === 'VOL' || position === 'MC' || position === 'MEI') return 'MEI';
  return 'ATA';
}

function createEmptyPositionCounts(): Record<Position, number> {
  return {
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
}

function createEmptySectorCounts(): Record<NationalTeamSector, number> {
  return {
    GOL: 0,
    DEF: 0,
    MEI: 0,
    ATA: 0,
  };
}

/**
 * Pure deterministic national team coach generator using `nameDatabase.ts`
 * and `matchSeed.ts`.
 */
export function createDeterministicNationalCoach(
  nationality: string,
  worldSeed: number = DEFAULT_WORLD_SEED,
): NationalTeamCoach {
  const teamId = getNationalTeamId(nationality);
  const seed = deriveMatchSeed(`${teamId}:coach`, 1, worldSeed);
  const rng = createMatchRng(seed);
  const name = generatePersonNameForNationality(nationality, rng, { allowNickname: false });
  const preferredStyle = COACH_STYLES[Math.floor(rng() * COACH_STYLES.length)];

  const youthBias =
    preferredStyle === 'renovador'
      ? Number((0.68 + rng() * 0.22).toFixed(2))
      : Number((0.25 + rng() * 0.4).toFixed(2));
  const experienceBias =
    preferredStyle === 'pragmatico' || preferredStyle === 'defensivo'
      ? Number((0.62 + rng() * 0.25).toFixed(2))
      : Number((0.28 + rng() * 0.4).toFixed(2));
  const formBias =
    preferredStyle === 'ofensivo' || preferredStyle === 'equilibrado'
      ? Number((0.58 + rng() * 0.28).toFixed(2))
      : Number((0.35 + rng() * 0.35).toFixed(2));

  return {
    id: `nt_coach_${slugifyNationality(nationality)}`,
    name,
    nationality,
    preferredStyle,
    trustInSquad: Math.round(62 + rng() * 20),
    youthBias,
    formBias,
    experienceBias,
  };
}

/**
 * Checks whether a player is eligible for the senior national team of `nationality`.
 * Strictly enforces: exact nationality match, active career status, and senior (professional) squad level.
 */
export function isPlayerEligibleForNationalTeam(
  player: Player | undefined | null,
  nationality: string,
): player is Player {
  if (!player) return false;
  if (player.nationality !== nationality) return false;
  if (!isPlayerActive(player)) return false;
  if (!isSeniorSquadPlayer(player)) return false;
  return true;
}

/**
 * Returns all active senior players registered with the exact given nationality,
 * sorted deterministically by `player.id`.
 */
export function getEligibleNationalTeamPlayers(
  players: Record<string, Player>,
  nationality: string,
): Player[] {
  return Object.values(players)
    .filter((player) => isPlayerEligibleForNationalTeam(player, nationality))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function isPlayerAvailableForCallUp(
  player: Player,
  currentRound?: number,
  currentSeason?: number,
): { available: boolean; reason?: 'injured' | 'unavailable' } {
  if (isPlayerUnavailableDueToInjury(player)) {
    return { available: false, reason: 'injured' };
  }
  if (isPlayerUnavailableBehaviorally(player, currentRound, currentSeason)) {
    return { available: false, reason: 'unavailable' };
  }
  return { available: true };
}

/**
 * Computes the population and availability summary for a given nationality.
 */
export function computeNationalTeamPoolSummary(
  players: Record<string, Player>,
  nationality: string,
  currentRound?: number,
  currentSeason?: number,
): NationalTeamPoolSummary {
  const byPosition = createEmptyPositionCounts();
  const bySector = createEmptySectorCounts();
  let totalEligible = 0;
  let availableForCallUp = 0;
  let excludedInjured = 0;
  let excludedUnavailable = 0;
  let excludedYouth = 0;
  let excludedRetired = 0;

  for (const player of Object.values(players)) {
    if (!player || player.nationality !== nationality) continue;
    if (!isPlayerActive(player)) {
      excludedRetired += 1;
      continue;
    }
    if (!isSeniorSquadPlayer(player)) {
      excludedYouth += 1;
      continue;
    }

    totalEligible += 1;
    byPosition[player.position] = (byPosition[player.position] ?? 0) + 1;
    const sector = getSectorForPosition(player.position);
    bySector[sector] = (bySector[sector] ?? 0) + 1;

    const avail = isPlayerAvailableForCallUp(player, currentRound, currentSeason);
    if (avail.available) {
      availableForCallUp += 1;
    } else if (avail.reason === 'injured') {
      excludedInjured += 1;
    } else {
      excludedUnavailable += 1;
    }
  }

  return {
    totalEligible,
    availableForCallUp,
    excludedInjured,
    excludedUnavailable,
    excludedYouth,
    excludedRetired,
    byPosition,
    bySector,
  };
}

function computePositionAttributeFitness(player: Player, targetPosition: Position): number {
  const a = player.attributes;
  if (!a) return player.overall;

  switch (targetPosition) {
    case 'GOL':
      return a.goalkeeping * 0.76 + a.passing * 0.1 + a.strength * 0.08 + a.stamina * 0.06;
    case 'ZAG':
      return a.marking * 0.34 + a.tackling * 0.28 + a.strength * 0.2 + a.passing * 0.08 + a.pace * 0.1;
    case 'LD':
    case 'LE':
      return a.pace * 0.24 + a.stamina * 0.2 + a.marking * 0.2 + a.passing * 0.18 + a.tackling * 0.18;
    case 'VOL':
      return a.tackling * 0.28 + a.marking * 0.24 + a.passing * 0.2 + a.stamina * 0.18 + a.strength * 0.1;
    case 'MC':
      return a.passing * 0.3 + a.vision * 0.24 + a.stamina * 0.18 + a.dribbling * 0.14 + a.tackling * 0.14;
    case 'MEI':
      return a.vision * 0.28 + a.passing * 0.26 + a.dribbling * 0.24 + a.finishing * 0.14 + a.pace * 0.08;
    case 'PD':
    case 'PE':
      return a.pace * 0.28 + a.dribbling * 0.28 + a.finishing * 0.18 + a.passing * 0.14 + a.vision * 0.12;
    case 'ATA':
      return a.finishing * 0.38 + a.pace * 0.2 + a.strength * 0.18 + a.dribbling * 0.14 + a.vision * 0.1;
  }
}

function getFamiliarityFactor(player: Player, targetPosition: Position): number {
  if (player.position === targetPosition) return 1.0;
  const recorded = player.positionFamiliarity?.[targetPosition];
  if (typeof recorded === 'number' && Number.isFinite(recorded)) {
    return clamp(recorded / 100, 0.55, 0.96);
  }
  if (player.secondaryPositions?.includes(targetPosition)) {
    return 0.88;
  }
  if (getSectorForPosition(player.position) === getSectorForPosition(targetPosition)) {
    return targetPosition === 'GOL' || player.position === 'GOL' ? 0.2 : 0.7;
  }
  return targetPosition === 'GOL' || player.position === 'GOL' ? 0.15 : 0.55;
}

function computeRecentFormScore(player: Player): { score: number; hasRecentForm: boolean } {
  const form = Array.isArray(player.form) ? player.form.filter((n) => Number.isFinite(n)) : [];
  if (form.length === 0) {
    return { score: 6.5, hasRecentForm: false };
  }
  const avg = form.reduce((sum, v) => sum + v, 0) / form.length;
  return { score: avg, hasRecentForm: true };
}

function computeSeasonPerformanceBonus(player: Player): number {
  const stats = player.seasonStats;
  if (!stats || stats.matches <= 0) return 0;

  const avgRating =
    stats.ratingCount > 0 ? stats.ratingSum / stats.ratingCount : 6.4;
  const minutesBonus = clamp(stats.minutes / 1800, 0, 1) * 3.0;
  const ratingBonus = clamp((avgRating - 6.3) * 4.5, -3.5, 6.5);
  const outputPerMatch = (stats.goals + stats.assists * 0.7) / Math.max(1, stats.matches);
  const outputBonus =
    player.position === 'GOL'
      ? clamp((stats.saves / Math.max(1, stats.matches)) * 0.45, 0, 3.0)
      : clamp(outputPerMatch * 5.0, 0, 5.5);

  return minutesBonus + ratingBonus + outputBonus;
}

function computeAgeCurveBonus(age: number, coach: NationalTeamCoach): number {
  if (age >= 24 && age <= 29) {
    return 2.6;
  }
  if (age >= 21 && age <= 23) {
    return 1.4 + coach.youthBias * 3.0;
  }
  if (age <= 20) {
    return -0.8 + coach.youthBias * 3.8;
  }
  if (age >= 30 && age <= 32) {
    return 0.8 + coach.experienceBias * 1.8;
  }
  if (age >= 33 && age <= 35) {
    return -1.6 + coach.experienceBias * 1.2;
  }
  return -4.5;
}

interface CandidateEvaluation {
  player: Player;
  targetPosition: Position;
  score: number;
  confidence: number;
  criteriaTags: NationalTeamCallUpCriterionTag[];
  publicRationale: string;
}

function evaluateCandidateForPosition(
  player: Player,
  targetPosition: Position,
  coach: NationalTeamCoach,
  careerStats: PlayerInternationalCareerStats | undefined,
  coachNoise: number,
  isShortageFallback: boolean,
): CandidateEvaluation {
  const posAttr = computePositionAttributeFitness(player, targetPosition);
  const baseAbility = player.overall * 0.58 + posAttr * 0.42;
  const familiarity = getFamiliarityFactor(player, targetPosition);
  const { score: formAvg, hasRecentForm } = computeRecentFormScore(player);
  const formBonus = hasRecentForm
    ? clamp((formAvg - 6.5) * 4.0 * (0.65 + coach.formBias * 0.7), -5, 7)
    : 0;
  const perfBonus = computeSeasonPerformanceBonus(player) * (0.7 + coach.formBias * 0.6);
  const ageBonus = computeAgeCurveBonus(player.age, coach);
  const fitnessVal = clamp(player.fitness ?? 85, 0, 100);
  const fitnessPenalty =
    fitnessVal >= 80 ? 1.2 : fitnessVal >= 65 ? -1.5 : fitnessVal >= 50 ? -5.0 : -11.0;
  const capsCount = careerStats?.caps ?? 0;
  const expBonus = clamp(Math.log2(capsCount + 1) * 0.9 * (0.6 + coach.experienceBias), 0, 4.5);

  const totalScore =
    baseAbility * familiarity +
    formBonus +
    perfBonus +
    ageBonus +
    fitnessPenalty +
    expBonus +
    coachNoise;

  const tags: NationalTeamCallUpCriterionTag[] = [];
  if (baseAbility >= 72) tags.push('aptidao_tecnica');
  if (player.seasonStats && player.seasonStats.matches >= 5 && perfBonus >= 2.2) {
    tags.push('desempenho_clube');
  }
  if (hasRecentForm && formAvg >= 6.9) tags.push('forma_recente');
  if (fitnessVal >= 85) tags.push('condicao_fisica');
  if (capsCount >= 5) tags.push('experiencia_internacional');
  if (player.age <= 22 && coach.youthBias >= 0.45) tags.push('potencial_renovacao');
  if (player.position !== targetPosition && familiarity >= 0.8) tags.push('polivalencia');
  if (isShortageFallback) tags.push('escassez_setor');
  if (tags.length === 0) tags.push('equilibrio_posicional');

  const rationaleParts: string[] = [];
  if (tags.includes('aptidao_tecnica')) rationaleParts.push('nível competitivo adequado ao selecionado');
  if (tags.includes('forma_recente')) rationaleParts.push('bom momento recente');
  if (tags.includes('desempenho_clube')) rationaleParts.push('rendimento consistente pelo clube');
  if (tags.includes('condicao_fisica')) rationaleParts.push('boa condição física');
  if (tags.includes('experiencia_internacional')) rationaleParts.push('experiência em convocações anteriores');
  if (tags.includes('potencial_renovacao')) rationaleParts.push('perfil de renovação do treinador');
  if (tags.includes('polivalencia')) rationaleParts.push('versatilidade posicional');
  if (tags.includes('escassez_setor')) rationaleParts.push('cobertura necessária diante de poucas opções no setor');
  if (rationaleParts.length === 0) rationaleParts.push('equilíbrio posicional do elenco');

  const confidence = clamp(
    Math.round(
      52 +
        (familiarity - 0.6) * 35 +
        (fitnessVal - 70) * 0.45 +
        (hasRecentForm ? (formAvg - 6.4) * 8 : 0) +
        (isShortageFallback ? -10 : 4) +
        (capsCount >= 3 ? 4 : 0),
    ),
    28,
    98,
  );

  return {
    player,
    targetPosition,
    score: totalScore,
    confidence,
    criteriaTags: tags.slice(0, 4),
    publicRationale: `Convocado por ${rationaleParts.slice(0, 2).join(' e ')}.`,
  };
}

function buildCriteriaSummary(entries: NationalTeamCallUpEntry[]): string[] {
  const counts = new Map<NationalTeamCallUpCriterionTag, number>();
  for (const entry of entries) {
    for (const tag of entry.criteriaTags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  const labels: Record<NationalTeamCallUpCriterionTag, string> = {
    aptidao_tecnica: 'Nível competitivo e adequação tática',
    forma_recente: 'Forma recente nas últimas partidas',
    desempenho_clube: 'Desempenho consistente na temporada',
    condicao_fisica: 'Prontidão física e disponibilidade',
    experiencia_internacional: 'Continuidade e experiência internacional',
    potencial_renovacao: 'Renovação gradual do grupo',
    polivalencia: 'Polivalência para cobertura posicional',
    equilibrio_posicional: 'Equilíbrio entre setores',
    escassez_setor: 'Adaptação por escassez de atletas no setor',
  };

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 4)
    .map(([tag]) => labels[tag]);
}

function scaleQuotas(targetSquadSize: number): Record<Position, number> {
  if (targetSquadSize === DEFAULT_NATIONAL_SQUAD_SIZE) {
    return { ...DEFAULT_POSITION_QUOTAS };
  }
  const ratio = targetSquadSize / DEFAULT_NATIONAL_SQUAD_SIZE;
  const scaled = createEmptyPositionCounts();
  let sum = 0;
  for (const pos of ALL_POSITIONS) {
    const val = Math.max(pos === 'GOL' ? MIN_GOALKEEPERS_TARGET : 1, Math.round(DEFAULT_POSITION_QUOTAS[pos] * ratio));
    scaled[pos] = val;
    sum += val;
  }
  // Trim excess from non-GK positions first if scaled above target
  const trimOrder: Position[] = ['ATA', 'MC', 'ZAG', 'MEI', 'VOL', 'LD', 'LE', 'PD', 'PE', 'GOL'];
  let idx = 0;
  while (sum > targetSquadSize && idx < 100) {
    const pos = trimOrder[idx % trimOrder.length];
    const minVal = pos === 'GOL' ? Math.min(MIN_GOALKEEPERS_TARGET, targetSquadSize) : 0;
    if (scaled[pos] > minVal) {
      scaled[pos] -= 1;
      sum -= 1;
    }
    idx += 1;
  }
  return scaled;
}

export interface AutonomousCallUpParams {
  team: NationalTeam;
  players: Record<string, Player>;
  season: number;
  round: number;
  worldSeed: number;
  window?: NationalTeamCallUpWindow;
  targetSquadSize?: number;
  playerInternationalStats?: Record<string, PlayerInternationalCareerStats>;
}

/**
 * Runs an autonomous, deterministic call-up conducted solely by the national team's coach.
 *
 * Guarantees:
 * - Only active senior players of the exact nationality are considered.
 * - Injured and behaviorally unavailable players are excluded from selection.
 * - Goalkeepers are prioritized first.
 * - Zero duplicate player IDs.
 * - Zero artificial players created if the pool is smaller than `targetSquadSize`.
 * - Does not mutate `players` or `clubs`.
 */
export function selectAutonomousNationalSquad(
  params: AutonomousCallUpParams,
): NationalTeamCallUpRecord {
  const {
    team,
    players,
    season,
    round,
    worldSeed,
    window = 'pre_season',
    targetSquadSize = DEFAULT_NATIONAL_SQUAD_SIZE,
    playerInternationalStats = {},
  } = params;

  const callUpSeed = deriveMatchSeed(`${team.id}:callup:${window}:r${round}`, season, worldSeed);
  const rng = createMatchRng(callUpSeed);

  const poolSummary = computeNationalTeamPoolSummary(players, team.nationality, round, season);
  const eligible = getEligibleNationalTeamPlayers(players, team.nationality);
  const available = eligible.filter(
    (p) => isPlayerAvailableForCallUp(p, round, season).available,
  );

  // Assign deterministic per-player coach noise in stable player.id order
  const noiseByPlayer = new Map<string, number>();
  for (const player of available) {
    noiseByPlayer.set(player.id, (rng() - 0.5) * 2.4);
  }

  const quotas = scaleQuotas(Math.max(0, targetSquadSize));
  const selectedIds = new Set<string>();
  const entries: NationalTeamCallUpEntry[] = [];

  const pushEntry = (ev: CandidateEvaluation) => {
    if (selectedIds.has(ev.player.id)) return;
    if (entries.length >= targetSquadSize) return;
    selectedIds.add(ev.player.id);
    entries.push({
      playerId: ev.player.id,
      playerName: ev.player.name,
      nationality: ev.player.nationality,
      clubId: ev.player.clubId,
      primaryPosition: ev.player.position,
      assignedPosition: ev.targetPosition,
      assignedSector: getSectorForPosition(ev.targetPosition),
      age: ev.player.age,
      confidence: ev.confidence,
      criteriaTags: ev.criteriaTags,
      publicRationale: ev.publicRationale,
    });
  };

  // Phase 1: Strictly prioritize Goalkeepers first, then natural-position quotas
  const selectionOrder: Position[] = [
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

  const remainingQuotas: Record<Position, number> = { ...quotas };

  for (const pos of selectionOrder) {
    const needed = remainingQuotas[pos];
    if (needed <= 0 || entries.length >= targetSquadSize) continue;

    const naturalCandidates = available
      .filter((p) => !selectedIds.has(p.id) && p.position === pos)
      .map((p) =>
        evaluateCandidateForPosition(
          p,
          pos,
          team.coach,
          playerInternationalStats[p.id],
          noiseByPlayer.get(p.id) ?? 0,
          false,
        ),
      )
      .sort((a, b) => b.score - a.score || a.player.id.localeCompare(b.player.id));

    for (const candidate of naturalCandidates) {
      if (remainingQuotas[pos] <= 0 || entries.length >= targetSquadSize) break;
      pushEntry(candidate);
      remainingQuotas[pos] -= 1;
    }
  }

  // Phase 2: Fill remaining positional quotas via secondary positions / versatility (never put outfielder in GOL unless no GK exists)
  for (const pos of selectionOrder) {
    if (pos === 'GOL') continue;
    const needed = remainingQuotas[pos];
    if (needed <= 0 || entries.length >= targetSquadSize) continue;

    const versatileCandidates = available
      .filter(
        (p) =>
          !selectedIds.has(p.id) &&
          p.position !== 'GOL' &&
          (p.secondaryPositions?.includes(pos) ||
            (p.positionFamiliarity?.[pos] ?? 0) >= 65 ||
            getSectorForPosition(p.position) === getSectorForPosition(pos)),
      )
      .map((p) =>
        evaluateCandidateForPosition(
          p,
          pos,
          team.coach,
          playerInternationalStats[p.id],
          noiseByPlayer.get(p.id) ?? 0,
          true,
        ),
      )
      .sort((a, b) => b.score - a.score || a.player.id.localeCompare(b.player.id));

    for (const candidate of versatileCandidates) {
      if (remainingQuotas[pos] <= 0 || entries.length >= targetSquadSize) break;
      pushEntry(candidate);
      remainingQuotas[pos] -= 1;
    }
  }

  // Phase 3: Fill any remaining slots with best remaining available players (never fabricating players)
  if (entries.length < targetSquadSize) {
    const leftovers = available
      .filter((p) => !selectedIds.has(p.id))
      .map((p) =>
        evaluateCandidateForPosition(
          p,
          p.position,
          team.coach,
          playerInternationalStats[p.id],
          noiseByPlayer.get(p.id) ?? 0,
          true,
        ),
      )
      .sort((a, b) => b.score - a.score || a.player.id.localeCompare(b.player.id));

    for (const candidate of leftovers) {
      if (entries.length >= targetSquadSize) break;
      pushEntry(candidate);
    }
  }

  // Compute sector counts & shortages
  const sectorCounts = createEmptySectorCounts();
  for (const entry of entries) {
    sectorCounts[entry.assignedSector] += 1;
  }
  const scaledSectorTargets: Record<NationalTeamSector, number> = {
    GOL: Math.min(SECTOR_TARGETS.GOL, quotas.GOL),
    DEF: Math.min(SECTOR_TARGETS.DEF, quotas.ZAG + quotas.LD + quotas.LE),
    MEI: Math.min(SECTOR_TARGETS.MEI, quotas.VOL + quotas.MC + quotas.MEI),
    ATA: Math.min(SECTOR_TARGETS.ATA, quotas.PD + quotas.PE + quotas.ATA),
  };
  const shortageBySector: Record<NationalTeamSector, number> = {
    GOL: Math.max(0, scaledSectorTargets.GOL - sectorCounts.GOL),
    DEF: Math.max(0, scaledSectorTargets.DEF - sectorCounts.DEF),
    MEI: Math.max(0, scaledSectorTargets.MEI - sectorCounts.MEI),
    ATA: Math.max(0, scaledSectorTargets.ATA - sectorCounts.ATA),
  };

  const omittedReasons: string[] = [];
  if (poolSummary.excludedInjured > 0) {
    omittedReasons.push(`${poolSummary.excludedInjured} atleta(s) lesionado(s) fora da lista.`);
  }
  if (poolSummary.excludedUnavailable > 0) {
    omittedReasons.push(
      `${poolSummary.excludedUnavailable} atleta(s) indisponível(is) por motivo não médico.`,
    );
  }
  if (poolSummary.excludedYouth > 0) {
    omittedReasons.push(
      `${poolSummary.excludedYouth} atleta(s) de base não considerados para a seleção principal.`,
    );
  }
  if (poolSummary.excludedRetired > 0) {
    omittedReasons.push(`${poolSummary.excludedRetired} atleta(s) aposentado(s) inelegível(is).`);
  }
  if (entries.length < targetSquadSize) {
    omittedReasons.push(
      `Lista incompleta (${entries.length}/${targetSquadSize}): população real insuficiente sem criação artificial.`,
    );
  }
  if (shortageBySector.GOL > 0) {
    omittedReasons.push(`Déficit de goleiros disponíveis (${sectorCounts.GOL}/${scaledSectorTargets.GOL}).`);
  }

  const avgEntryConfidence =
    entries.length > 0
      ? entries.reduce((sum, e) => sum + e.confidence, 0) / entries.length
      : 20;
  const completenessFactor = targetSquadSize > 0 ? entries.length / targetSquadSize : 1;
  const gkPenalty = sectorCounts.GOL === 0 ? 25 : sectorCounts.GOL < MIN_GOALKEEPERS_TARGET ? 10 : 0;
  const confidence = clamp(
    Math.round(avgEntryConfidence * (0.65 + 0.35 * completenessFactor) - gkPenalty),
    10,
    98,
  );

  return {
    id: `callup_${team.id}_s${season}_r${round}_${window}`,
    teamId: team.id,
    nationality: team.nationality,
    season,
    round,
    window,
    coachId: team.coach.id,
    coachName: team.coach.name,
    seed: callUpSeed,
    targetSquadSize,
    entries,
    playerIds: entries.map((e) => e.playerId),
    isComplete: entries.length >= targetSquadSize,
    confidence,
    criteriaSummary: buildCriteriaSummary(entries),
    omittedReasons,
    shortageBySector,
    poolSummary,
    createdAtSeason: season,
    createdAtRound: round,
  };
}

/**
 * Records a call-up inside `NationalTeamsState`, updating the team's current call-up
 * reference, appending to `callUpHistory`, and incrementing international career/season
 * call-up counters (kept strictly separate from `PlayerSeasonStats`).
 */
export function recordNationalTeamCallUp(
  nationalTeams: NationalTeamsState,
  callUp: NationalTeamCallUpRecord,
): NationalTeamsState {
  const existingTeam = nationalTeams.teams[callUp.teamId];
  if (!existingTeam) return nationalTeams;

  // Idempotency guard: avoid recording the exact same callUp.id twice
  if (nationalTeams.callUpHistory.some((r) => r.id === callUp.id)) {
    return nationalTeams;
  }

  const nextStats: Record<string, PlayerInternationalCareerStats> = {
    ...nationalTeams.playerInternationalStats,
  };

  for (const entry of callUp.entries) {
    const prev = nextStats[entry.playerId];
    const prevSeason = prev?.bySeason[callUp.season];
    const updatedSeason = {
      season: callUp.season,
      nationality: entry.nationality,
      callUps: (prevSeason?.callUps ?? 0) + 1,
      caps: prevSeason?.caps ?? 0,
      goals: prevSeason?.goals ?? 0,
      assists: prevSeason?.assists ?? 0,
      yellowCards: prevSeason?.yellowCards ?? 0,
      redCards: prevSeason?.redCards ?? 0,
    };

    nextStats[entry.playerId] = {
      playerId: entry.playerId,
      nationality: entry.nationality,
      callUps: (prev?.callUps ?? 0) + 1,
      caps: prev?.caps ?? 0,
      goals: prev?.goals ?? 0,
      assists: prev?.assists ?? 0,
      yellowCards: prev?.yellowCards ?? 0,
      redCards: prev?.redCards ?? 0,
      firstCalledUpSeason: prev?.firstCalledUpSeason ?? callUp.season,
      lastCalledUpSeason: callUp.season,
      lastCalledUpWindow: callUp.window,
      lastTeamId: callUp.teamId,
      bySeason: {
        ...(prev?.bySeason ?? {}),
        [callUp.season]: updatedSeason,
      },
    };
  }

  return {
    ...nationalTeams,
    teams: {
      ...nationalTeams.teams,
      [callUp.teamId]: {
        ...existingTeam,
        currentCallUpId: callUp.id,
        lastUpdatedSeason: callUp.season,
        lastUpdatedRound: callUp.round,
        poolSummary: callUp.poolSummary,
      },
    },
    callUpHistory: [...nationalTeams.callUpHistory, callUp],
    playerInternationalStats: nextStats,
    lastUpdatedSeason: Math.max(nationalTeams.lastUpdatedSeason, callUp.season),
    lastUpdatedRound: callUp.round,
  };
}

function createInitialNationalTeam(
  nationality: string,
  players: Record<string, Player>,
  season: number,
  round: number,
  worldSeed: number,
): NationalTeam {
  const id = getNationalTeamId(nationality);
  const region = getRegionForNationality(nationality);
  const coach = createDeterministicNationalCoach(nationality, worldSeed);
  const reputation =
    BASELINE_REPUTATION_OVERRIDES[nationality] ?? BASELINE_REPUTATION_BY_REGION[region];
  const poolSummary = computeNationalTeamPoolSummary(players, nationality, round, season);

  return {
    id,
    nationality,
    code: getNationalTeamCode(nationality),
    name: nationality,
    shortName: getNationalTeamCode(nationality),
    region,
    reputation,
    coach,
    currentCallUpId: null,
    lastUpdatedSeason: season,
    lastUpdatedRound: round,
    poolSummary,
  };
}

/**
 * Initializes the complete `NationalTeamsState` for all 33 canonical nationalities
 * and performs the autonomous initial call-up without mutating `state.clubs` or `state.players`.
 */
export function initializeNationalTeamsState(state: GameState): GameState {
  const season = state.season ?? 1;
  const round = state.currentRound ?? 1;
  const worldSeed = state.worldSeed ?? DEFAULT_WORLD_SEED;

  const teams: Record<string, NationalTeam> = {};
  for (const nationality of getCanonicalNationalities()) {
    const team = createInitialNationalTeam(nationality, state.players, season, round, worldSeed);
    teams[team.id] = team;
  }

  let nationalTeams: NationalTeamsState = {
    version: NATIONAL_TEAMS_SCHEMA_VERSION,
    teams,
    callUpHistory: [],
    playerInternationalStats: {},
    lastUpdatedSeason: season,
    lastUpdatedRound: round,
  };

  for (const team of Object.values(teams).sort((a, b) => a.id.localeCompare(b.id))) {
    const callUp = selectAutonomousNationalSquad({
      team,
      players: state.players,
      season,
      round,
      worldSeed,
      window: 'pre_season',
      playerInternationalStats: nationalTeams.playerInternationalStats,
    });
    nationalTeams = recordNationalTeamCallUp(nationalTeams, callUp);
  }

  return {
    ...state,
    nationalTeams,
  };
}

/**
 * Migrates legacy or partially initialized saves to include a valid `NationalTeamsState`,
 * preserving all existing team identities, call-up history, and international stats.
 */
export function migrateNationalTeamsState(state: GameState): GameState {
  const season = state.season ?? 1;
  const round = state.currentRound ?? 1;
  const worldSeed = state.worldSeed ?? DEFAULT_WORLD_SEED;

  const existing = state.nationalTeams;
  if (
    !existing ||
    typeof existing !== 'object' ||
    !existing.teams ||
    typeof existing.teams !== 'object' ||
    Array.isArray(existing.teams)
  ) {
    return initializeNationalTeamsState(state);
  }

  const callUpHistory = Array.isArray(existing.callUpHistory)
    ? existing.callUpHistory.filter(
        (r) =>
          Boolean(
            r &&
              typeof r === 'object' &&
              typeof r.id === 'string' &&
              typeof r.teamId === 'string' &&
              Array.isArray(r.entries) &&
              Array.isArray(r.playerIds),
          ),
      )
    : [];

  const historyById = new Set(callUpHistory.map((r) => r.id));
  const teams: Record<string, NationalTeam> = { ...existing.teams };
  let nationalTeams: NationalTeamsState = {
    version: NATIONAL_TEAMS_SCHEMA_VERSION,
    teams,
    callUpHistory,
    playerInternationalStats:
      existing.playerInternationalStats &&
      typeof existing.playerInternationalStats === 'object' &&
      !Array.isArray(existing.playerInternationalStats)
        ? { ...existing.playerInternationalStats }
        : {},
    lastUpdatedSeason: existing.lastUpdatedSeason ?? season,
    lastUpdatedRound: existing.lastUpdatedRound ?? round,
  };

  for (const nationality of getCanonicalNationalities()) {
    const teamId = getNationalTeamId(nationality);
    const currentTeam = nationalTeams.teams[teamId];
    if (!currentTeam || typeof currentTeam !== 'object') {
      const team = createInitialNationalTeam(nationality, state.players, season, round, worldSeed);
      nationalTeams = {
        ...nationalTeams,
        teams: {
          ...nationalTeams.teams,
          [teamId]: team,
        },
      };
      const callUp = selectAutonomousNationalSquad({
        team,
        players: state.players,
        season,
        round,
        worldSeed,
        window: 'pre_season',
        playerInternationalStats: nationalTeams.playerInternationalStats,
      });
      nationalTeams = recordNationalTeamCallUp(nationalTeams, callUp);
      continue;
    }

    // Repair dangling currentCallUpId without overwriting valid history
    if (currentTeam.currentCallUpId && !historyById.has(currentTeam.currentCallUpId)) {
      const latestForTeam = [...nationalTeams.callUpHistory]
        .reverse()
        .find((r) => r.teamId === teamId);
      nationalTeams = {
        ...nationalTeams,
        teams: {
          ...nationalTeams.teams,
          [teamId]: {
            ...currentTeam,
            currentCallUpId: latestForTeam?.id ?? null,
          },
        },
      };
    }
  }

  return {
    ...state,
    nationalTeams,
  };
}

/**
 * Advances national teams into a new season after annual world population evolution,
 * retirements, and youth intakes. Preserves all prior call-up history and international stats,
 * refreshes pool summaries, and produces the new autonomous `pre_season` call-ups.
 */
export function advanceNationalTeamsSeason(
  state: GameState,
  _finishedSeason: number,
  nextSeason: number,
): GameState {
  const migrated = migrateNationalTeamsState(state);
  const current = migrated.nationalTeams!;
  const worldSeed = migrated.worldSeed ?? DEFAULT_WORLD_SEED;
  const round = 1;

  let nextNationalTeams: NationalTeamsState = {
    ...current,
    teams: { ...current.teams },
  };

  for (const team of Object.values(nextNationalTeams.teams).sort((a, b) =>
    a.id.localeCompare(b.id),
  )) {
    const updatedCallUp = selectAutonomousNationalSquad({
      team,
      players: migrated.players,
      season: nextSeason,
      round,
      worldSeed,
      window: 'pre_season',
      playerInternationalStats: nextNationalTeams.playerInternationalStats,
    });
    nextNationalTeams = recordNationalTeamCallUp(nextNationalTeams, updatedCallUp);
  }

  return {
    ...migrated,
    nationalTeams: nextNationalTeams,
  };
}

export function getNationalTeamByNationality(
  state: GameState,
  nationality: string,
): NationalTeam | undefined {
  return state.nationalTeams?.teams[getNationalTeamId(nationality)];
}

export function getCurrentCallUpForTeam(
  state: GameState,
  teamId: string,
): NationalTeamCallUpRecord | undefined {
  const team = state.nationalTeams?.teams[teamId];
  if (!team?.currentCallUpId) return undefined;
  return state.nationalTeams?.callUpHistory.find((r) => r.id === team.currentCallUpId);
}

export function getPlayerInternationalStats(
  state: GameState,
  playerId: string,
): PlayerInternationalCareerStats | undefined {
  return state.nationalTeams?.playerInternationalStats[playerId];
}
