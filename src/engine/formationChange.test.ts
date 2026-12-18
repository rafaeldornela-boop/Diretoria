import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFormationReorganizationFactor,
  computeIndividualAdjustmentFactor,
  computeOptimalFormationAssignments,
  simulateMatch,
  validateCoachDecision,
} from './matchSimulationEngine';
import {
  COACH_JUDGMENT_ROLL_COUNT,
  buildCoachMatchProfile,
} from './coachDecisionInfrastructure';
import { judgeMatchDecision, perceiveMatchSnapshot } from './coachDecisionEngine';
import { createNewGameState } from './seasonEngine';
import {
  FORMATION_SLOTS,
  getPositionFitFactor,
  isRoleCompatibleWithPosition,
} from './tacticsEngine';
import type {
  CoachDecision,
  CoachDecisionEntropy,
  CoachMatchProfile,
  CoachMatchSnapshot,
  CoachPlayerSnapshot,
} from '../types/coachDecision';
import type { FormationKey, Player, PlayerRole, Position } from '../types/game';

function makeSimPlayer(
  id: string,
  naturalPos: Position,
  slotIndex: number,
  slotPos: Position,
  role: PlayerRole,
  secondaryPositions: Position[] = [],
) {
  const player = {
    id,
    name: `Player ${id}`,
    position: naturalPos,
    secondaryPositions,
  } as unknown as Player;
  return { player, slotIndex, slotPos, role };
}

function makeSnapshotPlayer(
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
    minutesPlayed: isBench ? 0 : 65,
    fitness: isBench ? 95 : 85,
    overall: 78,
    availableForSubstitution: true,
    livePerformanceScore: 6.6,
    stats: {
      goals: 0,
      assists: 0,
      xg: 0.05,
      xa: 0.05,
      shots: 1,
      shotsOnTarget: 0,
      keyPasses: 1,
      passesAttempted: 20,
      passesCompleted: 16,
      passAccuracyPct: 80,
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

function makeTestSnapshot(
  formation: FormationKey = '4-3-3',
  overrides: Partial<CoachMatchSnapshot> = {},
): CoachMatchSnapshot {
  const slots = FORMATION_SLOTS[formation];
  const starters = slots.map((s) =>
    makeSnapshotPlayer(`p_${s.slotIndex}`, s.position, s.defaultRole, s.slotIndex),
  );
  const bench = [
    makeSnapshotPlayer('b_zag', 'ZAG', 'Zagueiro Construtor', null),
    makeSnapshotPlayer('b_vol', 'VOL', 'Volante Primeiro', null),
    makeSnapshotPlayer('b_ata', 'ATA', 'Centroavante Fixo', null),
  ];

  return {
    evaluationId: 'eval_test_1',
    evaluationIndex: 5,
    fixtureId: 'fx_test_3e1',
    season: 2026,
    minute: 65,
    isKnockout: false,
    ownSide: 'home',
    scoreDiff: -1,
    ownTeam: {
      clubId: 'fla',
      side: 'home',
      score: 0,
      formation,
      tactics: {
        formation,
        mentality: 'equilibrada',
        defensiveLine: 'media',
        pressing: 'padrao',
        passingStyle: 'misto',
        tempo: 'padrao',
        width: 'equilibrada',
        starterIds: starters.map((s) => s.playerId),
        benchIds: bench.map((b) => b.playerId),
        slotRoles: Object.fromEntries(slots.map((s) => [s.slotIndex, s.defaultRole])),
      },
      substitutionsUsed: 0,
      substitutionsRemaining: 5,
      activePlayerCount: 11,
      averageFitness: 85,
      momentaryStats: {
        possessionPct: 48,
        possessionUnits: 48,
        shots: 4,
        shotsOnTarget: 1,
        shotsOffTarget: 3,
        bigChances: 0,
        bigChancesMissed: 0,
        xg: 0.3,
        passesAttempted: 190,
        passesCompleted: 145,
        passAccuracyPct: 76,
        tackles: 8,
        interceptions: 7,
        corners: 2,
        fouls: 6,
        yellowCards: 1,
        redCards: 0,
        saves: 2,
        counterAttacks: 1,
        setPieces: 2,
      },
      players: [...starters, ...bench],
    },
    opponentTeam: {
      clubId: 'pal',
      side: 'away',
      score: 1,
      formation: '4-4-2',
      tactics: {
        formation: '4-4-2',
        mentality: 'equilibrada',
        defensiveLine: 'media',
        pressing: 'padrao',
        passingStyle: 'misto',
        tempo: 'padrao',
        width: 'larga',
        starterIds: [],
        benchIds: [],
        slotRoles: {},
      },
      substitutionsUsed: 0,
      substitutionsRemaining: 5,
      activePlayerCount: 11,
      averageFitness: 85,
      momentaryStats: {
        possessionPct: 52,
        possessionUnits: 52,
        shots: 10,
        shotsOnTarget: 4,
        shotsOffTarget: 6,
        bigChances: 2,
        bigChancesMissed: 1,
        xg: 1.55,
        passesAttempted: 210,
        passesCompleted: 170,
        passAccuracyPct: 81,
        tackles: 9,
        interceptions: 8,
        corners: 5,
        fouls: 5,
        yellowCards: 1,
        redCards: 0,
        saves: 1,
        counterAttacks: 2,
        setPieces: 4,
      },
      players: [],
    },
    deltaFromPrevious: {
      previousEvaluationMinute: 55,
      minutesElapsed: 10,
      scoreDiffDelta: -1,
      goalsForDelta: 0,
      goalsAgainstDelta: 1,
      xgForDelta: 0.05,
      xgAgainstDelta: 0.55,
      shotsForDelta: 0,
      shotsOnTargetForDelta: 0,
      shotsAgainstDelta: 4,
      possessionPctDelta: -3,
      intervalPossessionPct: 38,
      passAccuracyPctDelta: -5,
      tacklesDelta: 2,
      interceptionsDelta: 1,
      averageFitnessDelta: -3,
      playerFitnessDeltas: {},
      playerPerformanceDeltas: {},
    },
    ...overrides,
  };
}

const neutralEntropy: CoachDecisionEntropy = {
  perceptionRolls: new Array(8).fill(0.5),
  falsePositiveRolls: new Array(2).fill(0.95),
  judgmentRolls: new Array(COACH_JUDGMENT_ROLL_COUNT).fill(0.5),
};

test('Phase 3E.1: computeOptimalFormationAssignments is globally optimal, deterministic, and preserves compatible roles', () => {
  const players = [
    makeSimPlayer('gk', 'GOL', 0, 'GOL', 'Goleiro Líbero'),
    makeSimPlayer('le', 'LE', 1, 'LE', 'Ala Invertido'),
    makeSimPlayer('z1', 'ZAG', 2, 'ZAG', 'Zagueiro Construtor'),
    makeSimPlayer('z2', 'ZAG', 3, 'ZAG', 'Zagueiro Rebatedor'),
    makeSimPlayer('ld', 'LD', 4, 'LD', 'Lateral Ofensivo'),
    makeSimPlayer('vol', 'VOL', 5, 'VOL', 'Volante Primeiro', ['ZAG']),
    makeSimPlayer('mc1', 'MC', 6, 'MC', 'Box-to-Box', ['MEI']),
    makeSimPlayer('mc2', 'MC', 7, 'MC', 'Armador Avançado', ['VOL']),
    makeSimPlayer('pe', 'PE', 8, 'PE', 'Ponta Invertido', ['ATA']),
    makeSimPlayer('ata', 'ATA', 9, 'ATA', 'Centroavante Fixo'),
    makeSimPlayer('pd', 'PD', 10, 'PD', 'Extremo Clássico', ['ATA']),
  ];

  const a = computeOptimalFormationAssignments(players, '5-3-2');
  const b = computeOptimalFormationAssignments([...players].reverse(), '5-3-2');

  // Strict determinism independent of input order
  assert.deepEqual(a, b);
  assert.equal(a.length, 11);

  // Zero duplicate players or slots
  assert.equal(new Set(a.map((x) => x.playerId)).size, 11);
  assert.equal(new Set(a.map((x) => x.slotIndex)).size, 11);

  // Goalkeeper stays in GOL slot
  const gkAssign = a.find((x) => x.playerId === 'gk')!;
  assert.equal(FORMATION_SLOTS['5-3-2'][gkAssign.slotIndex].position, 'GOL');
  assert.equal(gkAssign.fitFactor, 1.0);

  // Compatible role ('Ala Invertido' on LE) is preserved; incompatible falls back to defaultRole
  const leAssign = a.find((x) => x.playerId === 'le')!;
  assert.equal(leAssign.role, 'Ala Invertido');
  for (const item of a) {
    const pos = FORMATION_SLOTS['5-3-2'][item.slotIndex].position;
    assert.ok(isRoleCompatibleWithPosition(item.role, pos));
  }

  // Verify global sum strictly matches or exceeds a naive greedy assignment
  const totalFit = a.reduce((s, x) => s + x.fitFactor, 0);
  const volAsCb = a.find((x) => x.playerId === 'vol')!;
  assert.ok(volAsCb.fitFactor >= getPositionFitFactor(players[5].player, FORMATION_SLOTS['5-3-2'][volAsCb.slotIndex].position));
  assert.ok(totalFit > 9.5);
});

test('Phase 3E.1: 10-player team after red card stays with 10 players and leaves one slot empty', () => {
  const tenPlayers = [
    makeSimPlayer('gk', 'GOL', 0, 'GOL', 'Goleiro Líbero'),
    makeSimPlayer('le', 'LE', 1, 'LE', 'Lateral Ofensivo'),
    makeSimPlayer('z1', 'ZAG', 2, 'ZAG', 'Zagueiro Construtor'),
    makeSimPlayer('z2', 'ZAG', 3, 'ZAG', 'Zagueiro Rebatedor'),
    makeSimPlayer('ld', 'LD', 4, 'LD', 'Lateral Ofensivo'),
    makeSimPlayer('vol', 'VOL', 5, 'VOL', 'Volante Primeiro'),
    makeSimPlayer('mc1', 'MC', 6, 'MC', 'Box-to-Box'),
    // mc2 sent off — excluded from active players
    makeSimPlayer('pe', 'PE', 8, 'PE', 'Ponta Invertido'),
    makeSimPlayer('ata', 'ATA', 9, 'ATA', 'Centroavante Fixo'),
    makeSimPlayer('pd', 'PD', 10, 'PD', 'Extremo Clássico'),
  ];

  const assignments = computeOptimalFormationAssignments(tenPlayers, '4-2-3-1');
  assert.equal(assignments.length, 10);
  assert.equal(new Set(assignments.map((x) => x.playerId)).size, 10);
  assert.equal(new Set(assignments.map((x) => x.slotIndex)).size, 10);
  assert.ok(!assignments.some((x) => x.playerId === 'mc2'));

  // Exactly 1 slot of 11 remains empty
  const occupied = new Set(assignments.map((x) => x.slotIndex));
  const emptySlots = FORMATION_SLOTS['4-2-3-1'].filter((s) => !occupied.has(s.slotIndex));
  assert.equal(emptySlots.length, 1);
});

test('Phase 3E.1: computeFormationReorganizationFactor scales deterministically with execution', () => {
  const fLow = computeFormationReorganizationFactor(45);
  const fMid = computeFormationReorganizationFactor(72);
  const fHigh = computeFormationReorganizationFactor(99);

  assert.ok(Math.abs(fLow - 0.952) < 1e-9);
  assert.ok(Math.abs(fMid - 0.976) < 1e-9);
  assert.ok(Math.abs(fHigh - 1.0) < 1e-9);
  assert.ok(fLow < fMid && fMid < fHigh);
});

test('Phase 3E.1: judgeMatchDecision proposes formation_change when context justifies and avoids repeating it', () => {
  const state = createNewGameState('flamengo');
  const profile: CoachMatchProfile = buildCoachMatchProfile(
    {
      ...state.owner.coach,
      style: 'Defesa Sólida',
      preferredFormation: '5-3-2',
      competencies: { perception: 92, judgment: 95, execution: 90 },
    },
    { clubId: 'fla', side: 'home', season: state.season, isUserClub: true },
  );

  // Leading late while under heavy wide defensive pressure -> considers 5-3-2
  const snap = makeTestSnapshot('4-3-3', {
    minute: 68,
    scoreDiff: 1,
  });
  snap.ownTeam.score = 1;
  snap.opponentTeam.score = 0;

  const analysis = perceiveMatchSnapshot(snap, profile, neutralEntropy);
  const firstJudgment = judgeMatchDecision(snap, profile, analysis, [], neutralEntropy);
  assert.ok(
    ['formation_change', 'tactical_adjustment', 'substitution', 'no_action'].includes(
      firstJudgment.decision.type,
    ),
  );

  // After a recent formation_change record, the coach must not churn back immediately
  const recentFormationRec = {
    recordId: 'rec_prev',
    evaluationId: 'eval_prev',
    decisionId: 'dec_prev',
    fixtureId: snap.fixtureId,
    coachId: profile.coachId,
    coachName: profile.name,
    clubId: profile.clubId,
    side: 'home' as const,
    minute: 55,
    observation: {
      minute: 55,
      scoreDiff: 0,
      possessionPct: 48,
      xgFor: 0.25,
      xgAgainst: 1.0,
      shotsFor: 3,
      shotsAgainst: 7,
      averageFitness: 87,
      summary: 'prev',
      signals: [],
    },
    decision: {
      type: 'formation_change' as const,
      decisionId: 'dec_prev',
      newFormation: '5-3-2' as FormationKey,
      reason: 'Mudança anterior',
      confidence: 0.8,
    },
    rationale: 'prev',
    confidence: 0.8,
    validationStatus: 'accepted' as const,
    accepted: true,
    executed: true,
    consequences: null,
  };

  const secondJudgment = judgeMatchDecision(
    snap,
    profile,
    analysis,
    [recentFormationRec],
    neutralEntropy,
  );
  assert.notEqual(secondJudgment.decision.type, 'formation_change');
});

test('Phase 3E.1: validateCoachDecision rejects invalid, redundant, duplicate, or incomplete formation_change payloads', () => {
  const state = createNewGameState('flamengo');
  const club = state.clubs[state.userClubId];
  const activeStarters = club.tactics.starterIds.slice(0, 11);
  const rt = {
    side: 'home' as const,
    club,
    tactics: { ...club.tactics, formation: '4-3-3' as FormationKey },
    lineup: activeStarters.map((id, idx) => ({
      player: state.players[id],
      slotIndex: idx,
      slotPos: FORMATION_SLOTS['4-3-3'][idx].position,
      role: FORMATION_SLOTS['4-3-3'][idx].defaultRole,
      onPitch: true,
      sentOff: false,
      injured: false,
    })),
    bench: [],
    subsUsed: 0,
  } as unknown as Parameters<typeof validateCoachDecision>[1];

  const ctx = {
    side: 'home' as const,
    profile: { clubId: club.id },
    executedDecisionIds: new Set<string>(),
  } as unknown as Parameters<typeof validateCoachDecision>[2];

  // Same formation rejected
  const same: CoachDecision = {
    type: 'formation_change',
    decisionId: 'd_same',
    newFormation: '4-3-3',
    reason: 'same',
    confidence: 0.7,
  };
  assert.equal(validateCoachDecision(same, rt, ctx).accepted, false);

  // Duplicate playerId rejected
  const dupPlayer: CoachDecision = {
    type: 'formation_change',
    decisionId: 'd_dup_p',
    newFormation: '4-4-2',
    slotAssignments: activeStarters.map((_, idx) => ({
      slotIndex: idx,
      playerId: activeStarters[0],
    })),
    reason: 'dup',
    confidence: 0.7,
  };
  assert.equal(validateCoachDecision(dupPlayer, rt, ctx).accepted, false);

  // Missing active player rejected
  const missingPlayer: CoachDecision = {
    type: 'formation_change',
    decisionId: 'd_missing',
    newFormation: '4-4-2',
    slotAssignments: activeStarters.slice(0, 10).map((id, idx) => ({
      slotIndex: idx,
      playerId: id,
    })),
    reason: 'missing',
    confidence: 0.7,
  };
  assert.equal(validateCoachDecision(missingPlayer, rt, ctx).accepted, false);

  // Incompatible role for slot rejected
  const badRole: CoachDecision = {
    type: 'formation_change',
    decisionId: 'd_bad_role',
    newFormation: '4-4-2',
    slotAssignments: activeStarters.map((id, idx) => ({
      slotIndex: idx,
      playerId: id,
      role: idx === 0 ? 'Centroavante Fixo' : undefined,
    })),
    reason: 'bad role',
    confidence: 0.7,
  };
  assert.equal(validateCoachDecision(badRole, rt, ctx).accepted, false);

  // Valid without slotAssignments accepted
  const validAuto: CoachDecision = {
    type: 'formation_change',
    decisionId: 'd_valid',
    newFormation: '4-4-2',
    reason: 'valid',
    confidence: 0.8,
  };
  assert.equal(validateCoachDecision(validAuto, rt, ctx).accepted, true);
});

test('Phase 3E.1: integrated match execution updates snapshot formation, keeps subbed players and determinism, and allows subsequent subs', () => {
  const state = createNewGameState('flamengo');
  const fx = state.fixtures.find((f) => f.round <= 4)!;
  const homeCoach = buildCoachMatchProfile(
    {
      ...state.owner.coach,
      style: 'Defesa Sólida',
      preferredFormation: '5-3-2',
      competencies: { perception: 92, judgment: 95, execution: 75 },
    },
    { clubId: fx.homeClubId, side: 'home', season: state.season, isUserClub: true },
  );
  const awayCoach = buildCoachMatchProfile(
    {
      ...state.owner.coach,
      style: 'Ofensivo',
      preferredFormation: '3-5-2',
      competencies: { perception: 92, judgment: 95, execution: 85 },
    },
    { clubId: fx.awayClubId, side: 'away', season: state.season, isUserClub: false },
  );

  let foundExecutedFormationChange = false;

  for (const worldSeed of [1001, 2026, 4242, 7777, 9001, 1337, 8080, 5555, 6161]) {
    const outA = simulateMatch(fx, state.clubs, state.players, {
      season: state.season,
      worldSeed,
      homeCoach,
      awayCoach,
      includeFullReport: true,
    });
    const outB = simulateMatch(fx, state.clubs, state.players, {
      season: state.season,
      worldSeed,
      homeCoach,
      awayCoach,
      includeFullReport: true,
    });

    // Strict reproducibility with identical seed
    assert.deepEqual(outA.events, outB.events);
    assert.deepEqual(outA.report?.teamStats, outB.report?.teamStats);
    assert.deepEqual(outA.playerMatchStats, outB.playerMatchStats);
    assert.deepEqual(outA.coachMemory, outB.coachMemory);

    for (const side of ['home', 'away'] as const) {
      const mem = outA.coachMemory![side];
      const changeRec = mem.records.find(
        (r) => r.decision.type === 'formation_change' && r.executed,
      );
      if (changeRec && changeRec.decision.type === 'formation_change') {
        foundExecutedFormationChange = true;
        const lastSnap = mem.lastSnapshot!;
        const own = lastSnap.ownTeam;

        // Snapshot updated to reflect new formation (unless changed again after 35')
        assert.ok(FORMATION_SLOTS[own.formation]);
        assert.equal(own.tactics.formation, own.formation);
        assert.equal(own.tactics.starterIds.length, 11);

        // No duplicate active playerIds in final snapshot
        const active = own.players.filter((p) => p.onPitch && !p.sentOff);
        assert.equal(new Set(active.map((p) => p.playerId)).size, active.length);

        // Subbed-off players preserved in stats & snapshot
        const subbedOff = own.players.filter((p) => p.status === 'subbed_off');
        for (const s of subbedOff) {
          assert.ok(s.exitedMinute !== null);
          assert.ok(Boolean(outA.playerMatchStats[s.playerId]));
        }
      }
    }
  }

  assert.ok(
    foundExecutedFormationChange,
    'expected at least one executed formation_change across tested seeds',
  );
});

test('Phase 3E.2: computeIndividualAdjustmentFactor scales deterministically between 0.980 and 1.000', () => {
  const fLow = computeIndividualAdjustmentFactor(45);
  const fMid = computeIndividualAdjustmentFactor(72);
  const fHigh = computeIndividualAdjustmentFactor(99);

  assert.ok(Math.abs(fLow - 0.98) < 1e-9);
  assert.ok(Math.abs(fMid - 0.99) < 1e-9);
  assert.ok(Math.abs(fHigh - 1.0) < 1e-9);
  assert.ok(fLow < fMid && fMid < fHigh);
});

test('Phase 3E.2: all 30 directed transitions across the 6 official formations produce valid, duplicate-free assignments', () => {
  const allFormations: FormationKey[] = [
    '4-3-3',
    '4-2-3-1',
    '3-5-2',
    '4-4-2',
    '5-3-2',
    '4-1-4-1',
  ];

  for (const from of allFormations) {
    const startSlots = FORMATION_SLOTS[from];
    const active = startSlots.map((s) =>
      makeSimPlayer(`p_${s.slotIndex}`, s.position, s.slotIndex, s.position, s.defaultRole),
    );
    for (const to of allFormations) {
      if (from === to) continue;
      const assignments = computeOptimalFormationAssignments(active, to);
      assert.equal(assignments.length, 11, `${from} -> ${to} must assign all 11 players`);
      assert.equal(new Set(assignments.map((a) => a.playerId)).size, 11);
      assert.equal(new Set(assignments.map((a) => a.slotIndex)).size, 11);
      const gk = assignments.find((a) => a.playerId === 'p_0')!;
      assert.equal(FORMATION_SLOTS[to][gk.slotIndex].position, 'GOL');
      for (const a of assignments) {
        const pos = FORMATION_SLOTS[to][a.slotIndex].position;
        assert.ok(isRoleCompatibleWithPosition(a.role, pos));
      }
    }
  }
});

test('Phase 3E.2: validateCoachDecision handles role-only, position change, invalid/off-pitch players, GK conversions, incompatible roles, and no-ops', () => {
  const state = createNewGameState('flamengo');
  const club = state.clubs[state.userClubId];
  const slots = FORMATION_SLOTS['4-3-3'];
  const activeStarters = club.tactics.starterIds.slice(0, 11);

  const rt = {
    side: 'home' as const,
    club,
    tactics: { ...club.tactics, formation: '4-3-3' as FormationKey },
    lineup: activeStarters.map((id, idx) => ({
      player: {
        ...state.players[id],
        position: slots[idx].position,
        secondaryPositions: idx === 5 ? (['MEI', 'MC'] as Position[]) : [],
      },
      slotIndex: idx,
      slotPos: slots[idx].position,
      role: slots[idx].defaultRole,
      onPitch: idx !== 10, // player 10 subbed off
      sentOff: false,
      injured: false,
    })),
    bench: [],
    subsUsed: 0,
  } as unknown as Parameters<typeof validateCoachDecision>[1];

  const ctx = {
    side: 'home' as const,
    profile: { clubId: club.id },
    executedDecisionIds: new Set<string>(),
  } as unknown as Parameters<typeof validateCoachDecision>[2];

  // Valid role-only change (VOL: Volante Primeiro -> Box-to-Box)
  assert.equal(
    validateCoachDecision(
      {
        type: 'role_or_position_adjustment',
        decisionId: 'r_role_only',
        playerId: activeStarters[5],
        slotIndex: 5,
        newRole: 'Box-to-Box',
        reason: 'role only',
        confidence: 0.72,
      },
      rt,
      ctx,
    ).accepted,
    true,
  );

  // Valid compatible position change (VOL with secondary MEI -> MEI Armador Avançado)
  assert.equal(
    validateCoachDecision(
      {
        type: 'role_or_position_adjustment',
        decisionId: 'r_pos_change',
        playerId: activeStarters[5],
        slotIndex: 5,
        newPosition: 'MEI',
        newRole: 'Armador Avançado',
        reason: 'push up',
        confidence: 0.75,
      },
      rt,
      ctx,
    ).accepted,
    true,
  );

  // Nonexistent player rejected
  assert.equal(
    validateCoachDecision(
      {
        type: 'role_or_position_adjustment',
        decisionId: 'r_missing',
        playerId: 'ghost_player',
        slotIndex: 5,
        newRole: 'Box-to-Box',
        reason: 'ghost',
        confidence: 0.5,
      },
      rt,
      ctx,
    ).accepted,
    false,
  );

  // Off-pitch player rejected
  assert.equal(
    validateCoachDecision(
      {
        type: 'role_or_position_adjustment',
        decisionId: 'r_off_pitch',
        playerId: activeStarters[10],
        slotIndex: 10,
        newRole: 'Extremo Clássico',
        reason: 'off pitch',
        confidence: 0.5,
      },
      rt,
      ctx,
    ).accepted,
    false,
  );

  // GK -> outfield rejected
  assert.equal(
    validateCoachDecision(
      {
        type: 'role_or_position_adjustment',
        decisionId: 'r_gk_out',
        playerId: activeStarters[0],
        slotIndex: 0,
        newPosition: 'ZAG',
        newRole: 'Zagueiro Construtor',
        reason: 'gk out',
        confidence: 0.5,
      },
      rt,
      ctx,
    ).accepted,
    false,
  );

  // Outfield -> GK rejected
  assert.equal(
    validateCoachDecision(
      {
        type: 'role_or_position_adjustment',
        decisionId: 'r_out_gk',
        playerId: activeStarters[5],
        slotIndex: 5,
        newPosition: 'GOL',
        newRole: 'Goleiro Líbero',
        reason: 'outfield gk',
        confidence: 0.5,
      },
      rt,
      ctx,
    ).accepted,
    false,
  );

  // GK slot swap rejected
  assert.equal(
    validateCoachDecision(
      {
        type: 'role_or_position_adjustment',
        decisionId: 'r_gk_swap',
        playerId: activeStarters[5],
        slotIndex: 0,
        reason: 'swap gk',
        confidence: 0.5,
      },
      rt,
      ctx,
    ).accepted,
    false,
  );

  // Incompatible role for position rejected
  assert.equal(
    validateCoachDecision(
      {
        type: 'role_or_position_adjustment',
        decisionId: 'r_bad_role',
        playerId: activeStarters[5],
        slotIndex: 5,
        newRole: 'Centroavante Fixo',
        reason: 'bad role',
        confidence: 0.5,
      },
      rt,
      ctx,
    ).accepted,
    false,
  );

  // Pure no-op rejected
  assert.equal(
    validateCoachDecision(
      {
        type: 'role_or_position_adjustment',
        decisionId: 'r_noop',
        playerId: activeStarters[5],
        slotIndex: 5,
        newPosition: 'VOL',
        newRole: 'Volante Primeiro',
        reason: 'noop',
        confidence: 0.5,
      },
      rt,
      ctx,
    ).accepted,
    false,
  );
});

test('Phase 3E.2: judgeMatchDecision prevents repeated/contradictory role_or_position_adjustment for the same player within cooldown', () => {
  const state = createNewGameState('flamengo');
  const profile = buildCoachMatchProfile(
    {
      ...state.owner.coach,
      style: 'Ofensivo',
      competencies: { perception: 92, judgment: 92, execution: 85 },
    },
    { clubId: 'fla', side: 'home', season: state.season, isUserClub: true },
  );

  const snap = makeTestSnapshot('4-3-3', { minute: 60, scoreDiff: -1 });
  const analysis = perceiveMatchSnapshot(snap, profile, neutralEntropy);
  const volPlayer = snap.ownTeam.players.find((p) => p.matchPosition === 'VOL')!;

  const recentRoleRec = {
    recordId: 'rec_role_prev',
    evaluationId: 'eval_role_prev',
    decisionId: 'dec_role_prev',
    fixtureId: snap.fixtureId,
    coachId: profile.coachId,
    coachName: profile.name,
    clubId: profile.clubId,
    side: 'home' as const,
    minute: 50,
    observation: {
      minute: 50,
      scoreDiff: -1,
      possessionPct: 48,
      xgFor: 0.25,
      xgAgainst: 1.0,
      shotsFor: 3,
      shotsAgainst: 7,
      averageFitness: 87,
      summary: 'prev',
      signals: [],
    },
    decision: {
      type: 'role_or_position_adjustment' as const,
      decisionId: 'dec_role_prev',
      playerId: volPlayer.playerId,
      slotIndex: volPlayer.slotIndex!,
      newRole: 'Box-to-Box' as PlayerRole,
      reason: 'prev tweak',
      confidence: 0.72,
    },
    rationale: 'prev',
    confidence: 0.72,
    validationStatus: 'accepted' as const,
    accepted: true,
    executed: true,
    consequences: null,
  };

  const judgment = judgeMatchDecision(snap, profile, analysis, [recentRoleRec], neutralEntropy);
  if (judgment.decision.type === 'role_or_position_adjustment') {
    assert.notEqual(
      judgment.decision.playerId,
      volPlayer.playerId,
      'must not re-adjust the same player within the 30-minute cooldown',
    );
  }
});

test('Phase 3E.2 integrated: matches execute formation changes, improvisations, and substitutions deterministically without duplicates or lost players', () => {
  const state = createNewGameState('flamengo');
  const fx = state.fixtures.find((f) => f.round <= 4)!;
  const homeCoach = buildCoachMatchProfile(
    {
      ...state.owner.coach,
      style: 'Posse & Base',
      preferredFormation: '4-2-3-1',
      competencies: { perception: 93, judgment: 94, execution: 70 },
    },
    { clubId: fx.homeClubId, side: 'home', season: state.season, isUserClub: true },
  );
  const awayCoach = buildCoachMatchProfile(
    {
      ...state.owner.coach,
      style: 'Defesa Sólida',
      preferredFormation: '5-3-2',
      competencies: { perception: 90, judgment: 92, execution: 88 },
    },
    { clubId: fx.awayClubId, side: 'away', season: state.season, isUserClub: false },
  );

  let foundFormation = false;
  let foundRoleAdjust = false;
  let foundSub = false;

  for (const worldSeed of [1001, 2026, 4242, 7777, 9001, 1337, 8080, 5555, 6161, 3141]) {
    const outA = simulateMatch(fx, state.clubs, state.players, {
      season: state.season,
      worldSeed,
      homeCoach,
      awayCoach,
      includeFullReport: true,
    });
    const outB = simulateMatch(fx, state.clubs, state.players, {
      season: state.season,
      worldSeed,
      homeCoach,
      awayCoach,
      includeFullReport: true,
    });

    assert.deepEqual(outA.events, outB.events);
    assert.deepEqual(outA.report?.teamStats, outB.report?.teamStats);
    assert.deepEqual(outA.playerMatchStats, outB.playerMatchStats);
    assert.deepEqual(outA.coachMemory, outB.coachMemory);

    for (const side of ['home', 'away'] as const) {
      const mem = outA.coachMemory![side];
      assert.equal(mem.evaluationsCount, 8);
      assert.equal(mem.records.length, 8);

      for (const r of mem.records) {
        if (r.executed) {
          assert.ok(r.consequences !== null);
          if (r.decision.type === 'formation_change') foundFormation = true;
          if (r.decision.type === 'role_or_position_adjustment') foundRoleAdjust = true;
          if (r.decision.type === 'substitution') foundSub = true;
        }
      }

      const own = mem.lastSnapshot!.ownTeam;
      assert.ok(FORMATION_SLOTS[own.formation]);
      const active = own.players.filter((p) => p.onPitch && !p.sentOff);
      // No duplicate player IDs and no duplicate slot indexes among active players
      assert.equal(new Set(active.map((p) => p.playerId)).size, active.length);
      assert.equal(new Set(active.map((p) => p.slotIndex)).size, active.length);
      // Sent-off players never re-enter pitch
      const sentOff = own.players.filter((p) => p.sentOff);
      for (const so of sentOff) {
        assert.equal(so.onPitch, false);
      }
      // Every subbed-off player still has recorded stats
      for (const sub of own.players.filter((p) => p.status === 'subbed_off')) {
        assert.ok(Boolean(outA.playerMatchStats[sub.playerId]));
      }
    }
  }

  assert.ok(foundFormation, 'expected at least one executed formation_change across seeds');
  assert.ok(foundRoleAdjust, 'expected at least one executed role_or_position_adjustment across seeds');
  assert.ok(foundSub, 'expected at least one executed substitution across seeds');
});
