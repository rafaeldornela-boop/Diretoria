import {
  AttributeRange,
  Club,
  DirectorVerdict,
  GameState,
  ObservedCharacteristicEstimate,
  ObserverReport,
  ObserverStage,
  PersonalityArchetype,
  Player,
  PlayerAmbition,
  PlayerAttributes,
  PlayerSpecialTrait,
  PlayingProfile,
  Position,
  PotentialBand,
  Scout,
  ScoutingMission,
  ScoutingMissionCandidate,
  ScoutingMissionCriteria,
  ScoutingMissionDepth,
  ScoutingMissionDiscoveryOutcome,
  ScoutingMissionPartialReport,
  ScoutingMissionRegionFilter,
  ScoutReport,
  SportingDirectorAssessment,
} from '../types/game';
import {
  ATTRIBUTE_LABELS_PT,
  AttributeKey,
  clamp,
  createSeededRng,
  formatAttributeRange,
  formatTenScale,
  inferPlayingProfile,
  potentialToBand,
} from './playerIdentityEngine';
import {
  isPlayerActive,
  isSeniorSquadPlayer,
  isUnattachedYouth,
  isYouthAcademyPlayer,
} from './worldPopulationEngine';
import {
  buildMissionObjectiveLabel,
  evaluateCharacteristicFromEstimatedRanges,
  evaluatePlayerCharacteristicTrueScore,
  getCharacteristicsForPosition,
  getCharacteristicSpec,
  sanitizeMissionCriteriaForPosition,
} from './scoutingCatalog';

const ALL_ATTRIBUTE_KEYS: AttributeKey[] = [
  'finishing',
  'passing',
  'vision',
  'dribbling',
  'tackling',
  'marking',
  'pace',
  'stamina',
  'strength',
  'goalkeeping',
];

const POTENTIAL_BAND_ORDER: PotentialBand[] = [
  'Limitado',
  'Comum',
  'Promissor',
  'Alto Potencial',
  'Diferenciado',
  'Talento Raro',
];

export const MAX_SIMULTANEOUS_OBSERVATIONS = 4;

/**
 * Attributes immediately visible in a first visual impression ("estágio inicial") per position.
 * Only these 3 superficial attributes receive wide initial ranges before deeper observation.
 */
function getInitialObservableAttributeKeys(position: Position): AttributeKey[] {
  switch (position) {
    case 'GOL':
      return ['goalkeeping', 'strength', 'passing'];
    case 'ZAG':
      return ['strength', 'pace', 'marking'];
    case 'LD':
    case 'LE':
      return ['pace', 'stamina', 'passing'];
    case 'VOL':
      return ['stamina', 'tackling', 'strength'];
    case 'MC':
    case 'MEI':
      return ['passing', 'dribbling', 'stamina'];
    case 'PD':
    case 'PE':
      return ['pace', 'dribbling', 'stamina'];
    case 'ATA':
      return ['pace', 'strength', 'finishing'];
  }
}

/**
 * Generates noisy, scout-skill-dependent attribute ranges on the internal 0-100 scale
 * (rendered in UI as 0,0-10,0 ranges such as "7,5–8,5").
 * Better scouts and deeper observation narrow the interval, while imperfect observers
 * can genuinely misjudge a quality slightly. Never returns exact single-value truth.
 */
export function estimateAttributesWithUncertainty(
  player: Player,
  accuracy1to20: number,
  knowledge0to100: number,
  seedKey: string,
): {
  ranges: Record<AttributeKey, AttributeRange>;
  uncertaintyTenScale: number;
} {
  const rng = createSeededRng(seedKey);
  const accNorm = clamp(accuracy1to20, 1, 20) / 20; // 0.05 to 1.0
  const knowNorm = clamp(knowledge0to100, 15, 100) / 100;

  // Half-width on 0-100 scale: from ~16 (1,6 on 0-10) down to ~3 (0,3 on 0-10)
  const baseHalfWidth = Math.round(clamp(17.5 - accNorm * 7.2 - knowNorm * 7.0, 3, 16));
  const biasScale = Math.max(1.5, baseHalfWidth * (1.15 - accNorm * 0.65));

  const ranges = {} as Record<AttributeKey, AttributeRange>;

  for (const key of ALL_ATTRIBUTE_KEYS) {
    const trueVal = player.attributes[key];
    // Deterministic reading bias per (source, player, attribute)
    const readingBias = Math.round((rng() - 0.5) * 2 * biasScale);
    const perceivedCenter = clamp(trueVal + readingBias, 15, 98);
    const localHalf = Math.max(3, Math.round(baseHalfWidth + (rng() - 0.5) * 3));
    const min = clamp(perceivedCenter - localHalf, 10, 95);
    const max = clamp(perceivedCenter + localHalf, min + 4, 99);
    ranges[key] = { min, max };
  }

  return {
    ranges,
    uncertaintyTenScale: Number((baseHalfWidth / 10).toFixed(1)),
  };
}

/**
 * Infers a perceived playing profile strictly from estimated attribute ranges
 * so early/imperfect reports never leak the raw hidden profile directly.
 */
function inferPerceivedPlayingProfile(
  position: Position,
  ranges: Partial<Record<AttributeKey, AttributeRange>>,
): PlayingProfile | undefined {
  const required = ALL_ATTRIBUTE_KEYS;
  const approx: PlayerAttributes = {
    finishing: 55,
    passing: 55,
    vision: 55,
    dribbling: 55,
    tackling: 55,
    marking: 55,
    pace: 55,
    stamina: 55,
    strength: 55,
    goalkeeping: 15,
  };
  let foundCount = 0;
  for (const k of required) {
    const r = ranges[k];
    if (r) {
      approx[k] = Math.round((r.min + r.max) / 2);
      foundCount++;
    }
  }
  if (foundCount < 6) return undefined;
  return inferPlayingProfile(position, approx);
}

/**
 * Estimates qualitative potential band with realistic scout fallibility.
 * Never returns exact numeric potential.
 */
export function estimatePotentialBand(
  player: Player,
  judgingPotential1to20: number,
  knowledge0to100: number,
  seedKey: string,
): PotentialBand {
  const trueBand = potentialToBand(player.potential, player.age);
  const trueIdx = POTENTIAL_BAND_ORDER.indexOf(trueBand);
  const rng = createSeededRng(`${seedKey}_pot`);

  const missChance = clamp(
    0.58 - (judgingPotential1to20 / 20) * 0.34 - (knowledge0to100 / 100) * 0.2,
    0.05,
    0.52,
  );
  if (rng() < missChance) {
    const shift = rng() < 0.5 ? -1 : 1;
    const shiftedIdx = clamp(trueIdx + shift, 0, POTENTIAL_BAND_ORDER.length - 1);
    return POTENTIAL_BAND_ORDER[shiftedIdx];
  }
  return trueBand;
}

/**
 * Extracts perceived strengths & weaknesses from estimated ranges (without leaking true values).
 */
export function summarizeObservedQualities(
  position: Position,
  ranges: Partial<Record<AttributeKey, AttributeRange>>,
): { strengths: string[]; weaknesses: string[] } {
  const relevant = ALL_ATTRIBUTE_KEYS.filter(
    (k) => Boolean(ranges[k]) && (position === 'GOL' ? true : k !== 'goalkeeping'),
  );
  if (relevant.length === 0) {
    return { strengths: [], weaknesses: [] };
  }
  const scored = relevant.map((key) => {
    const r = ranges[key]!;
    return {
      key,
      label: ATTRIBUTE_LABELS_PT[key],
      mid: (r.min + r.max) / 2,
      rangeText: formatAttributeRange(r.min, r.max),
    };
  });
  scored.sort((a, b) => b.mid - a.mid);

  const strengths = scored
    .slice(0, Math.min(2, scored.length))
    .map((s) => `${s.label} (${s.rangeText})`);
  const weaknesses =
    scored.length >= 3
      ? scored
          .slice(-2)
          .reverse()
          .map((w) => `${w.label} (${w.rangeText})`)
      : scored
          .slice(-1)
          .map((w) => `${w.label} (${w.rangeText})`);

  return { strengths, weaknesses };
}

/**
 * Evaluates all contextual positional characteristics strictly from estimated attribute ranges.
 */
export function buildObservedCharacteristicsFromRanges(
  position: Position,
  ranges: Partial<Record<AttributeKey, AttributeRange>>,
  observedProfile?: PlayingProfile,
  onlyIds?: string[],
): ObservedCharacteristicEstimate[] {
  const catalog = getCharacteristicsForPosition(position);
  const allowed = onlyIds && onlyIds.length > 0 ? new Set(onlyIds) : null;
  const out: ObservedCharacteristicEstimate[] = [];
  for (const spec of catalog) {
    if (allowed && !allowed.has(spec.id)) continue;
    const est = evaluateCharacteristicFromEstimatedRanges(spec, ranges, observedProfile);
    if (est) out.push(est);
  }
  return out;
}

/**
 * Builds a realistic ScoutReport driven by the scout's judging attributes and region specialty.
 * Uses estimated ranges and avoids leaking hidden exact attributes/profile at low knowledge.
 */
export function buildScoutReport(params: {
  player: Player;
  scout: Scout;
  round: number;
  knowledge?: number;
  existingId?: string;
  shortlisted?: boolean;
}): ScoutReport {
  const { player, scout, round } = params;
  const specialtyBonus = scout.specialtyRegion === player.region ? 2 : 0;
  const effAbility = clamp(scout.judgingAbility + specialtyBonus, 1, 20);
  const effPotential = clamp(scout.judgingPotential + specialtyBonus, 1, 20);
  const seed = `${scout.id}_${player.id}`;
  const rng = createSeededRng(`${seed}_rep`);

  const knowledge =
    params.knowledge ??
    Math.round(clamp(36 + effAbility * 1.4 + rng() * 14, 35, 72));

  const { ranges, uncertaintyTenScale } = estimateAttributesWithUncertainty(
    player,
    effAbility,
    knowledge,
    `${seed}_k${Math.floor(knowledge / 15)}`,
  );

  const potentialBand = estimatePotentialBand(
    player,
    effPotential,
    knowledge,
    `${seed}_k${Math.floor(knowledge / 20)}`,
  );
  const { strengths, weaknesses } = summarizeObservedQualities(player.position, ranges);

  // Perceived profile derived from estimated ranges at medium knowledge; only confirmed when deepened
  const perceivedProfile =
    knowledge >= 50
      ? knowledge >= 82
        ? player.playingProfile
        : inferPerceivedPlayingProfile(player.position, ranges)
      : undefined;

  // Scouts detect behavioral traits ONLY when report is deeply refined; otherwise keep hidden
  const visibleTraits: PlayerSpecialTrait[] = [];
  if (knowledge >= 78 && player.specialTraits.length > 0) {
    visibleTraits.push(player.specialTraits[0]);
  }
  if (knowledge >= 90 && player.specialTraits.length > 1) {
    visibleTraits.push(player.specialTraits[1]);
  }

  // Compute qualitative grade from perceived midpoints + perceived potential band (no exact OVR leak)
  const potIdx = POTENTIAL_BAND_ORDER.indexOf(potentialBand);
  const avgCoreMid =
    ALL_ATTRIBUTE_KEYS.filter((k) =>
      player.position === 'GOL' ? k === 'goalkeeping' : k !== 'goalkeeping',
    )
      .map((k) => (ranges[k].min + ranges[k].max) / 2)
      .sort((a, b) => b - a)
      .slice(0, 4)
      .reduce((acc, v) => acc + v, 0) / 4;

  const gradeScore = avgCoreMid * 0.65 + (55 + potIdx * 8) * 0.35;
  const grade: ScoutReport['grade'] =
    gradeScore >= 84
      ? 'A+'
      : gradeScore >= 78
        ? 'A'
        : gradeScore >= 71
          ? 'B+'
          : gradeScore >= 64
            ? 'B'
            : 'C';

  // Legacy numeric range fields kept synced internally with perception bias (never symmetrically centered on true OVR)
  const legacyErr = Math.max(4, Math.round(uncertaintyTenScale * 8));
  const legacyBias = Math.round((rng() - 0.5) * legacyErr);
  const estMinOvr = clamp(player.overall + legacyBias - legacyErr, 42, 93);
  const estMaxOvr = clamp(player.overall + legacyBias + legacyErr, estMinOvr + 4, 98);
  const estMinPot = clamp(player.potential + legacyBias - legacyErr - 2, estMinOvr, 94);
  const estMaxPot = clamp(player.potential + legacyBias + legacyErr + 2, estMinPot + 4, 99);

  const profileLine = perceivedProfile
    ? `Perfil observado: ${perceivedProfile}.`
    : 'Perfil tático ainda em apuração.';
  const summary = `${profileLine} Destaques em ${strengths.join(' e ')}. Teto estimado: ${potentialBand}. Margem de leitura ±${uncertaintyTenScale.toFixed(1).replace('.', ',')}.`;

  return {
    id: params.existingId ?? `rep_${round}_${player.id}_${scout.id}`,
    playerId: player.id,
    scoutId: scout.id,
    scoutName: scout.name,
    scoutAccuracy: effAbility,
    region: player.region,
    knowledge,
    grade,
    estimatedMinOvr: estMinOvr,
    estimatedMaxOvr: estMaxOvr,
    estimatedMinPot: estMinPot,
    estimatedMaxPot: estMaxPot,
    estimatedAttributes: ranges,
    potentialBand,
    observedProfile: perceivedProfile,
    discoveredTraits: visibleTraits,
    strengths,
    weaknesses,
    uncertainty: uncertaintyTenScale,
    summary,
    recommendedFee: Math.round((player.marketValue * (0.94 + rng() * 0.18)) / 50_000) * 50_000,
    shortlisted: params.shortlisted ?? false,
    discoveredRound: round,
  };
}

/**
 * Deepens an existing scout report: raises knowledge (capped at 92% so uncertainty shrinks
 * realistically instead of turning into a raw spreadsheet) and tightens attribute intervals.
 */
export function deepenExistingScoutReport(
  report: ScoutReport,
  player: Player,
  scout: Scout | undefined,
  round: number,
): ScoutReport {
  const effectiveScout: Scout = scout ?? {
    id: report.scoutId || 'scout_default',
    name: report.scoutName || 'Olheiro do Clube',
    nationality: 'Brasil',
    specialtyRegion: player.region,
    judgingAbility: report.scoutAccuracy ?? 14,
    judgingPotential: report.scoutAccuracy ?? 14,
    adaptability: 14,
    weeklyWage: 12_000,
    hired: true,
    assignedRegion: player.region,
    missionFocus: 'first_team',
    missionProgress: 50,
  };
  const nextKnowledge = Math.min(92, report.knowledge + 26);
  return buildScoutReport({
    player,
    scout: effectiveScout,
    round,
    knowledge: nextKnowledge,
    existingId: report.id,
    shortlisted: report.shortlisted,
  });
}

/**
 * Creates or advances an individual ObserverReport (Observador).
 * Strictly enforces progressive discovery across the 3 stages:
 * - 'inicial' (round 1): identification and first impressions ONLY.
 *   No personality, no ambition, no special traits, no confirmed profile/potential,
 *   and only 3 immediately observable attributes with wide uncertainty.
 * - 'acompanhamento' (rounds 2-3): full estimated attribute ranges & contextual
 *   positional characteristics + perceived profile + estimated potential band.
 *   Personality, ambition and special traits remain hidden until complete dossier.
 * - 'completo' (round 4+): deepened high-reliability report with tighter ranges
 *   (still uncertain, never raw truth), confirmed profile, personality, ambition,
 *   and special traits.
 */
export function createOrAdvanceObserverReport(params: {
  player: Player;
  existing?: ObserverReport;
  round: number;
  observerName?: string;
  analyticsLevel?: number; // 1-5 club analytics facility
  observerQuality?: number; // 1-20 scout/observer quality
  sourceMissionId?: string;
}): ObserverReport {
  const { player, existing, round, analyticsLevel = 2 } = params;
  const observerName =
    params.observerName ?? existing?.observerName ?? 'Celso Alencar (Observador)';
  const observerQuality = clamp(
    params.observerQuality ?? existing?.observerQuality ?? 13,
    1,
    20,
  );
  const roundsWatched = existing ? existing.roundsWatched + 1 : 1;

  const stage: ObserverStage =
    roundsWatched >= 4 ? 'completo' : roundsWatched >= 2 ? 'acompanhamento' : 'inicial';

  // Progressive reliability increases steadily across rounds and scales with observer quality + analytics
  const baseReliabilityByStage =
    stage === 'inicial'
      ? 28 + observerQuality * 0.6 + analyticsLevel * 1.5
      : stage === 'acompanhamento'
        ? 46 + (roundsWatched - 1) * 11 + observerQuality * 0.65 + analyticsLevel * 2
        : 74 + Math.min(3, roundsWatched - 4) * 3 + observerQuality * 0.7 + analyticsLevel * 2;

  const minFloor = existing ? Math.min(95, existing.reliability + 4) : 25;
  const maxCeiling = stage === 'inicial' ? 46 : stage === 'acompanhamento' ? 76 : 95;
  const reliability = clamp(Math.round(baseReliabilityByStage), Math.min(minFloor, maxCeiling), maxCeiling);

  const stageAccuracyPenalty = stage === 'inicial' ? -5 : stage === 'acompanhamento' ? -2 : 1;
  const effectiveAccuracy = clamp(
    observerQuality + stageAccuracyPenalty + analyticsLevel * 0.4,
    5,
    20,
  );

  const { ranges: fullRanges, uncertaintyTenScale } = estimateAttributesWithUncertainty(
    player,
    effectiveAccuracy,
    reliability,
    `obs_${player.id}_q${observerQuality}_r${Math.min(roundsWatched, 6)}`,
  );

  // Stage-gated attribute exposure: inicial reveals ONLY 3 immediately visible fundamentals
  let refinedAttributes: Partial<Record<AttributeKey, AttributeRange>>;
  if (stage === 'inicial') {
    refinedAttributes = {};
    for (const key of getInitialObservableAttributeKeys(player.position)) {
      refinedAttributes[key] = fullRanges[key];
    }
  } else {
    refinedAttributes = { ...fullRanges };
  }

  // Stage-gated profile & potential band
  const observedProfile: PlayingProfile | undefined =
    stage === 'inicial'
      ? undefined
      : stage === 'acompanhamento'
        ? inferPerceivedPlayingProfile(player.position, refinedAttributes)
        : player.playingProfile;

  const potentialBand: PotentialBand | undefined =
    stage === 'inicial'
      ? undefined
      : estimatePotentialBand(
          player,
          effectiveAccuracy,
          reliability,
          `obs_${player.id}_q${observerQuality}_s${stage}`,
        );

  const { strengths, weaknesses } = summarizeObservedQualities(player.position, refinedAttributes);
  const observedCharacteristics =
    stage === 'inicial'
      ? []
      : buildObservedCharacteristicsFromRanges(
          player.position,
          refinedAttributes,
          observedProfile,
        );

  // Strict progressive hiding: personality, ambition & special traits are ONLY revealed in 'completo'
  const discoveredTraits: PlayerSpecialTrait[] =
    stage === 'completo' ? [...player.specialTraits] : [];
  const discoveredPersonality: PersonalityArchetype | undefined =
    stage === 'completo' ? player.personality.archetype : undefined;
  const discoveredAmbition: PlayerAmbition | undefined =
    stage === 'completo' ? player.ambition : undefined;

  let behavioralNotes: string;
  if (stage === 'inicial') {
    const firstHint = strengths[0]
      ? `Primeira impressão aponta traços em ${strengths[0]}.`
      : 'Primeiros registros visuais coletados.';
    behavioralNotes = `Observação inicial registrada (${roundsWatched} rodada). ${firstHint} Demais atributos, perfil tático, personalidade e ambição seguem ocultos até novas partidas observadas (margem ±${uncertaintyTenScale.toFixed(1).replace('.', ',')}).`;
  } else if (stage === 'acompanhamento') {
    const topChar = observedCharacteristics
      .slice()
      .sort((a, b) => (b.min + b.max) / 2 - (a.min + a.max) / 2)[0];
    const charLine = topChar
      ? `Característica em destaque: ${topChar.label} (${topChar.bandLabel}, ${formatAttributeRange(topChar.min, topChar.max)}).`
      : '';
    behavioralNotes = `Acompanhamento em andamento (${roundsWatched} rodadas, confiabilidade ${reliability}%). Tendência de perfil: ${observedProfile ?? 'em confirmação'}. ${charLine} Ponto de atenção: ${weaknesses[0] ?? 'em avaliação'}. Personalidade, ambição e traços especiais ainda exigem observação completa.`;
  } else {
    const traitLine =
      discoveredTraits.length > 0
        ? `Características especiais confirmadas: ${discoveredTraits.join(' · ')}.`
        : 'Perfil mental equilibrado e estável.';
    behavioralNotes = `Dossiê completo após ${roundsWatched} observações diretas (confiabilidade ${reliability}%, margem ±${uncertaintyTenScale.toFixed(1).replace('.', ',')}). Personalidade "${discoveredPersonality}" e ambição: "${discoveredAmbition}". ${traitLine} Destaques em ${strengths.join(' e ')}, com atenção em ${weaknesses[0] ?? 'consistência'}.`;
  }

  return {
    playerId: player.id,
    observerName,
    stage,
    roundsWatched,
    startedRound: existing?.startedRound ?? round,
    lastUpdatedRound: round,
    discoveredTraits,
    discoveredAmbition,
    discoveredPersonality,
    observedProfile,
    fieldStrengths: strengths,
    fieldLimitations: weaknesses,
    behavioralNotes,
    reliability,
    uncertaintyTenScale,
    refinedAttributes,
    observedCharacteristics,
    potentialBand,
    observerQuality,
    sourceMissionId: params.sourceMissionId ?? existing?.sourceMissionId,
  };
}

// ============================================================================
// SCOUTING MISSIONS ENGINE (ETAPA 1 — OBSERVAÇÃO PROFISSIONAL)
// ============================================================================

export function getRegionDistancePenalty(
  region: ScoutingMissionRegionFilter,
  scoutSpecialtyRegion: Scout['specialtyRegion'],
): number {
  if (region === 'TODAS') {
    return 2.5;
  }
  const baseByRegion: Record<Exclude<ScoutingMissionRegionFilter, 'TODAS'>, number> = {
    'América do Sul': 0,
    'América do Norte': 1.0,
    'Europa Ocidental': 1.5,
    'Europa Oriental': 1.8,
    'África': 1.8,
    'Ásia & Oceania': 2.2,
  };
  const base = baseByRegion[region] ?? 1.2;
  const specialtyDiscount = scoutSpecialtyRegion === region ? -1.0 : 0;
  return Math.max(0, base + specialtyDiscount);
}

/**
 * Returns all real players in the game world eligible for a scouting mission
 * based on hard criteria (position, age range, region) — includes players from
 * other clubs, free agents, and young prospects (excluding retired, own club,
 * and unattached regional capture prospects).
 */
export function getEligibleWorldPoolForCriteria(
  state: GameState,
  criteria: ScoutingMissionCriteria,
): Player[] {
  return Object.values(state.players).filter((p) => {
    if (!isPlayerActive(p)) return false;
    if (p.clubId === state.userClubId) return false;
    if (isUnattachedYouth(p)) return false;
    if (p.position !== criteria.position) return false;
    if (p.age < criteria.minAge || p.age > criteria.maxAge) return false;
    if (criteria.region !== 'TODAS' && p.region !== criteria.region) return false;
    return isSeniorSquadPlayer(p) || isYouthAcademyPlayer(p);
  });
}

export function computeExpectedCompletion(
  startSeason: number,
  startRound: number,
  estimatedTotalRounds: number,
  totalRoundsInSeason = 38,
): { expectedCompletionSeason: number; expectedCompletionRound: number } {
  const safeTotal = Math.max(1, totalRoundsInSeason);
  const rawRound = startRound + Math.max(1, estimatedTotalRounds);
  if (rawRound <= safeTotal) {
    return {
      expectedCompletionSeason: startSeason,
      expectedCompletionRound: rawRound,
    };
  }
  const seasonsAhead = Math.floor((rawRound - 1) / safeTotal);
  const remRound = ((rawRound - 1) % safeTotal) + 1;
  return {
    expectedCompletionSeason: startSeason + seasonsAhead,
    expectedCompletionRound: remRound,
  };
}

/**
 * Computes realistic mission duration in game rounds (never instant, never real-time timers).
 * Depends on:
 * 1. Requested depth (superficial < padrão < aprofundada)
 * 2. Number of requested technical + physical characteristics
 * 3. Size of the candidate pool evaluated
 * 4. Region & distance relative to club/scout specialty
 * 5. Scout quality & adaptability
 */
export function calculateMissionDuration(params: {
  criteria: ScoutingMissionCriteria;
  scout: Scout;
  poolSize: number;
}): {
  estimatedTotalRounds: number;
  totalSteps: number;
  effectiveScoutQuality: number;
} {
  const { criteria, scout, poolSize } = params;
  const charCount =
    criteria.technicalCharacteristics.length + criteria.physicalCharacteristics.length;

  // 1. Base duration & steps by depth
  const depthBase =
    criteria.depth === 'superficial' ? 2.0 : criteria.depth === 'padrao' ? 4.0 : 6.0;
  const totalSteps =
    criteria.depth === 'superficial' ? 2 : criteria.depth === 'padrao' ? 3 : 4;

  // 2. Characteristic complexity
  const charExtra = Math.max(0, charCount - 1) * 0.4 + (criteria.tacticalProfile ? 0.35 : 0);

  // 3. Number of players to screen in pool
  const poolExtra = poolSize > 60 ? 1.8 : poolSize > 25 ? 1.0 : poolSize > 10 ? 0.4 : 0;

  // 4. Region & distance
  const regionExtra = getRegionDistancePenalty(criteria.region, scout.specialtyRegion);

  // 5. Scout quality & experience
  const specialtyBonus =
    criteria.region !== 'TODAS' && scout.specialtyRegion === criteria.region ? 1.5 : 0;
  const effectiveScoutQuality = clamp(
    Math.round((scout.judgingAbility + scout.judgingPotential + scout.adaptability) / 3 + specialtyBonus),
    1,
    20,
  );
  // Weak scout (<=10) takes longer (+1.5); elite scout (>=17) finishes faster (-1.2)
  const qualityMod = (14 - effectiveScoutQuality) * 0.22;

  const rawRounds = Math.round(depthBase + charExtra + poolExtra + regionExtra + qualityMod);
  const minRounds = criteria.depth === 'superficial' ? 2 : criteria.depth === 'padrao' ? 3 : 4;
  const estimatedTotalRounds = clamp(rawRounds, minRounds, 12);

  return {
    estimatedTotalRounds,
    totalSteps,
    effectiveScoutQuality,
  };
}

interface ScoredWorldCandidate {
  player: Player;
  trueFitScore: number; // 0-100 true match with mission criteria
  perceivedFitScore: number; // noisy score seen by this scout
  originTag: 'clube' | 'livre' | 'promessa';
  isTrueExceptional: boolean;
}

/**
 * Evaluates real world candidates against the mission criteria.
 * Respects criteria genuinely (never returns random mismatched players) and models
 * scout quality (discovery coverage + evaluation accuracy) and realistic scarcity.
 */
export function evaluateWorldCandidatesForMission(params: {
  state: GameState;
  criteria: ScoutingMissionCriteria;
  scout: Scout;
  missionSeed: string;
}): {
  poolSize: number;
  screenedCount: number;
  rankedCandidates: ScoredWorldCandidate[];
  outcomeType: ScoutingMissionDiscoveryOutcome;
} {
  const { state, criteria, scout, missionSeed } = params;
  const pool = getEligibleWorldPoolForCriteria(state, criteria);
  const rng = createSeededRng(missionSeed);

  const specialtyBonus =
    criteria.region !== 'TODAS' && scout.specialtyRegion === criteria.region ? 2 : 0;
  const effAbility = clamp(scout.judgingAbility + specialtyBonus, 1, 20);
  const effPotential = clamp(scout.judgingPotential + specialtyBonus, 1, 20);
  const effAdaptability = clamp(scout.adaptability + (specialtyBonus > 0 ? 1 : 0), 1, 20);

  // Scout quality determines what fraction of the world pool the scout actually manages to screen
  const depthCoverageBonus =
    criteria.depth === 'aprofundada' ? 0.14 : criteria.depth === 'padrao' ? 0.06 : -0.05;
  const coverageRate = clamp(
    0.42 + (effAdaptability / 20) * 0.34 + (effAbility / 20) * 0.16 + depthCoverageBonus,
    0.35,
    0.98,
  );

  // Deterministically order pool before screening so results are reproducible
  const sortedPool = [...pool].sort((a, b) => a.id.localeCompare(b.id));
  const screened: Player[] = [];
  for (const p of sortedPool) {
    // High-profile players are easier to notice; hidden youth/free agents require a better scout
    const visibilityBoost =
      p.clubId === null
        ? -0.04 + (effAdaptability / 20) * 0.12
        : isYouthAcademyPlayer(p)
          ? -0.08 + (effPotential / 20) * 0.18
          : 0.04;
    if (rng() <= clamp(coverageRate + visibilityBoost, 0.25, 0.99)) {
      screened.push(p);
    }
  }
  // If pool is very small (<= 5), ensure a hired scout screens at least the visible ones
  const effectiveScreened = screened.length > 0 ? screened : sortedPool.slice(0, Math.min(3, sortedPool.length));

  const selectedCharIds = [
    ...criteria.physicalCharacteristics,
    ...criteria.technicalCharacteristics,
  ];
  const selectedSpecs = selectedCharIds
    .map((id) => getCharacteristicSpec(criteria.position, id))
    .filter((s): s is NonNullable<typeof s> => Boolean(s));

  const noiseAmp = clamp(16 - effAbility * 0.65, 2.5, 14);
  const scored: ScoredWorldCandidate[] = [];

  for (const player of effectiveScreened) {
    let charFit: number;
    let minCharScore: number;

    if (selectedSpecs.length > 0) {
      const scores = selectedSpecs.map((spec) =>
        evaluatePlayerCharacteristicTrueScore(player, spec),
      );
      const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
      minCharScore = Math.min(...scores);
      // 70% average + 30% weakest requested characteristic so players must truly fit all requested traits
      charFit = avg * 0.7 + minCharScore * 0.3;
    } else {
      // No specific characteristics chosen: evaluate general positional competence via real catalog
      const allPosSpecs = getCharacteristicsForPosition(criteria.position);
      const scores = allPosSpecs.map((spec) =>
        evaluatePlayerCharacteristicTrueScore(player, spec),
      );
      const avg =
        scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : 60;
      charFit = avg;
      minCharScore = Math.min(...scores, 60);
    }

    // Tactical profile compatibility
    let profileAdj = 0;
    if (criteria.tacticalProfile) {
      if (player.playingProfile === criteria.tacticalProfile) {
        profileAdj = 10;
      } else {
        // Strict mismatch penalty so non-matching tactical profiles are filtered out unless extraordinary
        profileAdj = -18;
      }
    }

    // Potential recognition bonus (higher-quality scouts better spot promising youngsters)
    const youthPromisingBonus =
      player.age <= 21 && player.potential >= 76
        ? ((effPotential / 20) * (player.potential - 72)) * 0.35
        : 0;

    const trueFitScore = clamp(Math.round(charFit + profileAdj), 15, 99);

    // Minimum compatibility bar: avoids returning random junk players that don't match criteria
    const minAvgThreshold = selectedSpecs.length >= 4 ? 64 : selectedSpecs.length >= 2 ? 62 : 59;
    const minSingleThreshold = selectedSpecs.length > 0 ? 52 : 45;
    if (trueFitScore < minAvgThreshold || minCharScore < minSingleThreshold) {
      continue;
    }
    if (criteria.tacticalProfile && player.playingProfile !== criteria.tacticalProfile && trueFitScore < 72) {
      continue;
    }

    const evalNoise = (rng() - 0.5) * 2 * noiseAmp;
    const perceivedFitScore = clamp(
      Math.round(trueFitScore + youthPromisingBonus + evalNoise),
      40,
      99,
    );

    const originTag: ScoredWorldCandidate['originTag'] =
      player.clubId === null
        ? 'livre'
        : isYouthAcademyPlayer(player) || (player.age <= 20 && player.potential >= 78)
          ? 'promessa'
          : 'clube';

    const isTrueExceptional =
      trueFitScore >= 77 && (player.potential >= 84 || player.overall >= 80);

    scored.push({
      player,
      trueFitScore,
      perceivedFitScore,
      originTag,
      isTrueExceptional,
    });
  }

  // Sort by scout's perceived compatibility (better scouts rank closer to true fit!)
  scored.sort((a, b) => b.perceivedFitScore - a.perceivedFitScore);

  // Max shortlist size scales with depth and scout quality
  const maxResults =
    criteria.depth === 'superficial'
      ? effAbility >= 15
        ? 4
        : 3
      : criteria.depth === 'padrao'
        ? effAbility >= 15
          ? 6
          : 4
        : effAbility >= 15
          ? 8
          : 6;

  const trimmed = scored.slice(0, maxResults);

  let outcomeType: ScoutingMissionDiscoveryOutcome;
  if (trimmed.length === 0) {
    outcomeType = 'nenhum';
  } else if (
    trimmed.some((c) => c.isTrueExceptional && effPotential >= 12)
  ) {
    outcomeType = 'talento_excepcional';
  } else if (trimmed.length <= 2) {
    outcomeType = 'poucos';
  } else {
    outcomeType = 'varios';
  }

  return {
    poolSize: pool.length,
    screenedCount: effectiveScreened.length,
    rankedCandidates: trimmed,
    outcomeType,
  };
}

/**
 * Builds a stage-gated ScoutingMissionCandidate with estimated intervals and strict
 * progressive hiding of undiscovered information.
 */
function buildMissionCandidateSnapshot(params: {
  scored: ScoredWorldCandidate;
  criteria: ScoutingMissionCriteria;
  scout: Scout;
  missionId: string;
  stage: ObserverStage;
  step: number;
  season: number;
  round: number;
  discoveredStep: number;
  discoveredRound: number;
  discoveredSeason: number;
  previous?: ScoutingMissionCandidate;
}): ScoutingMissionCandidate {
  const { scored, criteria, scout, missionId, stage, step } = params;
  const { player } = scored;

  const specialtyBonus =
    criteria.region !== 'TODAS' && scout.specialtyRegion === criteria.region ? 2 : 0;
  const effAbility = clamp(scout.judgingAbility + specialtyBonus, 1, 20);
  const effPotential = clamp(scout.judgingPotential + specialtyBonus, 1, 20);

  // Progressive reliability increases strictly with step/stage
  const rawReliability =
    stage === 'inicial'
      ? 26 + effAbility * 0.9
      : stage === 'acompanhamento'
        ? 50 + effAbility * 1.1 + step * 3
        : 72 + effAbility * 0.9 + (criteria.depth === 'aprofundada' ? 6 : 0);

  const prevRel = params.previous?.reliability ?? 0;
  const maxCap = stage === 'inicial' ? 46 : stage === 'acompanhamento' ? 76 : 92;
  const reliability = clamp(Math.round(Math.max(rawReliability, prevRel + 5)), 24, maxCap);

  const stageAccDelta = stage === 'inicial' ? -5 : stage === 'acompanhamento' ? -2 : 1;
  const effectiveAccuracy = clamp(effAbility + stageAccDelta, 4, 20);

  const { ranges: fullRanges, uncertaintyTenScale } = estimateAttributesWithUncertainty(
    player,
    effectiveAccuracy,
    reliability,
    `mis_${missionId}_${player.id}_st${step}_${stage}`,
  );

  // Stage-gated attributes: 'inicial' only exposes 3 superficially observable attributes
  let estimatedAttributes: Partial<Record<AttributeKey, AttributeRange>>;
  if (stage === 'inicial') {
    estimatedAttributes = {};
    for (const k of getInitialObservableAttributeKeys(player.position)) {
      estimatedAttributes[k] = fullRanges[k];
    }
  } else {
    estimatedAttributes = { ...fullRanges };
  }

  const observedProfile: PlayingProfile | undefined =
    stage === 'inicial'
      ? undefined
      : stage === 'acompanhamento'
        ? inferPerceivedPlayingProfile(player.position, estimatedAttributes)
        : player.playingProfile;

  const potentialBand: PotentialBand | undefined =
    stage === 'inicial'
      ? undefined
      : estimatePotentialBand(
          player,
          effPotential,
          reliability,
          `mis_${missionId}_${player.id}_${stage}`,
        );

  // Contextual characteristics: revealed from 'acompanhamento' onward using ONLY estimated ranges
  const selectedIds = [
    ...criteria.physicalCharacteristics,
    ...criteria.technicalCharacteristics,
  ];
  const observedCharacteristics =
    stage === 'inicial'
      ? []
      : buildObservedCharacteristicsFromRanges(
          player.position,
          estimatedAttributes,
          observedProfile,
          selectedIds.length > 0 ? selectedIds : undefined,
        );

  // Strict hiding: personality, ambition & special traits only unlocked in 'completo' (deep mission final step)
  const discoveredTraits: PlayerSpecialTrait[] =
    stage === 'completo' ? [...player.specialTraits] : [];
  const discoveredPersonality: PersonalityArchetype | undefined =
    stage === 'completo' ? player.personality.archetype : undefined;
  const discoveredAmbition: PlayerAmbition | undefined =
    stage === 'completo' ? player.ambition : undefined;

  // Perceived compatibility range narrows with reliability
  const fitHalfWidth = Math.max(3, Math.round(uncertaintyTenScale * 8));
  const perceivedFitMin = clamp(scored.perceivedFitScore - fitHalfWidth, 35, 95);
  const perceivedFitMax = clamp(scored.perceivedFitScore + fitHalfWidth, perceivedFitMin + 4, 99);
  const fitMid = (perceivedFitMin + perceivedFitMax) / 2;

  const fitLabel: ScoutingMissionCandidate['fitLabel'] =
    stage === 'inicial'
      ? 'Observação Inicial'
      : fitMid >= 80
        ? 'Alvo Prioritário'
        : fitMid >= 71
          ? 'Alto Encaixe'
          : 'Compatível';

  const isExceptionalFind =
    stage !== 'inicial' &&
    scored.isTrueExceptional &&
    (potentialBand === 'Diferenciado' || potentialBand === 'Talento Raro' || fitMid >= 82);

  let scoutNote: string;
  if (stage === 'inicial') {
    scoutNote = `Identificado na triagem inicial (${criteria.position}, ${player.age} anos). Primeiras impressões indicam compatibilidade preliminar de ${perceivedFitMin}–${perceivedFitMax}%. Necessita continuidade para mapear atributos e perfil.`;
  } else if (stage === 'acompanhamento') {
    const topChar = observedCharacteristics[0];
    const charNote = topChar
      ? `Destaque estimado em ${topChar.label} (${formatAttributeRange(topChar.min, topChar.max)}).`
      : 'Atributos estimados dentro dos critérios buscados.';
    scoutNote = `${charNote} Perfil aparente: ${observedProfile ?? 'em confirmação'}. Teto estimado: ${potentialBand ?? 'em apuração'}. Personalidade e ambição ainda requerem observação aprofundada.`;
  } else {
    scoutNote = `Relatório aprofundado concluído (confiabilidade ${reliability}%). Perfil ${observedProfile}, personalidade ${discoveredPersonality} e objetivo "${discoveredAmbition}". Encaixe estimado ${perceivedFitMin}–${perceivedFitMax}%.`;
  }

  return {
    playerId: player.id,
    discoveredStep: params.discoveredStep,
    discoveredRound: params.discoveredRound,
    discoveredSeason: params.discoveredSeason,
    stage,
    reliability,
    uncertaintyTenScale,
    perceivedFitMin,
    perceivedFitMax,
    fitLabel,
    isExceptionalFind,
    estimatedAttributes,
    observedCharacteristics,
    observedProfile,
    potentialBand,
    discoveredTraits,
    discoveredPersonality,
    discoveredAmbition,
    scoutNote,
    originTag: scored.originTag,
  };
}

function getMissionStageForStep(
  depth: ScoutingMissionDepth,
  step: number,
  totalSteps: number,
): ObserverStage {
  if (step <= 1) return 'inicial';
  if (depth === 'superficial') {
    return step >= totalSteps ? 'acompanhamento' : 'inicial';
  }
  if (depth === 'padrao') {
    return 'acompanhamento';
  }
  // depth === 'aprofundada'
  return step >= totalSteps ? 'completo' : 'acompanhamento';
}

export function createScoutingMission(
  state: GameState,
  params: {
    scoutId: string;
    criteria: ScoutingMissionCriteria;
    objective?: string;
  },
): { state: GameState; ok: boolean; message: string; mission?: ScoutingMission } {
  const scout = state.scouts.find((s) => s.id === params.scoutId && s.hired);
  if (!scout) {
    return {
      state,
      ok: false,
      message: 'Selecione um olheiro contratado para iniciar a missão de observação.',
    };
  }

  const existingMissions = state.scoutingMissions ?? [];
  const activeForScout = existingMissions.find(
    (m) => m.scoutId === scout.id && m.status === 'ativa',
  );
  if (activeForScout) {
    return {
      state,
      ok: false,
      message: `${scout.name} já está em uma missão ativa. Altere ou cancele a missão atual antes de iniciar outra.`,
    };
  }

  const cleanCriteria = sanitizeMissionCriteriaForPosition(
    params.criteria.position,
    params.criteria,
  );
  const pool = getEligibleWorldPoolForCriteria(state, cleanCriteria);
  const { estimatedTotalRounds, totalSteps, effectiveScoutQuality } =
    calculateMissionDuration({
      criteria: cleanCriteria,
      scout,
      poolSize: pool.length,
    });
  const { expectedCompletionSeason, expectedCompletionRound } = computeExpectedCompletion(
    state.season,
    state.currentRound,
    estimatedTotalRounds,
    state.totalRounds,
  );

  const objective =
    params.objective && params.objective.trim().length > 0
      ? params.objective.trim()
      : buildMissionObjectiveLabel(cleanCriteria);

  const missionId = `mis_${state.season}_${state.currentRound}_${scout.id}_${existingMissions.length + 1}`;

  const mission: ScoutingMission = {
    id: missionId,
    scoutId: scout.id,
    scoutName: scout.name,
    scoutQuality: effectiveScoutQuality,
    objective,
    criteria: cleanCriteria,
    status: 'ativa',
    startSeason: state.season,
    startRound: state.currentRound,
    estimatedTotalRounds,
    roundsElapsed: 0,
    expectedCompletionSeason,
    expectedCompletionRound,
    progress: 0,
    totalSteps,
    completedSteps: 0,
    evaluatedPlayersCount: 0,
    partialReports: [],
    results: [],
    summaryNote: `${scout.name} iniciou a observação em campo. Primeira entrega parcial prevista após o avanço das rodadas.`,
    lastUpdatedSeason: state.season,
    lastUpdatedRound: state.currentRound,
    version: 1,
  };

  // Sync scout's assignedRegion visually if a specific region was chosen
  const nextScouts = state.scouts.map((s) =>
    s.id === scout.id
      ? {
          ...s,
          assignedRegion:
            cleanCriteria.region === 'TODAS' ? s.specialtyRegion : cleanCriteria.region,
          missionProgress: 0,
        }
      : s,
  );

  return {
    state: {
      ...state,
      scouts: nextScouts,
      scoutingMissions: [mission, ...existingMissions],
    },
    ok: true,
    message: `Missão iniciada com ${scout.name}. Previsão de conclusão: Rodada ${expectedCompletionRound} (${estimatedTotalRounds} rodadas).`,
    mission,
  };
}

export function updateScoutingMission(
  state: GameState,
  missionId: string,
  patch: {
    scoutId?: string;
    criteria?: ScoutingMissionCriteria;
    objective?: string;
  },
): { state: GameState; ok: boolean; message: string; mission?: ScoutingMission } {
  const existingMissions = state.scoutingMissions ?? [];
  const target = existingMissions.find((m) => m.id === missionId);
  if (!target) {
    return { state, ok: false, message: 'Missão de observação não encontrada.' };
  }
  if (target.status !== 'ativa') {
    return {
      state,
      ok: false,
      message: 'Apenas missões ativas podem ser alteradas.',
    };
  }

  const nextScoutId = patch.scoutId ?? target.scoutId;
  const scout = state.scouts.find((s) => s.id === nextScoutId && s.hired);
  if (!scout) {
    return { state, ok: false, message: 'Olheiro selecionado não está contratado.' };
  }

  if (nextScoutId !== target.scoutId) {
    const busy = existingMissions.find(
      (m) => m.id !== missionId && m.scoutId === nextScoutId && m.status === 'ativa',
    );
    if (busy) {
      return {
        state,
        ok: false,
        message: `${scout.name} já está alocado em outra missão ativa.`,
      };
    }
  }

  const rawCriteria = patch.criteria ?? target.criteria;
  const cleanCriteria = sanitizeMissionCriteriaForPosition(rawCriteria.position, rawCriteria);

  const coreChanged =
    cleanCriteria.position !== target.criteria.position ||
    cleanCriteria.region !== target.criteria.region ||
    cleanCriteria.minAge !== target.criteria.minAge ||
    cleanCriteria.maxAge !== target.criteria.maxAge ||
    cleanCriteria.tacticalProfile !== target.criteria.tacticalProfile ||
    JSON.stringify(cleanCriteria.technicalCharacteristics) !==
      JSON.stringify(target.criteria.technicalCharacteristics) ||
    JSON.stringify(cleanCriteria.physicalCharacteristics) !==
      JSON.stringify(target.criteria.physicalCharacteristics);

  const pool = getEligibleWorldPoolForCriteria(state, cleanCriteria);
  const { estimatedTotalRounds, totalSteps, effectiveScoutQuality } =
    calculateMissionDuration({
      criteria: cleanCriteria,
      scout,
      poolSize: pool.length,
    });

  const nextRoundsElapsed = coreChanged ? 0 : Math.min(target.roundsElapsed, estimatedTotalRounds - 1);
  const remainingRounds = Math.max(1, estimatedTotalRounds - nextRoundsElapsed);
  const { expectedCompletionSeason, expectedCompletionRound } = computeExpectedCompletion(
    state.season,
    state.currentRound,
    remainingRounds,
    state.totalRounds,
  );

  const objective =
    patch.objective && patch.objective.trim().length > 0
      ? patch.objective.trim()
      : buildMissionObjectiveLabel(cleanCriteria);

  const nextProgress = coreChanged
    ? 0
    : clamp(Math.round((nextRoundsElapsed / estimatedTotalRounds) * 100), 0, 95);

  const updatedMission: ScoutingMission = {
    ...target,
    scoutId: scout.id,
    scoutName: scout.name,
    scoutQuality: effectiveScoutQuality,
    objective,
    criteria: cleanCriteria,
    startSeason: coreChanged ? state.season : target.startSeason,
    startRound: coreChanged ? state.currentRound : target.startRound,
    estimatedTotalRounds,
    roundsElapsed: nextRoundsElapsed,
    expectedCompletionSeason,
    expectedCompletionRound,
    progress: nextProgress,
    totalSteps,
    completedSteps: coreChanged ? 0 : Math.min(target.completedSteps, totalSteps - 1),
    evaluatedPlayersCount: coreChanged ? 0 : target.evaluatedPlayersCount,
    results: coreChanged ? [] : target.results,
    partialReports: coreChanged
      ? [
          ...target.partialReports,
          {
            step: target.partialReports.length + 1,
            season: state.season,
            round: state.currentRound,
            stage: 'inicial',
            reliability: 0,
            playersEvaluatedSoFar: 0,
            newCandidateIds: [],
            summary: `Escopo da missão redefinido para: ${objective}. Nova varredura iniciada do zero.`,
          },
        ]
      : target.partialReports,
    summaryNote: coreChanged
      ? `Critérios atualizados. ${scout.name} reiniciou a busca para o novo perfil (${estimatedTotalRounds} rodadas estimadas).`
      : `Missão ajustada (${cleanCriteria.depth}). Nova previsão: Rodada ${expectedCompletionRound}.`,
    lastUpdatedSeason: state.season,
    lastUpdatedRound: state.currentRound,
    version: target.version + 1,
  };

  const nextScouts = state.scouts.map((s) =>
    s.id === scout.id
      ? {
          ...s,
          assignedRegion:
            cleanCriteria.region === 'TODAS' ? s.specialtyRegion : cleanCriteria.region,
          missionProgress: nextProgress,
        }
      : s,
  );

  return {
    state: {
      ...state,
      scouts: nextScouts,
      scoutingMissions: existingMissions.map((m) => (m.id === missionId ? updatedMission : m)),
    },
    ok: true,
    message: `Missão atualizada. Nova previsão de conclusão: Rodada ${expectedCompletionRound}.`,
    mission: updatedMission,
  };
}

export function cancelScoutingMission(
  state: GameState,
  missionId: string,
): { state: GameState; ok: boolean; message: string } {
  const existingMissions = state.scoutingMissions ?? [];
  const target = existingMissions.find((m) => m.id === missionId);
  if (!target) {
    return { state, ok: false, message: 'Missão de observação não encontrada.' };
  }
  if (target.status !== 'ativa') {
    return { state, ok: false, message: 'Esta missão não está mais ativa.' };
  }

  const nextMissions = existingMissions.map((m) =>
    m.id === missionId
      ? {
          ...m,
          status: 'cancelada' as const,
          summaryNote: `Missão cancelada na Rodada ${state.currentRound} (${m.results.length} candidato(s) preservados dos relatórios parciais).`,
          lastUpdatedSeason: state.season,
          lastUpdatedRound: state.currentRound,
        }
      : m,
  );

  return {
    state: {
      ...state,
      scoutingMissions: nextMissions,
    },
    ok: true,
    message: `Missão de ${target.scoutName} cancelada. Olheiro liberado para novas designações.`,
  };
}

/**
 * Advances all active ScoutingMissions by 1 game round.
 * Emits partial reports step-by-step, progressively unveils and refines compatible
 * real-world candidates, and marks missions complete once estimatedTotalRounds elapse.
 */
export function advanceScoutingMissionsRound(state: GameState): GameState {
  const missions = state.scoutingMissions ?? [];
  if (missions.length === 0) return state;

  const activeScoutProgressMap = new Map<string, number>();

  const nextMissions = missions.map((mission) => {
    if (mission.status !== 'ativa') return mission;

    const scout = state.scouts.find((s) => s.id === mission.scoutId);
    if (!scout || !scout.hired) {
      return {
        ...mission,
        status: 'cancelada' as const,
        summaryNote: 'Missão encerrada porque o olheiro não integra mais o quadro do clube.',
      };
    }

    const roundsElapsed = mission.roundsElapsed + 1;
    const isComplete = roundsElapsed >= mission.estimatedTotalRounds;
    const progress = isComplete
      ? 100
      : clamp(Math.round((roundsElapsed / mission.estimatedTotalRounds) * 100), 5, 95);

    activeScoutProgressMap.set(scout.id, progress);

    const targetStep = isComplete
      ? mission.totalSteps
      : Math.min(
          mission.totalSteps - 1,
          Math.floor((roundsElapsed / mission.estimatedTotalRounds) * mission.totalSteps),
        );

    const evaluation = evaluateWorldCandidatesForMission({
      state,
      criteria: mission.criteria,
      scout,
      missionSeed: `${mission.id}_v${mission.version}`,
    });

    const evaluatedSoFar = isComplete
      ? evaluation.screenedCount
      : Math.max(
          mission.evaluatedPlayersCount,
          Math.round((evaluation.screenedCount * progress) / 100),
        );

    // If no new step boundary crossed yet, update elapsed/progress only
    if (targetStep <= mission.completedSteps && !isComplete) {
      const remaining = Math.max(1, mission.estimatedTotalRounds - roundsElapsed);
      const nextEta = computeExpectedCompletion(
        state.season,
        state.currentRound,
        remaining,
        state.totalRounds,
      );
      return {
        ...mission,
        roundsElapsed,
        progress,
        evaluatedPlayersCount: evaluatedSoFar,
        expectedCompletionSeason: nextEta.expectedCompletionSeason,
        expectedCompletionRound: nextEta.expectedCompletionRound,
        lastUpdatedSeason: state.season,
        lastUpdatedRound: state.currentRound,
      };
    }

    const stepNow = Math.max(mission.completedSteps + 1, targetStep);
    const stageNow = getMissionStageForStep(mission.criteria.depth, stepNow, mission.totalSteps);

    // Progressively reveal fraction of discovered candidates across steps
    const revealFraction = isComplete
      ? 1
      : clamp(stepNow / mission.totalSteps, 0.35, 0.85);
    const targetCandidateCount =
      evaluation.rankedCandidates.length === 0
        ? 0
        : isComplete
          ? evaluation.rankedCandidates.length
          : Math.max(1, Math.ceil(evaluation.rankedCandidates.length * revealFraction));

    const prevMap = new Map(mission.results.map((c) => [c.playerId, c]));
    const newCandidateIds: string[] = [];
    const nextResults: ScoutingMissionCandidate[] = [];

    for (const scored of evaluation.rankedCandidates.slice(0, targetCandidateCount)) {
      const prev = prevMap.get(scored.player.id);
      if (!prev) {
        newCandidateIds.push(scored.player.id);
      }
      nextResults.push(
        buildMissionCandidateSnapshot({
          scored,
          criteria: mission.criteria,
          scout,
          missionId: mission.id,
          stage: stageNow,
          step: stepNow,
          season: state.season,
          round: state.currentRound,
          discoveredStep: prev?.discoveredStep ?? stepNow,
          discoveredRound: prev?.discoveredRound ?? state.currentRound,
          discoveredSeason: prev?.discoveredSeason ?? state.season,
          previous: prev,
        }),
      );
    }

    const avgReliability =
      nextResults.length > 0
        ? Math.round(
            nextResults.reduce((acc, c) => acc + c.reliability, 0) / nextResults.length,
          )
        : clamp(Math.round(32 + (stepNow / mission.totalSteps) * 52), 30, 88);

    const stepLabel =
      stageNow === 'inicial'
        ? 'Etapa inicial (triagem)'
        : stageNow === 'acompanhamento'
          ? 'Etapa de acompanhamento'
          : 'Relatório aprofundado final';

    let partialSummary: string;
    if (nextResults.length === 0) {
      partialSummary = isComplete
        ? `${stepLabel}: ${evaluatedSoFar} jogador(es) analisados, mas nenhum atendeu satisfatoriamente aos critérios exigidos.`
        : `${stepLabel}: ${evaluatedSoFar} jogador(es) avaliados até agora — ainda sem candidato compatível encontrado.`;
    } else if (newCandidateIds.length > 0) {
      const names = newCandidateIds
        .slice(0, 2)
        .map((id) => state.players[id]?.name ?? 'Atleta')
        .join(', ');
      const extra = newCandidateIds.length > 2 ? ` e +${newCandidateIds.length - 2}` : '';
      partialSummary = `${stepLabel}: ${newCandidateIds.length} novo(s) nome(s) compatíveis identificados (${names}${extra}). Confiabilidade atual: ${avgReliability}%.`;
    } else {
      partialSummary = `${stepLabel}: observação refinada de ${nextResults.length} candidato(s) já mapeados. Confiabilidade elevada para ${avgReliability}%.`;
    }

    const newPartial: ScoutingMissionPartialReport = {
      step: stepNow,
      season: state.season,
      round: state.currentRound,
      stage: stageNow,
      reliability: avgReliability,
      playersEvaluatedSoFar: evaluatedSoFar,
      newCandidateIds,
      summary: partialSummary,
    };

    let summaryNote = partialSummary;
    if (isComplete) {
      if (evaluation.outcomeType === 'nenhum') {
        summaryNote = `Missão concluída (${evaluatedSoFar} avaliados): nenhum jogador no mercado atendeu aos critérios solicitados. Considere flexibilizar idade, região ou características.`;
      } else if (evaluation.outcomeType === 'talento_excepcional') {
        summaryNote = `Missão concluída (${nextResults.length} candidatos): destaque para ao menos um talento excepcional alinhado ao perfil pedido.`;
      } else if (evaluation.outcomeType === 'poucos') {
        summaryNote = `Missão concluída: mercado restrito — apenas ${nextResults.length} jogador(es) realmente compatíveis com o perfil solicitado.`;
      } else {
        summaryNote = `Missão concluída: ${nextResults.length} candidatos compatíveis mapeados com estimativas progressivas prontas para triagem.`;
      }
    }

    const remaining = Math.max(0, mission.estimatedTotalRounds - roundsElapsed);
    const nextEta = isComplete
      ? {
          expectedCompletionSeason: state.season,
          expectedCompletionRound: state.currentRound,
        }
      : computeExpectedCompletion(
          state.season,
          state.currentRound,
          remaining,
          state.totalRounds,
        );

    return {
      ...mission,
      status: isComplete ? ('concluida' as const) : ('ativa' as const),
      roundsElapsed,
      progress,
      completedSteps: stepNow,
      evaluatedPlayersCount: evaluatedSoFar,
      expectedCompletionSeason: nextEta.expectedCompletionSeason,
      expectedCompletionRound: nextEta.expectedCompletionRound,
      outcomeType: isComplete ? evaluation.outcomeType : mission.outcomeType,
      partialReports: [...mission.partialReports, newPartial],
      results: nextResults,
      summaryNote,
      lastUpdatedSeason: state.season,
      lastUpdatedRound: state.currentRound,
    };
  });

  const nextScouts = state.scouts.map((s) => {
    const p = activeScoutProgressMap.get(s.id);
    if (p === undefined) return s;
    return { ...s, missionProgress: p };
  });

  return {
    ...state,
    scouts: nextScouts,
    scoutingMissions: nextMissions,
  };
}

/**
 * Ensures older saves (pre-scoutingMissions and legacy observerReports) load cleanly
 * without losing historical reports or breaking types.
 */
export function migrateScoutingState(state: GameState): GameState {
  const existingMissions = Array.isArray(state.scoutingMissions)
    ? state.scoutingMissions.map((m) => ({
        ...m,
        criteria: sanitizeMissionCriteriaForPosition(m.criteria.position, m.criteria),
        partialReports: Array.isArray(m.partialReports) ? m.partialReports : [],
        results: Array.isArray(m.results) ? m.results : [],
        version: m.version ?? 1,
      }))
    : [];

  const migratedObserverReports: Record<string, ObserverReport> = {};
  for (const [pid, rep] of Object.entries(state.observerReports || {})) {
    migratedObserverReports[pid] = {
      ...rep,
      discoveredTraits: Array.isArray(rep.discoveredTraits) ? rep.discoveredTraits : [],
      fieldStrengths: Array.isArray(rep.fieldStrengths) ? rep.fieldStrengths : [],
      fieldLimitations: Array.isArray(rep.fieldLimitations) ? rep.fieldLimitations : [],
      refinedAttributes: rep.refinedAttributes ?? {},
    };
  }

  return {
    ...state,
    scoutingMissions: existingMissions,
    observerReports: migratedObserverReports,
    observedPlayerIds: Array.isArray(state.observedPlayerIds) ? state.observedPlayerIds : [],
    scoutReports: Array.isArray(state.scoutReports) ? state.scoutReports : [],
  };
}

// ============================================================================
// SPORTING DIRECTOR & UNIFIED VISIBILITY LAYER
// ============================================================================

/**
 * Evaluates tactical compatibility between a player's PlayingProfile and club tactics + coach style.
 */
function computeTacticalCompatibility(
  profile: PlayingProfile,
  club: Club,
  coachStyle: string,
): number {
  let score = 68;
  const t = club.tactics;

  if (t.passingStyle === 'curto') {
    if (
      profile === 'Zagueiro Construtor' ||
      profile === 'Volante Construtor' ||
      profile === 'Armador' ||
      profile === 'Goleiro Líbero' ||
      profile === 'Atacante Móvel'
    ) {
      score += 18;
    } else if (profile === 'Zagueiro Destruidor' || profile === 'Centroavante de Referência') {
      score -= 10;
    }
  } else if (t.passingStyle === 'direto') {
    if (
      profile === 'Centroavante de Referência' ||
      profile === 'Ponta Velocista' ||
      profile === 'Finalizador' ||
      profile === 'Zagueiro Destruidor'
    ) {
      score += 16;
    } else if (profile === 'Volante Construtor' || profile === 'Armador') {
      score -= 8;
    }
  }

  if (t.pressing === 'gegenpress' || t.mentality === 'pressao_total') {
    if (
      profile === 'Box-to-Box' ||
      profile === 'Zagueiro de Antecipação' ||
      profile === 'Ponta Velocista'
    ) {
      score += 12;
    } else if (profile === 'Centroavante de Referência' || profile === 'Lateral Defensivo') {
      score -= 8;
    }
  } else if (t.mentality === 'defensiva' || t.defensiveLine === 'baixa') {
    if (
      profile === 'Zagueiro Destruidor' ||
      profile === 'Volante Marcador' ||
      profile === 'Lateral Defensivo' ||
      profile === 'Goleiro Clássico'
    ) {
      score += 15;
    } else if (profile === 'Lateral Ofensivo' || profile === 'Goleiro Líbero') {
      score -= 10;
    }
  }

  if (coachStyle === 'Posse & Base') {
    if (
      profile === 'Zagueiro Construtor' ||
      profile === 'Armador' ||
      profile === 'Volante Construtor'
    ) {
      score += 8;
    }
  } else if (coachStyle === 'Defesa Sólida') {
    if (
      profile === 'Zagueiro Destruidor' ||
      profile === 'Volante Marcador' ||
      profile === 'Lateral Defensivo'
    ) {
      score += 8;
    }
  } else if (coachStyle === 'Ofensivo') {
    if (
      profile === 'Lateral Ofensivo' ||
      profile === 'Ponta Driblador' ||
      profile === 'Finalizador'
    ) {
      score += 8;
    }
  }

  return clamp(Math.round(score), 32, 96);
}

/**
 * Finds the highest-reliability mission candidate entry for a given player (if any).
 */
export function getBestMissionCandidateForPlayer(
  state: GameState,
  playerId: string,
): ScoutingMissionCandidate | undefined {
  let best: ScoutingMissionCandidate | undefined;
  for (const mission of state.scoutingMissions ?? []) {
    for (const c of mission.results) {
      if (c.playerId !== playerId) continue;
      if (!best || c.reliability > best.reliability) {
        best = c;
      }
    }
  }
  return best;
}

/**
 * Sporting Director's independent analysis of a target player.
 * Evaluates squad needs, tactical fit, financials, age, and personality,
 * and can explicitly disagree with Scout opinions.
 * Respects discovery visibility: never leaks undiscovered personality/ambition/traits
 * of external players in UI text before observation uncovers them.
 */
export function evaluatePlayerBySportingDirector(
  state: GameState,
  player: Player,
): SportingDirectorAssessment {
  const club = state.clubs[state.userClubId];
  const director = state.owner.sportingDirector;
  const coachStyle = state.owner.coach.style;
  const isOwnClub = player.clubId === club.id;
  const vis = getPlayerVisibilityAssessment(state, player);

  const squad = Object.values(state.players).filter(
    (p) => p.clubId === club.id && isSeniorSquadPlayer(p),
  );
  const samePosPlayers = squad.filter(
    (p) => p.position === player.position || p.secondaryPositions?.includes(player.position),
  );
  const naturalSamePos = squad.filter((p) => p.position === player.position);
  const avgSquadPosLevel =
    naturalSamePos.length > 0
      ? naturalSamePos.reduce((s, p) => s + p.overall, 0) / naturalSamePos.length
      : 60;
  const oldestAtPos = naturalSamePos.reduce((m, p) => Math.max(m, p.age), 0);

  const minDepthNeeded =
    player.position === 'ZAG'
      ? 4
      : player.position === 'GOL' || player.position === 'MC' || player.position === 'ATA'
        ? 2
        : 2;

  let squadNeedLevel: SportingDirectorAssessment['squadNeedLevel'] = 'Elenco Coberto';
  if (
    naturalSamePos.length < minDepthNeeded ||
    (naturalSamePos.length === minDepthNeeded && oldestAtPos >= 32)
  ) {
    squadNeedLevel = 'Prioridade Alta';
  } else if (player.overall >= avgSquadPosLevel + 3 || samePosPlayers.length <= minDepthNeeded) {
    squadNeedLevel = 'Carência Moderada';
  }

  const effectiveProfile = vis.observedProfile ?? player.playingProfile;
  const tacticalFitScore = computeTacticalCompatibility(effectiveProfile, club, coachStyle);
  const tacticalFitLabel: SportingDirectorAssessment['tacticalFitLabel'] =
    tacticalFitScore >= 82
      ? 'Encaixe Ideal'
      : tacticalFitScore >= 68
        ? 'Compatível'
        : tacticalFitScore >= 54
          ? 'Adaptação Necessária'
          : 'Fora do Modelo';

  // Financial & contract assessment
  const budgetRatio = club.transferBudget > 0 ? player.marketValue / club.transferBudget : 99;
  const currentWages = squad.reduce((s, p) => s + p.wage, 0);
  const wageHeadroom = club.wageBudget - currentWages;
  const feeIsHigh = budgetRatio > 0.72;
  const wageIsTight = player.wage > Math.max(15_000, wageHeadroom * 0.85);

  let financialVerdict = 'Operação viável dentro do teto orçamentário do clube.';
  if (player.clubId === null) {
    financialVerdict = 'Oportunidade livre/base de mercado com baixo risco patrimonial.';
  } else if (feeIsHigh && wageIsTight) {
    financialVerdict = 'Custo de aquisição e pedida salarial pressionam fortemente o fluxo de caixa.';
  } else if (feeIsHigh) {
    financialVerdict = 'Valor de mercado consome grande fatia do orçamento de transferências.';
  } else if (wageIsTight) {
    financialVerdict = 'Passe acessível, mas salário exige reequilíbrio da folha.';
  } else if (
    player.age <= 22 &&
    (vis.potentialBand === 'Alto Potencial' ||
      vis.potentialBand === 'Diferenciado' ||
      vis.potentialBand === 'Talento Raro')
  ) {
    financialVerdict = 'Excelente margem de revenda futura e valorização patrimonial.';
  }

  // Personality & dressing room evaluation — respects progressive discovery for external players
  const knownTraits = isOwnClub ? player.specialTraits : vis.knownTraits;
  const hasKnownPersonality = isOwnClub || Boolean(vis.knownPersonality);

  const hasRiskTrait =
    knownTraits.includes('Temperamental') ||
    knownTraits.includes('Treme em grandes jogos') ||
    knownTraits.includes('Inconsistente');
  const hasAnchorTrait =
    knownTraits.includes('Líder nato') ||
    knownTraits.includes('Profissional exemplar') ||
    knownTraits.includes('Leal ao clube');

  let personalityNote =
    'Perfil comportamental e ambição ainda não apurados — acione o Observador até o dossiê completo.';
  if (hasKnownPersonality) {
    const archetypeLabel = (isOwnClub ? player.personality.archetype : vis.knownPersonality) ?? '';
    const ambitionLabel = isOwnClub ? player.ambition : vis.knownAmbition;
    personalityNote = ambitionLabel
      ? `Perfil emocional ${archetypeLabel.toLowerCase()}; objetivo atual: "${ambitionLabel}".`
      : `Perfil emocional observado: ${archetypeLabel.toLowerCase()}.`;
    if (hasRiskTrait) {
      personalityNote = `Alerta comportamental (${knownTraits.filter((t) => t === 'Temperamental' || t === 'Treme em grandes jogos' || t === 'Inconsistente').join(', ')}): exige gestão firme de vestiário.`;
    } else if (hasAnchorTrait) {
      personalityNote = `Perfil confiável (${knownTraits.filter((t) => t === 'Líder nato' || t === 'Profissional exemplar' || t === 'Leal ao clube').join(', ')}), agrega maturidade ao projeto.`;
    }
  } else if (hasRiskTrait) {
    personalityNote = `Indício comportamental (${knownTraits.filter((t) => t === 'Temperamental' || t === 'Treme em grandes jogos' || t === 'Inconsistente').join(', ')}) exige aprofundamento do Observador.`;
  }

  // Director's independent composite score
  let directorScore = 54;
  directorScore += (tacticalFitScore - 65) * 0.52;
  directorScore +=
    squadNeedLevel === 'Prioridade Alta' ? 16 : squadNeedLevel === 'Carência Moderada' ? 7 : -9;
  directorScore += clamp((player.overall - avgSquadPosLevel) * 1.4, -14, 18);
  if (feeIsHigh) directorScore -= 14;
  if (wageIsTight) directorScore -= 8;
  if (player.age >= 32) directorScore -= 10;
  else if (player.age <= 22) directorScore += 6;
  // Internal risk still factored if known or obvious reputation risk
  const underlyingRisk =
    hasRiskTrait ||
    player.specialTraits.includes('Temperamental') ||
    player.specialTraits.includes('Treme em grandes jogos');
  if (underlyingRisk) directorScore -= 8;
  if (hasAnchorTrait) directorScore += 6;

  const verdict: DirectorVerdict =
    directorScore >= 76
      ? 'Recomenda Forte'
      : directorScore >= 62
        ? 'Recomenda com Ressalvas'
        : directorScore >= 48
          ? 'Monitorar'
          : 'Desaconselha';

  // Compare explicitly against scout reports to model realistic internal debate
  const scoutReport = state.scoutReports.find((r) => r.playerId === player.id);
  let agreesWithScouts = true;
  let disagreementReason: string | undefined;

  if (scoutReport) {
    const scoutEnthusiastic = scoutReport.grade === 'A+' || scoutReport.grade === 'A';
    const scoutCool = scoutReport.grade === 'B' || scoutReport.grade === 'C';

    if (scoutEnthusiastic && (verdict === 'Desaconselha' || verdict === 'Monitorar')) {
      agreesWithScouts = false;
      const reasons: string[] = [];
      if (tacticalFitScore < 62) {
        reasons.push(
          vis.observedProfile
            ? `o perfil "${vis.observedProfile}" foge do modelo de jogo atual`
            : 'o encaixe tático estimado foge do modelo de jogo atual',
        );
      }
      if (feeIsHigh || wageIsTight) {
        reasons.push('o pacote financeiro compromete o equilíbrio do clube');
      }
      if (squadNeedLevel === 'Elenco Coberto') {
        reasons.push(`a posição ${player.position} já está bem servida no elenco`);
      }
      if (hasRiskTrait) {
        reasons.push('o perfil comportamental traz risco ao vestiário');
      }
      disagreementReason = `Diverge do olheiro (${scoutReport.grade}): apesar do talento técnico apontado, ${reasons.slice(0, 2).join(' e ') || 'o custo-benefício não justifica a operação agora'}.`;
    } else if (scoutCool && verdict === 'Recomenda Forte') {
      agreesWithScouts = false;
      disagreementReason = `Diverge do olheiro (${scoutReport.grade}): o relatório subestima o impacto prático — entrega encaixe tático imediato para uma carência real do elenco.`;
    }
  }

  const recommendedMaxFee = Math.max(
    100_000,
    Math.round(
      (player.marketValue *
        (verdict === 'Recomenda Forte'
          ? 1.08
          : verdict === 'Recomenda com Ressalvas'
            ? 0.94
            : 0.78)) /
        50_000,
    ) * 50_000,
  );

  const profileSummaryPart = vis.observedProfile
    ? `como ${vis.observedProfile}`
    : 'na função';
  const summary = `${squadNeedLevel} para ${player.position}. ${tacticalFitLabel} (${tacticalFitScore}%) ${profileSummaryPart} no esquema ${club.tactics.formation}. ${financialVerdict}`;

  return {
    playerId: player.id,
    directorName: director.name,
    verdict,
    tacticalFitScore,
    tacticalFitLabel,
    squadNeedLevel,
    financialVerdict,
    personalityNote,
    agreesWithScouts,
    disagreementReason,
    summary,
    recommendedMaxFee,
  };
}

/**
 * Generates top squad needs and sporting director recommendations across the market.
 */
export function getSportingDirectorSquadNeeds(state: GameState): Array<{
  position: Position;
  severity: 'Prioridade Alta' | 'Carência Moderada';
  reason: string;
}> {
  const club = state.clubs[state.userClubId];
  const squad = Object.values(state.players).filter(
    (p) => p.clubId === club.id && isSeniorSquadPlayer(p),
  );
  const targets: Array<{ pos: Position; minCount: number }> = [
    { pos: 'GOL', minCount: 2 },
    { pos: 'ZAG', minCount: 4 },
    { pos: 'LD', minCount: 2 },
    { pos: 'LE', minCount: 2 },
    { pos: 'VOL', minCount: 2 },
    { pos: 'MC', minCount: 2 },
    { pos: 'MEI', minCount: 1 },
    { pos: 'PD', minCount: 1 },
    { pos: 'PE', minCount: 1 },
    { pos: 'ATA', minCount: 2 },
  ];

  const needs: Array<{
    position: Position;
    severity: 'Prioridade Alta' | 'Carência Moderada';
    reason: string;
  }> = [];

  for (const t of targets) {
    const group = squad.filter((p) => p.position === t.pos);
    const avgAge = group.length > 0 ? group.reduce((s, p) => s + p.age, 0) / group.length : 0;
    if (group.length < t.minCount) {
      needs.push({
        position: t.pos,
        severity: 'Prioridade Alta',
        reason: `Apenas ${group.length} opção natural para ${t.pos} (mínimo recomendado: ${t.minCount}).`,
      });
    } else if (avgAge >= 30.5) {
      needs.push({
        position: t.pos,
        severity: 'Carência Moderada',
        reason: `Setor envelhecido (média ${avgAge.toFixed(1).replace('.', ',')} anos) — precisa de renovação.`,
      });
    }
  }

  return needs.slice(0, 5);
}

export interface PlayerVisibilityAssessment {
  isOwnClub: boolean;
  scoutReport?: ScoutReport;
  observerReport?: ObserverReport;
  missionCandidate?: ScoutingMissionCandidate;
  hasAnyIntel: boolean;
  knowledgeLevel: number; // 0-100
  observedProfile: PlayingProfile | null;
  potentialBand: PotentialBand | null;
  knownTraits: PlayerSpecialTrait[];
  knownPersonality: PersonalityArchetype | null;
  knownAmbition: PlayerAmbition | null;
  attributes: Record<
    AttributeKey,
    | { kind: 'exact'; value: number; text: string }
    | { kind: 'range'; min: number; max: number; text: string }
    | { kind: 'unknown'; text: string }
  >;
  highlightSummary: string;
}

/**
 * Unified information-hiding & multi-source merge layer used by PlayerDetailModal,
 * TransfersView, ScoutingView, and OverviewAndSquadView.
 * Guarantees no raw OVR/POT spreadsheet leaks or premature behavioral leaks for external players.
 */
export function getPlayerVisibilityAssessment(
  state: GameState,
  player: Player,
): PlayerVisibilityAssessment {
  const isOwnClub = player.clubId === state.userClubId;
  const scoutReport = state.scoutReports.find((r) => r.playerId === player.id);
  const observerReport = state.observerReports?.[player.id];
  const missionCandidate = getBestMissionCandidateForPlayer(state, player.id);

  const attributes = {} as PlayerVisibilityAssessment['attributes'];

  if (isOwnClub) {
    for (const key of ALL_ATTRIBUTE_KEYS) {
      attributes[key] = {
        kind: 'exact',
        value: player.attributes[key],
        text: formatTenScale(player.attributes[key]),
      };
    }
    const sorted = ALL_ATTRIBUTE_KEYS.filter((k) =>
      player.position === 'GOL' ? true : k !== 'goalkeeping',
    )
      .map((k) => ({ k, v: player.attributes[k] }))
      .sort((a, b) => b.v - a.v)
      .slice(0, 2);

    return {
      isOwnClub: true,
      scoutReport,
      observerReport,
      missionCandidate,
      hasAnyIntel: true,
      knowledgeLevel: 100,
      observedProfile: player.playingProfile,
      potentialBand: potentialToBand(player.potential, player.age),
      knownTraits: player.specialTraits,
      knownPersonality: player.personality.archetype,
      knownAmbition: player.ambition,
      attributes,
      highlightSummary: sorted
        .map((s) => `${ATTRIBUTE_LABELS_PT[s.k]} ${formatTenScale(s.v)}`)
        .join(' · '),
    };
  }

  const hasScout = Boolean(scoutReport);
  const hasObs = Boolean(observerReport);
  const hasMission = Boolean(missionCandidate);
  const hasAnyIntel = hasScout || hasObs || hasMission;

  if (!hasAnyIntel) {
    for (const key of ALL_ATTRIBUTE_KEYS) {
      attributes[key] = { kind: 'unknown', text: '?' };
    }
    return {
      isOwnClub: false,
      hasAnyIntel: false,
      knowledgeLevel: 0,
      observedProfile: null,
      potentialBand: null,
      knownTraits: [],
      knownPersonality: null,
      knownAmbition: null,
      attributes,
      highlightSummary: 'Sem relatório — acione olheiro ou observador',
    };
  }

  // Ensure legacy ScoutReports loaded from old saves still produce estimated ranges
  const scoutRanges =
    scoutReport?.estimatedAttributes ??
    (scoutReport
      ? estimateAttributesWithUncertainty(
          player,
          scoutReport.scoutAccuracy ?? 14,
          scoutReport.knowledge,
          `${scoutReport.scoutId}_${player.id}_legacy`,
        ).ranges
      : undefined);
  const obsRanges = observerReport?.refinedAttributes;
  const missionRanges = missionCandidate?.estimatedAttributes;

  for (const key of ALL_ATTRIBUTE_KEYS) {
    const sources: AttributeRange[] = [];
    if (scoutRanges?.[key]) sources.push(scoutRanges[key]);
    if (obsRanges?.[key]) sources.push(obsRanges[key]!);
    if (missionRanges?.[key]) sources.push(missionRanges[key]!);

    if (sources.length === 0) {
      attributes[key] = { kind: 'unknown', text: '?' };
    } else if (sources.length === 1) {
      const r = sources[0];
      attributes[key] = {
        kind: 'range',
        min: r.min,
        max: r.max,
        text: formatAttributeRange(r.min, r.max),
      };
    } else {
      const maxMin = Math.max(...sources.map((s) => s.min));
      const minMax = Math.min(...sources.map((s) => s.max));
      const lo =
        maxMin <= minMax
          ? maxMin
          : Math.round(sources.reduce((a, s) => a + s.min, 0) / sources.length);
      const hi =
        maxMin <= minMax
          ? minMax
          : Math.round(sources.reduce((a, s) => a + s.max, 0) / sources.length);
      const safeHi = Math.max(lo + 2, hi);
      attributes[key] = {
        kind: 'range',
        min: lo,
        max: safeHi,
        text: formatAttributeRange(lo, safeHi),
      };
    }
  }

  const traitSet = new Set<PlayerSpecialTrait>();
  for (const t of scoutReport?.discoveredTraits ?? []) traitSet.add(t);
  for (const t of observerReport?.discoveredTraits ?? []) traitSet.add(t);
  for (const t of missionCandidate?.discoveredTraits ?? []) traitSet.add(t);

  const knowledgeLevel = Math.max(
    scoutReport?.knowledge ?? 0,
    observerReport?.reliability ?? 0,
    missionCandidate?.reliability ?? 0,
  );

  // Never fall back to raw player.playingProfile or raw potentialToBand when undiscovered
  const observedProfile =
    observerReport?.observedProfile ??
    missionCandidate?.observedProfile ??
    scoutReport?.observedProfile ??
    null;

  const potentialBand =
    observerReport?.potentialBand ??
    missionCandidate?.potentialBand ??
    scoutReport?.potentialBand ??
    null;

  const knownPersonality =
    observerReport?.discoveredPersonality ??
    missionCandidate?.discoveredPersonality ??
    null;

  const knownAmbition =
    observerReport?.discoveredAmbition ??
    missionCandidate?.discoveredAmbition ??
    null;

  const highlights =
    observerReport?.fieldStrengths && observerReport.fieldStrengths.length > 0
      ? observerReport.fieldStrengths
      : scoutReport?.strengths && scoutReport.strengths.length > 0
        ? scoutReport.strengths
        : missionCandidate?.observedCharacteristics &&
            missionCandidate.observedCharacteristics.length > 0
          ? missionCandidate.observedCharacteristics
              .slice(0, 2)
              .map((c) => `${c.label} (${formatAttributeRange(c.min, c.max)})`)
          : [];

  return {
    isOwnClub: false,
    scoutReport,
    observerReport,
    missionCandidate,
    hasAnyIntel: true,
    knowledgeLevel,
    observedProfile,
    potentialBand,
    knownTraits: Array.from(traitSet),
    knownPersonality,
    knownAmbition,
    attributes,
    highlightSummary:
      highlights.length > 0
        ? highlights.join(' · ')
        : observedProfile
          ? `Perfil: ${observedProfile}`
          : 'Observação inicial em andamento',
  };
}
