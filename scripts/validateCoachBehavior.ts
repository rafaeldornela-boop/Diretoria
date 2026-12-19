import { createNewGameState } from '../src/engine/seasonEngine';
import { simulateMatch } from '../src/engine/matchSimulationEngine';
import { buildCoachMatchProfile } from '../src/engine/coachDecisionInfrastructure';
import type { CoachDecisionRecord, CoachMatchProfile, CoachMatchSnapshot } from '../src/types/coachDecision';
import type { ClubStaffCoach, CoachPersonalityTraits, Fixture, FormationKey, InjuryFamily, InjurySeverity } from '../src/types/game';

interface AdequacyMetrics {
  totalDecisions: number;
  adequate: number;
  inadequate: number;
  neutral: number;
  byType: Record<string, number>;
  inadequateReasons: Record<string, number>;
  noActionCount: number;
  voluntarySubs: number;
  forcedSubs: number;
  formationChoices: Record<string, number>;
  avgXgFor: number;
  avgXgAgainst: number;
  avgPossession: number;
}

function emptyMetrics(): AdequacyMetrics {
  return {
    totalDecisions: 0,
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
    inadequateReasons: {},
    noActionCount: 0,
    voluntarySubs: 0,
    forcedSubs: 0,
    formationChoices: {},
    avgXgFor: 0,
    avgXgAgainst: 0,
    avgPossession: 0,
  };
}

function bump(map: Record<string, number>, key: string) {
  map[key] = (map[key] ?? 0) + 1;
}

/**
 * Ex-ante objective decision adequacy classifier (does NOT rely on final scoreline).
 * Evaluates coherence between the ground-truth match snapshot at decision time and the chosen action.
 */
function classifyDecisionAdequacy(
  rec: CoachDecisionRecord,
  snap: CoachMatchSnapshot,
  prevRecords: CoachDecisionRecord[],
): { verdict: 'adequate' | 'inadequate' | 'neutral'; reason: string } {
  const { decision, minute } = rec;
  const { ownTeam, opponentTeam, scoreDiff, deltaFromPrevious } = snap;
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
    minute >= 45 &&
    ownTeam.momentaryStats.shots <= 3 &&
    ownTeam.momentaryStats.xg <= 0.25 &&
    (deltaFromPrevious?.shotsForDelta ?? 1) <= 1;

  const hasCriticalNeed =
    severeFatigue.length > 0 ||
    highDisciplinaryRisk.length > 0 ||
    carryingDiscomfort.some((p) => p.injurySeverity === 'monitoring') ||
    (heavyPressure && scoreDiff <= 0 && minute >= 45) ||
    (scoreDiff < 0 && minute >= 70 && attackingStagnation);

  const hasAnyRealSignal =
    hasCriticalNeed ||
    moderateFatigue.length > 0 ||
    severeUnderperf.length > 0 ||
    carryingDiscomfort.length > 0 ||
    heavyPressure ||
    attackingStagnation ||
    (scoreDiff !== 0 && minute >= 65);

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

  // Check churn / repetition within 10 minutes
  const recentSameType = prevRecords.find(
    (p) => p.executed && p.decision.type === decision.type && minute - p.minute <= 10,
  );
  if (recentSameType && decision.type === 'formation_change') {
    return { verdict: 'inadequate', reason: 'formation_churn' };
  }

  if (decision.type === 'tactical_adjustment') {
    const c = decision.changes;
    // Score-tactics contradiction
    if (scoreDiff < 0 && minute >= 70 && c.mentality === 'defensiva') {
      return { verdict: 'inadequate', reason: 'contradiction_defensive_when_trailing' };
    }
    if (scoreDiff >= 2 && minute >= 75 && c.mentality === 'pressao_total' && ownTeam.averageFitness < 78) {
      return { verdict: 'inadequate', reason: 'contradiction_allout_when_leading_tired' };
    }
    if (!hasAnyRealSignal && minute < 55) {
      return { verdict: 'inadequate', reason: 'false_positive_tactical_adjustment' };
    }
    return { verdict: 'adequate', reason: 'coherent_tactical_adjustment' };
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
    if (outP.fitness >= 84 && outP.livePerformanceScore >= 6.8 && !outP.injured && outP.stats.yellowCards === 0 && minute < 65) {
      return { verdict: 'inadequate', reason: 'unnecessary_early_sub' };
    }
    return { verdict: 'adequate', reason: 'coherent_substitution' };
  }

  if (decision.type === 'formation_change') {
    if (!hasAnyRealSignal && minute < 45) {
      return { verdict: 'inadequate', reason: 'premature_formation_change' };
    }
    return { verdict: 'adequate', reason: 'coherent_formation_change' };
  }

  // role_or_position_adjustment
  if (!hasAnyRealSignal && minute < 35) {
    return { verdict: 'inadequate', reason: 'premature_role_adjustment' };
  }
  return { verdict: 'adequate', reason: 'coherent_role_adjustment' };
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

    const records = out.coachMemory!.home.records;
    const prev: CoachDecisionRecord[] = [];
    for (const rec of records) {
      m.totalDecisions++;
      bump(m.byType, rec.decision.type);
      if (rec.decision.type === 'no_action') m.noActionCount++;
      if (rec.decision.type === 'substitution' && rec.executed) m.voluntarySubs++;
      if (rec.decision.type === 'formation_change' && rec.executed) {
        bump(m.formationChoices, rec.decision.newFormation);
      }
      const snap = snapshotsByEval.get(rec.evaluationId);
      if (snap) {
        const res = classifyDecisionAdequacy(rec, snap, prev);
        if (res.verdict === 'adequate') m.adequate++;
        else if (res.verdict === 'inadequate') {
          m.inadequate++;
          bump(m.inadequateReasons, res.reason);
        } else m.neutral++;
      }
      prev.push(rec);
    }

    const totalSubs = out.report?.teamStats.home.substitutionsUsed ?? 0;
    const volInMatch = records.filter((r) => r.decision.type === 'substitution' && r.executed).length;
    m.forcedSubs += Math.max(0, totalSubs - volInMatch);
  }

  m.avgXgFor = Number((sumXgFor / Math.max(1, matches)).toFixed(3));
  m.avgXgAgainst = Number((sumXgAgainst / Math.max(1, matches)).toFixed(3));
  m.avgPossession = Number((sumPoss / Math.max(1, matches)).toFixed(2));
  return m;
}

function pct(n: number, d: number): string {
  return d === 0 ? '0.0%' : `${((n / d) * 100).toFixed(1)}%`;
}

function formatCohortRow(label: string, m: AdequacyMetrics, matches: number) {
  return {
    cohort: label,
    matches,
    adequatePct: pct(m.adequate, m.totalDecisions),
    inadequatePct: pct(m.inadequate, m.totalDecisions),
    noActionPct: pct(m.noActionCount, m.totalDecisions),
    interventionsPerMatch: Number(((m.totalDecisions - m.noActionCount) / matches).toFixed(2)),
    volSubsPerMatch: Number((m.voluntarySubs / matches).toFixed(2)),
    tacAdj: m.byType.tactical_adjustment,
    formChg: m.byType.formation_change,
    roleAdj: m.byType.role_or_position_adjustment,
    avgXgFor: m.avgXgFor,
    avgXgAgainst: m.avgXgAgainst,
    avgPoss: m.avgPossession,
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

  // 1. Paired A/B Competency Cohorts (N = 60 each)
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

  // 2. Styles & Personalities (N = 40 each)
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

  // 3. Injuries, Formations, Integrity & Performance Benchmark (N = 150 matches, both coaches)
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
  let integrityViolations = 0;
  const formationDist: Record<string, number> = {};
  const decisionDist: Record<string, number> = {
    no_action: 0,
    substitution: 0,
    tactical_adjustment: 0,
    formation_change: 0,
    role_or_position_adjustment: 0,
  };
  let totalCoachDecisions = 0;
  let totalVolSubs = 0;
  let totalForcedSubs = 0;
  let totalMatchesSubbed = 0;
  const durationsMs: number[] = [];

  for (let i = 0; i < stressSeeds.length; i++) {
    const fx = brAFixtures[i % brAFixtures.length];
    const t0 = performance.now();
    const out = simulateMatch(fx, baseState.clubs, baseState.players, {
      season: 1,
      worldSeed: stressSeeds[i],
      includeFullReport: true,
    });
    durationsMs.push(performance.now() - t0);

    // Injuries from playerMatchStats (unique per player per match)
    for (const st of Object.values(out.playerMatchStats)) {
      if (st.injuryDetail) {
        injuryByFamily[st.injuryDetail.family]++;
        injuryBySeverity[st.injuryDetail.severity]++;
        if (st.injuryDetail.isRecurrence) recurrenceCount++;
      }
    }

    for (const side of ['home', 'away'] as const) {
      const mem = out.coachMemory![side];
      let volSubs = 0;
      for (const r of mem.records) {
        totalCoachDecisions++;
        bump(decisionDist, r.decision.type);
        if (r.decision.type === 'substitution' && r.executed) volSubs++;
        if (r.decision.type === 'formation_change' && r.executed) {
          bump(formationDist, r.decision.newFormation);
        }
      }
      totalVolSubs += volSubs;
      const usedSubs = out.report?.teamStats[side].substitutionsUsed ?? 0;
      totalMatchesSubbed += usedSubs;
      totalForcedSubs += Math.max(0, usedSubs - volSubs);

      // Integrity checks on final snapshot
      const own = mem.lastSnapshot!.ownTeam;
      const active = own.players.filter((p) => p.onPitch);
      if (active.length > 11) integrityViolations++;
      if (new Set(active.map((p) => p.playerId)).size !== active.length) integrityViolations++;
      if (new Set(active.map((p) => p.slotIndex)).size !== active.length) integrityViolations++;
      if (active.some((p) => p.sentOff || p.incapacitated)) integrityViolations++;
      if (own.substitutionsUsed > 5) integrityViolations++;
    }
  }

  durationsMs.sort((a, b) => a - b);
  const p50 = durationsMs[Math.floor(durationsMs.length * 0.5)];
  const p95 = durationsMs[Math.floor(durationsMs.length * 0.95)];
  const avgMs = durationsMs.reduce((a, b) => a + b, 0) / durationsMs.length;

  const summary = {
    competencyAB: [
      formatCohortRow('Percepção 92', percHigh, abSeeds.length),
      formatCohortRow('Percepção 45', percLow, abSeeds.length),
      formatCohortRow('Julgamento 92', judgHigh, abSeeds.length),
      formatCohortRow('Julgamento 45', judgLow, abSeeds.length),
      formatCohortRow('Execução 95', execHigh, abSeeds.length),
      formatCohortRow('Execução 45', execLow, abSeeds.length),
    ],
    stylesAndPersonalities: [
      formatCohortRow('Estilo: Ofensivo', styleOfensivo, styleSeeds.length),
      formatCohortRow('Estilo: Defesa Sólida', styleDefesa, styleSeeds.length),
      formatCohortRow('Estilo: Posse & Base', stylePosse, styleSeeds.length),
      formatCohortRow('Estilo: Equilibrado', styleEq, styleSeeds.length),
      formatCohortRow('Pers: Conservador/Paciente', persConservative, styleSeeds.length),
      formatCohortRow('Pers: Ousado/Reativo', persBold, styleSeeds.length),
    ],
    stressCohort150Matches: {
      matches: stressSeeds.length,
      coachTeamMatches: stressSeeds.length * 2,
      integrityViolations,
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
        total: totalCoachDecisions,
        noActionPct: pct(decisionDist.no_action, totalCoachDecisions),
        interventionsPerCoachMatch: Number(
          ((totalCoachDecisions - decisionDist.no_action) / (stressSeeds.length * 2)).toFixed(2),
        ),
        byType: decisionDist,
        voluntarySubsTotal: totalVolSubs,
        forcedSubsTotal: totalForcedSubs,
        avgTotalSubsPerTeam: Number((totalMatchesSubbed / (stressSeeds.length * 2)).toFixed(2)),
        formationChoicesExecuted: formationDist,
      },
      performanceMs: {
        avg: Number(avgMs.toFixed(2)),
        p50: Number(p50.toFixed(2)),
        p95: Number(p95.toFixed(2)),
      },
    },
    inadequateBreakdownAB: {
      percHigh: percHigh.inadequateReasons,
      percLow: percLow.inadequateReasons,
      judgHigh: judgHigh.inadequateReasons,
      judgLow: judgLow.inadequateReasons,
    },
  };

  console.log(JSON.stringify(summary, null, 2));
}

main();
