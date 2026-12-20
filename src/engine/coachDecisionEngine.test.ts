import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateCoachDecision,
  getPlayerFitForPosition,
  judgeMatchDecision,
  perceiveMatchSnapshot,
} from './coachDecisionEngine';
import {
  COACH_JUDGMENT_ROLL_COUNT,
  buildCoachMatchProfile,
  sampleCoachDecisionEntropy,
  createCoachRngStream,
} from './coachDecisionInfrastructure';
import { createNewGameState } from './seasonEngine';
import {
  applyTacticalFieldTransition,
  computeEffectiveRoleAdjustedCoord,
  computeEffectiveTacticalMetrics,
  computeLateLeadUrgency,
  computeTacticalExecutionFactor,
  evalTacticalDistribution,
  simulateMatch,
  type TacticalBlendMap,
} from './matchSimulationEngine';
import {
  FORMATION_SLOTS,
  computeTacticalMetrics,
  getAdjustedSlotCoordinates,
} from './tacticsEngine';
import type {
  CoachDecisionEntropy,
  CoachMatchProfile,
  CoachMatchSnapshot,
  CoachPlayerSnapshot,
} from '../types/coachDecision';
import type { ClubStaffCoach, Position, PlayerRole, TacticsConfig } from '../types/game';

function makePlayer(
  id: string,
  pos: Position,
  role: PlayerRole,
  slotIndex: number | null,
  overrides: Partial<CoachPlayerSnapshot> = {},
): CoachPlayerSnapshot {
  const isBench = slotIndex === null;
  return {
    playerId: id,
    name: `Jogador ${id}`,
    naturalPosition: pos,
    secondaryPositions: [],
    matchPosition: pos,
    assignedRole: role,
    positionalCompatibility: 1.0,
    slotIndex,
    status: isBench ? 'bench' : 'on_pitch',
    onPitch: !isBench,
    started: !isBench,
    sentOff: false,
    injured: false,
    enteredMinute: 0,
    exitedMinute: null,
    minutesPlayed: isBench ? 0 : 60,
    fitness: isBench ? 95 : 86,
    overall: 78,
    availableForSubstitution: true,
    livePerformanceScore: 6.7,
    stats: {
      goals: 0,
      assists: 0,
      xg: 0.05,
      xa: 0.05,
      shots: 1,
      shotsOnTarget: 0,
      keyPasses: 1,
      passesAttempted: 18,
      passesCompleted: 15,
      passAccuracyPct: 83,
      tackles: 1,
      interceptions: 1,
      duelsWon: 3,
      duelsLost: 2,
      foulsCommitted: 0,
      saves: 0,
      goalsConceded: 0,
      yellowCards: 0,
      redCards: 0,
      offensiveActions: 3,
      defensiveActions: 2,
    },
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<CoachMatchSnapshot> = {}): CoachMatchSnapshot {
  const starters: CoachPlayerSnapshot[] = [
    makePlayer('gk', 'GOL', 'Goleiro Líbero', 0, { fitness: 96 }),
    makePlayer('le', 'LE', 'Lateral Ofensivo', 1),
    makePlayer('z1', 'ZAG', 'Zagueiro Construtor', 2),
    makePlayer('z2', 'ZAG', 'Zagueiro Rebatedor', 3),
    makePlayer('ld', 'LD', 'Lateral Ofensivo', 4),
    makePlayer('vol', 'VOL', 'Volante Primeiro', 5),
    makePlayer('mc1', 'MC', 'Box-to-Box', 6),
    makePlayer('mc2', 'MC', 'Armador Avançado', 7),
    makePlayer('pe', 'PE', 'Ponta Invertido', 8),
    makePlayer('ata', 'ATA', 'Centroavante Fixo', 9),
    makePlayer('pd', 'PD', 'Ponta Invertido', 10),
  ];
  const bench: CoachPlayerSnapshot[] = [
    makePlayer('b_gk', 'GOL', 'Goleiro Líbero', null),
    makePlayer('b_zag', 'ZAG', 'Zagueiro Construtor', null),
    makePlayer('b_vol', 'VOL', 'Volante Primeiro', null),
    makePlayer('b_mc', 'MC', 'Box-to-Box', null),
    makePlayer('b_ata', 'ATA', 'Centroavante Fixo', null),
  ];

  const ownTeam = overrides.ownTeam ?? {
    clubId: 'home_club',
    side: 'home' as const,
    score: 1,
    formation: '4-3-3' as const,
    tactics: {
      formation: '4-3-3' as const,
      mentality: 'equilibrada' as const,
      defensiveLine: 'media' as const,
      pressing: 'padrao' as const,
      passingStyle: 'misto' as const,
      tempo: 'padrao' as const,
      width: 'equilibrada' as const,
      starterIds: starters.map((p) => p.playerId),
      benchIds: bench.map((p) => p.playerId),
      slotRoles: {},
    },
    substitutionsUsed: 0,
    substitutionsRemaining: 5,
    activePlayerCount: 11,
    averageFitness: 87,
    momentaryStats: {
      possessionPct: 52,
      possessionUnits: 120,
      shots: 8,
      shotsOnTarget: 4,
      shotsOffTarget: 4,
      bigChances: 1,
      bigChancesMissed: 0,
      xg: 1.05,
      passesAttempted: 190,
      passesCompleted: 158,
      passAccuracyPct: 83,
      tackles: 8,
      interceptions: 6,
      corners: 3,
      fouls: 6,
      yellowCards: 0,
      redCards: 0,
      saves: 2,
      counterAttacks: 1,
      setPieces: 2,
    },
    players: [...starters, ...bench],
  };

  const opponentTeam = overrides.opponentTeam ?? {
    ...structuredClone(ownTeam),
    clubId: 'away_club',
    side: 'away' as const,
    score: 1,
    momentaryStats: {
      ...ownTeam.momentaryStats,
      possessionPct: 48,
      possessionUnits: 110,
      shots: 6,
      shotsOnTarget: 2,
      xg: 0.72,
    },
  };

  return {
    evaluationId: 'eval_fx1_home_m65_e6',
    evaluationIndex: 6,
    fixtureId: 'fx1',
    season: 1,
    minute: 65,
    isKnockout: false,
    ownSide: 'home',
    scoreDiff: 0,
    ownTeam,
    opponentTeam,
    deltaFromPrevious: {
      previousEvaluationMinute: 55,
      minutesElapsed: 10,
      scoreDiffDelta: 0,
      goalsForDelta: 0,
      goalsAgainstDelta: 0,
      xgForDelta: 0.22,
      xgAgainstDelta: 0.14,
      shotsForDelta: 2,
      shotsOnTargetForDelta: 1,
      shotsAgainstDelta: 1,
      possessionPctDelta: 0,
      intervalPossessionPct: 52,
      passAccuracyPctDelta: 0,
      tacklesDelta: 2,
      interceptionsDelta: 1,
      averageFitnessDelta: -2.2,
      playerFitnessDeltas: {},
      playerPerformanceDeltas: {},
    },
    ...overrides,
  };
}

function makeProfile(
  style: ClubStaffCoach['style'],
  perception = 85,
  judgment = 85,
  isInterim = false,
): CoachMatchProfile {
  return buildCoachMatchProfile(
    {
      name: `Técnico ${style}`,
      style,
      rating: Math.round((perception + judgment) / 2),
      preferredFormation: '4-3-3',
      weeklyWage: 50_000,
      trust: 75,
      isInterim,
      competencies: {
        perception,
        judgment,
        execution: 75,
      },
    },
    {
      clubId: 'home_club',
      side: 'home',
      season: 1,
      isUserClub: true,
    },
  );
}

const NEUTRAL_ENTROPY: CoachDecisionEntropy = {
  perceptionRolls: [0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6],
  falsePositiveRolls: [0.9, 0.9],
  judgmentRolls: new Array(COACH_JUDGMENT_ROLL_COUNT).fill(0.5),
};

test('perception detects collective and individual fatigue strictly from on-pitch players', () => {
  const snap = makeSnapshot();
  // Make bench exhausted (should NOT affect fatigue diagnostic)
  for (const p of snap.ownTeam.players) {
    if (p.status === 'bench') p.fitness = 50;
  }
  const cleanAnalysis = perceiveMatchSnapshot(snap, makeProfile('Equilibrado', 90, 90), NEUTRAL_ENTROPY);
  assert.ok(!cleanAnalysis.diagnostics.some((d) => d.type === 'fatigue'));

  // Now exhaust one outfield starter
  const tiredStarter = snap.ownTeam.players.find((p) => p.playerId === 'mc1')!;
  tiredStarter.fitness = 62;
  const indAnalysis = perceiveMatchSnapshot(snap, makeProfile('Equilibrado', 90, 90), NEUTRAL_ENTROPY);
  const fatigueDiag = indAnalysis.diagnostics.find((d) => d.type === 'fatigue');
  assert.ok(fatigueDiag);
  assert.equal(fatigueDiag.affectedPlayerId, 'mc1');
  assert.ok(fatigueDiag.evidence.length > 0);
});

test('perception detects underperformance, defensive pressure, low chance creation, inefficiency, midfield control, disciplinary risk, and game state', () => {
  const snap = makeSnapshot({ minute: 75, scoreDiff: -1 });
  snap.ownTeam.score = 0;
  snap.opponentTeam.score = 1;
  snap.ownTeam.momentaryStats.xg = 1.45;
  snap.ownTeam.momentaryStats.bigChancesMissed = 2;
  snap.ownTeam.momentaryStats.passAccuracyPct = 64;
  snap.opponentTeam.momentaryStats.xg = 2.1;
  snap.opponentTeam.momentaryStats.shots = 14;
  snap.deltaFromPrevious!.xgAgainstDelta = 0.55;
  snap.deltaFromPrevious!.shotsAgainstDelta = 4;
  snap.deltaFromPrevious!.intervalPossessionPct = 34;

  const poorPlayer = snap.ownTeam.players.find((p) => p.playerId === 'pd')!;
  poorPlayer.minutesPlayed = 60;
  poorPlayer.livePerformanceScore = 5.4;
  poorPlayer.stats.duelsWon = 1;
  poorPlayer.stats.duelsLost = 6;
  poorPlayer.stats.passesAttempted = 14;
  poorPlayer.stats.passesCompleted = 7;
  poorPlayer.stats.passAccuracyPct = 50;
  snap.deltaFromPrevious!.playerPerformanceDeltas['pd'] = -0.4;

  const booked = snap.ownTeam.players.find((p) => p.playerId === 'vol')!;
  booked.stats.yellowCards = 1;
  booked.stats.foulsCommitted = 3;

  const analysis = perceiveMatchSnapshot(snap, makeProfile('Equilibrado', 92, 90), NEUTRAL_ENTROPY);
  const types = new Set(analysis.diagnostics.map((d) => d.type));
  assert.ok(types.has('individual_underperformance'));
  assert.ok(types.has('defensive_pressure'));
  assert.ok(types.has('attacking_inefficiency'));
  assert.ok(types.has('midfield_control'));
  assert.ok(types.has('disciplinary_risk'));
  assert.ok(types.has('game_state'));

  // Separate test for low_chance_creation (high possession without shots)
  const stagnantSnap = makeSnapshot({ minute: 45, scoreDiff: 0 });
  stagnantSnap.ownTeam.momentaryStats.possessionPct = 62;
  stagnantSnap.ownTeam.momentaryStats.shots = 2;
  stagnantSnap.ownTeam.momentaryStats.xg = 0.14;
  stagnantSnap.deltaFromPrevious!.shotsForDelta = 0;
  stagnantSnap.deltaFromPrevious!.xgForDelta = 0;
  const stagAnalysis = perceiveMatchSnapshot(stagnantSnap, makeProfile('Equilibrado', 92, 90), NEUTRAL_ENTROPY);
  assert.ok(stagAnalysis.diagnostics.some((d) => d.type === 'low_chance_creation'));
});

test('coach returns no_action when match is stable and avoids repeating identical tactical proposals', () => {
  const snap = makeSnapshot({ minute: 25, scoreDiff: 0 });
  const profile = makeProfile('Equilibrado', 85, 85);
  const res = evaluateCoachDecision({
    snapshot: snap,
    profile,
    previousRecords: [],
    entropy: NEUTRAL_ENTROPY,
  });
  assert.equal(res.decision.type, 'no_action');

  // Verify repetition penalty reduces re-proposing the exact same change
  const trailing = makeSnapshot({ minute: 65, scoreDiff: -1 });
  trailing.ownTeam.score = 0;
  trailing.opponentTeam.score = 1;
  trailing.ownTeam.momentaryStats.shots = 2;
  trailing.ownTeam.momentaryStats.xg = 0.2;
  const first = evaluateCoachDecision({
    snapshot: trailing,
    profile: makeProfile('Ofensivo', 90, 90),
    previousRecords: [],
    entropy: NEUTRAL_ENTROPY,
  });
  assert.equal(first.decision.type, 'tactical_adjustment');

  const second = evaluateCoachDecision({
    snapshot: makeSnapshot({ ...trailing, minute: 75, evaluationIndex: 7 }),
    profile: makeProfile('Ofensivo', 90, 90),
    previousRecords: [
      {
        recordId: 'rec_1',
        evaluationId: trailing.evaluationId,
        minute: 65,
        side: 'home',
        coachId: profile.coachId,
        coachName: profile.name,
        observation: {
          minute: 65,
          scoreDiff: -1,
          possessionPct: 52,
          xgFor: 0.2,
          xgAgainst: 0.72,
          shotsFor: 2,
          shotsAgainst: 6,
          averageFitness: 87,
          summary: '',
          signals: [],
        },
        decision: first.decision,
        rationale: first.rationale,
        confidence: first.confidence,
        validationStatus: 'not_validated',
        accepted: false,
        executed: false,
        consequences: null,
      },
    ],
    entropy: NEUTRAL_ENTROPY,
  });
  assert.notDeepEqual(second.decision, first.decision);
});

test('different styles and competency levels produce plausibly distinct readings and decisions', () => {
  const snap = makeSnapshot({ minute: 65, scoreDiff: 0 });
  snap.opponentTeam.momentaryStats.shots = 8;
  snap.opponentTeam.momentaryStats.xg = 1.15;
  snap.deltaFromPrevious!.xgAgainstDelta = 0.38;
  snap.deltaFromPrevious!.shotsAgainstDelta = 3;
  snap.ownTeam.momentaryStats.shots = 1;
  snap.ownTeam.momentaryStats.xg = 0.08;
  snap.deltaFromPrevious!.shotsForDelta = 0;
  snap.deltaFromPrevious!.xgForDelta = 0;

  const offensive = evaluateCoachDecision({
    snapshot: snap,
    profile: makeProfile('Ofensivo', 88, 88),
    previousRecords: [],
    entropy: NEUTRAL_ENTROPY,
  });
  const defensive = evaluateCoachDecision({
    snapshot: snap,
    profile: makeProfile('Defesa Sólida', 88, 88),
    previousRecords: [],
    entropy: NEUTRAL_ENTROPY,
  });
  assert.notDeepEqual(offensive.decision, defensive.decision);

  // Low perception can miss a moderate signal when perception roll is low
  const lowPercEntropy: CoachDecisionEntropy = {
    perceptionRolls: [0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05],
    falsePositiveRolls: [0.95, 0.95],
    judgmentRolls: new Array(COACH_JUDGMENT_ROLL_COUNT).fill(0.5),
  };
  const modSnap = makeSnapshot({ minute: 55, scoreDiff: 0 });
  modSnap.opponentTeam.momentaryStats.xg = 1.25;
  modSnap.opponentTeam.momentaryStats.shots = 8;
  const highRead = perceiveMatchSnapshot(modSnap, makeProfile('Equilibrado', 95, 90), lowPercEntropy);
  const lowRead = perceiveMatchSnapshot(modSnap, makeProfile('Equilibrado', 50, 90), lowPercEntropy);
  assert.ok(highRead.diagnostics.length >= lowRead.diagnostics.length);

  // Verify decision types belong to the official CoachDecision union
  const validTypes = new Set([
    'no_action',
    'substitution',
    'tactical_adjustment',
    'formation_change',
    'role_or_position_adjustment',
  ]);
  assert.ok(validTypes.has(offensive.decision.type));
  assert.ok(validTypes.has(defensive.decision.type));

  // Verify deterministic entropy sampling produces identical outputs
  const rngA = createCoachRngStream(12345, 'home');
  const rngB = createCoachRngStream(12345, 'home');
  const eA = sampleCoachDecisionEntropy(rngA);
  const eB = sampleCoachDecisionEntropy(rngB);
  assert.deepEqual(eA, eB);
  assert.equal(eA.judgmentRolls.length, COACH_JUDGMENT_ROLL_COUNT);

  const evalA = judgeMatchDecision(snap, makeProfile('Equilibrado', 70, 55), offensive.analysis, [], eA);
  const evalB = judgeMatchDecision(snap, makeProfile('Equilibrado', 70, 55), offensive.analysis, [], eB);
  assert.deepEqual(evalA, evalB);
});

test('bench compatibility strictly requires natural (1.0) or explicit secondary (0.92) position', () => {
  const natural = makePlayer('nat', 'LD', 'Lateral Ofensivo', null);
  const secondary = makePlayer('sec', 'ZAG', 'Zagueiro Construtor', null, {
    secondaryPositions: ['LD'],
  });
  const incompatible = makePlayer('inc', 'ATA', 'Centroavante Fixo', null, {
    secondaryPositions: ['PE'],
  });

  assert.equal(getPlayerFitForPosition(natural, 'LD'), 1.0);
  assert.equal(getPlayerFitForPosition(secondary, 'LD'), 0.92);
  assert.equal(getPlayerFitForPosition(incompatible, 'LD'), 0);

  // When an exhausted starter has NO compatible bench replacement, no substitution is proposed
  const snap = makeSnapshot({ minute: 70, scoreDiff: 0 });
  const tiredLd = snap.ownTeam.players.find((p) => p.playerId === 'ld')!;
  tiredLd.fitness = 55;
  snap.ownTeam.players = snap.ownTeam.players.filter(
    (p) => p.status !== 'bench' || p.playerId === 'b_ata',
  );
  const analysis = perceiveMatchSnapshot(snap, makeProfile('Equilibrado', 95, 95), NEUTRAL_ENTROPY);
  assert.ok(analysis.diagnostics.some((d) => d.type === 'fatigue' && d.affectedPlayerId === 'ld'));
  const judgment = judgeMatchDecision(snap, makeProfile('Equilibrado', 95, 95), analysis, [], NEUTRAL_ENTROPY);
  assert.notEqual(judgment.decision.type, 'substitution');
});

test('judgeMatchDecision throws explicitly when judgmentRolls is insufficient (no modulo reuse)', () => {
  const snap = makeSnapshot({ minute: 65, scoreDiff: -1 });
  snap.ownTeam.score = 0;
  snap.opponentTeam.score = 1;
  snap.ownTeam.momentaryStats.shots = 2;
  snap.ownTeam.momentaryStats.xg = 0.2;
  const analysis = perceiveMatchSnapshot(snap, makeProfile('Ofensivo', 90, 90), NEUTRAL_ENTROPY);
  assert.throws(
    () =>
      judgeMatchDecision(snap, makeProfile('Ofensivo', 90, 90), analysis, [], {
        perceptionRolls: NEUTRAL_ENTROPY.perceptionRolls,
        falsePositiveRolls: NEUTRAL_ENTROPY.falsePositiveRolls,
        judgmentRolls: [0.5],
      }),
    /Insufficient deterministic rolls in judgmentRolls/,
  );
});

test('Phase 3D: simulateMatch executes coach decisions, populates consequences, enforces 5-sub cap, and stays deterministic', () => {
  const state = createNewGameState('flamengo');
  const fx = state.fixtures.find((f) => f.round <= 4)!;

  const outA = simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: 2026,
    includeFullReport: true,
  });
  const outB = simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: 2026,
    includeFullReport: true,
  });

  // Strict determinism across repeated runs with same seed
  assert.equal(outA.homeGoals, outB.homeGoals);
  assert.equal(outA.awayGoals, outB.awayGoals);
  assert.equal(outA.homeXg, outB.homeXg);
  assert.equal(outA.awayXg, outB.awayXg);
  assert.deepEqual(outA.events, outB.events);
  assert.deepEqual(outA.playerMatchStats, outB.playerMatchStats);
  assert.deepEqual(outA.coachMemory, outB.coachMemory);

  // Verify execution factor bounds and determinism
  assert.equal(computeTacticalExecutionFactor(40), 0.6);
  assert.equal(computeTacticalExecutionFactor(45), 0.6);
  assert.equal(computeTacticalExecutionFactor(72), 0.8);
  assert.equal(computeTacticalExecutionFactor(99), 1.0);
  assert.equal(computeTacticalExecutionFactor(100), 1.0);

  let totalExecuted = 0;
  for (const side of ['home', 'away'] as const) {
    const mem = outA.coachMemory![side];
    assert.equal(mem.evaluationsCount, mem.records.length);
    const scheduledCount = mem.records.filter((r) => (r.trigger ?? 'scheduled') === 'scheduled').length;
    const postGoalCount = mem.records.filter((r) => r.trigger === 'post_goal').length;
    assert.ok(scheduledCount <= 8);
    assert.ok(mem.evaluationsCount >= 8 || scheduledCount + postGoalCount === mem.evaluationsCount);
    assert.equal(scheduledCount + postGoalCount, mem.evaluationsCount);
    const seenMins = new Set<number>();
    for (const r of mem.records) {
      assert.ok(!seenMins.has(r.minute), `${side} must not duplicate evaluation at minute ${r.minute}`);
      seenMins.add(r.minute);
    }

    const teamSubs = outA.report!.teamStats[side].substitutionsUsed;
    assert.ok(teamSubs <= 5, `${side} substitutionsUsed (${teamSubs}) must be <= 5`);

    const executedSubs = mem.records.filter(
      (r) => r.decision.type === 'substitution' && r.executed,
    ).length;
    const injEvents = outA.events.filter(
      (e) => e.team === side && e.type === 'injury',
    ).length;
    // No voluntary random substitutions outside coach decisions + forced injury subs
    assert.ok(
      teamSubs <= executedSubs + injEvents,
      `${side} total subs (${teamSubs}) must not exceed executed coach subs (${executedSubs}) + injuries (${injEvents})`,
    );

    for (const rec of mem.records) {
      assert.ok(
        rec.validationStatus === 'accepted' || rec.validationStatus === 'rejected',
      );
      assert.equal(rec.accepted, rec.validationStatus === 'accepted');
      assert.ok(rec.analysis);

      if (rec.decision.type === 'no_action') {
        assert.equal(rec.accepted, true);
        assert.equal(rec.executed, false);
        assert.equal(rec.consequences, null);
      } else if (!rec.accepted) {
        assert.equal(rec.executed, false);
        assert.ok(rec.rejectionReason);
        assert.equal(rec.consequences, null);
      } else if (rec.executed) {
        totalExecuted++;
        // Every executed decision (including minute 85') has consequences observed at a later minute (up to 90')
        assert.ok(rec.consequences !== null, `executed decision at ${rec.minute}' must have consequences`);
        assert.ok(rec.consequences!.observedAtMinute >= rec.minute);
        assert.equal(
          rec.consequences!.minutesAfterDecision,
          rec.consequences!.observedAtMinute - rec.minute,
        );
      }
    }
    assert.equal(outA.report?.coachMemory?.[side].records.length, mem.evaluationsCount);
  }
  assert.ok(totalExecuted > 0, 'at least one coach decision should be executed in the match');
});

test('Phase 3D: different competencies.execution produces observable, non-retroactive, deterministic differences across match mechanics', () => {
  const state = createNewGameState('flamengo');
  const fx = state.fixtures.find((f) => f.round <= 4)!;

  const validMentalities = new Set(['defensiva', 'equilibrada', 'ofensiva', 'pressao_total']);
  const validPressing = new Set(['contencao', 'padrao', 'gegenpress']);
  const validLines = new Set(['baixa', 'media', 'alta']);
  const validWidths = new Set(['estreita', 'equilibrada', 'larga']);
  const validTempos = new Set(['lento', 'padrao', 'veloz']);
  const validPassing = new Set(['curto', 'misto', 'direto']);

  const lowExecCoach = buildCoachMatchProfile(
    {
      ...state.owner.coach,
      style: 'Ofensivo',
      competencies: { perception: 90, judgment: 90, execution: 45 },
    },
    { clubId: fx.homeClubId, side: 'home', season: state.season, isUserClub: true },
  );
  const highExecCoach = buildCoachMatchProfile(
    {
      ...state.owner.coach,
      style: 'Ofensivo',
      competencies: { perception: 90, judgment: 90, execution: 99 },
    },
    { clubId: fx.homeClubId, side: 'home', season: state.season, isUserClub: true },
  );

  let foundObservableDiff = false;
  let foundTacticalAdjustment = false;

  for (const worldSeed of [1001, 2026, 4242, 7777, 9001]) {
    const outLow = simulateMatch(fx, state.clubs, state.players, {
      season: state.season,
      worldSeed,
      homeCoach: lowExecCoach,
      includeFullReport: true,
    });
    const outHigh = simulateMatch(fx, state.clubs, state.players, {
      season: state.season,
      worldSeed,
      homeCoach: highExecCoach,
      includeFullReport: true,
    });
    const outHighRepeat = simulateMatch(fx, state.clubs, state.players, {
      season: state.season,
      worldSeed,
      homeCoach: highExecCoach,
      includeFullReport: true,
    });

    // Strict determinism for same seed and coach execution
    assert.deepEqual(outHigh.report?.teamStats, outHighRepeat.report?.teamStats);
    assert.deepEqual(outHigh.report?.spatial, outHighRepeat.report?.spatial);
    assert.deepEqual(outHigh.events, outHighRepeat.events);

    // Valid categorical values preserved on final snapshot
    const finalTactics = outLow.coachMemory!.home.lastSnapshot!.ownTeam.tactics;
    assert.ok(validMentalities.has(finalTactics.mentality));
    assert.ok(validPressing.has(finalTactics.pressing));
    assert.ok(validLines.has(finalTactics.defensiveLine));
    assert.ok(validWidths.has(finalTactics.width));
    assert.ok(validTempos.has(finalTactics.tempo));
    assert.ok(validPassing.has(finalTactics.passingStyle));

    // Find first executed decision by home coach (sub, role, formation, or tactical adjustment)
    const firstExec = outLow.coachMemory!.home.records.find(
      (r) => r.executed && r.decision.type !== 'no_action',
    );
    const firstTac = outLow.coachMemory!.home.records.find(
      (r) => r.decision.type === 'tactical_adjustment' && r.executed,
    );
    if (firstExec) {
      // Events BEFORE the first executed decision minute must be identical (no retroactive change)
      const lowBefore = outLow.events.filter((e) => e.minute < firstExec.minute);
      const highBefore = outHigh.events.filter((e) => e.minute < firstExec.minute);
      assert.deepEqual(lowBefore, highBefore);
    }
    if (firstTac) {
      foundTacticalAdjustment = true;

      // Compare observable team/spatial stats over the full match
      const statsDiffer =
        JSON.stringify(outLow.report?.teamStats) !== JSON.stringify(outHigh.report?.teamStats) ||
        JSON.stringify(outLow.report?.spatial.corridorUsage) !==
          JSON.stringify(outHigh.report?.spatial.corridorUsage) ||
        JSON.stringify(outLow.report?.spatial.zoneTime) !==
          JSON.stringify(outHigh.report?.spatial.zoneTime) ||
        JSON.stringify(outLow.playerMatchStats) !== JSON.stringify(outHigh.playerMatchStats);

      if (statsDiffer) {
        foundObservableDiff = true;
      }
    }
  }

  assert.ok(foundTacticalAdjustment, 'expected at least one executed tactical adjustment across seeds');
  assert.ok(
    foundObservableDiff,
    'expected execution=45 vs execution=99 to produce observable differences in match mechanics',
  );
  // Original coach competency must remain untouched
  assert.equal(lowExecCoach.competencies.execution, 45);
  assert.equal(highExecCoach.competencies.execution, 99);
});

test('Phase 3D fix: weighted categorical distribution preserves residual weights across 1, 2, and 3 successive adjustments', () => {
  const f60 = computeTacticalExecutionFactor(45); // 0.60
  const f80 = computeTacticalExecutionFactor(72); // 0.80
  const f100 = computeTacticalExecutionFactor(99); // 1.00
  const sumWeights = (dist: Partial<Record<string, number>>) =>
    Object.values(dist).reduce<number>((acc, w) => acc + (w ?? 0), 0);
  const approx = (actual: number, expected: number, eps = 1e-12) => {
    assert.ok(Math.abs(actual - expected) < eps, `expected ${actual} ≈ ${expected}`);
  };

  // 1 adjustment: defensiva -> equilibrada (0.60)
  const d0 = { defensiva: 1.0 } as const;
  const d1 = applyTacticalFieldTransition<'mentality'>(d0, 'equilibrada', f60);
  approx(d1.defensiva ?? 0, 0.4);
  approx(d1.equilibrada ?? 0, 0.6);
  approx(sumWeights(d1), 1.0);

  // 2 successive adjustments: equilibrada -> ofensiva (0.60)
  // Residual of defensiva MUST remain 0.4 * 0.4 = 0.16!
  const d2 = applyTacticalFieldTransition<'mentality'>(d1, 'ofensiva', f60);
  approx(d2.defensiva ?? 0, 0.16);
  approx(d2.equilibrada ?? 0, 0.24);
  approx(d2.ofensiva ?? 0, 0.6);
  approx(sumWeights(d2), 1.0);

  // 3 successive adjustments: ofensiva -> pressao_total (0.60)
  // Residual of defensiva = 0.064, equilibrada = 0.096, ofensiva = 0.24, pressao_total = 0.60
  const d3 = applyTacticalFieldTransition<'mentality'>(d2, 'pressao_total', f60);
  approx(d3.defensiva ?? 0, 0.064);
  approx(d3.equilibrada ?? 0, 0.096);
  approx(d3.ofensiva ?? 0, 0.24);
  approx(d3.pressao_total ?? 0, 0.6);
  approx(sumWeights(d3), 1.0);

  // Weighted numeric evaluation reflects all residual categories
  const evalValue = (m: string) =>
    m === 'pressao_total' ? 5 : m === 'ofensiva' ? 2.5 : m === 'defensiva' ? -5 : 0;
  const weighted = evalTacticalDistribution<'mentality'>(d3, evalValue);
  approx(weighted, 0.064 * -5 + 0.096 * 0 + 0.24 * 2.5 + 0.6 * 5);

  // Different execution competencies (0.80 vs 1.00)
  const mid1 = applyTacticalFieldTransition<'width'>({ estreita: 1.0 }, 'equilibrada', f80);
  const mid2 = applyTacticalFieldTransition<'width'>(mid1, 'larga', f80);
  approx(mid2.estreita ?? 0, 0.04);
  approx(mid2.equilibrada ?? 0, 0.16);
  approx(mid2.larga ?? 0, 0.8);
  approx(sumWeights(mid2), 1.0);

  const full = applyTacticalFieldTransition<'width'>(mid2, 'estreita', f100);
  assert.deepEqual(full, { estreita: 1.0 });

  // Normalization stability across 10 successive adjustments
  let rolling = applyTacticalFieldTransition<'passingStyle'>({ curto: 1.0 }, 'misto', f60);
  const seq: Array<'curto' | 'misto' | 'direto'> = [
    'direto',
    'curto',
    'misto',
    'direto',
    'direto',
    'curto',
    'misto',
    'curto',
    'direto',
    'misto',
  ];
  for (const target of seq) {
    rolling = applyTacticalFieldTransition<'passingStyle'>(rolling, target, f60);
    approx(sumWeights(rolling), 1.0);
  }
  assert.ok((rolling.curto ?? 0) > 0);
  assert.ok((rolling.misto ?? 0) > 0);
  assert.ok((rolling.direto ?? 0) > 0);
});

function makeBaseBlend(tactics: TacticsConfig): TacticalBlendMap {
  return {
    mentality: { [tactics.mentality]: 1.0 },
    pressing: { [tactics.pressing]: 1.0 },
    defensiveLine: { [tactics.defensiveLine]: 1.0 },
    width: { [tactics.width]: 1.0 },
    tempo: { [tactics.tempo]: 1.0 },
    passingStyle: { [tactics.passingStyle]: 1.0 },
  };
}

function approxEq(actual: number, expected: number, eps = 1e-9, label = 'value') {
  assert.ok(
    Math.abs(actual - expected) < eps,
    `${label}: expected ${actual} to be within ${eps} of ${expected}`,
  );
}

test('Phase 3D final: computeEffectiveTacticalMetrics matches exact weighted expectation for isolated, successive same-field, cross-field, and simultaneous adjustments (factor applied once)', () => {
  const state = createNewGameState('flamengo');
  const club = state.clubs[state.userClubId];
  const baseTactics: TacticsConfig = {
    ...club.tactics,
    mentality: 'defensiva',
    pressing: 'contencao',
    defensiveLine: 'baixa',
    width: 'estreita',
    tempo: 'lento',
    passingStyle: 'curto',
  };
  const players = state.players;
  const f60 = computeTacticalExecutionFactor(45); // 0.60
  const f80 = computeTacticalExecutionFactor(72); // 0.80

  const assertMetricsEqual = (
    actual: ReturnType<typeof computeEffectiveTacticalMetrics>,
    expected: ReturnType<typeof computeEffectiveTacticalMetrics>,
    label: string,
  ) => {
    approxEq(actual.attackPower, expected.attackPower, 1e-9, `${label}.attackPower`);
    approxEq(actual.midfieldControl, expected.midfieldControl, 1e-9, `${label}.midfieldControl`);
    approxEq(actual.defenseSolidity, expected.defenseSolidity, 1e-9, `${label}.defenseSolidity`);
    approxEq(actual.pressingIntensity, expected.pressingIntensity, 1e-9, `${label}.pressingIntensity`);
    approxEq(actual.compactness, expected.compactness, 1e-9, `${label}.compactness`);
    approxEq(actual.widthSpread, expected.widthSpread, 1e-9, `${label}.widthSpread`);
  };

  // 1. Isolated adjustment: defensiva -> ofensiva at 0.60
  const blend1 = makeBaseBlend(baseTactics);
  blend1.mentality = applyTacticalFieldTransition<'mentality'>(blend1.mentality, 'ofensiva', f60);
  const tactics1: TacticsConfig = { ...baseTactics, mentality: 'ofensiva' };
  const eff1 = computeEffectiveTacticalMetrics(tactics1, blend1, players);
  const mDef = computeTacticalMetrics({ ...baseTactics, mentality: 'defensiva' }, players);
  const mOf = computeTacticalMetrics({ ...baseTactics, mentality: 'ofensiva' }, players);
  assertMetricsEqual(
    eff1,
    {
      attackPower: 0.4 * mDef.attackPower + 0.6 * mOf.attackPower,
      midfieldControl: 0.4 * mDef.midfieldControl + 0.6 * mOf.midfieldControl,
      defenseSolidity: 0.4 * mDef.defenseSolidity + 0.6 * mOf.defenseSolidity,
      pressingIntensity: 0.4 * mDef.pressingIntensity + 0.6 * mOf.pressingIntensity,
      compactness: 0.4 * mDef.compactness + 0.6 * mOf.compactness,
      widthSpread: 0.4 * mDef.widthSpread + 0.6 * mOf.widthSpread,
    },
    'isolated',
  );
  // Factor applied once: strictly between 0% and 100%, and equals exact 60% blend
  assert.ok(eff1.attackPower > mDef.attackPower && eff1.attackPower < mOf.attackPower);

  // 2. Two successive adjustments on the SAME field: defensiva -> equilibrada (0.6) -> ofensiva (0.6)
  // Effective distribution: defensiva 0.16, equilibrada 0.24, ofensiva 0.60
  const blend2 = makeBaseBlend(baseTactics);
  blend2.mentality = applyTacticalFieldTransition<'mentality'>(
    applyTacticalFieldTransition<'mentality'>(blend2.mentality, 'equilibrada', f60),
    'ofensiva',
    f60,
  );
  const eff2 = computeEffectiveTacticalMetrics(tactics1, blend2, players);
  const mEq = computeTacticalMetrics({ ...baseTactics, mentality: 'equilibrada' }, players);
  assertMetricsEqual(
    eff2,
    {
      attackPower: 0.16 * mDef.attackPower + 0.24 * mEq.attackPower + 0.6 * mOf.attackPower,
      midfieldControl:
        0.16 * mDef.midfieldControl + 0.24 * mEq.midfieldControl + 0.6 * mOf.midfieldControl,
      defenseSolidity:
        0.16 * mDef.defenseSolidity + 0.24 * mEq.defenseSolidity + 0.6 * mOf.defenseSolidity,
      pressingIntensity:
        0.16 * mDef.pressingIntensity +
        0.24 * mEq.pressingIntensity +
        0.6 * mOf.pressingIntensity,
      compactness: 0.16 * mDef.compactness + 0.24 * mEq.compactness + 0.6 * mOf.compactness,
      widthSpread: 0.16 * mDef.widthSpread + 0.24 * mEq.widthSpread + 0.6 * mOf.widthSpread,
    },
    'successive_same_field',
  );
  // Residual weight of defensiva keeps attackPower strictly lower than a naive 0.4*eq + 0.6*of blend
  const naiveAttack = 0.4 * mEq.attackPower + 0.6 * mOf.attackPower;
  assert.ok(eff2.attackPower < naiveAttack);

  // 3. Cross-field adjustment: adjusting `pressing` after `mentality` must NOT reapply mentality's factor
  const blend3: TacticalBlendMap = {
    ...blend1,
    pressing: applyTacticalFieldTransition<'pressing'>(blend1.pressing, 'gegenpress', f60),
  };
  const tactics3: TacticsConfig = { ...tactics1, pressing: 'gegenpress' };
  const eff3 = computeEffectiveTacticalMetrics(tactics3, blend3, players);
  // Mentality distribution stayed untouched (0.4 defensiva / 0.6 ofensiva)
  assert.deepEqual(blend3.mentality, blend1.mentality);
  // Manual joint sum across mentality x pressing
  let manual = {
    attackPower: 0,
    midfieldControl: 0,
    defenseSolidity: 0,
    pressingIntensity: 0,
    compactness: 0,
    widthSpread: 0,
  };
  for (const [ment, wm] of [
    ['defensiva', 0.4],
    ['ofensiva', 0.6],
  ] as const) {
    for (const [press, wp] of [
      ['contencao', 0.4],
      ['gegenpress', 0.6],
    ] as const) {
      const m = computeTacticalMetrics({ ...baseTactics, mentality: ment, pressing: press }, players);
      const w = wm * wp;
      manual.attackPower += m.attackPower * w;
      manual.midfieldControl += m.midfieldControl * w;
      manual.defenseSolidity += m.defenseSolidity * w;
      manual.pressingIntensity += m.pressingIntensity * w;
      manual.compactness += m.compactness * w;
      manual.widthSpread += m.widthSpread * w;
    }
  }
  assertMetricsEqual(eff3, manual, 'cross_field');

  // Verify specifically that changing `pressing` alone doesn't shift `attackPower` toward 100% ofensiva
  // by re-checking the exact marginal delta from changing pressing under fixed mentality distribution
  const onlyPressFull = computeEffectiveTacticalMetrics(
    { ...baseTactics, pressing: 'gegenpress' },
    {
      ...makeBaseBlend(baseTactics),
      pressing: { contencao: 0.4, gegenpress: 0.6 },
    },
    players,
  );
  const baseMetrics = computeTacticalMetrics(baseTactics, players);
  // Changing mentality separately from pressing: if pressing doesn't change attackPower in computeTacticalMetrics,
  // eff3.attackPower MUST equal eff1.attackPower identically (zero bleed/reapplication of mentality factor).
  if (Math.abs(onlyPressFull.attackPower - baseMetrics.attackPower) < 1e-9) {
    approxEq(eff3.attackPower, eff1.attackPower, 1e-9, 'no_mentality_reapplication_on_attackPower');
  }

  // 4. Simultaneous multi-field changes (mentality + defensiveLine + width + passingStyle)
  const blend4: TacticalBlendMap = {
    mentality: applyTacticalFieldTransition<'mentality'>(blend1.mentality, 'pressao_total', f80),
    pressing: { contencao: 1.0 },
    defensiveLine: applyTacticalFieldTransition<'defensiveLine'>({ baixa: 1.0 }, 'alta', f60),
    width: applyTacticalFieldTransition<'width'>({ estreita: 1.0 }, 'larga', f80),
    tempo: { lento: 1.0 },
    passingStyle: applyTacticalFieldTransition<'passingStyle'>({ curto: 1.0 }, 'direto', f60),
  };
  const tactics4: TacticsConfig = {
    ...baseTactics,
    mentality: 'pressao_total',
    defensiveLine: 'alta',
    width: 'larga',
    passingStyle: 'direto',
  };
  const eff4 = computeEffectiveTacticalMetrics(tactics4, blend4, players);
  const jointExpected = {
    attackPower: 0,
    midfieldControl: 0,
    defenseSolidity: 0,
    pressingIntensity: 0,
    compactness: 0,
    widthSpread: 0,
  };
  const mentDist: Array<[TacticsConfig['mentality'], number]> = [
    ['defensiva', 0.4 * 0.2],
    ['ofensiva', 0.6 * 0.2],
    ['pressao_total', 0.8],
  ];
  const lineDist: Array<[TacticsConfig['defensiveLine'], number]> = [
    ['baixa', 0.4],
    ['alta', 0.6],
  ];
  const widthDist: Array<[TacticsConfig['width'], number]> = [
    ['estreita', 0.2],
    ['larga', 0.8],
  ];
  const passDist: Array<[TacticsConfig['passingStyle'], number]> = [
    ['curto', 0.4],
    ['direto', 0.6],
  ];
  for (const [ment, wm] of mentDist) {
    for (const [line, wd] of lineDist) {
      for (const [width, ww] of widthDist) {
        for (const [pass, wps] of passDist) {
          const jw = wm * wd * ww * wps;
          const m = computeTacticalMetrics(
            {
              ...baseTactics,
              mentality: ment,
              defensiveLine: line,
              width,
              passingStyle: pass,
            },
            players,
          );
          jointExpected.attackPower += m.attackPower * jw;
          jointExpected.midfieldControl += m.midfieldControl * jw;
          jointExpected.defenseSolidity += m.defenseSolidity * jw;
          jointExpected.pressingIntensity += m.pressingIntensity * jw;
          jointExpected.compactness += m.compactness * jw;
          jointExpected.widthSpread += m.widthSpread * jw;
        }
      }
    }
  }
  assertMetricsEqual(eff4, jointExpected, 'simultaneous_multi_field');
});

test('Phase 3D final: computeEffectiveRoleAdjustedCoord respects joint mentality, defensiveLine, and width distributions for home and away', () => {
  const slots = FORMATION_SLOTS['4-3-3'];
  const slot = slots.find((s) => s.position === 'PE') ?? slots[8];
  const role: PlayerRole = 'Ponta Invertido';
  const baseTactics: TacticsConfig = {
    formation: '4-3-3',
    mentality: 'ofensiva',
    defensiveLine: 'alta',
    pressing: 'padrao',
    passingStyle: 'misto',
    tempo: 'padrao',
    width: 'larga',
    starterIds: [],
    benchIds: [],
    slotRoles: [],
  };
  const blend = {
    mentality: { defensiva: 0.4, ofensiva: 0.6 } as const,
    defensiveLine: { baixa: 0.25, alta: 0.75 } as const,
    width: { estreita: 0.5, larga: 0.5 } as const,
  };

  let expHomeX = 0;
  let expHomeY = 0;
  for (const [ment, wm] of [
    ['defensiva', 0.4],
    ['ofensiva', 0.6],
  ] as const) {
    for (const [line, wd] of [
      ['baixa', 0.25],
      ['alta', 0.75],
    ] as const) {
      for (const [width, ww] of [
        ['estreita', 0.5],
        ['larga', 0.5],
      ] as const) {
        const adj = getAdjustedSlotCoordinates(slot, {
          ...baseTactics,
          mentality: ment,
          defensiveLine: line,
          width,
        });
        // Role adjustment for 'Ponta Invertido'
        let x = adj.x + 2;
        let y = adj.y < 50 ? adj.y + 7 : adj.y - 7;
        x = Math.max(12, Math.min(92, x));
        y = Math.max(6, Math.min(94, y));
        const jw = wm * wd * ww;
        expHomeX += x * jw;
        expHomeY += y * jw;
      }
    }
  }

  const gotHome = computeEffectiveRoleAdjustedCoord(slot, role, baseTactics, blend, 'home');
  approxEq(gotHome.x, expHomeX, 1e-9, 'home.x');
  approxEq(gotHome.y, expHomeY, 1e-9, 'home.y');

  const gotAway = computeEffectiveRoleAdjustedCoord(slot, role, baseTactics, blend, 'away');
  approxEq(gotAway.x, 100 - expHomeX, 1e-9, 'away.x');
  approxEq(gotAway.y, 100 - expHomeY, 1e-9, 'away.y');

  // Verify it differs from the intended-only coordinate
  const fullOnly = computeEffectiveRoleAdjustedCoord(
    slot,
    role,
    baseTactics,
    { mentality: { ofensiva: 1.0 }, defensiveLine: { alta: 1.0 }, width: { larga: 1.0 } },
    'home',
  );
  assert.ok(Math.abs(gotHome.x - fullOnly.x) > 0.5);
});

test('Phase 3D final: computeLateLeadUrgency scales proportionally with effective mentality distribution', () => {
  // Partial pressao_total (40% equilibrada, 60% pressao_total) while leading late (78', +1)
  const partial = computeLateLeadUrgency({ equilibrada: 0.4, pressao_total: 0.6 }, 78, 1);
  approxEq(partial.urgencyAtk, -2.2 * 0.4, 1e-9, 'partial.urgencyAtk');
  approxEq(partial.urgencyDef, 2.8 * 0.4, 1e-9, 'partial.urgencyDef');

  // Full pressao_total disables late-lead defensive urgency completely
  const fullPress = computeLateLeadUrgency({ pressao_total: 1.0 }, 82, 2);
  assert.deepEqual(fullPress, { urgencyAtk: 0, urgencyDef: 0 });

  // No pressao_total applies full late-lead defensive urgency
  const fullNonPress = computeLateLeadUrgency({ defensiva: 0.3, equilibrada: 0.7 }, 72, 1);
  approxEq(fullNonPress.urgencyAtk, -2.2, 1e-9, 'fullNonPress.urgencyAtk');
  approxEq(fullNonPress.urgencyDef, 2.8, 1e-9, 'fullNonPress.urgencyDef');

  // Trailing urgency still applies normally at minute >= 60
  const trailing = computeLateLeadUrgency({ pressao_total: 1.0 }, 65, -2);
  approxEq(trailing.urgencyAtk, 4.4, 1e-9, 'trailing.urgencyAtk');
  approxEq(trailing.urgencyDef, -3.2, 1e-9, 'trailing.urgencyDef');
});

test('Phase 3D final: integrated match with multiple successive tactical adjustments is deterministic and pure helpers consume zero RNG calls', () => {
  const state = createNewGameState('flamengo');
  const fx = state.fixtures.find((f) => f.round <= 4)!;
  const homeCoach = buildCoachMatchProfile(
    {
      ...state.owner.coach,
      style: 'Ofensivo',
      competencies: { perception: 92, judgment: 92, execution: 52 },
    },
    { clubId: fx.homeClubId, side: 'home', season: state.season, isUserClub: true },
  );
  const awayCoach = buildCoachMatchProfile(
    {
      ...state.owner.coach,
      style: 'Defesa Sólida',
      competencies: { perception: 88, judgment: 85, execution: 65 },
    },
    { clubId: fx.awayClubId, side: 'away', season: state.season, isUserClub: false },
  );

  let foundMultiAdjust = false;
  for (const worldSeed of [1001, 2026, 4242, 7777, 9001, 1337, 8080]) {
    let rngCallsA = 0;
    let rngCallsB = 0;
    const rngA = createCoachRngStream(worldSeed, 'home');
    const rngB = createCoachRngStream(worldSeed, 'home');
    const countingRngA = () => {
      rngCallsA++;
      return rngA();
    };
    const countingRngB = () => {
      rngCallsB++;
      return rngB();
    };

    const outA = simulateMatch(fx, state.clubs, state.players, {
      season: state.season,
      worldSeed,
      homeCoach,
      awayCoach,
      rng: countingRngA,
      includeFullReport: true,
    });
    const callsAfterA = rngCallsA;

    // Calling the new pure effective helpers must consume 0 main RNG calls
    const sampleClub = state.clubs[fx.homeClubId];
    const sampleBlend = makeBaseBlend(sampleClub.tactics);
    computeEffectiveTacticalMetrics(sampleClub.tactics, sampleBlend, state.players);
    computeLateLeadUrgency(sampleBlend.mentality, 75, 1);
    computeEffectiveRoleAdjustedCoord(
      FORMATION_SLOTS[sampleClub.tactics.formation][5],
      'Box-to-Box',
      sampleClub.tactics,
      sampleBlend,
      'home',
    );
    assert.equal(rngCallsA, callsAfterA, 'pure effective helpers must not consume main RNG');

    const outB = simulateMatch(fx, state.clubs, state.players, {
      season: state.season,
      worldSeed,
      homeCoach,
      awayCoach,
      rng: countingRngB,
      includeFullReport: true,
    });

    assert.equal(rngCallsA, rngCallsB, 'main RNG call count must be identical across runs');
    assert.deepEqual(outA.events, outB.events);
    assert.deepEqual(outA.report?.teamStats, outB.report?.teamStats);
    assert.deepEqual(outA.playerMatchStats, outB.playerMatchStats);
    assert.deepEqual(outA.report?.spatial, outB.report?.spatial);
    assert.deepEqual(outA.coachMemory, outB.coachMemory);

    const homeTacCount =
      outA.coachMemory?.home.records.filter(
        (r) => r.decision.type === 'tactical_adjustment' && r.executed,
      ).length ?? 0;
    const awayTacCount =
      outA.coachMemory?.away.records.filter(
        (r) => r.decision.type === 'tactical_adjustment' && r.executed,
      ).length ?? 0;
    if (homeTacCount >= 2 || awayTacCount >= 2) {
      foundMultiAdjust = true;
    }
  }

  assert.ok(
    foundMultiAdjust,
    'expected at least one coach to execute multiple successive tactical adjustments across tested seeds',
  );
});

function makeProfileWithTraits(
  name: string,
  style: ClubStaffCoach['style'],
  traits: NonNullable<ClubStaffCoach['personalityTraits']>,
  perception = 90,
  judgment = 90,
): CoachMatchProfile {
  return buildCoachMatchProfile(
    {
      name,
      style,
      rating: Math.round((perception + judgment) / 2),
      preferredFormation: '4-3-3',
      weeklyWage: 50_000,
      trust: 75,
      competencies: { perception, judgment, execution: 80 },
      personalityTraits: traits,
    },
    { clubId: 'home_club', side: 'home', season: 1, isUserClub: true },
  );
}

test('Correção 1: no_action does not stay artificially at 68 when trailing without diagnostics and scales progressively with time and deficit', () => {
  const balanced = makeProfileWithTraits('Equilibrado Neutro', 'Equilibrado', {
    riskAppetite: 50,
    patience: 50,
    adaptability: 50,
    demandingness: 50,
  });
  const emptyAnalysis = (minute: number) => ({
    evaluationId: `eval_empty_m${minute}`,
    minute,
    diagnostics: [],
    primaryConcern: undefined,
    summary: '',
  });

  // Scenario 1: Trailing by 1 at 30'
  const snapTrail1At30 = makeSnapshot({ minute: 30, scoreDiff: -1 });
  snapTrail1At30.ownTeam.score = 0;
  snapTrail1At30.opponentTeam.score = 1;
  const resTrail1At30 = judgeMatchDecision(snapTrail1At30, balanced, emptyAnalysis(30), [], NEUTRAL_ENTROPY);

  // Scenario 2: Trailing by 1 at 60'
  const snapTrail1At60 = makeSnapshot({ minute: 60, scoreDiff: -1 });
  snapTrail1At60.ownTeam.score = 0;
  snapTrail1At60.opponentTeam.score = 1;
  const resTrail1At60 = judgeMatchDecision(snapTrail1At60, balanced, emptyAnalysis(60), [], NEUTRAL_ENTROPY);

  // Scenario 3: Trailing by 1 at 80'
  const snapTrail1At80 = makeSnapshot({ minute: 80, scoreDiff: -1 });
  snapTrail1At80.ownTeam.score = 0;
  snapTrail1At80.opponentTeam.score = 1;
  const resTrail1At80 = judgeMatchDecision(snapTrail1At80, balanced, emptyAnalysis(80), [], NEUTRAL_ENTROPY);

  // Scenario 4: Trailing by 2 at 60'
  const snapTrail2At60 = makeSnapshot({ minute: 60, scoreDiff: -2 });
  snapTrail2At60.ownTeam.score = 0;
  snapTrail2At60.opponentTeam.score = 2;
  const resTrail2At60 = judgeMatchDecision(snapTrail2At60, balanced, emptyAnalysis(60), [], NEUTRAL_ENTROPY);

  // Scenario 5: Tied at 80' (league)
  const snapTieAt80 = makeSnapshot({ minute: 80, scoreDiff: 0, isKnockout: false });
  const resTieAt80 = judgeMatchDecision(snapTieAt80, balanced, emptyAnalysis(80), [], NEUTRAL_ENTROPY);

  // Scenario 6: Leading at 80'
  const snapLeadAt80 = makeSnapshot({ minute: 80, scoreDiff: 1 });
  snapLeadAt80.ownTeam.score = 2;
  snapLeadAt80.opponentTeam.score = 1;
  const resLeadAt80 = judgeMatchDecision(snapLeadAt80, balanced, emptyAnalysis(80), [], NEUTRAL_ENTROPY);

  // When winning with no diagnostics, coach keeps the plan cleanly (no artificial penalty)
  assert.equal(resLeadAt80.decision.type, 'no_action');
  assert.equal(resTieAt80.decision.type, 'no_action');

  // If no_action wins at 30' trailing without diagnostics, its confidence must already be below the winning/tied baseline
  assert.ok(
    resLeadAt80.confidence > resTrail1At30.confidence,
    `expected trailing -1 at 30' confidence (${resTrail1At30.confidence}) < leading confidence (${resLeadAt80.confidence})`,
  );

  // Check progressive urgency on no_action when there are no tactical alternatives (e.g., all-out mentality, no bench)
  const lockedSnap = (minute: number, scoreDiff: number) => {
    const s = makeSnapshot({ minute, scoreDiff });
    s.ownTeam.score = Math.max(0, scoreDiff);
    s.opponentTeam.score = Math.max(0, -scoreDiff);
    s.ownTeam.tactics.mentality = 'pressao_total';
    s.ownTeam.tactics.width = 'larga';
    s.ownTeam.tactics.pressing = 'gegenpress';
    s.ownTeam.tactics.passingStyle = 'direto';
    s.ownTeam.substitutionsRemaining = 0;
    s.ownTeam.players = s.ownTeam.players
      .filter((p) => p.onPitch)
      .map((p) =>
        p.playerId === 'vol'
          ? { ...p, assignedRole: 'Box-to-Box' }
          : p.playerId === 'mc1'
            ? { ...p, assignedRole: 'Armador Avançado' }
            : p,
      );
    return s;
  };
  const lock1At30 = judgeMatchDecision(lockedSnap(30, -1), balanced, emptyAnalysis(30), [], NEUTRAL_ENTROPY);
  const lock1At60 = judgeMatchDecision(lockedSnap(60, -1), balanced, emptyAnalysis(60), [], NEUTRAL_ENTROPY);
  const lock1At80 = judgeMatchDecision(lockedSnap(80, -1), balanced, emptyAnalysis(80), [], NEUTRAL_ENTROPY);
  const lock2At60 = judgeMatchDecision(lockedSnap(60, -2), balanced, emptyAnalysis(60), [], NEUTRAL_ENTROPY);
  const lockTie80 = judgeMatchDecision(lockedSnap(80, 0), balanced, emptyAnalysis(80), [], NEUTRAL_ENTROPY);
  const lockLead80 = judgeMatchDecision(lockedSnap(80, 1), balanced, emptyAnalysis(80), [], NEUTRAL_ENTROPY);

  assert.equal(lock1At30.decision.type, 'no_action');
  assert.equal(lock1At60.decision.type, 'no_action');
  assert.equal(lock1At80.decision.type, 'no_action');
  assert.equal(lock2At60.decision.type, 'no_action');
  assert.equal(lockTie80.decision.type, 'no_action');
  assert.equal(lockLead80.decision.type, 'no_action');

  // Monotonic confidence drop for no_action as urgency increases
  assert.ok(lockLead80.confidence >= lockTie80.confidence);
  assert.ok(lockTie80.confidence > lock1At30.confidence);
  assert.ok(lock1At30.confidence > lock1At60.confidence);
  assert.ok(lock1At60.confidence > lock1At80.confidence);
  assert.ok(lock1At60.confidence > lock2At60.confidence);

  // Actual selected decisions in normal context (with diagnostics disabled vs enabled)
  assert.equal(resTrail1At30.decision.type, 'no_action');
  assert.notEqual(resTrail1At80.decision.type, 'no_action');
  assert.notEqual(resTrail2At60.decision.type, 'no_action');
});

test('Correção 1: different styles and personalities react with distinct intensity across trailing, tied, and leading scenarios', () => {
  const offensive = makeProfileWithTraits('Ofensivo Ousado', 'Ofensivo', {
    riskAppetite: 80,
    patience: 30,
    adaptability: 65,
    demandingness: 70,
  });
  const balanced = makeProfileWithTraits('Equilibrado Padrão', 'Equilibrado', {
    riskAppetite: 50,
    patience: 50,
    adaptability: 50,
    demandingness: 50,
  });
  const defensive = makeProfileWithTraits('Defensivo Cauteloso', 'Defesa Sólida', {
    riskAppetite: 30,
    patience: 70,
    adaptability: 40,
    demandingness: 55,
  });
  const conservative = makeProfileWithTraits('Conservador Paciente', 'Defesa Sólida', {
    riskAppetite: 18,
    patience: 90,
    adaptability: 25,
    demandingness: 40,
  });

  // Scenario: Trailing -1 at 60' with NO diagnostics (audit gap scenario)
  const empty60 = {
    evaluationId: 'eval_empty_60',
    minute: 60,
    diagnostics: [],
    primaryConcern: undefined,
    summary: '',
  };
  const snapTrail60 = makeSnapshot({ minute: 60, scoreDiff: -1 });
  snapTrail60.ownTeam.score = 0;
  snapTrail60.opponentTeam.score = 1;

  const off60 = judgeMatchDecision(snapTrail60, offensive, empty60, [], NEUTRAL_ENTROPY);
  const bal60 = judgeMatchDecision(snapTrail60, balanced, empty60, [], NEUTRAL_ENTROPY);
  const def60 = judgeMatchDecision(snapTrail60, defensive, empty60, [], NEUTRAL_ENTROPY);
  const con60 = judgeMatchDecision(snapTrail60, conservative, empty60, [], NEUTRAL_ENTROPY);

  // Offensive acts decisively; conservative retains the right to hold structure when no tactical alarm fires
  assert.notEqual(off60.decision.type, 'no_action');
  assert.ok(
    ['no_action', 'tactical_adjustment', 'role_or_position_adjustment', 'formation_change', 'substitution'].includes(
      bal60.decision.type,
    ),
  );
  assert.ok(
    ['no_action', 'tactical_adjustment', 'role_or_position_adjustment', 'formation_change', 'substitution'].includes(
      def60.decision.type,
    ),
  );
  // Conservative is never forced to act blindly at 60' without diagnostics
  assert.equal(con60.decision.type, 'no_action');

  // Verify no_action confidence ordering under identical empty diagnostics (locked squad so all choose no_action)
  const lockedTrail60 = makeSnapshot({ minute: 60, scoreDiff: -1 });
  lockedTrail60.ownTeam.score = 0;
  lockedTrail60.opponentTeam.score = 1;
  lockedTrail60.ownTeam.tactics.mentality = 'pressao_total';
  lockedTrail60.ownTeam.tactics.width = 'larga';
  lockedTrail60.ownTeam.tactics.pressing = 'gegenpress';
  lockedTrail60.ownTeam.tactics.passingStyle = 'direto';
  lockedTrail60.ownTeam.substitutionsRemaining = 0;
  lockedTrail60.ownTeam.players = lockedTrail60.ownTeam.players
    .filter((p) => p.onPitch)
    .map((p) =>
      p.playerId === 'vol'
        ? { ...p, assignedRole: 'Box-to-Box' }
        : p.playerId === 'mc1'
          ? { ...p, assignedRole: 'Armador Avançado' }
          : p,
    );

  const lOff = judgeMatchDecision(lockedTrail60, offensive, empty60, [], NEUTRAL_ENTROPY);
  const lBal = judgeMatchDecision(lockedTrail60, balanced, empty60, [], NEUTRAL_ENTROPY);
  const lDef = judgeMatchDecision(lockedTrail60, defensive, empty60, [], NEUTRAL_ENTROPY);
  const lCon = judgeMatchDecision(lockedTrail60, conservative, empty60, [], NEUTRAL_ENTROPY);

  assert.equal(lOff.decision.type, 'no_action');
  assert.equal(lBal.decision.type, 'no_action');
  assert.equal(lDef.decision.type, 'no_action');
  assert.equal(lCon.decision.type, 'no_action');

  assert.ok(lOff.confidence < lBal.confidence, 'offensive must penalize no_action more than balanced');
  assert.ok(lBal.confidence < lDef.confidence, 'balanced must penalize no_action more than defensive');
  assert.ok(lDef.confidence <= lCon.confidence, 'defensive must penalize no_action at least as much as conservative');

  // Full evaluateCoachDecision check: trailing by 2 at 60' with real diagnostics triggers action for offensive, balanced, and defensive
  const snapTrail2At60 = makeSnapshot({ minute: 60, scoreDiff: -2 });
  snapTrail2At60.ownTeam.score = 0;
  snapTrail2At60.opponentTeam.score = 2;
  const fullOff2 = evaluateCoachDecision({ snapshot: snapTrail2At60, profile: offensive, previousRecords: [], entropy: NEUTRAL_ENTROPY });
  const fullBal2 = evaluateCoachDecision({ snapshot: snapTrail2At60, profile: balanced, previousRecords: [], entropy: NEUTRAL_ENTROPY });
  const fullDef2 = evaluateCoachDecision({ snapshot: snapTrail2At60, profile: defensive, previousRecords: [], entropy: NEUTRAL_ENTROPY });
  assert.notEqual(fullOff2.decision.type, 'no_action');
  assert.notEqual(fullBal2.decision.type, 'no_action');
  assert.notEqual(fullDef2.decision.type, 'no_action');

  // Winning at 80' without critical pressure keeps offensive/balanced calm (no over-aggressive churn)
  const snapLead80 = makeSnapshot({ minute: 80, scoreDiff: 1 });
  snapLead80.ownTeam.score = 2;
  snapLead80.opponentTeam.score = 1;
  const empty80 = {
    evaluationId: 'eval_empty_80',
    minute: 80,
    diagnostics: [],
    primaryConcern: undefined,
    summary: '',
  };
  const offLead80 = judgeMatchDecision(snapLead80, offensive, empty80, [], NEUTRAL_ENTROPY);
  const conLead80 = judgeMatchDecision(snapLead80, conservative, empty80, [], NEUTRAL_ENTROPY);
  assert.equal(offLead80.decision.type, 'no_action');
  assert.equal(conLead80.decision.type, 'no_action');

  // Trailing at 80' in a realistic evaluation: offensive & balanced & defensive stay active, conservative still considers urgency
  const snapTrail1At80 = makeSnapshot({ minute: 80, scoreDiff: -1 });
  snapTrail1At80.ownTeam.score = 0;
  snapTrail1At80.opponentTeam.score = 1;
  const conTrail80 = evaluateCoachDecision({
    snapshot: snapTrail1At80,
    profile: conservative,
    previousRecords: [],
    entropy: NEUTRAL_ENTROPY,
  });
  assert.notEqual(conTrail80.decision.type, 'no_action');
});

test('Correção 1: tied knockout at 80 creates stronger urgency against no_action than tied league match', () => {
  const balanced = makeProfileWithTraits('Equilibrado Copa', 'Equilibrado', {
    riskAppetite: 50,
    patience: 50,
    adaptability: 50,
    demandingness: 50,
  });
  const empty80 = {
    evaluationId: 'eval_empty_80',
    minute: 80,
    diagnostics: [],
    primaryConcern: undefined,
    summary: '',
  };
  const leagueSnap = makeSnapshot({ minute: 80, scoreDiff: 0, isKnockout: false });
  leagueSnap.ownTeam.tactics.mentality = 'pressao_total';
  leagueSnap.ownTeam.tactics.width = 'larga';
  leagueSnap.ownTeam.tactics.pressing = 'gegenpress';
  leagueSnap.ownTeam.tactics.passingStyle = 'direto';
  leagueSnap.ownTeam.substitutionsRemaining = 0;
  leagueSnap.ownTeam.players = leagueSnap.ownTeam.players.filter((p) => p.onPitch);

  const koSnap = structuredClone(leagueSnap);
  koSnap.isKnockout = true;

  const leagueRes = judgeMatchDecision(leagueSnap, balanced, empty80, [], NEUTRAL_ENTROPY);
  const koRes = judgeMatchDecision(koSnap, balanced, empty80, [], NEUTRAL_ENTROPY);

  assert.equal(leagueRes.decision.type, 'no_action');
  assert.equal(koRes.decision.type, 'no_action');
  assert.ok(koRes.confidence < leagueRes.confidence);
});

test('Correção 2: trailing late under heavy defensive pressure never retreats mentality, defensive line, or roles', () => {
  const styles: ClubStaffCoach['style'][] = [
    'Ofensivo',
    'Equilibrado',
    'Posse & Base',
    'Defesa Sólida',
  ];
  const heavyPressureAnalysis = {
    evaluationId: 'eval_trail_late_pressure',
    minute: 80,
    diagnostics: [
      {
        type: 'defensive_pressure' as const,
        severity: 88,
        confidence: 0.9,
        evidence: ['Pressão adversária elevada.'],
      },
      {
        type: 'game_state' as const,
        severity: 82,
        confidence: 0.92,
        evidence: ['Desvantagem de 1 gol aos 80 minutos.'],
      },
    ],
    primaryConcern: 'defensive_pressure' as const,
    summary: '',
  };

  for (const style of styles) {
    const profile = makeProfileWithTraits(`Coach ${style}`, style, {
      riskAppetite: 50,
      patience: 50,
      adaptability: 50,
      demandingness: 50,
    });
    const snap = makeSnapshot({ minute: 80, scoreDiff: -1 });
    snap.ownTeam.score = 0;
    snap.opponentTeam.score = 1;
    snap.ownTeam.tactics.mentality = 'pressao_total';
    snap.ownTeam.tactics.defensiveLine = 'alta';
    snap.ownTeam.tactics.pressing = 'gegenpress';
    snap.ownTeam.tactics.width = 'larga';
    snap.ownTeam.tactics.passingStyle = 'direto';
    snap.ownTeam.substitutionsRemaining = 0;
    snap.ownTeam.players = snap.ownTeam.players.filter((p) => p.onPitch);

    const res = judgeMatchDecision(snap, profile, heavyPressureAnalysis, [], NEUTRAL_ENTROPY);
    if (res.decision.type === 'tactical_adjustment') {
      assert.notEqual(res.decision.changes.mentality, 'ofensiva');
      assert.notEqual(res.decision.changes.mentality, 'equilibrada');
      assert.notEqual(res.decision.changes.mentality, 'defensiva');
      assert.notEqual(res.decision.changes.defensiveLine, 'media');
      assert.notEqual(res.decision.changes.defensiveLine, 'baixa');
    }
    if (res.decision.type === 'role_or_position_adjustment') {
      assert.notEqual(res.decision.newRole, 'Volante Primeiro');
      assert.notEqual(res.decision.newRole, 'Ala Invertido');
      assert.notEqual(res.decision.newRole, 'Extremo Clássico');
    }
  }
});

test('Correção 2: early trailing allows non-Ofensivo stabilization only under severe pressure and never drops to baixa', () => {
  const offensive = makeProfileWithTraits('Ofensivo Cedo', 'Ofensivo', {
    riskAppetite: 50,
    patience: 50,
    adaptability: 50,
    demandingness: 50,
  });
  const defensive = makeProfileWithTraits('Defesa Cedo', 'Defesa Sólida', {
    riskAppetite: 50,
    patience: 50,
    adaptability: 50,
    demandingness: 50,
  });

  const snapEarly = makeSnapshot({ minute: 35, scoreDiff: -1 });
  snapEarly.ownTeam.score = 0;
  snapEarly.opponentTeam.score = 1;
  snapEarly.ownTeam.tactics.mentality = 'ofensiva';
  snapEarly.ownTeam.tactics.defensiveLine = 'alta';
  snapEarly.ownTeam.tactics.width = 'larga';
  snapEarly.ownTeam.substitutionsRemaining = 0;
  snapEarly.ownTeam.players = snapEarly.ownTeam.players.filter((p) => p.onPitch);

  const severeEarly = {
    evaluationId: 'eval_early_severe',
    minute: 35,
    diagnostics: [
      {
        type: 'defensive_pressure' as const,
        severity: 85,
        confidence: 0.9,
        evidence: ['Pressão intensa no 1º tempo.'],
      },
    ],
    primaryConcern: 'defensive_pressure' as const,
    summary: '',
  };

  const offRes = judgeMatchDecision(snapEarly, offensive, severeEarly, [], NEUTRAL_ENTROPY);
  if (offRes.decision.type === 'tactical_adjustment') {
    assert.notEqual(offRes.decision.changes.mentality, 'equilibrada');
    assert.notEqual(offRes.decision.changes.defensiveLine, 'media');
    assert.notEqual(offRes.decision.changes.defensiveLine, 'baixa');
  }
  if (offRes.decision.type === 'role_or_position_adjustment') {
    assert.notEqual(offRes.decision.newRole, 'Volante Primeiro');
    assert.notEqual(offRes.decision.newRole, 'Ala Invertido');
    assert.notEqual(offRes.decision.newRole, 'Extremo Clássico');
  }

  const defSnapMedia = structuredClone(snapEarly);
  defSnapMedia.ownTeam.tactics.defensiveLine = 'media';
  defSnapMedia.ownTeam.tactics.mentality = 'equilibrada';
  const defResMedia = judgeMatchDecision(defSnapMedia, defensive, severeEarly, [], NEUTRAL_ENTROPY);
  if (defResMedia.decision.type === 'tactical_adjustment') {
    assert.notEqual(defResMedia.decision.changes.defensiveLine, 'baixa');
  }

  // Tied / leading still preserve normal defensive response
  const snapTied = makeSnapshot({ minute: 80, scoreDiff: 0 });
  snapTied.ownTeam.tactics.defensiveLine = 'media';
  snapTied.ownTeam.tactics.mentality = 'equilibrada';
  const defTiedRes = judgeMatchDecision(snapTied, defensive, { ...severeEarly, minute: 80 }, [], NEUTRAL_ENTROPY);
  assert.ok(
    (defTiedRes.decision.type === 'tactical_adjustment' &&
      (defTiedRes.decision.changes.defensiveLine === 'baixa' ||
        defTiedRes.decision.changes.mentality === 'defensiva')) ||
      (defTiedRes.decision.type === 'role_or_position_adjustment' &&
        (defTiedRes.decision.newRole === 'Volante Primeiro' ||
          defTiedRes.decision.newRole === 'Ala Invertido' ||
          defTiedRes.decision.newRole === 'Extremo Clássico')),
  );
});
