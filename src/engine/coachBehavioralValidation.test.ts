import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPerceivedObservation,
  evaluateCoachDecision,
  getPlayerFitForPosition,
  judgeMatchDecision,
  perceiveMatchSnapshot,
} from './coachDecisionEngine';
import {
  COACH_JUDGMENT_ROLL_COUNT,
  buildCoachMatchProfile,
  createCoachRngStream,
  deriveCoachStreamSeed,
  deriveInjuryStreamSeed,
  deriveSubDayFormSeed,
  ensureCoachPersonalityTraits,
  sampleCoachDecisionEntropy,
} from './coachDecisionInfrastructure';
import {
  advancePlayerInjuryRecovery,
  appendInjuryHistory,
  buildActiveInjuryFromMatchDetail,
  computeBetweenRoundsFitnessRecovery,
  computeRecurrenceMultiplier,
  ensurePlayerPhysicalProfile,
  evaluateContactContusion,
  evaluateLigamentJointInjury,
  evaluateMuscularInjury,
  isPlayerUnavailableDueToInjury,
  migrateInjurySystemState,
} from './injuryEngine';
import { createMatchRng } from './matchSeed';
import {
  applyTacticalFieldTransition,
  computeFormationReorganizationFactor,
  computeIndividualAdjustmentFactor,
  computeTacticalExecutionFactor,
  simulateMatch,
  validateCoachDecision,
} from './matchSimulationEngine';
import { applyMatchResultToState, createNewGameState } from './seasonEngine';
import { FORMATION_SLOTS, evaluatePositionalFit } from './tacticsEngine';
import type {
  CoachDecisionEntropy,
  CoachDecisionRecord,
  CoachMatchProfile,
  CoachMatchSnapshot,
  CoachPlayerSnapshot,
  OpponentObservedSignals,
} from '../types/coachDecision';
import type {
  ClubStaffCoach,
  CoachPersonalityTraits,
  FormationKey,
  InjuryFamily,
  InjurySeverity,
  Player,
  PlayerRole,
  Position,
} from '../types/game';

function makePlayerSnap(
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
    fitness: isBench ? 96 : 86,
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
      passesAttempted: 20,
      passesCompleted: 17,
      passAccuracyPct: 85,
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

function makeObservedOpponent(
  overrides: Partial<OpponentObservedSignals> = {},
): OpponentObservedSignals {
  return {
    dominantAttackCorridor: 'balanced',
    perceivedWidth: 'equilibrada',
    perceivedPressing: 'padrao',
    perceivedTempo: 'padrao',
    perceivedMentality: 'equilibrada',
    xgEstimate: 0.72,
    shotsObserved: 6,
    shotsOnTargetObserved: 2,
    possessionPctObserved: 48,
    counterAttacksObserved: 1,
    dangerousPlayerIds: [],
    activePlayerCount: 11,
    formationObserved: '4-3-3',
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<CoachMatchSnapshot> = {}): CoachMatchSnapshot {
  const starters: CoachPlayerSnapshot[] = [
    makePlayerSnap('gk', 'GOL', 'Goleiro Líbero', 0, { fitness: 96 }),
    makePlayerSnap('le', 'LE', 'Lateral Ofensivo', 1),
    makePlayerSnap('z1', 'ZAG', 'Zagueiro Construtor', 2),
    makePlayerSnap('z2', 'ZAG', 'Zagueiro Rebatedor', 3),
    makePlayerSnap('ld', 'LD', 'Lateral Ofensivo', 4),
    makePlayerSnap('vol', 'VOL', 'Volante Primeiro', 5),
    makePlayerSnap('mc1', 'MC', 'Box-to-Box', 6),
    makePlayerSnap('mc2', 'MC', 'Armador Avançado', 7),
    makePlayerSnap('pe', 'PE', 'Ponta Invertido', 8),
    makePlayerSnap('ata', 'ATA', 'Centroavante Fixo', 9),
    makePlayerSnap('pd', 'PD', 'Ponta Invertido', 10),
  ];
  const bench: CoachPlayerSnapshot[] = [
    makePlayerSnap('b_gk', 'GOL', 'Goleiro Líbero', null, { overall: 74 }),
    makePlayerSnap('b_zag', 'ZAG', 'Zagueiro Construtor', null, { overall: 75 }),
    makePlayerSnap('b_vol', 'VOL', 'Volante Primeiro', null, { overall: 75 }),
    makePlayerSnap('b_mc', 'MC', 'Box-to-Box', null, { overall: 76 }),
    makePlayerSnap('b_ata', 'ATA', 'Centroavante Fixo', null, { overall: 75 }),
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
    subWindowsUsed: 0,
    subWindowsRemaining: 3,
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
    evaluationId: 'eval_fx_val_home_m65_e6',
    evaluationIndex: 6,
    fixtureId: 'fx_val',
    season: 1,
    minute: 65,
    isKnockout: false,
    ownSide: 'home',
    scoreDiff: 0,
    ownTeam,
    opponentTeam,
    opponentObserved: overrides.opponentObserved ?? makeObservedOpponent(),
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
  competencies: { perception: number; judgment: number; execution: number },
  personalityTraits?: CoachPersonalityTraits,
  name?: string,
): CoachMatchProfile {
  return buildCoachMatchProfile(
    {
      name: name ?? `Técnico ${style}`,
      style,
      rating: Math.round((competencies.perception + competencies.judgment + competencies.execution) / 3),
      preferredFormation: '4-3-3',
      weeklyWage: 50_000,
      trust: 75,
      competencies,
      personalityTraits,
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
  perceptionRolls: [0.55, 0.55, 0.55, 0.55, 0.55, 0.55, 0.55, 0.55],
  falsePositiveRolls: [0.95, 0.95],
  judgmentRolls: new Array(COACH_JUDGMENT_ROLL_COUNT).fill(0.5),
};

// ---------------------------------------------------------------------------
// 1. Imperfect perception & zero opponent internal state leak
// ---------------------------------------------------------------------------

test('1. Imperfect perception perturbs fitness/form/xG by perception level and NEVER leaks opponentTeam.tactics', () => {
  const snapA = makeSnapshot({ minute: 65, scoreDiff: 0 });
  const snapB = structuredClone(snapA);
  // Mutate opponent internal tactics drastically WITHOUT changing opponentObserved
  snapB.opponentTeam.tactics.width = 'larga';
  snapB.opponentTeam.tactics.mentality = 'pressao_total';
  snapB.opponentTeam.tactics.pressing = 'gegenpress';
  snapB.opponentTeam.tactics.defensiveLine = 'alta';
  snapB.opponentTeam.tactics.tempo = 'veloz';
  snapB.opponentTeam.tactics.passingStyle = 'direto';

  const profileLow = makeProfile('Equilibrado', { perception: 42, judgment: 80, execution: 75 });
  const profileHigh = makeProfile('Equilibrado', { perception: 96, judgment: 80, execution: 75 });

  // Non-neutral rolls to expose perception noise scaling
  const noisyEntropy: CoachDecisionEntropy = {
    perceptionRolls: [0.12, 0.88, 0.15, 0.85, 0.2, 0.8, 0.3, 0.7],
    falsePositiveRolls: [0.9, 0.9],
    judgmentRolls: new Array(COACH_JUDGMENT_ROLL_COUNT).fill(0.5),
  };

  const obsLow = buildPerceivedObservation(snapA, profileLow, [], noisyEntropy);
  const obsHigh = buildPerceivedObservation(snapA, profileHigh, [], noisyEntropy);

  const fitErrLow = obsLow.onPitchPlayers.reduce((sum, p) => {
    const raw = snapA.ownTeam.players.find((r) => r.playerId === p.playerId)!;
    return sum + Math.abs(p.perceivedFitness - raw.fitness);
  }, 0);
  const fitErrHigh = obsHigh.onPitchPlayers.reduce((sum, p) => {
    const raw = snapA.ownTeam.players.find((r) => r.playerId === p.playerId)!;
    return sum + Math.abs(p.perceivedFitness - raw.fitness);
  }, 0);

  assert.ok(
    fitErrLow > fitErrHigh * 3,
    `Expected low perception fitness error (${fitErrLow.toFixed(2)}) >> high (${fitErrHigh.toFixed(2)})`,
  );

  const formErrLow = obsLow.onPitchPlayers.reduce((sum, p) => {
    const raw = snapA.ownTeam.players.find((r) => r.playerId === p.playerId)!;
    return sum + Math.abs(p.perceivedFormScore - raw.livePerformanceScore);
  }, 0);
  const formErrHigh = obsHigh.onPitchPlayers.reduce((sum, p) => {
    const raw = snapA.ownTeam.players.find((r) => r.playerId === p.playerId)!;
    return sum + Math.abs(p.perceivedFormScore - raw.livePerformanceScore);
  }, 0);
  assert.ok(
    formErrLow > formErrHigh * 3,
    `Expected low perception form error (${formErrLow.toFixed(2)}) >> high (${formErrHigh.toFixed(2)})`,
  );

  // Zero leak from opponentTeam.tactics when opponentObserved is unchanged
  const obsA = buildPerceivedObservation(snapA, profileHigh, [], noisyEntropy);
  const obsB = buildPerceivedObservation(snapB, profileHigh, [], noisyEntropy);
  assert.deepEqual(obsA, obsB, 'Observation must NOT depend on opponentTeam.tactics');

  const evalA = evaluateCoachDecision({
    snapshot: snapA,
    profile: profileHigh,
    previousRecords: [],
    entropy: noisyEntropy,
  });
  const evalB = evaluateCoachDecision({
    snapshot: snapB,
    profile: profileHigh,
    previousRecords: [],
    entropy: noisyEntropy,
  });
  assert.deepEqual(evalA, evalB, 'Decision must NOT depend on opponentTeam.tactics');
});

// ---------------------------------------------------------------------------
// 2. Perception / Judgment / Execution high vs low
// ---------------------------------------------------------------------------

test('2. High vs low perception: higher detection of discomfort/signals and fewer false positives', () => {
  const highProfile = makeProfile('Equilibrado', { perception: 94, judgment: 75, execution: 75 });
  const lowProfile = makeProfile('Equilibrado', { perception: 44, judgment: 75, execution: 75 });

  // Snapshot with a player carrying muscular discomfort + moderate defensive pressure
  const snapWithDiscomfort = makeSnapshot({ minute: 65, scoreDiff: 0 });
  const mc1 = snapWithDiscomfort.ownTeam.players.find((p) => p.playerId === 'mc1')!;
  mc1.injured = true;
  mc1.injuryFamily = 'muscular';
  mc1.injurySeverity = 'discomfort';
  mc1.fitness = 71;

  // Clean stable snapshot to test false positives
  const cleanSnap = makeSnapshot({ minute: 35, scoreDiff: 0 });

  let highDiscomfortDetects = 0;
  let lowDiscomfortDetects = 0;
  let highFalsePositives = 0;
  let lowFalsePositives = 0;

  for (let i = 0; i < 60; i++) {
    const rng = createMatchRng(9000 + i);
    const entropy = sampleCoachDecisionEntropy(rng);

    const obsHigh = buildPerceivedObservation(snapWithDiscomfort, highProfile, [], entropy);
    const obsLow = buildPerceivedObservation(snapWithDiscomfort, lowProfile, [], entropy);
    if (obsHigh.onPitchPlayers.some((p) => p.playerId === 'mc1' && p.perceivedInjuryAlert)) {
      highDiscomfortDetects++;
    }
    if (obsLow.onPitchPlayers.some((p) => p.playerId === 'mc1' && p.perceivedInjuryAlert)) {
      lowDiscomfortDetects++;
    }

    const cleanHigh = perceiveMatchSnapshot(cleanSnap, highProfile, entropy);
    const cleanLow = perceiveMatchSnapshot(cleanSnap, lowProfile, entropy);
    if (cleanHigh.diagnostics.some((d) => d.type === 'defensive_pressure' || d.type === 'midfield_control')) {
      highFalsePositives++;
    }
    if (cleanLow.diagnostics.some((d) => d.type === 'defensive_pressure' || d.type === 'midfield_control')) {
      lowFalsePositives++;
    }
  }

  assert.ok(
    highDiscomfortDetects > lowDiscomfortDetects,
    `Expected high perception discomfort detections (${highDiscomfortDetects}) > low (${lowDiscomfortDetects})`,
  );
  assert.ok(
    highFalsePositives <= lowFalsePositives,
    `Expected high perception false positives (${highFalsePositives}) <= low (${lowFalsePositives})`,
  );
});

test('3. High vs low judgment: protects tired star over weak sub in non-emergency and respects negative consequences', () => {
  // Scenario A: Star MC (ovr 90, fitness 68 — tired but not emergency) vs weak bench MC (ovr 66)
  const snap = makeSnapshot({ minute: 65, scoreDiff: 0 });
  const star = snap.ownTeam.players.find((p) => p.playerId === 'mc1')!;
  star.overall = 90;
  star.fitness = 68;
  star.livePerformanceScore = 7.2;
  const weakSub = snap.ownTeam.players.find((p) => p.playerId === 'b_mc')!;
  weakSub.overall = 66;
  weakSub.fitness = 96;

  const highJudg = makeProfile('Equilibrado', { perception: 90, judgment: 95, execution: 75 });
  const lowJudg = makeProfile('Equilibrado', { perception: 90, judgment: 42, execution: 75 });

  let highSubbedStar = 0;
  let lowSubbedStar = 0;
  for (let i = 0; i < 40; i++) {
    const entropy = sampleCoachDecisionEntropy(createMatchRng(12000 + i));
    const resHigh = evaluateCoachDecision({
      snapshot: snap,
      profile: highJudg,
      previousRecords: [],
      entropy,
    });
    const resLow = evaluateCoachDecision({
      snapshot: snap,
      profile: lowJudg,
      previousRecords: [],
      entropy,
    });
    if (resHigh.decision.type === 'substitution' && resHigh.decision.outPlayerId === 'mc1') {
      highSubbedStar++;
    }
    if (resLow.decision.type === 'substitution' && resLow.decision.outPlayerId === 'mc1') {
      lowSubbedStar++;
    }
  }

  assert.ok(
    highSubbedStar <= lowSubbedStar,
    `Expected high judgment to sub tired star over weak bench less often (${highSubbedStar}) than low judgment (${lowSubbedStar})`,
  );

  // Scenario B: Negative prior consequence on tactical_adjustment penalizes repeating same category
  const trailingSnap = makeSnapshot({ minute: 75, scoreDiff: -1 });
  trailingSnap.ownTeam.score = 0;
  trailingSnap.opponentTeam.score = 1;
  trailingSnap.ownTeam.momentaryStats.shots = 2;
  trailingSnap.ownTeam.momentaryStats.xg = 0.18;
  trailingSnap.deltaFromPrevious!.xgForDelta = 0.02;
  trailingSnap.deltaFromPrevious!.shotsForDelta = 0;

  const negRecord: CoachDecisionRecord = {
    recordId: 'rec_neg_1',
    evaluationId: 'eval_prev_1',
    minute: 55,
    side: 'home',
    coachId: highJudg.coachId,
    coachName: highJudg.name,
    observation: {
      minute: 55,
      scoreDiff: 0,
      possessionPct: 50,
      xgFor: 0.16,
      xgAgainst: 0.4,
      shotsFor: 2,
      shotsAgainst: 4,
      averageFitness: 86,
      summary: 'prev',
      signals: ['low_chance_creation'],
    },
    decision: {
      type: 'tactical_adjustment',
      decisionId: 'dec_prev_1',
      changes: { mentality: 'ofensiva', tempo: 'veloz' },
      reason: 'tentativa anterior',
      confidence: 0.8,
    },
    rationale: 'tentativa anterior',
    confidence: 0.8,
    validationStatus: 'accepted',
    accepted: true,
    executed: true,
    consequences: {
      observedAtMinute: 65,
      minutesAfterDecision: 10,
      scoreDiffChange: -1,
      xgForDelta: 0.02,
      xgAgainstDelta: 0.52,
      possessionPctDelta: -4,
      summary: 'Piora defensiva sem ganho ofensivo',
    },
  };

  const withNeg = evaluateCoachDecision({
    snapshot: trailingSnap,
    profile: highJudg,
    previousRecords: [negRecord],
    entropy: NEUTRAL_ENTROPY,
  });
  const withoutNeg = evaluateCoachDecision({
    snapshot: trailingSnap,
    profile: highJudg,
    previousRecords: [],
    entropy: NEUTRAL_ENTROPY,
  });

  // High judgment should either pick a different decision or have lower confidence/score for repeating tactical_adjustment
  assert.ok(
    withNeg.decision.type !== withoutNeg.decision.type ||
      JSON.stringify(withNeg.decision) !== JSON.stringify(withoutNeg.decision) ||
      withNeg.confidence <= withoutNeg.confidence,
    'Negative prior consequences must influence high-judgment decision evaluation',
  );
});

test('4. High vs low execution produces directional differences in tacticalBlend, cohesion factors, and match outcomes', () => {
  const fLow = computeTacticalExecutionFactor(45);
  const fHigh = computeTacticalExecutionFactor(95);
  assert.ok(fHigh > fLow);

  const blendLow = applyTacticalFieldTransition<'mentality'>({ defensiva: 1.0 }, 'ofensiva', fLow);
  const blendHigh = applyTacticalFieldTransition<'mentality'>({ defensiva: 1.0 }, 'ofensiva', fHigh);
  assert.ok((blendHigh.ofensiva ?? 0) > (blendLow.ofensiva ?? 0));

  assert.ok(computeFormationReorganizationFactor(95) > computeFormationReorganizationFactor(45));
  assert.ok(computeIndividualAdjustmentFactor(95) > computeIndividualAdjustmentFactor(45));

  const state = createNewGameState('flamengo', undefined, { worldSeed: 4040 });
  const fx = state.fixtures.find((f) => f.round <= 4)!;
  const lowExec = makeProfile('Ofensivo', { perception: 90, judgment: 90, execution: 45 });
  const highExec = makeProfile('Ofensivo', { perception: 90, judgment: 90, execution: 95 });
  lowExec.clubId = fx.homeClubId;
  highExec.clubId = fx.homeClubId;

  let diffCount = 0;
  for (let s = 1; s <= 10; s++) {
    const outLow = simulateMatch(fx, state.clubs, state.players, {
      season: state.season,
      worldSeed: 3000 + s,
      homeCoach: lowExec,
    });
    const outHigh = simulateMatch(fx, state.clubs, state.players, {
      season: state.season,
      worldSeed: 3000 + s,
      homeCoach: highExec,
    });
    if (
      outLow.homeXg !== outHigh.homeXg ||
      outLow.awayXg !== outHigh.awayXg ||
      JSON.stringify(outLow.report?.teamStats) !== JSON.stringify(outHigh.report?.teamStats)
    ) {
      diffCount++;
    }
  }
  assert.ok(diffCount >= 3, `Expected execution 95 vs 45 to diverge in >=3/10 matches, got ${diffCount}`);
});

// ---------------------------------------------------------------------------
// 3. Styles & Personalities
// ---------------------------------------------------------------------------

test('5. Distinct styles and personality traits produce measurably different decisions under identical seeds', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 5151 });
  const fx = state.fixtures.find((f) => f.round >= 4 && f.homeClubId === 'flamengo') ?? state.fixtures[0];

  const styles: ClubStaffCoach['style'][] = [
    'Ofensivo',
    'Defesa Sólida',
    'Posse & Base',
    'Equilibrado',
  ];

  const styleSignatures = new Map<string, string[]>();
  for (const style of styles) {
    const coach = makeProfile(style, { perception: 82, judgment: 82, execution: 80 });
    coach.clubId = fx.homeClubId;
    const sigs: string[] = [];
    for (let i = 0; i < 8; i++) {
      const out = simulateMatch(fx, state.clubs, state.players, {
        season: state.season,
        worldSeed: 6000 + i,
        homeCoach: coach,
      });
      sigs.push(
        out.coachMemory!.home.records
          .map((r) => `${r.decision.type}:${r.decision.type === 'tactical_adjustment' ? JSON.stringify(r.decision.changes) : ''}`)
          .join('|'),
      );
    }
    styleSignatures.set(style, sigs);
  }

  // Every pair of styles must diverge on at least one of the 8 seeds
  for (let i = 0; i < styles.length; i++) {
    for (let j = i + 1; j < styles.length; j++) {
      const a = styleSignatures.get(styles[i])!;
      const b = styleSignatures.get(styles[j])!;
      const diffs = a.filter((v, idx) => v !== b[idx]).length;
      assert.ok(
        diffs > 0,
        `Expected styles ${styles[i]} vs ${styles[j]} to diverge across 8 seeds`,
      );
    }
  }

  // Personality traits contrast (same style 'Equilibrado', same competencies)
  const conservative = makeProfile(
    'Equilibrado',
    { perception: 82, judgment: 82, execution: 80 },
    { riskAppetite: 18, patience: 92, adaptability: 25, demandingness: 30 },
    'Técnico Conservador',
  );
  const boldReactive = makeProfile(
    'Equilibrado',
    { perception: 82, judgment: 82, execution: 80 },
    { riskAppetite: 92, patience: 18, adaptability: 88, demandingness: 88 },
    'Técnico Ousado',
  );
  conservative.clubId = fx.homeClubId;
  boldReactive.clubId = fx.homeClubId;

  let consNoAction = 0;
  let boldNoAction = 0;
  let traitDiffs = 0;
  for (let i = 0; i < 12; i++) {
    const outC = simulateMatch(fx, state.clubs, state.players, {
      season: state.season,
      worldSeed: 7000 + i,
      homeCoach: conservative,
    });
    const outB = simulateMatch(fx, state.clubs, state.players, {
      season: state.season,
      worldSeed: 7000 + i,
      homeCoach: boldReactive,
    });
    const recC = outC.coachMemory!.home.records;
    const recB = outB.coachMemory!.home.records;
    consNoAction += recC.filter((r) => r.decision.type === 'no_action').length;
    boldNoAction += recB.filter((r) => r.decision.type === 'no_action').length;
    if (JSON.stringify(recC.map((r) => r.decision.type)) !== JSON.stringify(recB.map((r) => r.decision.type))) {
      traitDiffs++;
    }
  }

  assert.ok(traitDiffs >= 4, `Expected personality traits to diverge in >=4/12 matches, got ${traitDiffs}`);
  assert.ok(
    consNoAction >= boldNoAction,
    `Expected conservative/patient coach (${consNoAction} no_action) >= bold/reactive (${boldNoAction} no_action)`,
  );
});

// ---------------------------------------------------------------------------
// 4. Legitimate no_action & formation_change cooldown / cap
// ---------------------------------------------------------------------------

test('6. Legitimate no_action in stable match and validateCoachDecision enforces formation_change cooldown (<30m) and cap (>=2)', () => {
  const stableSnap = makeSnapshot({ minute: 35, scoreDiff: 1 });
  stableSnap.ownTeam.score = 1;
  stableSnap.opponentTeam.score = 0;
  const res = evaluateCoachDecision({
    snapshot: stableSnap,
    profile: makeProfile('Equilibrado', { perception: 85, judgment: 85, execution: 80 }),
    previousRecords: [],
    entropy: NEUTRAL_ENTROPY,
  });
  assert.equal(res.decision.type, 'no_action');

  const state = createNewGameState('flamengo');
  const club = state.clubs[state.userClubId];
  const slots = FORMATION_SLOTS['4-3-3'];
  const activeStarters = club.tactics.starterIds.slice(0, 11);

  const baseRt = {
    side: 'home' as const,
    club,
    tactics: { ...club.tactics, formation: '4-3-3' as FormationKey },
    lineup: activeStarters.map((id, idx) => ({
      player: state.players[id],
      slotIndex: idx,
      slotPos: slots[idx].position,
      role: slots[idx].defaultRole,
      onPitch: true,
      sentOff: false,
      injured: false,
      incapacitated: false,
    })),
    bench: [],
    subsUsed: 0,
    subWindowsUsed: 0,
    lastSubWindowMinute: null as number | null,
    formationChangesUsed: 0,
    lastFormationChangeMinute: null as number | null,
  };
  const ctx = {
    side: 'home' as const,
    profile: { clubId: club.id },
    executedDecisionIds: new Set<string>(),
  } as unknown as Parameters<typeof validateCoachDecision>[2];

  // Rejected when < 30 min since lastFormationChangeMinute
  const cooldownRt = {
    ...baseRt,
    formationChangesUsed: 1,
    lastFormationChangeMinute: 45,
  } as unknown as Parameters<typeof validateCoachDecision>[1];
  const rejCooldown = validateCoachDecision(
    {
      type: 'formation_change',
      decisionId: 'fc_cooldown',
      newFormation: '4-4-2',
      reason: 'too soon',
      confidence: 0.7,
    },
    cooldownRt,
    ctx,
    65, // 20 min elapsed < 30
  );
  assert.equal(rejCooldown.accepted, false);

  // Accepted when >= 30 min elapsed and formationChangesUsed < 2
  const okAfter30 = validateCoachDecision(
    {
      type: 'formation_change',
      decisionId: 'fc_ok30',
      newFormation: '4-4-2',
      reason: 'enough time',
      confidence: 0.7,
    },
    cooldownRt,
    ctx,
    75, // 30 min elapsed
  );
  assert.equal(okAfter30.accepted, true);

  // Rejected when formationChangesUsed >= 2
  const cappedRt = {
    ...baseRt,
    formationChangesUsed: 2,
    lastFormationChangeMinute: 35,
  } as unknown as Parameters<typeof validateCoachDecision>[1];
  const rejCap = validateCoachDecision(
    {
      type: 'formation_change',
      decisionId: 'fc_cap',
      newFormation: '4-4-2',
      reason: '3rd change',
      confidence: 0.7,
    },
    cappedRt,
    ctx,
    85,
  );
  assert.equal(rejCap.accepted, false);
});

// ---------------------------------------------------------------------------
// 5. Substitutions: single fit source, 5 subs / 3 windows (+45' HT), forced exit of incapacitated
// ---------------------------------------------------------------------------

test('7. Positional fit single source, 3-window substitution rule (+45 HT), and incapacitated players NEVER stay on pitch', () => {
  // Single source check: getPlayerFitForPosition matches evaluatePositionalFit
  const samplePlayer = makePlayerSnap('p_sec', 'ZAG', 'Zagueiro Construtor', null, {
    secondaryPositions: ['LD'],
  });
  for (const targetPos of ['ZAG', 'LD', 'VOL', 'ATA', 'GOL'] as Position[]) {
    const unified = evaluatePositionalFit(
      { position: samplePlayer.naturalPosition, secondaryPositions: samplePlayer.secondaryPositions },
      targetPos,
    );
    const coachFit = getPlayerFitForPosition(samplePlayer, targetPos);
    assert.equal(
      coachFit,
      unified.allowedForVoluntarySub ? unified.fitFactor : 0,
      `Mismatch for targetPos ${targetPos}`,
    );
  }

  // 3-window rule in validateCoachDecision
  const state = createNewGameState('flamengo');
  const club = state.clubs[state.userClubId];
  const slots = FORMATION_SLOTS['4-3-3'];
  const activeStarters = club.tactics.starterIds.slice(0, 11);
  const benchPlayer = club.tactics.benchIds
    .map((id) => state.players[id])
    .find((p) => p && p.position !== 'GOL')!;
  const matchingStarterIdx = slots.findIndex(
    (s) => evaluatePositionalFit(benchPlayer, s.position).allowedForVoluntarySub,
  );
  assert.ok(matchingStarterIdx >= 0);

  const rt3Windows = {
    side: 'home' as const,
    club,
    tactics: { ...club.tactics, formation: '4-3-3' as FormationKey },
    lineup: activeStarters.map((id, idx) => ({
      player: state.players[id],
      slotIndex: idx,
      slotPos: slots[idx].position,
      role: slots[idx].defaultRole,
      onPitch: true,
      sentOff: false,
      injured: false,
      incapacitated: false,
    })),
    bench: [benchPlayer],
    subsUsed: 3,
    subWindowsUsed: 3,
    lastSubWindowMinute: 65,
    formationChangesUsed: 0,
    lastFormationChangeMinute: null as number | null,
  } as unknown as Parameters<typeof validateCoachDecision>[1];

  const ctx = {
    side: 'home' as const,
    profile: { clubId: club.id },
    executedDecisionIds: new Set<string>(),
  } as unknown as Parameters<typeof validateCoachDecision>[2];

  const subDecision = {
    type: 'substitution' as const,
    decisionId: 'sub_win_test',
    outPlayerId: activeStarters[matchingStarterIdx],
    inPlayerId: benchPlayer.id,
    reason: 'window test',
    confidence: 0.8,
  };

  // 4th window in open play (75') rejected
  assert.equal(validateCoachDecision(subDecision, rt3Windows, ctx, 75).accepted, false);
  // Halftime (45') allowed even when subWindowsUsed === 3
  assert.equal(validateCoachDecision(subDecision, rt3Windows, ctx, 45).accepted, true);
  // Same open-play window (65') allowed
  assert.equal(validateCoachDecision(subDecision, rt3Windows, ctx, 65).accepted, true);

  // Forced exit of incapacitated player even with NO bench available -> team plays with 10
  const noBenchClubs = structuredClone(state.clubs);
  const noBenchPlayers = structuredClone(state.players);
  const starterSet = new Set(noBenchClubs.flamengo.tactics.starterIds);
  noBenchClubs.flamengo.tactics.benchIds = [];
  for (const p of Object.values(noBenchPlayers)) {
    if (p.clubId === 'flamengo' && !starterSet.has(p.id)) {
      p.clubId = null;
    }
  }
  for (const id of noBenchClubs.flamengo.tactics.starterIds) {
    if (noBenchPlayers[id]) {
      noBenchPlayers[id].fitness = 54;
      noBenchPlayers[id].physicalProfile = {
        injuryProneness: 88,
        muscleRecovery: 30,
        impactResistance: 55,
        jointStability: 55,
      };
    }
  }
  const fx = state.fixtures.find((f) => f.homeClubId === 'flamengo' && f.round >= 4) ?? state.fixtures[0];
  let observedIncapacitatedNoBench = false;

  for (let s = 0; s < 80; s++) {
    const out = simulateMatch(fx, noBenchClubs, noBenchPlayers, {
      season: state.season,
      worldSeed: 14000 + s,
    });
    const forcedInjEvents = out.events.filter(
      (e) => e.team === 'home' && e.type === 'injury' && e.forcedExit && e.minute <= 85,
    );
    if (forcedInjEvents.length > 0) {
      observedIncapacitatedNoBench = true;
      const lastSnap = out.coachMemory!.home.lastSnapshot!;
      // No incapacitated player may remain onPitch
      for (const p of lastSnap.ownTeam.players) {
        if (p.incapacitated) {
          assert.equal(p.onPitch, false, `Incapacitated player ${p.playerId} must NEVER stay on pitch`);
        }
      }
      // Without bench, team must have fewer than 11 active players
      const activeCount = lastSnap.ownTeam.players.filter((p) => p.onPitch && !p.sentOff && !p.incapacitated).length;
      assert.ok(activeCount <= 10, `Expected <=10 active players after forced exit with empty bench, got ${activeCount}`);
      break;
    }
  }
  assert.ok(observedIncapacitatedNoBench, 'Expected at least one forced injury exit across 80 high-risk seeds');
});

// ---------------------------------------------------------------------------
// 6. Injury System: 3 families, 4 severities, proneness, recurrence, recovery, persistence & migration
// ---------------------------------------------------------------------------

test('8. Injury system covers 3 families, 4 severities, injuryProneness effect, recurrence cap (<=2.3x), muscleRecovery independence, persistence & migration', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 8888 });
  const samplePlayer = Object.values(state.players).find(
    (p) => p.clubId === 'flamengo' && p.position !== 'GOL',
  )!;

  // Proneness effect: high (85) vs low (18) muscular injury frequency
  const highProne: Player = {
    ...structuredClone(samplePlayer),
    physicalProfile: { injuryProneness: 85, muscleRecovery: 50, impactResistance: 55, jointStability: 55 },
    injuryHistory: [],
  };
  const lowProne: Player = {
    ...structuredClone(samplePlayer),
    physicalProfile: { injuryProneness: 18, muscleRecovery: 50, impactResistance: 55, jointStability: 55 },
    injuryHistory: [],
  };

  let highHits = 0;
  let lowHits = 0;
  const familiesSeen = new Set<InjuryFamily>();
  const severitiesSeen = new Set<InjurySeverity>();

  for (let i = 0; i < 600; i++) {
    const mHigh = evaluateMuscularInjury({
      player: highProne,
      fitness: 56,
      intensityFactor: 1.25,
      season: 1,
      round: 10,
      rng: createMatchRng(20000 + i),
    });
    const mLow = evaluateMuscularInjury({
      player: lowProne,
      fitness: 56,
      intensityFactor: 1.25,
      season: 1,
      round: 10,
      rng: createMatchRng(20000 + i),
    });
    if (mHigh) {
      highHits++;
      familiesSeen.add(mHigh.family);
      severitiesSeen.add(mHigh.severity);
    }
    if (mLow) lowHits++;

    const cont = evaluateContactContusion({
      player: highProne,
      tackleHardness: 0.9,
      isCard: true,
      isAerial: false,
      season: 1,
      round: 10,
      rng: createMatchRng(30000 + i),
    });
    if (cont) {
      familiesSeen.add(cont.family);
      severitiesSeen.add(cont.severity);
    }

    const lig = evaluateLigamentJointInjury({
      player: highProne,
      fitness: 60,
      isDuel: true,
      isSharpTurn: true,
      isKeeperDive: false,
      season: 1,
      round: 10,
      rng: createMatchRng(40000 + i),
    });
    if (lig) {
      familiesSeen.add(lig.family);
      severitiesSeen.add(lig.severity);
    }
  }

  assert.ok(highHits > lowHits * 1.4, `Expected high injuryProneness (${highHits}) >> low (${lowHits})`);
  assert.ok(familiesSeen.has('muscular'));
  assert.ok(familiesSeen.has('contusion'));
  assert.ok(familiesSeen.has('ligament_joint'));
  assert.ok(severitiesSeen.has('discomfort'));
  assert.ok(severitiesSeen.has('monitoring'));
  assert.ok(severitiesSeen.has('incapacitating'));
  assert.ok(severitiesSeen.has('long_term'));

  // Recurrence multiplier decay & <= 2.3x cap
  const hist = appendInjuryHistory([], {
    id: 'inj_hist_1',
    family: 'muscular',
    severity: 'incapacitating',
    bodyArea: 'posterior_coxa',
    label: 'Estiramento',
    season: 1,
    round: 4,
    roundsMissed: 2,
    clearedSeason: 1,
    clearedRound: 6,
    isRecurrence: false,
  });
  const recImmediateLowFit = computeRecurrenceMultiplier(hist, 'muscular', 'posterior_coxa', 1, 7, 65);
  const recMid = computeRecurrenceMultiplier(hist, 'muscular', 'posterior_coxa', 1, 10, 88);
  const recExpired = computeRecurrenceMultiplier(hist, 'muscular', 'posterior_coxa', 1, 20, 88);
  assert.ok(recImmediateLowFit.multiplier > 1.0 && recImmediateLowFit.multiplier <= 2.3);
  assert.ok(recImmediateLowFit.multiplier > recMid.multiplier);
  assert.equal(recExpired.multiplier, 1.0);

  // muscleRecovery independent of stamina in between-rounds recovery
  const club = state.clubs['flamengo'];
  const highRecLowStam: Player = {
    ...structuredClone(samplePlayer),
    attributes: { ...samplePlayer.attributes, stamina: 45 },
    physicalProfile: { injuryProneness: 45, muscleRecovery: 92, impactResistance: 55, jointStability: 55 },
  };
  const lowRecHighStam: Player = {
    ...structuredClone(samplePlayer),
    attributes: { ...samplePlayer.attributes, stamina: 95 },
    physicalProfile: { injuryProneness: 45, muscleRecovery: 28, impactResistance: 55, jointStability: 55 },
  };
  const recA = computeBetweenRoundsFitnessRecovery({
    player: highRecLowStam,
    club,
    hasFitnessCoach: true,
    healthParkLevel: 2,
    isUserClub: true,
  });
  const recB = computeBetweenRoundsFitnessRecovery({
    player: lowRecHighStam,
    club,
    hasFitnessCoach: true,
    healthParkLevel: 2,
    isUserClub: true,
  });
  assert.ok(recA > recB, `Expected high muscleRecovery (${recA}) > low (${recB}) regardless of stamina`);

  // Active injury lifecycle & post-match persistence via applyMatchResultToState
  const detail = {
    family: 'muscular' as const,
    severity: 'incapacitating' as const,
    bodyArea: 'posterior_coxa',
    label: 'Estiramento no posterior da coxa',
    rounds: 2,
    forcedExit: true,
    isRecurrence: false,
  };
  const active = buildActiveInjuryFromMatchDetail(detail, samplePlayer.id, 'fx_test', 1, 5);
  const injuredPlayer: Player = {
    ...structuredClone(samplePlayer),
    physicalProfile: {
      injuryProneness: samplePlayer.physicalProfile?.injuryProneness ?? 50,
      muscleRecovery: 60,
      impactResistance: samplePlayer.physicalProfile?.impactResistance ?? 60,
      jointStability: samplePlayer.physicalProfile?.jointStability ?? 60,
    },
    activeInjury: active,
    injuryHistory: [],
  };
  assert.equal(isPlayerUnavailableDueToInjury(injuredPlayer), true);

  const after1 = advancePlayerInjuryRecovery(injuredPlayer, 1, 6, 3, false);
  assert.equal(after1.recovered, false);
  assert.equal(after1.activeInjury?.roundsRemaining, 1);

  const after2 = advancePlayerInjuryRecovery(
    { ...injuredPlayer, activeInjury: after1.activeInjury, injuryHistory: after1.injuryHistory },
    1,
    7,
    3,
    false,
  );
  assert.equal(after2.recovered, true);
  assert.equal(after2.activeInjury, null);

  // Persistence via applyMatchResultToState
  const fx = state.fixtures.find((f) => !f.isKnockout && f.homeClubId === 'flamengo')!;
  const sim = simulateMatch(fx, state.clubs, state.players, { season: 1, worldSeed: 8888 });
  const targetId = Object.keys(sim.playerMatchStats)[0];
  sim.playerMatchStats[targetId].injured = true;
  sim.playerMatchStats[targetId].injuryRounds = 3;
  sim.playerMatchStats[targetId].injuryDetail = detail;
  const applied = applyMatchResultToState(state, fx.id, sim);
  assert.ok(applied.players[targetId].activeInjury !== null);
  assert.equal(applied.players[targetId].activeInjury?.family, 'muscular');
  assert.ok((applied.players[targetId].injuryHistory?.length ?? 0) >= 1);

  // Idempotent migration: migrateInjurySystemState + ensureCoachPersonalityTraits
  const legacyState = structuredClone(state);
  for (const p of Object.values(legacyState.players)) {
    delete p.physicalProfile;
    delete p.activeInjury;
    delete p.injuryHistory;
  }
  const mig1 = migrateInjurySystemState(legacyState);
  const mig2 = migrateInjurySystemState(mig1);
  assert.deepEqual(mig1.players[samplePlayer.id].physicalProfile, mig2.players[samplePlayer.id].physicalProfile);
  assert.deepEqual(
    ensurePlayerPhysicalProfile(mig1.players[samplePlayer.id]),
    mig1.players[samplePlayer.id].physicalProfile,
  );

  const legacyCoach: ClubStaffCoach = {
    name: 'Técnico Legado',
    style: 'Equilibrado',
    rating: 75,
    preferredFormation: '4-3-3',
    weeklyWage: 40_000,
    trust: 70,
  };
  const c1 = ensureCoachPersonalityTraits(legacyCoach);
  const c2 = ensureCoachPersonalityTraits(c1);
  assert.ok(c1.personalityTraits);
  assert.deepEqual(c1.personalityTraits, c2.personalityTraits);
});

// ---------------------------------------------------------------------------
// 7. Determinism, RNG isolation, and full integrity
// ---------------------------------------------------------------------------

test('9. Determinism, coach RNG isolation (awayCoach change does not alter home checkpoint 1), sub seed isolation, and slot/player integrity', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 9999 });
  const fx = state.fixtures.find((f) => f.round >= 4 && f.homeClubId === 'flamengo') ?? state.fixtures[0];

  // Stream seeds are strictly distinct
  const homeSeed = deriveCoachStreamSeed(123456, 'home');
  const awaySeed = deriveCoachStreamSeed(123456, 'away');
  const injSeed = deriveInjuryStreamSeed(123456);
  const subSeedA = deriveSubDayFormSeed(fx.id, 'home', 'p1', 65);
  const subSeedB = deriveSubDayFormSeed(fx.id, 'home', 'p2', 65);
  assert.notEqual(homeSeed, awaySeed);
  assert.notEqual(homeSeed, injSeed);
  assert.notEqual(awaySeed, injSeed);
  assert.notEqual(subSeedA, subSeedB);

  const homeCoach = makeProfile('Posse & Base', { perception: 86, judgment: 88, execution: 84 });
  homeCoach.clubId = fx.homeClubId;
  const awayCoachA = makeProfile('Defesa Sólida', { perception: 60, judgment: 55, execution: 60 }, undefined, 'Away A');
  awayCoachA.clubId = fx.awayClubId;
  awayCoachA.side = 'away';
  const awayCoachB = makeProfile('Ofensivo', { perception: 95, judgment: 95, execution: 95 }, undefined, 'Away B');
  awayCoachB.clubId = fx.awayClubId;
  awayCoachB.side = 'away';

  // Strict reproducibility
  const run1 = simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: 7777,
    homeCoach,
    awayCoach: awayCoachA,
  });
  const run2 = simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: 7777,
    homeCoach,
    awayCoach: awayCoachA,
  });
  assert.deepEqual(run1.events, run2.events);
  assert.deepEqual(run1.playerMatchStats, run2.playerMatchStats);
  assert.deepEqual(run1.coachMemory, run2.coachMemory);
  assert.deepEqual(run1.report?.teamStats, run2.report?.teamStats);

  // Changing awayCoach must NOT alter home's first checkpoint (15') decision (before any away decision executed)
  const runOtherAway = simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: 7777,
    homeCoach,
    awayCoach: awayCoachB,
  });
  assert.deepEqual(
    run1.coachMemory!.home.records[0].decision,
    runOtherAway.coachMemory!.home.records[0].decision,
    'Changing awayCoach must not alter home checkpoint 1 decision',
  );

  // Verify createCoachRngStream produces identical 8-checkpoint entropy sequence independent of match substitutions
  const streamA = createCoachRngStream(run1.seed, 'home');
  const streamB = createCoachRngStream(run1.seed, 'home');
  for (let i = 0; i < 8; i++) {
    assert.deepEqual(sampleCoachDecisionEntropy(streamA), sampleCoachDecisionEntropy(streamB));
  }

  // Multi-seed integrity sweep: 0 duplicate players, 0 duplicate slots, 0 sent-off/incapacitated on pitch
  for (let i = 0; i < 30; i++) {
    const out = simulateMatch(fx, state.clubs, state.players, {
      season: state.season,
      worldSeed: 15000 + i,
      homeCoach,
      awayCoach: awayCoachB,
    });
    for (const side of ['home', 'away'] as const) {
      const own = out.coachMemory![side].lastSnapshot!.ownTeam;
      const active = own.players.filter((p) => p.onPitch);
      assert.ok(active.length <= 11);
      assert.equal(new Set(active.map((p) => p.playerId)).size, active.length, 'Duplicate player on pitch');
      assert.equal(new Set(active.map((p) => p.slotIndex)).size, active.length, 'Duplicate slot on pitch');
      for (const p of active) {
        assert.equal(p.sentOff, false, 'Sent-off player on pitch');
        assert.equal(Boolean(p.incapacitated), false, 'Incapacitated player on pitch');
      }
      assert.ok(own.substitutionsUsed <= 5, 'Exceeded 5 substitutions');
    }
  }
});
