import {
  Club,
  Fixture,
  FormationKey,
  InjuryFamily,
  InjurySeverity,
  MatchControversy,
  MatchControversyType,
  MatchEvent,
  MatchEventType,
  MatchPlayPhase,
  MatchPlayerInjuryDetail,
  MatchPlayerPerformance,
  MatchPlayerRatingBreakdown,
  MatchReport,
  MatchShotTelemetry,
  MatchSpatialData,
  MatchSpatialPoint,
  MatchTeamStats,
  PitchCorridor,
  PitchThird,
  Player,
  PlayerRole,
  Position,
  TacticsConfig,
} from '../types/game';
import {
  COMPATIBLE_ROLES_BY_POSITION,
  FORMATION_SLOTS,
  FormationAssignmentEvaluation,
  FormationSlot,
  FormationSlotAssignment,
  autoPickBestLineup,
  computeCompactnessFromBase,
  computeOptimalFormationAssignmentsFromProfiles,
  computeTacticalMetrics,
  evaluatePositionalFit,
  getAdjustedSlotCoordinates,
  getPositionFitFactor,
  isRoleCompatibleWithPosition,
  precomputeTacticalMetricsBase,
} from './tacticsEngine';
export type { FormationSlotAssignment } from './tacticsEngine';
import { isPlayerActive, isSeniorSquadPlayer } from './worldPopulationEngine';
import {
  isPlayerUnavailableBehaviorally,
  type MatchBehavioralModifiers,
} from './playerBehaviorEngine';
import type {
  CoachDecision,
  CoachMatchMemory,
  CoachMatchProfile,
  CoachMatchSnapshot,
  CoachPlayerSnapshot,
  CoachTeamSnapshot,
  CoachEvaluationTrigger,
  OpponentObservedSignals,
  PreMatchMedicalAdvisory,
  ReadonlyCoachMatchSnapshot,
} from '../types/coachDecision';
import {
  appendCoachDecisionRecord,
  buildCoachMatchProfile,
  buildDeterministicOpponentCoach,
  buildObservationFromSnapshot,
  cloneCoachMatchSnapshot,
  computePerformanceDelta,
  createCoachEvaluationId,
  createCoachRecordId,
  createCoachRngStream,
  createEmptyCoachMatchMemory,
  deriveInjuryStreamSeed,
  deriveSubDayFormSeed,
  recordCoachEvaluation,
  sampleCoachDecisionEntropy,
} from './coachDecisionInfrastructure';
import {
  evaluateContactContusion,
  evaluateLigamentJointInjury,
  evaluateMuscularInjury,
  isPlayerUnavailableDueToInjury,
} from './injuryEngine';
import { evaluateCoachDecision } from './coachDecisionEngine';
import { createMatchRng, deriveMatchSeed } from './matchSeed';

export { createMatchRng, deriveMatchSeed };

export interface PlayerMatchStatSummary {
  minutes: number;
  goals: number;
  assists: number;
  xg: number;
  xa: number;
  shots: number;
  shotsOnTarget: number;
  passesAttempted: number;
  passesCompleted: number;
  tackles: number;
  interceptions: number;
  saves: number;
  yellowCards: number;
  redCards: number;
  rating: number;
  endFitness?: number;
  injured?: boolean;
  injuryRounds?: number;
  injuryDetail?: MatchPlayerInjuryDetail;
}

export interface MatchSimulationContext {
  season?: number;
  worldSeed?: number;
  competitionName?: string;
  stageName?: string;
  homeRank?: number;
  awayRank?: number;
  leagueSize?: number;
  includeFullReport?: boolean;
  rng?: () => number;
  homeBehavioral?: MatchBehavioralModifiers;
  awayBehavioral?: MatchBehavioralModifiers;
  homeCoach?: CoachMatchProfile;
  awayCoach?: CoachMatchProfile;
  /** Optional frozen pre-match medical advisories (read-only; zero recalculation or RNG use). */
  homePreMatchMedicalAdvisories?: Readonly<Record<string, PreMatchMedicalAdvisory>>;
  awayPreMatchMedicalAdvisories?: Readonly<Record<string, PreMatchMedicalAdvisory>>;
  /** Optional pre-filtered senior squads to avoid rescanning all world players per match. */
  precomputedHomeSeniorSquad?: Player[];
  precomputedAwaySeniorSquad?: Player[];
  onSnapshotObservation?: (snapshot: ReadonlyCoachMatchSnapshot) => void;
}

export interface MatchSimulationOutput {
  seed: number;
  homeGoals: number;
  awayGoals: number;
  homeXg: number;
  awayXg: number;
  winnerClubId?: string;
  penaltiesScore?: string;
  events: MatchEvent[];
  playerMatchStats: Record<string, PlayerMatchStatSummary>;
  report?: MatchReport;
  coachProfiles?: {
    home: CoachMatchProfile;
    away: CoachMatchProfile;
  };
  coachMemory?: {
    home: CoachMatchMemory;
    away: CoachMatchMemory;
  };
}

interface SimPlayerState {
  player: Player;
  team: 'home' | 'away';
  slotIndex: number;
  slotPos: Position;
  role: PlayerRole;
  baseX: number; // unified pitch coords: home attacks 0->100, away attacks 100->0
  baseY: number;
  fitFactor: number;
  dayFormFactor: number;
  onPitch: boolean;
  started: boolean;
  sentOff: boolean;
  injured: boolean;
  injuryRounds: number;
  injuryFamily?: InjuryFamily;
  injurySeverity?: InjurySeverity;
  incapacitated?: boolean;
  injuryDetail?: MatchPlayerInjuryDetail;
  enteredMinute: number;
  exitedMinute: number;
  fitness: number;
  goals: number;
  assists: number;
  xg: number;
  xa: number;
  shots: number;
  shotsOnTarget: number;
  bigChancesMissed: number;
  keyPasses: number;
  passesAttempted: number;
  passesCompleted: number;
  dribblesWon: number;
  duelsWon: number;
  duelsLost: number;
  tackles: number;
  interceptions: number;
  foulsCommitted: number;
  saves: number;
  goalsConceded: number;
  yellowCards: number;
  redCards: number;
  offensiveActions: number;
  defensiveActions: number;
  sumX: number;
  sumY: number;
  posSamples: number;
  heatmap: number[]; // 6x4 = 24
}

export type TacticalAdjustableField = keyof Pick<
  TacticsConfig,
  'mentality' | 'pressing' | 'defensiveLine' | 'width' | 'tempo' | 'passingStyle'
>;

export type TacticalFieldDistribution<K extends TacticalAdjustableField = TacticalAdjustableField> =
  Partial<Record<TacticsConfig[K], number>>;

export type TacticalBlendMap = {
  [K in TacticalAdjustableField]: TacticalFieldDistribution<K>;
};

const WEIGHT_EPSILON = 1e-12;

function createInitialTacticalBlend(tactics: TacticsConfig): TacticalBlendMap {
  return {
    mentality: { [tactics.mentality]: 1.0 },
    pressing: { [tactics.pressing]: 1.0 },
    defensiveLine: { [tactics.defensiveLine]: 1.0 },
    width: { [tactics.width]: 1.0 },
    tempo: { [tactics.tempo]: 1.0 },
    passingStyle: { [tactics.passingStyle]: 1.0 },
  };
}

/**
 * Transitions a normalized categorical distribution toward `target` with weight `factor`,
 * preserving residual weights from all previous adjustments.
 *
 * Example with factor = 0.60:
 *   Initial: { A: 1.0 }
 *   A -> B:  { A: 0.40, B: 0.60 }
 *   B -> C:  { A: 0.16, B: 0.24, C: 0.60 }
 */
export function applyTacticalFieldTransition<K extends TacticalAdjustableField>(
  current: TacticalFieldDistribution<K>,
  target: TacticsConfig[K],
  factor: number,
): TacticalFieldDistribution<K> {
  const safeFactor = clamp(Number.isFinite(factor) ? factor : 1.0, 0, 1);
  if (safeFactor >= 1.0) {
    return { [target]: 1.0 } as TacticalFieldDistribution<K>;
  }

  const retainScale = 1 - safeFactor;
  const raw: TacticalFieldDistribution<K> = {};
  let sum = 0;

  for (const [key, weight] of Object.entries(current) as Array<
    [TacticsConfig[K], number | undefined]
  >) {
    if (typeof weight === 'number' && Number.isFinite(weight) && weight > 0) {
      const scaled = weight * retainScale;
      if (scaled > WEIGHT_EPSILON) {
        raw[key] = scaled;
        sum += scaled;
      }
    }
  }

  const nextTargetWeight = (raw[target] ?? 0) + safeFactor;
  raw[target] = nextTargetWeight;
  sum += safeFactor;

  if (sum <= 0) {
    return { [target]: 1.0 } as TacticalFieldDistribution<K>;
  }

  const normalized: TacticalFieldDistribution<K> = {};
  for (const [key, weight] of Object.entries(raw) as Array<
    [TacticsConfig[K], number | undefined]
  >) {
    if (typeof weight === 'number' && weight > WEIGHT_EPSILON) {
      normalized[key] = weight / sum;
    }
  }
  return normalized;
}

const TACTICAL_ADJUSTABLE_FIELDS: readonly TacticalAdjustableField[] = [
  'mentality',
  'pressing',
  'defensiveLine',
  'width',
  'tempo',
  'passingStyle',
];

/**
 * Execution-scaled progressive assimilation rate per match sequence for
 * categorical tactical instructions in `tacticalBlend`.
 * - execution <= 45 -> 0.018/seq (slowly converges toward intended order)
 * - execution = 72  -> 0.064/seq
 * - execution >= 99 -> 0.110/seq (rapidly locks onto intended order)
 */
export function computeTacticalAssimilationRatePerSeq(execution: number): number {
  const safeExec = Number.isFinite(execution) ? execution : 70;
  const norm = clamp((safeExec - 45) / 54, 0, 1);
  return 0.0065 + norm * 0.0345; // 0.0065/seq (45) .. 0.0410/seq (99)
}

/**
 * Advances a normalized tactical distribution a deterministic fraction `rate`
 * closer to `target`, eliminating permanent residual instructions over time.
 */
export function assimilateTacticalField<K extends TacticalAdjustableField>(
  current: TacticalFieldDistribution<K>,
  target: TacticsConfig[K],
  rate: number,
): { distribution: TacticalFieldDistribution<K>; changed: boolean } {
  const targetWeight = current[target] ?? 0;
  if (targetWeight >= 0.9999) {
    if (Object.keys(current).length === 1 && targetWeight === 1.0) {
      return { distribution: current, changed: false };
    }
    return {
      distribution: { [target]: 1.0 } as TacticalFieldDistribution<K>,
      changed: true,
    };
  }
  const safeRate = clamp(Number.isFinite(rate) ? rate : 0.05, 0, 1);
  if (safeRate <= 0) return { distribution: current, changed: false };
  const next = applyTacticalFieldTransition(current, target, safeRate);
  if ((next[target] ?? 0) >= 0.995) {
    return {
      distribution: { [target]: 1.0 } as TacticalFieldDistribution<K>,
      changed: true,
    };
  }
  return { distribution: next, changed: true };
}

/**
 * Computes mean assimilation percentage (0..100) across the 6 adjustable
 * tactical fields relative to the intended `rt.tactics`.
 */
export function computeTacticalAssimilationPct(
  tactics: Pick<TacticsConfig, TacticalAdjustableField>,
  tacticalBlend: TacticalBlendMap,
): number {
  let sum = 0;
  for (const field of TACTICAL_ADJUSTABLE_FIELDS) {
    const target = tactics[field];
    const dist = tacticalBlend[field] as Partial<Record<string, number>>;
    sum += clamp(dist[target] ?? 0, 0, 1);
  }
  return round1((sum / TACTICAL_ADJUSTABLE_FIELDS.length) * 100);
}

function assimilateTeamTacticalBlend(
  rt: TeamRuntime,
  execution: number,
  players: Record<string, Player>,
  steps = 1,
): void {
  if (!rt.hasPendingTacticalBlend) return;
  const perSeqRate = computeTacticalAssimilationRatePerSeq(execution);
  const rate = steps > 1 ? 1 - Math.pow(1 - perSeqRate, steps) : perSeqRate;
  let anyChanged = false;
  let metricsFieldChanged = false;
  let anyStillPending = false;

  const update = <K extends TacticalAdjustableField>(field: K, affectsMetrics: boolean) => {
    const res = assimilateTacticalField(
      rt.tacticalBlend[field],
      rt.tactics[field],
      rate,
    );
    if (res.changed) {
      rt.tacticalBlend[field] = res.distribution;
      anyChanged = true;
      if (affectsMetrics) metricsFieldChanged = true;
    }
    if ((res.distribution[rt.tactics[field]] ?? 0) < 0.9999) {
      anyStillPending = true;
    }
  };

  update('mentality', true);
  update('pressing', true);
  update('defensiveLine', true);
  update('width', true);
  update('passingStyle', true);
  update('tempo', false);

  rt.hasPendingTacticalBlend = anyStillPending;

  if (anyChanged && metricsFieldChanged) {
    const effectiveMetrics = computeEffectiveTacticalMetrics(
      rt.tactics,
      rt.tacticalBlend,
      players,
    );
    rt.attackPower = effectiveMetrics.attackPower;
    rt.midfieldControl = effectiveMetrics.midfieldControl;
    rt.defenseSolidity = effectiveMetrics.defenseSolidity;
    rt.pressingIntensity = effectiveMetrics.pressingIntensity;
    rt.compactness = effectiveMetrics.compactness;
    rt.widthSpread = effectiveMetrics.widthSpread;
  }
}

/**
 * Evaluates a numeric tactical effect over a normalized categorical distribution
 * by computing the weighted sum of `valueFn(category) * weight`.
 */
export function evalTacticalDistribution<K extends TacticalAdjustableField>(
  distribution: TacticalFieldDistribution<K>,
  valueFn: (value: TacticsConfig[K]) => number,
): number {
  let total = 0;
  for (const key in distribution) {
    const weight = distribution[key as TacticsConfig[K]];
    if (typeof weight === 'number' && Number.isFinite(weight) && weight > 0) {
      total += valueFn(key as TacticsConfig[K]) * weight;
    }
  }
  return total;
}

function evalTacticalNumber<K extends TacticalAdjustableField>(
  rt: TeamRuntime,
  field: K,
  valueFn: (value: TacticsConfig[K]) => number,
): number {
  return evalTacticalDistribution(rt.tacticalBlend[field], valueFn);
}

function getNormalizedDistributionEntries<K extends TacticalAdjustableField>(
  distribution: TacticalFieldDistribution<K>,
  fallback: TacticsConfig[K],
): Array<[TacticsConfig[K], number]> {
  const raw: Array<[TacticsConfig[K], number]> = [];
  let sum = 0;

  for (const key in distribution) {
    const weight = distribution[key as TacticsConfig[K]];
    if (typeof weight === 'number' && Number.isFinite(weight) && weight > WEIGHT_EPSILON) {
      raw.push([key as TacticsConfig[K], weight]);
      sum += weight;
    }
  }

  if (raw.length === 0 || sum <= 0) {
    return [[fallback, 1.0]];
  }

  for (let i = 0; i < raw.length; i++) {
    raw[i][1] /= sum;
  }
  return raw;
}

export interface EffectiveTacticalMetrics {
  attackPower: number;
  midfieldControl: number;
  defenseSolidity: number;
  pressingIntensity: number;
  compactness: number;
  widthSpread: number;
}

/**
 * Computes the expected team tactical metrics over the joint distribution of the
 * 5 categorical fields consumed by `computeTacticalMetrics()` (`mentality`,
 * `pressing`, `defensiveLine`, `width`, `passingStyle`).
 *
 * The distributions already incorporate `competencies.execution`; do NOT apply
 * `computeTacticalExecutionFactor()` again on the returned metrics.
 */
export function computeEffectiveTacticalMetrics(
  baseTactics: TacticsConfig,
  tacticalBlend: TacticalBlendMap,
  players: Record<string, Player>,
): EffectiveTacticalMetrics {
  const mentalityEntries = getNormalizedDistributionEntries<'mentality'>(
    tacticalBlend.mentality,
    baseTactics.mentality,
  );
  const pressingEntries = getNormalizedDistributionEntries<'pressing'>(
    tacticalBlend.pressing,
    baseTactics.pressing,
  );
  const defensiveLineEntries = getNormalizedDistributionEntries<'defensiveLine'>(
    tacticalBlend.defensiveLine,
    baseTactics.defensiveLine,
  );
  const widthEntries = getNormalizedDistributionEntries<'width'>(
    tacticalBlend.width,
    baseTactics.width,
  );
  const passingStyleEntries = getNormalizedDistributionEntries<'passingStyle'>(
    tacticalBlend.passingStyle,
    baseTactics.passingStyle,
  );

  const base = precomputeTacticalMetricsBase(baseTactics, players);
  const compactnessByKey = new Map<string, number>();

  let attackPower = 0;
  let midfieldControl = 0;
  let defenseSolidity = 0;
  let pressingIntensity = 0;
  let compactness = 0;
  let widthSpread = 0;
  let totalWeight = 0;

  for (const [mentality, wm] of mentalityEntries) {
    const mentalityAtkMod =
      mentality === 'pressao_total'
        ? 9
        : mentality === 'ofensiva'
          ? 5
          : mentality === 'defensiva'
            ? -6
            : 0;
    const mentalityDefMod =
      mentality === 'defensiva'
        ? 7
        : mentality === 'pressao_total'
          ? -7
          : mentality === 'ofensiva'
            ? -3
            : 0;
    const mAtk = Math.min(99, Math.max(40, Math.round(base.atkAvg + mentalityAtkMod + base.roleAtkMod)));
    const mDef = Math.min(99, Math.max(40, Math.round(base.defAvg + mentalityDefMod + base.roleDefMod)));

    for (const [pressing, wp] of pressingEntries) {
      const wmp = wm * wp;
      if (wmp <= WEIGHT_EPSILON) continue;
      const pressBaseMod = pressing === 'gegenpress' ? 86 : pressing === 'padrao' ? 64 : 44;

      for (const [defensiveLine, wd] of defensiveLineEntries) {
        const wmpd = wmp * wd;
        if (wmpd <= WEIGHT_EPSILON) continue;
        const linePressMod = defensiveLine === 'alta' ? 7 : defensiveLine === 'baixa' ? -8 : 0;
        const mPress = Math.min(
          99,
          Math.max(
            35,
            Math.round(pressBaseMod + linePressMod + base.paceAvgOffset + base.rolePressMod),
          ),
        );
        const compKey = `${mentality}|${defensiveLine}`;
        let mComp = compactnessByKey.get(compKey);
        if (mComp === undefined) {
          mComp = computeCompactnessFromBase(base, mentality, defensiveLine);
          compactnessByKey.set(compKey, mComp);
        }

        for (const [width, ww] of widthEntries) {
          const wmpdw = wmpd * ww;
          if (wmpdw <= WEIGHT_EPSILON) continue;
          const mWidth = Math.min(
            96,
            Math.max(
              42,
              Math.round((width === 'larga' ? 88 : width === 'estreita' ? 54 : 71) + base.roleWidthMod),
            ),
          );

          for (const [passingStyle, wps] of passingStyleEntries) {
            const jw = wmpdw * wps;
            if (jw <= WEIGHT_EPSILON) continue;

            const passingMidMod = passingStyle === 'curto' ? 5 : passingStyle === 'direto' ? -4 : 1;
            const mMid = Math.min(
              99,
              Math.max(40, Math.round(base.midAvg + passingMidMod + base.roleMidMod)),
            );

            attackPower += mAtk * jw;
            midfieldControl += mMid * jw;
            defenseSolidity += mDef * jw;
            pressingIntensity += mPress * jw;
            compactness += mComp * jw;
            widthSpread += mWidth * jw;
            totalWeight += jw;
          }
        }
      }
    }
  }

  if (totalWeight <= 0) {
    const fallback = computeTacticalMetrics(baseTactics, players);
    return {
      attackPower: fallback.attackPower,
      midfieldControl: fallback.midfieldControl,
      defenseSolidity: fallback.defenseSolidity,
      pressingIntensity: fallback.pressingIntensity,
      compactness: fallback.compactness,
      widthSpread: fallback.widthSpread,
    };
  }

  return {
    attackPower: attackPower / totalWeight,
    midfieldControl: midfieldControl / totalWeight,
    defenseSolidity: defenseSolidity / totalWeight,
    pressingIntensity: pressingIntensity / totalWeight,
    compactness: compactness / totalWeight,
    widthSpread: widthSpread / totalWeight,
  };
}

/**
 * Computes late-game tactical urgency scaled proportionally by the effective
 * `mentality` distribution when protecting a lead (minute >= 72, scoreDiff > 0).
 */
export function computeLateLeadUrgency(
  mentalityDist: TacticalFieldDistribution<'mentality'>,
  minute: number,
  scoreDiff: number,
): { urgencyAtk: number; urgencyDef: number } {
  if (minute >= 60 && scoreDiff < 0) {
    return {
      urgencyAtk: Math.min(4.5, Math.abs(scoreDiff) * 2.2),
      urgencyDef: -Math.min(3.5, Math.abs(scoreDiff) * 1.6),
    };
  }
  if (minute >= 72 && scoreDiff > 0) {
    const nonPressaoShare = evalTacticalDistribution(mentalityDist, (m) =>
      m !== 'pressao_total' ? 1 : 0,
    );
    return {
      urgencyAtk: nonPressaoShare === 0 ? 0 : -2.2 * nonPressaoShare,
      urgencyDef: nonPressaoShare === 0 ? 0 : 2.8 * nonPressaoShare,
    };
  }
  return { urgencyAtk: 0, urgencyDef: 0 };
}

/**
 * Computes effective role-adjusted slot coordinates over the joint distribution
 * of `mentality`, `defensiveLine`, and `width` for incoming substitutes.
 */
export function computeEffectiveRoleAdjustedCoord(
  slot: FormationSlot,
  role: PlayerRole,
  baseTactics: TacticsConfig,
  tacticalBlend: Pick<TacticalBlendMap, 'mentality' | 'defensiveLine' | 'width'>,
  side: 'home' | 'away',
): { x: number; y: number } {
  const mentalityEntries = getNormalizedDistributionEntries<'mentality'>(
    tacticalBlend.mentality,
    baseTactics.mentality,
  );
  const defensiveLineEntries = getNormalizedDistributionEntries<'defensiveLine'>(
    tacticalBlend.defensiveLine,
    baseTactics.defensiveLine,
  );
  const widthEntries = getNormalizedDistributionEntries<'width'>(
    tacticalBlend.width,
    baseTactics.width,
  );

  let xSum = 0;
  let ySum = 0;
  let totalWeight = 0;

  for (const [mentality, wm] of mentalityEntries) {
    for (const [defensiveLine, wd] of defensiveLineEntries) {
      const wmd = wm * wd;
      if (wmd <= WEIGHT_EPSILON) continue;
      for (const [width, ww] of widthEntries) {
        const jw = wmd * ww;
        if (jw <= WEIGHT_EPSILON) continue;
        const coord = computeRoleAdjustedCoord(
          slot,
          role,
          {
            ...baseTactics,
            mentality,
            defensiveLine,
            width,
          },
          side,
        );
        xSum += coord.x * jw;
        ySum += coord.y * jw;
        totalWeight += jw;
      }
    }
  }

  if (totalWeight <= 0) {
    return computeRoleAdjustedCoord(slot, role, baseTactics, side);
  }

  return {
    x: xSum / totalWeight,
    y: ySum / totalWeight,
  };
}

interface TeamRuntime {
  side: 'home' | 'away';
  club: Club;
  /** Valid intended categorical configuration requested by the club/coach. */
  tactics: TacticsConfig;
  /**
   * Normalized weighted categorical distribution representing the effective
   * tactical state accumulated across all adjustments scaled by `execution`.
   * Pre-match configuration starts at 100% weight on the starting category.
   */
  tacticalBlend: TacticalBlendMap;
  /** Fast-path flag indicating at least one tactical field is still assimilating toward rt.tactics. */
  hasPendingTacticalBlend: boolean;
  attackPower: number;
  midfieldControl: number;
  defenseSolidity: number;
  pressingIntensity: number;
  compactness: number;
  widthSpread: number;
  /** Temporary deterministic cohesion multiplier applied after a formation change (0.952..1.0). */
  formationCohesionFactor: number;
  hasLeader: boolean;
  lineup: SimPlayerState[]; // all players who started or came on
  bench: Player[];
  subsUsed: number;
  subWindowsUsed: number;
  lastSubWindowMinute: number | null;
  lastFormationChangeMinute: number | null;
  formationChangesUsed: number;
  fixtureId?: string;
  stats: MatchTeamStats;
  possessionUnits: number;
  corridorCounts: { left: number; center: number; right: number };
  teamHeatmap: number[]; // 10x6 = 60
  competitiveNeed: number; // 0..1 urgency from league standing / knockout
  behavioral?: MatchBehavioralModifiers;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function getThird(x: number): PitchThird {
  if (x < 33.34) return 'def';
  if (x > 66.66) return 'atk';
  return 'mid';
}

function getCorridor(y: number): PitchCorridor {
  if (y < 33.34) return 'esquerdo';
  if (y > 66.66) return 'direito';
  return 'central';
}

function addSpatialSample(
  p: SimPlayerState,
  teamRt: TeamRuntime,
  x: number,
  y: number,
  weight = 1,
): void {
  const cx = clamp(x, 2, 98);
  const cy = clamp(y, 3, 97);
  p.sumX += cx * weight;
  p.sumY += cy * weight;
  p.posSamples += weight;

  const pCol = clamp(Math.floor((cx / 100) * 6), 0, 5);
  const pRow = clamp(Math.floor((cy / 100) * 4), 0, 3);
  p.heatmap[pRow * 6 + pCol] += weight;

  const tCol = clamp(Math.floor((cx / 100) * 10), 0, 9);
  const tRow = clamp(Math.floor((cy / 100) * 6), 0, 5);
  teamRt.teamHeatmap[tRow * 10 + tCol] += weight;
}

function computeRoleAdjustedCoord(
  slot: FormationSlot,
  role: PlayerRole,
  tactics: TacticsConfig,
  side: 'home' | 'away',
): { x: number; y: number } {
  const adj = getAdjustedSlotCoordinates(slot, tactics);
  let x = adj.x;
  let y = adj.y;

  if (slot.position !== 'GOL') {
    if (role === 'Lateral Ofensivo') x += 6;
    else if (role === 'Volante Primeiro') x -= 4;
    else if (role === 'Box-to-Box') x += 2;
    else if (role === 'Armador Avançado') x += 4;
    else if (role === 'Falso 9') x -= 5;
    else if (role === 'Centroavante Fixo') x += 3;
    else if (role === 'Ponta Invertido') {
      y = y < 50 ? y + 7 : y - 7;
      x += 2;
    } else if (role === 'Extremo Clássico') {
      y = y < 50 ? Math.max(8, y - 4) : Math.min(92, y + 4);
    }
    x = clamp(x, 12, 92);
    y = clamp(y, 6, 94);
  }

  if (side === 'home') {
    return { x, y };
  }
  return { x: 100 - x, y: 100 - y };
}

function getEffectiveFormFactor(player: Player): number {
  if (!player.form || player.form.length === 0) return 1.0;
  const recent = player.form.slice(-5);
  const avg = recent.reduce((acc, r) => acc + r, 0) / recent.length;
  return clamp(1 + (avg - 6.6) * 0.035, 0.92, 1.08);
}

function getPlayerDayFactor(
  player: Player,
  rng: () => number,
  behavioral?: MatchBehavioralModifiers,
): number {
  const form = getEffectiveFormFactor(player);
  const morale = 0.94 + (clamp(player.morale, 20, 100) / 100) * 0.1;
  const inconsistentSwing = player.specialTraits?.includes('Inconsistente')
    ? (rng() - 0.5) * 0.12
    : (rng() - 0.5) * 0.035;
  const pMod = behavioral?.playerModifiers[player.id];
  const focusShift = pMod ? pMod.focusMod + pMod.tacticalAdaptMod * 0.6 : 0;
  return clamp(form * morale + inconsistentSwing + focusShift, 0.84, 1.15);
}

function getCurrentEffectiveness(
  p: SimPlayerState,
  isBigMatch: boolean,
  isClutchMinute: boolean,
  behavioral?: MatchBehavioralModifiers,
): number {
  const fitnessFactor = 0.72 + (clamp(p.fitness, 25, 100) / 100) * 0.28;
  let traitMult = 1.0;
  if (isClutchMinute && p.player.specialTraits?.includes('Decisivo')) {
    traitMult += 0.045;
  }
  if (isBigMatch && p.player.specialTraits?.includes('Bom em jogos decisivos')) {
    traitMult += 0.05;
  }
  if ((isBigMatch || isClutchMinute) && p.player.specialTraits?.includes('Treme em grandes jogos')) {
    traitMult -= 0.055;
  }
  const pMod = behavioral?.playerModifiers[p.player.id];
  if (pMod && (isBigMatch || isClutchMinute)) {
    traitMult += pMod.resilienceMod;
  }
  const injuryPenalty =
    p.incapacitated
      ? 0.0
      : p.injurySeverity === 'monitoring'
        ? 0.88
        : p.injurySeverity === 'discomfort'
          ? 0.94
          : 1.0;
  return p.fitFactor * p.dayFormFactor * fitnessFactor * traitMult * injuryPenalty;
}

function buildTeamRuntime(
  side: 'home' | 'away',
  club: Club,
  players: Record<string, Player>,
  rng: () => number,
  rank?: number,
  leagueSize?: number,
  isKnockout?: boolean,
  behavioral?: MatchBehavioralModifiers,
  fixtureId?: string,
  fixtureRound?: number,
  fixtureSeason?: number,
  precomputedSeniorSquad?: Player[],
): TeamRuntime {
  const tactics = club.tactics;
  const formation: FormationKey = FORMATION_SLOTS[tactics.formation] ? tactics.formation : '4-3-3';
  const slots = FORMATION_SLOTS[formation];
  const allSeniorSquad =
    precomputedSeniorSquad ??
    Object.values(players).filter(
      (p) => p.clubId === club.id && isSeniorSquadPlayer(p),
    );
  const behaviorAvailableSenior = allSeniorSquad.filter(
    (p) => !isPlayerUnavailableBehaviorally(p, fixtureRound, fixtureSeason),
  );
  const eligibleSenior = behaviorAvailableSenior.filter(
    (p) => !isPlayerUnavailableDueToInjury(p),
  );
  // Never fall back to medically or behaviorally unavailable players; play short-handed if < 11 eligible
  const clubSeniorSquad = eligibleSenior;

  // Resolve valid starters (up to 11), strictly enforcing club bond, active senior status, and availability
  const isValidTeamPlayer = (p: Player | undefined): p is Player =>
    Boolean(
      p &&
        p.clubId === club.id &&
        isPlayerActive(p) &&
        isSeniorSquadPlayer(p) &&
        !isPlayerUnavailableDueToInjury(p) &&
        !isPlayerUnavailableBehaviorally(p, fixtureRound, fixtureSeason),
    );

  const resolvedStarters: Player[] = [];
  const usedIds = new Set<string>();
  for (let i = 0; i < slots.length; i++) {
    const id = tactics.starterIds?.[i];
    const p = id ? players[id] : undefined;
    if (isValidTeamPlayer(p) && !usedIds.has(p.id)) {
      resolvedStarters.push(p);
      usedIds.add(p.id);
    } else {
      resolvedStarters.push(undefined as unknown as Player);
    }
  }

  if (resolvedStarters.some((p) => !p)) {
    const auto = autoPickBestLineup(clubSeniorSquad, formation, fixtureRound, fixtureSeason);
    for (let i = 0; i < slots.length; i++) {
      if (!resolvedStarters[i]) {
        const fallbackId = auto.starterIds[i];
        const fallbackPlayer = fallbackId ? players[fallbackId] : undefined;
        const candidate =
          (fallbackId && !usedIds.has(fallbackId) && isValidTeamPlayer(fallbackPlayer)
            ? fallbackPlayer
            : undefined) || clubSeniorSquad.find((p) => !usedIds.has(p.id));
        if (candidate) {
          resolvedStarters[i] = candidate;
          usedIds.add(candidate.id);
        }
      }
    }
  }

  const validStarters = resolvedStarters.filter(Boolean);
  const bench: Player[] = [];
  for (const id of tactics.benchIds || []) {
    const p = players[id];
    if (isValidTeamPlayer(p) && !usedIds.has(p.id)) {
      bench.push(p);
      usedIds.add(p.id);
    }
  }
  if (bench.length < 5) {
    for (const p of clubSeniorSquad) {
      if (!usedIds.has(p.id) && bench.length < 7) {
        bench.push(p);
        usedIds.add(p.id);
      }
    }
  }

  const effectiveTactics: TacticsConfig = {
    ...tactics,
    formation,
    starterIds: validStarters.map((p) => p.id),
    benchIds: bench.map((p) => p.id),
  };

  const metrics = computeTacticalMetrics(effectiveTactics, players);

  const lineup: SimPlayerState[] = validStarters.map((player, idx) => {
    const slot = slots[idx] || slots[slots.length - 1];
    const role = tactics.slotRoles?.[idx] || slot.defaultRole;
    const coord = computeRoleAdjustedCoord(slot, role, effectiveTactics, side);
    const fitFactor = getPositionFitFactor(player, slot.position);
    return {
      player,
      team: side,
      slotIndex: idx,
      slotPos: slot.position,
      role,
      baseX: coord.x,
      baseY: coord.y,
      fitFactor,
      dayFormFactor: getPlayerDayFactor(player, rng, behavioral),
      onPitch: true,
      started: true,
      sentOff: false,
      injured: false,
      injuryRounds: 0,
      enteredMinute: 0,
      exitedMinute: 90,
      fitness: clamp(player.fitness ?? 90, 45, 100),
      goals: 0,
      assists: 0,
      xg: 0,
      xa: 0,
      shots: 0,
      shotsOnTarget: 0,
      bigChancesMissed: 0,
      keyPasses: 0,
      passesAttempted: 0,
      passesCompleted: 0,
      dribblesWon: 0,
      duelsWon: 0,
      duelsLost: 0,
      tackles: 0,
      interceptions: 0,
      foulsCommitted: 0,
      saves: 0,
      goalsConceded: 0,
      yellowCards: 0,
      redCards: 0,
      offensiveActions: 0,
      defensiveActions: 0,
      sumX: 0,
      sumY: 0,
      posSamples: 0,
      heatmap: new Array(24).fill(0),
    };
  });

  const hasLeader = lineup.some((p) => p.player.specialTraits?.includes('Líder nato'));

  let competitiveNeed = isKnockout ? 0.85 : 0.45;
  if (rank && leagueSize && leagueSize > 4) {
    if (rank <= 4 || rank >= leagueSize - 3) competitiveNeed = 0.78;
    else competitiveNeed = 0.45;
  }

  return {
    side,
    club,
    tactics: effectiveTactics,
    tacticalBlend: createInitialTacticalBlend(effectiveTactics),
    hasPendingTacticalBlend: false,
    attackPower: metrics.attackPower,
    midfieldControl: metrics.midfieldControl,
    defenseSolidity: metrics.defenseSolidity,
    pressingIntensity: metrics.pressingIntensity,
    compactness: metrics.compactness,
    widthSpread: metrics.widthSpread,
    formationCohesionFactor: 1.0,
    hasLeader,
    lineup,
    bench,
    subsUsed: 0,
    subWindowsUsed: 0,
    lastSubWindowMinute: null,
    lastFormationChangeMinute: null,
    formationChangesUsed: 0,
    fixtureId,
    stats: {
      possessionPct: 50,
      shots: 0,
      shotsOnTarget: 0,
      shotsOffTarget: 0,
      bigChances: 0,
      bigChancesMissed: 0,
      xg: 0,
      passesAttempted: 0,
      passesCompleted: 0,
      passAccuracyPct: 0,
      tackles: 0,
      interceptions: 0,
      corners: 0,
      fouls: 0,
      yellowCards: 0,
      redCards: 0,
      saves: 0,
      substitutionsUsed: 0,
      counterAttacks: 0,
      setPieces: 0,
    },
    possessionUnits: 0,
    corridorCounts: { left: 0, center: 0, right: 0 },
    teamHeatmap: new Array(60).fill(0),
    competitiveNeed,
    behavioral,
  };
}

function getActivePlayers(rt: TeamRuntime): SimPlayerState[] {
  return rt.lineup.filter((p) => p.onPitch && !p.sentOff && !p.incapacitated);
}

function getActiveOutfield(rt: TeamRuntime): SimPlayerState[] {
  return rt.lineup.filter(
    (p) => p.onPitch && !p.sentOff && !p.incapacitated && p.slotPos !== 'GOL',
  );
}

function getActiveGoalkeeper(rt: TeamRuntime): SimPlayerState | undefined {
  const active = getActivePlayers(rt);
  return active.find((p) => p.slotPos === 'GOL') || active[0];
}

function weightedPick<T>(items: T[], weights: number[], rng: () => number): T {
  let total = 0;
  for (let i = 0; i < weights.length; i++) {
    total += Math.max(0.01, weights[i]);
  }
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= Math.max(0.01, weights[i]);
    if (r <= 0) return items[i];
  }
  return items[items.length - 1];
}

function computeLiveStrength(
  rt: TeamRuntime,
  isBigMatch: boolean,
  isClutch: boolean,
  scoreDiff: number,
  minute: number,
): { atk: number; mid: number; def: number; press: number; activeCount: number } {
  const active = getActivePlayers(rt);
  const activeCount = active.length;
  const redPenalty = activeCount < 11 ? 1 - (11 - activeCount) * 0.115 : 1.0;
  const avgFitness =
    active.reduce((s, p) => s + p.fitness, 0) / Math.max(1, activeCount);
  const staminaScale = 0.84 + (avgFitness / 100) * 0.16;
  const leaderBonus =
    (rt.hasLeader ? 1.015 : 1.0) +
    (rt.behavioral ? rt.behavioral.leadershipAuraMod * 0.65 + rt.behavioral.teamCohesionMod : 0);

  let avgEff = 0;
  for (const p of active) {
    avgEff += getCurrentEffectiveness(p, isBigMatch, isClutch, rt.behavioral);
  }
  avgEff /= Math.max(1, activeCount);

  // Scoreline tactical urgency late in match
  const { urgencyAtk, urgencyDef } = computeLateLeadUrgency(
    rt.tacticalBlend.mentality,
    minute,
    scoreDiff,
  );

  const needBoost = (rt.competitiveNeed - 0.5) * 2.4;
  const cohesion = rt.formationCohesionFactor;

  return {
    atk: (rt.attackPower + urgencyAtk + needBoost) * avgEff * staminaScale * redPenalty * leaderBonus * cohesion,
    mid: (rt.midfieldControl + needBoost * 0.6) * avgEff * staminaScale * redPenalty * leaderBonus * cohesion,
    def: (rt.defenseSolidity + urgencyDef + needBoost * 0.5) * avgEff * staminaScale * redPenalty * leaderBonus * cohesion,
    press: rt.pressingIntensity * staminaScale * redPenalty * cohesion,
    activeCount,
  };
}

function pickCorridorForTeam(rt: TeamRuntime, rng: () => number): PitchCorridor {
  const active = getActiveOutfield(rt);
  let leftQuality = 65;
  let rightQuality = 65;
  let centerQuality = 65;

  const leftPlayers = active.filter((p) => p.slotPos === 'LE' || p.slotPos === 'PE');
  const rightPlayers = active.filter((p) => p.slotPos === 'LD' || p.slotPos === 'PD');
  const centerPlayers = active.filter((p) => p.slotPos === 'MEI' || p.slotPos === 'MC' || p.slotPos === 'ATA');

  if (leftPlayers.length) {
    leftQuality = leftPlayers.reduce((s, p) => s + p.player.overall, 0) / leftPlayers.length;
  }
  if (rightPlayers.length) {
    rightQuality = rightPlayers.reduce((s, p) => s + p.player.overall, 0) / rightPlayers.length;
  }
  if (centerPlayers.length) {
    centerQuality = centerPlayers.reduce((s, p) => s + p.player.overall, 0) / centerPlayers.length;
  }

  const widthNorm = clamp((rt.widthSpread - 71) / 20, -1.35, 1.25);
  const wideBonus =
    evalTacticalNumber(rt, 'width', (w) =>
      w === 'larga' ? 1.35 : w === 'estreita' ? 0.72 : 1.0,
    ) * (1 + widthNorm * 0.14);
  const centerBonus =
    evalTacticalNumber(rt, 'width', (w) =>
      w === 'estreita' ? 1.38 : w === 'larga' ? 0.8 : 1.05,
    ) * (1 - widthNorm * 0.10);

  const weights = [
    wideBonus * (0.7 + leftQuality / 160),
    centerBonus * (0.85 + centerQuality / 160),
    wideBonus * (0.7 + rightQuality / 160),
  ];
  return weightedPick<PitchCorridor>(['esquerdo', 'central', 'direito'], weights, rng);
}

function corridorToY(corridor: PitchCorridor, side: 'home' | 'away', rng: () => number): number {
  // Corridor is relative to the pitch (0 top/left -> 100 bottom/right)
  if (corridor === 'esquerdo') {
    return side === 'home' ? 10 + rng() * 22 : 68 + rng() * 22;
  }
  if (corridor === 'direito') {
    return side === 'home' ? 68 + rng() * 22 : 10 + rng() * 22;
  }
  return 34 + rng() * 32;
}

function pickBuilder(rt: TeamRuntime, rng: () => number): SimPlayerState {
  const active = getActivePlayers(rt);
  const weights = active.map((p) => {
    let w =
      p.slotPos === 'ZAG'
        ? 3.4
        : p.slotPos === 'VOL'
          ? 3.8
          : p.slotPos === 'LD' || p.slotPos === 'LE'
            ? 2.8
            : p.slotPos === 'MC'
              ? 2.6
              : p.slotPos === 'GOL'
                ? evalTacticalNumber(rt, 'passingStyle', (ps) => (ps === 'curto' ? 1.9 : 1.2))
                : 0.7;
    if (p.role === 'Zagueiro Construtor' || p.role === 'Volante Primeiro') w *= 1.25;
    if (
      p.player.playingProfile === 'Zagueiro Construtor' ||
      p.player.playingProfile === 'Volante Construtor'
    ) {
      w *= 1.2;
    }
    return w * (0.7 + p.player.attributes.passing / 160);
  });
  return weightedPick(active, weights, rng);
}

function pickProgressor(
  rt: TeamRuntime,
  corridor: PitchCorridor,
  rng: () => number,
): SimPlayerState {
  const active = getActiveOutfield(rt);
  const weights = active.map((p) => {
    let w =
      p.slotPos === 'MC' || p.slotPos === 'VOL'
        ? 3.5
        : p.slotPos === 'MEI'
          ? 3.4
          : p.slotPos === 'PE' || p.slotPos === 'PD'
            ? 2.7
            : p.slotPos === 'LE' || p.slotPos === 'LD'
              ? 2.3
              : 1.0;

    if (corridor === 'esquerdo' && (p.slotPos === 'LE' || p.slotPos === 'PE')) w *= 1.75;
    if (corridor === 'direito' && (p.slotPos === 'LD' || p.slotPos === 'PD')) w *= 1.75;
    if (corridor === 'central' && (p.slotPos === 'MC' || p.slotPos === 'MEI' || p.slotPos === 'VOL')) {
      w *= 1.5;
    }
    if (p.role === 'Box-to-Box' || p.role === 'Armador Avançado') w *= 1.2;
    return w * (0.65 + (p.player.attributes.passing + p.player.attributes.dribbling) / 260);
  });
  return weightedPick(active, weights, rng);
}

function pickCreator(
  rt: TeamRuntime,
  corridor: PitchCorridor,
  rng: () => number,
): SimPlayerState {
  const active = getActiveOutfield(rt);
  const weights = active.map((p) => {
    let w =
      p.slotPos === 'MEI'
        ? 4.4
        : p.slotPos === 'PE' || p.slotPos === 'PD'
          ? 3.6
          : p.slotPos === 'MC'
            ? 3.0
            : p.slotPos === 'LE' || p.slotPos === 'LD'
              ? 2.1
              : p.slotPos === 'ATA'
                ? 1.7
                : 0.7;

    if (corridor === 'esquerdo' && (p.slotPos === 'PE' || p.slotPos === 'LE')) w *= 1.6;
    if (corridor === 'direito' && (p.slotPos === 'PD' || p.slotPos === 'LD')) w *= 1.6;
    if (corridor === 'central' && (p.slotPos === 'MEI' || p.slotPos === 'MC')) w *= 1.45;
    if (p.role === 'Armador Avançado' || p.role === 'Lateral Ofensivo' || p.role === 'Extremo Clássico' || p.role === 'Falso 9') {
      w *= 1.25;
    }
    if (p.player.playingProfile === 'Armador') w *= 1.2;
    if (p.player.specialTraits?.includes('Individualista')) w *= 0.82;
    return w * (0.65 + (p.player.attributes.vision * 0.55 + p.player.attributes.passing * 0.45) / 140);
  });
  return weightedPick(active, weights, rng);
}

function pickShooter(
  rt: TeamRuntime,
  excludeId: string | null,
  isSetPiece: boolean,
  rng: () => number,
): SimPlayerState {
  const active = getActiveOutfield(rt);
  const pool = active.length > 1 && excludeId ? active.filter((p) => p.player.id !== excludeId) : active;
  const weights = pool.map((p) => {
    let w = isSetPiece
      ? p.slotPos === 'ATA'
        ? 4.2
        : p.slotPos === 'ZAG'
          ? 3.4
          : p.slotPos === 'PE' || p.slotPos === 'PD' || p.slotPos === 'MEI'
            ? 2.2
            : 1.1
      : p.slotPos === 'ATA'
        ? 6.0
        : p.slotPos === 'PE' || p.slotPos === 'PD'
          ? 4.1
          : p.slotPos === 'MEI'
            ? 3.2
            : p.slotPos === 'MC'
              ? 1.8
              : p.slotPos === 'LE' || p.slotPos === 'LD'
                ? 0.7
                : 0.35;

    if (p.role === 'Centroavante Fixo' || p.role === 'Ponta Invertido') w *= 1.22;
    if (
      p.player.playingProfile === 'Finalizador' ||
      p.player.playingProfile === 'Centroavante de Referência'
    ) {
      w *= 1.2;
    }
    if (p.player.specialTraits?.includes('Individualista')) w *= 1.18;
    const attrScore = isSetPiece
      ? (p.player.attributes.strength * 0.55 + p.player.attributes.finishing * 0.45) / 130
      : (p.player.attributes.finishing * 0.65 + p.player.attributes.pace * 0.2 + p.player.attributes.dribbling * 0.15) / 120;
    return w * (0.65 + attrScore);
  });
  return weightedPick(pool, weights, rng);
}

function pickDefender(
  rt: TeamRuntime,
  zone: PitchThird,
  corridor: PitchCorridor,
  rng: () => number,
): SimPlayerState {
  const active = getActiveOutfield(rt);
  const weights = active.map((p) => {
    let w =
      p.slotPos === 'ZAG'
        ? 3.8
        : p.slotPos === 'VOL'
          ? 3.5
          : p.slotPos === 'LD' || p.slotPos === 'LE'
            ? 2.9
            : p.slotPos === 'MC'
              ? 2.3
              : 0.9;

    // Pressers higher up when zone is opponent's defensive third
    const isHighPressZone =
      (rt.side === 'home' && zone === 'atk') || (rt.side === 'away' && zone === 'def');
    if (isHighPressZone) {
      if (p.slotPos === 'ATA' || p.slotPos === 'PE' || p.slotPos === 'PD' || p.slotPos === 'MEI') {
        w *= 2.4;
      } else if (p.slotPos === 'ZAG') {
        w *= 0.35;
      }
    }

    if (corridor === 'esquerdo' && (p.slotPos === 'LD' || p.slotPos === 'LE')) w *= 1.35;
    if (corridor === 'direito' && (p.slotPos === 'LD' || p.slotPos === 'LE')) w *= 1.35;
    if (p.role === 'Volante Primeiro' || p.role === 'Zagueiro Rebatedor') w *= 1.2;
    if (
      p.player.playingProfile === 'Zagueiro Destruidor' ||
      p.player.playingProfile === 'Volante Marcador' ||
      p.player.playingProfile === 'Zagueiro de Antecipação'
    ) {
      w *= 1.2;
    }
    return w * (0.65 + (p.player.attributes.tackling + p.player.attributes.marking) / 250);
  });
  return weightedPick(active, weights, rng);
}

function applyFitnessDrain(
  rt: TeamRuntime,
  deltaMinutes: number,
): void {
  const pressDrain = evalTacticalNumber(rt, 'pressing', (p) =>
    p === 'gegenpress' ? 1.28 : p === 'contencao' ? 0.82 : 1.0,
  );
  const tempoDrain = evalTacticalNumber(rt, 'tempo', (t) =>
    t === 'veloz' ? 1.15 : t === 'lento' ? 0.88 : 1.0,
  );
  const mentalityDrain = evalTacticalNumber(rt, 'mentality', (m) =>
    m === 'pressao_total' ? 1.14 : m === 'defensiva' ? 0.92 : 1.0,
  );

  for (const p of rt.lineup) {
    if (!p.onPitch || p.sentOff) continue;
    const posMult = p.slotPos === 'GOL' ? 0.25 : p.slotPos === 'ZAG' ? 0.78 : 1.05;
    const staminaResistance = clamp(1.32 - (p.player.attributes.stamina / 100) * 0.58, 0.7, 1.18);
    const proMult = p.player.specialTraits?.includes('Profissional exemplar') ? 0.88 : 1.0;
    const drain = (deltaMinutes / 90) * 18.5 * posMult * staminaResistance * pressDrain * tempoDrain * mentalityDrain * proMult;
    p.fitness = Math.max(42, p.fitness - drain);
  }
}

/**
 * Single unified substitution committer for both voluntary coach substitutions
 * and forced injury replacements.
 * - Updates rt.tactics.starterIds, benchIds, and rt.hasLeader
 * - Recalculates effective tactical metrics so the incoming player's attributes take effect
 * - Tracks 3 substitution windows (halftime minute === 45 is exempt; forced injury subs
 *   respect the 5-sub cap and do not break already-used windows if same minute)
 * - Uses deterministic event-scoped seed for dayFormFactor so coachCtx.rng is never mutated
 */
function commitSubstitution(params: {
  rt: TeamRuntime;
  outPlayer: SimPlayerState;
  inPlayer: Player;
  minute: number;
  players: Record<string, Player>;
  events: MatchEvent[];
  isForced: boolean;
  execution?: number;
  newFormation?: FormationKey;
  slotAssignments?: Array<{
    slotIndex: number;
    playerId: string;
    role?: PlayerRole;
  }>;
}): void {
  const {
    rt,
    outPlayer,
    inPlayer,
    minute,
    players,
    events,
    isForced,
    execution,
    newFormation,
    slotAssignments,
  } = params;
  const hasReorg = newFormation !== undefined || slotAssignments !== undefined;
  const prevFormation = rt.tactics.formation;
  const effectiveFormation: FormationKey = newFormation ?? prevFormation;
  const targetSlots = FORMATION_SLOTS[effectiveFormation];
  const isFormationShift = effectiveFormation !== prevFormation;

  // Pre-resolve reorganization assignments BEFORE mutating any runtime state (atomicity).
  let resolvedReorg: FormationSlotAssignment[] | null = null;
  let inAssignment: FormationSlotAssignment | null = null;
  if (hasReorg) {
    const remainingActive = getActivePlayers(rt).filter((p) => p.player.id !== outPlayer.player.id);
    const remainingById = new Map(remainingActive.map((p) => [p.player.id, p]));
    if (slotAssignments !== undefined) {
      resolvedReorg = slotAssignments.map((entry) => {
        const slot = targetSlots[entry.slotIndex];
        const isIncoming = entry.playerId === inPlayer.id;
        const playerObj = isIncoming ? inPlayer : remainingById.get(entry.playerId)!.player;
        const prevRole = isIncoming ? slot.defaultRole : remainingById.get(entry.playerId)!.role;
        const role: PlayerRole =
          entry.role && isRoleCompatibleWithPosition(entry.role, slot.position)
            ? entry.role
            : isRoleCompatibleWithPosition(prevRole, slot.position)
              ? prevRole
              : slot.defaultRole;
        return {
          slotIndex: entry.slotIndex,
          playerId: entry.playerId,
          role,
          fitFactor: evaluatePositionalFit(playerObj, slot.position).fitFactor,
        };
      });
    } else {
      const postSubCandidates: Array<Pick<SimPlayerState, 'player' | 'slotIndex' | 'slotPos' | 'role'>> = [
        ...remainingActive,
        {
          player: inPlayer,
          slotIndex: outPlayer.slotIndex,
          slotPos: outPlayer.slotPos,
          role: outPlayer.role,
        },
      ];
      resolvedReorg = computeOptimalFormationAssignments(postSubCandidates, effectiveFormation);
    }
    inAssignment = resolvedReorg.find((a) => a.playerId === inPlayer.id) ?? null;
    if (!inAssignment) {
      // Defensive guard: never commit a partial substitution if incoming player lacks a slot
      throw new Error(`Reorganização inválida: reserva ${inPlayer.id} sem slot atribuído.`);
    }
  }

  const slotIndex = inAssignment ? inAssignment.slotIndex : outPlayer.slotIndex;
  const slot = targetSlots[slotIndex] || targetSlots[targetSlots.length - 1];
  const targetPos = inAssignment ? slot.position : outPlayer.slotPos;
  const targetRole = inAssignment ? inAssignment.role : outPlayer.role;

  const nextTacticsBase: TacticsConfig = hasReorg
    ? {
        ...rt.tactics,
        formation: effectiveFormation,
      }
    : rt.tactics;

  rt.bench = rt.bench.filter((b) => b.id !== inPlayer.id);
  outPlayer.onPitch = false;
  outPlayer.exitedMinute = minute;

  const coord = computeEffectiveRoleAdjustedCoord(
    slot,
    targetRole,
    nextTacticsBase,
    rt.tacticalBlend,
    rt.side,
  );
  const subDayRng = createMatchRng(
    deriveSubDayFormSeed(rt.fixtureId || rt.club.id, rt.side, inPlayer.id, minute),
  );
  const subInState: SimPlayerState = {
    player: inPlayer,
    team: rt.side,
    slotIndex,
    slotPos: targetPos,
    role: targetRole,
    baseX: coord.x,
    baseY: coord.y,
    fitFactor: evaluatePositionalFit(inPlayer, targetPos).fitFactor,
    dayFormFactor: getPlayerDayFactor(inPlayer, subDayRng, rt.behavioral),
    onPitch: true,
    started: false,
    sentOff: false,
    injured: false,
    injuryRounds: 0,
    enteredMinute: minute,
    exitedMinute: 90,
    fitness: clamp(inPlayer.fitness ?? 92, 65, 100),
    goals: 0,
    assists: 0,
    xg: 0,
    xa: 0,
    shots: 0,
    shotsOnTarget: 0,
    bigChancesMissed: 0,
    keyPasses: 0,
    passesAttempted: 0,
    passesCompleted: 0,
    dribblesWon: 0,
    duelsWon: 0,
    duelsLost: 0,
    tackles: 0,
    interceptions: 0,
    foulsCommitted: 0,
    saves: 0,
    goalsConceded: 0,
    yellowCards: 0,
    redCards: 0,
    offensiveActions: 0,
    defensiveActions: 0,
    sumX: 0,
    sumY: 0,
    posSamples: 0,
    heatmap: new Array(24).fill(0),
  };

  addSpatialSample(subInState, rt, coord.x, coord.y, 1.2);
  rt.lineup.push(subInState);
  rt.subsUsed++;
  rt.stats.substitutionsUsed = rt.subsUsed;

  // Track 3 live substitution windows (halftime minute === 45 is exempt)
  if (minute !== 45 && rt.lastSubWindowMinute !== minute) {
    rt.subWindowsUsed = Math.min(3, rt.subWindowsUsed + 1);
    rt.lastSubWindowMinute = minute;
  }

  let positionChangedCount = 0;
  let roleChangedOnlyCount = 0;
  let improvisedCount = 0;
  let totalFitDeficit = 0;
  let activeCountAfter = 0;

  if (resolvedReorg) {
    const activeAfterById = new Map(getActivePlayers(rt).map((p) => [p.player.id, p]));
    activeCountAfter = activeAfterById.size;
    const nextStarterIds: string[] = new Array(targetSlots.length).fill('');
    const nextSlotRoles: Record<number, PlayerRole> = {};
    for (const s of targetSlots) {
      nextSlotRoles[s.slotIndex] = s.defaultRole;
    }

    const tacticsWithNewFormation: TacticsConfig = {
      ...rt.tactics,
      formation: effectiveFormation,
      starterIds: nextStarterIds,
      slotRoles: nextSlotRoles,
      benchIds: rt.bench.map((b) => b.id),
    };

    for (const assignment of resolvedReorg) {
      const ps = activeAfterById.get(assignment.playerId);
      if (!ps) continue;
      const assignedSlot = targetSlots[assignment.slotIndex];
      if (assignment.playerId !== inPlayer.id) {
        if (ps.slotPos !== assignedSlot.position) {
          positionChangedCount++;
        } else if (ps.role !== assignment.role) {
          roleChangedOnlyCount++;
        }
      }
      if (assignment.fitFactor < 0.88) {
        improvisedCount++;
      }
      totalFitDeficit += Math.max(0, 1 - assignment.fitFactor);

      const pCoord = computeEffectiveRoleAdjustedCoord(
        assignedSlot,
        assignment.role,
        tacticsWithNewFormation,
        rt.tacticalBlend,
        rt.side,
      );
      ps.slotIndex = assignment.slotIndex;
      ps.slotPos = assignedSlot.position;
      ps.role = assignment.role;
      ps.fitFactor = assignment.fitFactor;
      ps.baseX = pCoord.x;
      ps.baseY = pCoord.y;
      nextStarterIds[assignment.slotIndex] = ps.player.id;
      nextSlotRoles[assignment.slotIndex] = assignment.role;
    }

    rt.tactics = tacticsWithNewFormation;
    if (isFormationShift) {
      rt.formationChangesUsed++;
      rt.lastFormationChangeMinute = minute;
    }
  } else {
    // Keep tactical starterIds/benchIds synchronized for standard substitution
    const nextStarterIds = [...rt.tactics.starterIds];
    while (nextStarterIds.length < targetSlots.length) nextStarterIds.push('');
    nextStarterIds[slotIndex] = inPlayer.id;
    rt.tactics = {
      ...rt.tactics,
      starterIds: nextStarterIds,
      benchIds: rt.bench.map((b) => b.id),
    };
  }

  rt.hasLeader = getActivePlayers(rt).some((p) =>
    p.player.specialTraits?.includes('Líder nato'),
  );

  // Recalculate effective tactical metrics once so the substitute and any new positions take effect
  const effectiveMetrics = computeEffectiveTacticalMetrics(
    rt.tactics,
    rt.tacticalBlend,
    players,
  );
  rt.attackPower = effectiveMetrics.attackPower;
  rt.midfieldControl = effectiveMetrics.midfieldControl;
  rt.defenseSolidity = effectiveMetrics.defenseSolidity;
  rt.pressingIntensity = effectiveMetrics.pressingIntensity;
  rt.compactness = effectiveMetrics.compactness;
  rt.widthSpread = effectiveMetrics.widthSpread;

  // Execution-scaled adaptation cost on voluntary substitutions (natural vs adapted/improvised)
  if (!isForced && typeof execution === 'number') {
    const subLoss = computeSubstitutionCohesionLoss(execution, subInState.fitFactor);
    rt.formationCohesionFactor = applyCohesionDisruption(rt.formationCohesionFactor, subLoss);
    if (resolvedReorg && (isFormationShift || positionChangedCount > 0 || roleChangedOnlyCount > 0)) {
      const complexityStats = computeFormationChangeComplexity({
        activeCount: Math.max(1, activeCountAfter),
        positionChangedCount,
        roleChangedOnlyCount,
        improvisedCount,
        totalFitDeficit,
      });
      const reorgLoss = computeFormationChangeCohesionLoss(execution, complexityStats);
      rt.formationCohesionFactor = applyCohesionDisruption(rt.formationCohesionFactor, reorgLoss);
    }
  }

  const isEarlySubFriction = Boolean(
    !isForced &&
      !outPlayer.injured &&
      outPlayer.started &&
      minute <= 64 &&
      rt.behavioral?.playerModifiers[outPlayer.player.id]?.subFrictionSensitive,
  );

  const reorgSuffix = resolvedReorg
    ? isFormationShift
      ? ` (reorganização ${prevFormation} → ${effectiveFormation})`
      : positionChangedCount > 0
        ? ` (reorganização posicional no ${effectiveFormation})`
        : ''
    : '';

  events.push({
    id: `ev_sub_${rt.side}_${minute}_${rt.subsUsed}`,
    minute,
    team: rt.side,
    type: 'substitution',
    playerId: inPlayer.id,
    playerName: inPlayer.name,
    secondaryPlayerId: outPlayer.player.id,
    secondaryPlayerName: outPlayer.player.name,
    forcedExit: isForced || undefined,
    description: isForced
      ? `Substituição forçada no ${rt.club.shortName}: entra ${inPlayer.name} no lugar do lesionado ${outPlayer.player.name}.`
      : isEarlySubFriction
        ? `Substituição no ${rt.club.shortName}${reorgSuffix}: entra ${inPlayer.name} no lugar de ${outPlayer.player.name}, que deixou o campo visivelmente contrariado.`
        : `Substituição no ${rt.club.shortName}${reorgSuffix}: entra ${inPlayer.name} no lugar de ${outPlayer.player.name}.`,
    x: coord.x,
    y: coord.y,
  });
}

/**
 * Mandatory exit handler for incapacitating or long-term injuries.
 * NEVER depends on coach perception/judgment.
 * The incapacitated player ALWAYS leaves the pitch immediately.
 * If a legal substitution & eligible bench player are available, commits a forced replacement;
 * otherwise the team continues with one fewer active player.
 */
function handleIncapacitatingInjury(
  rt: TeamRuntime,
  injuredPlayer: SimPlayerState,
  minute: number,
  players: Record<string, Player>,
  events: MatchEvent[],
): void {
  injuredPlayer.onPitch = false;
  injuredPlayer.exitedMinute = minute;
  injuredPlayer.incapacitated = true;
  injuredPlayer.injured = true;
  rt.hasLeader = getActivePlayers(rt).some((p) =>
    p.player.specialTraits?.includes('Líder nato'),
  );

  const canSub =
    rt.subsUsed < 5 &&
    (minute === 45 || rt.lastSubWindowMinute === minute || rt.subWindowsUsed < 3) &&
    rt.bench.length > 0;

  if (!canSub) {
    events.push({
      id: `ev_inj_out_${rt.side}_${minute}_${injuredPlayer.player.id}`,
      minute,
      team: rt.side,
      type: 'injury',
      playerId: injuredPlayer.player.id,
      playerName: injuredPlayer.player.name,
      injuryFamily: injuredPlayer.injuryFamily,
      injurySeverity: injuredPlayer.injurySeverity,
      forcedExit: true,
      description: `${injuredPlayer.player.name} não tem condições de continuar e deixa o campo sem reposição; o ${rt.club.shortName} segue com um jogador a menos.`,
      x: round1(injuredPlayer.baseX),
      y: round1(injuredPlayer.baseY),
    });
    return;
  }

  // Prefer natural/compatible positional match; allow emergency GK<->outfield fallback only if zero same-group players exist
  const sameGroup = rt.bench.filter((b) =>
    injuredPlayer.slotPos === 'GOL' ? b.position === 'GOL' : b.position !== 'GOL',
  );
  const pool = sameGroup.length > 0 ? sameGroup : rt.bench;
  let bestSubIn = pool[0];
  let bestScore = -1;
  for (const cand of pool) {
    const fitRes = evaluatePositionalFit(cand, injuredPlayer.slotPos);
    if (!fitRes.allowedForForcedSub) continue;
    const score = cand.overall * fitRes.fitFactor * (0.88 + ((cand.fitness ?? 90) / 100) * 0.12);
    if (score > bestScore) {
      bestScore = score;
      bestSubIn = cand;
    }
  }

  commitSubstitution({
    rt,
    outPlayer: injuredPlayer,
    inPlayer: bestSubIn,
    minute,
    players,
    events,
    isForced: true,
  });
}

function calculatePlayerRating(
  p: SimPlayerState,
  teamGoals: number,
  oppGoals: number,
): { rating: number; breakdown: MatchPlayerRatingBreakdown } {
  const minutes = Math.max(1, p.exitedMinute - p.enteredMinute);
  const minuteScale = clamp(minutes / 90, 0.25, 1.0);
  const isGk = p.slotPos === 'GOL';
  const isDef = p.slotPos === 'ZAG' || p.slotPos === 'LE' || p.slotPos === 'LD';
  const isMid = p.slotPos === 'VOL' || p.slotPos === 'MC' || p.slotPos === 'MEI';

  const base = minutes >= 20 ? 6.2 : 6.0;

  // Offensive impact
  let offensive = 0;
  if (p.goals > 0) {
    offensive += Math.min(2.6, p.goals * 1.02 - Math.max(0, p.goals - 2) * 0.25);
  }
  offensive += Math.min(0.45, p.shotsOnTarget * 0.11);
  offensive += Math.min(0.35, p.xg * 0.3);
  offensive -= Math.min(0.65, p.bigChancesMissed * 0.28);

  // Playmaking impact
  let playmaking = 0;
  playmaking += Math.min(1.6, p.assists * 0.72);
  playmaking += Math.min(0.6, p.keyPasses * 0.16);
  playmaking += Math.min(0.35, p.xa * 0.35);
  playmaking += Math.min(0.35, p.dribblesWon * 0.09);
  if (p.passesAttempted >= 8) {
    const acc = p.passesCompleted / p.passesAttempted;
    const expectedAcc = isGk ? 0.72 : isDef ? 0.8 : isMid ? 0.81 : 0.74;
    playmaking += clamp((acc - expectedAcc) * 1.6, -0.35, 0.42) * clamp(p.passesAttempted / 30, 0.4, 1.0);
  }

  // Defensive impact
  let defensive = 0;
  defensive += Math.min(0.75, p.tackles * 0.13);
  defensive += Math.min(0.7, p.interceptions * 0.13);
  defensive += clamp((p.duelsWon - p.duelsLost) * 0.055, -0.38, 0.45);
  if (isGk) {
    defensive += Math.min(1.45, p.saves * 0.26);
    defensive -= Math.min(1.2, p.goalsConceded * 0.26);
    if (p.goalsConceded === 0 && minutes >= 60) defensive += 0.48;
  } else if (isDef) {
    defensive -= Math.min(0.8, p.goalsConceded * 0.14);
    if (p.goalsConceded === 0 && minutes >= 60) defensive += 0.42;
  } else if (p.slotPos === 'VOL' && p.goalsConceded === 0 && minutes >= 60) {
    defensive += 0.22;
  }

  // Discipline impact
  let discipline = 0;
  discipline -= Math.min(0.35, p.foulsCommitted * 0.05);
  discipline -= p.yellowCards * 0.28;
  discipline -= p.redCards * 1.4;

  // Result impact
  const resultImpact =
    (teamGoals > oppGoals ? 0.25 : teamGoals < oppGoals ? -0.22 : 0.02) * minuteScale;

  const breakdown: MatchPlayerRatingBreakdown = {
    base: round2(base),
    offensive: round2(offensive),
    playmaking: round2(playmaking),
    defensive: round2(defensive),
    discipline: round2(discipline),
    resultImpact: round2(resultImpact),
  };

  const raw =
    breakdown.base +
    breakdown.offensive +
    breakdown.playmaking +
    breakdown.defensive +
    breakdown.discipline +
    breakdown.resultImpact;

  return {
    rating: round1(clamp(raw, 3.8, 9.9)),
    breakdown,
  };
}

function buildMatchNarrativeSummary(
  homeClub: Club,
  awayClub: Club,
  homeGoals: number,
  awayGoals: number,
  homeStats: MatchTeamStats,
  awayStats: MatchTeamStats,
  mvp: MatchPlayerPerformance | undefined,
  controversies: MatchControversy[],
  penaltiesScore?: string,
  winnerClubId?: string,
): { summaryHeadline: string; narrativeSummary: string } {
  const diff = Math.abs(homeGoals - awayGoals);
  const homeWon = winnerClubId ? winnerClubId === homeClub.id : homeGoals > awayGoals;
  const awayWon = winnerClubId ? winnerClubId === awayClub.id : awayGoals > homeGoals;
  const penNote = penaltiesScore ? ` (${penaltiesScore})` : '';

  let summaryHeadline: string;
  if (homeGoals === awayGoals && !winnerClubId) {
    summaryHeadline =
      homeGoals === 0
        ? `Duelo truncado termina sem gols entre ${homeClub.shortName} e ${awayClub.shortName}`
        : `Equilíbrio até o fim: ${homeClub.shortName} ${homeGoals}x${awayGoals} ${awayClub.shortName}`;
  } else {
    const winner = homeWon ? homeClub : awayClub;
    const loser = homeWon ? awayClub : homeClub;
    const wXg = homeWon ? homeStats.xg : awayStats.xg;
    const lXg = homeWon ? awayStats.xg : homeStats.xg;

    if (penaltiesScore) {
      summaryHeadline = `${winner.shortName} avança nos pênaltis diante do ${loser.shortName}${penNote}`;
    } else if (diff >= 3) {
      summaryHeadline = `Atuação dominante: ${winner.shortName} supera o ${loser.shortName} por ${homeGoals}x${awayGoals}`;
    } else if (lXg > wXg + 0.45) {
      summaryHeadline = `Eficiência cirúrgica: ${winner.shortName} bate o ${loser.shortName} (${homeGoals}x${awayGoals}) mesmo pressionado`;
    } else {
      summaryHeadline = `${winner.shortName} vence o ${loser.shortName} por ${homeGoals}x${awayGoals} em partida competitiva`;
    }
  }

  const domTeam =
    homeStats.possessionPct >= 56
      ? homeClub.shortName
      : awayStats.possessionPct >= 56
        ? awayClub.shortName
        : null;
  const possPhrase = domTeam
    ? `O ${domTeam} controlou mais a posse (${domTeam === homeClub.shortName ? homeStats.possessionPct : awayStats.possessionPct}%), `
    : `A disputa pela posse foi equilibrada (${homeStats.possessionPct}% x ${awayStats.possessionPct}%), `;

  const xgPhrase = `com volume ofensivo de ${homeStats.shots} a ${awayStats.shots} em finalizações (xG ${homeStats.xg.toFixed(2)} x ${awayStats.xg.toFixed(2)}).`;
  const mvpPhrase = mvp
    ? ` ${mvp.playerName} (${mvp.rating.toFixed(1)}) foi o grande destaque em campo.`
    : '';
  const controvPhrase =
    controversies.length > 0 ? ` O jogo também ficou marcado por ${controversies[0].headline.toLowerCase()}.` : '';

  return {
    summaryHeadline,
    narrativeSummary: `${possPhrase}${xgPhrase}${mvpPhrase}${controvPhrase}`,
  };
}

function resolvePenaltyShootout(
  homeRt: TeamRuntime,
  awayRt: TeamRuntime,
  rng: () => number,
  events: MatchEvent[],
): { winnerClubId: string; penaltiesScore: string } {
  const homeGk = getActiveGoalkeeper(homeRt);
  const awayGk = getActiveGoalkeeper(awayRt);
  const pickTakers = (rt: TeamRuntime) =>
    getActivePlayers(rt)
      .slice()
      .sort(
        (a, b) =>
          b.player.attributes.finishing +
          (b.player.specialTraits?.includes('Decisivo') ? 8 : 0) -
          (a.player.attributes.finishing + (a.player.specialTraits?.includes('Decisivo') ? 8 : 0)),
      );

  const homeTakers = pickTakers(homeRt);
  const awayTakers = pickTakers(awayRt);

  const kickSuccess = (taker: SimPlayerState | undefined, gk: SimPlayerState | undefined) => {
    const fin = taker?.player.attributes.finishing ?? 70;
    const gkAttr = gk?.player.attributes.goalkeeping ?? 70;
    let prob = 0.76 + (fin - 70) * 0.0045 - (gkAttr - 70) * 0.003;
    if (taker?.player.specialTraits?.includes('Decisivo')) prob += 0.06;
    if (taker?.player.specialTraits?.includes('Treme em grandes jogos')) prob -= 0.08;
    return rng() < clamp(prob, 0.55, 0.9);
  };

  let hp = 0;
  let ap = 0;
  for (let i = 0; i < 5; i++) {
    if (kickSuccess(homeTakers[i % homeTakers.length], awayGk)) hp++;
    if (hp > ap + (5 - i) || ap > hp + (4 - i)) break;
    if (kickSuccess(awayTakers[i % awayTakers.length], homeGk)) ap++;
    if (hp > ap + (4 - i) || ap > hp + (4 - i)) break;
  }

  let extra = 5;
  while (hp === ap && extra < 12) {
    const hHit = kickSuccess(homeTakers[extra % homeTakers.length], awayGk);
    const aHit = kickSuccess(awayTakers[extra % awayTakers.length], homeGk);
    if (hHit) hp++;
    if (aHit) ap++;
    extra++;
  }
  if (hp === ap) {
    if (rng() < 0.5) hp++;
    else ap++;
  }

  const homeWon = hp > ap;
  const winnerClub = homeWon ? homeRt.club : awayRt.club;
  const penaltiesScore = `${hp}-${ap} pên.`;
  events.push({
    id: `ev_pen_shootout`,
    minute: 90,
    team: homeWon ? 'home' : 'away',
    type: 'goal',
    playerId: (homeWon ? homeTakers[0] : awayTakers[0])?.player.id || '',
    playerName: winnerClub.shortName,
    description: `Decisão nos pênaltis! ${winnerClub.name} vence por ${hp}-${ap}.`,
    x: homeWon ? 89 : 11,
    y: 50,
  });

  return {
    winnerClubId: winnerClub.id,
    penaltiesScore,
  };
}

function calculateMomentaryPlayerRating(
  p: SimPlayerState,
  teamGoals: number,
  oppGoals: number,
  currentMinute: number,
): number {
  const effectiveEnd = p.onPitch && !p.sentOff ? currentMinute : p.exitedMinute;
  const minutes = Math.max(1, effectiveEnd - p.enteredMinute);
  const minuteScale = clamp(minutes / 90, 0.25, 1.0);
  const isGk = p.slotPos === 'GOL';
  const isDef = p.slotPos === 'ZAG' || p.slotPos === 'LE' || p.slotPos === 'LD';
  const isMid = p.slotPos === 'VOL' || p.slotPos === 'MC' || p.slotPos === 'MEI';

  const base = minutes >= 20 ? 6.2 : 6.0;

  let offensive = 0;
  if (p.goals > 0) {
    offensive += Math.min(2.6, p.goals * 1.02 - Math.max(0, p.goals - 2) * 0.25);
  }
  offensive += Math.min(0.45, p.shotsOnTarget * 0.11);
  offensive += Math.min(0.35, p.xg * 0.3);
  offensive -= Math.min(0.65, p.bigChancesMissed * 0.28);

  let playmaking = 0;
  playmaking += Math.min(1.6, p.assists * 0.72);
  playmaking += Math.min(0.6, p.keyPasses * 0.16);
  playmaking += Math.min(0.35, p.xa * 0.35);
  playmaking += Math.min(0.35, p.dribblesWon * 0.09);
  if (p.passesAttempted >= 8) {
    const acc = p.passesCompleted / p.passesAttempted;
    const expectedAcc = isGk ? 0.72 : isDef ? 0.8 : isMid ? 0.81 : 0.74;
    playmaking +=
      clamp((acc - expectedAcc) * 1.6, -0.35, 0.42) * clamp(p.passesAttempted / 30, 0.4, 1.0);
  }

  let defensive = 0;
  defensive += Math.min(0.75, p.tackles * 0.13);
  defensive += Math.min(0.7, p.interceptions * 0.13);
  defensive += clamp((p.duelsWon - p.duelsLost) * 0.055, -0.38, 0.45);
  if (isGk) {
    defensive += Math.min(1.45, p.saves * 0.26);
    defensive -= Math.min(1.2, p.goalsConceded * 0.26);
  } else if (isDef) {
    defensive -= Math.min(0.8, p.goalsConceded * 0.14);
  }

  let discipline = 0;
  discipline -= Math.min(0.35, p.foulsCommitted * 0.05);
  discipline -= p.yellowCards * 0.28;
  discipline -= p.redCards * 1.4;

  const resultImpact =
    (teamGoals > oppGoals ? 0.25 : teamGoals < oppGoals ? -0.22 : 0.02) * minuteScale;

  const raw = base + offensive + playmaking + defensive + discipline + resultImpact;
  return round1(clamp(raw, 3.8, 9.9));
}

function buildCoachTeamSnapshot(
  rt: TeamRuntime,
  oppRt: TeamRuntime,
  teamGoals: number,
  oppGoals: number,
  minute: number,
  preMatchMedicalAdvisories?: Readonly<Record<string, PreMatchMedicalAdvisory>>,
): CoachTeamSnapshot {
  const totalPossUnits = rt.possessionUnits + oppRt.possessionUnits;
  const possessionPct =
    totalPossUnits > 0
      ? clamp(Math.round((rt.possessionUnits / totalPossUnits) * 100), 25, 75)
      : 50;

  const passAccuracyPct =
    rt.stats.passesAttempted > 0
      ? Math.round((rt.stats.passesCompleted / rt.stats.passesAttempted) * 100)
      : 0;

  const activePlayers = getActivePlayers(rt);
  const averageFitness =
    activePlayers.length > 0
      ? round1(activePlayers.reduce((sum, p) => sum + p.fitness, 0) / activePlayers.length)
      : 0;

  const lineupSnapshots: CoachPlayerSnapshot[] = rt.lineup.map((p) => {
    const isStillActive = p.onPitch && !p.sentOff && !p.incapacitated;
    const effectiveEnd = isStillActive ? minute : p.exitedMinute;
    const pPassAcc =
      p.passesAttempted > 0 ? Math.round((p.passesCompleted / p.passesAttempted) * 100) : 0;

    return {
      playerId: p.player.id,
      name: p.player.name,
      naturalPosition: p.player.position,
      secondaryPositions: [...(p.player.secondaryPositions || [])],
      positionFamiliarity: p.player.positionFamiliarity
        ? { ...p.player.positionFamiliarity }
        : undefined,
      playingProfile: p.player.playingProfile,
      matchPosition: p.slotPos,
      assignedRole: p.role,
      positionalCompatibility: round2(p.fitFactor),
      slotIndex: p.slotIndex,
      status: p.sentOff ? 'sent_off' : isStillActive ? 'on_pitch' : 'subbed_off',
      onPitch: p.onPitch,
      started: p.started,
      sentOff: p.sentOff,
      injured: p.injured,
      injuryFamily: p.injuryFamily,
      injurySeverity: p.injurySeverity,
      incapacitated: p.incapacitated,
      enteredMinute: p.enteredMinute,
      exitedMinute: isStillActive ? null : p.exitedMinute,
      minutesPlayed: Math.max(0, effectiveEnd - p.enteredMinute),
      fitness: round1(p.fitness),
      overall: p.player.overall,
      availableForSubstitution: isStillActive,
      livePerformanceScore: calculateMomentaryPlayerRating(p, teamGoals, oppGoals, minute),
      ...(preMatchMedicalAdvisories?.[p.player.id]
        ? { preMatchMedicalAdvisory: preMatchMedicalAdvisories[p.player.id] }
        : {}),
      stats: {
        goals: p.goals,
        assists: p.assists,
        xg: round2(p.xg),
        xa: round2(p.xa),
        shots: p.shots,
        shotsOnTarget: p.shotsOnTarget,
        keyPasses: p.keyPasses,
        passesAttempted: p.passesAttempted,
        passesCompleted: p.passesCompleted,
        passAccuracyPct: pPassAcc,
        tackles: p.tackles,
        interceptions: p.interceptions,
        duelsWon: p.duelsWon,
        duelsLost: p.duelsLost,
        foulsCommitted: p.foulsCommitted,
        saves: p.saves,
        goalsConceded: p.goalsConceded,
        yellowCards: p.yellowCards,
        redCards: p.redCards,
        offensiveActions: p.offensiveActions,
        defensiveActions: p.defensiveActions,
      },
    };
  });

  const benchSnapshots: CoachPlayerSnapshot[] = rt.bench.map((b) => ({
    playerId: b.id,
    name: b.name,
    naturalPosition: b.position,
    secondaryPositions: [...(b.secondaryPositions || [])],
    positionFamiliarity: b.positionFamiliarity ? { ...b.positionFamiliarity } : undefined,
    playingProfile: b.playingProfile,
    matchPosition: b.position,
    assignedRole: b.role,
    positionalCompatibility: 1.0,
    slotIndex: null,
    status: 'bench',
    onPitch: false,
    started: false,
    sentOff: false,
    injured: false,
    enteredMinute: 0,
    exitedMinute: null,
    minutesPlayed: 0,
    fitness: round1(clamp(b.fitness ?? 92, 65, 100)),
    overall: b.overall,
    availableForSubstitution:
      rt.subsUsed < 5 &&
      (minute === 45 || rt.lastSubWindowMinute === minute || rt.subWindowsUsed < 3),
    livePerformanceScore: 6.0,
    ...(preMatchMedicalAdvisories?.[b.id]
      ? { preMatchMedicalAdvisory: preMatchMedicalAdvisories[b.id] }
      : {}),
    stats: {
      goals: 0,
      assists: 0,
      xg: 0,
      xa: 0,
      shots: 0,
      shotsOnTarget: 0,
      keyPasses: 0,
      passesAttempted: 0,
      passesCompleted: 0,
      passAccuracyPct: 0,
      tackles: 0,
      interceptions: 0,
      duelsWon: 0,
      duelsLost: 0,
      foulsCommitted: 0,
      saves: 0,
      goalsConceded: 0,
      yellowCards: 0,
      redCards: 0,
      offensiveActions: 0,
      defensiveActions: 0,
    },
  }));

  const tacticsCopy: TacticsConfig = {
    formation: rt.tactics.formation,
    mentality: rt.tactics.mentality,
    defensiveLine: rt.tactics.defensiveLine,
    pressing: rt.tactics.pressing,
    passingStyle: rt.tactics.passingStyle,
    tempo: rt.tactics.tempo,
    width: rt.tactics.width,
    starterIds: [...rt.tactics.starterIds],
    benchIds: [...rt.tactics.benchIds],
    slotRoles: { ...rt.tactics.slotRoles },
  };

  return {
    clubId: rt.club.id,
    side: rt.side,
    score: teamGoals,
    formation: rt.tactics.formation,
    tactics: tacticsCopy,
    effectiveTactics: {
      attackPower: rt.attackPower,
      midfieldControl: rt.midfieldControl,
      defenseSolidity: rt.defenseSolidity,
      pressingIntensity: rt.pressingIntensity,
      compactness: rt.compactness,
      widthSpread: rt.widthSpread,
      tacticalFit: Math.round(
        (activePlayers.reduce((s, p) => s + p.fitFactor, 0) / Math.max(1, activePlayers.length)) *
          100,
      ),
      expectedPossession: possessionPct,
      zoneControl: { defensiveThird: 33, middleThird: 34, attackingThird: 33 },
      passingLinks: [],
    },
    formationCohesionFactor: Math.round(rt.formationCohesionFactor * 10000) / 10000,
    tacticalAssimilationPct: computeTacticalAssimilationPct(rt.tactics, rt.tacticalBlend),
    substitutionsUsed: rt.subsUsed,
    substitutionsRemaining: Math.max(0, 5 - rt.subsUsed),
    subWindowsUsed: rt.subWindowsUsed,
    subWindowsRemaining: Math.max(0, 3 - rt.subWindowsUsed),
    activePlayerCount: activePlayers.length,
    averageFitness,
    momentaryStats: {
      possessionPct,
      possessionUnits: rt.possessionUnits,
      shots: rt.stats.shots,
      shotsOnTarget: rt.stats.shotsOnTarget,
      shotsOffTarget: rt.stats.shotsOffTarget,
      bigChances: rt.stats.bigChances,
      bigChancesMissed: rt.stats.bigChancesMissed,
      xg: round2(rt.stats.xg),
      passesAttempted: rt.stats.passesAttempted,
      passesCompleted: rt.stats.passesCompleted,
      passAccuracyPct,
      tackles: rt.stats.tackles,
      interceptions: rt.stats.interceptions,
      corners: rt.stats.corners,
      fouls: rt.stats.fouls,
      yellowCards: rt.stats.yellowCards,
      redCards: rt.stats.redCards,
      saves: rt.stats.saves,
      counterAttacks: rt.stats.counterAttacks,
      setPieces: rt.stats.setPieces,
    },
    players: [...lineupSnapshots, ...benchSnapshots],
  };
}

/**
 * Infers observable opponent tendencies strictly from public match signals
 * (corridor attack counts, tackles/passes ratio, shots, counters, possession, active count).
 * NEVER reads `oppRt.tactics`, opponent fitness, or opponent hidden ratings.
 */
function buildOpponentObservedSignals(
  ownRt: TeamRuntime,
  oppRt: TeamRuntime,
): OpponentObservedSignals {
  const { left, center, right } = oppRt.corridorCounts;
  const totalCorridor = left + center + right;
  const flankShare = totalCorridor > 0 ? (left + right) / totalCorridor : 0.5;
  let dominantAttackCorridor: OpponentObservedSignals['dominantAttackCorridor'] = 'balanced';
  if (totalCorridor >= 5) {
    if (left > center * 1.25 && left >= right * 1.15) dominantAttackCorridor = 'left';
    else if (right > center * 1.25 && right >= left * 1.15) dominantAttackCorridor = 'right';
    else if (center > left * 1.35 && center > right * 1.35) dominantAttackCorridor = 'center';
  }
  const perceivedWidth: OpponentObservedSignals['perceivedWidth'] =
    flankShare >= 0.62 || oppRt.stats.corners >= 5
      ? 'larga'
      : flankShare <= 0.36
        ? 'estreita'
        : 'equilibrada';

  const pressRatio =
    ownRt.stats.passesAttempted > 0
      ? oppRt.stats.tackles / ownRt.stats.passesAttempted
      : 0.1;
  const perceivedPressing: OpponentObservedSignals['perceivedPressing'] =
    pressRatio >= 0.2 ? 'gegenpress' : pressRatio <= 0.08 ? 'contencao' : 'padrao';

  const totalPossUnits = ownRt.possessionUnits + oppRt.possessionUnits;
  const oppPoss =
    totalPossUnits > 0
      ? clamp(Math.round((oppRt.possessionUnits / totalPossUnits) * 100), 25, 75)
      : 50;

  const perceivedTempo: OpponentObservedSignals['perceivedTempo'] =
    oppRt.stats.counterAttacks >= 3 || oppRt.stats.shots >= 10
      ? 'veloz'
      : oppPoss >= 57 && oppRt.stats.shots <= 4
        ? 'lento'
        : 'padrao';
  const perceivedMentality: OpponentObservedSignals['perceivedMentality'] =
    oppRt.stats.xg >= 1.5 || oppRt.stats.shots >= 11
      ? 'ofensiva'
      : oppRt.stats.shots <= 2 && oppPoss <= 42
        ? 'defensiva'
        : 'equilibrada';

  const dangerousPlayerIds = getActivePlayers(oppRt)
    .filter((p) => p.goals > 0 || p.shotsOnTarget >= 2 || p.keyPasses >= 2)
    .sort((a, b) => b.goals * 3 + b.shotsOnTarget + b.keyPasses - (a.goals * 3 + a.shotsOnTarget + a.keyPasses))
    .slice(0, 2)
    .map((p) => p.player.id);

  return {
    dominantAttackCorridor,
    perceivedWidth,
    perceivedPressing,
    perceivedTempo,
    perceivedMentality,
    xgEstimate: round2(oppRt.stats.xg),
    shotsObserved: oppRt.stats.shots,
    shotsOnTargetObserved: oppRt.stats.shotsOnTarget,
    possessionPctObserved: oppPoss,
    counterAttacksObserved: oppRt.stats.counterAttacks,
    dangerousPlayerIds,
    activePlayerCount: getActivePlayers(oppRt).length,
    formationObserved: oppRt.tactics.formation,
  };
}

function buildCoachMatchSnapshot(params: {
  fixtureId: string;
  season: number;
  isKnockout: boolean;
  minute: number;
  evaluationIndex: number;
  trigger?: CoachEvaluationTrigger;
  ownRt: TeamRuntime;
  oppRt: TeamRuntime;
  ownGoals: number;
  oppGoals: number;
  previousSnapshot: CoachMatchSnapshot | null;
  ownPreMatchMedicalAdvisories?: Readonly<Record<string, PreMatchMedicalAdvisory>>;
  oppPreMatchMedicalAdvisories?: Readonly<Record<string, PreMatchMedicalAdvisory>>;
}): CoachMatchSnapshot {
  const ownTeam = buildCoachTeamSnapshot(
    params.ownRt,
    params.oppRt,
    params.ownGoals,
    params.oppGoals,
    params.minute,
    params.ownPreMatchMedicalAdvisories,
  );
  const opponentTeam = buildCoachTeamSnapshot(
    params.oppRt,
    params.ownRt,
    params.oppGoals,
    params.ownGoals,
    params.minute,
    params.oppPreMatchMedicalAdvisories,
  );
  const opponentObserved = buildOpponentObservedSignals(params.ownRt, params.oppRt);
  const scoreDiff = params.ownGoals - params.oppGoals;
  const deltaFromPrevious = computePerformanceDelta(
    {
      minute: params.minute,
      scoreDiff,
      ownTeam,
      opponentTeam,
    },
    params.previousSnapshot,
  );

  return {
    evaluationId: createCoachEvaluationId(
      params.fixtureId,
      params.ownRt.side,
      params.minute,
      params.evaluationIndex,
    ),
    evaluationIndex: params.evaluationIndex,
    trigger: params.trigger ?? 'scheduled',
    fixtureId: params.fixtureId,
    season: params.season,
    minute: params.minute,
    isKnockout: params.isKnockout,
    ownSide: params.ownRt.side,
    scoreDiff,
    ownTeam,
    opponentTeam,
    opponentObserved,
    deltaFromPrevious,
  };
}

const COACH_EVALUATION_MINUTES = [15, 25, 35, 45, 55, 65, 75, 85] as const;

interface CoachExecutionContext {
  side: 'home' | 'away';
  profile: CoachMatchProfile;
  memory: CoachMatchMemory;
  rng: () => number;
  executedDecisionIds: Set<string>;
}

const VALID_MENTALITIES = new Set(['defensiva', 'equilibrada', 'ofensiva', 'pressao_total']);
const VALID_PRESSING = new Set(['contencao', 'padrao', 'gegenpress']);
const VALID_DEFENSIVE_LINES = new Set(['baixa', 'media', 'alta']);
const VALID_WIDTHS = new Set(['estreita', 'equilibrada', 'larga']);
const VALID_TEMPOS = new Set(['lento', 'padrao', 'veloz']);
const VALID_PASSING = new Set(['curto', 'misto', 'direto']);

/**
 * Computes a deterministic, bounded tactical implementation multiplier from
 * `competencies.execution` (1..100).
 *
 * Formula:
 *   factor = 0.60 + 0.40 * clamp((execution - 45) / 54, 0, 1)
 *
 * - execution <= 45 -> 0.60 (60% of the tactical delta takes effect)
 * - execution = 72  -> 0.80 (80% of the tactical delta takes effect)
 * - execution >= 99 -> 1.00 (100% of the tactical delta takes effect)
 *
 * Applied strictly to the delta between baseline pre-adjustment team tactical
 * metrics and post-adjustment metrics. Never alters player attributes or
 * randomly rejects valid decisions.
 */
export function computeTacticalExecutionFactor(execution: number): number {
  const safeExec = Number.isFinite(execution) ? execution : 70;
  return round2(0.6 + 0.4 * clamp((safeExec - 45) / 54, 0, 1));
}

const VALID_FORMATIONS = new Set<FormationKey>(
  Object.keys(FORMATION_SLOTS) as FormationKey[],
);

export const MIN_COHESION_FACTOR = 0.90;

/**
 * Composes a new cohesion disruption loss onto the current team cohesion state.
 * Uses bounded multiplicative composition with floor `MIN_COHESION_FACTOR` so
 * stacked interventions in the same window add real disorganization without
 * growing unboundedly.
 */
export function applyCohesionDisruption(
  currentCohesion: number,
  additionalLoss: number,
): number {
  const safeCurrent = clamp(
    Number.isFinite(currentCohesion) ? currentCohesion : 1.0,
    MIN_COHESION_FACTOR,
    1.0,
  );
  const safeLoss = clamp(Number.isFinite(additionalLoss) ? additionalLoss : 0, 0, 0.12);
  if (safeLoss <= 0) return safeCurrent;
  return clamp(safeCurrent * (1 - safeLoss), MIN_COHESION_FACTOR, 1.0);
}

/**
 * Execution-scaled cohesion recovery per match sequence.
 * - execution <= 45 -> 0.00095/seq (slow stabilization)
 * - execution = 72  -> 0.00158/seq
 * - execution >= 99 -> 0.00220/seq (rapid stabilization)
 */
export function computeCohesionRecoveryPerSeq(execution: number): number {
  const safeExec = Number.isFinite(execution) ? execution : 70;
  const norm = clamp((safeExec - 45) / 54, 0, 1);
  return 0.00075 + norm * 0.00095; // 0.00075/seq (45) .. 0.00170/seq (99)
}

const VALID_POSITIONS = new Set<Position>(
  Object.keys(COMPATIBLE_ROLES_BY_POSITION) as Position[],
);

/**
 * Deterministic reorganization cohesion multiplier after a `formation_change`.
 * Reuses the same normalized execution efficiency scale as Phase 3D (`0.60..1.00`)
 * but applies it exclusively as a temporary transitional cohesion factor in
 * `computeLiveStrength()` — never double-applied to `tacticalBlend` or metrics.
 *
 * execution >= 99 -> 1.000 (0.0% transitional cost)
 * execution <= 45 -> 0.952 (4.8% transitional cost at baseline complexity = 1.0)
 */
export function computeFormationReorganizationFactor(
  execution: number,
  complexity = 1.0,
): number {
  const loss = computeFormationChangeCohesionLossFromComplexity(execution, complexity);
  return clamp(1 - loss, MIN_COHESION_FACTOR, 1.0);
}

function computeFormationChangeCohesionLossFromComplexity(
  execution: number,
  complexity: number,
): number {
  const execFactor = computeTacticalExecutionFactor(execution);
  const safeComplexity = clamp(Number.isFinite(complexity) ? complexity : 1.0, 0.45, 1.45);
  return clamp((1 - execFactor) * 0.12 * safeComplexity, 0, 0.10);
}

export interface FormationReorganizationComplexityStats {
  activeCount: number;
  positionChangedCount: number;
  roleChangedOnlyCount: number;
  improvisedCount: number;
  meanFitDeficit: number;
  complexity: number;
}

/**
 * Measures real reorganization complexity from the shared optimal assignment
 * diff before applying a `formation_change`.
 */
export function computeFormationChangeComplexity(params: {
  activeCount: number;
  positionChangedCount: number;
  roleChangedOnlyCount: number;
  improvisedCount: number;
  totalFitDeficit: number;
}): FormationReorganizationComplexityStats {
  const safeActive = Math.max(1, params.activeCount);
  const posRatio = params.positionChangedCount / safeActive;
  const roleRatio = params.roleChangedOnlyCount / safeActive;
  const meanFitDeficit = params.totalFitDeficit / safeActive;
  const complexity = clamp(
    0.60 + posRatio * 1.35 + roleRatio * 0.45 + meanFitDeficit * 2.0,
    0.65,
    1.55,
  );
  return {
    activeCount: safeActive,
    positionChangedCount: params.positionChangedCount,
    roleChangedOnlyCount: params.roleChangedOnlyCount,
    improvisedCount: params.improvisedCount,
    meanFitDeficit,
    complexity,
  };
}

/**
 * Computes execution-scaled cohesion loss for a `formation_change` proportional
 * to the real number of moved/improvised players.
 */
export function computeFormationChangeCohesionLoss(
  execution: number,
  stats: Pick<FormationReorganizationComplexityStats, 'complexity'>,
): number {
  return computeFormationChangeCohesionLossFromComplexity(execution, stats.complexity);
}

/**
 * Deterministic cohesion multiplier after a single-player `role_or_position_adjustment`.
 * Milder than a full formation change (`0.980..1.000` at baseline complexity = 1.0).
 * Never double-applied to `tacticalBlend`.
 */
export function computeIndividualAdjustmentFactor(
  execution: number,
  complexity = 1.0,
): number {
  const execFactor = computeTacticalExecutionFactor(execution);
  const safeComplexity = clamp(Number.isFinite(complexity) ? complexity : 1.0, 0.5, 1.85);
  return clamp(1 - (1 - execFactor) * 0.05 * safeComplexity, MIN_COHESION_FACTOR, 1.0);
}

/**
 * Computes execution-scaled cohesion loss for a `role_or_position_adjustment`,
 * distinguishing role-only tweaks, natural position moves, swaps, and improvisations.
 */
export function computeIndividualAdjustmentCohesionLoss(params: {
  execution: number;
  isRoleChange: boolean;
  isPositionChange: boolean;
  fitFactor: number;
  swappedPlayer?: boolean;
  swappedFitFactor?: number;
}): number {
  let complexity = 0.75; // role-only tweak in same position
  if (params.isPositionChange) {
    if (params.fitFactor >= 0.88) {
      complexity = 1.05;
    } else {
      complexity = 1.35 + (0.88 - params.fitFactor) * 1.5;
    }
  } else if (params.fitFactor < 0.88) {
    // Role tweak on an already improvised player carries extra adaptation friction
    complexity = 0.90 + (0.88 - params.fitFactor) * 0.9;
  }
  if (params.swappedPlayer) {
    complexity += 0.35;
    if (typeof params.swappedFitFactor === 'number' && params.swappedFitFactor < 0.88) {
      complexity += (0.88 - params.swappedFitFactor) * 1.1;
    }
  }
  const execFactor = computeTacticalExecutionFactor(params.execution);
  return clamp((1 - execFactor) * 0.05 * clamp(complexity, 0.70, 1.95), 0, 0.08);
}

/**
 * Computes execution-scaled cohesion loss for a voluntary substitution based on
 * the incoming player's positional adaptation requirement.
 */
export function computeSubstitutionCohesionLoss(
  execution: number,
  incomingFitFactor: number,
): number {
  const safeFit = clamp(Number.isFinite(incomingFitFactor) ? incomingFitFactor : 1.0, 0.5, 1.0);
  const complexity =
    safeFit >= 0.96
      ? 0.85
      : safeFit >= 0.86
        ? 1.15
        : 1.55 + (0.86 - safeFit) * 1.8;
  const execFactor = computeTacticalExecutionFactor(execution);
  return clamp((1 - execFactor) * 0.038 * clamp(complexity, 0.80, 1.95), 0, 0.06);
}

/**
 * Globally optimal, deterministic assignment of active on-pitch players (n <= 11)
 * to distinct slots of `targetFormation` (m = 11) via the shared bitmask DP in
 * `tacticsEngine.ts`. Guarantees 1:1 parity with `coachDecisionEngine.ts`.
 */
export function computeOptimalFormationAssignments(
  activePlayers: readonly Pick<SimPlayerState, 'player' | 'slotIndex' | 'slotPos' | 'role'>[],
  targetFormation: FormationKey,
): FormationSlotAssignment[] {
  return computeOptimalFormationAssignmentsFromProfiles(
    activePlayers.map((p) => ({
      id: p.player.id,
      position: p.player.position,
      secondaryPositions: p.player.secondaryPositions,
      positionFamiliarity: p.player.positionFamiliarity,
      overall: p.player.overall,
      slotIndex: p.slotIndex,
      slotPos: p.slotPos,
      role: p.role,
    })),
    targetFormation,
  );
}

function updatePendingCoachConsequences(
  memory: CoachMatchMemory,
  observedAt: {
    minute: number;
    scoreDiff: number;
    xgFor: number;
    xgAgainst: number;
    possessionPct: number;
  },
): CoachMatchMemory {
  let changed = false;
  const nextRecords = memory.records.map((rec) => {
    if (!rec.executed || rec.consequences !== null) return rec;
    changed = true;
    return {
      ...rec,
      consequences: {
        observedAtMinute: observedAt.minute,
        minutesAfterDecision: Math.max(0, observedAt.minute - rec.minute),
        scoreDiffChange: observedAt.scoreDiff - rec.observation.scoreDiff,
        xgForDelta: round2(observedAt.xgFor - rec.observation.xgFor),
        xgAgainstDelta: round2(observedAt.xgAgainst - rec.observation.xgAgainst),
        possessionPctDelta: observedAt.possessionPct - rec.observation.possessionPct,
        summary: `Mudanças observadas entre ${rec.minute}' e ${observedAt.minute}' após a decisão.`,
      },
    };
  });
  return changed ? { ...memory, records: nextRecords } : memory;
}

function validateSlotAssignmentsList(
  slotAssignments: Array<{ slotIndex: number; playerId: string; role?: PlayerRole }>,
  targetSlots: readonly FormationSlot[],
  expectedPlayers: Map<string, Player>,
  label: string,
  options?: {
    checkGkSeparation?: boolean;
    requireMinFit?: number;
    incomingPlayerId?: string;
  },
): { accepted: boolean; rejectionReason?: string } {
  if (!Array.isArray(slotAssignments)) {
    return {
      accepted: false,
      rejectionReason: `Atribuições de slots inválidas na ${label}.`,
    };
  }
  const seenSlots = new Set<number>();
  const seenPlayers = new Set<string>();
  for (const entry of slotAssignments) {
    if (
      !entry ||
      !Number.isInteger(entry.slotIndex) ||
      entry.slotIndex < 0 ||
      entry.slotIndex >= targetSlots.length
    ) {
      return {
        accepted: false,
        rejectionReason: `Índice de slot inválido na ${label}.`,
      };
    }
    if (seenSlots.has(entry.slotIndex)) {
      return {
        accepted: false,
        rejectionReason: `Slot duplicado na ${label}.`,
      };
    }
    const playerObj = entry.playerId ? expectedPlayers.get(entry.playerId) : undefined;
    if (!playerObj) {
      return {
        accepted: false,
        rejectionReason: `Jogador indisponível ou não ativo em campo na ${label}.`,
      };
    }
    if (seenPlayers.has(entry.playerId)) {
      return {
        accepted: false,
        rejectionReason: `Jogador duplicado na ${label}.`,
      };
    }
    const slot = targetSlots[entry.slotIndex];
    if (
      entry.role !== undefined &&
      !isRoleCompatibleWithPosition(entry.role, slot.position)
    ) {
      return {
        accepted: false,
        rejectionReason: 'Função tática incompatível com a posição do slot informado.',
      };
    }
    if (options?.checkGkSeparation) {
      const playerIsGk = playerObj.position === 'GOL';
      const slotIsGk = slot.position === 'GOL';
      if (playerIsGk !== slotIsGk) {
        return {
          accepted: false,
          rejectionReason: 'Conversão entre goleiro e jogador de linha não é permitida na reorganização.',
        };
      }
    }
    if (options?.incomingPlayerId && entry.playerId === options.incomingPlayerId) {
      if (!evaluatePositionalFit(playerObj, slot.position).allowedForVoluntarySub) {
        return {
          accepted: false,
          rejectionReason: 'Reserva incompatível com a posição atribuída na reorganização.',
        };
      }
    } else if (options?.requireMinFit !== undefined) {
      const fit = evaluatePositionalFit(playerObj, slot.position).fitFactor;
      if (fit < options.requireMinFit) {
        return {
          accepted: false,
          rejectionReason: 'Reorganização posicional inválida: incompatibilidade excessiva para jogador em campo.',
        };
      }
    }
    seenSlots.add(entry.slotIndex);
    seenPlayers.add(entry.playerId);
  }
  if (seenPlayers.size !== expectedPlayers.size) {
    return {
      accepted: false,
      rejectionReason: `A ${label} deve atribuir todos os jogadores ativos em campo sem remoções.`,
    };
  }
  return { accepted: true };
}

export function validateCoachDecision(
  decision: CoachDecision,
  rt: TeamRuntime,
  coachCtx: CoachExecutionContext,
  minute?: number,
): { accepted: boolean; rejectionReason?: string } {
  if (coachCtx.side !== rt.side || coachCtx.profile.clubId !== rt.club.id) {
    return {
      accepted: false,
      rejectionReason: 'Identidade da equipe ou do treinador incompatível com o contexto.',
    };
  }
  if (!decision.decisionId || coachCtx.executedDecisionIds.has(decision.decisionId)) {
    return {
      accepted: false,
      rejectionReason: 'Decisão duplicada, obsoleta ou sem identificador válido.',
    };
  }

  switch (decision.type) {
    case 'no_action':
      return { accepted: true };
    case 'substitution': {
      if (rt.subsUsed >= 5) {
        return { accepted: false, rejectionReason: 'Limite de 5 substituições atingido.' };
      }
      if (
        minute !== undefined &&
        minute !== 45 &&
        rt.lastSubWindowMinute !== minute &&
        rt.subWindowsUsed >= 3
      ) {
        return {
          accepted: false,
          rejectionReason: 'Limite de 3 janelas de substituição atingido.',
        };
      }
      if (!decision.outPlayerId || !decision.inPlayerId || decision.outPlayerId === decision.inPlayerId) {
        return {
          accepted: false,
          rejectionReason: 'Identificadores de substituição inválidos.',
        };
      }
      const outPlayer = rt.lineup.find((p) => p.player.id === decision.outPlayerId);
      if (!outPlayer || !outPlayer.onPitch || outPlayer.sentOff || outPlayer.incapacitated) {
        return {
          accepted: false,
          rejectionReason: 'Jogador indicado para sair não está ativo em campo.',
        };
      }
      const inPlayer = rt.bench.find((b) => b.id === decision.inPlayerId);
      if (!inPlayer) {
        return {
          accepted: false,
          rejectionReason: 'Jogador indicado para entrar não está disponível no banco.',
        };
      }

      const hasReorg = decision.newFormation !== undefined || decision.slotAssignments !== undefined;
      if (!hasReorg) {
        if (
          decision.targetSlotIndex !== undefined &&
          (!Number.isInteger(decision.targetSlotIndex) ||
            decision.targetSlotIndex !== outPlayer.slotIndex)
        ) {
          return {
            accepted: false,
            rejectionReason: 'Slot de destino não corresponde ao slot do jogador substituído.',
          };
        }
        if (decision.targetPosition !== undefined && decision.targetPosition !== outPlayer.slotPos) {
          return {
            accepted: false,
            rejectionReason: 'Posição de destino não corresponde à posição do jogador substituído.',
          };
        }
        if (!evaluatePositionalFit(inPlayer, outPlayer.slotPos).allowedForVoluntarySub) {
          return {
            accepted: false,
            rejectionReason: 'Reserva incompatível com a posição do jogador substituído.',
          };
        }
        return { accepted: true };
      }

      // Atomic validation for substitution WITH positional reorganization
      const effectiveFormation: FormationKey = decision.newFormation ?? rt.tactics.formation;
      if (!VALID_FORMATIONS.has(effectiveFormation)) {
        return { accepted: false, rejectionReason: 'Formação alvo inválida na substituição.' };
      }
      if (effectiveFormation !== rt.tactics.formation) {
        if (rt.formationChangesUsed >= 2) {
          return {
            accepted: false,
            rejectionReason: 'Limite estrutural de mudanças de formação nesta partida atingido.',
          };
        }
        if (
          minute !== undefined &&
          rt.lastFormationChangeMinute !== null &&
          minute - rt.lastFormationChangeMinute < 30
        ) {
          return {
            accepted: false,
            rejectionReason: 'Intervalo mínimo de reorganização entre mudanças de formação ainda em curso.',
          };
        }
      }

      const targetSlots = FORMATION_SLOTS[effectiveFormation];
      const remainingActive = getActivePlayers(rt).filter((p) => p.player.id !== outPlayer.player.id);
      const expectedPlayers = new Map<string, Player>();
      for (const p of remainingActive) {
        expectedPlayers.set(p.player.id, p.player);
      }
      expectedPlayers.set(inPlayer.id, inPlayer);

      if (decision.slotAssignments !== undefined) {
        const listCheck = validateSlotAssignmentsList(
          decision.slotAssignments,
          targetSlots,
          expectedPlayers,
          'substituição com reorganização',
          {
            checkGkSeparation: true,
            requireMinFit: 0.72,
            incomingPlayerId: inPlayer.id,
          },
        );
        if (!listCheck.accepted) return listCheck;

        const inEntry = decision.slotAssignments.find((a) => a.playerId === inPlayer.id)!;
        if (
          decision.targetSlotIndex !== undefined &&
          (!Number.isInteger(decision.targetSlotIndex) ||
            decision.targetSlotIndex !== inEntry.slotIndex)
        ) {
          return {
            accepted: false,
            rejectionReason: 'Slot de destino não corresponde ao slot atribuído ao reserva na reorganização.',
          };
        }
        if (
          decision.targetPosition !== undefined &&
          decision.targetPosition !== targetSlots[inEntry.slotIndex].position
        ) {
          return {
            accepted: false,
            rejectionReason: 'Posição de destino não corresponde à posição atribuída ao reserva na reorganização.',
          };
        }
      } else {
        // Validate auto-computed optimal reorganization before committing
        const postSubCandidates: Array<Pick<SimPlayerState, 'player' | 'slotIndex' | 'slotPos' | 'role'>> = [
          ...remainingActive,
          {
            player: inPlayer,
            slotIndex: outPlayer.slotIndex,
            slotPos: outPlayer.slotPos,
            role: outPlayer.role,
          },
        ];
        const autoAssignments = computeOptimalFormationAssignments(postSubCandidates, effectiveFormation);
        const autoCheck = validateSlotAssignmentsList(
          autoAssignments,
          targetSlots,
          expectedPlayers,
          'substituição com reorganização',
          {
            checkGkSeparation: true,
            requireMinFit: 0.72,
            incomingPlayerId: inPlayer.id,
          },
        );
        if (!autoCheck.accepted) return autoCheck;
        const inEntry = autoAssignments.find((a) => a.playerId === inPlayer.id);
        if (!inEntry) {
          return {
            accepted: false,
            rejectionReason: 'Reserva não pôde ser alocado na reorganização.',
          };
        }
        if (
          decision.targetSlotIndex !== undefined &&
          (!Number.isInteger(decision.targetSlotIndex) ||
            decision.targetSlotIndex !== inEntry.slotIndex)
        ) {
          return {
            accepted: false,
            rejectionReason: 'Slot de destino não corresponde à reorganização calculada.',
          };
        }
        if (
          decision.targetPosition !== undefined &&
          decision.targetPosition !== targetSlots[inEntry.slotIndex].position
        ) {
          return {
            accepted: false,
            rejectionReason: 'Posição de destino não corresponde à reorganização calculada.',
          };
        }
      }
      return { accepted: true };
    }
    case 'tactical_adjustment': {
      const c = decision.changes;
      if (
        !c.mentality &&
        !c.pressing &&
        !c.defensiveLine &&
        !c.width &&
        !c.tempo &&
        !c.passingStyle
      ) {
        return { accepted: false, rejectionReason: 'Nenhuma alteração tática informada.' };
      }
      if (c.mentality && !VALID_MENTALITIES.has(c.mentality)) {
        return { accepted: false, rejectionReason: 'Mentalidade tática inválida.' };
      }
      if (c.pressing && !VALID_PRESSING.has(c.pressing)) {
        return { accepted: false, rejectionReason: 'Estilo de pressão inválido.' };
      }
      if (c.defensiveLine && !VALID_DEFENSIVE_LINES.has(c.defensiveLine)) {
        return { accepted: false, rejectionReason: 'Linha defensiva inválida.' };
      }
      if (c.width && !VALID_WIDTHS.has(c.width)) {
        return { accepted: false, rejectionReason: 'Largura tática inválida.' };
      }
      if (c.tempo && !VALID_TEMPOS.has(c.tempo)) {
        return { accepted: false, rejectionReason: 'Ritmo tático inválido.' };
      }
      if (c.passingStyle && !VALID_PASSING.has(c.passingStyle)) {
        return { accepted: false, rejectionReason: 'Estilo de passes inválido.' };
      }
      return { accepted: true };
    }
    case 'formation_change': {
      if (!VALID_FORMATIONS.has(decision.newFormation)) {
        return { accepted: false, rejectionReason: 'Formação alvo inválida.' };
      }
      if (decision.newFormation === rt.tactics.formation) {
        return {
          accepted: false,
          rejectionReason: 'A equipe já está atuando na formação solicitada.',
        };
      }
      if (rt.formationChangesUsed >= 2) {
        return {
          accepted: false,
          rejectionReason: 'Limite estrutural de mudanças de formação nesta partida atingido.',
        };
      }
      if (
        minute !== undefined &&
        rt.lastFormationChangeMinute !== null &&
        minute - rt.lastFormationChangeMinute < 30
      ) {
        return {
          accepted: false,
          rejectionReason: 'Intervalo mínimo de reorganização entre mudanças de formação ainda em curso.',
        };
      }
      const targetSlots = FORMATION_SLOTS[decision.newFormation];
      const activePlayers = getActivePlayers(rt);
      if (activePlayers.length === 0) {
        return {
          accepted: false,
          rejectionReason: 'Não há jogadores ativos em campo para reorganizar a formação.',
        };
      }
      if (decision.slotAssignments !== undefined) {
        const expectedPlayers = new Map<string, Player>();
        for (const p of activePlayers) {
          expectedPlayers.set(p.player.id, p.player);
        }
        return validateSlotAssignmentsList(
          decision.slotAssignments,
          targetSlots,
          expectedPlayers,
          'mudança de formação',
        );
      }
      return { accepted: true };
    }
    case 'role_or_position_adjustment': {
      if (!decision.playerId) {
        return { accepted: false, rejectionReason: 'Identificador do jogador inválido.' };
      }
      const playerState = rt.lineup.find((p) => p.player.id === decision.playerId);
      if (!playerState || !playerState.onPitch || playerState.sentOff || playerState.incapacitated) {
        return {
          accepted: false,
          rejectionReason: 'Jogador indicado para ajuste não está ativo em campo.',
        };
      }
      const slots = FORMATION_SLOTS[rt.tactics.formation];
      if (
        !Number.isInteger(decision.slotIndex) ||
        decision.slotIndex < 0 ||
        decision.slotIndex >= slots.length
      ) {
        return {
          accepted: false,
          rejectionReason: 'Índice de slot inválido para o ajuste individual.',
        };
      }
      if (decision.newPosition === undefined && decision.newRole === undefined) {
        return {
          accepted: false,
          rejectionReason: 'Nenhuma nova posição ou função informada para o ajuste individual.',
        };
      }

      const targetSlot = slots[decision.slotIndex];
      const isMovingSlot = decision.slotIndex !== playerState.slotIndex;
      const occupant = isMovingSlot
        ? getActivePlayers(rt).find((p) => p.slotIndex === decision.slotIndex)
        : undefined;

      // Forbid any goalkeeper <-> outfield conversion (direct or via slot swap)
      const playerIsGk = playerState.player.position === 'GOL' || playerState.slotPos === 'GOL';
      if (playerIsGk && decision.newPosition !== undefined && decision.newPosition !== 'GOL') {
        return {
          accepted: false,
          rejectionReason: 'Goleiros não podem ser improvisados como jogadores de linha.',
        };
      }
      if (!playerIsGk && decision.newPosition === 'GOL') {
        return {
          accepted: false,
          rejectionReason: 'Jogadores de linha não podem assumir a posição de goleiro.',
        };
      }
      if (isMovingSlot) {
        const targetIsGk = targetSlot.position === 'GOL';
        if (playerIsGk !== targetIsGk) {
          return {
            accepted: false,
            rejectionReason: 'Conversão entre goleiro e jogador de linha não é permitida.',
          };
        }
        if (occupant) {
          const occIsGk = occupant.player.position === 'GOL' || occupant.slotPos === 'GOL';
          if (occIsGk !== playerIsGk) {
            return {
              accepted: false,
              rejectionReason: 'Troca de slot envolvendo goleiro não é permitida.',
            };
          }
        }
      }

      if (decision.newPosition !== undefined && !VALID_POSITIONS.has(decision.newPosition)) {
        return { accepted: false, rejectionReason: 'Posição alvo inválida.' };
      }

      const effectivePos: Position =
        decision.newPosition ?? (isMovingSlot ? targetSlot.position : playerState.slotPos);
      const fit = getPositionFitFactor(playerState.player, effectivePos);
      if (fit < 0.72) {
        return {
          accepted: false,
          rejectionReason: 'Improvisação inviável: incompatibilidade posicional excessiva.',
        };
      }

      if (decision.newRole !== undefined) {
        if (!isRoleCompatibleWithPosition(decision.newRole, effectivePos)) {
          return {
            accepted: false,
            rejectionReason: 'Função tática incompatível com a posição alvo.',
          };
        }
      }

      // Reject pure no-op adjustments
      const effectiveRole: PlayerRole =
        decision.newRole ??
        (isRoleCompatibleWithPosition(playerState.role, effectivePos)
          ? playerState.role
          : (COMPATIBLE_ROLES_BY_POSITION[effectivePos]?.[0] ?? targetSlot.defaultRole));
      if (
        !isMovingSlot &&
        effectivePos === playerState.slotPos &&
        effectiveRole === playerState.role
      ) {
        return {
          accepted: false,
          rejectionReason: 'O jogador já atua na posição e função solicitadas.',
        };
      }

      return { accepted: true };
    }
  }
}

function applyCoachDecision(
  decision: CoachDecision,
  rt: TeamRuntime,
  coachCtx: CoachExecutionContext,
  players: Record<string, Player>,
  minute: number,
  events: MatchEvent[],
): { accepted: boolean; rejectionReason?: string; executed: boolean } {
  const validation = validateCoachDecision(decision, rt, coachCtx, minute);
  if (!validation.accepted) {
    return {
      accepted: false,
      rejectionReason: validation.rejectionReason,
      executed: false,
    };
  }

  coachCtx.executedDecisionIds.add(decision.decisionId);

  if (decision.type === 'no_action') {
    return { accepted: true, executed: false };
  }

  if (decision.type === 'tactical_adjustment') {
    const prevTactics = rt.tactics;

    rt.tactics = {
      ...rt.tactics,
      ...decision.changes,
    };
    const execFactor = computeTacticalExecutionFactor(coachCtx.profile.competencies.execution);

    // Accumulate weighted categorical distribution ONLY for fields that actually changed.
    // Unchanged fields keep their residual distribution untouched (never double-scaled).
    const c = decision.changes;
    if (c.mentality !== undefined && c.mentality !== prevTactics.mentality) {
      rt.tacticalBlend.mentality = applyTacticalFieldTransition(
        rt.tacticalBlend.mentality,
        c.mentality,
        execFactor,
      );
    }
    if (c.pressing !== undefined && c.pressing !== prevTactics.pressing) {
      rt.tacticalBlend.pressing = applyTacticalFieldTransition(
        rt.tacticalBlend.pressing,
        c.pressing,
        execFactor,
      );
    }
    if (c.defensiveLine !== undefined && c.defensiveLine !== prevTactics.defensiveLine) {
      rt.tacticalBlend.defensiveLine = applyTacticalFieldTransition(
        rt.tacticalBlend.defensiveLine,
        c.defensiveLine,
        execFactor,
      );
    }
    if (c.width !== undefined && c.width !== prevTactics.width) {
      rt.tacticalBlend.width = applyTacticalFieldTransition(
        rt.tacticalBlend.width,
        c.width,
        execFactor,
      );
    }
    if (c.tempo !== undefined && c.tempo !== prevTactics.tempo) {
      rt.tacticalBlend.tempo = applyTacticalFieldTransition(
        rt.tacticalBlend.tempo,
        c.tempo,
        execFactor,
      );
    }
    if (c.passingStyle !== undefined && c.passingStyle !== prevTactics.passingStyle) {
      rt.tacticalBlend.passingStyle = applyTacticalFieldTransition(
        rt.tacticalBlend.passingStyle,
        c.passingStyle,
        execFactor,
      );
    }

    // Recalculate derived metrics ONCE from the joint effective distributions.
    // Do NOT apply execFactor again here — the distributions already incorporate it.
    const effectiveMetrics = computeEffectiveTacticalMetrics(
      rt.tactics,
      rt.tacticalBlend,
      players,
    );
    rt.attackPower = effectiveMetrics.attackPower;
    rt.midfieldControl = effectiveMetrics.midfieldControl;
    rt.defenseSolidity = effectiveMetrics.defenseSolidity;
    rt.pressingIntensity = effectiveMetrics.pressingIntensity;
    rt.compactness = effectiveMetrics.compactness;
    rt.widthSpread = effectiveMetrics.widthSpread;
    rt.hasPendingTacticalBlend =
      computeTacticalAssimilationPct(rt.tactics, rt.tacticalBlend) < 99.95;
    return { accepted: true, executed: true };
  }

  if (decision.type === 'role_or_position_adjustment') {
    const slots = FORMATION_SLOTS[rt.tactics.formation];
    const playerState = rt.lineup.find((p) => p.player.id === decision.playerId)!;
    const oldSlotIndex = playerState.slotIndex;
    const targetSlotIndex = decision.slotIndex;
    const targetSlot = slots[targetSlotIndex];
    const isMovingSlot = targetSlotIndex !== oldSlotIndex;
    const occupant = isMovingSlot
      ? getActivePlayers(rt).find((p) => p.slotIndex === targetSlotIndex)
      : undefined;

    const effectivePos: Position =
      decision.newPosition ?? (isMovingSlot ? targetSlot.position : playerState.slotPos);
    const effectiveRole: PlayerRole =
      decision.newRole ??
      (isRoleCompatibleWithPosition(playerState.role, effectivePos)
        ? playerState.role
        : (COMPATIBLE_ROLES_BY_POSITION[effectivePos]?.[0] ?? targetSlot.defaultRole));

    const nextStarterIds = [...rt.tactics.starterIds];
    while (nextStarterIds.length < slots.length) {
      nextStarterIds.push('');
    }
    const nextSlotRoles: Record<number, PlayerRole> = { ...rt.tactics.slotRoles };

    // Use a slot descriptor adjusted to the effective position so coordinates reflect the move
    const slotForCoord: FormationSlot =
      effectivePos === targetSlot.position
        ? targetSlot
        : { ...targetSlot, position: effectivePos };
    const coord = computeEffectiveRoleAdjustedCoord(
      slotForCoord,
      effectiveRole,
      rt.tactics,
      rt.tacticalBlend,
      rt.side,
    );

    const prevPos = playerState.slotPos;
    const prevRole = playerState.role;
    const newFitFactor = getPositionFitFactor(playerState.player, effectivePos);
    const swappedFitFactor =
      isMovingSlot && occupant
        ? getPositionFitFactor(occupant.player, slots[oldSlotIndex].position)
        : undefined;

    if (isMovingSlot) {
      if (occupant) {
        // Atomic swap: move occupant into oldSlotIndex without duplicating or dropping either player
        const oldSlot = slots[oldSlotIndex];
        const occNewRole: PlayerRole = isRoleCompatibleWithPosition(
          occupant.role,
          oldSlot.position,
        )
          ? occupant.role
          : oldSlot.defaultRole;
        const occCoord = computeEffectiveRoleAdjustedCoord(
          oldSlot,
          occNewRole,
          rt.tactics,
          rt.tacticalBlend,
          rt.side,
        );
        occupant.slotIndex = oldSlotIndex;
        occupant.slotPos = oldSlot.position;
        occupant.role = occNewRole;
        occupant.fitFactor = swappedFitFactor ?? getPositionFitFactor(occupant.player, oldSlot.position);
        occupant.baseX = occCoord.x;
        occupant.baseY = occCoord.y;
        nextStarterIds[oldSlotIndex] = occupant.player.id;
        nextSlotRoles[oldSlotIndex] = occNewRole;
      } else {
        // Moving into an empty slot leaves the previous slot empty
        nextStarterIds[oldSlotIndex] = '';
        nextSlotRoles[oldSlotIndex] = slots[oldSlotIndex].defaultRole;
      }
    }

    playerState.slotIndex = targetSlotIndex;
    playerState.slotPos = effectivePos;
    playerState.role = effectiveRole;
    playerState.fitFactor = newFitFactor;
    playerState.baseX = coord.x;
    playerState.baseY = coord.y;
    nextStarterIds[targetSlotIndex] = playerState.player.id;
    nextSlotRoles[targetSlotIndex] = effectiveRole;

    rt.tactics = {
      ...rt.tactics,
      starterIds: nextStarterIds,
      slotRoles: nextSlotRoles,
    };

    // Preserve rt.tacticalBlend untouched; ALWAYS recalculate derived metrics so in-place role/position changes take effect
    const effectiveMetrics = computeEffectiveTacticalMetrics(
      rt.tactics,
      rt.tacticalBlend,
      players,
    );
    rt.attackPower = effectiveMetrics.attackPower;
    rt.midfieldControl = effectiveMetrics.midfieldControl;
    rt.defenseSolidity = effectiveMetrics.defenseSolidity;
    rt.pressingIntensity = effectiveMetrics.pressingIntensity;
    rt.compactness = effectiveMetrics.compactness;
    rt.widthSpread = effectiveMetrics.widthSpread;

    // Complexity-scaled cumulative cohesion loss based on coach execution
    const indLoss = computeIndividualAdjustmentCohesionLoss({
      execution: coachCtx.profile.competencies.execution,
      isRoleChange: effectiveRole !== prevRole,
      isPositionChange: isMovingSlot || effectivePos !== prevPos,
      fitFactor: newFitFactor,
      swappedPlayer: Boolean(isMovingSlot && occupant),
      swappedFitFactor,
    });
    rt.formationCohesionFactor = applyCohesionDisruption(rt.formationCohesionFactor, indLoss);

    return { accepted: true, executed: true };
  }

  if (decision.type === 'formation_change') {
    const newFormation = decision.newFormation;
    const targetSlots = FORMATION_SLOTS[newFormation];
    const activePlayers = getActivePlayers(rt);
    const activeById = new Map(activePlayers.map((p) => [p.player.id, p]));

    const resolvedAssignments: FormationSlotAssignment[] = decision.slotAssignments
      ? decision.slotAssignments.map((entry) => {
          const ps = activeById.get(entry.playerId)!;
          const slot = targetSlots[entry.slotIndex];
          const role: PlayerRole =
            entry.role && isRoleCompatibleWithPosition(entry.role, slot.position)
              ? entry.role
              : isRoleCompatibleWithPosition(ps.role, slot.position)
                ? ps.role
                : slot.defaultRole;
          return {
            slotIndex: entry.slotIndex,
            playerId: entry.playerId,
            role,
            fitFactor: getPositionFitFactor(ps.player, slot.position),
          };
        })
      : computeOptimalFormationAssignments(activePlayers, newFormation);

    const nextStarterIds: string[] = new Array(targetSlots.length).fill('');
    const nextSlotRoles: Record<number, PlayerRole> = {};
    for (const slot of targetSlots) {
      nextSlotRoles[slot.slotIndex] = slot.defaultRole;
    }

    const tacticsWithNewFormation: TacticsConfig = {
      ...rt.tactics,
      formation: newFormation,
      starterIds: nextStarterIds,
      slotRoles: nextSlotRoles,
    };

    // Measure real reorganization complexity BEFORE mutating player states
    let positionChangedCount = 0;
    let roleChangedOnlyCount = 0;
    let improvisedCount = 0;
    let totalFitDeficit = 0;

    for (const assignment of resolvedAssignments) {
      const ps = activeById.get(assignment.playerId);
      if (!ps) continue;
      const slot = targetSlots[assignment.slotIndex];
      if (ps.slotPos !== slot.position) {
        positionChangedCount++;
      } else if (ps.role !== assignment.role) {
        roleChangedOnlyCount++;
      }
      if (assignment.fitFactor < 0.88) {
        improvisedCount++;
      }
      totalFitDeficit += Math.max(0, 1 - assignment.fitFactor);

      const coord = computeEffectiveRoleAdjustedCoord(
        slot,
        assignment.role,
        tacticsWithNewFormation,
        rt.tacticalBlend,
        rt.side,
      );
      ps.slotIndex = assignment.slotIndex;
      ps.slotPos = slot.position;
      ps.role = assignment.role;
      ps.fitFactor = assignment.fitFactor;
      ps.baseX = coord.x;
      ps.baseY = coord.y;
      nextStarterIds[assignment.slotIndex] = ps.player.id;
      nextSlotRoles[assignment.slotIndex] = assignment.role;
    }

    rt.tactics = tacticsWithNewFormation;
    rt.formationChangesUsed++;
    rt.lastFormationChangeMinute = minute;

    // Preserve rt.tacticalBlend untouched; recalculate derived metrics ONCE.
    const effectiveMetrics = computeEffectiveTacticalMetrics(
      rt.tactics,
      rt.tacticalBlend,
      players,
    );
    rt.attackPower = effectiveMetrics.attackPower;
    rt.midfieldControl = effectiveMetrics.midfieldControl;
    rt.defenseSolidity = effectiveMetrics.defenseSolidity;
    rt.pressingIntensity = effectiveMetrics.pressingIntensity;
    rt.compactness = effectiveMetrics.compactness;
    rt.widthSpread = effectiveMetrics.widthSpread;

    // Temporary deterministic reorganization cohesion cost proportional to real
    // complexity & coach execution, composed multiplicatively with floor 0.90.
    const complexityStats = computeFormationChangeComplexity({
      activeCount: activePlayers.length,
      positionChangedCount,
      roleChangedOnlyCount,
      improvisedCount,
      totalFitDeficit,
    });
    const reorgLoss = computeFormationChangeCohesionLoss(
      coachCtx.profile.competencies.execution,
      complexityStats,
    );
    rt.formationCohesionFactor = applyCohesionDisruption(rt.formationCohesionFactor, reorgLoss);

    return { accepted: true, executed: true };
  }

  // Voluntary substitution via unified committer (deterministic dayForm seed; never mutates coachCtx.rng)
  const outPlayer = rt.lineup.find((p) => p.player.id === decision.outPlayerId)!;
  const inPlayer = rt.bench.find((b) => b.id === decision.inPlayerId)!;
  commitSubstitution({
    rt,
    outPlayer,
    inPlayer,
    minute,
    players,
    events,
    isForced: false,
    execution: coachCtx.profile.competencies.execution,
    newFormation: decision.newFormation,
    slotAssignments: decision.slotAssignments,
  });

  return { accepted: true, executed: true };
}

export function simulateMatch(
  fixture: Fixture,
  clubs: Record<string, Club>,
  players: Record<string, Player>,
  context: MatchSimulationContext = {},
): MatchSimulationOutput {
  const season = context.season ?? 1;
  const worldSeed = context.worldSeed ?? 2026;
  const seed = deriveMatchSeed(fixture.id, season, worldSeed);
  const rng = context.rng ?? createMatchRng(seed);
  const includeFullReport = context.includeFullReport ?? true;

  const homeClub = clubs[fixture.homeClubId];
  const awayClub = clubs[fixture.awayClubId];

  const homeCoachProfile =
    context.homeCoach ??
    buildCoachMatchProfile(
      buildDeterministicOpponentCoach(homeClub, season, worldSeed),
      {
        clubId: homeClub.id,
        side: 'home',
        season,
        isUserClub: false,
      },
    );
  const awayCoachProfile =
    context.awayCoach ??
    buildCoachMatchProfile(
      buildDeterministicOpponentCoach(awayClub, season, worldSeed),
      {
        clubId: awayClub.id,
        side: 'away',
        season,
        isUserClub: false,
      },
    );

  // Independent deterministic execution contexts per team (RNGs remain private to the engine)
  const homeCoachCtx: CoachExecutionContext = {
    side: 'home',
    profile: homeCoachProfile,
    memory: createEmptyCoachMatchMemory({
      fixtureId: fixture.id,
      season,
      profile: homeCoachProfile,
    }),
    rng: createCoachRngStream(seed, 'home'),
    executedDecisionIds: new Set<string>(),
  };
  const awayCoachCtx: CoachExecutionContext = {
    side: 'away',
    profile: awayCoachProfile,
    memory: createEmptyCoachMatchMemory({
      fixtureId: fixture.id,
      season,
      profile: awayCoachProfile,
    }),
    rng: createCoachRngStream(seed, 'away'),
    executedDecisionIds: new Set<string>(),
  };
  const homeFormationEvalCache = new Map<string, FormationAssignmentEvaluation>();
  const awayFormationEvalCache = new Map<string, FormationAssignmentEvaluation>();
  let nextScheduledIdx = 0;
  let evaluationCounter = 0;
  let lastEvalMinute = -1;
  let pendingPostGoalEval = false;
  let lastEvalHomeGoals = 0;
  let lastEvalAwayGoals = 0;
  const injuryRng = createMatchRng(deriveInjuryStreamSeed(seed));
  const injuryRound = fixture.round ?? 1;

  // Use precomputed squads when provided; otherwise collect both in a single pass
  let homeSeniorSquad = context.precomputedHomeSeniorSquad;
  let awaySeniorSquad = context.precomputedAwaySeniorSquad;
  if (!homeSeniorSquad || !awaySeniorSquad) {
    const hList: Player[] = [];
    const aList: Player[] = [];
    const homeId = homeClub.id;
    const awayId = awayClub.id;
    for (const pid in players) {
      const p = players[pid];
      if (p.clubId === homeId) {
        if (isSeniorSquadPlayer(p)) hList.push(p);
      } else if (p.clubId === awayId) {
        if (isSeniorSquadPlayer(p)) aList.push(p);
      }
    }
    homeSeniorSquad = homeSeniorSquad ?? hList;
    awaySeniorSquad = awaySeniorSquad ?? aList;
  }

  const homeRt = buildTeamRuntime(
    'home',
    homeClub,
    players,
    rng,
    context.homeRank,
    context.leagueSize,
    fixture.isKnockout,
    context.homeBehavioral,
    fixture.id,
    fixture.round,
    context.season,
    homeSeniorSquad,
  );
  const awayRt = buildTeamRuntime(
    'away',
    awayClub,
    players,
    rng,
    context.awayRank,
    context.leagueSize,
    fixture.isKnockout,
    context.awayBehavioral,
    fixture.id,
    fixture.round,
    context.season,
    awaySeniorSquad,
  );

  // Seed baseline off-the-ball structural positioning samples reflecting real tactical setup
  for (const rt of [homeRt, awayRt]) {
    for (const p of rt.lineup) {
      addSpatialSample(p, rt, p.baseX, p.baseY, 4.0);
    }
  }

  // Home advantage scales subtly with stadium capacity & club reputation
  const homeAdvantage = 2.6 + clamp((homeClub.stadiumCapacity - 15000) / 50000, 0, 1.4);
  const isBigMatch =
    Boolean(fixture.isKnockout) ||
    Math.abs(homeClub.reputation - awayClub.reputation) <= 6;

  // Determine total sequences from combined tempo & pressing
  const tempoScore = (rt: TeamRuntime) =>
    rt.tactics.tempo === 'veloz' ? 5 : rt.tactics.tempo === 'lento' ? -4 : 0;
  const totalSequences = clamp(
    Math.round(114 + tempoScore(homeRt) + tempoScore(awayRt) + (rng() - 0.5) * 10),
    102,
    128,
  );

  let homeGoals = 0;
  let awayGoals = 0;
  const events: MatchEvent[] = [];
  const shotsTelemetry: MatchShotTelemetry[] = [];
  const recoveries: MatchSpatialPoint[] = [];
  const creationZones: MatchSpatialPoint[] = [];
  const controversies: MatchControversy[] = [];
  const zoneCounts = { def: 0, mid: 0, atk: 0 };
  const momentumBuckets = new Array<number>(18).fill(0);

  // Decide organic controversy budget: ~8.5% of matches, max 1 controversy
  const controversyEligible = rng() < 0.088;
  let controversyUsed = false;
  let prevMinute = 0;
  let eventSeq = 0;

  const nextEvId = (prefix: string) => `ev_${prefix}_${++eventSeq}`;

  const recordZoneTime = (x: number, weight = 1) => {
    const z = getThird(x);
    zoneCounts[z] += weight;
  };

  const addMomentum = (minute: number, side: 'home' | 'away', delta: number) => {
    const bucket = clamp(Math.floor((minute - 1) / 5), 0, 17);
    momentumBuckets[bucket] += side === 'home' ? delta : -delta;
  };

  const executeShot = (
    attRt: TeamRuntime,
    defRt: TeamRuntime,
    shooter: SimPlayerState,
    creator: SimPlayerState | null,
    minute: number,
    phase: MatchPlayPhase,
    corridor: PitchCorridor,
    baseXg: number,
    isPenalty = false,
    isControversialPenalty = false,
  ) => {
    const isHome = attRt.side === 'home';
    const gk = getActiveGoalkeeper(defRt);
    const isClutch = minute >= 68 && Math.abs(homeGoals - awayGoals) <= 1;

    // Spatial coordinates for shot
    let shotX: number;
    let shotY: number;
    if (isPenalty) {
      shotX = isHome ? 89 : 11;
      shotY = 50;
    } else if (baseXg >= 0.28) {
      shotX = isHome ? 87 + rng() * 9 : 4 + rng() * 9;
      shotY = 38 + rng() * 24;
    } else if (baseXg >= 0.12) {
      shotX = isHome ? 81 + rng() * 11 : 8 + rng() * 11;
      shotY =
        corridor === 'esquerdo'
          ? isHome
            ? 24 + rng() * 20
            : 56 + rng() * 20
          : corridor === 'direito'
            ? isHome
              ? 56 + rng() * 20
              : 24 + rng() * 20
            : 34 + rng() * 32;
    } else {
      shotX = isHome ? 72 + rng() * 11 : 17 + rng() * 11;
      shotY = 26 + rng() * 48;
    }

    const xg = round2(clamp(isPenalty ? baseXg : baseXg * 0.76, 0.03, isPenalty ? 0.78 : 0.54));
    const isBigChance = isPenalty || xg >= 0.28;

    addSpatialSample(shooter, attRt, shotX, shotY, 2.2);
    if (gk) {
      addSpatialSample(gk, defRt, isHome ? 94 : 6, clamp(shotY * 0.4 + 30, 36, 64), 1.4);
    }
    recordZoneTime(shotX, 1.5);

    attRt.stats.shots++;
    attRt.stats.xg = round2(attRt.stats.xg + xg);
    if (isBigChance) attRt.stats.bigChances++;

    shooter.shots++;
    shooter.xg = round2(shooter.xg + xg);
    shooter.offensiveActions++;

    if (creator && creator.player.id !== shooter.player.id && !isPenalty) {
      creator.keyPasses++;
      creator.xa = round2(creator.xa + xg * 0.85);
      creator.offensiveActions++;
    }

    const shooterEff = getCurrentEffectiveness(shooter, isBigMatch, isClutch);
    const gkEff = gk ? getCurrentEffectiveness(gk, isBigMatch, isClutch) : 0.9;
    const finBonus = (shooter.player.attributes.finishing - 70) * 0.007;
    const gkSaveAdj = ((gk?.player.attributes.goalkeeping ?? 68) - 70) * 0.0042 * gkEff;

    let conversionProb = isPenalty
      ? clamp(0.76 + finBonus * 0.7 - gkSaveAdj * 0.6, 0.56, 0.89)
      : clamp(xg * (1.08 + finBonus * 0.95) * shooterEff - gkSaveAdj, 0.025, 0.52);

    // Slight dampening if a team is already 3+ goals up (realistic football game management)
    const leadDiff = isHome ? homeGoals - awayGoals : awayGoals - homeGoals;
    if (leadDiff >= 3) conversionProb *= 0.68;

    const roll = rng();

    if (roll < conversionProb) {
      // Check organic disallowed goal controversy (rare, non-penalty, open play)
      if (
        controversyEligible &&
        !controversyUsed &&
        !isPenalty &&
        minute >= 22 &&
        Math.abs(homeGoals - awayGoals) <= 1 &&
        rng() < 0.28
      ) {
        controversyUsed = true;
        attRt.stats.shotsOffTarget++;
        const controvId = `controv_${fixture.id}_${minute}`;
        const reason =
          rng() < 0.65
            ? 'impedimento milimétrico assinalado após revisão'
            : 'falta de ataque muito contestada na origem da jogada';
        const headline = `Gol anulado de ${shooter.player.name} (${minute}') gera revolta`;
        const desc = `${shooter.player.name} chegou a balançar as redes para o ${attRt.club.shortName}, mas a arbitragem anulou o lance por ${reason}.`;

        controversies.push({
          id: controvId,
          minute,
          type: 'gol_anulado',
          benefitedTeam: defRt.side,
          affectedTeam: attRt.side,
          playerId: shooter.player.id,
          playerName: shooter.player.name,
          headline,
          description: desc,
          impactOnScore: true,
        });

        shotsTelemetry.push({
          id: `sh_${shotsTelemetry.length + 1}`,
          minute,
          team: attRt.side,
          playerId: shooter.player.id,
          playerName: shooter.player.name,
          x: round1(shotX),
          y: round1(shotY),
          xg,
          isGoal: false,
          onTarget: false,
          isBigChance,
          disallowed: true,
          phase,
        });

        events.push({
          id: nextEvId('disallowed'),
          minute,
          team: attRt.side,
          type: 'goal_disallowed',
          playerId: shooter.player.id,
          playerName: shooter.player.name,
          assistPlayerId: creator?.player.id,
          assistPlayerName: creator?.player.name,
          xg,
          description: `GOL ANULADO! ${desc}`,
          x: round1(shotX),
          y: round1(shotY),
          phase,
          zone: getThird(shotX),
          corridor,
          isControversial: true,
          controversyType: 'gol_anulado',
        });
        addMomentum(minute, attRt.side, 6);
        return;
      }

      // Valid Goal!
      if (isHome) homeGoals++;
      else awayGoals++;

      attRt.stats.shotsOnTarget++;
      shooter.goals++;
      shooter.shotsOnTarget++;
      if (creator && creator.player.id !== shooter.player.id && !isPenalty) {
        creator.assists++;
      }

      // Track goals conceded for active GK & defenders
      for (const dp of getActivePlayers(defRt)) {
        if (dp.slotPos === 'GOL' || dp.slotPos === 'ZAG' || dp.slotPos === 'LE' || dp.slotPos === 'LD') {
          dp.goalsConceded++;
        }
      }

      shotsTelemetry.push({
        id: `sh_${shotsTelemetry.length + 1}`,
        minute,
        team: attRt.side,
        playerId: shooter.player.id,
        playerName: shooter.player.name,
        x: round1(shotX),
        y: round1(shotY),
        xg,
        isGoal: true,
        onTarget: true,
        isBigChance,
        isPenalty,
        phase,
      });

      const phaseTag = isPenalty
        ? 'de pênalti'
        : phase === 'contra_ataque'
          ? 'em contra-ataque fulminante'
          : phase === 'bola_parada'
            ? 'após bola parada'
            : creator
              ? `após passe decisivo de ${creator.player.name}`
              : 'com finalização precisa';

      events.push({
        id: nextEvId('goal'),
        minute,
        team: attRt.side,
        type: 'goal',
        playerId: shooter.player.id,
        playerName: shooter.player.name,
        assistPlayerId: !isPenalty && creator && creator.player.id !== shooter.player.id ? creator.player.id : undefined,
        assistPlayerName: !isPenalty && creator && creator.player.id !== shooter.player.id ? creator.player.name : undefined,
        xg,
        description: `GOL! ${shooter.player.name} marca ${phaseTag} para o ${attRt.club.shortName}!`,
        x: round1(shotX),
        y: round1(shotY),
        phase,
        zone: getThird(shotX),
        corridor,
        isControversial: isControversialPenalty,
        controversyType: isControversialPenalty ? 'penalti_contestado' : undefined,
      });

      addMomentum(minute, attRt.side, 22);
      pendingPostGoalEval = true;
    } else if (roll < conversionProb + (isPenalty ? 0.14 : 0.34)) {
      // Saved by GK
      attRt.stats.shotsOnTarget++;
      shooter.shotsOnTarget++;
      if (isBigChance) {
        attRt.stats.bigChancesMissed++;
        shooter.bigChancesMissed++;
      }
      if (gk) {
        gk.saves++;
        gk.defensiveActions++;
        defRt.stats.saves++;
      }

      shotsTelemetry.push({
        id: `sh_${shotsTelemetry.length + 1}`,
        minute,
        team: attRt.side,
        playerId: shooter.player.id,
        playerName: shooter.player.name,
        x: round1(shotX),
        y: round1(shotY),
        xg,
        isGoal: false,
        onTarget: true,
        isBigChance,
        isPenalty,
        phase,
      });

      if (isPenalty) {
        events.push({
          id: nextEvId('penmiss'),
          minute,
          team: attRt.side,
          type: 'penalty_missed',
          playerId: shooter.player.id,
          playerName: shooter.player.name,
          secondaryPlayerId: gk?.player.id,
          secondaryPlayerName: gk?.player.name,
          xg,
          description: `DEFENDEU! ${gk?.player.name || 'O goleiro'} salva cobrança de pênalti de ${shooter.player.name}!`,
          x: round1(shotX),
          y: round1(shotY),
          phase: 'bola_parada',
          zone: getThird(shotX),
          corridor: 'central',
        });
      } else if (isBigChance || rng() < 0.58) {
        events.push({
          id: nextEvId('save'),
          minute,
          team: attRt.side,
          type: 'shot_saved',
          playerId: shooter.player.id,
          playerName: shooter.player.name,
          secondaryPlayerId: gk?.player.id,
          secondaryPlayerName: gk?.player.name,
          xg,
          description: isBigChance
            ? `Defesa espetacular de ${gk?.player.name || 'Goleiro'} evitando gol certo de ${shooter.player.name}!`
            : `${gk?.player.name || 'Goleiro'} espalma finalização de ${shooter.player.name}.`,
          x: round1(shotX),
          y: round1(shotY),
          phase,
          zone: getThird(shotX),
          corridor,
        });
      }
      addMomentum(minute, attRt.side, isBigChance ? 9 : 4);
    } else {
      // Off target
      attRt.stats.shotsOffTarget++;
      if (isBigChance) {
        attRt.stats.bigChancesMissed++;
        shooter.bigChancesMissed++;
      }

      shotsTelemetry.push({
        id: `sh_${shotsTelemetry.length + 1}`,
        minute,
        team: attRt.side,
        playerId: shooter.player.id,
        playerName: shooter.player.name,
        x: round1(shotX),
        y: round1(shotY),
        xg,
        isGoal: false,
        onTarget: false,
        isBigChance,
        isPenalty,
        phase,
      });

      if (isPenalty) {
        events.push({
          id: nextEvId('penoff'),
          minute,
          team: attRt.side,
          type: 'penalty_missed',
          playerId: shooter.player.id,
          playerName: shooter.player.name,
          xg,
          description: `${shooter.player.name} desperdiça o pênalti mandando para fora!`,
          x: round1(shotX),
          y: round1(shotY),
          phase: 'bola_parada',
          zone: getThird(shotX),
          corridor: 'central',
        });
      } else if (isBigChance) {
        events.push({
          id: nextEvId('bigmiss'),
          minute,
          team: attRt.side,
          type: 'big_chance_missed',
          playerId: shooter.player.id,
          playerName: shooter.player.name,
          xg,
          description: `Chance clara desperdiçada! ${shooter.player.name} finaliza para fora em ótima posição.`,
          x: round1(shotX),
          y: round1(shotY),
          phase,
          zone: getThird(shotX),
          corridor,
        });
      } else if (rng() < 0.25) {
        events.push({
          id: nextEvId('shotoff'),
          minute,
          team: attRt.side,
          type: 'shot_off',
          playerId: shooter.player.id,
          playerName: shooter.player.name,
          xg,
          description: `${shooter.player.name} arrisca o chute, mas a bola sai pela linha de fundo.`,
          x: round1(shotX),
          y: round1(shotY),
          phase,
          zone: getThird(shotX),
          corridor,
        });
      }
      addMomentum(minute, attRt.side, 2);
    }
  };

  // Main sequence loop across the 90 minutes
  for (let seq = 0; seq < totalSequences; seq++) {
    const minute = clamp(
      Math.round(((seq + 0.5) / totalSequences) * 89 + 1),
      1,
      90,
    );
    const deltaMin = Math.max(0, minute - prevMinute);
    if (deltaMin > 0) {
      applyFitnessDrain(homeRt, deltaMin);
      applyFitnessDrain(awayRt, deltaMin);
      prevMinute = minute;
    }

    // Gradual deterministic reorganization recovery scaled by each coach's execution
    if (homeRt.formationCohesionFactor < 1.0) {
      homeRt.formationCohesionFactor = Math.min(
        1.0,
        homeRt.formationCohesionFactor +
          computeCohesionRecoveryPerSeq(homeCoachCtx.profile.competencies.execution),
      );
    }
    if (awayRt.formationCohesionFactor < 1.0) {
      awayRt.formationCohesionFactor = Math.min(
        1.0,
        awayRt.formationCohesionFactor +
          computeCohesionRecoveryPerSeq(awayCoachCtx.profile.competencies.execution),
      );
    }

    // Progressive deterministic assimilation of pending tactical instructions (batched every 4 seq)
    if (seq % 4 === 0) {
      assimilateTeamTacticalBlend(homeRt, homeCoachCtx.profile.competencies.execution, players, 4);
      assimilateTeamTacticalBlend(awayRt, awayCoachCtx.profile.competencies.execution, players, 4);
    }

    const applyMatchInjury = (
      rt: TeamRuntime,
      target: SimPlayerState,
      detail: MatchPlayerInjuryDetail,
    ) => {
      target.injured = true;
      target.injuryFamily = detail.family;
      target.injurySeverity = detail.severity;
      target.injuryRounds = detail.rounds;
      target.injuryDetail = detail;

      events.push({
        id: nextEvId('inj'),
        minute,
        team: rt.side,
        type: 'injury',
        playerId: target.player.id,
        playerName: target.player.name,
        injuryFamily: detail.family,
        injurySeverity: detail.severity,
        forcedExit: detail.forcedExit || undefined,
        description: `${target.player.name}: ${detail.label} (${rt.club.shortName}).`,
        x: round1(target.baseX),
        y: round1(target.baseY),
      });

      if (detail.forcedExit) {
        handleIncapacitatingInjury(rt, target, minute, players, events);
      }
    };

    // 1. Muscular injury check (fatigue, tactical intensity, proneness, muscleRecovery, discomfort aggravation, recurrence)
    if (minute >= 18 && minute <= 86 && seq % 15 === 9) {
      const checkRt = injuryRng() < 0.5 ? homeRt : awayRt;
      const activePool = getActivePlayers(checkRt);
      if (activePool.length > 0) {
        const target = activePool[Math.floor(injuryRng() * activePool.length) % activePool.length];
        const intensityFactor =
          1.0 +
          evalTacticalNumber(checkRt, 'pressing', (p) => (p === 'gegenpress' ? 0.25 : p === 'contencao' ? -0.1 : 0)) +
          evalTacticalNumber(checkRt, 'tempo', (t) => (t === 'veloz' ? 0.14 : t === 'lento' ? -0.06 : 0));
        const detail = evaluateMuscularInjury({
          player: target.player,
          fitness: target.fitness,
          intensityFactor,
          season,
          round: injuryRound,
          rng: injuryRng,
          existingSeverity: target.injurySeverity,
        });
        if (detail) {
          applyMatchInjury(checkRt, target, detail);
        }
      }
    }

    // 2. Ligament / joint injury check (duels, sharp turns, goalkeeper dives, proneness, recurrence)
    if (minute >= 15 && minute <= 86 && seq % 23 === 7) {
      const checkRt = injuryRng() < 0.5 ? homeRt : awayRt;
      const activePool = getActivePlayers(checkRt);
      if (activePool.length > 0) {
        const target = activePool[Math.floor(injuryRng() * activePool.length) % activePool.length];
        const isKeeperDive = target.slotPos === 'GOL';
        const detail = evaluateLigamentJointInjury({
          player: target.player,
          fitness: target.fitness,
          isDuel: !isKeeperDive && injuryRng() < 0.55,
          isSharpTurn: !isKeeperDive && injuryRng() < 0.45,
          isKeeperDive,
          season,
          round: injuryRound,
          rng: injuryRng,
        });
        if (detail) {
          applyMatchInjury(checkRt, target, detail);
        }
      }
    }

    // Single shared coach evaluation runner used for both scheduled checkpoints and post-goal re-evaluations.
    // Phase 3D: Compute BOTH snapshots & decisions before executing either via applyCoachDecision().
    const runCoachEvaluationCycle = (
      evalMinute: number,
      trigger: CoachEvaluationTrigger,
    ) => {
      evaluationCounter++;
      const evalIndex = evaluationCounter;

      const homeSnap = buildCoachMatchSnapshot({
        fixtureId: fixture.id,
        season,
        isKnockout: Boolean(fixture.isKnockout),
        minute: evalMinute,
        evaluationIndex: evalIndex,
        trigger,
        ownRt: homeRt,
        oppRt: awayRt,
        ownGoals: homeGoals,
        oppGoals: awayGoals,
        previousSnapshot: homeCoachCtx.memory.lastSnapshot,
        ownPreMatchMedicalAdvisories: context.homePreMatchMedicalAdvisories,
        oppPreMatchMedicalAdvisories: context.awayPreMatchMedicalAdvisories,
      });
      const awaySnap = buildCoachMatchSnapshot({
        fixtureId: fixture.id,
        season,
        isKnockout: Boolean(fixture.isKnockout),
        minute: evalMinute,
        evaluationIndex: evalIndex,
        trigger,
        ownRt: awayRt,
        oppRt: homeRt,
        ownGoals: awayGoals,
        oppGoals: homeGoals,
        previousSnapshot: awayCoachCtx.memory.lastSnapshot,
        ownPreMatchMedicalAdvisories: context.awayPreMatchMedicalAdvisories,
        oppPreMatchMedicalAdvisories: context.homePreMatchMedicalAdvisories,
      });

      // Observe consequences of prior executed decisions before recording the new ones
      homeCoachCtx.memory = updatePendingCoachConsequences(homeCoachCtx.memory, {
        minute: homeSnap.minute,
        scoreDiff: homeSnap.scoreDiff,
        xgFor: homeSnap.ownTeam.momentaryStats.xg,
        xgAgainst: homeSnap.opponentTeam.momentaryStats.xg,
        possessionPct: homeSnap.ownTeam.momentaryStats.possessionPct,
      });
      awayCoachCtx.memory = updatePendingCoachConsequences(awayCoachCtx.memory, {
        minute: awaySnap.minute,
        scoreDiff: awaySnap.scoreDiff,
        xgFor: awaySnap.ownTeam.momentaryStats.xg,
        xgAgainst: awaySnap.opponentTeam.momentaryStats.xg,
        possessionPct: awaySnap.ownTeam.momentaryStats.possessionPct,
      });

      homeCoachCtx.memory = recordCoachEvaluation(homeCoachCtx.memory, homeSnap);
      awayCoachCtx.memory = recordCoachEvaluation(awayCoachCtx.memory, awaySnap);

      const homeEntropy = sampleCoachDecisionEntropy(homeCoachCtx.rng);
      const awayEntropy = sampleCoachDecisionEntropy(awayCoachCtx.rng);

      // Evaluate both coaches against the same match state BEFORE executing either decision
      const homeEval = evaluateCoachDecision({
        snapshot: homeSnap,
        profile: homeCoachCtx.profile,
        previousRecords: homeCoachCtx.memory.records,
        entropy: homeEntropy,
        formationEvalCache: homeFormationEvalCache,
      });
      const awayEval = evaluateCoachDecision({
        snapshot: awaySnap,
        profile: awayCoachCtx.profile,
        previousRecords: awayCoachCtx.memory.records,
        entropy: awayEntropy,
        formationEvalCache: awayFormationEvalCache,
      });

      const homeExec = applyCoachDecision(
        homeEval.decision,
        homeRt,
        homeCoachCtx,
        players,
        evalMinute,
        events,
      );
      const awayExec = applyCoachDecision(
        awayEval.decision,
        awayRt,
        awayCoachCtx,
        players,
        evalMinute,
        events,
      );

      homeCoachCtx.memory = appendCoachDecisionRecord(homeCoachCtx.memory, {
        recordId: createCoachRecordId(fixture.id, 'home', evalMinute, evalIndex),
        evaluationId: homeSnap.evaluationId,
        trigger,
        minute: evalMinute,
        side: 'home',
        coachId: homeCoachCtx.profile.coachId,
        coachName: homeCoachCtx.profile.name,
        observation: buildObservationFromSnapshot(
          homeSnap,
          homeEval.analysis.summary,
          homeEval.analysis.diagnostics.map((d) => d.type),
        ),
        analysis: homeEval.analysis,
        decision: homeEval.decision,
        rationale: homeEval.rationale,
        confidence: homeEval.confidence,
        validationStatus: homeExec.accepted ? 'accepted' : 'rejected',
        accepted: homeExec.accepted,
        rejectionReason: homeExec.rejectionReason,
        executed: homeExec.executed,
        consequences: null,
      });

      awayCoachCtx.memory = appendCoachDecisionRecord(awayCoachCtx.memory, {
        recordId: createCoachRecordId(fixture.id, 'away', evalMinute, evalIndex),
        evaluationId: awaySnap.evaluationId,
        trigger,
        minute: evalMinute,
        side: 'away',
        coachId: awayCoachCtx.profile.coachId,
        coachName: awayCoachCtx.profile.name,
        observation: buildObservationFromSnapshot(
          awaySnap,
          awayEval.analysis.summary,
          awayEval.analysis.diagnostics.map((d) => d.type),
        ),
        analysis: awayEval.analysis,
        decision: awayEval.decision,
        rationale: awayEval.rationale,
        confidence: awayEval.confidence,
        validationStatus: awayExec.accepted ? 'accepted' : 'rejected',
        accepted: awayExec.accepted,
        rejectionReason: awayExec.rejectionReason,
        executed: awayExec.executed,
        consequences: null,
      });

      lastEvalMinute = evalMinute;
      lastEvalHomeGoals = homeGoals;
      lastEvalAwayGoals = awayGoals;

      if (context.onSnapshotObservation) {
        try {
          context.onSnapshotObservation(cloneCoachMatchSnapshot(homeSnap));
        } catch {
          // Callback failure must never interrupt match simulation
        }
        try {
          context.onSnapshotObservation(cloneCoachMatchSnapshot(awaySnap));
        } catch {
          // Callback failure must never interrupt match simulation
        }
      }
    };

    const finalizeSequenceCoachEvaluation = () => {
      // Post-goal extraordinary re-evaluation (with updated score/stats) & 8-checkpoint schedule.
      // Runs at the end of every sequence path (including early exits) so a goal at a checkpoint
      // minute is evaluated once with the new score and scheduled checkpoints stay within tolerance.
      const scoreChangedSinceLastEval =
        homeGoals !== lastEvalHomeGoals || awayGoals !== lastEvalAwayGoals;
      if (
        pendingPostGoalEval &&
        scoreChangedSinceLastEval &&
        minute < 90 &&
        minute > lastEvalMinute
      ) {
        runCoachEvaluationCycle(minute, 'post_goal');
        pendingPostGoalEval = false;
        // Absorb any scheduled checkpoint already passed or immediately adjacent (<= 2 min) to avoid churn
        while (
          nextScheduledIdx < COACH_EVALUATION_MINUTES.length &&
          COACH_EVALUATION_MINUTES[nextScheduledIdx] <= minute + 2
        ) {
          nextScheduledIdx++;
        }
      } else if (
        nextScheduledIdx < COACH_EVALUATION_MINUTES.length &&
        minute >= COACH_EVALUATION_MINUTES[nextScheduledIdx] &&
        minute > lastEvalMinute
      ) {
        while (
          nextScheduledIdx < COACH_EVALUATION_MINUTES.length &&
          minute >= COACH_EVALUATION_MINUTES[nextScheduledIdx]
        ) {
          nextScheduledIdx++;
        }
        runCoachEvaluationCycle(minute, 'scheduled');
      }
    };

    const isClutch = minute >= 68 && Math.abs(homeGoals - awayGoals) <= 1;
    const hStr = computeLiveStrength(homeRt, isBigMatch, isClutch, homeGoals - awayGoals, minute);
    const aStr = computeLiveStrength(awayRt, isBigMatch, isClutch, awayGoals - homeGoals, minute);

    // Possession share for this sequence
    const hPossWeight =
      hStr.mid +
      homeAdvantage +
      evalTacticalNumber(homeRt, 'passingStyle', (ps) =>
        ps === 'curto' ? 5.5 : ps === 'direto' ? -4.0 : 1,
      ) +
      evalTacticalNumber(homeRt, 'pressing', (p) =>
        p === 'gegenpress' ? 3.5 : p === 'contencao' ? -3.0 : 0,
      );
    const aPossWeight =
      aStr.mid +
      evalTacticalNumber(awayRt, 'passingStyle', (ps) =>
        ps === 'curto' ? 5.5 : ps === 'direto' ? -4.0 : 1,
      ) +
      evalTacticalNumber(awayRt, 'pressing', (p) =>
        p === 'gegenpress' ? 3.5 : p === 'contencao' ? -3.0 : 0,
      );

    const homePossProb = clamp(hPossWeight / Math.max(1, hPossWeight + aPossWeight), 0.28, 0.72);
    const isHomeAttacking = rng() < homePossProb;
    const attRt = isHomeAttacking ? homeRt : awayRt;
    const defRt = isHomeAttacking ? awayRt : homeRt;
    const attStr = isHomeAttacking ? hStr : aStr;
    const defStr = isHomeAttacking ? aStr : hStr;

    const attHeightShift =
      evalTacticalNumber(attRt, 'defensiveLine', (dl) =>
        dl === 'alta' ? 6 : dl === 'baixa' ? -6 : 0,
      ) +
      evalTacticalNumber(attRt, 'mentality', (m) =>
        m === 'pressao_total' ? 5 : m === 'ofensiva' ? 2.5 : m === 'defensiva' ? -5 : 0,
      );

    const corridor = pickCorridorForTeam(attRt, rng);
    const corrKey = corridor === 'esquerdo' ? 'left' : corridor === 'direito' ? 'right' : 'center';
    attRt.corridorCounts[corrKey]++;

    // PHASE 1: BUILD-UP (construcao)
    const builder = pickBuilder(attRt, rng);
    const rawBuildX = attRt.side === 'home' ? 22 + attHeightShift + rng() * 16 : 62 - attHeightShift + rng() * 16;
    const buildX = clamp(rawBuildX, 12, 88);
    const buildY = clamp(builder.baseY + (rng() - 0.5) * 20, 8, 92);
    addSpatialSample(builder, attRt, buildX, buildY, 1.0);
    recordZoneTime(buildX, 1.0);

    const tempoPaceMod = evalTacticalNumber(attRt, 'tempo', (t) =>
      t === 'veloz' ? 0.016 : t === 'lento' ? -0.014 : 0,
    );
    const tempoPassShift = evalTacticalNumber(attRt, 'tempo', (t) =>
      t === 'lento' ? 0.5 : t === 'veloz' ? -0.45 : 0,
    );
    const buildBasePasses = Math.max(
      1,
      Math.round(
        evalTacticalNumber(attRt, 'passingStyle', (ps) =>
          ps === 'curto' ? 3 : ps === 'direto' ? 1 : 2,
        ) + tempoPassShift,
      ),
    );
    const buildPassSpan = Math.max(
      1,
      Math.round(
        evalTacticalNumber(attRt, 'passingStyle', (ps) => (ps === 'curto' ? 3 : 2)),
      ),
    );
    const buildPasses = buildBasePasses + Math.floor(rng() * buildPassSpan);

    const basePassAcc =
      clamp(
        0.74 +
          (builder.player.attributes.passing - 68) * 0.0045 +
          evalTacticalNumber(attRt, 'passingStyle', (ps) =>
            ps === 'curto' ? 0.05 : ps === 'direto' ? -0.07 : 0,
          ) -
          tempoPaceMod * 0.85 -
          (defStr.press - 65) * 0.0018,
        0.58,
        0.94,
      );

    attRt.possessionUnits += buildPasses;
    attRt.stats.passesAttempted += buildPasses;
    builder.passesAttempted += buildPasses;

    let buildCompleted = 0;
    for (let k = 0; k < buildPasses; k++) {
      if (rng() < basePassAcc) buildCompleted++;
    }
    attRt.stats.passesCompleted += buildCompleted;
    builder.passesCompleted += buildCompleted;

    // High pressing turnover check during build-up (compact defensive block compresses exits)
    const defCompactNorm = clamp((defRt.compactness - 70) / 25, -1.2, 1.12);
    const attCompactNorm = clamp((attRt.compactness - 70) / 25, -1.2, 1.12);
    const attWidthNorm = clamp((attRt.widthSpread - 71) / 20, -1.35, 1.25);
    const defWidthNorm = clamp((defRt.widthSpread - 71) / 20, -1.35, 1.25);
    const highPressTurnoverProb = clamp(
      0.065 +
        (defStr.press - attStr.mid) * 0.0022 +
        evalTacticalNumber(defRt, 'pressing', (p) => (p === 'gegenpress' ? 0.035 : 0)) +
        defCompactNorm * 0.012,
      0.03,
      0.18,
    );

    if (rng() < highPressTurnoverProb) {
      const presser = pickDefender(defRt, getThird(buildX), corridor, rng);
      presser.interceptions++;
      presser.duelsWon++;
      presser.defensiveActions++;
      builder.duelsLost++;
      defRt.stats.interceptions++;
      addSpatialSample(presser, defRt, buildX, buildY, 1.5);
      recoveries.push({
        x: round1(buildX),
        y: round1(buildY),
        team: defRt.side,
        playerId: presser.player.id,
        minute,
      });

      // High recovery can immediately trigger a dangerous quick transition shot!
      if (rng() < 0.14) {
        defRt.stats.counterAttacks++;
        const quickShooter = pickShooter(defRt, presser.player.id, false, rng);
        const quickXg = 0.1 + rng() * 0.18;
        creationZones.push({
          x: round1(buildX),
          y: round1(buildY),
          team: defRt.side,
          playerId: presser.player.id,
          minute,
        });
        executeShot(defRt, attRt, quickShooter, presser, minute, 'transicao', corridor, quickXg);
      } else {
        addMomentum(minute, defRt.side, 2);
      }
      finalizeSequenceCoachEvaluation();
      continue;
    }

    // PHASE 2: PROGRESSION & DUEL (progressao / disputa)
    const progressor = pickProgressor(attRt, corridor, rng);
    const rawProgX = attRt.side === 'home' ? 42 + attHeightShift * 0.8 + rng() * 22 : 36 - attHeightShift * 0.8 + rng() * 22;
    const progX = clamp(rawProgX, 20, 82);
    const progY = corridorToY(corridor, attRt.side, rng);
    addSpatialSample(progressor, attRt, progX, progY, 1.2);
    recordZoneTime(progX, 1.2);

    const progBasePasses = Math.max(
      1,
      Math.round(
        evalTacticalNumber(attRt, 'passingStyle', (ps) => (ps === 'curto' ? 2 : 1)) +
          tempoPassShift * 0.6,
      ),
    );
    const progPassSpan = Math.max(
      1,
      Math.round(evalTacticalNumber(attRt, 'passingStyle', (ps) => (ps === 'curto' ? 3 : 2))),
    );
    const progPasses = progBasePasses + Math.floor(rng() * progPassSpan);
    const progAcc = clamp(
      0.72 +
        (progressor.player.attributes.passing - 68) * 0.0045 +
        (progressor.player.attributes.vision - 68) * 0.002 -
        tempoPaceMod * 0.85,
      0.56,
      0.93,
    );
    attRt.possessionUnits += progPasses;
    attRt.stats.passesAttempted += progPasses;
    progressor.passesAttempted += progPasses;
    let progCompleted = 0;
    for (let k = 0; k < progPasses; k++) {
      if (rng() < progAcc) progCompleted++;
    }
    attRt.stats.passesCompleted += progCompleted;
    progressor.passesCompleted += progCompleted;

    const defender = pickDefender(defRt, 'mid', corridor, rng);
    addSpatialSample(defender, defRt, progX, progY, 1.1);

    const attDuelPower =
      (progressor.player.attributes.dribbling * 0.45 +
        progressor.player.attributes.passing * 0.35 +
        progressor.player.attributes.pace * 0.2) *
      getCurrentEffectiveness(progressor, isBigMatch, isClutch);
    const defDuelPower =
      (defender.player.attributes.tackling * 0.45 +
        defender.player.attributes.marking * 0.35 +
        defender.player.attributes.strength * 0.2) *
      getCurrentEffectiveness(defender, isBigMatch, isClutch);

    const isCentralCorridor = corridor === 'central';
    const compactDuelEffect =
      attCompactNorm * 0.011 - (isCentralCorridor ? defCompactNorm * 0.022 : defCompactNorm * 0.006);
    const flankExposureEffect =
      !isCentralCorridor ? Math.max(0, -defWidthNorm) * 0.020 : 0;
    const duelProgressProb = clamp(
      0.54 +
        (attDuelPower - defDuelPower) * 0.006 +
        (attStr.mid - defStr.def) * 0.004 +
        compactDuelEffect +
        flankExposureEffect,
      0.26,
      0.78,
    );

    const duelRoll = rng();
    if (duelRoll > duelProgressProb) {
      // Defensive stop or foul
      const foulChance = clamp(
        0.22 +
          (defender.player.specialTraits?.includes('Temperamental') ? 0.1 : 0) -
          (defender.player.specialTraits?.includes('Profissional exemplar') ? 0.05 : 0) +
          evalTacticalNumber(defRt, 'pressing', (p) => (p === 'gegenpress' ? 0.04 : 0)),
        0.1,
        0.4,
      );

      if (rng() < foulChance) {
        defender.foulsCommitted++;
        defRt.stats.fouls++;
        addMomentum(minute, attRt.side, 1.5);

        const cardRisk = clamp(
          0.14 +
            (defender.player.specialTraits?.includes('Temperamental') ? 0.08 : 0) +
            (isBigMatch ? 0.03 : 0),
          0.08,
          0.3,
        );

        const isCardRoll = rng() < cardRisk && defRt.stats.yellowCards < 6;
        // 3. Contact contusion check on the fouled player (independent of fatigue)
        if (progressor.onPitch && !progressor.incapacitated) {
          const contusion = evaluateContactContusion({
            player: progressor.player,
            tackleHardness: isCardRoll ? 0.78 : 0.42,
            isCard: isCardRoll,
            isAerial: injuryRng() < 0.28,
            season,
            round: injuryRound,
            rng: injuryRng,
          });
          if (contusion) {
            applyMatchInjury(attRt, progressor, contusion);
          }
        }

        if (isCardRoll) {
          // Check rare controversial straight red card
          if (
            controversyEligible &&
            !controversyUsed &&
            minute >= 25 &&
            minute <= 80 &&
            defRt.stats.redCards === 0 &&
            rng() < 0.16
          ) {
            controversyUsed = true;
            defender.redCards++;
            defender.sentOff = true;
            defender.onPitch = false;
            defender.exitedMinute = minute;
            defRt.stats.redCards++;
            const headline = `Expulsão polêmica de ${defender.player.name} (${minute}') inflama o duelo`;
            const desc = `A arbitragem aplicou cartão vermelho direto para ${defender.player.name} em lance de disputa no meio-campo, deixando o ${defRt.club.shortName} com um a menos.`;
            controversies.push({
              id: `controv_red_${fixture.id}_${minute}`,
              minute,
              type: 'expulsao_controversa',
              benefitedTeam: attRt.side,
              affectedTeam: defRt.side,
              playerId: defender.player.id,
              playerName: defender.player.name,
              headline,
              description: desc,
              impactOnScore: false,
            });
            events.push({
              id: nextEvId('red'),
              minute,
              team: defRt.side,
              type: 'red_card',
              playerId: defender.player.id,
              playerName: defender.player.name,
              description: `CARTÃO VERMELHO POLÊMICO! ${desc}`,
              x: round1(progX),
              y: round1(progY),
              phase: 'disputa',
              zone: getThird(progX),
              corridor,
              isControversial: true,
              controversyType: 'expulsao_controversa',
            });
          } else {
            defender.yellowCards++;
            defRt.stats.yellowCards++;
            if (defender.yellowCards >= 2) {
              defender.redCards++;
              defender.sentOff = true;
              defender.onPitch = false;
              defender.exitedMinute = minute;
              defRt.stats.redCards++;
              events.push({
                id: nextEvId('red2'),
                minute,
                team: defRt.side,
                type: 'red_card',
                playerId: defender.player.id,
                playerName: defender.player.name,
                description: `Segundo amarelo e expulsão para ${defender.player.name}! O ${defRt.club.shortName} fica com um jogador a menos.`,
                x: round1(progX),
                y: round1(progY),
                phase: 'disputa',
                zone: getThird(progX),
                corridor,
              });
            } else {
              events.push({
                id: nextEvId('yel'),
                minute,
                team: defRt.side,
                type: 'yellow_card',
                playerId: defender.player.id,
                playerName: defender.player.name,
                description: `Cartão amarelo para ${defender.player.name} após falta para interromper avanço de ${progressor.player.name}.`,
                x: round1(progX),
                y: round1(progY),
                phase: 'disputa',
                zone: getThird(progX),
                corridor,
              });
            }
          }
        }

        // Dangerous free kick if foul occurred near attacking third
        const isDangerousFk =
          (attRt.side === 'home' && progX >= 58) || (attRt.side === 'away' && progX <= 42);
        if (isDangerousFk && rng() < 0.15) {
          attRt.stats.setPieces++;
          const fkShooter = pickShooter(attRt, null, true, rng);
          const fkXg = 0.05 + rng() * 0.11;
          // Rare decisive foul controversy
          if (
            controversyEligible &&
            !controversyUsed &&
            minute >= 55 &&
            Math.abs(homeGoals - awayGoals) <= 1 &&
            rng() < 0.18
          ) {
            controversyUsed = true;
            const headline = `Falta decisiva marcada na entrada da área (${minute}') gera reclamação`;
            const desc = `Jogadores do ${defRt.club.shortName} cercaram o árbitro contestando a marcação da falta de ${defender.player.name} em zona perigosa.`;
            controversies.push({
              id: `controv_foul_${fixture.id}_${minute}`,
              minute,
              type: 'falta_decisiva',
              benefitedTeam: attRt.side,
              affectedTeam: defRt.side,
              playerId: defender.player.id,
              playerName: defender.player.name,
              headline,
              description: desc,
              impactOnScore: false,
            });
            events.push({
              id: nextEvId('controv_foul'),
              minute,
              team: defRt.side,
              type: 'controversy',
              playerId: defender.player.id,
              playerName: defender.player.name,
              description: desc,
              x: round1(progX),
              y: round1(progY),
              phase: 'bola_parada',
              zone: getThird(progX),
              corridor,
              isControversial: true,
              controversyType: 'falta_decisiva',
            });
          }
          executeShot(attRt, defRt, fkShooter, progressor, minute, 'bola_parada', corridor, fkXg);
        }
        finalizeSequenceCoachEvaluation();
        continue;
      }

      // Clean tackle or interception
      const isTackle = rng() < 0.56;
      if (isTackle) {
        defender.tackles++;
        defRt.stats.tackles++;
      } else {
        defender.interceptions++;
        defRt.stats.interceptions++;
      }
      defender.duelsWon++;
      defender.defensiveActions++;
      progressor.duelsLost++;

      recoveries.push({
        x: round1(progX),
        y: round1(progY),
        team: defRt.side,
        playerId: defender.player.id,
        minute,
      });

      // Counter-attack check! Stronger if attacker had high line, stretched block, or defender plays direct/fast
      const counterChance = clamp(
        0.085 +
          evalTacticalNumber(attRt, 'defensiveLine', (dl) =>
            dl === 'alta' ? 0.055 : dl === 'baixa' ? -0.025 : 0,
          ) +
          evalTacticalNumber(defRt, 'passingStyle', (ps) => (ps === 'direto' ? 0.045 : 0)) +
          evalTacticalNumber(defRt, 'tempo', (t) => (t === 'veloz' ? 0.03 : 0)) -
          attCompactNorm * 0.016,
        0.04,
        0.2,
      );

      if (rng() < counterChance) {
        defRt.stats.counterAttacks++;
        const counterCreator = pickCreator(defRt, corridor, rng);
        const counterShooter = pickShooter(defRt, counterCreator.player.id, false, rng);
        const counterX = defRt.side === 'home' ? 76 + rng() * 14 : 10 + rng() * 14;
        const counterY = corridorToY(corridor, defRt.side, rng);
        addSpatialSample(counterCreator, defRt, counterX, counterY, 1.5);
        creationZones.push({
          x: round1(counterX),
          y: round1(counterY),
          team: defRt.side,
          playerId: counterCreator.player.id,
          minute,
        });
        const counterXg = 0.09 + rng() * 0.2 + (counterShooter.player.attributes.pace - 70) * 0.0018;
        executeShot(defRt, attRt, counterShooter, counterCreator, minute, 'contra_ataque', corridor, counterXg);
      } else {
        addMomentum(minute, defRt.side, 1.5);
      }
      finalizeSequenceCoachEvaluation();
      continue;
    }

    // Progression succeeded!
    progressor.duelsWon++;
    if (rng() < 0.35) progressor.dribblesWon++;
    progressor.offensiveActions++;
    defender.duelsLost++;

    // PHASE 3: CHANCE CREATION (criacao)
    const creator = pickCreator(attRt, corridor, rng);
    const createX = attRt.side === 'home' ? 70 + rng() * 20 : 10 + rng() * 20;
    const createY = corridorToY(corridor, attRt.side, rng);
    addSpatialSample(creator, attRt, createX, createY, 1.5);
    recordZoneTime(createX, 1.5);

    attRt.possessionUnits += 2;
    attRt.stats.passesAttempted += 2;
    creator.passesAttempted += 2;
    const createPassAcc = clamp(
      0.66 + (creator.player.attributes.vision + creator.player.attributes.passing - 135) * 0.0032,
      0.5,
      0.9,
    );
    const cDone = (rng() < createPassAcc ? 1 : 0) + (rng() < createPassAcc ? 1 : 0);
    attRt.stats.passesCompleted += cDone;
    creator.passesCompleted += cDone;

    const boxDefender = pickDefender(defRt, attRt.side === 'home' ? 'atk' : 'def', corridor, rng);
    addSpatialSample(boxDefender, defRt, createX, createY, 1.1);

    const widthCreationEffect = isCentralCorridor
      ? Math.max(0, defCompactNorm) * -0.012 + attWidthNorm * 0.006
      : attWidthNorm * 0.014;
    const createProb = clamp(
      0.21 +
        (attStr.atk - defStr.def) * 0.0055 +
        (creator.player.attributes.vision - 70) * 0.0016 +
        evalTacticalNumber(attRt, 'mentality', (m) =>
          m === 'pressao_total' ? 0.032 : m === 'ofensiva' ? 0.018 : m === 'defensiva' ? -0.032 : 0,
        ) +
        tempoPaceMod +
        widthCreationEffect,
      0.09,
      0.38,
    );

    const createRoll = rng();
    if (createRoll < createProb) {
      creationZones.push({
        x: round1(createX),
        y: round1(createY),
        team: attRt.side,
        playerId: creator.player.id,
        minute,
      });

      // Rare box penalty event (~1.6% of created box chances -> ~0.22 penalties per match)
      const penChance = clamp(
        0.014 +
          (creator.player.attributes.dribbling - 72) * 0.0004 +
          (boxDefender.fitness < 72 ? 0.006 : 0),
        0.008,
        0.032,
      );

      if (rng() < penChance) {
        attRt.stats.setPieces++;
        boxDefender.foulsCommitted++;
        defRt.stats.fouls++;
        if (creator.onPitch && !creator.incapacitated) {
          const penContusion = evaluateContactContusion({
            player: creator.player,
            tackleHardness: 0.72,
            isCard: false,
            isAerial: false,
            season,
            round: injuryRound,
            rng: injuryRng,
          });
          if (penContusion) {
            applyMatchInjury(attRt, creator, penContusion);
          }
        }
        const penTaker = pickShooter(attRt, null, false, rng);

        let isContestedPen = false;
        if (controversyEligible && !controversyUsed && rng() < 0.65) {
          controversyUsed = true;
          isContestedPen = true;
          const headline = `Pênalti polêmico para o ${attRt.club.shortName} (${minute}') divide opiniões`;
          const desc = `O árbitro assinalou pênalti de ${boxDefender.player.name} sobre ${creator.player.name} em lance muito contestado pelo banco do ${defRt.club.shortName}.`;
          controversies.push({
            id: `controv_pen_${fixture.id}_${minute}`,
            minute,
            type: 'penalti_contestado',
            benefitedTeam: attRt.side,
            affectedTeam: defRt.side,
            playerId: creator.player.id,
            playerName: creator.player.name,
            headline,
            description: desc,
            impactOnScore: true,
          });
          events.push({
            id: nextEvId('pen'),
            minute,
            team: attRt.side,
            type: 'penalty_awarded',
            playerId: creator.player.id,
            playerName: creator.player.name,
            secondaryPlayerId: boxDefender.player.id,
            secondaryPlayerName: boxDefender.player.name,
            description: `PÊNALTI CONTESTADO! ${desc}`,
            x: attRt.side === 'home' ? 89 : 11,
            y: 50,
            phase: 'bola_parada',
            zone: attRt.side === 'home' ? 'atk' : 'def',
            corridor: 'central',
            isControversial: true,
            controversyType: 'penalti_contestado',
          });
        } else {
          events.push({
            id: nextEvId('pen'),
            minute,
            team: attRt.side,
            type: 'penalty_awarded',
            playerId: creator.player.id,
            playerName: creator.player.name,
            secondaryPlayerId: boxDefender.player.id,
            secondaryPlayerName: boxDefender.player.name,
            description: `Pênalti para o ${attRt.club.shortName}! ${creator.player.name} sofre falta de ${boxDefender.player.name} dentro da área.`,
            x: attRt.side === 'home' ? 89 : 11,
            y: 50,
            phase: 'bola_parada',
            zone: attRt.side === 'home' ? 'atk' : 'def',
            corridor: 'central',
          });
        }

        executeShot(
          attRt,
          defRt,
          penTaker,
          null,
          minute,
          'bola_parada',
          'central',
          0.76,
          true,
          isContestedPen,
        );
        finalizeSequenceCoachEvaluation();
        continue;
      }

      // Open-play shot creation
      const shooter = pickShooter(attRt, creator.player.id, false, rng);
      const qualityBoost = clamp((attStr.atk - defStr.def) * 0.0024, -0.03, 0.05);
      const isClearCut = rng() < clamp(0.16 + qualityBoost, 0.08, 0.28);
      const baseXg = isClearCut
        ? 0.27 + rng() * 0.18 + qualityBoost
        : 0.04 + rng() * 0.13 + qualityBoost * 0.5;

      executeShot(attRt, defRt, shooter, creator, minute, 'finalizacao', corridor, baseXg);
    } else if (createRoll < createProb + 0.15) {
      // Blocked / cleared out for a corner!
      attRt.stats.corners++;
      attRt.stats.setPieces++;
      boxDefender.defensiveActions++;

      if (rng() < 0.22) {
        const cornerTaker = pickCreator(attRt, corridor, rng);
        const headerShooter = pickShooter(attRt, cornerTaker.player.id, true, rng);
        const cornerXg = 0.06 + rng() * 0.13;
        creationZones.push({
          x: attRt.side === 'home' ? 96 : 4,
          y: rng() < 0.5 ? 6 : 94,
          team: attRt.side,
          playerId: cornerTaker.player.id,
          minute,
        });
        executeShot(attRt, defRt, headerShooter, cornerTaker, minute, 'bola_parada', corridor, cornerXg);
      } else {
        addMomentum(minute, attRt.side, 2);
      }
    } else {
      // Defensive clearance or rare waved-off penalty appeal controversy
      boxDefender.tackles += rng() < 0.5 ? 1 : 0;
      if (boxDefender.tackles > 0 && rng() < 0.5) defRt.stats.tackles++;
      else {
        boxDefender.interceptions++;
        defRt.stats.interceptions++;
      }
      boxDefender.duelsWon++;
      boxDefender.defensiveActions++;
      creator.duelsLost++;

      if (
        controversyEligible &&
        !controversyUsed &&
        minute >= 58 &&
        Math.abs(homeGoals - awayGoals) <= 1 &&
        rng() < 0.14
      ) {
        controversyUsed = true;
        const headline = `Reclamação forte de pênalti não marcado para o ${attRt.club.shortName} (${minute}')`;
        const desc = `${creator.player.name} caiu na área após contato com ${boxDefender.player.name}, mas o árbitro mandou seguir sob protestos intensos.`;
        controversies.push({
          id: `controv_err_${fixture.id}_${minute}`,
          minute,
          type: 'erro_arbitragem',
          benefitedTeam: defRt.side,
          affectedTeam: attRt.side,
          playerId: creator.player.id,
          playerName: creator.player.name,
          headline,
          description: desc,
          impactOnScore: false,
        });
        events.push({
          id: nextEvId('controv_err'),
          minute,
          team: attRt.side,
          type: 'controversy',
          playerId: creator.player.id,
          playerName: creator.player.name,
          secondaryPlayerId: boxDefender.player.id,
          secondaryPlayerName: boxDefender.player.name,
          description: `POLÊMICA! ${desc}`,
          x: round1(createX),
          y: round1(createY),
          phase: 'criacao',
          zone: getThird(createX),
          corridor,
          isControversial: true,
          controversyType: 'erro_arbitragem',
        });
      }
    }

    finalizeSequenceCoachEvaluation();
  }

  // Finalize team possession & pass accuracy stats
  const totalPossUnits = Math.max(1, homeRt.possessionUnits + awayRt.possessionUnits);
  homeRt.stats.possessionPct = clamp(Math.round((homeRt.possessionUnits / totalPossUnits) * 100), 25, 75);
  awayRt.stats.possessionPct = 100 - homeRt.stats.possessionPct;

  homeRt.stats.passAccuracyPct =
    homeRt.stats.passesAttempted > 0
      ? Math.round((homeRt.stats.passesCompleted / homeRt.stats.passesAttempted) * 100)
      : 0;
  awayRt.stats.passAccuracyPct =
    awayRt.stats.passesAttempted > 0
      ? Math.round((awayRt.stats.passesCompleted / awayRt.stats.passesAttempted) * 100)
      : 0;

  // Observe consequences for any executed decision still pending (e.g., minute 85') using final 90' stats.
  // Does NOT increment evaluationsCount or create a new checkpoint.
  homeCoachCtx.memory = updatePendingCoachConsequences(homeCoachCtx.memory, {
    minute: 90,
    scoreDiff: homeGoals - awayGoals,
    xgFor: round2(homeRt.stats.xg),
    xgAgainst: round2(awayRt.stats.xg),
    possessionPct: homeRt.stats.possessionPct,
  });
  awayCoachCtx.memory = updatePendingCoachConsequences(awayCoachCtx.memory, {
    minute: 90,
    scoreDiff: awayGoals - homeGoals,
    xgFor: round2(awayRt.stats.xg),
    xgAgainst: round2(homeRt.stats.xg),
    possessionPct: awayRt.stats.possessionPct,
  });

  // Resolve knockout penalty shootout if tied
  let winnerClubId: string | undefined;
  let penaltiesScore: string | undefined;
  if (fixture.isKnockout) {
    if (homeGoals > awayGoals) {
      winnerClubId = homeClub.id;
    } else if (awayGoals > homeGoals) {
      winnerClubId = awayClub.id;
    } else {
      const pen = resolvePenaltyShootout(homeRt, awayRt, rng, events);
      winnerClubId = pen.winnerClubId;
      penaltiesScore = pen.penaltiesScore;
    }
  }

  events.sort((a, b) => a.minute - b.minute);

  // Build player performances & legacy playerMatchStats
  const playerPerformances: Record<string, MatchPlayerPerformance> = {};
  const playerMatchStats: Record<string, PlayerMatchStatSummary> = {};

  for (const rt of [homeRt, awayRt]) {
    const teamGoals = rt.side === 'home' ? homeGoals : awayGoals;
    const oppGoals = rt.side === 'home' ? awayGoals : homeGoals;

    for (const p of rt.lineup) {
      const minutes = Math.max(1, p.exitedMinute - p.enteredMinute);
      const { rating, breakdown } = calculatePlayerRating(p, teamGoals, oppGoals);
      const avgX = p.posSamples > 0 ? round1(p.sumX / p.posSamples) : round1(p.baseX);
      const avgY = p.posSamples > 0 ? round1(p.sumY / p.posSamples) : round1(p.baseY);

      // Normalize heatmap to integer counts (rounded)
      const normalizedHeatmap = p.heatmap.map((v) => Math.round(v * 10) / 10);

      playerPerformances[p.player.id] = {
        playerId: p.player.id,
        playerName: p.player.name,
        team: p.team,
        position: p.slotPos,
        slotIndex: p.slotIndex,
        started: p.started,
        minutes,
        subbedInMinute: p.started ? undefined : p.enteredMinute,
        subbedOutMinute: !p.onPitch && !p.sentOff ? p.exitedMinute : undefined,
        subbedEarlyFriction:
          !p.onPitch &&
          !p.sentOff &&
          !p.injured &&
          p.started &&
          p.exitedMinute <= 64 &&
          Boolean(rt.behavioral?.playerModifiers[p.player.id]?.subFrictionSensitive)
            ? true
            : undefined,
        injured: p.injured || undefined,
        injuryRounds: p.injured ? p.injuryRounds : undefined,
        injuryDetail: p.injuryDetail,
        goals: p.goals,
        assists: p.assists,
        xg: round2(p.xg),
        xa: round2(p.xa),
        shots: p.shots,
        shotsOnTarget: p.shotsOnTarget,
        keyPasses: p.keyPasses,
        passesAttempted: p.passesAttempted,
        passesCompleted: p.passesCompleted,
        dribblesWon: p.dribblesWon,
        duelsWon: p.duelsWon,
        duelsLost: p.duelsLost,
        tackles: p.tackles,
        interceptions: p.interceptions,
        foulsCommitted: p.foulsCommitted,
        saves: p.saves,
        goalsConceded: p.goalsConceded,
        cleanSheet: p.goalsConceded === 0 && minutes >= 60,
        yellowCards: p.yellowCards,
        redCards: p.redCards,
        endFitness: Math.round(p.fitness),
        avgX,
        avgY,
        heatmap: normalizedHeatmap,
        offensiveActions: p.offensiveActions,
        defensiveActions: p.defensiveActions,
        rating,
        ratingBreakdown: breakdown,
      };

      playerMatchStats[p.player.id] = {
        minutes,
        goals: p.goals,
        assists: p.assists,
        xg: round2(p.xg),
        xa: round2(p.xa),
        shots: p.shots,
        shotsOnTarget: p.shotsOnTarget,
        passesAttempted: p.passesAttempted,
        passesCompleted: p.passesCompleted,
        tackles: p.tackles,
        interceptions: p.interceptions,
        saves: p.saves,
        yellowCards: p.yellowCards,
        redCards: p.redCards,
        rating,
        endFitness: Math.round(p.fitness),
        injured: p.injured || undefined,
        injuryRounds: p.injured ? p.injuryRounds : undefined,
        injuryDetail: p.injuryDetail,
      };
    }
  }

  let report: MatchReport | undefined;
  if (includeFullReport) {
    const perfList = Object.values(playerPerformances).sort((a, b) => b.rating - a.rating);
    const mvp = perfList[0];
    const standouts = perfList.slice(0, 4).map((p) => p.playerId);
    const disappointments = perfList
      .filter((p) => p.minutes >= 35)
      .slice(-3)
      .reverse()
      .filter((p) => p.rating <= 6.2)
      .map((p) => p.playerId);

    const totalZones = Math.max(1, zoneCounts.def + zoneCounts.mid + zoneCounts.atk);
    const homeDefPct = Math.round((zoneCounts.def / totalZones) * 100);
    const homeAtkPct = Math.round((zoneCounts.atk / totalZones) * 100);
    const midPct = Math.max(0, 100 - homeDefPct - homeAtkPct);

    const normCorridor = (c: { left: number; center: number; right: number }) => {
      const tot = Math.max(1, c.left + c.center + c.right);
      const left = Math.round((c.left / tot) * 100);
      const right = Math.round((c.right / tot) * 100);
      return { left, center: Math.max(0, 100 - left - right), right };
    };

    const maxMom = Math.max(20, ...momentumBuckets.map((m) => Math.abs(m)));
    const normalizedMomentum = momentumBuckets.map((m) =>
      clamp(Math.round((m / maxMom) * 100), -100, 100),
    );

    const spatial: MatchSpatialData = {
      teamHeatmaps: {
        home: homeRt.teamHeatmap.map((v) => Math.round(v * 10) / 10),
        away: awayRt.teamHeatmap.map((v) => Math.round(v * 10) / 10),
      },
      zoneTime: {
        homeDef: homeDefPct,
        midfield: midPct,
        homeAtk: homeAtkPct,
      },
      corridorUsage: {
        home: normCorridor(homeRt.corridorCounts),
        away: normCorridor(awayRt.corridorCounts),
      },
      recoveries,
      creationZones,
      shots: shotsTelemetry,
      momentum: normalizedMomentum,
    };

    const summary = buildMatchNarrativeSummary(
      homeClub,
      awayClub,
      homeGoals,
      awayGoals,
      homeRt.stats,
      awayRt.stats,
      mvp,
      controversies,
      penaltiesScore,
      winnerClubId,
    );

    report = {
      version: 1,
      fixtureId: fixture.id,
      season,
      round: fixture.round,
      seed,
      competitionName: context.competitionName || fixture.competitionName || 'Campeonato',
      stageName: context.stageName || fixture.stageName || `Rodada ${fixture.round}`,
      isKnockout: Boolean(fixture.isKnockout),
      stadiumName: homeClub.stadiumName,
      homeClubId: homeClub.id,
      awayClubId: awayClub.id,
      homeClubName: homeClub.name,
      awayClubName: awayClub.name,
      homeShortName: homeClub.shortName,
      awayShortName: awayClub.shortName,
      homeFormation: homeRt.tactics.formation,
      awayFormation: awayRt.tactics.formation,
      homeGoals,
      awayGoals,
      winnerClubId,
      penaltiesScore,
      teamStats: {
        home: homeRt.stats,
        away: awayRt.stats,
      },
      players: playerPerformances,
      highlights: {
        mvpPlayerId: mvp?.playerId || '',
        standoutPlayerIds: standouts,
        disappointmentPlayerIds: disappointments,
        summaryHeadline: summary.summaryHeadline,
        narrativeSummary: summary.narrativeSummary,
      },
      events,
      spatial,
      controversies,
      reactions: [],
      coachMemory: {
        home: homeCoachCtx.memory,
        away: awayCoachCtx.memory,
      },
    };
  }

  return {
    seed,
    homeGoals,
    awayGoals,
    homeXg: homeRt.stats.xg,
    awayXg: awayRt.stats.xg,
    winnerClubId,
    penaltiesScore,
    events,
    playerMatchStats,
    report,
    coachProfiles: {
      home: homeCoachProfile,
      away: awayCoachProfile,
    },
    coachMemory: {
      home: homeCoachCtx.memory,
      away: awayCoachCtx.memory,
    },
  };
}
