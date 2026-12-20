import test from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState } from './seasonEngine';
import {
  simulateMatch,
  computeTacticalExecutionFactor,
  computeFormationReorganizationFactor,
  computeIndividualAdjustmentFactor,
  computeFormationChangeComplexity,
  computeFormationChangeCohesionLoss,
  computeIndividualAdjustmentCohesionLoss,
  computeSubstitutionCohesionLoss,
  applyCohesionDisruption,
  computeCohesionRecoveryPerSeq,
  computeTacticalAssimilationRatePerSeq,
  assimilateTacticalField,
  computeTacticalAssimilationPct,
  applyTacticalFieldTransition,
  MIN_COHESION_FACTOR,
} from './matchSimulationEngine';
import {
  buildCoachMatchProfile,
  buildDeterministicOpponentCoach,
  COACH_JUDGMENT_ROLL_COUNT,
} from './coachDecisionInfrastructure';
import {
  buildPerceivedObservation,
  evaluateCoachDecision,
} from './coachDecisionEngine';
import { FORMATION_SLOTS, isRoleCompatibleWithPosition } from './tacticsEngine';
import type { CoachDecisionEntropy, CoachMatchSnapshot } from '../types/coachDecision';
import type { Fixture } from '../types/game';

function makeEntropy(): CoachDecisionEntropy {
  return {
    perceptionRolls: new Array(16).fill(0.5),
    falsePositiveRolls: new Array(8).fill(0.9),
    judgmentRolls: new Array(COACH_JUDGMENT_ROLL_COUNT).fill(0.5),
  };
}

function makeFixture(
  homeClubId: string,
  awayClubId: string,
  leagueId: string,
  id: string,
): Fixture {
  return {
    id,
    leagueId,
    round: 10,
    homeClubId,
    awayClubId,
    played: false,
    homeGoals: null,
    awayGoals: null,
    homeXg: 0,
    awayXg: 0,
    isKnockout: false,
  };
}

test('Ajuste 2 (1): monotonic scaling across execution levels 45, 60, 75, and 92', () => {
  const levels = [45, 60, 75, 92];
  const execFactors = levels.map(computeTacticalExecutionFactor);
  const reorgFactors = levels.map((e) => computeFormationReorganizationFactor(e, 1.0));
  const indFactors = levels.map((e) => computeIndividualAdjustmentFactor(e, 1.0));
  const subLosses = levels.map((e) => computeSubstitutionCohesionLoss(e, 0.92));
  const recoveryRates = levels.map(computeCohesionRecoveryPerSeq);
  const assimRates = levels.map(computeTacticalAssimilationRatePerSeq);

  for (let i = 1; i < levels.length; i++) {
    assert.ok(execFactors[i] > execFactors[i - 1], 'execFactor must increase monotonically');
    assert.ok(reorgFactors[i] > reorgFactors[i - 1], 'reorgFactor must increase monotonically');
    assert.ok(indFactors[i] > indFactors[i - 1], 'indFactor must increase monotonically');
    assert.ok(subLosses[i] < subLosses[i - 1], 'sub cohesion loss must decrease monotonically');
    assert.ok(recoveryRates[i] > recoveryRates[i - 1], 'recovery rate must increase monotonically');
    assert.ok(assimRates[i] > assimRates[i - 1], 'assimilation rate must increase monotonically');
  }
});

test('Ajuste 2 (2): identical original decision regardless of competencies.execution', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const clubIds = Object.keys(state.clubs).sort();
  const levels = [45, 60, 75, 92];

  let checkedMatches = 0;
  for (let i = 0; i < 12; i++) {
    const homeClubId = clubIds[i];
    const awayClubId = clubIds[i + 12];
    const homeClub = state.clubs[homeClubId];
    const baseCoach = buildDeterministicOpponentCoach(homeClub, state.season, 2026);
    const fx = makeFixture(homeClubId, awayClubId, homeClub.leagueId, `aj2_same_dec_${i}`);

    const firstDecisions: string[] = [];
    for (const exec of levels) {
      const profile = buildCoachMatchProfile(
        {
          ...baseCoach,
          competencies: { perception: 82, judgment: 82, execution: exec },
        },
        { clubId: homeClubId, side: 'home', season: state.season, isUserClub: false },
      );
      const out = simulateMatch(fx, state.clubs, state.players, {
        season: state.season,
        worldSeed: 7000 + i,
        includeFullReport: false,
        homeCoach: profile,
      });
      const firstExec = out.coachMemory?.home.records.find(
        (r) => r.executed && r.decision.type !== 'no_action',
      );
      if (firstExec) {
        firstDecisions.push(JSON.stringify({ m: firstExec.minute, d: firstExec.decision }));
      }
    }
    if (firstDecisions.length === levels.length) {
      checkedMatches++;
      for (const sig of firstDecisions) {
        assert.equal(sig, firstDecisions[0], 'first executed decision must be identical across all execution levels');
      }
    }
  }
  assert.ok(checkedMatches >= 8, `expected >=8 matches with first decisions, got ${checkedMatches}`);
});

test('Ajuste 2 (3): formation reorganization cost scales proportionally with real complexity', () => {
  const simple = computeFormationChangeComplexity({
    activeCount: 11,
    positionChangedCount: 1,
    roleChangedOnlyCount: 2,
    improvisedCount: 0,
    totalFitDeficit: 0.12,
  });
  const extensive = computeFormationChangeComplexity({
    activeCount: 11,
    positionChangedCount: 7,
    roleChangedOnlyCount: 2,
    improvisedCount: 3,
    totalFitDeficit: 1.4,
  });

  assert.ok(extensive.complexity > simple.complexity);

  const lossSimpleLow = computeFormationChangeCohesionLoss(45, simple);
  const lossExtLow = computeFormationChangeCohesionLoss(45, extensive);
  const lossExtHigh = computeFormationChangeCohesionLoss(92, extensive);

  assert.ok(lossExtLow > lossSimpleLow, 'extensive change must cost more cohesion than simple change');
  assert.ok(lossExtLow > lossExtHigh, 'low execution must suffer greater reorganization loss than high execution');
});

test('Ajuste 2 (4): natural changes cost less than improvisations for individual adjustments and substitutions', () => {
  const roleOnly = computeIndividualAdjustmentCohesionLoss({
    execution: 55,
    isRoleChange: true,
    isPositionChange: false,
    fitFactor: 1.0,
  });
  const naturalMove = computeIndividualAdjustmentCohesionLoss({
    execution: 55,
    isRoleChange: true,
    isPositionChange: true,
    fitFactor: 0.92,
  });
  const improvisedSwap = computeIndividualAdjustmentCohesionLoss({
    execution: 55,
    isRoleChange: true,
    isPositionChange: true,
    fitFactor: 0.76,
    swappedPlayer: true,
    swappedFitFactor: 0.80,
  });
  assert.ok(naturalMove > roleOnly, 'position move must cost more than role-only adjustment');
  assert.ok(improvisedSwap > naturalMove, 'improvised swap must cost more than natural move');

  const subNatural = computeSubstitutionCohesionLoss(55, 1.0);
  const subSecondary = computeSubstitutionCohesionLoss(55, 0.92);
  const subImprovised = computeSubstitutionCohesionLoss(55, 0.78);
  assert.ok(subSecondary > subNatural);
  assert.ok(subImprovised > subSecondary);
});

test('Ajuste 2 (5): stacked interventions accumulate controllably with safe floor', () => {
  const afterFirst = applyCohesionDisruption(1.0, 0.045);
  const afterSecond = applyCohesionDisruption(afterFirst, 0.025);
  const afterMany = applyCohesionDisruption(
    applyCohesionDisruption(applyCohesionDisruption(afterSecond, 0.05), 0.05),
    0.05,
  );

  // Strictly worse than Math.min(afterFirst, 1 - 0.025)
  assert.ok(afterSecond < afterFirst, 'second intervention must accumulate extra loss');
  assert.ok(afterSecond < Math.min(afterFirst, 1 - 0.025));
  assert.equal(afterMany, MIN_COHESION_FACTOR, 'accumulated cohesion must respect MIN_COHESION_FACTOR floor');
});

test('Ajuste 2 (6): cohesion recovers gradually and faster for higher execution', () => {
  let cLow = 0.95;
  let cHigh = 0.95;
  const rLow = computeCohesionRecoveryPerSeq(45);
  const rHigh = computeCohesionRecoveryPerSeq(92);

  for (let seq = 0; seq < 20; seq++) {
    cLow = Math.min(1.0, cLow + rLow);
    cHigh = Math.min(1.0, cHigh + rHigh);
  }
  assert.ok(cLow > 0.95 && cLow < 1.0, 'low execution recovers gradually');
  assert.ok(cHigh > cLow, 'high execution recovers strictly faster');
});

test('Ajuste 2 (7): tactical instructions assimilate progressively without permanent residue', () => {
  const initLow = applyTacticalFieldTransition<'mentality'>(
    { equilibrada: 1.0 },
    'ofensiva',
    computeTacticalExecutionFactor(45),
  );
  const initHigh = applyTacticalFieldTransition<'mentality'>(
    { equilibrada: 1.0 },
    'ofensiva',
    computeTacticalExecutionFactor(92),
  );

  let lowDist = initLow;
  let highDist = initHigh;
  const rateLow = computeTacticalAssimilationRatePerSeq(45);
  const rateHigh = computeTacticalAssimilationRatePerSeq(92);

  for (let i = 0; i < 70; i++) {
    lowDist = assimilateTacticalField(lowDist, 'ofensiva', rateLow).distribution;
    highDist = assimilateTacticalField(highDist, 'ofensiva', rateHigh).distribution;
  }

  assert.ok((lowDist.ofensiva ?? 0) > (initLow.ofensiva ?? 0), 'low execution must converge over time');
  assert.ok((highDist.ofensiva ?? 0) >= (lowDist.ofensiva ?? 0), 'high execution converges faster');
  assert.equal(highDist.ofensiva, 1.0, 'high execution eliminates residual instruction cleanly');

  const blend = {
    mentality: lowDist,
    pressing: { padrao: 1.0 },
    defensiveLine: { media: 1.0 },
    width: { equilibrada: 1.0 },
    tempo: { padrao: 1.0 },
    passingStyle: { misto: 1.0 },
  };
  const pct = computeTacticalAssimilationPct(
    {
      mentality: 'ofensiva',
      pressing: 'padrao',
      defensiveLine: 'media',
      width: 'equilibrada',
      tempo: 'padrao',
      passingStyle: 'misto',
    },
    blend,
  );
  assert.ok(pct > 90 && pct < 100);
});

test('Ajuste 2 (8): compactness, widthSpread, and tempo changes produce observable match effects', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const clubIds = Object.keys(state.clubs).sort();
  const homeId = clubIds[0];
  const awayId = clubIds[1];
  const baseHome = state.clubs[homeId];
  const frozenCoachHome = {
    ...buildCoachMatchProfile(
      {
        ...buildDeterministicOpponentCoach(baseHome, state.season, 2026),
        competencies: { perception: 80, judgment: 80, execution: 90 },
      },
      { clubId: homeId, side: 'home', season: state.season, isUserClub: false },
    ),
    traits: { riskAppetite: 1, patience: 100, adaptability: 1, demandingness: 1 },
  };

  // Compare narrow vs wide team setups across 16 matches to confirm corridor/widthSpread telemetry diverges
  const clubsNarrow = {
    ...state.clubs,
    [homeId]: {
      ...baseHome,
      tactics: { ...baseHome.tactics, width: 'estreita' as const, defensiveLine: 'baixa' as const, tempo: 'lento' as const },
    },
  };
  const clubsWide = {
    ...state.clubs,
    [homeId]: {
      ...baseHome,
      tactics: { ...baseHome.tactics, width: 'larga' as const, defensiveLine: 'alta' as const, tempo: 'veloz' as const },
    },
  };

  let narrowCenter = 0;
  let wideCenter = 0;
  let narrowPasses = 0;
  let widePasses = 0;
  for (let s = 0; s < 16; s++) {
    const fx = makeFixture(homeId, awayId, baseHome.leagueId, `aj2_cw_${s}`);
    const outN = simulateMatch(fx, clubsNarrow, state.players, {
      season: state.season,
      worldSeed: 8100 + s,
      homeCoach: frozenCoachHome,
    });
    const outW = simulateMatch(fx, clubsWide, state.players, {
      season: state.season,
      worldSeed: 8100 + s,
      homeCoach: frozenCoachHome,
    });
    narrowCenter += outN.report!.spatial.corridorUsage.home.center;
    wideCenter += outW.report!.spatial.corridorUsage.home.center;
    narrowPasses += outN.report!.teamStats.home.passesAttempted;
    widePasses += outW.report!.teamStats.home.passesAttempted;
  }

  assert.ok(narrowCenter > wideCenter, `narrow block should use center more (${narrowCenter} vs ${wideCenter})`);
  assert.ok(narrowPasses > widePasses, `slower tempo should record more passes (${narrowPasses} vs ${widePasses})`);
});

test('Ajuste 2 (9): tacticalTransitionInProgress tracks real stabilization state instead of fixed 14-min window', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const clubIds = Object.keys(state.clubs).sort();
  const homeId = clubIds[0];
  const awayId = clubIds[1];
  const fx = makeFixture(homeId, awayId, state.clubs[homeId].leagueId, 'aj2_stab_snap');
  const coach = buildCoachMatchProfile(
    buildDeterministicOpponentCoach(state.clubs[homeId], state.season, 2026),
    { clubId: homeId, side: 'home', season: state.season, isUserClub: false },
  );

  let captured: CoachMatchSnapshot | null = null;
  simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: 2026,
    homeCoach: coach,
    includeFullReport: false,
    onSnapshotObservation: (snap) => {
      if (!captured && snap.ownTeam.side === 'home' && snap.minute >= 35) {
        captured = JSON.parse(JSON.stringify(snap)) as CoachMatchSnapshot;
      }
    },
  });
  assert.ok(captured !== null);
  const baseSnap = captured as CoachMatchSnapshot;
  const entropy = makeEntropy();

  // Case A: unsettled cohesion/assimilation -> transition in progress even with EMPTY history
  const unsettled: CoachMatchSnapshot = {
    ...baseSnap,
    ownTeam: {
      ...baseSnap.ownTeam,
      formationCohesionFactor: 0.96,
      tacticalAssimilationPct: 78,
    },
  };
  assert.equal(
    buildPerceivedObservation(unsettled, coach, [], entropy).tacticalTransitionInProgress,
    true,
  );

  // Case B: fully stabilized -> transition FALSE even if a record was executed 5 minutes ago
  const settled: CoachMatchSnapshot = {
    ...baseSnap,
    minute: 60,
    ownTeam: {
      ...baseSnap.ownTeam,
      formationCohesionFactor: 0.998,
      tacticalAssimilationPct: 99,
    },
  };
  const recentRec = {
    recordId: 'r1',
    evaluationId: 'e1',
    minute: 55,
    side: 'home' as const,
    coachId: coach.coachId,
    coachName: coach.name,
    observation: {
      minute: 55,
      scoreDiff: 0,
      possessionPct: 50,
      xgFor: 0.5,
      xgAgainst: 0.5,
      shotsFor: 5,
      shotsAgainst: 5,
      averageFitness: 88,
      summary: 'ok',
      signals: [],
    },
    decision: {
      type: 'tactical_adjustment' as const,
      decisionId: 'd1',
      changes: { mentality: 'ofensiva' as const },
      reason: 'ok',
      confidence: 0.7,
    },
    rationale: 'ok',
    confidence: 0.7,
    accepted: true,
    executed: true,
    consequences: null,
  };
  assert.equal(
    buildPerceivedObservation(settled, coach, [recentRec], entropy).tacticalTransitionInProgress,
    false,
  );
  // Pure perception+judgment helper works identically regardless of competencies.execution
  const lowCoach = { ...coach, competencies: { ...coach.competencies, execution: 45 } };
  const highCoach = { ...coach, competencies: { ...coach.competencies, execution: 95 } };
  assert.deepEqual(
    evaluateCoachDecision({ snapshot: settled, profile: lowCoach, previousRecords: [recentRec], entropy }).decision,
    evaluateCoachDecision({ snapshot: settled, profile: highCoach, previousRecords: [recentRec], entropy }).decision,
  );
});

test('Ajuste 2 (10, 11, 12): no-decision control, strict determinism, and full lineup/position/role integrity', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const clubIds = Object.keys(state.clubs).sort();

  // (10) Find/verify zero-decision control behavior directly via pure runtime invariants:
  // When no pending tactical blend exists and cohesion is 1.0, assimilationPct === 100 and no change occurs
  const unchanged = assimilateTacticalField({ padrao: 1.0 }, 'padrao', computeTacticalAssimilationRatePerSeq(45));
  assert.equal(unchanged.changed, false);
  assert.equal(applyCohesionDisruption(1.0, 0), 1.0);

  // (11, 12) Run 10 matches across execution 45 and 92 checking strict determinism and slot/role/player integrity
  for (let i = 0; i < 10; i++) {
    const homeId = clubIds[i];
    const awayId = clubIds[i + 10];
    const homeClub = state.clubs[homeId];
    const baseCoach = buildDeterministicOpponentCoach(homeClub, state.season, 2026);
    const fx = makeFixture(homeId, awayId, homeClub.leagueId, `aj2_int_${i}`);

    for (const exec of [45, 92]) {
      const profile = buildCoachMatchProfile(
        { ...baseCoach, competencies: { perception: 88, judgment: 88, execution: exec } },
        { clubId: homeId, side: 'home', season: state.season, isUserClub: false },
      );
      const a = simulateMatch(fx, state.clubs, state.players, {
        season: state.season,
        worldSeed: 9500 + i,
        homeCoach: profile,
      });
      const b = simulateMatch(fx, state.clubs, state.players, {
        season: state.season,
        worldSeed: 9500 + i,
        homeCoach: profile,
      });
      assert.deepEqual(a.events, b.events);
      assert.deepEqual(a.coachMemory, b.coachMemory);
      assert.equal(a.homeGoals, b.homeGoals);
      assert.equal(a.awayGoals, b.awayGoals);

      const finalOwn = a.coachMemory!.home.lastSnapshot!.ownTeam;
      assert.ok(
        finalOwn.formationCohesionFactor! >= MIN_COHESION_FACTOR &&
          finalOwn.formationCohesionFactor! <= 1.0,
      );
      assert.ok(
        finalOwn.tacticalAssimilationPct! >= 0 && finalOwn.tacticalAssimilationPct! <= 100,
      );
      const active = finalOwn.players.filter((p) => p.onPitch && !p.sentOff && !p.incapacitated);
      assert.equal(new Set(active.map((p) => p.playerId)).size, active.length, 'no duplicate active players');
      assert.equal(new Set(active.map((p) => p.slotIndex)).size, active.length, 'no duplicate occupied slots');
      const slots = FORMATION_SLOTS[finalOwn.formation];
      for (const p of active) {
        assert.ok(p.slotIndex !== null && slots[p.slotIndex] !== undefined, 'valid formation slot index');
        assert.ok(isRoleCompatibleWithPosition(p.assignedRole, p.matchPosition), 'compatible assigned role');
      }
      assert.ok(finalOwn.substitutionsUsed <= 5);
    }
  }
});
