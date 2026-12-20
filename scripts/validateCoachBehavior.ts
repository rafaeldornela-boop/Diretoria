import { pathToFileURL } from 'node:url';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  sortLeagueStandings,
  startNextSeason,
} from '../src/engine/seasonEngine';
import { simulateMatch } from '../src/engine/matchSimulationEngine';
import {
  buildCoachMatchProfile,
  buildDeterministicOpponentCoach,
} from '../src/engine/coachDecisionInfrastructure';
import type {
  CoachDecisionRecord,
  CoachMatchProfile,
  CoachMatchSnapshot,
} from '../src/types/coachDecision';
import type {
  ClubStaffCoach,
  CoachPersonalityTraits,
  Fixture,
  FormationKey,
  InjuryFamily,
  InjurySeverity,
} from '../src/types/game';

export type AdequacyVerdict = 'adequate' | 'inadequate' | 'neutral';

export interface IntegrityCheckResult {
  violations: string[];
  legitimateExceptions: string[];
}

export interface OscillationSummary {
  mentalityOscillationsUnjustified: number;
  mentalityOscillationsScoreDriven: number;
  tacticalFieldOscillationsUnjustified: number;
  tacticalFieldOscillationsScoreDriven: number;
  formationReversals: number;
  repeatedStructuralWithin30m: number;
  contradictorySequences: number;
  postGoalEvaluations: number;
  postGoalNoAction: number;
}

export interface FormationTrackingSummary {
  conventionalFormationChanges: number;
  reorgSameFormation: number;
  reorgNewFormation: number;
  totalStructuralFormationChanges: number;
  originFormations: Record<string, number>;
  targetFormations: Record<string, number>;
  transitionPairs: Record<string, number>;
}

export interface DecisionLifecycleSummary {
  totalRecords: number;
  noAction: number;
  proposedActions: number;
  approvedActions: number;
  rejectedActions: number;
  executedActions: number;
  approvedNotExecutedActions: number;
  missingSnapshots: number;
  rejectionReasons: Record<string, number>;
}

export interface AdequacyMetrics {
  lifecycle: DecisionLifecycleSummary;
  classifiedDecisions: number;
  adequate: number;
  inadequate: number;
  neutral: number;
  byType: Record<string, number>;
  executedByType: Record<string, number>;
  inadequateReasons: Record<string, number>;
  voluntarySubs: number;
  forcedSubs: number;
  formations: FormationTrackingSummary;
  oscillations: OscillationSummary;
  integrityViolations: number;
  integrityViolationTypes: Record<string, number>;
  legitimateExceptions: number;
  legitimateExceptionTypes: Record<string, number>;
  avgXgFor: number;
  avgXgAgainst: number;
  avgPossession: number;
}

export function emptyMetrics(): AdequacyMetrics {
  return {
    lifecycle: {
      totalRecords: 0,
      noAction: 0,
      proposedActions: 0,
      approvedActions: 0,
      rejectedActions: 0,
      executedActions: 0,
      approvedNotExecutedActions: 0,
      missingSnapshots: 0,
      rejectionReasons: {},
    },
    classifiedDecisions: 0,
    adequate: 0,
    inadequate: 0,
    neutral: 0,
    byType: {
      no_action: 0,
      substitution: 0,
      tactical_adjustment: 0,
      formation_change: 0,
      role_or_position_adjustment: 0,
    },
    executedByType: {
      substitution: 0,
      tactical_adjustment: 0,
      formation_change: 0,
      role_or_position_adjustment: 0,
    },
    inadequateReasons: {},
    voluntarySubs: 0,
    forcedSubs: 0,
    formations: {
      conventionalFormationChanges: 0,
      reorgSameFormation: 0,
      reorgNewFormation: 0,
      totalStructuralFormationChanges: 0,
      originFormations: {},
      targetFormations: {},
      transitionPairs: {},
    },
    oscillations: {
      mentalityOscillationsUnjustified: 0,
      mentalityOscillationsScoreDriven: 0,
      tacticalFieldOscillationsUnjustified: 0,
      tacticalFieldOscillationsScoreDriven: 0,
      formationReversals: 0,
      repeatedStructuralWithin30m: 0,
      contradictorySequences: 0,
      postGoalEvaluations: 0,
      postGoalNoAction: 0,
    },
    integrityViolations: 0,
    integrityViolationTypes: {},
    legitimateExceptions: 0,
    legitimateExceptionTypes: {},
    avgXgFor: 0,
    avgXgAgainst: 0,
    avgPossession: 0,
  };
}

function bump(map: Record<string, number>, key: string, delta = 1) {
  map[key] = (map[key] ?? 0) + delta;
}

function pct(n: number, d: number): string {
  return d === 0 ? '0.0%' : `${((n / d) * 100).toFixed(1)}%`;
}

function getExecutedFormationTarget(rec: CoachDecisionRecord): FormationKey | null {
  if (!rec.executed) return null;
  if (rec.decision.type === 'formation_change') return rec.decision.newFormation;
  if (rec.decision.type === 'substitution' && rec.decision.newFormation !== undefined) {
    return rec.decision.newFormation;
  }
  return null;
}

function isAttackingPosition(pos: string): boolean {
  return pos === 'ATA' || pos === 'PE' || pos === 'PD' || pos === 'SA' || pos === 'MEI';
}

function isDefensivePosition(pos: string): boolean {
  return pos === 'ZAG' || pos === 'LD' || pos === 'LE' || pos === 'VOL';
}

const MENTALITY_RANK: Record<string, number> = {
  defensiva: 0,
  equilibrada: 1,
  ofensiva: 2,
  pressao_total: 3,
};

/**
 * Checks full squad/slot/position/rules integrity on any CoachMatchSnapshot.
 * Separates real engine violations from legitimate forced exceptions (e.g. injured/sent-off GK with no backup GK).
 */
export function inspectSnapshotIntegrity(
  snap: CoachMatchSnapshot,
  expectedMaxActive?: number,
): IntegrityCheckResult {
  const violations: string[] = [];
  const legitimateExceptions: string[] = [];
  const own = snap.ownTeam;
  const active = own.players.filter((p) => p.onPitch);

  if (active.length > 11) violations.push('more_than_11_on_pitch');
  if (expectedMaxActive !== undefined && active.length > expectedMaxActive) {
    violations.push('active_exceeds_expected');
  }
  const sentOffCount = own.players.filter((p) => p.sentOff).length;
  const minExpectedIfNoIncapBench = Math.max(0, 11 - sentOffCount);
  if (
    active.length < minExpectedIfNoIncapBench &&
    !own.players.some((p) => p.incapacitated) &&
    own.players.filter((p) => p.status === 'bench' && p.availableForSubstitution).length > 0 &&
    own.substitutionsRemaining > 0
  ) {
    violations.push('unexpected_missing_player');
  }

  if (new Set(active.map((p) => p.playerId)).size !== active.length) {
    violations.push('duplicate_player_on_pitch');
  }
  if (new Set(active.map((p) => p.slotIndex)).size !== active.length) {
    violations.push('duplicate_slot_index');
  }
  if (active.some((p) => p.slotIndex === null || p.slotIndex < 0 || p.slotIndex >= 11)) {
    violations.push('invalid_slot_index');
  }
  if (active.some((p) => p.sentOff || p.incapacitated)) {
    violations.push('ineligible_player_on_pitch');
  }
  if (own.substitutionsUsed > 5) {
    violations.push('substitutions_cap_exceeded');
  }
  if ((own.subWindowsUsed ?? 0) > 3) {
    violations.push('sub_windows_cap_exceeded');
  }

  const outfieldAtGol = active.filter((p) => p.matchPosition === 'GOL' && p.naturalPosition !== 'GOL');
  const gkOutfield = active.filter((p) => p.naturalPosition === 'GOL' && p.matchPosition !== 'GOL');
  if (gkOutfield.length > 0) {
    violations.push('goalkeeper_placed_outfield');
  }
  if (outfieldAtGol.length > 0) {
    const lostGk = own.players.some(
      (p) => p.naturalPosition === 'GOL' && (p.sentOff || p.incapacitated),
    );
    const hasHealthyBenchGk = own.players.some(
      (p) => p.status === 'bench' && p.naturalPosition === 'GOL' && !p.injured && p.availableForSubstitution,
    );
    if (lostGk && !hasHealthyBenchGk) {
      legitimateExceptions.push('emergency_outfield_in_goal');
    } else {
      violations.push('invalid_outfield_in_goal');
    }
  }

  return { violations, legitimateExceptions };
}

/**
 * Ex-ante contextual decision adequacy classifier.
 * Does NOT assume an accepted decision is automatically adequate and does NOT disable checks after minute 55.
 */
export function classifyDecisionAdequacy(
  rec: CoachDecisionRecord,
  snap: CoachMatchSnapshot,
  prevRecords: readonly CoachDecisionRecord[],
  snapshotsByEval: ReadonlyMap<string, CoachMatchSnapshot>,
  coachStyle?: ClubStaffCoach['style'],
): { verdict: AdequacyVerdict; reason: string } {
  const { decision, minute } = rec;
  const { ownTeam, opponentTeam, scoreDiff, deltaFromPrevious, isKnockout } = snap;
  const activeOutfield = ownTeam.players.filter(
    (p) => p.onPitch && !p.sentOff && !p.incapacitated && p.matchPosition !== 'GOL',
  );
  const benchAvailable = ownTeam.players.filter((p) => p.status === 'bench' && p.availableForSubstitution);

  const severeFatigue = activeOutfield.filter((p) => p.fitness < 60);
  const moderateFatigue = activeOutfield.filter((p) => p.fitness < 70);
  const severeUnderperf = activeOutfield.filter((p) => p.minutesPlayed >= 35 && p.livePerformanceScore < 5.6);
  const highDisciplinaryRisk = activeOutfield.filter(
    (p) => p.stats.yellowCards >= 1 && p.stats.foulsCommitted >= 3,
  );
  const carryingDiscomfort = activeOutfield.filter(
    (p) => p.injured && (p.injurySeverity === 'discomfort' || p.injurySeverity === 'monitoring'),
  );
  const heavyPressure =
    (deltaFromPrevious?.xgAgainstDelta ?? 0) >= 0.45 ||
    (deltaFromPrevious?.shotsAgainstDelta ?? 0) >= 4 ||
    (opponentTeam.momentaryStats.xg >= 1.5 && opponentTeam.momentaryStats.xg - ownTeam.momentaryStats.xg >= 0.7);
  const attackingStagnation =
    minute >= 40 &&
    ownTeam.momentaryStats.shots <= 3 &&
    ownTeam.momentaryStats.xg <= 0.25 &&
    (deltaFromPrevious?.shotsForDelta ?? 1) <= 1;
  const recentGoalChange =
    rec.trigger === 'post_goal' ||
    (deltaFromPrevious?.goalsForDelta ?? 0) > 0 ||
    (deltaFromPrevious?.goalsAgainstDelta ?? 0) > 0;

  const hasCriticalNeed =
    severeFatigue.length > 0 ||
    highDisciplinaryRisk.length > 0 ||
    carryingDiscomfort.some((p) => p.injurySeverity === 'monitoring') ||
    (heavyPressure && scoreDiff <= 0 && minute >= 45) ||
    (scoreDiff < 0 && minute >= 70 && attackingStagnation);

  const hasAnyRealSignal =
    hasCriticalNeed ||
    recentGoalChange ||
    moderateFatigue.length > 0 ||
    severeUnderperf.length > 0 ||
    carryingDiscomfort.length > 0 ||
    heavyPressure ||
    attackingStagnation ||
    (scoreDiff !== 0 && minute >= 60) ||
    (isKnockout && scoreDiff === 0 && minute >= 70);

  if (decision.type === 'no_action') {
    const canSub =
      ownTeam.substitutionsRemaining > 0 &&
      ((ownTeam.subWindowsRemaining ?? 3) > 0 || minute === 45) &&
      benchAvailable.length > 0;
    if (severeFatigue.length > 0 && canSub && minute >= 60) {
      return { verdict: 'inadequate', reason: 'omission_severe_fatigue' };
    }
    if (scoreDiff < 0 && minute >= 75 && attackingStagnation && ownTeam.tactics.mentality === 'defensiva') {
      return { verdict: 'inadequate', reason: 'omission_trailing_passive' };
    }
    if (!hasCriticalNeed) {
      return { verdict: 'adequate', reason: 'legitimate_no_action' };
    }
    return { verdict: 'neutral', reason: 'cautious_no_action' };
  }

  if (!rec.accepted) {
    return { verdict: 'inadequate', reason: 'rejected_invalid_decision' };
  }
  if (!rec.executed) {
    return { verdict: 'neutral', reason: 'approved_not_executed' };
  }

  // Unified structural cooldown/churn check across formation_change AND substitution.newFormation
  const isStructuralChange =
    decision.type === 'formation_change' ||
    (decision.type === 'substitution' && decision.newFormation !== undefined);
  if (isStructuralChange) {
    const recentStructural = prevRecords.find(
      (p) => getExecutedFormationTarget(p) !== null && minute - p.minute < 30,
    );
    if (recentStructural) {
      return { verdict: 'inadequate', reason: 'structural_cooldown_churn' };
    }
  }

  if (decision.type === 'tactical_adjustment') {
    const c = decision.changes;
    const prevMent = MENTALITY_RANK[ownTeam.tactics.mentality] ?? 1;
    const nextMent = c.mentality ? MENTALITY_RANK[c.mentality] : undefined;

    if (scoreDiff < 0 && minute >= 65 && (c.mentality === 'defensiva' || c.defensiveLine === 'baixa')) {
      return { verdict: 'inadequate', reason: 'contradiction_defensive_when_trailing' };
    }
    if (
      scoreDiff < 0 &&
      minute >= 65 &&
      nextMent !== undefined &&
      nextMent < prevMent &&
      !recentGoalChange &&
      !heavyPressure
    ) {
      return { verdict: 'inadequate', reason: 'contradiction_retreat_when_trailing' };
    }
    if (
      scoreDiff >= 2 &&
      minute >= 70 &&
      (c.mentality === 'pressao_total' || c.mentality === 'ofensiva') &&
      ownTeam.averageFitness < 78
    ) {
      return { verdict: 'inadequate', reason: 'contradiction_allout_when_leading_tired' };
    }
    if (!hasAnyRealSignal) {
      return {
        verdict: 'inadequate',
        reason: minute < 55 ? 'false_positive_tactical_adjustment' : 'late_unjustified_tactical_adjustment',
      };
    }
    // Verify directional coherence when a score signal exists
    const isDefensiveMove =
      (nextMent !== undefined && nextMent < prevMent) || c.defensiveLine === 'baixa';
    const isAttackingMove =
      (nextMent !== undefined && nextMent > prevMent) || c.defensiveLine === 'alta';
    if (scoreDiff < 0 && isAttackingMove) {
      return { verdict: 'adequate', reason: 'coherent_attacking_when_trailing' };
    }
    if (scoreDiff > 0 && isDefensiveMove) {
      return { verdict: 'adequate', reason: 'coherent_protective_when_leading' };
    }
    if (coachStyle === 'Posse & Base' && c.passingStyle === 'curto') {
      return { verdict: 'adequate', reason: 'coherent_style_possession' };
    }
    if (heavyPressure || attackingStagnation || recentGoalChange) {
      return { verdict: 'adequate', reason: 'coherent_diagnostic_adjustment' };
    }
    return { verdict: 'neutral', reason: 'ambiguous_tactical_adjustment' };
  }

  if (decision.type === 'substitution') {
    const outP = ownTeam.players.find((p) => p.playerId === decision.outPlayerId);
    const inP = ownTeam.players.find((p) => p.playerId === decision.inPlayerId);
    if (!outP || !inP) return { verdict: 'inadequate', reason: 'missing_sub_player' };

    const isEmergency =
      outP.fitness < 64 ||
      (outP.stats.yellowCards >= 1 && outP.stats.foulsCommitted >= 2) ||
      Boolean(outP.injured) ||
      outP.livePerformanceScore < 5.8;

    const qualityDrop = outP.overall - inP.overall;
    if (!isEmergency && qualityDrop >= 12 && outP.fitness >= 76) {
      return { verdict: 'inadequate', reason: 'severe_downgrade_without_emergency' };
    }
    if (scoreDiff >= 0 && outP.stats.goals >= 1 && !outP.injured && outP.fitness >= 62 && minute < 75) {
      return { verdict: 'inadequate', reason: 'removed_key_scorer_early' };
    }
    if (
      scoreDiff < 0 &&
      minute >= 70 &&
      !isEmergency &&
      isAttackingPosition(outP.matchPosition) &&
      isDefensivePosition(decision.targetPosition ?? inP.naturalPosition)
    ) {
      return { verdict: 'inadequate', reason: 'contradiction_defensive_sub_when_trailing' };
    }
    if (
      outP.fitness >= 84 &&
      outP.livePerformanceScore >= 6.8 &&
      !outP.injured &&
      outP.stats.yellowCards === 0 &&
      minute < 65 &&
      !decision.newFormation &&
      !(decision.slotAssignments && decision.slotAssignments.length > 0)
    ) {
      return { verdict: 'inadequate', reason: 'unnecessary_early_sub' };
    }
    if (decision.newFormation !== undefined) {
      const originSnap = snapshotsByEval.get(rec.evaluationId);
      if (originSnap && originSnap.ownTeam.formation === decision.newFormation) {
        return { verdict: 'inadequate', reason: 'redundant_reorg_same_formation_label' };
      }
      if (!hasAnyRealSignal && minute < 60) {
        return { verdict: 'inadequate', reason: 'unjustified_reorg_sub' };
      }
      return { verdict: 'adequate', reason: 'coherent_reorganizing_substitution' };
    }
    if (isEmergency || hasAnyRealSignal) {
      return { verdict: 'adequate', reason: 'coherent_substitution' };
    }
    return { verdict: 'neutral', reason: 'situational_substitution' };
  }

  if (decision.type === 'formation_change') {
    if (!hasAnyRealSignal) {
      return {
        verdict: 'inadequate',
        reason: minute < 45 ? 'premature_formation_change' : 'unjustified_formation_change',
      };
    }
    if (scoreDiff !== 0 || heavyPressure || attackingStagnation || recentGoalChange) {
      return { verdict: 'adequate', reason: 'coherent_formation_change' };
    }
    return { verdict: 'neutral', reason: 'contextual_formation_change' };
  }

  // role_or_position_adjustment
  if (!hasAnyRealSignal) {
    return {
      verdict: 'inadequate',
      reason: minute < 35 ? 'premature_role_adjustment' : 'unjustified_role_adjustment',
    };
  }
  return { verdict: 'adequate', reason: 'coherent_role_adjustment' };
}

/**
 * Analyzes a team-match record sequence for tactical oscillations, formation reversals,
 * repeated structural moves, and contradictory consecutive interventions.
 * Distinguishes unjustified oscillation from legitimate adaptation after a goal/score change.
 */
export function detectTacticalOscillations(
  records: readonly CoachDecisionRecord[],
  snapshotsByEval: ReadonlyMap<string, CoachMatchSnapshot>,
): OscillationSummary {
  const out: OscillationSummary = {
    mentalityOscillationsUnjustified: 0,
    mentalityOscillationsScoreDriven: 0,
    tacticalFieldOscillationsUnjustified: 0,
    tacticalFieldOscillationsScoreDriven: 0,
    formationReversals: 0,
    repeatedStructuralWithin30m: 0,
    contradictorySequences: 0,
    postGoalEvaluations: 0,
    postGoalNoAction: 0,
  };

  const firstSnap = records[0] ? snapshotsByEval.get(records[0].evaluationId) : undefined;
  const formationSeq: FormationKey[] = firstSnap ? [firstSnap.ownTeam.formation] : [];
  let lastStructuralMin: number | null = null;
  const fieldHist = new Map<string, Array<{ min: number; val: string; scoreDiff: number }>>();
  let prevExecutedTac: { min: number; scoreDiff: number; mentDelta: number } | null = null;

  for (const r of records) {
    const snap = snapshotsByEval.get(r.evaluationId);
    if (r.trigger === 'post_goal') {
      out.postGoalEvaluations++;
      if (r.decision.type === 'no_action') out.postGoalNoAction++;
    }
    if (!r.executed) continue;

    const targetForm = getExecutedFormationTarget(r);
    if (targetForm !== null) {
      if (lastStructuralMin !== null && r.minute - lastStructuralMin < 30) {
        out.repeatedStructuralWithin30m++;
      }
      lastStructuralMin = r.minute;
      formationSeq.push(targetForm);
      if (formationSeq.length >= 3) {
        const len = formationSeq.length;
        if (formationSeq[len - 1] === formationSeq[len - 3] && formationSeq[len - 1] !== formationSeq[len - 2]) {
          out.formationReversals++;
        }
      }
    }

    if (r.decision.type === 'tactical_adjustment' && snap) {
      const scoreDiff = snap.scoreDiff;
      const isScoreDriven =
        r.trigger === 'post_goal' ||
        (snap.deltaFromPrevious?.goalsForDelta ?? 0) > 0 ||
        (snap.deltaFromPrevious?.goalsAgainstDelta ?? 0) > 0;

      for (const [field, val] of Object.entries(r.decision.changes)) {
        if (!val) continue;
        const strVal = String(val);
        const prevVal = (snap.ownTeam.tactics as unknown as Record<string, string>)[field];
        const hist = fieldHist.get(field) ?? [];
        const matchPrev = hist.find((h) => h.val === strVal && r.minute - h.min <= 20);
        if (matchPrev) {
          const scoreChanged = isScoreDriven || matchPrev.scoreDiff !== scoreDiff;
          if (field === 'mentality') {
            if (scoreChanged) out.mentalityOscillationsScoreDriven++;
            else out.mentalityOscillationsUnjustified++;
          } else {
            if (scoreChanged) out.tacticalFieldOscillationsScoreDriven++;
            else out.tacticalFieldOscillationsUnjustified++;
          }
        }
        if (prevVal && hist.length === 0) {
          hist.push({ min: Math.max(0, r.minute - 1), val: prevVal, scoreDiff });
        }
        hist.push({ min: r.minute, val: strVal, scoreDiff });
        fieldHist.set(field, hist);
      }

      if (r.decision.changes.mentality) {
        const curRank = MENTALITY_RANK[snap.ownTeam.tactics.mentality] ?? 1;
        const nextRank = MENTALITY_RANK[r.decision.changes.mentality] ?? curRank;
        const mentDelta = nextRank - curRank;
        if (
          prevExecutedTac &&
          r.minute - prevExecutedTac.min <= 20 &&
          mentDelta !== 0 &&
          prevExecutedTac.mentDelta !== 0 &&
          Math.sign(mentDelta) !== Math.sign(prevExecutedTac.mentDelta) &&
          !isScoreDriven &&
          prevExecutedTac.scoreDiff === scoreDiff
        ) {
          out.contradictorySequences++;
        }
        prevExecutedTac = { min: r.minute, scoreDiff, mentDelta };
      }
    }
  }

  return out;
}

/**
 * Pure aggregator for one team-match. Ensures zero double counting between formation_change
 * and substitution.newFormation and separates proposed/approved/rejected/executed lifecycles.
 */
export function recordTeamMatchIntoMetrics(
  m: AdequacyMetrics,
  records: readonly CoachDecisionRecord[],
  snapshotsByEval: ReadonlyMap<string, CoachMatchSnapshot>,
  totalMatchSubsUsed: number,
  coachStyle?: ClubStaffCoach['style'],
): void {
  const prev: CoachDecisionRecord[] = [];
  let volInMatch = 0;

  for (const rec of records) {
    m.lifecycle.totalRecords++;
    bump(m.byType, rec.decision.type);

    if (rec.decision.type === 'no_action') {
      m.lifecycle.noAction++;
    } else {
      m.lifecycle.proposedActions++;
      if (rec.accepted) m.lifecycle.approvedActions++;
      else {
        m.lifecycle.rejectedActions++;
        bump(m.lifecycle.rejectionReasons, rec.rejectionReason ?? 'unknown');
      }
      if (rec.executed) {
        m.lifecycle.executedActions++;
        bump(m.executedByType, rec.decision.type);
      } else if (rec.accepted) {
        m.lifecycle.approvedNotExecutedActions++;
      }
    }

    const snap = snapshotsByEval.get(rec.evaluationId);
    if (!snap) {
      m.lifecycle.missingSnapshots++;
    } else {
      const integ = inspectSnapshotIntegrity(snap);
      for (const v of integ.violations) {
        m.integrityViolations++;
        bump(m.integrityViolationTypes, v);
      }
      for (const e of integ.legitimateExceptions) {
        m.legitimateExceptions++;
        bump(m.legitimateExceptionTypes, e);
      }

      const res = classifyDecisionAdequacy(rec, snap, prev, snapshotsByEval, coachStyle);
      m.classifiedDecisions++;
      if (res.verdict === 'adequate') m.adequate++;
      else if (res.verdict === 'inadequate') {
        m.inadequate++;
        bump(m.inadequateReasons, res.reason);
      } else {
        m.neutral++;
      }
    }

    // Formation & substitution tracking without double counting
    if (rec.decision.type === 'substitution' && rec.executed) {
      volInMatch++;
      m.voluntarySubs++;
      if (rec.decision.newFormation !== undefined) {
        m.formations.reorgNewFormation++;
        m.formations.totalStructuralFormationChanges++;
        const origin = snap?.ownTeam.formation;
        if (origin) {
          bump(m.formations.originFormations, origin);
          bump(m.formations.transitionPairs, `${origin}->${rec.decision.newFormation}`);
        }
        bump(m.formations.targetFormations, rec.decision.newFormation);
      } else if (rec.decision.slotAssignments && rec.decision.slotAssignments.length > 0) {
        m.formations.reorgSameFormation++;
      }
    } else if (rec.decision.type === 'formation_change' && rec.executed) {
      m.formations.conventionalFormationChanges++;
      m.formations.totalStructuralFormationChanges++;
      const origin = snap?.ownTeam.formation;
      if (origin) {
        bump(m.formations.originFormations, origin);
        bump(m.formations.transitionPairs, `${origin}->${rec.decision.newFormation}`);
      }
      bump(m.formations.targetFormations, rec.decision.newFormation);
    }

    prev.push(rec);
  }

  m.forcedSubs += Math.max(0, totalMatchSubsUsed - volInMatch);

  const osc = detectTacticalOscillations(records, snapshotsByEval);
  m.oscillations.mentalityOscillationsUnjustified += osc.mentalityOscillationsUnjustified;
  m.oscillations.mentalityOscillationsScoreDriven += osc.mentalityOscillationsScoreDriven;
  m.oscillations.tacticalFieldOscillationsUnjustified += osc.tacticalFieldOscillationsUnjustified;
  m.oscillations.tacticalFieldOscillationsScoreDriven += osc.tacticalFieldOscillationsScoreDriven;
  m.oscillations.formationReversals += osc.formationReversals;
  m.oscillations.repeatedStructuralWithin30m += osc.repeatedStructuralWithin30m;
  m.oscillations.contradictorySequences += osc.contradictorySequences;
  m.oscillations.postGoalEvaluations += osc.postGoalEvaluations;
  m.oscillations.postGoalNoAction += osc.postGoalNoAction;
}

function buildProfile(
  clubId: string,
  side: 'home' | 'away',
  style: ClubStaffCoach['style'],
  competencies: { perception: number; judgment: number; execution: number },
  personalityTraits?: CoachPersonalityTraits,
  name?: string,
): CoachMatchProfile {
  return buildCoachMatchProfile(
    {
      name: name ?? `Val ${style}`,
      style,
      rating: Math.round((competencies.perception + competencies.judgment + competencies.execution) / 3),
      preferredFormation: '4-3-3',
      weeklyWage: 50_000,
      trust: 75,
      competencies,
      personalityTraits,
    },
    { clubId, side, season: 1, isUserClub: side === 'home' },
  );
}

function runCohort(
  fixtures: Fixture[],
  stateClubs: ReturnType<typeof createNewGameState>['clubs'],
  statePlayers: ReturnType<typeof createNewGameState>['players'],
  seeds: number[],
  makeHomeCoach: (clubId: string) => CoachMatchProfile,
  makeAwayCoach?: (clubId: string) => CoachMatchProfile,
): AdequacyMetrics {
  const m = emptyMetrics();
  let sumXgFor = 0;
  let sumXgAgainst = 0;
  let sumPoss = 0;
  let matches = 0;

  for (let i = 0; i < seeds.length; i++) {
    const fx = fixtures[i % fixtures.length];
    const homeCoach = makeHomeCoach(fx.homeClubId);
    const awayCoach = makeAwayCoach ? makeAwayCoach(fx.awayClubId) : undefined;
    const snapshotsByEval = new Map<string, CoachMatchSnapshot>();

    const out = simulateMatch(fx, stateClubs, statePlayers, {
      season: 1,
      worldSeed: seeds[i],
      homeCoach,
      awayCoach,
      onSnapshotObservation: (snap) => {
        if (snap.ownSide === 'home') {
          snapshotsByEval.set(snap.evaluationId, snap as unknown as CoachMatchSnapshot);
        }
      },
    });

    matches++;
    sumXgFor += out.homeXg;
    sumXgAgainst += out.awayXg;
    sumPoss += out.report?.teamStats.home.possessionPct ?? 50;

    recordTeamMatchIntoMetrics(
      m,
      out.coachMemory!.home.records,
      snapshotsByEval,
      out.report?.teamStats.home.substitutionsUsed ?? 0,
      homeCoach.style,
    );
  }

  m.avgXgFor = Number((sumXgFor / Math.max(1, matches)).toFixed(3));
  m.avgXgAgainst = Number((sumXgAgainst / Math.max(1, matches)).toFixed(3));
  m.avgPossession = Number((sumPoss / Math.max(1, matches)).toFixed(2));
  return m;
}

function formatCohortRow(label: string, m: AdequacyMetrics, matches: number) {
  return {
    cohort: label,
    matches,
    classifiedDenominator: m.classifiedDecisions,
    missingSnapshots: m.lifecycle.missingSnapshots,
    adequatePct: pct(m.adequate, m.classifiedDecisions),
    inadequatePct: pct(m.inadequate, m.classifiedDecisions),
    neutralPct: pct(m.neutral, m.classifiedDecisions),
    noActionPct: pct(m.lifecycle.noAction, m.lifecycle.totalRecords),
    proposed: m.lifecycle.proposedActions,
    approved: m.lifecycle.approvedActions,
    rejected: m.lifecycle.rejectedActions,
    executed: m.lifecycle.executedActions,
    approvedNotExecuted: m.lifecycle.approvedNotExecutedActions,
    executedPerMatch: Number((m.lifecycle.executedActions / matches).toFixed(2)),
    volSubsPerMatch: Number((m.voluntarySubs / matches).toFixed(2)),
    tacAdj: m.byType.tactical_adjustment,
    formChg: m.formations.conventionalFormationChanges,
    reorgSame: m.formations.reorgSameFormation,
    reorgNew: m.formations.reorgNewFormation,
    totalFormTransitions: m.formations.totalStructuralFormationChanges,
    roleAdj: m.byType.role_or_position_adjustment,
    oscUnjustified:
      m.oscillations.mentalityOscillationsUnjustified +
      m.oscillations.tacticalFieldOscillationsUnjustified,
    formReversals: m.oscillations.formationReversals,
    integrityViolations: m.integrityViolations,
    avgXgFor: m.avgXgFor,
    avgXgAgainst: m.avgXgAgainst,
    avgPoss: m.avgPossession,
  };
}

function runFullSeasonAudit(worldSeed = 2026) {
  const t0 = performance.now();
  let state = createNewGameState('flamengo', undefined, { worldSeed });
  const m = emptyMetrics();
  let matches = 0;
  let koMatches = 0;
  let sumXgFor = 0;
  let sumXgAgainst = 0;
  let sumPoss = 0;

  const coachIdByClubS1 = new Map<string, string>();
  for (const [clubId, club] of Object.entries(state.clubs)) {
    if (clubId === state.userClubId) continue;
    const p = buildCoachMatchProfile(buildDeterministicOpponentCoach(club, state.season, worldSeed), {
      clubId,
      side: 'away',
      season: state.season,
      isUserClub: false,
    });
    coachIdByClubS1.set(clubId, p.coachId);
  }

  while (state.currentRound <= Math.max(...state.fixtures.map((f) => f.round))) {
    const userFx = state.fixtures.find(
      (f) =>
        f.round === state.currentRound &&
        !f.played &&
        (f.homeClubId === state.userClubId || f.awayClubId === state.userClubId),
    );
    if (!userFx) {
      state = advanceRoundAndSimulateOthers(state);
      continue;
    }

    const userSide: 'home' | 'away' = userFx.homeClubId === state.userClubId ? 'home' : 'away';
    const sorted = state.standings[userFx.leagueId] ? sortLeagueStandings(state.standings[userFx.leagueId]) : [];
    const rankOf = (id: string) => {
      const idx = sorted.findIndex((s) => s.clubId === id);
      return idx >= 0 ? idx + 1 : undefined;
    };

    const homeCoach = buildCoachMatchProfile(
      userSide === 'home'
        ? state.owner.coach
        : buildDeterministicOpponentCoach(state.clubs[userFx.homeClubId], state.season, worldSeed),
      { clubId: userFx.homeClubId, side: 'home', season: state.season, isUserClub: userSide === 'home' },
    );
    const awayCoach = buildCoachMatchProfile(
      userSide === 'away'
        ? state.owner.coach
        : buildDeterministicOpponentCoach(state.clubs[userFx.awayClubId], state.season, worldSeed),
      { clubId: userFx.awayClubId, side: 'away', season: state.season, isUserClub: userSide === 'away' },
    );

    const snaps = new Map<string, CoachMatchSnapshot>();
    const sim = simulateMatch(userFx, state.clubs, state.players, {
      season: state.season,
      worldSeed,
      competitionName: userFx.competitionName || 'Campeonato',
      stageName: userFx.stageName || `Rodada ${userFx.round}`,
      homeRank: rankOf(userFx.homeClubId),
      awayRank: rankOf(userFx.awayClubId),
      leagueSize: sorted.length || undefined,
      includeFullReport: true,
      homeCoach,
      awayCoach,
      onSnapshotObservation: (snap) => {
        if (snap.ownSide === userSide) {
          snaps.set(snap.evaluationId, snap as unknown as CoachMatchSnapshot);
        }
      },
    });

    matches++;
    if (userFx.isKnockout) koMatches++;
    sumXgFor += userSide === 'home' ? sim.homeXg : sim.awayXg;
    sumXgAgainst += userSide === 'home' ? sim.awayXg : sim.homeXg;
    sumPoss += sim.report?.teamStats[userSide].possessionPct ?? 50;

    recordTeamMatchIntoMetrics(
      m,
      sim.coachMemory![userSide].records,
      snaps,
      sim.report?.teamStats[userSide].substitutionsUsed ?? 0,
      (userSide === 'home' ? homeCoach : awayCoach).style,
    );

    state = advanceRoundAndSimulateOthers(state, userFx.id, sim);
  }

  const nextState = startNextSeason(state);
  let preservedCoachIds = 0;
  let totalOpp = 0;
  for (const [clubId, club] of Object.entries(nextState.clubs)) {
    if (clubId === state.userClubId) continue;
    totalOpp++;
    const p2 = buildCoachMatchProfile(
      buildDeterministicOpponentCoach(club, nextState.season, worldSeed),
      { clubId, side: 'away', season: nextState.season, isUserClub: false },
    );
    if (p2.coachId === coachIdByClubS1.get(clubId)) preservedCoachIds++;
  }

  return {
    scope: 'full_ecosystem_season_92_clubs',
    seasonsSimulated: 1,
    totalWorldFixtures: state.fixtures.length,
    userClubMatches: matches,
    userKnockoutMatches: koMatches,
    elapsedMs: Math.round(performance.now() - t0),
    opponentCoachIdContinuity: `${preservedCoachIds}/${totalOpp}`,
    avgXgFor: Number((sumXgFor / Math.max(1, matches)).toFixed(3)),
    avgXgAgainst: Number((sumXgAgainst / Math.max(1, matches)).toFixed(3)),
    avgPossession: Number((sumPoss / Math.max(1, matches)).toFixed(2)),
    lifecycle: m.lifecycle,
    denominators: {
      totalRecords: m.lifecycle.totalRecords,
      proposedActions: m.lifecycle.proposedActions,
      classifiedDecisions: m.classifiedDecisions,
      userClubMatches: matches,
    },
    adequatePct: pct(m.adequate, m.classifiedDecisions),
    inadequatePct: pct(m.inadequate, m.classifiedDecisions),
    neutralPct: pct(m.neutral, m.classifiedDecisions),
    noActionPct: pct(m.lifecycle.noAction, m.lifecycle.totalRecords),
    formations: m.formations,
    oscillations: m.oscillations,
    integrityViolations: m.integrityViolations,
    integrityViolationTypes: m.integrityViolationTypes,
    legitimateExceptions: m.legitimateExceptions,
    legitimateExceptionTypes: m.legitimateExceptionTypes,
    voluntarySubs: m.voluntarySubs,
    forcedSubs: m.forcedSubs,
  };
}

function main() {
  const baseState = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const brAFixtures = baseState.fixtures.filter((f) => f.leagueId === 'br_a' && !f.isKnockout).slice(0, 30);

  const abSeeds = Array.from({ length: 60 }, (_, i) => 50000 + i * 17);
  const styleSeeds = Array.from({ length: 40 }, (_, i) => 70000 + i * 19);
  const stressSeeds = Array.from({ length: 150 }, (_, i) => 90000 + i * 23);

  const baselineAway = (clubId: string) =>
    buildProfile(clubId, 'away', 'Equilibrado', { perception: 75, judgment: 75, execution: 75 }, undefined, 'Away Baseline');

  // 1. Isolated Paired A/B Competency Cohorts (N = 60 each)
  const percHigh = runCohort(brAFixtures, baseState.clubs, baseState.players, abSeeds, (id) =>
    buildProfile(id, 'home', 'Equilibrado', { perception: 92, judgment: 75, execution: 75 }, undefined, 'Perc High'),
    baselineAway,
  );
  const percLow = runCohort(brAFixtures, baseState.clubs, baseState.players, abSeeds, (id) =>
    buildProfile(id, 'home', 'Equilibrado', { perception: 45, judgment: 75, execution: 75 }, undefined, 'Perc Low'),
    baselineAway,
  );
  const judgHigh = runCohort(brAFixtures, baseState.clubs, baseState.players, abSeeds, (id) =>
    buildProfile(id, 'home', 'Equilibrado', { perception: 75, judgment: 92, execution: 75 }, undefined, 'Judg High'),
    baselineAway,
  );
  const judgLow = runCohort(brAFixtures, baseState.clubs, baseState.players, abSeeds, (id) =>
    buildProfile(id, 'home', 'Equilibrado', { perception: 75, judgment: 45, execution: 75 }, undefined, 'Judg Low'),
    baselineAway,
  );
  const execHigh = runCohort(brAFixtures, baseState.clubs, baseState.players, abSeeds, (id) =>
    buildProfile(id, 'home', 'Ofensivo', { perception: 75, judgment: 75, execution: 95 }, undefined, 'Exec High'),
    baselineAway,
  );
  const execLow = runCohort(brAFixtures, baseState.clubs, baseState.players, abSeeds, (id) =>
    buildProfile(id, 'home', 'Ofensivo', { perception: 75, judgment: 75, execution: 45 }, undefined, 'Exec Low'),
    baselineAway,
  );

  // 2. Isolated Styles & Personalities (N = 40 each)
  const styleOfensivo = runCohort(brAFixtures, baseState.clubs, baseState.players, styleSeeds, (id) =>
    buildProfile(id, 'home', 'Ofensivo', { perception: 80, judgment: 80, execution: 80 }),
    baselineAway,
  );
  const styleDefesa = runCohort(brAFixtures, baseState.clubs, baseState.players, styleSeeds, (id) =>
    buildProfile(id, 'home', 'Defesa Sólida', { perception: 80, judgment: 80, execution: 80 }),
    baselineAway,
  );
  const stylePosse = runCohort(brAFixtures, baseState.clubs, baseState.players, styleSeeds, (id) =>
    buildProfile(id, 'home', 'Posse & Base', { perception: 80, judgment: 80, execution: 80 }),
    baselineAway,
  );
  const styleEq = runCohort(brAFixtures, baseState.clubs, baseState.players, styleSeeds, (id) =>
    buildProfile(id, 'home', 'Equilibrado', { perception: 80, judgment: 80, execution: 80 }),
    baselineAway,
  );
  const persConservative = runCohort(brAFixtures, baseState.clubs, baseState.players, styleSeeds, (id) =>
    buildProfile(
      id,
      'home',
      'Equilibrado',
      { perception: 80, judgment: 80, execution: 80 },
      { riskAppetite: 20, patience: 90, adaptability: 30, demandingness: 35 },
      'Conservador/Paciente',
    ),
    baselineAway,
  );
  const persBold = runCohort(brAFixtures, baseState.clubs, baseState.players, styleSeeds, (id) =>
    buildProfile(
      id,
      'home',
      'Equilibrado',
      { perception: 80, judgment: 80, execution: 80 },
      { riskAppetite: 90, patience: 20, adaptability: 85, demandingness: 85 },
      'Ousado/Reativo',
    ),
    baselineAway,
  );

  // 3. Isolated Stress Cohort (150 matches, 300 team-matches, ALL snapshot integrity checks)
  const stressMetrics = emptyMetrics();
  const injuryByFamily: Record<InjuryFamily, number> = {
    muscular: 0,
    contusion: 0,
    ligament_joint: 0,
  };
  const injuryBySeverity: Record<InjurySeverity, number> = {
    discomfort: 0,
    monitoring: 0,
    incapacitating: 0,
    long_term: 0,
  };
  let recurrenceCount = 0;
  let totalMatchesSubbed = 0;
  const durationsMs: number[] = [];

  for (let i = 0; i < stressSeeds.length; i++) {
    const fx = brAFixtures[i % brAFixtures.length];
    const snapsBySide: Record<'home' | 'away', Map<string, CoachMatchSnapshot>> = {
      home: new Map(),
      away: new Map(),
    };
    const t0 = performance.now();
    const out = simulateMatch(fx, baseState.clubs, baseState.players, {
      season: 1,
      worldSeed: stressSeeds[i],
      includeFullReport: true,
      onSnapshotObservation: (snap) => {
        snapsBySide[snap.ownSide].set(snap.evaluationId, snap as unknown as CoachMatchSnapshot);
      },
    });
    durationsMs.push(performance.now() - t0);

    for (const st of Object.values(out.playerMatchStats)) {
      if (st.injuryDetail) {
        injuryByFamily[st.injuryDetail.family]++;
        injuryBySeverity[st.injuryDetail.severity]++;
        if (st.injuryDetail.isRecurrence) recurrenceCount++;
      }
    }

    for (const side of ['home', 'away'] as const) {
      const mem = out.coachMemory![side];
      const usedSubs = out.report?.teamStats[side].substitutionsUsed ?? 0;
      totalMatchesSubbed += usedSubs;
      recordTeamMatchIntoMetrics(
        stressMetrics,
        mem.records,
        snapsBySide[side],
        usedSubs,
        out.coachProfiles?.[side].style,
      );
    }
  }

  // Determinism check (10 paired replays)
  let determinismMismatches = 0;
  for (let i = 0; i < 10; i++) {
    const fx = brAFixtures[i % brAFixtures.length];
    const seed = 95000 + i * 31;
    const rA = simulateMatch(fx, baseState.clubs, baseState.players, { season: 1, worldSeed: seed });
    const rB = simulateMatch(fx, baseState.clubs, baseState.players, { season: 1, worldSeed: seed });
    if (
      rA.homeGoals !== rB.homeGoals ||
      rA.awayGoals !== rB.awayGoals ||
      JSON.stringify(rA.coachMemory) !== JSON.stringify(rB.coachMemory)
    ) {
      determinismMismatches++;
    }
  }

  durationsMs.sort((a, b) => a - b);
  const p50 = durationsMs[Math.floor(durationsMs.length * 0.5)];
  const p95 = durationsMs[Math.floor(durationsMs.length * 0.95)];
  const avgMs = durationsMs.reduce((a, b) => a + b, 0) / durationsMs.length;

  // 4. Separate Full-Season Audit (92 clubs + season rollover coachId continuity)
  const fullSeasonAudit = runFullSeasonAudit(2026);

  const summary = {
    isolatedCompetencyAB: [
      formatCohortRow('Percepção 92', percHigh, abSeeds.length),
      formatCohortRow('Percepção 45', percLow, abSeeds.length),
      formatCohortRow('Julgamento 92', judgHigh, abSeeds.length),
      formatCohortRow('Julgamento 45', judgLow, abSeeds.length),
      formatCohortRow('Execução 95', execHigh, abSeeds.length),
      formatCohortRow('Execução 45', execLow, abSeeds.length),
    ],
    isolatedStylesAndPersonalities: [
      formatCohortRow('Estilo: Ofensivo', styleOfensivo, styleSeeds.length),
      formatCohortRow('Estilo: Defesa Sólida', styleDefesa, styleSeeds.length),
      formatCohortRow('Estilo: Posse & Base', stylePosse, styleSeeds.length),
      formatCohortRow('Estilo: Equilibrado', styleEq, styleSeeds.length),
      formatCohortRow('Pers: Conservador/Paciente', persConservative, styleSeeds.length),
      formatCohortRow('Pers: Ousado/Reativo', persBold, styleSeeds.length),
    ],
    isolatedStressCohort150Matches: {
      scope: 'isolated_matches',
      matches: stressSeeds.length,
      coachTeamMatches: stressSeeds.length * 2,
      denominators: {
        totalRecords: stressMetrics.lifecycle.totalRecords,
        proposedActions: stressMetrics.lifecycle.proposedActions,
        classifiedDecisions: stressMetrics.classifiedDecisions,
        coachTeamMatches: stressSeeds.length * 2,
      },
      integrity: {
        violations: stressMetrics.integrityViolations,
        violationTypes: stressMetrics.integrityViolationTypes,
        legitimateExceptions: stressMetrics.legitimateExceptions,
        legitimateExceptionTypes: stressMetrics.legitimateExceptionTypes,
      },
      determinism: {
        replaysChecked: 10,
        mismatches: determinismMismatches,
      },
      injuries: {
        total: injuryByFamily.muscular + injuryByFamily.contusion + injuryByFamily.ligament_joint,
        perMatch: Number(
          (
            (injuryByFamily.muscular + injuryByFamily.contusion + injuryByFamily.ligament_joint) /
            stressSeeds.length
          ).toFixed(3),
        ),
        byFamily: injuryByFamily,
        bySeverity: injuryBySeverity,
        recurrences: recurrenceCount,
      },
      decisions: {
        lifecycle: stressMetrics.lifecycle,
        noActionPct: pct(stressMetrics.lifecycle.noAction, stressMetrics.lifecycle.totalRecords),
        executedPerCoachMatch: Number(
          (stressMetrics.lifecycle.executedActions / (stressSeeds.length * 2)).toFixed(2),
        ),
        byType: stressMetrics.byType,
        executedByType: stressMetrics.executedByType,
        voluntarySubsTotal: stressMetrics.voluntarySubs,
        forcedSubsTotal: stressMetrics.forcedSubs,
        avgTotalSubsPerTeam: Number((totalMatchesSubbed / (stressSeeds.length * 2)).toFixed(2)),
        formations: stressMetrics.formations,
        oscillations: stressMetrics.oscillations,
      },
      performanceMs: {
        avg: Number(avgMs.toFixed(2)),
        p50: Number(p50.toFixed(2)),
        p95: Number(p95.toFixed(2)),
      },
    },
    fullSeasonAudit,
    inadequateBreakdownAB: {
      percHigh: percHigh.inadequateReasons,
      percLow: percLow.inadequateReasons,
      judgHigh: judgHigh.inadequateReasons,
      judgLow: judgLow.inadequateReasons,
    },
  };

  console.log(JSON.stringify(summary, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
