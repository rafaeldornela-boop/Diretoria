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
  computeTacticalExecutionFactor,
  evalTacticalDistribution,
  simulateMatch,
} from './matchSimulationEngine';
import type {
  CoachDecisionEntropy,
  CoachMatchProfile,
  CoachMatchSnapshot,
  CoachPlayerSnapshot,
} from '../types/coachDecision';
import type { ClubStaffCoach, Position, PlayerRole } from '../types/game';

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

  // Verify no formation_change or role_or_position_adjustment is ever emitted
  assert.notEqual(offensive.decision.type, 'formation_change');
  assert.notEqual(offensive.decision.type, 'role_or_position_adjustment');
  assert.notEqual(defensive.decision.type, 'formation_change');
  assert.notEqual(defensive.decision.type, 'role_or_position_adjustment');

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
    assert.equal(mem.evaluationsCount, 8);
    assert.equal(mem.records.length, 8);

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
      assert.notEqual(rec.decision.type, 'formation_change');
      assert.notEqual(rec.decision.type, 'role_or_position_adjustment');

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
    assert.equal(outA.report?.coachMemory?.[side].records.length, 8);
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

    // Find first executed tactical adjustment by home coach
    const firstTac = outLow.coachMemory!.home.records.find(
      (r) => r.decision.type === 'tactical_adjustment' && r.executed,
    );
    if (firstTac) {
      foundTacticalAdjustment = true;
      // Events BEFORE the first tactical adjustment minute must be identical (no retroactive change)
      const lowBefore = outLow.events.filter((e) => e.minute < firstTac.minute);
      const highBefore = outHigh.events.filter((e) => e.minute < firstTac.minute);
      assert.deepEqual(lowBefore, highBefore);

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
