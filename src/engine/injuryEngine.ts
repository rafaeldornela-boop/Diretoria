import {
  ActivePlayerInjury,
  Club,
  GameState,
  InjuryFamily,
  InjuryHistoryEntry,
  InjuryOrigin,
  InjurySeverity,
  MatchPlayerInjuryDetail,
  Player,
  PlayerPhysicalProfile,
} from '../types/game';
import { clamp, createSeededRng } from './playerIdentityEngine';

export const ROUNDS_PER_SEASON_INDEX = 32;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function toAbsoluteRound(
  season: number,
  round: number,
  roundsPerSeason: number = ROUNDS_PER_SEASON_INDEX,
): number {
  return Math.max(0, season) * roundsPerSeason + Math.max(0, round);
}

interface InjuryCatalogEntry {
  bodyArea: string;
  labels: Record<InjurySeverity, string>;
}

const INJURY_CATALOG: Record<InjuryFamily, InjuryCatalogEntry[]> = {
  muscular: [
    {
      bodyArea: 'posterior_coxa',
      labels: {
        discomfort: 'Desconforto no posterior da coxa',
        monitoring: 'Fadiga muscular no posterior da coxa',
        incapacitating: 'Estiramento no posterior da coxa',
        long_term: 'Lesão muscular grave no posterior da coxa',
      },
    },
    {
      bodyArea: 'panturrilha',
      labels: {
        discomfort: 'Desconforto na panturrilha',
        monitoring: 'Sobrecarga na panturrilha',
        incapacitating: 'Estiramento na panturrilha',
        long_term: 'Ruptura muscular na panturrilha',
      },
    },
    {
      bodyArea: 'adutor',
      labels: {
        discomfort: 'Desconforto no adutor da coxa',
        monitoring: 'Sobrecarga no adutor da coxa',
        incapacitating: 'Lesão no adutor da coxa',
        long_term: 'Lesão grave no adutor da coxa',
      },
    },
    {
      bodyArea: 'quadriceps',
      labels: {
        discomfort: 'Desconforto no quadríceps',
        monitoring: 'Fadiga muscular no quadríceps',
        incapacitating: 'Estiramento no quadríceps',
        long_term: 'Lesão muscular grau 3 no quadríceps',
      },
    },
  ],
  contusion: [
    {
      bodyArea: 'tornozelo',
      labels: {
        discomfort: 'Pancada no tornozelo',
        monitoring: 'Contusão leve no tornozelo',
        incapacitating: 'Trauma por impacto no tornozelo',
        long_term: 'Trauma grave no tornozelo',
      },
    },
    {
      bodyArea: 'coxa',
      labels: {
        discomfort: 'Pancada na coxa',
        monitoring: 'Contusão muscular na coxa',
        incapacitating: 'Contusão forte na coxa',
        long_term: 'Hematoma profundo na coxa',
      },
    },
    {
      bodyArea: 'canela',
      labels: {
        discomfort: 'Pancada na canela',
        monitoring: 'Contusão na tíbia',
        incapacitating: 'Trauma forte na canela',
        long_term: 'Fissura por impacto na perna',
      },
    },
    {
      bodyArea: 'ombro',
      labels: {
        discomfort: 'Pancada no ombro',
        monitoring: 'Contusão no ombro',
        incapacitating: 'Trauma no ombro',
        long_term: 'Luxação no ombro',
      },
    },
    {
      bodyArea: 'costela',
      labels: {
        discomfort: 'Pancada nas costelas',
        monitoring: 'Contusão torácica leve',
        incapacitating: 'Trauma nas costelas',
        long_term: 'Fratura costal por impacto',
      },
    },
  ],
  ligament_joint: [
    {
      bodyArea: 'tornozelo',
      labels: {
        discomfort: 'Incômodo articular no tornozelo',
        monitoring: 'Entorse leve no tornozelo',
        incapacitating: 'Entorse no tornozelo',
        long_term: 'Lesão ligamentar no tornozelo',
      },
    },
    {
      bodyArea: 'joelho',
      labels: {
        discomfort: 'Desconforto articular no joelho',
        monitoring: 'Entorse leve no joelho',
        incapacitating: 'Lesão meniscal / articular no joelho',
        long_term: 'Lesão ligamentar no joelho',
      },
    },
    {
      bodyArea: 'pubis',
      labels: {
        discomfort: 'Incômodo no púbis',
        monitoring: 'Pubalgia inicial',
        incapacitating: 'Pubalgia aguda',
        long_term: 'Pubalgia prolongada',
      },
    },
    {
      bodyArea: 'ombro',
      labels: {
        discomfort: 'Incômodo articular no ombro',
        monitoring: 'Distensão articular no ombro',
        incapacitating: 'Entorse acromioclavicular no ombro',
        long_term: 'Lesão ligamentar no ombro',
      },
    },
  ],
};

function pickCatalogEntry(
  family: InjuryFamily,
  rng: () => number,
  preferredAreas?: string[],
): InjuryCatalogEntry {
  const entries = INJURY_CATALOG[family];
  if (preferredAreas && preferredAreas.length > 0 && rng() < 0.72) {
    const filtered = entries.filter((e) => preferredAreas.includes(e.bodyArea));
    if (filtered.length > 0) {
      return filtered[Math.floor(rng() * filtered.length) % filtered.length];
    }
  }
  return entries[Math.floor(rng() * entries.length) % entries.length];
}

function rollDurationRounds(
  family: InjuryFamily,
  severity: InjurySeverity,
  rng: () => number,
): number {
  if (severity === 'discomfort') return 0;
  if (severity === 'monitoring') {
    if (family === 'contusion') return rng() < 0.55 ? 0 : 1;
    if (family === 'ligament_joint') return rng() < 0.5 ? 1 : 2;
    return Math.floor(rng() * 3); // 0..2
  }
  if (severity === 'incapacitating') {
    if (family === 'contusion') return 1 + Math.floor(rng() * 4); // 1..4
    if (family === 'ligament_joint') return 2 + Math.floor(rng() * 4); // 2..5
    return 1 + Math.floor(rng() * 5); // 1..5
  }
  // long_term
  if (family === 'ligament_joint') {
    return 8 + Math.floor(rng() * 13); // 8..20
  }
  if (family === 'muscular') {
    return 6 + Math.floor(rng() * 7); // 6..12
  }
  return 6 + Math.floor(rng() * 5); // 6..10
}

/**
 * Deterministically ensures a player's 4-attribute physical profile:
 * injuryProneness, muscleRecovery, impactResistance, and jointStability (0-100 scale).
 * Preserves existing valid values (clamped) and fills only missing/invalid fields
 * using independent deterministic RNG streams keyed by player.id.
 */
export function ensurePlayerPhysicalProfile(
  player: Pick<Player, 'id' | 'age' | 'position' | 'specialTraits'> & {
    physicalProfile?: Partial<PlayerPhysicalProfile>;
  },
): PlayerPhysicalProfile {
  const existing = player.physicalProfile;
  const hasProne = existing != null && Number.isFinite(existing.injuryProneness);
  const hasRec = existing != null && Number.isFinite(existing.muscleRecovery);
  const hasImpact = existing != null && Number.isFinite(existing.impactResistance);
  const hasJoint = existing != null && Number.isFinite(existing.jointStability);

  if (hasProne && hasRec && hasImpact && hasJoint) {
    return {
      injuryProneness: clamp(Math.round(existing!.injuryProneness!), 15, 88),
      muscleRecovery: clamp(Math.round(existing!.muscleRecovery!), 25, 95),
      impactResistance: clamp(Math.round(existing!.impactResistance!), 0, 100),
      jointStability: clamp(Math.round(existing!.jointStability!), 0, 100),
    };
  }

  const isModelPro = Boolean(player.specialTraits?.includes('Profissional exemplar'));

  // Keep original RNG stream untouched so injuryProneness & muscleRecovery stay
  // strictly deterministic and backward compatible for legacy saves.
  let injuryProneness: number;
  let muscleRecovery: number;
  if (!hasProne || !hasRec) {
    const rng = createSeededRng(`${player.id}_phys`);

    // Bell-shaped distribution centered around 45
    const proneBell = (rng() + rng() + rng()) / 3 - 0.5; // [-0.5, 0.5]
    let genProne = 45 + proneBell * 58;
    if (player.age > 30) {
      genProne += (player.age - 30) * 2.2;
    } else if (player.age <= 20) {
      genProne -= 3;
    }
    if (isModelPro) {
      genProne -= 6;
    }
    if (player.position === 'GOL') {
      genProne -= 4;
    }

    // Bell-shaped distribution centered around 62, fully independent of attributes.stamina
    const recBell = (rng() + rng() + rng()) / 3 - 0.5; // [-0.5, 0.5]
    let genRec = 62 + recBell * 56;
    if (player.age < 23) {
      genRec += 6;
    } else if (player.age > 31) {
      genRec -= (player.age - 31) * 2.5;
    }
    if (isModelPro) {
      genRec += 6;
    }

    injuryProneness = hasProne
      ? clamp(Math.round(existing!.injuryProneness!), 15, 88)
      : clamp(Math.round(genProne), 15, 88);
    muscleRecovery = hasRec
      ? clamp(Math.round(existing!.muscleRecovery!), 25, 95)
      : clamp(Math.round(genRec), 25, 95);
  } else {
    injuryProneness = clamp(Math.round(existing!.injuryProneness!), 15, 88);
    muscleRecovery = clamp(Math.round(existing!.muscleRecovery!), 25, 95);
  }

  // Independent RNG streams for impactResistance and jointStability:
  // bell-shaped around ~58 and ~60, avoiding excessive extremes and with no age penalty
  // and zero coupling to overall or traditional player attributes.
  let impactResistance: number;
  if (hasImpact) {
    impactResistance = clamp(Math.round(existing!.impactResistance!), 0, 100);
  } else {
    const impactRng = createSeededRng(`${player.id}_phys_impact`);
    const impactBell = (impactRng() + impactRng() + impactRng()) / 3 - 0.5; // [-0.5, 0.5]
    let genImpact = 58 + impactBell * 56;
    if (player.position === 'GOL') {
      genImpact += 2;
    }
    impactResistance = clamp(Math.round(genImpact), 25, 92);
  }

  let jointStability: number;
  if (hasJoint) {
    jointStability = clamp(Math.round(existing!.jointStability!), 0, 100);
  } else {
    const jointRng = createSeededRng(`${player.id}_phys_joint`);
    const jointBell = (jointRng() + jointRng() + jointRng()) / 3 - 0.5; // [-0.5, 0.5]
    let genJoint = 60 + jointBell * 56;
    if (isModelPro) {
      genJoint += 3;
    }
    jointStability = clamp(Math.round(genJoint), 25, 92);
  }

  return {
    injuryProneness,
    muscleRecovery,
    impactResistance,
    jointStability,
  };
}

interface LegacyYouthInjuryFields {
  injuryRoundsRemaining?: number;
  injuryDescription?: string;
  seasonInjuryCount?: number;
}

function classifyLegacyYouthInjury(description?: string): {
  family: InjuryFamily;
  bodyArea: string;
  label: string;
} {
  const label = (description && description.trim()) || 'Lesão muscular em treinamento';
  const lower = label.toLowerCase();
  if (lower.includes('tornozelo')) {
    return { family: 'ligament_joint', bodyArea: 'tornozelo', label };
  }
  if (lower.includes('tend') || lower.includes('joelho') || lower.includes('ligament')) {
    return { family: 'ligament_joint', bodyArea: 'joelho', label };
  }
  if (lower.includes('adutor')) {
    return { family: 'muscular', bodyArea: 'adutor', label };
  }
  if (lower.includes('panturrilha')) {
    return { family: 'muscular', bodyArea: 'panturrilha', label };
  }
  if (lower.includes('coxa')) {
    return { family: 'muscular', bodyArea: 'posterior_coxa', label };
  }
  return { family: 'muscular', bodyArea: 'posterior_coxa', label };
}

/**
 * Idempotent migration for legacy saves: populates physicalProfile, activeInjury, and injuryHistory,
 * and converts legacy youthDevelopment injury fields into the unified medical model.
 */
export function migrateInjurySystemState(state: GameState): GameState {
  if (!state || !state.players) return state;

  let changed = false;
  const migratedPlayers: Record<string, Player> = {};
  const season = state.season ?? 1;
  const round = state.currentRound ?? 1;

  for (const [id, p] of Object.entries(state.players)) {
    const profile = ensurePlayerPhysicalProfile(p);
    const hasProfile =
      p.physicalProfile != null &&
      p.physicalProfile.injuryProneness === profile.injuryProneness &&
      p.physicalProfile.muscleRecovery === profile.muscleRecovery &&
      p.physicalProfile.impactResistance === profile.impactResistance &&
      p.physicalProfile.jointStability === profile.jointStability;
    let normalizedActive: ActivePlayerInjury | null = p.activeInjury ?? null;
    const hasNormalizedActive = p.activeInjury !== undefined;
    let normalizedHistory: InjuryHistoryEntry[] = Array.isArray(p.injuryHistory)
      ? p.injuryHistory
      : [];
    const hasNormalizedHistory = Array.isArray(p.injuryHistory);

    const rawDev = p.youthDevelopment as (typeof p.youthDevelopment & LegacyYouthInjuryFields) | undefined;
    const hasLegacyFields =
      rawDev != null &&
      ('injuryRoundsRemaining' in rawDev ||
        'injuryDescription' in rawDev ||
        'seasonInjuryCount' in rawDev);

    let nextYouthDev = p.youthDevelopment;
    let migratedLegacyYouth = false;

    if (hasLegacyFields && rawDev) {
      migratedLegacyYouth = true;
      const legacyRounds = Math.max(0, Math.round(rawDev.injuryRoundsRemaining ?? 0));
      const legacyDesc = rawDev.injuryDescription;
      const legacySeasonCount = Math.max(0, Math.round(rawDev.seasonInjuryCount ?? 0));

      const nextHistory = [...normalizedHistory];

      if (legacyRounds > 0) {
        const classified = classifyLegacyYouthInjury(legacyDesc);
        const legacyActiveId = `inj_legacy_youth_${p.id}_s${season}_r${round}`;
        if (!normalizedActive) {
          normalizedActive = {
            id: legacyActiveId,
            family: classified.family,
            severity: 'incapacitating',
            bodyArea: classified.bodyArea,
            label: classified.label,
            origin: 'training',
            startedSeason: season,
            startedRound: round,
            initialRounds: legacyRounds,
            roundsRemaining: legacyRounds,
            unavailableForMatch: true,
            aggravationRisk: 0.65,
          };
        }
        const alreadyInHistory = nextHistory.some(
          (h) =>
            h.id === legacyActiveId ||
            (h.origin === 'training' && h.clearedSeason == null && h.label === classified.label),
        );
        if (!alreadyInHistory) {
          nextHistory.push({
            id: legacyActiveId,
            family: classified.family,
            severity: 'incapacitating',
            bodyArea: classified.bodyArea,
            label: classified.label,
            origin: 'training',
            season,
            round,
            roundsMissed: legacyRounds,
          });
        }
      }

      if (legacySeasonCount > 0) {
        const currentSeasonCount = nextHistory.filter((h) => h.season === season).length;
        const missing = Math.max(0, legacySeasonCount - currentSeasonCount);
        for (let i = 0; i < missing; i++) {
          const histId = `inj_legacy_youth_hist_${p.id}_s${season}_${i + 1}`;
          if (!nextHistory.some((h) => h.id === histId)) {
            nextHistory.push({
              id: histId,
              family: 'muscular',
              severity: 'incapacitating',
              bodyArea: 'posterior_coxa',
              label: 'Lesão muscular em treinamento (histórico migrado)',
              origin: 'training',
              season,
              round,
              roundsMissed: 2,
              clearedSeason: season,
              clearedRound: round,
            });
          }
        }
      }

      normalizedHistory = nextHistory;

      const {
        injuryRoundsRemaining: _legacyRounds,
        injuryDescription: _legacyDesc,
        seasonInjuryCount: _legacyCount,
        ...cleanDev
      } = rawDev;
      nextYouthDev = cleanDev;
    }

    if (hasProfile && hasNormalizedActive && hasNormalizedHistory && !migratedLegacyYouth) {
      migratedPlayers[id] = p;
    } else {
      changed = true;
      migratedPlayers[id] = {
        ...p,
        physicalProfile: profile,
        activeInjury: normalizedActive,
        injuryHistory: normalizedHistory,
        ...(migratedLegacyYouth ? { youthDevelopment: nextYouthDev } : {}),
      };
    }
  }

  if (!changed) return state;
  return {
    ...state,
    players: migratedPlayers,
  };
}

/**
 * Computes temporary recurrence risk multiplier with round-based decay.
 * Considers individual history, family, body area, temporal proximity across seasons
 * (using the game's actual 32-round season index), and number of relevant prior episodes.
 * Capped at 2.3x so players never enter permanent/irreversible injury spirals.
 */
export function computeRecurrenceMultiplier(
  history: InjuryHistoryEntry[] | undefined,
  family: InjuryFamily,
  bodyArea: string,
  season: number,
  round: number,
  currentFitness: number,
  roundsPerSeason: number = ROUNDS_PER_SEASON_INDEX,
): { multiplier: number; matchedInjuryId?: string } {
  if (!Array.isArray(history) || history.length === 0) {
    return { multiplier: 1.0 };
  }

  const effectiveRoundsPerSeason =
    Number.isFinite(roundsPerSeason) && roundsPerSeason > 0
      ? roundsPerSeason
      : ROUNDS_PER_SEASON_INDEX;
  const currentAbs = toAbsoluteRound(season, round, effectiveRoundsPerSeason);
  let bestBoost: number;
  let bestSameArea: boolean;
  let additionalBoost = 0;
  let matchedInjuryId: string | undefined;

  // Evaluate matching episodes within active decay window
  const matching: Array<{
    id: string;
    boost: number;
    decay: number;
    sameArea: boolean;
  }> = [];

  for (const entry of history) {
    if (entry.family !== family) continue;
    if (entry.severity === 'discomfort' && entry.roundsMissed === 0) continue;

    const sameArea = entry.bodyArea === bodyArea;
    // Contusions (impact trauma) only recur on the exact same anatomical area
    if (family === 'contusion' && !sameArea) continue;

    let clearedAbs: number | null = null;
    if (
      entry.clearedSeason != null &&
      entry.clearedRound != null &&
      Number.isFinite(entry.clearedSeason) &&
      Number.isFinite(entry.clearedRound)
    ) {
      clearedAbs = toAbsoluteRound(
        entry.clearedSeason,
        entry.clearedRound,
        effectiveRoundsPerSeason,
      );
    } else if (
      Number.isFinite(entry.season) &&
      Number.isFinite(entry.round) &&
      entry.season > 0 &&
      entry.round > 0
    ) {
      // Read-only temporal fallback for legacy entries without clinical clearance dates
      clearedAbs =
        toAbsoluteRound(entry.season, entry.round, effectiveRoundsPerSeason) +
        Math.max(1, entry.roundsMissed || 0);
    }

    if (clearedAbs === null) continue;

    const roundsSinceReturn = Math.max(0, currentAbs - clearedAbs);
    const windowRounds = sameArea ? 8 : 5;

    if (roundsSinceReturn >= windowRounds) continue;

    const decay = (windowRounds - roundsSinceReturn) / windowRounds; // 1.0 -> 0.0
    let boost = sameArea ? 0.68 * decay : 0.24 * decay;
    if (sameArea && entry.severity === 'long_term') {
      boost += 0.22 * decay;
    }

    matching.push({ id: entry.id, boost, decay, sameArea });
  }

  if (matching.length === 0) {
    return { multiplier: 1.0 };
  }

  // Pick strongest episode as primary anchor; additional relevant episodes add bounded, decaying risk
  matching.sort((a, b) => b.boost - a.boost || Number(b.sameArea) - Number(a.sameArea));
  bestBoost = matching[0].boost;
  bestSameArea = matching[0].sameArea;
  matchedInjuryId = matching[0].id;

  for (let i = 1; i < matching.length; i++) {
    const extra = matching[i];
    const perEpisodeWeight = extra.sameArea ? 0.16 : 0.06;
    additionalBoost += perEpisodeWeight * extra.decay;
  }

  const boundedAdditionalBoost = clamp(additionalBoost, 0, bestSameArea ? 0.42 : 0.18);
  const incompleteReturnBoost =
    currentFitness < 78 ? clamp((78 - currentFitness) / 42, 0, 0.42) : 0;

  const multiplier = clamp(
    1.0 + bestBoost + boundedAdditionalBoost + incompleteReturnBoost,
    1.0,
    2.3,
  );
  return {
    multiplier: round2(multiplier),
    matchedInjuryId: multiplier > 1.05 ? matchedInjuryId : undefined,
  };
}

export interface EvaluateMuscularInjuryInput {
  player: Player;
  fitness: number;
  intensityFactor: number; // ~0.85..1.45 from tactical pressing/tempo/mentality
  season: number;
  round: number;
  rng: () => number;
  existingSeverity?: InjurySeverity;
}

/**
 * Evaluates muscular injury risk driven by fatigue, tactical intensity, individual proneness,
 * low muscle recovery, prior discomfort/monitoring, and temporary recurrence window.
 */
export function evaluateMuscularInjury(
  input: EvaluateMuscularInjuryInput,
): MatchPlayerInjuryDetail | null {
  const { player, fitness, intensityFactor, season, round, rng, existingSeverity } = input;
  const profile = ensurePlayerPhysicalProfile(player);

  const pronenessFactor = 0.55 + (profile.injuryProneness / 100) * 1.1; // ~0.71..1.52
  const recoveryVuln =
    profile.muscleRecovery < 55 ? 1 + (55 - profile.muscleRecovery) / 115 : 1.0;

  let fatigueFactor = 0.32;
  if (fitness < 55) {
    fatigueFactor = 2.4 + clamp((55 - fitness) / 20, 0, 1.1);
  } else if (fitness < 70) {
    fatigueFactor = 1.05 + ((70 - fitness) / 15) * 1.35;
  } else if (fitness < 82) {
    fatigueFactor = 0.35 + ((82 - fitness) / 12) * 0.7;
  }

  const priorMult =
    existingSeverity === 'monitoring'
      ? 2.8
      : existingSeverity === 'discomfort'
        ? 2.35
        : 1.0;
  const gkMult = player.position === 'GOL' ? 0.32 : 1.0;

  const entry = pickCatalogEntry('muscular', rng);
  const recurrence = computeRecurrenceMultiplier(
    player.injuryHistory,
    'muscular',
    entry.bodyArea,
    season,
    round,
    fitness,
  );

  const baseProb = 0.018;
  const effectiveProb = clamp(
    baseProb *
      fatigueFactor *
      clamp(intensityFactor, 0.75, 1.6) *
      pronenessFactor *
      recoveryVuln *
      priorMult *
      gkMult *
      recurrence.multiplier,
    0,
    0.26,
  );

  if (rng() >= effectiveProb) {
    return null;
  }

  const sevRoll = rng();
  const severityBias = clamp(
    (fatigueFactor - 1) * 0.08 +
      (profile.injuryProneness - 45) / 400 +
      (recurrence.multiplier - 1) * 0.14,
    -0.08,
    0.26,
  );

  let severity: InjurySeverity;
  if (existingSeverity === 'discomfort' || existingSeverity === 'monitoring') {
    severity = sevRoll < 0.82 - severityBias * 0.4 ? 'incapacitating' : 'long_term';
  } else if (sevRoll < 0.42 - severityBias) {
    severity = 'discomfort';
  } else if (sevRoll < 0.67 - severityBias * 0.6) {
    severity = 'monitoring';
  } else if (sevRoll < 0.94 - severityBias * 0.3) {
    severity = 'incapacitating';
  } else {
    severity = 'long_term';
  }

  const rounds = rollDurationRounds('muscular', severity, rng);
  const forcedExit = severity === 'incapacitating' || severity === 'long_term';

  return {
    family: 'muscular',
    severity,
    bodyArea: entry.bodyArea,
    label: entry.labels[severity],
    rounds,
    forcedExit,
    isRecurrence: Boolean(recurrence.matchedInjuryId),
    recurrenceOfInjuryId: recurrence.matchedInjuryId,
  };
}

export interface EvaluateContactContusionInput {
  player: Player;
  tackleHardness: number; // 0..1
  isCard: boolean;
  isAerial: boolean;
  season: number;
  round: number;
  rng: () => number;
}

/**
 * Evaluates impact/contact contusion risk during fouls, hard tackles, and aerial collisions.
 */
export function evaluateContactContusion(
  input: EvaluateContactContusionInput,
): MatchPlayerInjuryDetail | null {
  const { player, tackleHardness, isCard, isAerial, season, round, rng } = input;
  const profile = ensurePlayerPhysicalProfile(player);

  const hardnessMult = 0.45 + clamp(tackleHardness, 0, 1) * 1.15;
  const cardMult = isCard ? 1.75 : 1.0;
  const aerialMult = isAerial ? 1.25 : 1.0;
  const strengthShield = clamp(1.18 - (player.attributes.strength / 100) * 0.36, 0.82, 1.15);
  const pronenessFactor = 0.72 + (profile.injuryProneness / 100) * 0.58;

  const preferredAreas = isAerial
    ? ['ombro', 'costela', 'tornozelo']
    : ['tornozelo', 'coxa', 'canela'];
  const entry = pickCatalogEntry('contusion', rng, preferredAreas);
  const recurrence = computeRecurrenceMultiplier(
    player.injuryHistory,
    'contusion',
    entry.bodyArea,
    season,
    round,
    player.fitness,
  );

  const baseProb = 0.0045;
  const effectiveProb = clamp(
    baseProb *
      hardnessMult *
      cardMult *
      aerialMult *
      strengthShield *
      pronenessFactor *
      recurrence.multiplier,
    0,
    0.22,
  );

  if (rng() >= effectiveProb) {
    return null;
  }

  const sevRoll = rng();
  const hardShift = clamp((tackleHardness - 0.5) * 0.16 + (isCard ? 0.08 : 0), -0.06, 0.18);

  let severity: InjurySeverity;
  if (sevRoll < 0.46 - hardShift) {
    severity = 'discomfort';
  } else if (sevRoll < 0.74 - hardShift * 0.6) {
    severity = 'monitoring';
  } else if (sevRoll < 0.97 - hardShift * 0.25) {
    severity = 'incapacitating';
  } else {
    severity = 'long_term';
  }

  const rounds = rollDurationRounds('contusion', severity, rng);
  const forcedExit = severity === 'incapacitating' || severity === 'long_term';

  return {
    family: 'contusion',
    severity,
    bodyArea: entry.bodyArea,
    label: entry.labels[severity],
    rounds,
    forcedExit,
    isRecurrence: Boolean(recurrence.matchedInjuryId),
    recurrenceOfInjuryId: recurrence.matchedInjuryId,
  };
}

export interface EvaluateLigamentJointInjuryInput {
  player: Player;
  fitness: number;
  isDuel: boolean;
  isSharpTurn: boolean;
  isKeeperDive: boolean;
  season: number;
  round: number;
  rng: () => number;
}

/**
 * Evaluates rarer ligament/joint injuries from sharp turns, physical duels, or goalkeeper dives.
 */
export function evaluateLigamentJointInjury(
  input: EvaluateLigamentJointInjuryInput,
): MatchPlayerInjuryDetail | null {
  const { player, fitness, isDuel, isSharpTurn, isKeeperDive, season, round, rng } = input;
  const profile = ensurePlayerPhysicalProfile(player);

  const pronenessFactor = 0.55 + (profile.injuryProneness / 100) * 1.05;
  const fatigueMult = fitness < 65 ? 1.55 : fitness < 78 ? 1.15 : 0.85;
  const contextMult =
    (isDuel ? 1.25 : 1.0) * (isSharpTurn ? 1.3 : 1.0) * (isKeeperDive ? 1.25 : 1.0);

  const preferredAreas = isKeeperDive
    ? ['ombro', 'joelho', 'tornozelo']
    : isSharpTurn
      ? ['joelho', 'tornozelo']
      : ['tornozelo', 'joelho', 'pubis'];
  const entry = pickCatalogEntry('ligament_joint', rng, preferredAreas);
  const recurrence = computeRecurrenceMultiplier(
    player.injuryHistory,
    'ligament_joint',
    entry.bodyArea,
    season,
    round,
    fitness,
  );

  const baseProb = 0.0085;
  const effectiveProb = clamp(
    baseProb * fatigueMult * contextMult * pronenessFactor * recurrence.multiplier,
    0,
    0.12,
  );

  if (rng() >= effectiveProb) {
    return null;
  }

  const sevRoll = rng();
  const riskShift = clamp(
    (profile.injuryProneness - 45) / 420 + (recurrence.multiplier - 1) * 0.14,
    -0.06,
    0.2,
  );

  let severity: InjurySeverity;
  if (sevRoll < 0.22 - riskShift * 0.5) {
    severity = 'monitoring';
  } else if (sevRoll < 0.68 - riskShift * 0.6) {
    severity = 'incapacitating';
  } else {
    severity = 'long_term';
  }

  const rounds = rollDurationRounds('ligament_joint', severity, rng);
  const forcedExit = severity === 'incapacitating' || severity === 'long_term';

  return {
    family: 'ligament_joint',
    severity,
    bodyArea: entry.bodyArea,
    label: entry.labels[severity],
    rounds,
    forcedExit,
    isRecurrence: Boolean(recurrence.matchedInjuryId),
    recurrenceOfInjuryId: recurrence.matchedInjuryId,
  };
}

/**
 * Converts a match injury detail into a persisted ActivePlayerInjury record.
 */
export function buildActiveInjuryFromMatchDetail(
  detail: MatchPlayerInjuryDetail,
  playerId: string,
  fixtureId: string,
  season: number,
  round: number,
): ActivePlayerInjury {
  const unavailableForMatch =
    detail.severity === 'incapacitating' ||
    detail.severity === 'long_term' ||
    (detail.severity === 'monitoring' && detail.rounds > 0);

  const aggravationRisk =
    detail.severity === 'long_term'
      ? 0.85
      : detail.severity === 'incapacitating'
        ? 0.65
        : detail.severity === 'monitoring'
          ? 0.4
          : 0.25;

  return {
    id: `inj_${fixtureId}_${playerId}_${season}_${round}`,
    family: detail.family,
    severity: detail.severity,
    bodyArea: detail.bodyArea,
    label: detail.label,
    origin: 'match',
    startedSeason: season,
    startedRound: round,
    initialRounds: detail.rounds,
    roundsRemaining: detail.rounds,
    recoveryProgress: 0,
    unavailableForMatch,
    aggravationRisk,
    recurrenceOfInjuryId: detail.recurrenceOfInjuryId,
  };
}

/**
 * Builds a unified ActivePlayerInjury for a training injury (e.g., youth academy overload).
 */
export function buildActiveInjuryFromTraining(params: {
  playerId: string;
  family: InjuryFamily;
  bodyArea: string;
  label: string;
  season: number;
  round: number;
  rounds: number;
  severity?: InjurySeverity;
  origin?: InjuryOrigin;
  recurrenceOfInjuryId?: string;
}): ActivePlayerInjury {
  const {
    playerId,
    family,
    bodyArea,
    label,
    season,
    round,
    rounds,
    severity = 'incapacitating',
    origin = 'training',
    recurrenceOfInjuryId,
  } = params;
  return {
    id: `inj_train_${playerId}_${season}_${round}`,
    family,
    severity,
    bodyArea,
    label,
    origin,
    startedSeason: season,
    startedRound: round,
    initialRounds: rounds,
    roundsRemaining: rounds,
    recoveryProgress: 0,
    unavailableForMatch: rounds > 0,
    aggravationRisk:
      severity === 'long_term'
        ? 0.85
        : severity === 'incapacitating'
          ? 0.65
          : severity === 'monitoring'
            ? 0.4
            : 0.25,
    ...(recurrenceOfInjuryId ? { recurrenceOfInjuryId } : {}),
  };
}

/**
 * Stamps clearance season/round on the matching injuryHistory entry.
 */
export function stampInjuryHistoryCleared(
  history: InjuryHistoryEntry[] | undefined,
  active: ActivePlayerInjury,
  season: number,
  round: number,
): InjuryHistoryEntry[] {
  const list = Array.isArray(history) ? history : [];
  if (list.length === 0) return [];
  let idx = list.findIndex((h) => h.id === active.id);
  if (idx === -1) {
    for (let i = list.length - 1; i >= 0; i--) {
      if (
        list[i].family === active.family &&
        list[i].bodyArea === active.bodyArea &&
        list[i].clearedSeason == null
      ) {
        idx = i;
        break;
      }
    }
  }
  if (idx === -1) return [...list];
  const updated = [...list];
  updated[idx] = {
    ...updated[idx],
    clearedSeason: season,
    clearedRound: round,
  };
  return updated;
}

/**
 * Appends an injury history entry permanently without discarding prior career records.
 */
export function appendInjuryHistory(
  history: InjuryHistoryEntry[] | undefined,
  entry: InjuryHistoryEntry,
): InjuryHistoryEntry[] {
  return Array.isArray(history) ? [...history, entry] : [entry];
}

export interface MedicalStaffSupport {
  /** Rating of the Preparador Físico (50..99), or null if absent. */
  fitnessCoachRating: number | null;
  /** Rating of the Médico do Clube (50..99), or null if absent. */
  doctorRating: number | null;
  /** Rating of the Fisioterapeuta (50..99), or null if absent. */
  physioRating: number | null;
  /** Club training center level (1..5). */
  trainingLevel: number;
  /** Town Health Park level (0..5). */
  healthParkLevel: number;
  /** True when derived deterministically for an AI-controlled club (no persisted staff array). */
  isImplicitAIClub: boolean;
}

export interface InstitutionalMedicalCapacitySummary {
  levelLabel: 'Avançada' | 'Estruturada' | 'Intermediária' | 'Básica' | 'Precária';
  summary: string;
  hasFitnessCoach: boolean;
  hasDoctor: boolean;
  hasPhysio: boolean;
  trainingLevel: number;
  healthParkLevel: number;
}

export function extractUserMedicalStaffRatings(
  staff: ReadonlyArray<{ id?: string; role?: string; rating?: number }> | undefined | null,
): {
  fitnessCoachRating: number | null;
  doctorRating: number | null;
  physioRating: number | null;
} {
  if (!Array.isArray(staff)) {
    return { fitnessCoachRating: null, doctorRating: null, physioRating: null };
  }
  const readRating = (
    emp: { rating?: number } | undefined,
  ): number | null => {
    if (!emp || typeof emp.rating !== 'number' || !Number.isFinite(emp.rating)) return null;
    return clamp(emp.rating, 50, 99);
  };
  const fitness = staff.find(
    (e) => e?.role === 'Preparador Físico' || e?.id === 'staff_fitness',
  );
  const doctor = staff.find(
    (e) => e?.role === 'Médico do Clube' || e?.id === 'staff_doctor',
  );
  const physio = staff.find(
    (e) => e?.role === 'Fisioterapeuta' || e?.id === 'staff_physio',
  );
  return {
    fitnessCoachRating: readRating(fitness),
    doctorRating: readRating(doctor),
    physioRating: readRating(physio),
  };
}

/**
 * Deterministic, read-only implicit medical support for AI-controlled clubs.
 * Uses strictly existing `reputation` and `facilities.training` without persisting
 * a staff array on `Club`, preserving institutional tiers across leagues.
 */
export function resolveAIMedicalSupport(
  club: Pick<Club, 'reputation' | 'facilities'> | undefined | null,
): MedicalStaffSupport {
  const rep = clamp(
    typeof club?.reputation === 'number' && Number.isFinite(club.reputation)
      ? club.reputation
      : 60,
    40,
    95,
  );
  const trainingLevel = clamp(
    typeof club?.facilities?.training === 'number' && Number.isFinite(club.facilities.training)
      ? Math.round(club.facilities.training)
      : 2,
    1,
    5,
  );

  const fitnessCoachRating = clamp(
    Math.round(54 + (rep - 45) * 0.44 + (trainingLevel - 1) * 3.2),
    55,
    84,
  );
  const doctorRating =
    rep >= 62 || trainingLevel >= 2
      ? clamp(Math.round(50 + (rep - 50) * 0.46 + (trainingLevel - 1) * 3.0), 54, 83)
      : null;
  const physioRating =
    rep >= 58 || trainingLevel >= 2
      ? clamp(Math.round(50 + (rep - 50) * 0.46 + (trainingLevel - 1) * 3.0), 54, 83)
      : null;

  return {
    fitnessCoachRating,
    doctorRating,
    physioRating,
    trainingLevel,
    healthParkLevel: 0,
    isImplicitAIClub: true,
  };
}

export function resolveClubMedicalSupport(
  state: Pick<GameState, 'userClubId' | 'clubs' | 'owner' | 'town'>,
  clubId: string,
): MedicalStaffSupport {
  const club = state.clubs[clubId];
  if (clubId === state.userClubId) {
    const ratings = extractUserMedicalStaffRatings(state.owner?.staff);
    const trainingLevel = clamp(
      typeof club?.facilities?.training === 'number' && Number.isFinite(club.facilities.training)
        ? Math.round(club.facilities.training)
        : 2,
      1,
      5,
    );
    const healthParkLevel = clamp(
      typeof state.town?.projects?.healthPark === 'number' &&
        Number.isFinite(state.town.projects.healthPark)
        ? Math.round(state.town.projects.healthPark)
        : 0,
      0,
      5,
    );
    return {
      ...ratings,
      trainingLevel,
      healthParkLevel,
      isImplicitAIClub: false,
    };
  }
  return resolveAIMedicalSupport(club);
}

/**
 * Qualitative institutional summary for staff dialogue and UI (zero hidden attributes or formulas).
 */
export function describeInstitutionalMedicalCapacity(
  support: MedicalStaffSupport,
): InstitutionalMedicalCapacitySummary {
  const hasFitnessCoach = support.fitnessCoachRating !== null;
  const hasDoctor = support.doctorRating !== null;
  const hasPhysio = support.physioRating !== null;

  const avgStaff = (() => {
    const vals = [
      support.fitnessCoachRating,
      support.doctorRating,
      support.physioRating,
    ].filter((v): v is number => v !== null);
    if (vals.length === 0) return 0;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  })();

  const coverageCount = Number(hasFitnessCoach) + Number(hasDoctor) + Number(hasPhysio);
  const score =
    coverageCount * 16 +
    (avgStaff > 0 ? (avgStaff - 55) * 0.65 : 0) +
    support.trainingLevel * 6 +
    support.healthParkLevel * 4;

  let levelLabel: InstitutionalMedicalCapacitySummary['levelLabel'];
  if (score >= 86) levelLabel = 'Avançada';
  else if (score >= 68) levelLabel = 'Estruturada';
  else if (score >= 48) levelLabel = 'Intermediária';
  else if (score >= 28) levelLabel = 'Básica';
  else levelLabel = 'Precária';

  const activeRoles: string[] = [];
  if (hasFitnessCoach) activeRoles.push('Preparador Físico');
  if (hasDoctor) activeRoles.push('Médico do Clube');
  if (hasPhysio) activeRoles.push('Fisioterapeuta');

  const staffDesc =
    activeRoles.length === 3
      ? 'departamento completo (Preparador Físico, Médico e Fisioterapeuta)'
      : activeRoles.length > 0
        ? `cobertura parcial (${activeRoles.join(' e ')})`
        : 'ausência de profissionais de saúde contratados';

  const infraDesc =
    support.healthParkLevel > 0
      ? `CT nível ${support.trainingLevel}/5 e Parque de Saúde nível ${support.healthParkLevel}/5`
      : `CT nível ${support.trainingLevel}/5`;

  return {
    levelLabel,
    summary: `Capacidade médica ${levelLabel.toLowerCase()}: ${staffDesc}, apoiada por ${infraDesc}.`,
    hasFitnessCoach,
    hasDoctor,
    hasPhysio,
    trainingLevel: support.trainingLevel,
    healthParkLevel: support.healthParkLevel,
  };
}

export interface BetweenRoundsFitnessRecoveryInput {
  player: Player;
  club?: Club;
  hasFitnessCoach: boolean;
  healthParkLevel: number;
  isUserClub: boolean;
  fitnessCoachRating?: number | null;
  physioRating?: number | null;
}

/**
 * Computes between-rounds fitness recovery using muscleRecovery (NOT attributes.stamina),
 * club training infrastructure, healthPark level, staff quality, and age.
 */
export function computeBetweenRoundsFitnessRecovery(
  input: BetweenRoundsFitnessRecoveryInput,
): number {
  const {
    player,
    club,
    hasFitnessCoach,
    healthParkLevel,
    isUserClub,
    fitnessCoachRating,
    physioRating,
  } = input;
  const profile = ensurePlayerPhysicalProfile(player);

  // 25..95 -> 3.0..8.0 base fitness recovery
  let recovery = 3.0 + ((profile.muscleRecovery - 25) / 70) * 5.0;

  const trainingLevel = clamp(club?.facilities?.training ?? 2, 1, 5);
  recovery += (trainingLevel - 1) * 0.7; // 0..2.8

  if (typeof fitnessCoachRating === 'number' && Number.isFinite(fitnessCoachRating)) {
    const r = clamp(fitnessCoachRating, 50, 99);
    recovery += 0.8 + ((r - 50) / 49) * 1.6; // 0.80..2.40 (rating 72 ~= 1.52)
  } else if (hasFitnessCoach) {
    recovery += 1.5;
  }

  if (typeof physioRating === 'number' && Number.isFinite(physioRating)) {
    const r = clamp(physioRating, 50, 99);
    recovery += 0.2 + ((r - 50) / 49) * 0.6; // 0.20..0.80
  }

  if (isUserClub || healthParkLevel > 0) {
    recovery += clamp(healthParkLevel, 0, 5) * 0.55; // 0..2.75
  }

  if (player.age <= 22) {
    recovery += 0.8;
  } else if (player.age >= 33) {
    recovery -= 1.4;
  } else if (player.age >= 30) {
    recovery -= 0.6;
  }

  if (player.specialTraits?.includes('Profissional exemplar')) {
    recovery += 1.0;
  }

  if (player.activeInjury && player.activeInjury.roundsRemaining > 0) {
    recovery -= 1.5;
  }

  return clamp(Math.round(recovery), 2, 14);
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * Returns the physical profile attribute that drives clinical recovery for an injury family.
 * injuryProneness governs occurrence susceptibility only and never affects recovery speed.
 */
export function getRecoveryAttributeForFamily(
  family: InjuryFamily,
): 'muscleRecovery' | 'impactResistance' | 'jointStability' {
  switch (family) {
    case 'muscular':
      return 'muscleRecovery';
    case 'contusion':
      return 'impactResistance';
    case 'ligament_joint':
      return 'jointStability';
  }
}

export interface ClinicalRecoverySupportInput {
  fitnessCoachRating?: number | null;
  doctorRating?: number | null;
  physioRating?: number | null;
  healthParkLevel?: number;
}

/**
 * Computes individualized clinical recovery rate per round:
 * - base rate from family-specific attribute: clamp(1.0 + ((attribute - 60) / 100) * 0.35, 0.80, 1.20)
 * - Preparador Físico: proportional to rating (+0.02..+0.06, or legacy +0.04 boolean)
 * - Médico do Clube: moderate clinical boost (+0.015..+0.060)
 * - Fisioterapeuta: rehabilitation boost (+0.025..+0.090)
 * - facilities.training (1..5, plateau-free): 1=-0.03, 2=0, 3=+0.015, 4=+0.03, 5=+0.045
 * - healthParkLevel (0..5): level * 0.012 (0..+0.060)
 * - combined institutional modifier bounded to [-0.04, +0.18], final rate clamped to [0.78, 1.28]
 */
export function computeClinicalRecoveryRate(
  player: Player,
  family: InjuryFamily,
  trainingLevel: number,
  hasFitnessCoach: boolean,
  support?: ClinicalRecoverySupportInput,
): number {
  const profile = ensurePlayerPhysicalProfile(player);
  const attrKey = getRecoveryAttributeForFamily(family);
  const attribute = profile[attrKey];

  const baseRate = clamp(1.0 + ((attribute - 60) / 100) * 0.35, 0.8, 1.2);
  let institutionalMod = 0;

  if (
    typeof support?.fitnessCoachRating === 'number' &&
    Number.isFinite(support.fitnessCoachRating)
  ) {
    const r = clamp(support.fitnessCoachRating, 50, 99);
    institutionalMod += 0.02 + ((r - 50) / 49) * 0.04;
  } else if (hasFitnessCoach) {
    institutionalMod += 0.04;
  }

  if (
    typeof support?.doctorRating === 'number' &&
    Number.isFinite(support.doctorRating)
  ) {
    const r = clamp(support.doctorRating, 50, 99);
    institutionalMod += 0.015 + ((r - 50) / 49) * 0.045;
  }

  if (
    typeof support?.physioRating === 'number' &&
    Number.isFinite(support.physioRating)
  ) {
    const r = clamp(support.physioRating, 50, 99);
    institutionalMod += 0.025 + ((r - 50) / 49) * 0.065;
  }

  const safeTraining = clamp(Math.round(trainingLevel), 1, 5);
  institutionalMod += safeTraining === 1 ? -0.03 : (safeTraining - 2) * 0.015;

  const safePark = clamp(
    typeof support?.healthParkLevel === 'number' && Number.isFinite(support.healthParkLevel)
      ? Math.round(support.healthParkLevel)
      : 0,
    0,
    5,
  );
  institutionalMod += safePark * 0.012;

  institutionalMod = clamp(institutionalMod, -0.04, 0.18);
  return round4(clamp(baseRate + institutionalMod, 0.78, 1.28));
}

/**
 * Returns the minimum elapsed rounds required before medical clearance (~80% of initialRounds).
 */
export function computeClinicalMinimumRounds(initialRounds: number): number {
  return Math.max(1, Math.ceil(Math.max(1, initialRounds) * 0.8));
}

export interface AdvanceInjuryRecoveryOptions {
  /** Extra fractional recovery progress (e.g. from youth recuperacao_prevencao program). */
  bonusProgress?: number;
  /** Hard cap on integer rounds reduced in this single call (clamped to [0, 2]). */
  maxDecrement?: number;
  /** Optional institutional medical support (ratings + continuous Health Park level). */
  medicalSupport?: ClinicalRecoverySupportInput;
}

function applyClinicalProgress(
  active: ActivePlayerInjury,
  history: InjuryHistoryEntry[],
  season: number,
  round: number,
  addedProgress: number,
  maxDecrement: number,
): {
  activeInjury: ActivePlayerInjury | null;
  injuryHistory: InjuryHistoryEntry[];
  recovered: boolean;
} {
  const stampClearedInHistory = (): InjuryHistoryEntry[] =>
    stampInjuryHistoryCleared(history, active, season, round);

  if (active.roundsRemaining <= 0) {
    return {
      activeInjury: null,
      injuryHistory: stampClearedInHistory(),
      recovered: true,
    };
  }

  const prevProgress =
    typeof active.recoveryProgress === 'number' && Number.isFinite(active.recoveryProgress)
      ? Math.max(0, active.recoveryProgress)
      : 0;
  const safeAdded = Number.isFinite(addedProgress) ? Math.max(0, addedProgress) : 0;
  const totalProgress = round4(prevProgress + safeAdded);
  const safeMaxDec = clamp(Math.floor(maxDecrement), 0, 2);

  const rawDecrement = Math.min(safeMaxDec, Math.floor(totalProgress));
  let nextProgress = round4(Math.max(0, totalProgress - rawDecrement));
  let nextRounds = Math.max(0, active.roundsRemaining - rawDecrement);

  const initialRounds = Math.max(1, active.initialRounds);
  const minElapsedRounds = computeClinicalMinimumRounds(initialRounds);
  const elapsedRounds = Math.max(
    0,
    toAbsoluteRound(season, round) - toAbsoluteRound(active.startedSeason, active.startedRound),
  );

  if (nextRounds === 0 && elapsedRounds < minElapsedRounds) {
    nextRounds = 1;
    // Preserve banked progress strictly below 1 so clearance happens once the clinical floor is met.
    nextProgress = Math.min(nextProgress, 0.99);
  }

  if (nextRounds === 0) {
    return {
      activeInjury: null,
      injuryHistory: stampClearedInHistory(),
      recovered: true,
    };
  }

  const progressRatio = nextRounds / initialRounds;
  const nextAggravationRisk = round2(clamp(active.aggravationRisk * progressRatio, 0.1, 0.9));

  return {
    activeInjury: {
      ...active,
      roundsRemaining: nextRounds,
      recoveryProgress: nextProgress,
      aggravationRisk: nextAggravationRisk,
    },
    injuryHistory: history,
    recovered: false,
  };
}

/**
 * Applies an external clinical recovery bonus (such as youth recuperacao_prevencao completion)
 * strictly through the fractional bank, per-round decrement cap, and clinical minimum floor.
 */
export function applyClinicalRecoveryBonus(
  player: Player,
  season: number,
  round: number,
  bonusProgress: number,
  options?: { maxDecrement?: number },
): {
  activeInjury: ActivePlayerInjury | null;
  injuryHistory: InjuryHistoryEntry[];
  recovered: boolean;
} {
  const history = Array.isArray(player.injuryHistory) ? [...player.injuryHistory] : [];
  const active = player.activeInjury ?? null;
  if (!active) {
    return { activeInjury: null, injuryHistory: history, recovered: false };
  }
  return applyClinicalProgress(
    active,
    history,
    season,
    round,
    bonusProgress,
    options?.maxDecrement ?? 2,
  );
}

/**
 * Advances active injury recovery by one round deterministically using the family-specific
 * physical recovery attribute, fractional recoveryProgress bank, staff/facility modifiers,
 * 2-unit/round cap, and ~80% clinical minimum duration floor.
 * Clears activeInjury when roundsRemaining reaches 0 and stamps clearance on injuryHistory.
 */
export function advancePlayerInjuryRecovery(
  player: Player,
  season: number,
  round: number,
  trainingLevel: number,
  hasFitnessCoach: boolean,
  options?: AdvanceInjuryRecoveryOptions,
): {
  activeInjury: ActivePlayerInjury | null;
  injuryHistory: InjuryHistoryEntry[];
  recovered: boolean;
} {
  const history = Array.isArray(player.injuryHistory) ? [...player.injuryHistory] : [];
  const active = player.activeInjury ?? null;

  if (!active) {
    return { activeInjury: null, injuryHistory: history, recovered: false };
  }

  const rate = computeClinicalRecoveryRate(
    player,
    active.family,
    trainingLevel,
    hasFitnessCoach,
    options?.medicalSupport,
  );
  const bonus =
    typeof options?.bonusProgress === 'number' && Number.isFinite(options.bonusProgress)
      ? Math.max(0, options.bonusProgress)
      : 0;
  return applyClinicalProgress(
    active,
    history,
    season,
    round,
    rate + bonus,
    options?.maxDecrement ?? 2,
  );
}

/**
 * Returns remaining rounds on the player's active injury (0 if healthy).
 */
export function getActiveInjuryRounds(
  player: Pick<Player, 'activeInjury'> | null | undefined,
): number {
  const rounds = player?.activeInjury?.roundsRemaining ?? 0;
  return rounds > 0 ? rounds : 0;
}

/**
 * Returns true if the player has any active injury with remaining rounds > 0.
 */
export function hasActiveInjury(
  player: Pick<Player, 'activeInjury'> | null | undefined,
): boolean {
  return getActiveInjuryRounds(player) > 0;
}

/**
 * Counts recorded injuries in injuryHistory for a specific season (single source of truth).
 */
export function countPlayerInjuriesInSeason(
  player: Pick<Player, 'injuryHistory'> | null | undefined,
  season: number,
): number {
  if (!Array.isArray(player?.injuryHistory)) return 0;
  let count = 0;
  for (const entry of player.injuryHistory) {
    if (entry.season === season) count += 1;
  }
  return count;
}

/**
 * Returns true if the player cannot be selected for a match due to an active injury.
 */
export function isPlayerUnavailableDueToInjury(player: Player): boolean {
  return Boolean(
    player.activeInjury?.unavailableForMatch && player.activeInjury.roundsRemaining > 0,
  );
}

// ============================================================================
// PROFESSIONAL TRAINING INJURY EVALUATION (ETAPA 7.2)
// ============================================================================

export const PRO_TRAINING_BASE_PROB = 0.0042;
export const PRO_TRAINING_MAX_PROB = 0.08;

export interface ProTrainingInjuryRiskBreakdown {
  probability: number;
  exposureFactor: number;
  fitnessFactor: number;
  pronenessFactor: number;
  familyAttributeFactor: number;
  recurrenceMultiplier: number;
  matchedInjuryId?: string;
  facilityFactor: number;
  coachFactor: number;
  ageFactor: number;
  positionFactor: number;
}

export interface EvaluateProTrainingInjuryInput {
  player: Player;
  fitness: number;
  recentMatchMinutes: number;
  trainingLevel: number;
  hasFitnessCoach: boolean;
  fitnessCoachRating?: number | null;
  physioRating?: number | null;
  season: number;
  round: number;
  rng: () => number;
}

/**
 * Returns true if the player is an active professional attached to an existing club,
 * with no active injury, no active personal leave removing them from training,
 * and no injury already sustained in the same (season, round).
 */
export function isEligibleForProTrainingInjury(
  player: Player | undefined | null,
  clubs: Record<string, Club>,
  season: number,
  round: number,
): player is Player {
  if (!player) return false;
  if (player.careerStatus === 'retired') return false;
  if (player.squadLevel === 'youth') return false;
  if (!player.clubId || !clubs[player.clubId]) return false;
  if (typeof player.contractYears === 'number' && player.contractYears <= 0) return false;
  if (hasActiveInjury(player)) return false;
  if (
    player.activeInjury &&
    player.activeInjury.startedSeason === season &&
    player.activeInjury.startedRound === round
  ) {
    return false;
  }
  const leave = player.behavior?.personalLife.activeLeave;
  if (leave && leave.trainingDaysRemaining > 0) {
    const leaveHasStarted =
      season > leave.startedSeason ||
      (season === leave.startedSeason && round >= leave.startedRound);
    if (leaveHasStarted) {
      return false;
    }
  }
  return true;
}

function pickProTrainingFamily(position: Player['position'], rng: () => number): InjuryFamily {
  const roll = rng();
  if (position === 'GOL') {
    if (roll < 0.42) return 'muscular';
    if (roll < 0.75) return 'ligament_joint';
    return 'contusion';
  }
  if (roll < 0.62) return 'muscular';
  if (roll < 0.86) return 'ligament_joint';
  return 'contusion';
}

/**
 * Pure risk calculation for professional training injuries for a given family and body area.
 * Uses only current-round match minutes (never cumulative season minutes), current fitness,
 * physical profile attributes matching the injury family, recurrence multiplier,
 * training infrastructure, and fitness coach presence.
 */
export function computeProTrainingInjuryRisk(params: {
  player: Player;
  family: InjuryFamily;
  bodyArea: string;
  fitness: number;
  recentMatchMinutes: number;
  trainingLevel: number;
  hasFitnessCoach: boolean;
  fitnessCoachRating?: number | null;
  physioRating?: number | null;
  season: number;
  round: number;
}): ProTrainingInjuryRiskBreakdown {
  const {
    player,
    family,
    bodyArea,
    fitness,
    recentMatchMinutes,
    trainingLevel,
    hasFitnessCoach,
    fitnessCoachRating,
    physioRating,
    season,
    round,
  } = params;

  const profile = ensurePlayerPhysicalProfile(player);
  const clampedFit = clamp(fitness, 0, 100);
  const roundMinutes = Math.max(0, recentMatchMinutes);

  // Recent round exposure (strictly weekly/round minutes, never season totals)
  let exposureFactor = 0.62;
  if (roundMinutes > 105) {
    exposureFactor = 1.28;
  } else if (roundMinutes >= 75) {
    exposureFactor = 1.12;
  } else if (roundMinutes >= 45) {
    exposureFactor = 1.0;
  } else if (roundMinutes > 0) {
    exposureFactor = 0.85;
  }

  // Smooth fitness fatigue curve (lower fitness raises training overload risk)
  let fitnessFactor = 0.78;
  if (clampedFit < 60) {
    fitnessFactor = 1.55 + clamp((60 - clampedFit) / 20, 0, 0.7);
  } else if (clampedFit < 70) {
    fitnessFactor = 1.2 + ((70 - clampedFit) / 10) * 0.35;
  } else if (clampedFit < 80) {
    fitnessFactor = 0.95 + ((80 - clampedFit) / 10) * 0.25;
  } else if (clampedFit < 90) {
    fitnessFactor = 0.78 + ((90 - clampedFit) / 10) * 0.17;
  }

  const pronenessFactor = 0.5 + (profile.injuryProneness / 100) * 1.25;

  // Match the dedicated physical profile attribute to the injury family
  let familyAttributeFactor: number;
  if (family === 'muscular') {
    familyAttributeFactor = clamp(1.36 - (profile.muscleRecovery / 100) * 0.68, 0.7, 1.26);
  } else if (family === 'contusion') {
    familyAttributeFactor = clamp(1.42 - (profile.impactResistance / 100) * 0.84, 0.58, 1.42);
  } else {
    familyAttributeFactor = clamp(1.42 - (profile.jointStability / 100) * 0.84, 0.58, 1.42);
  }

  const recurrence = computeRecurrenceMultiplier(
    player.injuryHistory,
    family,
    bodyArea,
    season,
    round,
    clampedFit,
  );

  const clampedTraining = clamp(trainingLevel, 1, 5);
  const facilityFactor = round2(clamp(1.16 - (clampedTraining - 1) * 0.08, 0.84, 1.16));
  const fitnessStaffFactor =
    typeof fitnessCoachRating === 'number' && Number.isFinite(fitnessCoachRating)
      ? clamp(0.95 - ((clamp(fitnessCoachRating, 50, 99) - 50) / 49) * 0.14, 0.81, 0.95)
      : hasFitnessCoach
        ? 0.88
        : 1.0;
  const physioPreventFactor =
    typeof physioRating === 'number' && Number.isFinite(physioRating)
      ? clamp(0.99 - ((clamp(physioRating, 50, 99) - 50) / 49) * 0.05, 0.94, 0.99)
      : 1.0;
  const coachFactor = round2(clamp(fitnessStaffFactor * physioPreventFactor, 0.78, 1.0));

  let ageFactor = 1.0;
  if (player.age <= 24) ageFactor = 0.95;
  else if (player.age >= 33) ageFactor = 1.14;
  else if (player.age >= 30) ageFactor = 1.06;

  const positionFactor = player.position === 'GOL' ? 0.72 : 1.0;

  const probability = clamp(
    PRO_TRAINING_BASE_PROB *
      exposureFactor *
      fitnessFactor *
      pronenessFactor *
      familyAttributeFactor *
      recurrence.multiplier *
      facilityFactor *
      coachFactor *
      ageFactor *
      positionFactor,
    0,
    PRO_TRAINING_MAX_PROB,
  );

  return {
    probability,
    exposureFactor: round2(exposureFactor),
    fitnessFactor: round2(fitnessFactor),
    pronenessFactor: round2(pronenessFactor),
    familyAttributeFactor: round2(familyAttributeFactor),
    recurrenceMultiplier: recurrence.multiplier,
    matchedInjuryId: recurrence.matchedInjuryId,
    facilityFactor,
    coachFactor,
    ageFactor,
    positionFactor,
  };
}

/**
 * Evaluates a single professional player's risk of sustaining a training injury
 * during the current round using the central injury catalog and recurrence system.
 */
export function evaluateProTrainingInjury(
  input: EvaluateProTrainingInjuryInput,
): MatchPlayerInjuryDetail | null {
  const {
    player,
    fitness,
    recentMatchMinutes,
    trainingLevel,
    hasFitnessCoach,
    fitnessCoachRating,
    physioRating,
    season,
    round,
    rng,
  } = input;

  const profile = ensurePlayerPhysicalProfile(player);
  const family = pickProTrainingFamily(player.position, rng);
  const preferredAreas =
    player.position === 'GOL' && (family === 'contusion' || family === 'ligament_joint')
      ? family === 'contusion'
        ? ['ombro', 'costela', 'coxa']
        : ['ombro', 'joelho', 'tornozelo']
      : undefined;
  const entry = pickCatalogEntry(family, rng, preferredAreas);

  const risk = computeProTrainingInjuryRisk({
    player,
    family,
    bodyArea: entry.bodyArea,
    fitness,
    recentMatchMinutes,
    trainingLevel,
    hasFitnessCoach,
    fitnessCoachRating,
    physioRating,
    season,
    round,
  });

  if (rng() >= risk.probability) {
    return null;
  }

  const sevRoll = rng();
  const severityBias = clamp(
    (risk.exposureFactor - 1) * 0.06 +
      (fitness < 70 ? 0.06 : 0) +
      (profile.injuryProneness - 45) / 500 +
      (risk.recurrenceMultiplier - 1) * 0.12,
    -0.06,
    0.22,
  );

  let severity: InjurySeverity;
  if (family === 'muscular') {
    if (sevRoll < 0.34 - severityBias * 0.7) severity = 'discomfort';
    else if (sevRoll < 0.64 - severityBias * 0.5) severity = 'monitoring';
    else if (sevRoll < 0.96 - severityBias * 0.2) severity = 'incapacitating';
    else severity = 'long_term';
  } else if (family === 'contusion') {
    if (sevRoll < 0.48 - severityBias * 0.5) severity = 'discomfort';
    else if (sevRoll < 0.78 - severityBias * 0.4) severity = 'monitoring';
    else if (sevRoll < 0.98 - severityBias * 0.2) severity = 'incapacitating';
    else severity = 'long_term';
  } else {
    if (sevRoll < 0.18 - severityBias * 0.4) severity = 'discomfort';
    else if (sevRoll < 0.48 - severityBias * 0.5) severity = 'monitoring';
    else if (sevRoll < 0.92 - severityBias * 0.3) severity = 'incapacitating';
    else severity = 'long_term';
  }

  const rounds = rollDurationRounds(family, severity, rng);

  return {
    family,
    severity,
    bodyArea: entry.bodyArea,
    label: entry.labels[severity],
    rounds,
    forcedExit: false,
    isRecurrence: Boolean(risk.matchedInjuryId),
    recurrenceOfInjuryId: risk.matchedInjuryId,
  };
}

export interface AdvanceProTrainingInjuriesOptions {
  round?: number;
  recentMatchMinutesByPlayerId?: ReadonlyMap<string, number> | Record<string, number>;
  excludePlayerIds?: ReadonlySet<string>;
}

/**
 * Processes professional training injury checks once per round for all eligible
 * senior players (user + AI clubs) using an independent per-player deterministic RNG stream.
 * Must run AFTER between-rounds fitness recovery and active injury recovery so new injuries
 * are never decremented in the same cycle.
 */
export function advanceProTrainingInjuriesRound(
  state: GameState,
  options: AdvanceProTrainingInjuriesOptions = {},
): GameState {
  const season = state.season ?? 1;
  const round = options.round ?? state.currentRound ?? 1;

  // Guard against duplicate processing in the same (season, round)
  if (
    state.lastProTrainingInjurySeason === season &&
    (state.lastProTrainingInjuryRound ?? 0) >= round
  ) {
    return state;
  }

  const worldSeed = state.worldSeed ?? 20260712;
  const minutesLookup = options.recentMatchMinutesByPlayerId;
  const excludeIds = options.excludePlayerIds;
  const supportByClubId = new Map<string, MedicalStaffSupport>();

  let nextPlayers: Record<string, Player> | null = null;

  for (const [playerId, player] of Object.entries(state.players)) {
    if (excludeIds?.has(playerId)) continue;
    if (!isEligibleForProTrainingInjury(player, state.clubs, season, round)) continue;

    const club = state.clubs[player.clubId!];
    let support = supportByClubId.get(club.id);
    if (!support) {
      support = resolveClubMedicalSupport(state, club.id);
      supportByClubId.set(club.id, support);
    }
    const recentMatchMinutes = !minutesLookup
      ? 0
      : minutesLookup instanceof Map
        ? minutesLookup.get(playerId) ?? 0
        : (minutesLookup as Record<string, number>)[playerId] ?? 0;

    const rng = createSeededRng(`pro_train_inj_${worldSeed}_s${season}_r${round}_${playerId}`);
    const detail = evaluateProTrainingInjury({
      player,
      fitness: player.fitness,
      recentMatchMinutes,
      trainingLevel: support.trainingLevel,
      hasFitnessCoach: support.fitnessCoachRating !== null,
      fitnessCoachRating: support.fitnessCoachRating,
      physioRating: support.physioRating,
      season,
      round,
      rng,
    });

    if (!detail) continue;

    const built = buildActiveInjuryFromTraining({
      playerId,
      family: detail.family,
      bodyArea: detail.bodyArea,
      label: detail.label,
      season,
      round,
      rounds: detail.rounds,
      severity: detail.severity,
      origin: 'training',
      recurrenceOfInjuryId: detail.recurrenceOfInjuryId,
    });

    const existingHistory = Array.isArray(player.injuryHistory) ? player.injuryHistory : [];
    if (existingHistory.some((h) => h.id === built.id)) continue;

    const nextActiveInjury =
      detail.rounds > 0 || detail.severity === 'monitoring' ? built : (player.activeInjury ?? null);

    const nextHistory = appendInjuryHistory(existingHistory, {
      id: built.id,
      family: detail.family,
      severity: detail.severity,
      bodyArea: detail.bodyArea,
      label: detail.label,
      origin: 'training',
      season,
      round,
      roundsMissed: detail.rounds,
      isRecurrence: detail.isRecurrence,
    });

    if (!nextPlayers) {
      nextPlayers = { ...state.players };
    }
    nextPlayers[playerId] = {
      ...player,
      activeInjury: nextActiveInjury,
      injuryHistory: nextHistory,
    };
  }

  return {
    ...state,
    ...(nextPlayers ? { players: nextPlayers } : {}),
    lastProTrainingInjurySeason: season,
    lastProTrainingInjuryRound: round,
  };
}
