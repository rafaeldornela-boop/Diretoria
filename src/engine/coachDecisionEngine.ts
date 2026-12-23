import type {
  CoachDecision,
  CoachDecisionEntropy,
  CoachDecisionRecord,
  CoachDiagnostic,
  CoachDiagnosticType,
  CoachMatchAnalysis,
  CoachMatchProfile,
  CoachMatchSnapshot,
  CoachPerceivedObservation,
  CoachPerceivedPlayer,
  CoachPersonalityTraits,
  CoachPlayerSnapshot,
  CoachTacticalAdjustment,
  DeepReadonly,
  OpponentObservedSignals,
  PreMatchMedicalAdvisory,
  PreMatchMedicalConfidence,
  PreMatchMedicalRecommendation,
} from '../types/coachDecision';
import type {
  ClubStaffCoach,
  DefensiveLine,
  FormationKey,
  Mentality,
  PassingStyle,
  PlayerRole,
  PlayingProfile,
  Position,
  PressingStyle,
  TacticalMetrics,
  TempoStyle,
  WidthStyle,
} from '../types/game';
import {
  createCoachDecisionId,
  deriveCoachPersonalityTraits,
} from './coachDecisionInfrastructure';
import {
  evaluateFormationAssignment,
  evaluatePositionalFit,
  FORMATION_SLOTS,
  isRoleCompatibleWithPosition,
  type FormationAssignmentEvaluation,
} from './tacticsEngine';

export interface CoachEvaluationInput {
  snapshot: DeepReadonly<CoachMatchSnapshot>;
  profile: DeepReadonly<CoachMatchProfile>;
  previousRecords: readonly DeepReadonly<CoachDecisionRecord>[];
  entropy: CoachDecisionEntropy;
  formationEvalCache?: Map<string, FormationAssignmentEvaluation>;
}

export interface CoachJudgmentResult {
  decision: CoachDecision;
  rationale: string;
  confidence: number; // 0..1
}

export interface CoachEvaluationResult {
  analysis: CoachMatchAnalysis;
  decision: CoachDecision;
  rationale: string;
  confidence: number; // 0..1
  observation?: CoachPerceivedObservation;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function safeRoll(rolls: readonly number[], idx: number, streamName = 'entropy'): number {
  if (idx < 0 || idx >= rolls.length) {
    throw new Error(
      `Insufficient deterministic rolls in ${streamName}: requested index ${idx}, available ${rolls.length}.`,
    );
  }
  const raw = rolls[idx];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new Error(
      `Invalid deterministic roll in ${streamName} at index ${idx}.`,
    );
  }
  return clamp(raw, 0, 0.999999);
}

/**
 * Deterministic sub-roll derived from an existing roll and an index so we can
 * perturb per-player observations without changing the fixed 31-roll entropy contract.
 */
function derivedSubRoll(baseRoll: number, salt: number): number {
  const x = Math.sin((baseRoll + 0.1234567) * 127.1 + salt * 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function resolveTraits(profile: DeepReadonly<CoachMatchProfile>): CoachPersonalityTraits {
  if (profile.personalityTraits) {
    return {
      riskAppetite: clamp(profile.personalityTraits.riskAppetite, 1, 100),
      patience: clamp(profile.personalityTraits.patience, 1, 100),
      adaptability: clamp(profile.personalityTraits.adaptability, 1, 100),
      demandingness: clamp(profile.personalityTraits.demandingness, 1, 100),
    };
  }
  return deriveCoachPersonalityTraits({
    name: profile.name,
    style: profile.style,
    rating: profile.rating,
    isInterim: profile.isInterim,
  });
}

function fitnessEffectivenessFactor(fitness: number): number {
  return 0.72 + (clamp(fitness, 25, 100) / 100) * 0.28;
}

/**
 * Unified positional fit function delegating directly to tacticsEngine.evaluatePositionalFit.
 */
export function getPlayerFitForPosition(
  candidate: DeepReadonly<CoachPlayerSnapshot>,
  targetPos: Position,
): number {
  const res = evaluatePositionalFit(
    {
      position: candidate.naturalPosition,
      secondaryPositions: candidate.secondaryPositions,
      positionFamiliarity: candidate.positionFamiliarity,
    },
    targetPos,
  );
  return res.allowedForVoluntarySub ? res.fitFactor : 0;
}

function countPlayerActions(p: DeepReadonly<CoachPlayerSnapshot>): number {
  return (
    p.stats.passesAttempted +
    p.stats.shots +
    p.stats.tackles +
    p.stats.interceptions +
    p.stats.duelsWon +
    p.stats.duelsLost +
    p.stats.foulsCommitted
  );
}

function countPerceivedPlayerActions(p: CoachPerceivedPlayer): number {
  return p.passesAttempted + p.shots + p.duelsWon + p.duelsLost + p.foulsCommitted;
}

/**
 * Safe fallback opponent observable summary for legacy tests that omit `snapshot.opponentObserved`.
 * Intentionally NEVER reads `opponentTeam.tactics`, opponent `fitness`, or opponent `overall`.
 */
function buildFallbackOpponentSignals(
  snapshot: DeepReadonly<CoachMatchSnapshot>,
): OpponentObservedSignals {
  const oppStats = snapshot.opponentTeam.momentaryStats;
  const poss = oppStats.possessionPct;
  const pressRatio =
    snapshot.ownTeam.momentaryStats.passesAttempted > 0
      ? oppStats.tackles / snapshot.ownTeam.momentaryStats.passesAttempted
      : 0.1;
  const perceivedPressing: PressingStyle =
    pressRatio >= 0.2 ? 'gegenpress' : pressRatio <= 0.08 ? 'contencao' : 'padrao';
  const perceivedTempo: TempoStyle =
    oppStats.counterAttacks >= 3 || oppStats.shots >= 10
      ? 'veloz'
      : poss >= 57 && oppStats.shots <= 4
        ? 'lento'
        : 'padrao';
  const perceivedMentality: Mentality =
    oppStats.xg >= 1.5 || oppStats.shots >= 11
      ? 'ofensiva'
      : oppStats.shots <= 2 && poss <= 42
        ? 'defensiva'
        : 'equilibrada';
  const wideCount = oppStats.corners;
  const perceivedWidth: WidthStyle = wideCount >= 5 ? 'larga' : wideCount <= 1 ? 'estreita' : 'equilibrada';
  const dangerousPlayerIds = snapshot.opponentTeam.players
    .filter((p) => p.onPitch && (p.stats.goals > 0 || p.stats.shotsOnTarget >= 2 || p.stats.keyPasses >= 2))
    .slice(0, 2)
    .map((p) => p.playerId);

  return {
    dominantAttackCorridor: 'balanced',
    perceivedWidth,
    perceivedPressing,
    perceivedTempo,
    perceivedMentality,
    xgEstimate: oppStats.xg,
    shotsObserved: oppStats.shots,
    shotsOnTargetObserved: oppStats.shotsOnTarget,
    possessionPctObserved: oppStats.possessionPct,
    counterAttacksObserved: oppStats.counterAttacks,
    dangerousPlayerIds,
    activePlayerCount: snapshot.opponentTeam.activePlayerCount,
    formationObserved: snapshot.opponentTeam.formation,
  };
}

/**
 * STAGE 1: IMPERFECT OBSERVATION
 * Transforms the engine's complete match snapshot into the incomplete, noisy representation
 * available to this coach. Crucially, the coach NEVER reads opponent internal tactics,
 * opponent fitness, or opponent hidden ratings.
 */
export function buildPerceivedObservation(
  snapshot: DeepReadonly<CoachMatchSnapshot>,
  profile: DeepReadonly<CoachMatchProfile>,
  previousRecords: readonly DeepReadonly<CoachDecisionRecord>[],
  entropy: CoachDecisionEntropy,
): CoachPerceivedObservation {
  const perception = clamp(profile.competencies.perception, 1, 100);
  const normPerc = clamp((perception - 40) / 59, 0, 1); // 0 (poor) .. 1 (elite)
  const errorScale = 1 - normPerc; // 1.0 (poor) .. 0.0 (elite)

  const { ownTeam, minute, scoreDiff, deltaFromPrevious } = snapshot;
  const roll0 = safeRoll(entropy.perceptionRolls, 0);
  const roll1 = safeRoll(entropy.perceptionRolls, 1);
  const roll2 = safeRoll(entropy.perceptionRolls, 2);
  const roll3 = safeRoll(entropy.perceptionRolls, 3);
  const roll4 = safeRoll(entropy.perceptionRolls, 4);
  const roll5 = safeRoll(entropy.perceptionRolls, 5);
  const fpRoll0 = safeRoll(entropy.falsePositiveRolls, 0);

  // Own-team on-pitch players (exclude incapacitated / sent_off)
  const activeOwn = ownTeam.players.filter(
    (p) => p.onPitch && !p.sentOff && !p.incapacitated,
  );
  const onPitchPlayers: CoachPerceivedPlayer[] = activeOwn.map((p, idx) => {
    const fNoise = (derivedSubRoll(roll0, idx * 7 + 1) - 0.5) * errorScale * 18;
    const formNoise = (derivedSubRoll(roll1, idx * 11 + 3) - 0.5) * errorScale * 1.4;
    const perfDeltaRaw = deltaFromPrevious?.playerPerformanceDeltas[p.playerId] ?? 0;
    const deltaNoise = (derivedSubRoll(roll1, idx * 13 + 5) - 0.5) * errorScale * 0.55;

    // Injury discomfort/monitoring detection depends on perception competency
    let perceivedInjuryAlert: CoachPerceivedPlayer['perceivedInjuryAlert'];
    if (p.injured && (p.injurySeverity === 'discomfort' || p.injurySeverity === 'monitoring')) {
      const detectProb =
        p.injurySeverity === 'monitoring'
          ? 0.42 + normPerc * 0.54
          : 0.25 + normPerc * 0.62;
      if (derivedSubRoll(roll0, idx * 17 + 9) < detectProb) {
        perceivedInjuryAlert = {
          family: p.injuryFamily ?? 'muscular',
          severity: p.injurySeverity,
        };
      }
    }

    return {
      playerId: p.playerId,
      name: p.name,
      perceivedFitness: round1(clamp(p.fitness + fNoise, 35, 100)),
      perceivedFormScore: round2(clamp(p.livePerformanceScore + formNoise, 4.0, 9.8)),
      perceivedFormDelta: round2(perfDeltaRaw + deltaNoise),
      perceivedInjuryAlert,
      positionalCompatibility: p.positionalCompatibility,
      matchPosition: p.matchPosition,
      assignedRole: p.assignedRole,
      slotIndex: p.slotIndex ?? 0,
      yellowCards: p.stats.yellowCards,
      goals: p.stats.goals,
      assists: p.stats.assists,
      shots: p.stats.shots,
      passesAttempted: p.stats.passesAttempted,
      duelsWon: p.stats.duelsWon,
      duelsLost: p.stats.duelsLost,
      foulsCommitted: p.stats.foulsCommitted,
      overall: p.overall,
      naturalPosition: p.naturalPosition,
      secondaryPositions: [...p.secondaryPositions],
      positionFamiliarity: p.positionFamiliarity ? { ...p.positionFamiliarity } : undefined,
      playingProfile: p.playingProfile,
      injured: p.injured,
      incapacitated: p.incapacitated,
      minutesPlayed: p.minutesPlayed,
      preMatchMedicalAdvisory: p.preMatchMedicalAdvisory,
    };
  });

  const outfieldPerceived = onPitchPlayers.filter((p) => p.matchPosition !== 'GOL');
  const perceivedAvgFitness =
    outfieldPerceived.length > 0
      ? round1(
          outfieldPerceived.reduce((s, p) => s + p.perceivedFitness, 0) /
            outfieldPerceived.length,
        )
      : round1(clamp(ownTeam.averageFitness + (roll0 - 0.5) * errorScale * 10, 40, 100));

  // Perceived effective tactical metrics (noisy read of how well the team is actually executing)
  const rawEff = ownTeam.effectiveTactics;
  const perceivedEffectiveTactics: TacticalMetrics | null = rawEff
    ? {
        ...rawEff,
        zoneControl: { ...rawEff.zoneControl },
        passingLinks: rawEff.passingLinks.map((l) => ({ ...l })),
        attackPower: Math.round(clamp(rawEff.attackPower + (roll3 - 0.5) * errorScale * 12, 35, 99)),
        midfieldControl: Math.round(
          clamp(rawEff.midfieldControl + (roll5 - 0.5) * errorScale * 12, 35, 99),
        ),
        defenseSolidity: Math.round(
          clamp(rawEff.defenseSolidity + (roll2 - 0.5) * errorScale * 12, 35, 99),
        ),
        pressingIntensity: Math.round(
          clamp(rawEff.pressingIntensity + (roll0 - 0.5) * errorScale * 14, 30, 99),
        ),
        compactness: Math.round(clamp(rawEff.compactness + (roll2 - 0.5) * errorScale * 10, 35, 99)),
        widthSpread: Math.round(clamp(rawEff.widthSpread + (roll3 - 0.5) * errorScale * 12, 40, 98)),
      }
    : null;

  // Opponent signals: NEVER read snapshot.opponentTeam.tactics or opponent fitness/overall
  const rawOpp = snapshot.opponentObserved ?? buildFallbackOpponentSignals(snapshot);
  const xgErrOpp = (roll2 - 0.5) * errorScale * 0.45;
  const xgErrOwn = (roll4 - 0.5) * errorScale * 0.35;
  const possErr = Math.round((roll5 - 0.5) * errorScale * 12);

  const oppShotsNoise = Math.round((derivedSubRoll(roll2, 3) - 0.5) * errorScale * 2);
  const ownShotsNoise = Math.round((derivedSubRoll(roll3, 4) - 0.5) * errorScale * 2);

  const opponentSignals: OpponentObservedSignals = {
    ...rawOpp,
    dangerousPlayerIds: [...rawOpp.dangerousPlayerIds],
    xgEstimate: round2(Math.max(0, rawOpp.xgEstimate + xgErrOpp)),
    shotsObserved: Math.max(0, rawOpp.shotsObserved + oppShotsNoise),
    possessionPctObserved: clamp(rawOpp.possessionPctObserved - possErr, 20, 80),
  };

  const hasRuntimeStabilization =
    typeof ownTeam.formationCohesionFactor === 'number' ||
    typeof ownTeam.tacticalAssimilationPct === 'number';
  const tacticalTransitionInProgress = hasRuntimeStabilization
    ? (ownTeam.formationCohesionFactor ?? 1.0) < 0.996 ||
      (ownTeam.tacticalAssimilationPct ?? 100) < 98.5
    : previousRecords.some(
        (r) =>
          r.executed &&
          r.decision.type !== 'no_action' &&
          minute - r.minute <= 14 &&
          minute >= r.minute &&
          (r.decision.type === 'formation_change' ||
            r.decision.type === 'tactical_adjustment' ||
            r.decision.type === 'role_or_position_adjustment'),
      );

  // Subtle borderline misread for lower-perception coaches
  const falsePositiveCount =
    perception <= 62 && minute >= 35 && rawOpp.shotsObserved >= 4 && fpRoll0 < (66 - perception) / 100
      ? 1
      : 0;

  return {
    evaluationId: snapshot.evaluationId,
    trigger: snapshot.trigger ?? 'scheduled',
    minutesSincePreviousEvaluation: deltaFromPrevious?.minutesElapsed,
    recentGoalsForDelta: deltaFromPrevious?.goalsForDelta ?? 0,
    recentGoalsAgainstDelta: deltaFromPrevious?.goalsAgainstDelta ?? 0,
    minute,
    scoreDiff,
    isKnockout: snapshot.isKnockout,
    formation: ownTeam.formation,
    intendedTactics: {
      ...ownTeam.tactics,
      starterIds: [...ownTeam.tactics.starterIds],
      benchIds: [...ownTeam.tactics.benchIds],
      slotRoles: { ...ownTeam.tactics.slotRoles },
    },
    perceivedEffectiveTactics,
    perceivedAvgFitness,
    perceivedPossessionPct: clamp(ownTeam.momentaryStats.possessionPct + possErr, 20, 80),
    perceivedIntervalPossessionPct:
      deltaFromPrevious?.intervalPossessionPct !== null &&
      deltaFromPrevious?.intervalPossessionPct !== undefined
        ? clamp(deltaFromPrevious.intervalPossessionPct + possErr, 15, 85)
        : null,
    perceivedXgFor: round2(Math.max(0, ownTeam.momentaryStats.xg + xgErrOwn)),
    perceivedXgAgainst: opponentSignals.xgEstimate,
    perceivedXgForDelta: round2(
      Math.max(0, (deltaFromPrevious?.xgForDelta ?? 0) + xgErrOwn * 0.45),
    ),
    perceivedXgAgainstDelta: round2(
      Math.max(0, (deltaFromPrevious?.xgAgainstDelta ?? 0) + xgErrOpp * 0.55),
    ),
    perceivedShotsFor: Math.max(0, ownTeam.momentaryStats.shots + ownShotsNoise),
    perceivedShotsAgainst: opponentSignals.shotsObserved,
    perceivedShotsForDelta: Math.max(0, (deltaFromPrevious?.shotsForDelta ?? 0) + Math.round(ownShotsNoise * 0.5)),
    perceivedShotsAgainstDelta: Math.max(
      0,
      (deltaFromPrevious?.shotsAgainstDelta ?? 0) + Math.round(oppShotsNoise * 0.5),
    ),
    perceivedPassAccuracyPct: clamp(
      ownTeam.momentaryStats.passAccuracyPct + Math.round((roll5 - 0.5) * errorScale * 10),
      35,
      98,
    ),
    perceivedTacklesDelta: deltaFromPrevious?.tacklesDelta ?? 0,
    perceivedInterceptionsDelta: deltaFromPrevious?.interceptionsDelta ?? 0,
    opponentSignals,
    onPitchPlayers,
    benchPlayers: ownTeam.players
      .filter((p) => p.status === 'bench' && p.availableForSubstitution)
      .map((p) => ({
        ...p,
        secondaryPositions: [...p.secondaryPositions],
        positionFamiliarity: p.positionFamiliarity ? { ...p.positionFamiliarity } : undefined,
        stats: { ...p.stats },
      })),
    substitutionsUsed: ownTeam.substitutionsUsed,
    substitutionsRemaining: ownTeam.substitutionsRemaining,
    subWindowsUsed: ownTeam.subWindowsUsed ?? 0,
    subWindowsRemaining: ownTeam.subWindowsRemaining ?? Math.max(0, 3 - (ownTeam.subWindowsUsed ?? 0)),
    activePlayerCount: ownTeam.activePlayerCount,
    opponentActiveCount: opponentSignals.activePlayerCount,
    perceptionAccuracy: round2(0.5 + normPerc * 0.48),
    missedSignalCount: 0,
    falsePositiveCount,
    tacticalTransitionInProgress,
  };
}

function getPerceptionNoise(
  perception: number,
  roll: number,
): { severityAdj: number; confidenceMult: number } {
  const norm = clamp((perception - 40) / 59, 0, 1);
  const confidenceMult = 0.60 + norm * 0.38; // 0.60..0.98
  const severityAdj = (roll - 0.5) * (1 - norm) * 20;
  return { severityAdj, confidenceMult };
}

function shouldMissDiagnostic(
  perception: number,
  rawSeverity: number,
  roll: number,
): boolean {
  // Even elite coaches can occasionally miss a subtle signal; poor coaches miss much more
  const norm = clamp((perception - 40) / 59, 0, 1);
  const baseFloor = rawSeverity >= 84 ? 0.01 : 0.03;
  if (rawSeverity >= 90) return false;
  const missProb = clamp((1 - norm) * (1 - rawSeverity / 94) * 0.62 + baseFloor * (1 - norm * 0.5), 0, 0.48);
  return roll < missProb;
}

function pickPrimaryConcern(
  diagnostics: readonly CoachDiagnostic[],
): CoachDiagnosticType | undefined {
  if (diagnostics.length === 0) return undefined;
  let best = diagnostics[0];
  let bestWeight = best.severity * (0.65 + best.confidence * 0.35);
  for (let i = 1; i < diagnostics.length; i++) {
    const d = diagnostics[i];
    const w = d.severity * (0.65 + d.confidence * 0.35);
    if (w > bestWeight) {
      bestWeight = w;
      best = d;
    }
  }
  return best.type;
}

function buildAnalysisSummary(
  diagnostics: readonly CoachDiagnostic[],
  primaryConcern: CoachDiagnosticType | undefined,
  minute: number,
): string {
  if (diagnostics.length === 0) {
    return `Aos ${minute}', equipe estável sem sinais relevantes de correção imediata.`;
  }
  const labels: Record<CoachDiagnosticType, string> = {
    fatigue: 'desgaste físico',
    individual_underperformance: 'queda de rendimento individual',
    defensive_pressure: 'pressão defensiva adversária',
    low_chance_creation: 'baixa criação ofensiva',
    attacking_inefficiency: 'ineficiência nas finalizações',
    midfield_control: 'perda de controle no meio-campo',
    disciplinary_risk: 'risco disciplinar',
    game_state: 'urgência do placar',
  };
  const primaryLabel = primaryConcern ? labels[primaryConcern] : 'ajustes pontuais';
  return `Aos ${minute}', ${diagnostics.length} sinal(is) identificado(s); prioridade em ${primaryLabel}.`;
}

/**
 * STAGE 2: DIAGNOSTICS FROM IMPERFECT OBSERVATION
 * Operates strictly on `CoachPerceivedObservation` (never raw match state).
 */
export function diagnoseMatchFromObservation(
  obs: CoachPerceivedObservation,
  profile: DeepReadonly<CoachMatchProfile>,
  entropy: CoachDecisionEntropy,
): CoachMatchAnalysis {
  const perception = clamp(profile.competencies.perception, 1, 100);
  const traits = resolveTraits(profile);
  const demandBias = (traits.demandingness - 50) / 50; // -1..+1
  const { minute, scoreDiff, opponentSignals } = obs;
  const diagnostics: CoachDiagnostic[] = [];
  let missedSignals = 0;

  const activeOutfield = obs.onPitchPlayers.filter((p) => p.matchPosition !== 'GOL');
  const activeAvgFitness = obs.perceivedAvgFitness;

  // Perceived effective pressing intensity (falls back to intended if unavailable)
  const effectivePressHigh = obs.perceivedEffectiveTactics
    ? obs.perceivedEffectiveTactics.pressingIntensity >= 74
    : obs.intendedTactics.pressing === 'gegenpress';

  // 1. Fatigue & perceived physical discomfort/monitoring
  {
    const roll = safeRoll(entropy.perceptionRolls, 0);
    const noise = getPerceptionNoise(perception, roll);
    const injuryAlertPlayer = activeOutfield.find((p) => p.perceivedInjuryAlert !== undefined);
    const mostTired = [...activeOutfield].sort((a, b) => a.perceivedFitness - b.perceivedFitness)[0];
    const teamFatigueDrop = activeAvgFitness < 77;
    const individualTired = mostTired && mostTired.perceivedFitness < 73;
    const outlierTired =
      mostTired && activeAvgFitness - mostTired.perceivedFitness >= 8.5 && mostTired.perceivedFitness < 81;
    const highIntensityLate =
      minute >= 55 &&
      (effectivePressHigh || obs.intendedTactics.tempo === 'veloz') &&
      activeAvgFitness < 81;

    if (injuryAlertPlayer || teamFatigueDrop || individualTired || outlierTired || highIntensityLate) {
      const evidence: string[] = [];
      let rawSeverity = 0;
      let targetId: string | undefined;

      if (injuryAlertPlayer?.perceivedInjuryAlert) {
        const isMon = injuryAlertPlayer.perceivedInjuryAlert.severity === 'monitoring';
        rawSeverity = Math.max(rawSeverity, isMon ? 76 : 56);
        targetId = injuryAlertPlayer.playerId;
        evidence.push(
          `${injuryAlertPlayer.name} apresenta ${isMon ? 'limitação física em avaliação' : 'desconforto muscular'} em campo.`,
        );
      }
      if (teamFatigueDrop) {
        rawSeverity = Math.max(rawSeverity, clamp((81 - activeAvgFitness) * 2.9, 22, 85));
        evidence.push(`Condição física percebida dos jogadores de linha: ${activeAvgFitness.toFixed(1)}%.`);
      }
      if (highIntensityLate) {
        rawSeverity = Math.max(rawSeverity, 40);
        evidence.push('Ritmo/pressão efetiva elevada acelerando desgaste coletivo.');
      }
      if (mostTired && (individualTired || outlierTired)) {
        const indSev = clamp((79 - mostTired.perceivedFitness) * 3.3, 28, 92);
        if (indSev >= rawSeverity) {
          targetId = mostTired.playerId;
        }
        rawSeverity = Math.max(rawSeverity, indSev);
        evidence.push(
          `${mostTired.name} apresenta condição física percebida em ${mostTired.perceivedFitness.toFixed(1)}%.`,
        );
      }

      if (injuryAlertPlayer?.perceivedInjuryAlert?.severity === 'monitoring' || !shouldMissDiagnostic(perception, rawSeverity, roll)) {
        diagnostics.push({
          type: 'fatigue',
          severity: Math.round(clamp(rawSeverity + noise.severityAdj, 15, 100)),
          confidence: round2(clamp((0.55 + rawSeverity / 220) * noise.confidenceMult, 0.25, 0.96)),
          evidence,
          affectedPlayerId: targetId,
        });
      } else {
        missedSignals++;
      }
    }
  }

  // 2. Individual underperformance (perceived form, duels, pass accuracy, demandingness)
  {
    const roll = safeRoll(entropy.perceptionRolls, 1);
    const noise = getPerceptionNoise(perception, roll);
    const perfThreshold = 6.02 + demandBias * 0.14;
    const candidate = activeOutfield
      .filter((p) => countPerceivedPlayerActions(p) >= 6 && p.goals === 0)
      .map((p) => {
        const duelDeficit = p.duelsLost - p.duelsWon;
        const score =
          (6.22 - p.perceivedFormScore) * 38 +
          Math.max(0, -p.perceivedFormDelta) * 26 +
          Math.max(0, duelDeficit - 1) * 9 +
          (p.positionalCompatibility < 0.88 ? 10 : 0) +
          demandBias * 6;
        return { p, duelDeficit, score };
      })
      .sort((a, b) => b.score - a.score)[0];

    if (candidate && candidate.score >= 30 && candidate.p.perceivedFormScore <= perfThreshold) {
      const evidence: string[] = [
        `${candidate.p.name} (${candidate.p.matchPosition}) com rendimento percebido ${candidate.p.perceivedFormScore.toFixed(1)}.`,
      ];
      if (candidate.p.perceivedFormDelta <= -0.25) {
        evidence.push(`Queda de ${Math.abs(candidate.p.perceivedFormDelta).toFixed(2)} desde a leitura anterior.`);
      }
      if (candidate.duelDeficit >= 2) {
        evidence.push(`Duelos perdidos superam ganhos (${candidate.p.duelsWon}/${candidate.p.duelsLost}).`);
      }

      const rawSeverity = clamp(candidate.score, 24, 88);
      if (!shouldMissDiagnostic(perception, rawSeverity, roll)) {
        diagnostics.push({
          type: 'individual_underperformance',
          severity: Math.round(clamp(rawSeverity + noise.severityAdj, 15, 100)),
          confidence: round2(clamp((0.48 + rawSeverity / 210) * noise.confidenceMult, 0.25, 0.94)),
          evidence,
          affectedPlayerId: candidate.p.playerId,
        });
      } else {
        missedSignals++;
      }
    }
  }

  // 3. Defensive pressure (uses perceived opponent signals + perceived defensive solidity)
  {
    const roll = safeRoll(entropy.perceptionRolls, 2);
    const noise = getPerceptionNoise(perception, roll);
    const oppXg = obs.perceivedXgAgainst;
    const oppShots = obs.perceivedShotsAgainst;
    const oppXgDelta = obs.perceivedXgAgainstDelta;
    const oppShotsDelta = obs.perceivedShotsAgainstDelta;
    const highXgRate = minute >= 20 && oppXg / Math.max(15, minute) >= 0.022;
    const intervalPressure = oppXgDelta >= 0.35 || oppShotsDelta >= 3;
    const highLineRisk = obs.perceivedEffectiveTactics
      ? obs.perceivedEffectiveTactics.compactness <= 58 || obs.perceivedEffectiveTactics.defenseSolidity <= 65
      : obs.intendedTactics.defensiveLine === 'alta';
    const transitionRisk = opponentSignals.counterAttacksObserved >= 2 && highLineRisk;

    if (highXgRate || intervalPressure || transitionRisk) {
      const evidence: string[] = [];
      let rawSeverity = 0;

      if (highXgRate) {
        rawSeverity = Math.max(rawSeverity, clamp(oppXg * 42 + oppShots * 2.2, 26, 88));
        evidence.push(`Adversário soma ~${oppXg.toFixed(2)} xG em ${oppShots} finalizações observadas.`);
      }
      if (intervalPressure) {
        rawSeverity = Math.max(rawSeverity, clamp(oppXgDelta * 80 + oppShotsDelta * 7, 30, 90));
        evidence.push(`Aumento de pressão recente: +${oppXgDelta.toFixed(2)} xG e +${oppShotsDelta} chute(s) sofridos.`);
      }
      if (transitionRisk) {
        rawSeverity = Math.max(rawSeverity, 48);
        evidence.push(`Vulnerabilidade em transições (${opponentSignals.counterAttacksObserved} contra-ataques).`);
      }

      if (!shouldMissDiagnostic(perception, rawSeverity, roll)) {
        diagnostics.push({
          type: 'defensive_pressure',
          severity: Math.round(clamp(rawSeverity + noise.severityAdj, 15, 100)),
          confidence: round2(clamp((0.52 + rawSeverity / 210) * noise.confidenceMult, 0.25, 0.95)),
          evidence,
        });
      } else {
        missedSignals++;
      }
    }
  }

  // 4. Low chance creation
  {
    const roll = safeRoll(entropy.perceptionRolls, 3);
    const noise = getPerceptionNoise(perception, roll);
    const ownXg = obs.perceivedXgFor;
    const ownShots = obs.perceivedShotsFor;
    const hasFullInterval = (obs.minutesSincePreviousEvaluation ?? 10) >= 5;
    const poorRate = minute >= 25 && ownShots <= Math.floor(minute / 16) && ownXg < 0.35;
    const possessionWithoutShots =
      minute >= 30 && obs.perceivedPossessionPct >= 54 && ownXg < 0.45 && ownShots <= 4;
    const stalledInterval =
      hasFullInterval &&
      minute >= 35 &&
      obs.perceivedShotsForDelta === 0 &&
      obs.perceivedXgForDelta < 0.08;

    if (poorRate || possessionWithoutShots || stalledInterval) {
      const evidence: string[] = [];
      let rawSeverity = 0;

      if (poorRate) {
        rawSeverity = Math.max(rawSeverity, clamp(68 - ownShots * 10 - ownXg * 40, 26, 78));
        evidence.push(`Produção ofensiva reduzida: ${ownShots} finalizações e ~${ownXg.toFixed(2)} xG até os ${minute}'.`);
      }
      if (possessionWithoutShots) {
        rawSeverity = Math.max(rawSeverity, 54);
        evidence.push(`Posse de ${obs.perceivedPossessionPct}% sem converter em chances (~${ownXg.toFixed(2)} xG).`);
      }
      if (stalledInterval) {
        rawSeverity = Math.max(rawSeverity, 42);
        evidence.push('Nenhuma finalização relevante produzida desde a última leitura.');
      }

      if (!shouldMissDiagnostic(perception, rawSeverity, roll)) {
        diagnostics.push({
          type: 'low_chance_creation',
          severity: Math.round(clamp(rawSeverity + noise.severityAdj, 15, 100)),
          confidence: round2(clamp((0.5 + rawSeverity / 220) * noise.confidenceMult, 0.25, 0.93)),
          evidence,
        });
      } else {
        missedSignals++;
      }
    }
  }

  // 5. Attacking inefficiency
  {
    const roll = safeRoll(entropy.perceptionRolls, 4);
    const noise = getPerceptionNoise(perception, roll);
    const ownXg = obs.perceivedXgFor;
    const xgGap = ownXg - (scoreDiff >= 0 ? Math.max(0, scoreDiff) : 0);
    if (minute >= 25 && xgGap >= 0.85 && obs.perceivedShotsFor >= 5) {
      const rawSeverity = clamp(xgGap * 36 + 12, 28, 86);
      if (!shouldMissDiagnostic(perception, rawSeverity, roll)) {
        diagnostics.push({
          type: 'attacking_inefficiency',
          severity: Math.round(clamp(rawSeverity + noise.severityAdj, 15, 100)),
          confidence: round2(clamp((0.52 + rawSeverity / 220) * noise.confidenceMult, 0.25, 0.94)),
          evidence: [
            `Descompasso entre volume ofensivo (~${ownXg.toFixed(2)} xG) e gols convertidos.`,
          ],
        });
      } else {
        missedSignals++;
      }
    }
  }

  // 6. Midfield control
  {
    const roll = safeRoll(entropy.perceptionRolls, 5);
    const noise = getPerceptionNoise(perception, roll);
    const hasFullInterval = (obs.minutesSincePreviousEvaluation ?? 10) >= 5;
    const intervalPoss = obs.perceivedIntervalPossessionPct;
    const passAcc = obs.perceivedPassAccuracyPct;
    const lowIntervalPoss = hasFullInterval && intervalPoss !== null && intervalPoss <= 40;
    const poorCirculation = passAcc < 70 && minute >= 20;

    if (lowIntervalPoss || poorCirculation) {
      const evidence: string[] = [];
      let rawSeverity = 0;

      if (intervalPoss !== null && lowIntervalPoss) {
        rawSeverity = Math.max(rawSeverity, clamp((50 - intervalPoss) * 3.6, 28, 82));
        evidence.push(`Posse estimada no último intervalo em ${intervalPoss}%.`);
      }
      if (poorCirculation) {
        rawSeverity = Math.max(rawSeverity, clamp((76 - passAcc) * 3.4, 25, 76));
        evidence.push(`Circulação comprometida: precisão de passes percebida em ${passAcc}%.`);
      }

      if (!shouldMissDiagnostic(perception, rawSeverity, roll)) {
        diagnostics.push({
          type: 'midfield_control',
          severity: Math.round(clamp(rawSeverity + noise.severityAdj, 15, 100)),
          confidence: round2(clamp((0.5 + rawSeverity / 215) * noise.confidenceMult, 0.25, 0.92)),
          evidence,
        });
      } else {
        missedSignals++;
      }
    }
  }

  // 7. Disciplinary risk
  {
    const roll = safeRoll(entropy.perceptionRolls, 6);
    const noise = getPerceptionNoise(perception, roll);
    const booked = activeOutfield
      .filter((p) => p.yellowCards >= 1)
      .sort((a, b) => b.foulsCommitted - a.foulsCommitted)[0];

    if (booked && (booked.foulsCommitted >= 2 || minute >= 50)) {
      const rawSeverity = clamp(
        32 + booked.foulsCommitted * 12 + (booked.matchPosition === 'VOL' || booked.matchPosition === 'ZAG' ? 12 : 0),
        30,
        82,
      );
      if (!shouldMissDiagnostic(perception, rawSeverity, roll)) {
        diagnostics.push({
          type: 'disciplinary_risk',
          severity: Math.round(clamp(rawSeverity + noise.severityAdj, 15, 100)),
          confidence: round2(clamp((0.62 + rawSeverity / 260) * noise.confidenceMult, 0.3, 0.96)),
          evidence: [
            `${booked.name} já possui cartão amarelo e ${booked.foulsCommitted} falta(s) cometida(s).`,
          ],
          affectedPlayerId: booked.playerId,
        });
      } else {
        missedSignals++;
      }
    }
  }

  // 8. Game state urgency
  {
    const roll = safeRoll(entropy.perceptionRolls, 7);
    const noise = getPerceptionNoise(perception, roll);
    const isPostGoal = obs.trigger === 'post_goal';
    const concededGoal = (obs.recentGoalsAgainstDelta ?? 0) > 0;
    const scoredGoal = (obs.recentGoalsForDelta ?? 0) > 0;
    const trailingLate = scoreDiff < 0 && minute >= 55;
    const trailingPostGoal = isPostGoal && concededGoal && scoreDiff < 0 && minute < 55;
    const protectingLeadLate = scoreDiff > 0 && minute >= 65;
    const knockoutTieLate = obs.isKnockout && scoreDiff === 0 && minute >= 65;

    if (trailingLate || trailingPostGoal || protectingLeadLate || knockoutTieLate) {
      let rawSeverity: number;
      const evidence: string[] = [];

      if (trailingLate) {
        rawSeverity = clamp(45 + (minute - 50) * 1.1 + Math.abs(scoreDiff) * 10, 45, 95);
        evidence.push(
          isPostGoal && concededGoal
            ? `Gol sofrido aos ${minute}'; equipe em desvantagem por ${Math.abs(scoreDiff)} gol(s).`
            : `Equipe em desvantagem por ${Math.abs(scoreDiff)} gol(s) aos ${minute}'.`,
        );
      } else if (trailingPostGoal) {
        rawSeverity = clamp(
          32 + (Math.abs(scoreDiff) - 1) * 12 + (minute >= 35 ? 8 : 0),
          28,
          62,
        );
        evidence.push(
          `Gol sofrido aos ${minute}'; equipe passa a perder por ${Math.abs(scoreDiff)} gol(s).`,
        );
      } else if (protectingLeadLate) {
        rawSeverity = clamp(36 + (minute - 60) * 1.0 - (scoreDiff >= 2 ? 12 : 0), 28, 76);
        evidence.push(
          isPostGoal && scoredGoal
            ? `Gol marcado aos ${minute}'; vantagem de ${scoreDiff} gol(s) na reta final.`
            : `Vantagem de ${scoreDiff} gol(s) na reta final (${minute}').`,
        );
      } else {
        rawSeverity = clamp(48 + (minute - 60) * 0.9, 44, 82);
        evidence.push(
          isPostGoal && (scoredGoal || concededGoal)
            ? `Empate após gol aos ${minute}' em jogo eliminatório.`
            : `Empate em jogo eliminatório aos ${minute}'.`,
        );
      }

      if ((isPostGoal && (concededGoal || scoredGoal)) || !shouldMissDiagnostic(perception, rawSeverity, roll)) {
        diagnostics.push({
          type: 'game_state',
          severity: Math.round(clamp(rawSeverity + noise.severityAdj, 15, 100)),
          confidence: round2(clamp((0.72 + rawSeverity / 300) * noise.confidenceMult, 0.35, 0.98)),
          evidence,
        });
      } else {
        missedSignals++;
      }
    }
  }

  // False positive borderline misread for lower-perception coaches
  if (obs.falsePositiveCount > 0 && diagnostics.length === 0) {
    diagnostics.push({
      type: 'defensive_pressure',
      severity: 34,
      confidence: 0.36,
      evidence: [
        `Leitura cautelosa: adversário somou ${obs.perceivedShotsAgainst} finalizações observadas até os ${minute}'.`,
      ],
    });
  }

  obs.missedSignalCount = missedSignals;
  const primaryConcern = pickPrimaryConcern(diagnostics);
  return {
    evaluationId: obs.evaluationId,
    minute,
    diagnostics,
    primaryConcern,
    summary: buildAnalysisSummary(diagnostics, primaryConcern, minute),
  };
}

/**
 * STAGE A (Public backward-compatible wrapper): PERCEPTION
 */
export function perceiveMatchSnapshot(
  snapshot: DeepReadonly<CoachMatchSnapshot>,
  profile: DeepReadonly<CoachMatchProfile>,
  entropy: CoachDecisionEntropy,
  previousRecords: readonly DeepReadonly<CoachDecisionRecord>[] = [],
): CoachMatchAnalysis {
  const obs = buildPerceivedObservation(snapshot, profile, previousRecords, entropy);
  return diagnoseMatchFromObservation(obs, profile, entropy);
}

interface CandidateDecision {
  decision: CoachDecision;
  expectedBenefit: number;
  disruptionCost: number;
  opportunityCost: number;
  styleAlignment: number;
  historyAdjustment: number;
  rationale: string;
  confidence: number;
  tag: string;
}

function getStyleBias(
  style: ClubStaffCoach['style'],
  traits: CoachPersonalityTraits,
  tag: string,
  scoreDiff: number,
  minute: number,
): number {
  const riskMod = (traits.riskAppetite - 50) / 50; // -1..+1
  const patienceMod = (traits.patience - 50) / 50; // -1..+1

  let bias = 0;
  switch (style) {
    case 'Ofensivo':
      if (tag === 'mentalidade_ofensiva' || tag === 'pressao_alta' || tag === 'ritmo_veloz') {
        bias = scoreDiff <= 0 ? 11 : 4;
      } else if (tag === 'mentalidade_defensiva' || tag === 'linha_baixa' || tag === 'pressao_contencao') {
        bias = scoreDiff > 0 && minute >= 75 ? 1 : -10;
      } else if (tag === 'sub_strategic_attack') {
        bias = scoreDiff <= 0 ? 10 : 4;
      } else if (tag === 'sub_strategic_defend') {
        bias = scoreDiff > 0 && minute >= 75 ? 1 : -8;
      } else if (tag === 'no_action') {
        bias = scoreDiff < 0 ? -4 : scoreDiff === 0 && minute >= 75 ? -3 : 0;
      }
      break;
    case 'Defesa Sólida':
      if (tag === 'mentalidade_defensiva' || tag === 'linha_baixa' || tag === 'pressao_contencao') {
        bias = scoreDiff >= 0 ? 12 : -2;
      } else if (tag === 'mentalidade_ofensiva' || tag === 'pressao_alta') {
        bias = scoreDiff < 0 && minute >= 65 ? 2 : -10;
      } else if (tag === 'sub_strategic_defend') {
        bias = scoreDiff > 0 ? 11 : -4;
      } else if (tag === 'sub_strategic_attack') {
        bias = scoreDiff < 0 && minute >= 65 ? 3 : -7;
      } else if (tag === 'no_action') {
        bias = scoreDiff >= 0 ? 5 : minute >= 75 ? -2 : 0;
      }
      break;
    case 'Posse & Base':
      if (tag === 'passe_curto' || tag === 'ritmo_lento' || tag === 'sub_fresh') {
        bias = 8;
      } else if (tag === 'passe_direto') {
        bias = -8;
      } else if (tag === 'sub_strategic_attack') {
        bias = scoreDiff <= 0 ? 4 : 0;
      } else if (tag === 'sub_strategic_defend') {
        bias = scoreDiff > 0 ? 4 : 0;
      } else if (tag === 'no_action') {
        bias = scoreDiff < 0 && minute >= 65 ? -2 : scoreDiff >= 0 ? 2 : 0;
      }
      break;
    case 'Equilibrado':
      if (tag === 'no_action') {
        bias = scoreDiff < 0 ? (minute >= 70 ? -2 : 0) : 5;
      } else if (tag === 'mentalidade_equilibrada' || tag === 'sub_fresh') {
        bias = 4;
      } else if (tag === 'sub_strategic_attack') {
        bias = scoreDiff < 0 ? 5 : 1;
      } else if (tag === 'sub_strategic_defend') {
        bias = scoreDiff > 0 ? 5 : 1;
      }
      break;
  }

  // Personality modulation (orthogonal to style)
  if (tag === 'no_action') {
    bias += patienceMod * 7 - riskMod * 3;
  } else if (tag === 'mentalidade_ofensiva' || tag === 'pressao_alta' || tag === 'largura_larga') {
    bias += riskMod * 6;
  } else if (tag === 'mentalidade_defensiva' || tag === 'linha_baixa' || tag === 'pressao_contencao') {
    bias -= riskMod * 5;
  } else if (tag === 'sub_strategic_attack') {
    bias += riskMod * 6 - patienceMod * 4;
  } else if (tag === 'sub_strategic_defend') {
    bias += patienceMod * 4 - riskMod * 4;
  } else if (tag === 'formation_change') {
    bias += ((traits.adaptability - 50) / 50) * 7 + riskMod * 3;
  }

  return bias;
}

/**
 * Evaluates the cost of remaining passive (`no_action`) given the current scoreline,
 * remaining match time, competition stakes, coach style, and personality traits.
 */
function computeNoActionScoreTimeAdjustment(
  scoreDiff: number,
  minute: number,
  isKnockout: boolean,
  style: ClubStaffCoach['style'],
  traits: CoachPersonalityTraits,
  hasGameStateDiagnostic: boolean,
): { benefitPenalty: number; opportunityCost: number; urgencyFactor: number } {
  const styleFactor =
    style === 'Ofensivo'
      ? 1.2
      : style === 'Equilibrado'
        ? 1.0
        : style === 'Posse & Base'
          ? 0.92
          : 0.78; // Defesa Sólida
  const riskMod = (traits.riskAppetite - 50) / 50; // -1..+1
  const patienceMod = (traits.patience - 50) / 50; // -1..+1
  const adaptMod = (traits.adaptability - 50) / 50; // -1..+1
  const demandMod = (traits.demandingness - 50) / 50; // -1..+1
  const urgencyFactor = clamp(
    styleFactor + riskMod * 0.16 + adaptMod * 0.08 + demandMod * 0.08 - patienceMod * 0.14,
    0.5,
    1.45,
  );

  // Trailing: urgency rises progressively with deficit and shrinking time remaining
  if (scoreDiff < 0) {
    const deficit = Math.abs(scoreDiff);
    const deficitFactor = clamp(1 + (deficit - 1) * 0.45, 1, 2.2);
    const timeProgress = clamp((minute - 15) / 75, 0, 1);
    const timeCurve = Math.pow(timeProgress, 1.25);
    const rawPenalty = (4 + timeCurve * 28) * deficitFactor;
    // Scale down when `game_state` is already captured in `maxSeverity` to avoid forcing churn
    const diagOverlapScale = hasGameStateDiagnostic ? 0.35 : 1.0;
    const benefitPenalty = clamp(rawPenalty * urgencyFactor * diagOverlapScale, 0, 46);
    const opportunityCost =
      minute >= 40
        ? clamp(((minute - 35) / 55) * (6 + (deficit - 1) * 4), 0, 14) * urgencyFactor
        : 0;
    return { benefitPenalty, opportunityCost, urgencyFactor };
  }

  // Tied late: stronger urgency in knockout matches; mild push to chase a win for proactive coaches
  if (scoreDiff === 0 && minute >= 65) {
    const lateProgress = clamp((minute - 60) / 30, 0, 1);
    if (isKnockout) {
      const rawPenalty = lateProgress * 12;
      const diagOverlapScale = hasGameStateDiagnostic ? 0.35 : 1.0;
      return {
        benefitPenalty: clamp(rawPenalty * urgencyFactor * diagOverlapScale, 0, 18),
        opportunityCost: lateProgress * 4 * urgencyFactor,
        urgencyFactor,
      };
    }
    const winPushFactor = Math.max(0, urgencyFactor - 0.85);
    return {
      benefitPenalty: clamp(lateProgress * 10 * winPushFactor, 0, 8),
      opportunityCost: 0,
      urgencyFactor,
    };
  }

  return { benefitPenalty: 0, opportunityCost: 0, urgencyFactor };
}

function countExecutedActions(
  previousRecords: readonly DeepReadonly<CoachDecisionRecord>[],
  type?: CoachDecision['type'],
): number {
  let count = 0;
  for (const r of previousRecords) {
    if (!r.executed || r.decision.type === 'no_action') continue;
    if (!type || r.decision.type === type) count++;
  }
  return count;
}

function getExecutedFormationChange(
  rec: DeepReadonly<CoachDecisionRecord>,
): FormationKey | null {
  if (!rec.executed) return null;
  if (rec.decision.type === 'formation_change') {
    return rec.decision.newFormation;
  }
  if (rec.decision.type === 'substitution' && rec.decision.newFormation !== undefined) {
    return rec.decision.newFormation;
  }
  return null;
}

function isStructuralFormationDecision(decision: DeepReadonly<CoachDecision>): boolean {
  return (
    decision.type === 'formation_change' ||
    (decision.type === 'substitution' && decision.newFormation !== undefined)
  );
}

function countExecutedFormationChanges(
  previousRecords: readonly DeepReadonly<CoachDecisionRecord>[],
): number {
  let count = 0;
  for (const r of previousRecords) {
    if (getExecutedFormationChange(r) !== null) {
      count++;
    }
  }
  return count;
}

function hasRecentFormationChange(
  previousRecords: readonly DeepReadonly<CoachDecisionRecord>[],
  currentMinute: number,
): boolean {
  for (let i = previousRecords.length - 1; i >= 0; i--) {
    const r = previousRecords[i];
    if (getExecutedFormationChange(r) !== null && currentMinute - r.minute < 30) {
      return true;
    }
  }
  return false;
}

function wasRecentlyProposed(
  previousRecords: readonly DeepReadonly<CoachDecisionRecord>[],
  decision: CoachDecision,
  currentMinute: number,
  patience: number,
): boolean {
  const patienceScale = 0.8 + (patience / 100) * 0.45; // 0.8..1.25
  for (let i = previousRecords.length - 1; i >= 0; i--) {
    const rec = previousRecords[i];

    // Structural formation cooldowns and realized formation history only count executed decisions.
    if (decision.type === 'formation_change') {
      const executedFormation = getExecutedFormationChange(rec);
      if (executedFormation !== null) {
        if (currentMinute - rec.minute < 30) return true;
        if (executedFormation === decision.newFormation) return true;
      }
      continue;
    }
    if (decision.type === 'substitution' && decision.newFormation !== undefined) {
      const executedFormation = getExecutedFormationChange(rec);
      if (executedFormation !== null && currentMinute - rec.minute < 30) {
        return true;
      }
    }
    if (decision.type === 'role_or_position_adjustment') {
      if (
        rec.decision.type === 'role_or_position_adjustment' &&
        rec.decision.playerId === decision.playerId &&
        currentMinute - rec.minute <= 30 * patienceScale
      ) {
        return true;
      }
      continue;
    }
    if (currentMinute - rec.minute > 25 * patienceScale) break;
    if (rec.decision.type !== decision.type) continue;
    if (decision.type === 'tactical_adjustment' && rec.decision.type === 'tactical_adjustment') {
      const sameKeys = Object.keys(decision.changes) as (keyof CoachTacticalAdjustment)[];
      if (
        sameKeys.length > 0 &&
        sameKeys.every(
          (k) =>
            rec.decision.type === 'tactical_adjustment' &&
            rec.decision.changes[k] === decision.changes[k],
        )
      ) {
        return true;
      }
    }
    if (
      decision.type === 'substitution' &&
      rec.decision.type === 'substitution' &&
      rec.decision.outPlayerId === decision.outPlayerId
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluates past executed decisions' observed consequences so high-judgment coaches
 * avoid doubling down on failing patterns and recognize what actually helped.
 */
function computeHistoryConsequenceAdjustment(
  previousRecords: readonly DeepReadonly<CoachDecisionRecord>[],
  decision: CoachDecision,
  normJudgment: number,
): number {
  let adjustment = 0;
  const targetIsStructural = isStructuralFormationDecision(decision);
  for (let i = previousRecords.length - 1; i >= 0; i--) {
    const rec = previousRecords[i];
    if (!rec.executed || !rec.consequences) continue;
    const sameCategory =
      rec.decision.type === decision.type ||
      (targetIsStructural && isStructuralFormationDecision(rec.decision));
    if (!sameCategory) continue;
    const c = rec.consequences;
    const netXgSwing = c.xgForDelta - c.xgAgainstDelta;
    // Positive consequence reinforces similar calm approach; negative warns against repeating type blindly
    if (netXgSwing < -0.25) {
      adjustment -= 6 * normJudgment;
    } else if (netXgSwing > 0.25 && decision.type === 'substitution') {
      adjustment += 3 * normJudgment;
    }
    break;
  }
  return adjustment;
}

export interface FormationStructureProfile {
  key: FormationKey;
  defenders: number;
  midfielders: number;
  attackers: number;
  /** Outfield slots covering the flanks (y <= 20 || y >= 80) */
  wingCover: number;
  /** Vertical span across outfield lines (maxX - minX) */
  lineDepth: number;
  /** Average outfield height along the pitch (x coordinate) */
  avgHeight: number;
  /** Protection ahead of the goal (CBs, backline, holding pivots, compactness, two-bank block) */
  defensiveProtection: number;
  /** Central midfield control and occupation */
  midfieldOccupation: number;
  /** Presence between opponent midfield and defensive lines (x 56..72, y 22..78) */
  betweenLinesPresence: number;
  /** Attacking width and flank threat */
  offensiveWidth: number;
  /** Vertical transition capability (high outlets + strikers + depth) */
  transitionCapability: number;
  /** Derived balanced ratings (computed strictly from slot geometry, no hardcoded formation names) */
  attackRating: number;
  defenseRating: number;
  midfieldRating: number;
}

const AVAILABLE_FORMATIONS: readonly FormationKey[] = [
  '4-3-3',
  '4-2-3-1',
  '3-5-2',
  '4-4-2',
  '5-3-2',
  '4-1-4-1',
];

const FORMATION_PROFILE_CACHE = new Map<FormationKey, FormationStructureProfile>();

/**
 * Derives real structural indicators strictly from `FORMATION_SLOTS` geometry
 * (line coordinates, positions, and depth) with zero hardcoded per-formation biases.
 */
export function describeFormation(key: FormationKey): FormationStructureProfile {
  const cached = FORMATION_PROFILE_CACHE.get(key);
  if (cached) return cached;

  const allSlots = FORMATION_SLOTS[key];
  const slots = allSlots.filter((s) => s.position !== 'GOL');
  let defenders = 0;
  let midfielders = 0;
  let attackers = 0;
  let wingCover = 0;
  let cbs = 0;
  let backline = 0;
  let pivots = 0;
  let deepCentralMids = 0;
  let midBankLine = 0;
  let centralMids = 0;
  let totalMidBand = 0;
  let wideDef = 0;
  let wideAtk = 0;
  let highWingbacks = 0;
  let betweenLines = 0;
  let meiCount = 0;
  let highAttackers = 0;
  let strikers = 0;
  let forwardLine = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let sumX = 0;

  for (const s of slots) {
    if (s.position === 'ZAG' || s.position === 'LD' || s.position === 'LE') defenders++;
    if (s.position === 'VOL' || s.position === 'MC' || s.position === 'MEI') midfielders++;
    if (s.position === 'ATA' || s.position === 'PE' || s.position === 'PD') attackers++;
    if (s.position === 'ZAG') cbs++;
    if (s.position === 'VOL') pivots++;
    if (s.position === 'MEI') meiCount++;
    if (s.position === 'ATA') strikers++;

    if (s.x < minX) minX = s.x;
    if (s.x > maxX) maxX = s.x;
    sumX += s.x;

    if (s.x <= 34) backline++;
    if ((s.position === 'VOL' || s.position === 'MC') && s.x <= 48) deepCentralMids++;
    if (s.x >= 44 && s.x <= 56) midBankLine++;
    if (s.x > 34 && s.x <= 66) {
      totalMidBand++;
      if (s.y >= 24 && s.y <= 76) centralMids++;
    }

    const isWide = s.y <= 20 || s.y >= 80;
    if (isWide) {
      wingCover++;
      if (s.x <= 48) wideDef++;
      else wideAtk++;
    }
    if ((s.position === 'LD' || s.position === 'LE') && s.x >= 40) highWingbacks++;
    if (s.x >= 56 && s.x <= 72 && s.y >= 22 && s.y <= 78) betweenLines++;
    if (s.x >= 72) highAttackers++;
    if (s.x >= 60) forwardLine++;
  }

  const avgHeight = slots.length > 0 ? sumX / slots.length : 45;
  const lineDepth = slots.length > 0 ? maxX - minX : 60;
  const compactness = clamp((50 - avgHeight) / 7, 0, 1);
  const twoBankSolidity =
    backline >= 4 && midBankLine >= 3 ? Math.min(1, (midBankLine - 2) * 0.25) : 0;

  const defensiveProtection =
    (backline - 3) * 0.36 +
    (cbs - 2) * 0.36 +
    pivots * 0.28 +
    Math.max(0, deepCentralMids - pivots) * 0.14 +
    compactness * 0.28 +
    twoBankSolidity * 0.3 +
    (wideDef >= 2 ? 0.1 : 0);

  const midfieldOccupation =
    centralMids * 0.4 +
    Math.max(0, totalMidBand - centralMids) * 0.15 +
    (deepCentralMids >= 2 ? 0.22 : 0) +
    (midBankLine >= 3 ? 0.12 : 0);

  const betweenLinesPresence =
    betweenLines * 0.45 + meiCount * 0.3 + (highAttackers >= 3 ? 0.15 : 0);

  const offensiveWidth = wideAtk * 0.4 + highWingbacks * 0.26 + (wingCover >= 4 ? 0.2 : 0);

  const verticality = clamp((lineDepth - 58) / 8, 0, 1);
  const transitionCapability =
    Math.min(highAttackers, 3) * 0.28 +
    Math.min(strikers, 2) * 0.24 +
    wideAtk * 0.2 +
    (forwardLine >= 3 ? 0.18 : 0) +
    verticality * 0.14;

  const attackRating =
    highAttackers * 0.44 +
    strikers * 0.18 +
    betweenLinesPresence * 0.26 +
    offensiveWidth * 0.28 +
    Math.max(0, (avgHeight - 44) * 0.06);

  const defenseRating =
    defensiveProtection * 0.9 +
    (wingCover >= 4 ? 0.12 : 0) -
    Math.max(0, highAttackers - 2) * 0.22;

  const midfieldRating =
    midfieldOccupation * 0.68 + betweenLinesPresence * 0.22 + (pivots >= 1 ? 0.1 : 0);

  const profile: FormationStructureProfile = {
    key,
    defenders,
    midfielders,
    attackers,
    wingCover,
    lineDepth,
    avgHeight,
    defensiveProtection,
    midfieldOccupation,
    betweenLinesPresence,
    offensiveWidth,
    transitionCapability,
    attackRating,
    defenseRating,
    midfieldRating,
  };
  FORMATION_PROFILE_CACHE.set(key, profile);
  return profile;
}

/**
 * Evaluates a target formation using the exact same globally optimal bitmask DP
 * executed by `matchSimulationEngine.ts` (zero duplication, zero RNG).
 */
export function evaluateFormationCompatibilityDetailed(
  activePlayers: readonly CoachPerceivedPlayer[],
  formation: FormationKey,
): FormationAssignmentEvaluation {
  const eligible = activePlayers.filter((p) => !p.incapacitated);
  return evaluateFormationAssignment(
    eligible.map((p) => ({
      id: p.playerId,
      position: p.naturalPosition,
      secondaryPositions: p.secondaryPositions,
      positionFamiliarity: p.positionFamiliarity,
      overall: p.overall,
      slotIndex: p.slotIndex,
      slotPos: p.matchPosition,
      role: p.assignedRole,
    })),
    formation,
  );
}

function getCachedFormationAssignmentFromCandidates(
  candidates: readonly {
    id: string;
    position: Position;
    secondaryPositions?: readonly Position[];
    positionFamiliarity?: Partial<Record<Position, number>>;
    overall?: number;
    slotIndex: number;
    slotPos: Position;
    role: PlayerRole;
  }[],
  formation: FormationKey,
  cache?: Map<string, FormationAssignmentEvaluation>,
): FormationAssignmentEvaluation {
  if (!cache) {
    return evaluateFormationAssignment(candidates, formation);
  }
  let key = formation;
  for (let i = 0; i < candidates.length; i++) {
    const p = candidates[i];
    key += `|${p.id}:${p.slotIndex}:${p.slotPos}:${p.role}:${p.position}:${p.overall ?? ''}`;
  }
  const hit = cache.get(key);
  if (hit) return hit;
  const computed = evaluateFormationAssignment(candidates, formation);
  cache.set(key, computed);
  return computed;
}

function getCachedFormationCompatibilityDetailed(
  activePlayers: readonly CoachPerceivedPlayer[],
  formation: FormationKey,
  cache?: Map<string, FormationAssignmentEvaluation>,
): FormationAssignmentEvaluation {
  if (!cache) {
    return evaluateFormationCompatibilityDetailed(activePlayers, formation);
  }
  let key = formation;
  for (let i = 0; i < activePlayers.length; i++) {
    const p = activePlayers[i];
    if (p.incapacitated) continue;
    key += `|${p.playerId}:${p.slotIndex}:${p.matchPosition}:${p.assignedRole}:${p.naturalPosition}:${p.overall}`;
  }
  const hit = cache.get(key);
  if (hit) return hit;
  const computed = evaluateFormationCompatibilityDetailed(activePlayers, formation);
  cache.set(key, computed);
  return computed;
}

export function estimateFormationCompatibility(
  activePlayers: readonly CoachPerceivedPlayer[],
  formation: FormationKey,
): number {
  return evaluateFormationCompatibilityDetailed(activePlayers, formation).averageFit;
}

const PRE_MATCH_SUB_REC_POINTS: Record<PreMatchMedicalRecommendation, number> = {
  liberado: 0,
  observar: 0,
  restringir_carga: 22,
  preservar: 38,
  avaliacao_dm: 44,
  tratamento_dm: 48,
};

const PRE_MATCH_MED_CONF_MULT: Record<PreMatchMedicalConfidence, number> = {
  baixa: 0.45,
  media: 0.72,
  alta: 1.0,
};

const PRE_MATCH_COACH_CONF_MULT: Record<PreMatchMedicalConfidence, number> = {
  baixa: 0.65,
  media: 0.85,
  alta: 1.0,
};

function computePreMatchMedicalSubCaution(
  advisory: PreMatchMedicalAdvisory | undefined,
  traits: CoachPersonalityTraits,
  isKnockout: boolean,
  scoreDiff: number,
  minute: number,
  playerMinutesPlayed: number = minute,
): { severity: number; confidence: number; hasPreventiveSignal: boolean } {
  if (!advisory) {
    return { severity: 0, confidence: 0, hasPreventiveSignal: false };
  }
  const medicalWeight = 0.25 + (traits.adaptability / 100) * 0.45;
  const coachWeight = 1 - medicalWeight;
  const medPts =
    PRE_MATCH_SUB_REC_POINTS[advisory.medicalRecommendation] *
    PRE_MATCH_MED_CONF_MULT[advisory.medicalConfidence];
  const coachPts =
    PRE_MATCH_SUB_REC_POINTS[advisory.coachRecommendation] *
    PRE_MATCH_COACH_CONF_MULT[advisory.coachConfidence];

  const rawPts = coachWeight * coachPts + medicalWeight * medPts;
  const mildBonus =
    advisory.confirmedMildInjurySeverity === 'monitoring'
      ? 14
      : advisory.confirmedMildInjurySeverity === 'discomfort'
        ? 8
        : 0;

  // Etapa 7.5 / 7.9: Progressive post-injury return-to-play minutes guideline (advisory, never a veto).
  // Rises proportionally as minutesPlayed approaches and exceeds recommendedMaxMinutes.
  let rtpBonus = 0;
  const rtp = advisory.returnToPlay;
  if (rtp) {
    const baseCaution =
      rtp.cautionLevel === 'alta' ? 38 : rtp.cautionLevel === 'moderada' ? 28 : 18;
    const diffToLimit = playerMinutesPlayed - rtp.recommendedMaxMinutes;
    if (diffToLimit >= 0) {
      rtpBonus = baseCaution + Math.min(28, diffToLimit * 1.4);
    } else if (diffToLimit >= -10) {
      rtpBonus = baseCaution * (0.5 + ((10 + diffToLimit) / 10) * 0.5);
    } else if (playerMinutesPlayed >= 30 && rtp.phase === 'recondicionamento_inicial') {
      rtpBonus = baseCaution * 0.3;
    }
  }

  if (rawPts <= 0 && mildBonus <= 0 && rtpBonus <= 0) {
    return { severity: 0, confidence: 0, hasPreventiveSignal: false };
  }

  const riskToleranceFactor = 1.35 - (traits.riskAppetite / 100) * 0.9;
  const demandingnessFactor = 1.12 - (traits.demandingness / 100) * 0.22;
  const stakesFactor = isKnockout
    ? 0.52
    : scoreDiff < 0
      ? 0.62
      : scoreDiff === 0
        ? 0.88
        : scoreDiff >= 2
          ? 1.25
          : 1.05;
  const minuteFactor = rtpBonus > 0 ? Math.max(minute >= 55 ? 1.12 : minute >= 45 ? 0.96 : 0.78, 0.92) : minute >= 55 ? 1.12 : minute >= 45 ? 0.96 : 0.78;

  const severity = clamp(
    ((rawPts + rtpBonus) * riskToleranceFactor * demandingnessFactor + mildBonus) *
      stakesFactor *
      minuteFactor,
    0,
    86,
  );
  const blendedConf =
    coachWeight * PRE_MATCH_COACH_CONF_MULT[advisory.coachConfidence] +
    medicalWeight * PRE_MATCH_MED_CONF_MULT[advisory.medicalConfidence];

  return {
    severity,
    confidence: round2(clamp(0.45 + blendedConf * 0.42, 0.42, 0.88)),
    hasPreventiveSignal: severity >= 24,
  };
}

function getPreMatchBenchCautionPenalty(
  advisory: PreMatchMedicalAdvisory | undefined,
): number {
  if (!advisory) return 0;
  const medPts =
    PRE_MATCH_SUB_REC_POINTS[advisory.medicalRecommendation] *
    PRE_MATCH_MED_CONF_MULT[advisory.medicalConfidence];
  const coachPts =
    PRE_MATCH_SUB_REC_POINTS[advisory.coachRecommendation] *
    PRE_MATCH_COACH_CONF_MULT[advisory.coachConfidence];
  const rtpPenalty = advisory.returnToPlay
    ? advisory.returnToPlay.phase === 'recondicionamento_inicial'
      ? 2.4
      : advisory.returnToPlay.phase === 'recondicionamento_progressivo'
        ? 1.2
        : 0.4
    : 0;
  return clamp(((medPts + coachPts) / 2) * 0.14 + rtpPenalty, 0, 7.0);
}

function findBestBenchReplacement(
  outPlayer: CoachPerceivedPlayer,
  bench: readonly DeepReadonly<CoachPlayerSnapshot>[],
  preferYouthOrFresh: boolean,
): { player: DeepReadonly<CoachPlayerSnapshot>; fit: number } | null {
  const compatible = bench
    .map((cand) => ({
      player: cand,
      fit: getPlayerFitForPosition(cand, outPlayer.matchPosition),
    }))
    .filter((entry) => entry.fit > 0);
  if (compatible.length === 0) return null;

  let best = compatible[0];
  let bestScore = -1;

  for (const entry of compatible) {
    const fitnessBonus = entry.player.fitness / 100;
    const preMatchCaution = getPreMatchBenchCautionPenalty(entry.player.preMatchMedicalAdvisory);
    const score =
      entry.player.overall * entry.fit * (0.8 + fitnessBonus * 0.2) +
      (preferYouthOrFresh && entry.player.fitness >= 92 ? 2.5 : 0) -
      preMatchCaution;
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }

  return best;
}

interface PlayingProfileTraits {
  attack: number;
  defense: number;
  creation: number;
  boxPresence: number;
}

const DEFAULT_PROFILE_TRAITS: PlayingProfileTraits = {
  attack: 5,
  defense: 5,
  creation: 5,
  boxPresence: 4,
};

const PLAYING_PROFILE_TRAITS: Record<PlayingProfile, PlayingProfileTraits> = {
  'Goleiro Líbero': { attack: 1, defense: 7, creation: 3, boxPresence: 0 },
  'Goleiro Clássico': { attack: 0, defense: 8, creation: 1, boxPresence: 0 },
  'Zagueiro Destruidor': { attack: 1, defense: 9, creation: 1, boxPresence: 2 },
  'Zagueiro Construtor': { attack: 3, defense: 7, creation: 6, boxPresence: 1 },
  'Zagueiro de Antecipação': { attack: 2, defense: 8, creation: 3, boxPresence: 1 },
  'Lateral Ofensivo': { attack: 8, defense: 4, creation: 7, boxPresence: 3 },
  'Lateral Defensivo': { attack: 3, defense: 8, creation: 3, boxPresence: 1 },
  'Volante Marcador': { attack: 2, defense: 9, creation: 2, boxPresence: 1 },
  'Volante Construtor': { attack: 5, defense: 6, creation: 7, boxPresence: 2 },
  'Box-to-Box': { attack: 6, defense: 6, creation: 5, boxPresence: 4 },
  Armador: { attack: 7, defense: 3, creation: 10, boxPresence: 3 },
  'Ponta Driblador': { attack: 8, defense: 2, creation: 8, boxPresence: 4 },
  'Ponta Velocista': { attack: 9, defense: 3, creation: 5, boxPresence: 6 },
  'Centroavante de Referência': { attack: 8, defense: 2, creation: 3, boxPresence: 10 },
  'Atacante Móvel': { attack: 8, defense: 3, creation: 7, boxPresence: 6 },
  Finalizador: { attack: 9, defense: 1, creation: 3, boxPresence: 10 },
};

function getPlayingProfileTraits(profile?: PlayingProfile): PlayingProfileTraits {
  if (!profile) return DEFAULT_PROFILE_TRAITS;
  return PLAYING_PROFILE_TRAITS[profile] ?? DEFAULT_PROFILE_TRAITS;
}

type StrategicSubMode = 'chase_goal' | 'break_tie' | 'protect_lead';

interface StrategicSubContext {
  mode: StrategicSubMode;
  urgency: number;
  needsCreation: boolean;
  needsBoxPresence: boolean;
  isDefensive: boolean;
}

function evaluateStrategicSubContext(
  scoreDiff: number,
  minute: number,
  isKnockout: boolean,
  style: ClubStaffCoach['style'],
  traits: CoachPersonalityTraits,
  diagMap: Map<CoachDiagnosticType, DeepReadonly<CoachDiagnostic>>,
): StrategicSubContext | null {
  const riskMod = (traits.riskAppetite - 50) / 50; // -1..+1
  const patienceMod = (traits.patience - 50) / 50; // -1..+1
  const adaptMod = (traits.adaptability - 50) / 50; // -1..+1
  const demandMod = (traits.demandingness - 50) / 50; // -1..+1
  const proactivity = clamp(
    1.0 + riskMod * 0.22 + adaptMod * 0.14 + demandMod * 0.10 - patienceMod * 0.24,
    0.45,
    1.55,
  );

  const lowCreationSev = diagMap.get('low_chance_creation')?.severity ?? 0;
  const atkIneffSev = diagMap.get('attacking_inefficiency')?.severity ?? 0;
  const midCtrlSev = diagMap.get('midfield_control')?.severity ?? 0;
  const defPressSev = diagMap.get('defensive_pressure')?.severity ?? 0;
  const hasCreationOrMidNeed =
    lowCreationSev >= 45 || atkIneffSev >= 48 || midCtrlSev >= 48;

  if (scoreDiff < 0 && minute >= 50) {
    const deficit = Math.abs(scoreDiff);
    const timeProg = clamp((minute - 48) / 38, 0.05, 1.0);
    const styleMult =
      style === 'Ofensivo'
        ? 1.22
        : style === 'Equilibrado'
          ? 1.0
          : style === 'Posse & Base'
            ? 0.96
            : 0.80;
    const deficitBoost = clamp(1 + (deficit - 1) * 0.38, 1.0, 1.75);
    const urgency = clamp((16 + timeProg * 30) * deficitBoost * styleMult * proactivity, 0, 74);
    return {
      mode: 'chase_goal',
      urgency,
      needsCreation: lowCreationSev >= 35 || midCtrlSev >= 40 || deficit === 1,
      needsBoxPresence: atkIneffSev >= 35 || minute >= 72 || deficit >= 2,
      isDefensive: false,
    };
  }

  if (scoreDiff === 0) {
    if (isKnockout && minute >= 62) {
      const timeProg = clamp((minute - 60) / 28, 0.08, 1.0);
      const styleMult =
        style === 'Ofensivo'
          ? 1.18
          : style === 'Equilibrado'
            ? 1.0
            : style === 'Posse & Base'
              ? 0.98
              : 0.82;
      const urgency = clamp((20 + timeProg * 30) * styleMult * proactivity, 0, 62);
      return {
        mode: 'break_tie',
        urgency,
        needsCreation: true,
        needsBoxPresence: minute >= 75 || atkIneffSev >= 35,
        isDefensive: false,
      };
    }
    if (!isKnockout && minute >= 68 && hasCreationOrMidNeed) {
      const timeProg = clamp((minute - 66) / 22, 0.08, 1.0);
      const styleMult =
        style === 'Ofensivo'
          ? 1.12
          : style === 'Equilibrado'
            ? 0.92
            : style === 'Posse & Base'
              ? 0.95
              : 0.72;
      const evBoost = clamp(
        (Math.max(lowCreationSev, atkIneffSev, midCtrlSev) - 42) / 40,
        0.1,
        1.0,
      );
      const urgency = clamp((10 + timeProg * 14 + evBoost * 12) * styleMult * proactivity, 0, 44);
      return {
        mode: 'break_tie',
        urgency,
        needsCreation: lowCreationSev >= 45 || midCtrlSev >= 48,
        needsBoxPresence: atkIneffSev >= 48,
        isDefensive: false,
      };
    }
    return null;
  }

  if (
    scoreDiff > 0 &&
    minute >= 62 &&
    (defPressSev >= 42 || midCtrlSev >= 45 || (scoreDiff === 1 && minute >= 70))
  ) {
    const timeProg = clamp((minute - 60) / 28, 0.08, 1.0);
    const styleMult =
      style === 'Defesa Sólida'
        ? 1.28
        : style === 'Equilibrado'
          ? 1.0
          : style === 'Posse & Base'
            ? 0.92
            : 0.72;
    const leadFactor = scoreDiff === 1 ? 1.0 : 0.62;
    const peakPressure = Math.max(defPressSev, midCtrlSev);
    const pressureFactor = peakPressure >= 42 ? clamp(peakPressure / 70, 0.65, 1.35) : 0.62;
    const defensiveMod = clamp(0.85 + -riskMod * 0.22 + patienceMod * 0.10, 0.55, 1.35);
    const urgency = clamp(
      (11 + timeProg * 18) * leadFactor * pressureFactor * styleMult * defensiveMod,
      0,
      50,
    );
    return {
      mode: 'protect_lead',
      urgency,
      needsCreation: false,
      needsBoxPresence: false,
      isDefensive: true,
    };
  }

  return null;
}

function computeProfileSuitability(
  profile: PlayingProfile | undefined,
  ctx: StrategicSubContext,
): number {
  const t = getPlayingProfileTraits(profile);
  if (ctx.mode === 'protect_lead') {
    return t.defense * 1.15 + t.creation * 0.12 - t.attack * 0.18;
  }
  const atkWeight = ctx.mode === 'chase_goal' ? 0.85 : 0.70;
  const creWeight = ctx.needsCreation ? 0.65 : 0.30;
  const boxWeight = ctx.needsBoxPresence ? 0.55 : 0.20;
  const defPenalty = ctx.mode === 'chase_goal' ? 0.22 : 0.12;
  return t.attack * atkWeight + t.creation * creWeight + t.boxPresence * boxWeight - t.defense * defPenalty;
}

interface StrategicReplacementResult {
  player: DeepReadonly<CoachPlayerSnapshot>;
  fit: number;
  profileGain: number;
  qualityDelta: number;
  freshnessGain: number;
  rankScore: number;
}

function findStrategicBenchReplacement(
  outPlayer: CoachPerceivedPlayer,
  bench: readonly DeepReadonly<CoachPlayerSnapshot>[],
  ctx: StrategicSubContext,
): StrategicReplacementResult | null {
  const outSuitability = computeProfileSuitability(outPlayer.playingProfile, ctx);
  const effOut =
    outPlayer.overall *
    outPlayer.positionalCompatibility *
    fitnessEffectivenessFactor(outPlayer.perceivedFitness);

  let best: StrategicReplacementResult | null = null;

  for (const cand of bench) {
    if (cand.availableForSubstitution === false || cand.injured) continue;
    const fit = getPlayerFitForPosition(cand, outPlayer.matchPosition);
    // Stage 1 strategic subs require true positional compatibility (natural or high familiarity),
    // avoiding cross-position improvisations like replacing a healthy CB with a DM.
    if (fit < 0.95) continue;

    const inSuitability = computeProfileSuitability(cand.playingProfile, ctx);
    const profileGain = inSuitability - outSuitability;
    // Must provide a concrete tactical/profile advantage to justify a strategic swap
    if (profileGain < 1.2) continue;

    const effIn = cand.overall * fit * fitnessEffectivenessFactor(cand.fitness);
    const qualityDelta = effIn - effOut;
    if (qualityDelta < -12) continue;

    const freshnessGain = Math.max(0, cand.fitness - outPlayer.perceivedFitness);
    const distinctProfileBonus =
      cand.playingProfile && outPlayer.playingProfile && cand.playingProfile !== outPlayer.playingProfile
        ? 2.5
        : 0;
    const rankScore =
      profileGain * 4.2 + qualityDelta * 1.15 + distinctProfileBonus + freshnessGain * 0.15;

    if (!best || rankScore > best.rankScore) {
      best = {
        player: cand,
        fit,
        profileGain,
        qualityDelta,
        freshnessGain,
        rankScore,
      };
    }
  }

  return best;
}

function getPositionAttackLevel(pos: Position): number {
  switch (pos) {
    case 'GOL':
      return 0;
    case 'ZAG':
      return 1;
    case 'LE':
    case 'LD':
      return 1.5;
    case 'VOL':
      return 2;
    case 'MC':
      return 3;
    case 'MEI':
      return 3.8;
    case 'PE':
    case 'PD':
      return 4.2;
    case 'ATA':
      return 5;
  }
}

function countFormationLineCounts(formation: FormationKey): {
  cbs: number;
  holders: number; // ZAG + VOL
  strikersAndMidsAtk: number; // ATA + MEI
  attackers: number; // PE + PD + ATA
} {
  const slots = FORMATION_SLOTS[formation];
  let cbs = 0;
  let holders = 0;
  let strikersAndMidsAtk = 0;
  let attackers = 0;
  for (const s of slots) {
    if (s.position === 'ZAG') {
      cbs++;
      holders++;
    } else if (s.position === 'VOL') {
      holders++;
    } else if (s.position === 'ATA') {
      strikersAndMidsAtk++;
      attackers++;
    } else if (s.position === 'MEI') {
      strikersAndMidsAtk++;
    } else if (s.position === 'PE' || s.position === 'PD') {
      attackers++;
    }
  }
  return { cbs, holders, strikersAndMidsAtk, attackers };
}

interface ReorganizingSubCandidate {
  outPlayer: CoachPerceivedPlayer;
  inPlayer: DeepReadonly<CoachPlayerSnapshot>;
  targetFormation: FormationKey;
  slotAssignments: Array<{ slotIndex: number; playerId: string; role?: PlayerRole }>;
  inSlotIndex: number;
  inPosition: Position;
  inRole: PlayerRole;
  inFitFactor: number;
  shuffledCount: number;
  profileGain: number;
  structuralGain: number;
  qualityDelta: number;
  averageFit: number;
  qualityWeightedFit: number;
  expectedBenefit: number;
  disruptionCost: number;
  netEstimate: number;
}

function findBestReorganizingStrategicSub(params: {
  obs: CoachPerceivedObservation;
  activeOutfield: readonly CoachPerceivedPlayer[];
  addedOutIds: ReadonlySet<string>;
  strategicCtx: StrategicSubContext;
  previousRecords: readonly DeepReadonly<CoachDecisionRecord>[];
  decisionId: string;
  minute: number;
  patience: number;
  normJudgment: number;
  formationChangesUsed: number;
  recentFormationLock: boolean;
  tacticalTransitionInProgress: boolean;
  formationEvalCache?: Map<string, FormationAssignmentEvaluation>;
}): ReorganizingSubCandidate | null {
  const {
    obs,
    activeOutfield,
    addedOutIds,
    strategicCtx,
    previousRecords,
    decisionId,
    minute,
    patience,
    normJudgment,
    formationChangesUsed,
    recentFormationLock,
    tacticalTransitionInProgress,
    formationEvalCache,
  } = params;

  // Stage 2 reorganization triggers selectively based on match context (never automatic)
  const allowTiming =
    strategicCtx.mode === 'chase_goal'
      ? minute >= 55
      : strategicCtx.mode === 'break_tie'
        ? obs.isKnockout && minute >= 70
        : strategicCtx.mode === 'protect_lead'
          ? minute >= 66
          : false;
  if (!allowTiming) return null;

  const availableBench = obs.benchPlayers.filter(
    (b) => b.availableForSubstitution !== false && !b.injured && b.naturalPosition !== 'GOL',
  );
  if (availableBench.length === 0) return null;

  const currentFormation = obs.formation;
  const currentProfile = describeFormation(currentFormation);
  const currentCounts = countFormationLineCounts(currentFormation);
  const canChangeFormation = formationChangesUsed < 2 && !recentFormationLock;
  const candidateFormations: FormationKey[] = [currentFormation];
  if (canChangeFormation) {
    for (const f of AVAILABLE_FORMATIONS) {
      if (f === currentFormation) continue;
      const tp = describeFormation(f);
      const tc = countFormationLineCounts(f);
      if (strategicCtx.isDefensive) {
        const moreDef =
          tp.defenseRating > currentProfile.defenseRating + 0.12 ||
          tc.holders > currentCounts.holders;
        if (
          moreDef &&
          tc.attackers <= currentCounts.attackers &&
          tp.attackRating < currentProfile.attackRating
        ) {
          candidateFormations.push(f);
        }
      } else {
        const moreAtk =
          tp.attackRating > currentProfile.attackRating + 0.12 ||
          tc.strikersAndMidsAtk > currentCounts.strikersAndMidsAtk;
        if (moreAtk && tc.cbs <= currentCounts.cbs) {
          candidateFormations.push(f);
        }
      }
    }
  }

  const keyFactor = strategicCtx.isDefensive ? 1.35 : obs.scoreDiff === 0 ? 1.1 : 0.85;
  const pureEvalPlayers = obs.onPitchPlayers
    .filter((p) => !p.incapacitated)
    .map((p) => ({
      id: p.playerId,
      position: p.naturalPosition,
      secondaryPositions: p.secondaryPositions,
      positionFamiliarity: p.positionFamiliarity,
      overall: p.overall,
      slotIndex: p.slotIndex,
      slotPos: p.matchPosition,
      role: p.assignedRole,
    }));
  const popcountMask = (mask: number): number => {
    let v = mask;
    let c = 0;
    while (v !== 0) {
      v &= v - 1;
      c++;
    }
    return c;
  };
  const computeValidSlotMask = (
    player: {
      position: Position;
      secondaryPositions?: readonly Position[];
      positionFamiliarity?: Partial<Record<Position, number>>;
    },
    targetSlots: typeof FORMATION_SLOTS[FormationKey],
  ): number => {
    const isGk = player.position === 'GOL';
    let mask = 0;
    for (let si = 0; si < targetSlots.length; si++) {
      const slotPos = targetSlots[si].position;
      if (isGk !== (slotPos === 'GOL')) continue;
      const fit = evaluatePositionalFit(player, slotPos);
      if (fit.allowedForVoluntarySub && fit.fitFactor >= 0.84) {
        mask |= 1 << si;
      }
    }
    return mask;
  };

  interface FormationFeasibilityMeta {
    formation: FormationKey;
    targetSlots: typeof FORMATION_SLOTS[FormationKey];
    validMaskById: Map<string, number>;
    invalidCount: number;
    singleInvalidId: string | null;
    allActiveUnionMask: number;
  }
  const activeCount = pureEvalPlayers.length;
  const feasibleFormations: FormationFeasibilityMeta[] = [];
  for (const f of candidateFormations) {
    const targetSlots = FORMATION_SLOTS[f];
    const validMaskById = new Map<string, number>();
    let invalidCount = 0;
    let singleInvalidId: string | null = null;
    let allActiveUnionMask = 0;
    for (let i = 0; i < activeCount; i++) {
      const p = pureEvalPlayers[i];
      const mask = computeValidSlotMask(p, targetSlots);
      validMaskById.set(p.id, mask);
      if (mask === 0) {
        invalidCount++;
        singleInvalidId = p.id;
      } else {
        allActiveUnionMask |= mask;
      }
    }
    // At most one active player can leave; >=2 players with zero valid slots is always impossible.
    if (invalidCount >= 2) continue;
    for (let i = 0; i < availableBench.length; i++) {
      const b = availableBench[i];
      const mask = computeValidSlotMask(
        {
          position: b.naturalPosition,
          secondaryPositions: b.secondaryPositions,
          positionFamiliarity: b.positionFamiliarity,
        },
        targetSlots,
      );
      validMaskById.set(b.playerId, mask);
    }
    feasibleFormations.push({
      formation: f,
      targetSlots,
      validMaskById,
      invalidCount,
      singleInvalidId,
      allActiveUnionMask,
    });
  }
  if (feasibleFormations.length === 0) return null;

  const pureEvalCache = new Map<FormationKey, ReturnType<typeof evaluateFormationAssignment>>();
  let best: ReorganizingSubCandidate | null = null;

  for (const outPlayer of activeOutfield) {
    if (addedOutIds.has(outPlayer.playerId)) continue;
    const outLine = getPositionAttackLevel(outPlayer.matchPosition);
    const outSuit = computeProfileSuitability(outPlayer.playingProfile, strategicCtx);
    const effOut =
      outPlayer.overall *
      outPlayer.positionalCompatibility *
      fitnessEffectivenessFactor(outPlayer.perceivedFitness);

    // Pre-check anti-repeat once per outgoing player
    const probeSub: CoachDecision = {
      type: 'substitution',
      decisionId,
      outPlayerId: outPlayer.playerId,
      inPlayerId: availableBench[0].playerId,
      reason: '',
      confidence: 0.5,
    };
    if (wasRecentlyProposed(previousRecords, probeSub, minute, patience)) continue;

    for (const inPlayer of availableBench) {
      const inLine = getPositionAttackLevel(inPlayer.naturalPosition);
      const lineShift = strategicCtx.isDefensive ? outLine - inLine : inLine - outLine;
      // Require a genuine cross-line / structural shift (same-line swaps belong to Stage 1)
      if (lineShift < 1.0) continue;

      const effectiveLineShift = Math.min(lineShift, 2.0);
      const inSuit = computeProfileSuitability(inPlayer.playingProfile, strategicCtx);
      const profileGain = inSuit - outSuit + effectiveLineShift * 1.1;
      if (profileGain < 2.2) continue;

      // Exact upper bound: evaluatePositionalFit never exceeds fitFactor = 1.0
      const inFitEff = fitnessEffectivenessFactor(inPlayer.fitness);
      if (inPlayer.overall * inFitEff - effOut < -10) continue;

      let postSubPlayers: typeof pureEvalPlayers | null = null;
      let postSubById: Map<string, (typeof pureEvalPlayers)[number]> | null = null;

      for (const fMeta of feasibleFormations) {
        const { formation: targetFormation, targetSlots, validMaskById } = fMeta;
        if (fMeta.invalidCount === 1 && outPlayer.playerId !== fMeta.singleInvalidId) continue;
        const inValidMask = validMaskById.get(inPlayer.playerId) ?? 0;
        if (inValidMask === 0) continue;

        // Necessary feasibility check: union of valid slots across post-sub players must cover activeCount
        if (popcountMask(fMeta.allActiveUnionMask | inValidMask) < activeCount) continue;

        if (!postSubPlayers) {
          postSubPlayers = [];
          postSubById = new Map();
          for (let i = 0; i < activeCount; i++) {
            const p = pureEvalPlayers[i];
            if (p.id === outPlayer.playerId) continue;
            postSubPlayers.push(p);
            postSubById.set(p.id, p);
          }
          const inEntry = {
            id: inPlayer.playerId,
            position: inPlayer.naturalPosition,
            secondaryPositions: inPlayer.secondaryPositions,
            positionFamiliarity: inPlayer.positionFamiliarity,
            overall: inPlayer.overall,
            slotIndex: outPlayer.slotIndex,
            slotPos: outPlayer.matchPosition,
            role: outPlayer.assignedRole,
          };
          postSubPlayers.push(inEntry);
          postSubById.set(inEntry.id, inEntry);
        }

        const isFormationShift = targetFormation !== currentFormation;
        const evalRes = getCachedFormationAssignmentFromCandidates(
          postSubPlayers,
          targetFormation,
          formationEvalCache,
        );
        if (evalRes.assignments.length !== postSubPlayers.length) continue;

        const inAssign = evalRes.assignments.find((a) => a.playerId === inPlayer.playerId);
        if (!inAssign) continue;
        if ((inValidMask & (1 << inAssign.slotIndex)) === 0) continue;
        const inTargetPos = targetSlots[inAssign.slotIndex].position;
        const inFitFactor = inAssign.fitFactor;

        // Validate every player stays compatible with no GK <-> outfield conversion
        let validAll = true;
        let shuffledCount = 0;
        for (const a of evalRes.assignments) {
          const pValidMask = validMaskById.get(a.playerId) ?? 0;
          if ((pValidMask & (1 << a.slotIndex)) === 0) {
            validAll = false;
            break;
          }
          const pMeta = postSubById!.get(a.playerId)!;
          const slotPos = targetSlots[a.slotIndex].position;
          if (a.playerId !== inPlayer.playerId && pMeta.slotPos !== slotPos) {
            shuffledCount++;
          }
        }
        if (!validAll) continue;
        if (evalRes.averageFit < 0.82 || evalRes.qualityWeightedFit < 0.82) continue;

        // Must actually reorganize either formation or at least one staying player
        if (!isFormationShift && shuffledCount === 0) continue;

        const effIn = inPlayer.overall * inFitFactor * inFitEff;
        const qualityDelta = effIn - effOut;
        if (qualityDelta < -10) continue;
        const inFitCheck = { fitFactor: inFitFactor };

        const tp = describeFormation(targetFormation);
        const structuralGain = isFormationShift
          ? strategicCtx.isDefensive
            ? (tp.defenseRating - currentProfile.defenseRating) * 1.15
            : (tp.attackRating - currentProfile.attackRating) * 1.0 + effectiveLineShift * 0.14
          : effectiveLineShift * 0.08;

        let pureEval = isFormationShift ? pureEvalCache.get(targetFormation) ?? null : null;
        if (isFormationShift && !pureEval) {
          pureEval = getCachedFormationCompatibilityDetailed(
            obs.onPitchPlayers,
            targetFormation,
            formationEvalCache,
          );
          pureEvalCache.set(targetFormation, pureEval);
        }
        const pureHasImprovised = pureEval
          ? pureEval.assignments.some((a) => a.fitFactor < 0.84)
          : false;
        const fitAdvantageOverPureShape = pureEval
          ? Math.max(0, evalRes.qualityWeightedFit - pureEval.qualityWeightedFit) * 120 +
            (pureHasImprovised ? 8 : 0)
          : 0;

        const freshnessGain = Math.max(0, inPlayer.fitness - outPlayer.perceivedFitness);
        const lowImpactBonus =
          outPlayer.perceivedFormScore < 6.4 ? (6.4 - outPlayer.perceivedFormScore) * 6 : 0;

        const expectedBenefit =
          strategicCtx.urgency * 0.72 +
          profileGain * 2.1 +
          structuralGain * 9.5 +
          (evalRes.qualityWeightedFit - 0.85) * 24 +
          fitAdvantageOverPureShape +
          qualityDelta * 0.95 +
          freshnessGain * 0.16 +
          lowImpactBonus;

        const qualityDropPenalty =
          qualityDelta < -2 ? Math.abs(qualityDelta) * (1.25 + normJudgment * 1.45) : 0;
        const goalPenalty =
          outPlayer.goals > 0
            ? (14 + Math.min(outPlayer.goals, 2) * 4) * keyFactor * (0.65 + normJudgment * 0.35)
            : 0;
        const assistPenalty =
          outPlayer.assists > 0 ? 10 * keyFactor * (0.65 + normJudgment * 0.35) : 0;
        const highFormPenalty =
          outPlayer.perceivedFormScore >= 7.1
            ? (outPlayer.perceivedFormScore - 6.8) * 18 * keyFactor
            : 0;
        const settlingPenalty = tacticalTransitionInProgress ? 10 : 0;
        const fitPenalty =
          evalRes.qualityWeightedFit < 0.90 ? (0.90 - evalRes.qualityWeightedFit) * 85 : 0;
        // Prefer removing a holding midfielder/winger over disrupting the center-back pairing before the final stretch
        const cbBreakPenalty =
          !strategicCtx.isDefensive && outPlayer.matchPosition === 'ZAG' && minute < 82 ? 8 : 0;
        // Heavy multi-player reshuffling inside the SAME formation carries extra coordination risk
        const shuffleCostPerPlayer = isFormationShift ? 2.1 : 3.6;

        const disruptionCost =
          12 +
          shuffledCount * shuffleCostPerPlayer +
          (isFormationShift ? 10 : 0) +
          cbBreakPenalty +
          qualityDropPenalty +
          goalPenalty +
          assistPenalty +
          highFormPenalty +
          settlingPenalty +
          fitPenalty;

        const netEstimate = expectedBenefit - disruptionCost;
        const isBetter =
          !best ||
          netEstimate > best.netEstimate + 1e-9 ||
          (Math.abs(netEstimate - best.netEstimate) <= 1e-9 &&
            (targetFormation < best.targetFormation ||
              (targetFormation === best.targetFormation &&
                (outPlayer.playerId < best.outPlayer.playerId ||
                  (outPlayer.playerId === best.outPlayer.playerId &&
                    inPlayer.playerId < best.inPlayer.playerId)))));

        if (isBetter) {
          best = {
            outPlayer,
            inPlayer,
            targetFormation,
            slotAssignments: evalRes.assignments.map((a) => ({
              slotIndex: a.slotIndex,
              playerId: a.playerId,
              role: a.role,
            })),
            inSlotIndex: inAssign.slotIndex,
            inPosition: inTargetPos,
            inRole: inAssign.role,
            inFitFactor: inFitCheck.fitFactor,
            shuffledCount,
            profileGain,
            structuralGain,
            qualityDelta,
            averageFit: evalRes.averageFit,
            qualityWeightedFit: evalRes.qualityWeightedFit,
            expectedBenefit,
            disruptionCost,
            netEstimate,
          };
        }
      }
    }
  }

  return best;
}

/**
 * STAGE 3 & 4: EVALUATION OF ALTERNATIVES & CHOICE
 * Uses a common utility currency:
 *   netUtility = expectedBenefit - disruptionCost - opportunityCost + styleAlignment + historyAdjustment
 * Judgment affects the coach's ability to accurately evaluate trade-offs (starter vs bench gap,
 * disruption cost, opportunity cost, past decision consequences), with only modest residual noise.
 */
function evaluateAndSelectDecision(
  obs: CoachPerceivedObservation,
  meta: { fixtureId: string; ownSide: 'home' | 'away'; evaluationIndex: number },
  profile: DeepReadonly<CoachMatchProfile>,
  analysis: DeepReadonly<CoachMatchAnalysis>,
  previousRecords: readonly DeepReadonly<CoachDecisionRecord>[],
  entropy: CoachDecisionEntropy,
  formationEvalCache?: Map<string, FormationAssignmentEvaluation>,
): CoachJudgmentResult {
  const judgment = clamp(profile.competencies.judgment, 1, 100);
  const normJudgment = clamp((judgment - 40) / 59, 0, 1); // 0..1
  const traits = resolveTraits(profile);
  const { minute, scoreDiff } = obs;
  const decisionId = createCoachDecisionId(
    meta.fixtureId,
    meta.ownSide,
    minute,
    meta.evaluationIndex,
  );

  const diagMap = new Map<CoachDiagnosticType, DeepReadonly<CoachDiagnostic>>();
  for (const d of analysis.diagnostics) {
    const prev = diagMap.get(d.type);
    if (!prev || d.severity > prev.severity) {
      diagMap.set(d.type, d);
    }
  }

  const activeOutfield = obs.onPitchPlayers.filter(
    (p) => !p.incapacitated && p.matchPosition !== 'GOL',
  );
  const executedCount = countExecutedActions(previousRecords);
  const formationChangesUsed = countExecutedFormationChanges(previousRecords);
  const recentFormationLock = hasRecentFormationChange(previousRecords, minute);

  const candidates: CandidateDecision[] = [];

  // Legitimate first-class `no_action` option
  const maxSeverity = analysis.diagnostics.reduce((m, d) => Math.max(m, d.severity), 0);
  // Etapa 7.10: When a returning RTP athlete reaches/exceeds recommendedMaxMinutes,
  // factor that preventive severity into no_action so it does not default to 68 when
  // there are no tactical diagnostics. Still respects coach autonomy and match stakes.
  let maxRtpOverLimitSeverity = 0;
  for (const p of activeOutfield) {
    const rtp = p.preMatchMedicalAdvisory?.returnToPlay;
    if (!rtp) continue;
    const pMin = p.minutesPlayed ?? minute;
    if (pMin < rtp.recommendedMaxMinutes) continue;
    const rtpEval = computePreMatchMedicalSubCaution(
      p.preMatchMedicalAdvisory,
      traits,
      obs.isKnockout,
      scoreDiff,
      minute,
      pMin,
    );
    if (rtpEval.hasPreventiveSignal) {
      maxRtpOverLimitSeverity = Math.max(maxRtpOverLimitSeverity, rtpEval.severity);
    }
  }
  const effectiveMaxSeverity = Math.max(maxSeverity, maxRtpOverLimitSeverity);
  const hasGameStateDiagnostic = diagMap.has('game_state');
  const settlingBonus = obs.tacticalTransitionInProgress ? 14 : 0;
  const churnStabilityBonus = executedCount >= 3 ? Math.min(14, (executedCount - 2) * 4.5) : 0;
  const noActionUrgency = computeNoActionScoreTimeAdjustment(
    scoreDiff,
    minute,
    obs.isKnockout,
    profile.style,
    traits,
    hasGameStateDiagnostic,
  );
  const rawNoActionBenefit =
    analysis.diagnostics.length === 0 && maxRtpOverLimitSeverity === 0
      ? 68
      : clamp(
          54 - effectiveMaxSeverity * 0.42 + (minute <= 25 ? 10 : 0) + settlingBonus + churnStabilityBonus,
          12,
          68,
        );
  const noActionBenefit = clamp(
    rawNoActionBenefit - noActionUrgency.benefitPenalty,
    12,
    68,
  );
  const noActionOpportunityCost =
    (effectiveMaxSeverity >= 60 ? (effectiveMaxSeverity - 52) * 0.4 : 0) +
    noActionUrgency.opportunityCost;

  candidates.push({
    decision: {
      type: 'no_action',
      decisionId,
      reason:
        analysis.diagnostics.length === 0
          ? scoreDiff < 0
            ? 'Sem sinais táticos críticos além do placar adverso; manter plano por enquanto.'
            : 'Sem necessidade de intervenção: equipe cumpre o plano atual.'
          : obs.tacticalTransitionInProgress
            ? 'Aguardar estabilização da mudança recente antes de nova intervenção.'
            : 'Aguardar evolução do jogo antes de realizar uma mudança.',
      confidence: round2(clamp(0.55 + (noActionBenefit / 130) * 0.35, 0.35, 0.94)),
    },
    expectedBenefit: noActionBenefit,
    disruptionCost: 0,
    opportunityCost: noActionOpportunityCost,
    styleAlignment: getStyleBias(profile.style, traits, 'no_action', scoreDiff, minute),
    historyAdjustment: 0,
    rationale:
      analysis.diagnostics.length === 0
        ? scoreDiff < 0
          ? 'Sem sinais táticos críticos; comissão mantém a estrutura apesar da desvantagem.'
          : 'Análise não apontou problemas relevantes; manter estrutura atual.'
        : 'Benefício imediato de intervenção ainda não supera o custo de desorganização.',
    confidence: round2(clamp(0.55 + (noActionBenefit / 130) * 0.35, 0.35, 0.94)),
    tag: 'no_action',
  });

  // Substitution candidates (respects 5 subs AND 3 windows + halftime exemption)
  const canOpenSubWindow = obs.subWindowsRemaining > 0 || minute === 45;
  const hasEarlyRtpCheck =
    minute >= 30 &&
    activeOutfield.some((p) => {
      const rtp = p.preMatchMedicalAdvisory?.returnToPlay;
      return Boolean(
        rtp && (p.minutesPlayed ?? minute) >= rtp.recommendedMaxMinutes - 5,
      );
    });
  if (
    obs.substitutionsRemaining > 0 &&
    canOpenSubWindow &&
    obs.benchPlayers.length > 0 &&
    (minute >= 40 || hasEarlyRtpCheck)
  ) {
    // Evaluate top-3 tired/injured/underperforming/booked outfield players (not just 1!)
    const candidateReasons = new Map<
      string,
      {
        type: 'fatigue' | 'injury_precaution' | 'individual_underperformance' | 'disciplinary_risk';
        severity: number;
        confidence: number;
        fromPreMatchMedical?: boolean;
      }
    >();

    for (const p of activeOutfield) {
      if (p.perceivedInjuryAlert) {
        const sev = p.perceivedInjuryAlert.severity === 'monitoring' ? 78 : 58;
        candidateReasons.set(p.playerId, {
          type: 'injury_precaution',
          severity: sev,
          confidence: p.perceivedInjuryAlert.severity === 'monitoring' ? 0.9 : 0.72,
        });
        continue;
      }
      const medSub = computePreMatchMedicalSubCaution(
        p.preMatchMedicalAdvisory,
        traits,
        obs.isKnockout,
        scoreDiff,
        minute,
        p.minutesPlayed ?? minute,
      );
      if (p.perceivedFitness < 74) {
        const fatigueSev = clamp((80 - p.perceivedFitness) * 3.1, 26, 92);
        if (medSub.hasPreventiveSignal) {
          const combinedSev = clamp(Math.max(fatigueSev, medSub.severity) + Math.min(fatigueSev, medSub.severity) * 0.35, 26, 92);
          candidateReasons.set(p.playerId, {
            type: medSub.severity > fatigueSev ? 'injury_precaution' : 'fatigue',
            severity: combinedSev,
            confidence: Math.max(clamp(0.55 + fatigueSev / 200, 0.45, 0.92), medSub.confidence),
            fromPreMatchMedical: medSub.severity > fatigueSev,
          });
        } else {
          candidateReasons.set(p.playerId, {
            type: 'fatigue',
            severity: fatigueSev,
            confidence: clamp(0.55 + fatigueSev / 200, 0.45, 0.92),
          });
        }
      } else if (medSub.hasPreventiveSignal) {
        candidateReasons.set(p.playerId, {
          type: 'injury_precaution',
          severity: medSub.severity,
          confidence: medSub.confidence,
          fromPreMatchMedical: true,
        });
      }
    }

    const fatigueDiag = diagMap.get('fatigue');
    if (fatigueDiag?.affectedPlayerId && !candidateReasons.has(fatigueDiag.affectedPlayerId)) {
      candidateReasons.set(fatigueDiag.affectedPlayerId, {
        type: 'fatigue',
        severity: fatigueDiag.severity,
        confidence: fatigueDiag.confidence,
      });
    }
    const perfDiag = diagMap.get('individual_underperformance');
    if (perfDiag?.affectedPlayerId && !candidateReasons.has(perfDiag.affectedPlayerId)) {
      candidateReasons.set(perfDiag.affectedPlayerId, {
        type: 'individual_underperformance',
        severity: perfDiag.severity,
        confidence: perfDiag.confidence,
      });
    }
    const discDiag = diagMap.get('disciplinary_risk');
    if (discDiag?.affectedPlayerId && !candidateReasons.has(discDiag.affectedPlayerId)) {
      candidateReasons.set(discDiag.affectedPlayerId, {
        type: 'disciplinary_risk',
        severity: discDiag.severity,
        confidence: discDiag.confidence,
      });
    }

    const rankedOut = Array.from(candidateReasons.entries())
      .sort((a, b) => b[1].severity - a[1].severity)
      .slice(0, 3);

    const addedOutIds = new Set<string>();
    let subCandidatesAdded = 0;

    for (const [playerId, info] of rankedOut) {
      const outPlayer = activeOutfield.find((p) => p.playerId === playerId);
      if (!outPlayer) continue;

      const replacement = findBestBenchReplacement(
        outPlayer,
        obs.benchPlayers,
        profile.style === 'Posse & Base',
      );
      if (!replacement) continue;

      // Real starter vs bench quality trade-off!
      const effIn =
        replacement.player.overall *
        replacement.fit *
        fitnessEffectivenessFactor(replacement.player.fitness);
      const formMod = info.type === 'individual_underperformance' ? 0.93 : outPlayer.goals > 0 ? 1.07 : 1.0;
      const effOut =
        outPlayer.overall *
        outPlayer.positionalCompatibility *
        fitnessEffectivenessFactor(outPlayer.perceivedFitness) *
        formMod;
      const qualityDelta = effIn - effOut; // positive = bench upgrade, negative = downgrade

      const isPreMatchAdvisoryOnly = info.type === 'injury_precaution' && Boolean(info.fromPreMatchMedical);
      const isEmergency =
        (info.type === 'injury_precaution' && !isPreMatchAdvisoryOnly) ||
        outPlayer.perceivedFitness < 58;
      const outRtp = outPlayer.preMatchMedicalAdvisory?.returnToPlay;
      const isOverRtpLimit = Boolean(
        isPreMatchAdvisoryOnly &&
          outRtp &&
          (outRtp.cautionLevel === 'alta' || outRtp.cautionLevel === 'moderada') &&
          (outPlayer.minutesPlayed ?? minute) >= outRtp.recommendedMaxMinutes,
      );
      // Soften (never remove) quality/window costs when a returning athlete has reached the advisory cap.
      const rtpCostScale = isOverRtpLimit ? 0.35 : 1.0;
      const scoreLateMod = isEmergency ? 0 : scoreDiff < 0 ? 3 : scoreDiff >= 2 ? -3 : 0;
      const lateBonus = (minute >= 62 ? 13 : minute >= 50 ? 5 : -6) + scoreLateMod;
      const expectedBenefit =
        info.severity * 0.78 + (replacement.fit - 0.85) * 28 + lateBonus + qualityDelta * 1.4;
      // High judgment accurately weights keeping a tired star better than a weak sub
      const qualityDropPenalty =
        qualityDelta < -3 && !isEmergency
          ? Math.abs(qualityDelta) * (1.2 + normJudgment * 1.6) * rtpCostScale
          : 0;
      const windowOpportunityCost =
        obs.subWindowsRemaining <= 1 && minute < 70 && !isEmergency
          ? 7 * (0.4 + normJudgment * 0.8) * rtpCostScale
          : 0;
      const disruptionCost =
        6 +
        qualityDropPenalty +
        (outPlayer.goals > 0 && !isEmergency ? 10 * (0.5 + normJudgment * 0.5) * rtpCostScale : 0);

      const reason =
        info.type === 'injury_precaution'
          ? isPreMatchAdvisoryOnly
            ? `Substituição preventiva por recomendação médica pré-jogo: entra ${replacement.player.name} no lugar de ${outPlayer.name}.`
            : `Substituição preventiva por condição física: entra ${replacement.player.name} no lugar de ${outPlayer.name}.`
          : info.type === 'fatigue'
            ? `Substituição por desgaste: entra ${replacement.player.name} no lugar de ${outPlayer.name}.`
            : info.type === 'disciplinary_risk'
              ? `Substituição preventiva por cartão amarelo: entra ${replacement.player.name} no lugar de ${outPlayer.name}.`
              : `Substituição técnica: entra ${replacement.player.name} no lugar de ${outPlayer.name}.`;

      const decision: CoachDecision = {
        type: 'substitution',
        decisionId,
        outPlayerId: outPlayer.playerId,
        inPlayerId: replacement.player.playerId,
        targetSlotIndex: outPlayer.slotIndex,
        targetPosition: outPlayer.matchPosition,
        targetRole: outPlayer.assignedRole,
        reason,
        confidence: round2(clamp(info.confidence * 0.9 + (replacement.fit - 0.85) * 0.25, 0.35, 0.94)),
      };

      const repeatPenalty = wasRecentlyProposed(previousRecords, decision, minute, traits.patience) ? 30 : 0;
      candidates.push({
        decision,
        expectedBenefit,
        disruptionCost,
        opportunityCost: windowOpportunityCost + repeatPenalty,
        styleAlignment: getStyleBias(profile.style, traits, 'sub_fresh', scoreDiff, minute),
        historyAdjustment: computeHistoryConsequenceAdjustment(previousRecords, decision, normJudgment),
        rationale: `${reason} (fit ${(replacement.fit * 100).toFixed(0)}%, Δqualidade ${qualityDelta >= 0 ? '+' : ''}${qualityDelta.toFixed(1)})`,
        confidence: decision.confidence,
        tag: 'sub_fresh',
      });
      addedOutIds.add(outPlayer.playerId);
      subCandidatesAdded++;
    }

    // Second motivation: strategic substitutions driven by match context and PlayingProfile fit.
    // Capped so total substitution candidates never exceed 4 (preserving COACH_JUDGMENT_ROLL_COUNT = 21).
    const strategicCtx = evaluateStrategicSubContext(
      scoreDiff,
      minute,
      obs.isKnockout,
      profile.style,
      traits,
      diagMap,
    );
    const maxStrategicToAdd = Math.min(2, Math.max(0, 4 - subCandidatesAdded));
    if (strategicCtx && maxStrategicToAdd > 0) {
      const keyFactor = strategicCtx.isDefensive ? 1.35 : scoreDiff === 0 ? 1.1 : 0.85;
      const strategicPool: Array<{
        outPlayer: CoachPerceivedPlayer;
        rep: StrategicReplacementResult;
        expectedBenefit: number;
        disruptionCost: number;
        netEstimate: number;
      }> = [];

      for (const outPlayer of activeOutfield) {
        if (addedOutIds.has(outPlayer.playerId)) continue;
        const rep = findStrategicBenchReplacement(outPlayer, obs.benchPlayers, strategicCtx);
        if (!rep) continue;
        // Never re-propose the exact same outgoing player inside the anti-repeat cooldown
        const probeSub: CoachDecision = {
          type: 'substitution',
          decisionId,
          outPlayerId: outPlayer.playerId,
          inPlayerId: rep.player.playerId,
          targetSlotIndex: outPlayer.slotIndex,
          targetPosition: outPlayer.matchPosition,
          targetRole: outPlayer.assignedRole,
          reason: '',
          confidence: 0.5,
        };
        if (wasRecentlyProposed(previousRecords, probeSub, minute, traits.patience)) continue;

        const lowImpactBonus =
          outPlayer.perceivedFormScore < 6.4 ? (6.4 - outPlayer.perceivedFormScore) * 6 : 0;
        const expectedBenefit =
          strategicCtx.urgency +
          rep.profileGain * 3.8 +
          rep.qualityDelta * 1.0 +
          (rep.fit - 0.85) * 20 +
          rep.freshnessGain * 0.18 +
          lowImpactBonus;

        const qualityDropPenalty =
          rep.qualityDelta < -2
            ? Math.abs(rep.qualityDelta) * (1.25 + normJudgment * 1.45)
            : 0;
        const goalPenalty =
          outPlayer.goals > 0
            ? (14 + Math.min(outPlayer.goals, 2) * 4) * keyFactor * (0.65 + normJudgment * 0.35)
            : 0;
        const assistPenalty =
          outPlayer.assists > 0 ? 10 * keyFactor * (0.65 + normJudgment * 0.35) : 0;
        const highFormPenalty =
          outPlayer.perceivedFormScore >= 7.1
            ? (outPlayer.perceivedFormScore - 6.8) * 18 * keyFactor
            : 0;
        const settlingPenalty = obs.tacticalTransitionInProgress ? 8 : 0;
        const disruptionCost =
          8 + qualityDropPenalty + goalPenalty + assistPenalty + highFormPenalty + settlingPenalty;

        strategicPool.push({
          outPlayer,
          rep,
          expectedBenefit,
          disruptionCost,
          netEstimate: expectedBenefit - disruptionCost,
        });
      }

      strategicPool.sort((a, b) => b.netEstimate - a.netEstimate);
      const pickedStrategic = strategicPool.slice(0, maxStrategicToAdd);
      const strategicTag = strategicCtx.isDefensive
        ? 'sub_strategic_defend'
        : 'sub_strategic_attack';

      for (const entry of pickedStrategic) {
        const { outPlayer, rep, expectedBenefit, disruptionCost } = entry;
        const outProfileLabel = outPlayer.playingProfile ?? 'padrão';
        const inProfileLabel = rep.player.playingProfile ?? 'padrão';
        const modeLabel =
          strategicCtx.mode === 'chase_goal'
            ? 'busca pelo gol'
            : strategicCtx.mode === 'break_tie'
              ? obs.isKnockout
                ? 'busca pela vitória no mata-mata'
                : 'ajuste ofensivo diante do empate'
              : 'proteção do resultado';

        const reason = `Substituição estratégica (${modeLabel}): entra ${rep.player.name} (${inProfileLabel}) no lugar de ${outPlayer.name} (${outProfileLabel}).`;
        const decision: CoachDecision = {
          type: 'substitution',
          decisionId,
          outPlayerId: outPlayer.playerId,
          inPlayerId: rep.player.playerId,
          targetSlotIndex: outPlayer.slotIndex,
          targetPosition: outPlayer.matchPosition,
          targetRole: outPlayer.assignedRole,
          reason,
          confidence: round2(
            clamp(
              0.46 + (strategicCtx.urgency / 110) * 0.25 + (rep.profileGain / 18) * 0.2 + (rep.fit - 0.85) * 0.2,
              0.35,
              0.91,
            ),
          ),
        };

        const windowOpportunityCost =
          obs.subWindowsRemaining <= 1 && minute < 74
            ? 8 * (0.45 + normJudgment * 0.75)
            : 0;

        candidates.push({
          decision,
          expectedBenefit,
          disruptionCost,
          opportunityCost: windowOpportunityCost,
          styleAlignment: getStyleBias(profile.style, traits, strategicTag, scoreDiff, minute),
          historyAdjustment: computeHistoryConsequenceAdjustment(previousRecords, decision, normJudgment),
          rationale: `${reason} (perfil +${rep.profileGain.toFixed(1)}, fit ${(rep.fit * 100).toFixed(0)}%, Δqualidade ${rep.qualityDelta >= 0 ? '+' : ''}${rep.qualityDelta.toFixed(1)})`,
          confidence: decision.confidence,
          tag: strategicTag,
        });
        addedOutIds.add(outPlayer.playerId);
        subCandidatesAdded++;
      }
    }

    // Stage 2: strategic substitution WITH atomic positional reorganization (max 1 candidate;
    // total substitution candidates capped at <= 5 so total candidates <= 20 <= COACH_JUDGMENT_ROLL_COUNT = 21).
    if (strategicCtx && subCandidatesAdded < 5) {
      const reorgCand = findBestReorganizingStrategicSub({
        obs,
        activeOutfield,
        addedOutIds,
        strategicCtx,
        previousRecords,
        decisionId,
        minute,
        patience: traits.patience,
        normJudgment,
        formationChangesUsed,
        recentFormationLock,
        tacticalTransitionInProgress: obs.tacticalTransitionInProgress,
        formationEvalCache,
      });

      if (reorgCand) {
        const isFormationShift = reorgCand.targetFormation !== obs.formation;
        const strategicTag = strategicCtx.isDefensive
          ? 'sub_strategic_defend'
          : 'sub_strategic_attack';
        const modeLabel =
          strategicCtx.mode === 'chase_goal'
            ? 'busca pelo gol'
            : strategicCtx.mode === 'break_tie'
              ? 'busca pela vitória no mata-mata'
              : 'proteção do resultado';
        const formLabel = isFormationShift
          ? `${obs.formation} → ${reorgCand.targetFormation}`
          : `reorganização no ${obs.formation}`;
        const reason = `Substituição estratégica com reorganização (${modeLabel}, ${formLabel}): entra ${reorgCand.inPlayer.name} (${reorgCand.inPosition}) no lugar de ${reorgCand.outPlayer.name} (${reorgCand.outPlayer.matchPosition}).`;
        const decision: CoachDecision = {
          type: 'substitution',
          decisionId,
          outPlayerId: reorgCand.outPlayer.playerId,
          inPlayerId: reorgCand.inPlayer.playerId,
          targetSlotIndex: reorgCand.inSlotIndex,
          targetPosition: reorgCand.inPosition,
          targetRole: reorgCand.inRole,
          newFormation: isFormationShift ? reorgCand.targetFormation : undefined,
          slotAssignments: reorgCand.slotAssignments,
          reason,
          confidence: round2(
            clamp(
              0.46 +
                (strategicCtx.urgency / 110) * 0.24 +
                (reorgCand.profileGain / 20) * 0.16 +
                (reorgCand.qualityWeightedFit - 0.82) * 0.45,
              0.35,
              0.92,
            ),
          ),
        };

        const windowOpportunityCost =
          (obs.subWindowsRemaining <= 1 && minute < 74
            ? 8 * (0.45 + normJudgment * 0.75)
            : 0) + (isFormationShift && formationChangesUsed >= 1 ? 8 : 0);
        const adaptBonus = ((traits.adaptability - 50) / 50) * 4;

        candidates.push({
          decision,
          expectedBenefit: reorgCand.expectedBenefit,
          disruptionCost: reorgCand.disruptionCost,
          opportunityCost: windowOpportunityCost,
          styleAlignment:
            getStyleBias(profile.style, traits, strategicTag, scoreDiff, minute) + adaptBonus,
          historyAdjustment: computeHistoryConsequenceAdjustment(
            previousRecords,
            decision,
            normJudgment,
          ),
          rationale: `${reason} (perfil +${reorgCand.profileGain.toFixed(1)}, realocados ${reorgCand.shuffledCount}, fit médio ${(reorgCand.averageFit * 100).toFixed(0)}%, Δqualidade ${reorgCand.qualityDelta >= 0 ? '+' : ''}${reorgCand.qualityDelta.toFixed(1)})`,
          confidence: decision.confidence,
          tag: strategicTag,
        });
        addedOutIds.add(reorgCand.outPlayer.playerId);
      }
    }
  }

  // Tactical adjustments
  const tactics = obs.intendedTactics;
  const pushTactical = (
    changes: CoachTacticalAdjustment,
    expectedBenefit: number,
    disruptionCost: number,
    rationale: string,
    tag: string,
    confidence: number,
  ) => {
    const decision: CoachDecision = {
      type: 'tactical_adjustment',
      decisionId,
      changes,
      reason: rationale,
      confidence: round2(clamp(confidence, 0.3, 0.95)),
    };
    const repeatPenalty = wasRecentlyProposed(previousRecords, decision, minute, traits.patience) ? 32 : 0;
    const settlingPenalty = obs.tacticalTransitionInProgress ? 8 * (0.5 + normJudgment * 0.7) : 0;
    candidates.push({
      decision,
      expectedBenefit,
      disruptionCost: disruptionCost + settlingPenalty,
      opportunityCost: repeatPenalty,
      styleAlignment: getStyleBias(profile.style, traits, tag, scoreDiff, minute),
      historyAdjustment: computeHistoryConsequenceAdjustment(previousRecords, decision, normJudgment),
      rationale,
      confidence: decision.confidence,
      tag,
    });
  };

  const gameStateDiag = diagMap.get('game_state');
  const lowCreationDiag = diagMap.get('low_chance_creation');
  const atkIneffDiag = diagMap.get('attacking_inefficiency');
  const defPressDiag = diagMap.get('defensive_pressure');
  const midDiag = diagMap.get('midfield_control');
  const fatigueDiag = diagMap.get('fatigue');

  if ((scoreDiff < 0 && minute >= 50) || (lowCreationDiag && lowCreationDiag.severity >= 45 && scoreDiff <= 0)) {
    const nextMentality: Mentality | undefined =
      tactics.mentality === 'defensiva'
        ? 'equilibrada'
        : tactics.mentality === 'equilibrada'
          ? 'ofensiva'
          : tactics.mentality === 'ofensiva' && scoreDiff < 0 && minute >= 70
            ? 'pressao_total'
            : undefined;
    if (nextMentality) {
      const benefit =
        Math.max(gameStateDiag?.severity ?? 0, lowCreationDiag?.severity ?? 0) * 0.72 +
        (scoreDiff < 0 ? 12 : 0) +
        (minute >= 70 ? 7 : 0);
      const riskCost = nextMentality === 'pressao_total' ? 14 : 9;
      pushTactical(
        { mentality: nextMentality },
        benefit,
        riskCost,
        `Avançar mentalidade para "${nextMentality}" para aumentar volume ofensivo.`,
        'mentalidade_ofensiva',
        0.72,
      );
    }
  }

  const allowTrailingContainment =
    scoreDiff < 0 &&
    minute < 50 &&
    profile.style !== 'Ofensivo' &&
    (defPressDiag?.severity ?? 0) >= 76;

  if (
    ((defPressDiag && defPressDiag.severity >= 42) || (scoreDiff > 0 && minute >= 65)) &&
    (scoreDiff >= 0 || allowTrailingContainment)
  ) {
    const nextMentality: Mentality | undefined =
      tactics.mentality === 'pressao_total'
        ? scoreDiff >= 0
          ? 'ofensiva'
          : undefined
        : tactics.mentality === 'ofensiva'
          ? 'equilibrada'
          : tactics.mentality === 'equilibrada' &&
              ((scoreDiff > 0 && minute >= 72) || (scoreDiff >= 0 && (defPressDiag?.severity ?? 0) >= 56))
            ? 'defensiva'
            : undefined;
    if (nextMentality) {
      const benefit =
        Math.max(defPressDiag?.severity ?? 0, scoreDiff > 0 ? (gameStateDiag?.severity ?? 38) : 0) * 0.7 +
        (scoreDiff > 0 ? 8 : 0);
      pushTactical(
        { mentality: nextMentality },
        benefit,
        8,
        `Ajustar mentalidade para "${nextMentality}" para reduzir exposição defensiva.`,
        nextMentality === 'equilibrada' ? 'mentalidade_equilibrada' : 'mentalidade_defensiva',
        0.74,
      );
    }

    if (tactics.defensiveLine === 'alta' && defPressDiag && defPressDiag.severity >= 46) {
      pushTactical(
        { defensiveLine: 'media' },
        defPressDiag.severity * 0.73 + 6,
        7,
        'Recuar linha defensiva para "media" para fechar espaços nas costas da zaga.',
        'linha_baixa',
        0.75,
      );
    } else if (
      scoreDiff >= 0 &&
      tactics.defensiveLine === 'media' &&
      defPressDiag &&
      defPressDiag.severity >= 62
    ) {
      pushTactical(
        { defensiveLine: 'baixa' },
        defPressDiag.severity * 0.69 + 4,
        9,
        'Baixar linha defensiva para "baixa" para proteger a área diante da pressão.',
        'linha_baixa',
        0.72,
      );
    }
  }

  if (midDiag && midDiag.severity >= 42) {
    if (tactics.passingStyle !== 'curto') {
      pushTactical(
        { passingStyle: 'curto' },
        midDiag.severity * 0.70 + 4,
        7,
        'Adotar estilo de passe "curto" para retomar circulação e controle no meio-campo.',
        'passe_curto',
        0.69,
      );
    }
    if (tactics.tempo === 'veloz') {
      pushTactical(
        { tempo: 'padrao' },
        midDiag.severity * 0.64 + 4,
        6,
        'Reduzir ritmo para "padrao" para diminuir perdas de bola no meio.',
        'ritmo_lento',
        0.66,
      );
    }
  }

  if (fatigueDiag && fatigueDiag.severity >= 48 && scoreDiff >= 0 && tactics.pressing === 'gegenpress') {
    pushTactical(
      { pressing: 'padrao' },
      fatigueDiag.severity * 0.68 + 4,
      6,
      'Reduzir pressão para "padrao" diante da queda física coletiva.',
      'pressao_contencao',
      0.7,
    );
  }

  if ((lowCreationDiag && lowCreationDiag.severity >= 46) || (atkIneffDiag && atkIneffDiag.severity >= 50)) {
    if (tactics.width !== 'larga' && scoreDiff <= 0) {
      pushTactical(
        { width: 'larga' },
        Math.max(lowCreationDiag?.severity ?? 0, atkIneffDiag?.severity ?? 0) * 0.62,
        6,
        'Abrir largura para "larga" buscando atacar melhor pelos corredores.',
        'largura_larga',
        0.64,
      );
    }
    if (tactics.pressing !== 'gegenpress' && scoreDiff < 0 && minute >= 60 && (fatigueDiag?.severity ?? 0) < 55) {
      pushTactical(
        { pressing: 'gegenpress' },
        Math.max(gameStateDiag?.severity ?? 45, lowCreationDiag?.severity ?? 0) * 0.68,
        11,
        'Aumentar pressão para "gegenpress" para recuperar a bola mais perto da área.',
        'pressao_alta',
        0.67,
      );
    }
    if (tactics.passingStyle === 'curto' && scoreDiff < 0 && minute >= 72) {
      pushTactical(
        { passingStyle: 'direto' },
        (gameStateDiag?.severity ?? 50) * 0.66,
        9,
        'Acelerar com passes em estilo "direto" na reta final em busca do empate.',
        'passe_direto',
        0.62,
      );
    }
  }

  // Formation changes: hard cap of 2 per match and strict 30-min cooldown
  const hasStructuralTrigger =
    formationChangesUsed < 2 &&
    !recentFormationLock &&
    minute >= 35 &&
    ((scoreDiff < 0 && minute >= 50) ||
      (scoreDiff > 0 && minute >= 65) ||
      (defPressDiag !== undefined && defPressDiag.severity >= 54) ||
      (lowCreationDiag !== undefined && lowCreationDiag.severity >= 54) ||
      (midDiag !== undefined && midDiag.severity >= 52));

  if (hasStructuralTrigger) {
    const currentProfile = describeFormation(obs.formation);
    let currentEval: FormationAssignmentEvaluation | null = null;

    // Context needs derived strictly from observed match signals and scoreline
    const needAttack =
      (scoreDiff < 0 && minute >= 50) ||
      (lowCreationDiag !== undefined && lowCreationDiag.severity >= 54 && scoreDiff <= 0);
    const needDefense =
      (scoreDiff > 0 && minute >= 65) ||
      (defPressDiag !== undefined && defPressDiag.severity >= 54);
    const needMidfield = midDiag !== undefined && midDiag.severity >= 52;
    const wideExposure =
      defPressDiag !== undefined &&
      defPressDiag.severity >= 50 &&
      obs.opponentSignals.perceivedWidth === 'larga';
    const opponentDeepBlock =
      lowCreationDiag !== undefined &&
      lowCreationDiag.severity >= 52 &&
      obs.opponentSignals.perceivedMentality === 'defensiva';
    const opponentOpenHigh =
      obs.opponentSignals.perceivedPressing === 'gegenpress' ||
      obs.opponentSignals.perceivedMentality === 'ofensiva' ||
      obs.opponentSignals.perceivedMentality === 'pressao_total';
    const needBetweenLines =
      (lowCreationDiag !== undefined && lowCreationDiag.severity >= 54 && scoreDiff <= 0) ||
      opponentDeepBlock;
    const needTransition =
      (scoreDiff > 0 && minute >= 60 && opponentOpenHigh) ||
      (scoreDiff === 0 && opponentOpenHigh && defPressDiag !== undefined && defPressDiag.severity >= 50);

    for (const targetKey of AVAILABLE_FORMATIONS) {
      if (targetKey === obs.formation) continue;

      const decision: CoachDecision = {
        type: 'formation_change',
        decisionId,
        newFormation: targetKey,
        reason: '',
        confidence: 0.65,
      };
      if (wasRecentlyProposed(previousRecords, decision, minute, traits.patience)) {
        continue; // Hard cooldown enforced at judgment time too
      }

      const targetProfile = describeFormation(targetKey);
      const atkDelta = targetProfile.attackRating - currentProfile.attackRating;
      const defDelta = targetProfile.defenseRating - currentProfile.defenseRating;
      const midDelta = targetProfile.midfieldRating - currentProfile.midfieldRating;
      const btwnDelta = targetProfile.betweenLinesPresence - currentProfile.betweenLinesPresence;
      const widthDelta = targetProfile.offensiveWidth - currentProfile.offensiveWidth;
      const transDelta = targetProfile.transitionCapability - currentProfile.transitionCapability;
      const wingDelta = targetProfile.wingCover - currentProfile.wingCover;
      const heightDelta = targetProfile.avgHeight - currentProfile.avgHeight;

      let benefit = 19;
      const reasonParts: string[] = [];

      // --- Contextual gains ---
      if (needAttack && atkDelta > 0) {
        const urgencyBoost = scoreDiff < 0 ? 13 : 4;
        benefit += atkDelta * 16 + urgencyBoost;
        reasonParts.push('mais presença ofensiva');
      }

      if (needDefense && defDelta > 0) {
        const urgencyBoost = scoreDiff > 0 ? 12 : 6;
        benefit += defDelta * 18 + urgencyBoost;
        reasonParts.push('maior proteção defensiva');
      }

      if (needMidfield && midDelta > 0) {
        benefit += midDelta * 14 + (midDiag?.severity ?? 52) * 0.16;
        reasonParts.push('controle do meio-campo');
      }

      if (needBetweenLines && btwnDelta > 0) {
        benefit += btwnDelta * (opponentDeepBlock ? 12 : 7);
        reasonParts.push('jogo entrelinhas');
      }

      if (wideExposure && wingDelta > 0) {
        benefit += wingDelta * 8;
        reasonParts.push('melhor cobertura nos corredores');
      } else if (opponentDeepBlock && widthDelta > 0) {
        benefit += widthDelta * 7;
        reasonParts.push('amplitude ofensiva');
      }

      if (needTransition && transDelta > 0) {
        benefit += transDelta * 11 + (scoreDiff > 0 ? 4 : 0);
        reasonParts.push('transição rápida');
      }

      if (reasonParts.length === 0) continue;

      // Lazy-compute shared optimal assignment DP only for relevant candidate formations
      if (currentEval === null) {
        currentEval = getCachedFormationCompatibilityDetailed(
          obs.onPitchPlayers,
          obs.formation,
          formationEvalCache,
        );
      }
      const targetEval = getCachedFormationCompatibilityDetailed(
        obs.onPitchPlayers,
        targetKey,
        formationEvalCache,
      );
      const squadFit = targetEval.averageFit;
      const weightedFit = targetEval.qualityWeightedFit;
      if (squadFit < 0.79 || weightedFit < 0.79) continue;

      // --- Explicit structural losses / trade-offs introduced by the change ---
      let structuralLoss = 0;

      // Losing defensive protection always carries a cost; severe when leading or under pressure
      if (defDelta < 0) {
        const defLossWeight =
          scoreDiff > 0
            ? 22
            : defPressDiag && defPressDiag.severity >= 52
              ? 18
              : scoreDiff === 0
                ? 9
                : 4;
        structuralLoss += Math.abs(defDelta) * defLossWeight;
      }

      // Losing midfield occupation hurts strongly when fighting for midfield control
      if (midDelta < 0) {
        const midLossWeight =
          midDiag && midDiag.severity >= 50 ? 18 : scoreDiff >= 0 ? 7 : 4;
        structuralLoss += Math.abs(midDelta) * midLossWeight;
      }

      // Losing attacking presence hurts strongly when chasing or struggling to create
      if (atkDelta < 0) {
        const atkLossWeight =
          scoreDiff < 0
            ? 20
            : lowCreationDiag && lowCreationDiag.severity >= 50
              ? 14
              : scoreDiff === 0
                ? 5
                : 2;
        structuralLoss += Math.abs(atkDelta) * atkLossWeight;
      }

      // Losing flank coverage hurts sharply only when opponent attacks wide
      if (wingDelta < 0) {
        structuralLoss += Math.abs(wingDelta) * (wideExposure ? 9 : 1.0);
      }

      // Losing offensive width hurts against deep blocks or when trailing
      if (widthDelta < 0 && (opponentDeepBlock || scoreDiff < 0)) {
        structuralLoss += Math.abs(widthDelta) * (opponentDeepBlock ? 8 : 4);
      }

      // Losing between-lines presence hurts against deep blocks / low creation
      if (btwnDelta < 0 && needBetweenLines) {
        structuralLoss += Math.abs(btwnDelta) * 8;
      }

      // Losing transition outlets hurts when protecting a lead against high pressure
      if (transDelta < 0 && (needTransition || (scoreDiff > 0 && opponentOpenHigh))) {
        structuralLoss += Math.abs(transDelta) * 7;
      }

      // Pushing the team block higher up the pitch while under defensive pressure adds vulnerability
      if (defPressDiag && defPressDiag.severity >= 54 && heightDelta > 0.5) {
        structuralLoss += heightDelta * 2.2;
      }

      benefit -= structuralLoss;

      // Squad compatibility and player quality weighting from the EXACT DP execution
      // (relative to current squad fit so switching off a natural shape isn't double-penalized)
      benefit += (weightedFit - 0.85) * 65 - (currentEval.qualityWeightedFit - weightedFit) * 18;

      // Style & preferred formation alignment (influential, never absolute)
      let styleAlign = getStyleBias(profile.style, traits, 'formation_change', scoreDiff, minute);
      if (targetKey === profile.preferredFormation) {
        const contradicted =
          (scoreDiff < 0 && atkDelta < -0.4) || (scoreDiff > 0 && defDelta < -0.4);
        styleAlign += contradicted ? 3 : 8;
      }
      if (profile.style === 'Ofensivo') {
        styleAlign +=
          atkDelta * 4.5 + widthDelta * 2.5 + btwnDelta * 2.0;
      } else if (profile.style === 'Defesa Sólida') {
        styleAlign +=
          defDelta * 4.5 + transDelta * 2.5;
      } else if (profile.style === 'Posse & Base') {
        styleAlign +=
          midDelta * 4.5 + btwnDelta * 2.5;
      } else {
        // Equilibrado favors cohesive shapes without extreme weaknesses
        const targetMinWeakness = Math.min(
          targetProfile.defenseRating,
          targetProfile.midfieldRating,
          targetProfile.attackRating,
        );
        const currentMinWeakness = Math.min(
          currentProfile.defenseRating,
          currentProfile.midfieldRating,
          currentProfile.attackRating,
        );
        styleAlign += (targetMinWeakness - currentMinWeakness) * 5;
      }

      // Reorganization cost reflects real player shuffling & role changes from the DP assignment
      const shuffledFraction = 1 - targetEval.positionRetentionRate;
      const roleChangeFraction = 1 - targetEval.roleRetentionRate;
      const disruptionCost =
        7 +
        shuffledFraction * 7 +
        roleChangeFraction * 4 +
        (obs.tacticalTransitionInProgress ? 8 : 0) +
        (weightedFit < 0.88 ? (0.88 - weightedFit) * 105 : 0);

      decision.reason = `Mudança de formação para ${targetKey} buscando ${reasonParts.join(' e ')}.`;
      decision.confidence = round2(
        clamp(0.52 + (weightedFit - 0.8) * 1.0 + targetEval.roleRetentionRate * 0.08, 0.4, 0.92),
      );

      candidates.push({
        decision,
        expectedBenefit: benefit,
        disruptionCost,
        opportunityCost: formationChangesUsed >= 1 ? 8 : 0,
        styleAlignment: styleAlign,
        historyAdjustment: computeHistoryConsequenceAdjustment(previousRecords, decision, normJudgment),
        rationale: `${decision.reason} (compatibilidade estimada ${(squadFit * 100).toFixed(0)}%, ponderada ${(weightedFit * 100).toFixed(0)}%, retenção de função ${(targetEval.roleRetentionRate * 100).toFixed(0)}%)`,
        confidence: decision.confidence,
        tag: 'formation_change',
      });
    }
  }

  // Individual role/position adjustments (max 3 candidates)
  const needAttackRole = (scoreDiff < 0 && minute >= 40) || (lowCreationDiag !== undefined && lowCreationDiag.severity >= 48);
  const needDefenseRole =
    (scoreDiff > 0 && minute >= 58) ||
    (defPressDiag !== undefined &&
      ((scoreDiff >= 0 && defPressDiag.severity >= 48) ||
        (scoreDiff < 0 && allowTrailingContainment)));
  const needMidfieldRole = midDiag !== undefined && midDiag.severity >= 45;

  if (needAttackRole || needDefenseRole || needMidfieldRole) {
    const improvs: CandidateDecision[] = [];

    const getProfileRoleBonus = (p: CoachPerceivedPlayer, role: PlayerRole): number => {
      const prof = p.playingProfile;
      if (!prof) return 0;
      if (role === 'Armador Avançado' && prof === 'Armador') return 8;
      if (role === 'Box-to-Box' && prof === 'Box-to-Box') return 8;
      if (role === 'Volante Primeiro' && (prof === 'Volante Marcador' || prof === 'Volante Construtor')) return 7;
      if (role === 'Lateral Ofensivo' && prof === 'Lateral Ofensivo') return 8;
      if (role === 'Ala Invertido' && prof === 'Lateral Defensivo') return 6;
      if (role === 'Falso 9' && (prof === 'Atacante Móvel' || prof === 'Armador')) return 7;
      if (role === 'Centroavante Fixo' && prof === 'Finalizador') return 7;
      if (role === 'Ponta Invertido' && prof === 'Ponta Driblador') return 7;
      if (role === 'Extremo Clássico' && prof === 'Ponta Velocista') return 7;
      return 0;
    };

    const tryPushRoleAdjust = (
      p: CoachPerceivedPlayer,
      targetPos: Position,
      targetRole: PlayerRole,
      baseBenefit: number,
      reason: string,
      confidence: number,
    ) => {
      if (p.naturalPosition === 'GOL' || p.matchPosition === 'GOL' || targetPos === 'GOL') return;
      if (!isRoleCompatibleWithPosition(targetRole, targetPos)) return;
      if (p.matchPosition === targetPos && p.assignedRole === targetRole) return;

      const fitRes = evaluatePositionalFit(
        {
          position: p.naturalPosition,
          secondaryPositions: p.secondaryPositions,
          positionFamiliarity: p.positionFamiliarity,
        },
        targetPos,
      );
      if (fitRes.fitFactor < 0.72) return;

      const decision: CoachDecision = {
        type: 'role_or_position_adjustment',
        decisionId,
        playerId: p.playerId,
        slotIndex: p.slotIndex,
        newPosition: targetPos !== p.matchPosition ? targetPos : undefined,
        newRole: targetRole,
        reason,
        confidence: round2(clamp(confidence, 0.35, 0.92)),
      };

      const styleAlign =
        profile.style === 'Ofensivo' &&
        (targetRole === 'Lateral Ofensivo' || targetRole === 'Armador Avançado' || targetRole === 'Ponta Invertido')
          ? 6
          : profile.style === 'Defesa Sólida' &&
              (targetRole === 'Volante Primeiro' || targetRole === 'Ala Invertido' || targetRole === 'Extremo Clássico')
            ? 6
            : profile.style === 'Posse & Base' &&
                (targetRole === 'Armador Avançado' || targetRole === 'Falso 9' || targetRole === 'Box-to-Box')
              ? 6
              : 0;

      const repeatPenalty = wasRecentlyProposed(previousRecords, decision, minute, traits.patience) ? 38 : 0;
      const famBonus = (fitRes.fitFactor - 0.84) * 35;

      improvs.push({
        decision,
        expectedBenefit: baseBenefit + getProfileRoleBonus(p, targetRole) + famBonus,
        disruptionCost: 12 + (targetPos !== p.matchPosition ? 4 : 0),
        opportunityCost: repeatPenalty,
        styleAlignment: styleAlign,
        historyAdjustment: computeHistoryConsequenceAdjustment(previousRecords, decision, normJudgment),
        rationale: reason,
        confidence: decision.confidence,
        tag: 'role_or_position_adjustment',
      });
    };

    for (const p of activeOutfield) {
      if (needAttackRole) {
        if (p.matchPosition === 'VOL' && p.assignedRole === 'Volante Primeiro') {
          const meiFam = p.positionFamiliarity?.MEI;
          const canPushToMei =
            p.secondaryPositions.includes('MEI') ||
            (typeof meiFam === 'number' && Number.isFinite(meiFam) && meiFam >= 65);
          if (canPushToMei) {
            tryPushRoleAdjust(
              p,
              'MEI',
              'Armador Avançado',
              42 + (scoreDiff < 0 ? 8 : 2),
              `Adiantar ${p.name} de VOL para MEI (Armador Avançado) para aumentar criação.`,
              0.7,
            );
          } else {
            tryPushRoleAdjust(
              p,
              'VOL',
              'Box-to-Box',
              38 + (scoreDiff < 0 ? 6 : 2),
              `Liberar ${p.name} como Box-to-Box para apoiar o ataque sem perder presença no meio.`,
              0.68,
            );
          }
        } else if (p.matchPosition === 'MC' && p.assignedRole === 'Box-to-Box') {
          tryPushRoleAdjust(
            p,
            'MC',
            'Armador Avançado',
            37 + (lowCreationDiag?.severity ?? 0) * 0.25,
            `Ajustar função de ${p.name} para Armador Avançado em busca de passes decisivos.`,
            0.69,
          );
        } else if (p.matchPosition === 'ATA' && p.assignedRole === 'Centroavante Fixo' && lowCreationDiag && lowCreationDiag.severity >= 52) {
          tryPushRoleAdjust(
            p,
            'ATA',
            'Falso 9',
            36 + lowCreationDiag.severity * 0.26,
            `Recuar ${p.name} para função de Falso 9 para conectar o meio ao ataque.`,
            0.66,
          );
        } else if ((p.matchPosition === 'LD' || p.matchPosition === 'LE') && p.assignedRole === 'Ala Invertido') {
          tryPushRoleAdjust(
            p,
            p.matchPosition,
            'Lateral Ofensivo',
            36 + (scoreDiff < 0 ? 7 : 2),
            `Abrir ${p.name} como Lateral Ofensivo para dar profundidade pelo corredor.`,
            0.68,
          );
        }
      }

      if (needDefenseRole) {
        if ((p.matchPosition === 'LD' || p.matchPosition === 'LE') && p.assignedRole === 'Lateral Ofensivo') {
          tryPushRoleAdjust(
            p,
            p.matchPosition,
            'Ala Invertido',
            39 + (scoreDiff > 0 ? 8 : 3),
            `Recuar ${p.name} para Ala Invertido para reforçar a proteção defensiva e o meio.`,
            0.71,
          );
        } else if ((p.matchPosition === 'VOL' || p.matchPosition === 'MC') && p.assignedRole === 'Box-to-Box' && (scoreDiff > 0 || (defPressDiag?.severity ?? 0) >= 52)) {
          tryPushRoleAdjust(
            p,
            p.matchPosition,
            'Volante Primeiro',
            38 + (scoreDiff > 0 ? 7 : 4),
            `Fixar ${p.name} como Volante Primeiro para proteger a entrada da área.`,
            0.7,
          );
        } else if ((p.matchPosition === 'PE' || p.matchPosition === 'PD') && p.assignedRole === 'Ponta Invertido' && (defPressDiag?.severity ?? 0) >= 52) {
          tryPushRoleAdjust(
            p,
            p.matchPosition,
            'Extremo Clássico',
            35 + (defPressDiag?.severity ?? 0) * 0.22,
            `Ajustar ${p.name} como Extremo Clássico para recompor o corredor lateral.`,
            0.65,
          );
        }
      }

      if (needMidfieldRole && p.matchPosition === 'MC' && p.assignedRole === 'Volante Primeiro') {
        tryPushRoleAdjust(
          p,
          'MC',
          'Box-to-Box',
          36 + (midDiag?.severity ?? 0) * 0.25,
          `Dar mobilidade a ${p.name} como Box-to-Box para retomar o controle do meio-campo.`,
          0.67,
        );
      }
    }

    improvs.sort(
      (a, b) =>
        b.expectedBenefit - b.disruptionCost - b.opportunityCost -
        (a.expectedBenefit - a.disruptionCost - a.opportunityCost),
    );
    for (let i = 0; i < Math.min(3, improvs.length); i++) {
      candidates.push(improvs[i]);
    }
  }

  // Evaluate net utility: low judgment UNDER-WEIGHTS disruption & opportunity costs
  // (tending to over-react / pick suboptimal trade-offs) and has modest residual uncertainty.
  const costAccuracy = 0.45 + normJudgment * 0.55; // 0.45 (poor) .. 1.0 (elite)
  const residualSpread = (1 - normJudgment) * 14; // much tighter than legacy ±26 blind jitter

  if (entropy.judgmentRolls.length < candidates.length) {
    throw new Error(
      `Insufficient deterministic rolls in judgmentRolls: ${candidates.length} candidates require at least ${candidates.length} rolls, got ${entropy.judgmentRolls.length}.`,
    );
  }

  const ranked = candidates
    .map((c, idx) => {
      const jRoll = safeRoll(entropy.judgmentRolls, idx, 'judgmentRolls');
      const netUtility =
        c.expectedBenefit -
        c.disruptionCost * costAccuracy -
        c.opportunityCost * (0.55 + normJudgment * 0.45) +
        c.styleAlignment +
        c.historyAdjustment;
      // Low judgment can misjudge consequences symmetrically
      const residualNoise = (jRoll - 0.5) * residualSpread;
      return { ...c, finalScore: netUtility + residualNoise };
    })
    .sort((a, b) => b.finalScore - a.finalScore);

  const chosen = ranked[0];
  return {
    decision: chosen.decision,
    rationale: chosen.rationale,
    confidence: round2(clamp(chosen.confidence * (0.68 + normJudgment * 0.3), 0.25, 0.96)),
  };
}

/**
 * STAGE B (Public backward-compatible wrapper): JUDGMENT
 */
export function judgeMatchDecision(
  snapshot: DeepReadonly<CoachMatchSnapshot>,
  profile: DeepReadonly<CoachMatchProfile>,
  analysis: DeepReadonly<CoachMatchAnalysis>,
  previousRecords: readonly DeepReadonly<CoachDecisionRecord>[],
  entropy: CoachDecisionEntropy,
): CoachJudgmentResult {
  const obs = buildPerceivedObservation(snapshot, profile, previousRecords, entropy);
  return evaluateAndSelectDecision(
    obs,
    {
      fixtureId: snapshot.fixtureId,
      ownSide: snapshot.ownSide,
      evaluationIndex: snapshot.evaluationIndex,
    },
    profile,
    analysis,
    previousRecords,
    entropy,
  );
}

/**
 * STAGE C: ORCHESTRATION (No Execution)
 * Runs imperfect observation -> diagnosis -> trade-off evaluation -> choice.
 * Never mutates match state or invokes applyCoachDecision().
 */
export function evaluateCoachDecision(
  input: CoachEvaluationInput,
): CoachEvaluationResult {
  const obs = buildPerceivedObservation(
    input.snapshot,
    input.profile,
    input.previousRecords,
    input.entropy,
  );
  const analysis = diagnoseMatchFromObservation(obs, input.profile, input.entropy);
  const judgment = evaluateAndSelectDecision(
    obs,
    {
      fixtureId: input.snapshot.fixtureId,
      ownSide: input.snapshot.ownSide,
      evaluationIndex: input.snapshot.evaluationIndex,
    },
    input.profile,
    analysis,
    input.previousRecords,
    input.entropy,
    input.formationEvalCache,
  );
  return {
    analysis,
    decision: judgment.decision,
    rationale: judgment.rationale,
    confidence: judgment.confidence,
    observation: obs,
  };
}
