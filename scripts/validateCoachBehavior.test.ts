import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyDecisionAdequacy,
  detectTacticalOscillations,
  emptyMetrics,
  inspectSnapshotIntegrity,
  recordTeamMatchIntoMetrics,
} from './validateCoachBehavior';
import { createNewGameState } from '../src/engine/seasonEngine';
import { simulateMatch } from '../src/engine/matchSimulationEngine';
import type {
  CoachDecision,
  CoachDecisionRecord,
  CoachMatchSnapshot,
  CoachPlayerSnapshot,
} from '../src/types/coachDecision';
import type { FormationKey, Position } from '../src/types/game';

function makePlayer(
  id: string,
  natPos: Position,
  slotIndex: number | null,
  overrides: Partial<CoachPlayerSnapshot> = {},
): CoachPlayerSnapshot {
  const isBench = slotIndex === null;
  return {
    playerId: id,
    name: `Player ${id}`,
    naturalPosition: natPos,
    secondaryPositions: [],
    matchPosition: natPos,
    assignedRole: natPos === 'GOL' ? 'Goleiro Líbero' : 'Box-to-Box',
    positionalCompatibility: 1,
    slotIndex,
    status: isBench ? 'bench' : 'on_pitch',
    onPitch: !isBench,
    started: !isBench,
    sentOff: false,
    injured: false,
    enteredMinute: 0,
    exitedMinute: null,
    minutesPlayed: isBench ? 0 : 60,
    fitness: isBench ? 96 : 82,
    overall: 76,
    availableForSubstitution: true,
    livePerformanceScore: 6.5,
    stats: {
      goals: 0,
      assists: 0,
      xg: 0.05,
      xa: 0.03,
      shots: 1,
      shotsOnTarget: 0,
      keyPasses: 1,
      passesAttempted: 20,
      passesCompleted: 16,
      passAccuracyPct: 80,
      tackles: 1,
      interceptions: 1,
      duelsWon: 2,
      duelsLost: 2,
      foulsCommitted: 0,
      saves: 0,
      goalsConceded: 0,
      yellowCards: 0,
      redCards: 0,
      offensiveActions: 2,
      defensiveActions: 2,
    },
    ...overrides,
  };
}

function makeSnap(
  evalId: string,
  minute: number,
  formation: FormationKey,
  scoreDiff: number,
  overrides: {
    players?: CoachPlayerSnapshot[];
    subsUsed?: number;
    windowsUsed?: number;
    mentality?: 'defensiva' | 'equilibrada' | 'ofensiva' | 'pressao_total';
    goalsForDelta?: number;
    goalsAgainstDelta?: number;
    isKnockout?: boolean;
  } = {},
): CoachMatchSnapshot {
  const defaultPlayers: CoachPlayerSnapshot[] = [
    makePlayer('gk', 'GOL', 0),
    makePlayer('d1', 'ZAG', 1),
    makePlayer('d2', 'ZAG', 2),
    makePlayer('d3', 'LD', 3),
    makePlayer('d4', 'LE', 4),
    makePlayer('m1', 'VOL', 5),
    makePlayer('m2', 'MC', 6),
    makePlayer('m3', 'MEI', 7),
    makePlayer('a1', 'PE', 8),
    makePlayer('a2', 'PD', 9),
    makePlayer('a3', 'ATA', 10),
    makePlayer('b1', 'ATA', null),
  ];
  const players = overrides.players ?? defaultPlayers;
  const subsUsed = overrides.subsUsed ?? 0;
  const windowsUsed = overrides.windowsUsed ?? 0;
  const mentality = overrides.mentality ?? 'equilibrada';
  const ownTeam = {
    clubId: 'home',
    side: 'home' as const,
    score: Math.max(0, scoreDiff),
    formation,
    tactics: {
      formation,
      mentality,
      defensiveLine: 'media' as const,
      pressing: 'padrao' as const,
      passingStyle: 'misto' as const,
      tempo: 'padrao' as const,
      width: 'equilibrada' as const,
      starterIds: players.filter((p) => p.onPitch).map((p) => p.playerId),
      benchIds: players.filter((p) => p.status === 'bench').map((p) => p.playerId),
      slotRoles: {},
    },
    substitutionsUsed: subsUsed,
    substitutionsRemaining: Math.max(0, 5 - subsUsed),
    subWindowsUsed: windowsUsed,
    subWindowsRemaining: Math.max(0, 3 - windowsUsed),
    activePlayerCount: players.filter((p) => p.onPitch).length,
    averageFitness: 84,
    momentaryStats: {
      possessionPct: 50,
      possessionUnits: 100,
      shots: 6,
      shotsOnTarget: 2,
      shotsOffTarget: 4,
      bigChances: 1,
      bigChancesMissed: 0,
      xg: 0.6,
      passesAttempted: 260,
      passesCompleted: 210,
      passAccuracyPct: 81,
      tackles: 10,
      interceptions: 6,
      corners: 2,
      fouls: 7,
      yellowCards: 1,
      redCards: 0,
      saves: 2,
      counterAttacks: 1,
      setPieces: 2,
    },
    players,
  };
  return {
    evaluationId: evalId,
    evaluationIndex: Math.floor(minute / 10),
    fixtureId: 'val_test',
    season: 1,
    minute,
    isKnockout: overrides.isKnockout ?? false,
    ownSide: 'home',
    scoreDiff,
    ownTeam,
    opponentTeam: { ...structuredClone(ownTeam), clubId: 'away', side: 'away' },
    deltaFromPrevious: {
      previousEvaluationMinute: Math.max(0, minute - 10),
      minutesElapsed: 10,
      scoreDiffDelta: (overrides.goalsForDelta ?? 0) - (overrides.goalsAgainstDelta ?? 0),
      goalsForDelta: overrides.goalsForDelta ?? 0,
      goalsAgainstDelta: overrides.goalsAgainstDelta ?? 0,
      xgForDelta: 0.1,
      xgAgainstDelta: 0.1,
      shotsForDelta: 1,
      shotsOnTargetForDelta: 0,
      shotsAgainstDelta: 1,
      possessionPctDelta: 0,
      passAccuracyPctDelta: 0,
      tacklesDelta: 1,
      interceptionsDelta: 1,
      averageFitnessDelta: -1,
      playerFitnessDeltas: {},
      playerPerformanceDeltas: {},
    },
  };
}

function makeRec(
  evalId: string,
  minute: number,
  decision: CoachDecision,
  opts: {
    accepted?: boolean;
    executed?: boolean;
    trigger?: 'scheduled' | 'post_goal';
    rejectionReason?: string;
  } = {},
): CoachDecisionRecord {
  const accepted = opts.accepted ?? true;
  const executed = opts.executed ?? accepted;
  return {
    recordId: `r_${evalId}`,
    evaluationId: evalId,
    trigger: opts.trigger,
    minute,
    side: 'home',
    coachId: 'c1',
    coachName: 'Coach 1',
    observation: {
      minute,
      scoreDiff: 0,
      possessionPct: 50,
      xgFor: 0.6,
      xgAgainst: 0.6,
      shotsFor: 6,
      shotsAgainst: 6,
      averageFitness: 84,
      summary: '',
      signals: [],
    },
    decision,
    rationale: decision.reason || 'Test',
    confidence: 0.7,
    accepted,
    executed,
    rejectionReason: opts.rejectionReason,
    consequences: null,
  };
}

test('Validator (1 & 6): contabiliza formation_change, reorg mesma formação e substitution.newFormation sem dupla contagem', () => {
  const m = emptyMetrics();
  const s1 = makeSnap('e1', 45, '4-2-3-1', -1);
  const s2 = makeSnap('e2', 76, '4-4-2', -1);
  const s3 = makeSnap('e3', 82, '4-3-3', -1);
  const snaps = new Map([
    ['e1', s1],
    ['e2', s2],
    ['e3', s3],
  ]);
  const records: CoachDecisionRecord[] = [
    makeRec('e1', 45, {
      type: 'substitution',
      decisionId: 'd1',
      outPlayerId: 'm1',
      inPlayerId: 'b1',
      newFormation: '4-4-2',
      slotAssignments: [{ slotIndex: 5, playerId: 'b1' }],
      reason: 'Reorg com troca',
      confidence: 0.8,
    }),
    makeRec('e2', 76, {
      type: 'formation_change',
      decisionId: 'd2',
      newFormation: '4-3-3',
      reason: 'Troca convencional',
      confidence: 0.8,
    }),
    makeRec('e3', 82, {
      type: 'substitution',
      decisionId: 'd3',
      outPlayerId: 'm1',
      inPlayerId: 'b1',
      slotAssignments: [{ slotIndex: 5, playerId: 'b1' }],
      reason: 'Reorg mesma formação',
      confidence: 0.7,
    }),
  ];

  recordTeamMatchIntoMetrics(m, records, snaps, 2, 'Ofensivo');
  assert.equal(m.formations.conventionalFormationChanges, 1);
  assert.equal(m.formations.reorgNewFormation, 1);
  assert.equal(m.formations.reorgSameFormation, 1);
  assert.equal(m.formations.totalStructuralFormationChanges, 2);
  assert.equal(m.formations.transitionPairs['4-2-3-1->4-4-2'], 1);
  assert.equal(m.formations.transitionPairs['4-4-2->4-3-3'], 1);
  assert.equal(m.voluntarySubs, 2);
  assert.equal(m.forcedSubs, 0);
});

test('Validator (2, 7 & 8): separa propostas/aprovadas/rejeitadas/executadas e exclui dados ausentes do denominador', () => {
  const m = emptyMetrics();
  const s1 = makeSnap('e1', 60, '4-3-3', -1);
  const s2 = makeSnap('e2', 65, '4-3-3', -1);
  const snaps = new Map([
    ['e1', s1],
    ['e2', s2],
  ]);
  const records: CoachDecisionRecord[] = [
    makeRec('e1', 60, { type: 'no_action', decisionId: 'n1', reason: 'Manter', confidence: 0.6 }),
    makeRec(
      'e2',
      65,
      { type: 'formation_change', decisionId: 'f1', newFormation: '4-4-2', reason: 'Rejeitada', confidence: 0.7 },
      { accepted: false, executed: false, rejectionReason: 'Cooldown' },
    ),
    makeRec(
      'e3_missing',
      70,
      { type: 'tactical_adjustment', decisionId: 't1', changes: { mentality: 'ofensiva' }, reason: 'Sem snap', confidence: 0.7 },
      { accepted: true, executed: false },
    ),
    makeRec('e4_missing_exec', 75, {
      type: 'tactical_adjustment',
      decisionId: 't2',
      changes: { tempo: 'veloz' },
      reason: 'Exec sem snap',
      confidence: 0.7,
    }),
  ];

  recordTeamMatchIntoMetrics(m, records, snaps, 0, 'Equilibrado');
  assert.equal(m.lifecycle.totalRecords, 4);
  assert.equal(m.lifecycle.noAction, 1);
  assert.equal(m.lifecycle.proposedActions, 3);
  assert.equal(m.lifecycle.approvedActions, 2);
  assert.equal(m.lifecycle.rejectedActions, 1);
  assert.equal(m.lifecycle.executedActions, 1);
  assert.equal(m.lifecycle.approvedNotExecutedActions, 1);
  assert.equal(m.lifecycle.missingSnapshots, 2);
  assert.equal(m.classifiedDecisions, 2);
  assert.equal(m.adequate + m.inadequate + m.neutral, m.classifiedDecisions);
});

test('Validator (3): verifica integridade em todos os snapshots e distingue emergência de goleiro de violação real', () => {
  // Real violations: duplicate player, invalid slot, ineligible player, >5 subs, >3 windows
  const badSnap = makeSnap('ebad', 70, '4-3-3', 0, {
    subsUsed: 6,
    windowsUsed: 4,
    players: [
      makePlayer('gk', 'GOL', 0),
      makePlayer('d1', 'ZAG', 1),
      makePlayer('d1', 'ZAG', 2), // duplicate id
      makePlayer('d2', 'ZAG', 11), // invalid slot >= 11
      makePlayer('m1', 'VOL', 5, { sentOff: true, onPitch: true }), // ineligible on pitch
    ],
  });
  const badRes = inspectSnapshotIntegrity(badSnap);
  assert.ok(badRes.violations.includes('duplicate_player_on_pitch'));
  assert.ok(badRes.violations.includes('invalid_slot_index'));
  assert.ok(badRes.violations.includes('ineligible_player_on_pitch'));
  assert.ok(badRes.violations.includes('substitutions_cap_exceeded'));
  assert.ok(badRes.violations.includes('sub_windows_cap_exceeded'));

  // Legitimate emergency GK (lost GK, zero bench GKs)
  const emergencyGkSnap = makeSnap('e_gk_ok', 70, '4-3-3', 0, {
    players: [
      makePlayer('a3', 'ATA', 0, { matchPosition: 'GOL' }),
      makePlayer('gk_inj', 'GOL', null, { status: 'subbed_off', onPitch: false, incapacitated: true, injured: true }),
      makePlayer('d1', 'ZAG', 1),
    ],
  });
  const okRes = inspectSnapshotIntegrity(emergencyGkSnap);
  assert.equal(okRes.violations.length, 0);
  assert.ok(okRes.legitimateExceptions.includes('emergency_outfield_in_goal'));

  // Invalid outfield GK when bench GK exists
  const invalidGkSnap = makeSnap('e_gk_bad', 70, '4-3-3', 0, {
    players: [
      makePlayer('a3', 'ATA', 0, { matchPosition: 'GOL' }),
      makePlayer('gk_inj', 'GOL', null, { status: 'subbed_off', onPitch: false, incapacitated: true, injured: true }),
      makePlayer('gk_bench', 'GOL', null, { status: 'bench', onPitch: false, availableForSubstitution: true }),
    ],
  });
  const invRes = inspectSnapshotIntegrity(invalidGkSnap);
  assert.ok(invRes.violations.includes('invalid_outfield_in_goal'));
});

test('Validator (4 & 5): detecta reversão estrutural combinada e diferencia oscilação injustificada de adaptação após gol', () => {
  const snaps = new Map<string, CoachMatchSnapshot>([
    ['r1', makeSnap('r1', 35, '4-3-3', 0, { mentality: 'equilibrada' })],
    ['r2', makeSnap('r2', 42, '4-3-3', 0, { mentality: 'ofensiva' })],
    ['r3', makeSnap('r3', 50, '4-3-3', 0, { mentality: 'equilibrada' })],
    ['r4', makeSnap('r4', 52, '4-4-2', 1, { mentality: 'equilibrada', goalsForDelta: 1 })],
    ['r5', makeSnap('r5', 56, '4-4-2', 0, { mentality: 'defensiva', goalsAgainstDelta: 1 })],
    ['r6', makeSnap('r6', 85, '4-4-2', -1)],
  ]);
  const records: CoachDecisionRecord[] = [
    makeRec('r1', 35, { type: 'tactical_adjustment', decisionId: 't1', changes: { mentality: 'ofensiva' }, reason: 'Atacar', confidence: 0.7 }),
    makeRec('r2', 42, { type: 'tactical_adjustment', decisionId: 't2', changes: { mentality: 'equilibrada' }, reason: 'Recuar sem gol', confidence: 0.7 }),
    makeRec('r3', 50, { type: 'substitution', decisionId: 's1', outPlayerId: 'm1', inPlayerId: 'b1', newFormation: '4-4-2', reason: 'Stage 2', confidence: 0.7 }),
    makeRec('r4', 52, { type: 'tactical_adjustment', decisionId: 't3', changes: { mentality: 'defensiva' }, reason: 'Proteger após gol', confidence: 0.7 }, { trigger: 'post_goal' }),
    makeRec('r5', 56, { type: 'tactical_adjustment', decisionId: 't4', changes: { mentality: 'equilibrada' }, reason: 'Buscar após empate', confidence: 0.7 }, { trigger: 'post_goal' }),
    makeRec('r6', 85, { type: 'formation_change', decisionId: 'f2', newFormation: '4-3-3', reason: 'Voltar para 4-3-3', confidence: 0.7 }),
  ];

  const osc = detectTacticalOscillations(records, snaps);
  assert.equal(osc.mentalityOscillationsUnjustified, 1);
  assert.equal(osc.mentalityOscillationsScoreDriven, 1);
  assert.equal(osc.contradictorySequences, 1);
  assert.equal(osc.formationReversals, 1);
  assert.equal(osc.postGoalEvaluations, 2);
});

test('Validator (6b & 9): mantém checagem de falso positivo após 55 min e preserva determinismo de simulação', () => {
  const sLateQuiet = makeSnap('e_late', 70, '4-3-3', 0, { mentality: 'equilibrada' });
  const recLateQuiet = makeRec('e_late', 70, {
    type: 'tactical_adjustment',
    decisionId: 't_late',
    changes: { width: 'larga' },
    reason: 'Sem gatilho',
    confidence: 0.6,
  });
  const resLate = classifyDecisionAdequacy(
    recLateQuiet,
    sLateQuiet,
    [],
    new Map([['e_late', sLateQuiet]]),
    'Equilibrado',
  );
  assert.equal(resLate.verdict, 'inadequate');
  assert.equal(resLate.reason, 'late_unjustified_tactical_adjustment');

  // Approved but not executed must never be classified as adequate executed
  const recAccNotExec = makeRec(
    'e_late',
    70,
    { type: 'formation_change', decisionId: 'f_ne', newFormation: '4-4-2', reason: 'Nao exec', confidence: 0.6 },
    { accepted: true, executed: false },
  );
  const resAccNotExec = classifyDecisionAdequacy(
    recAccNotExec,
    sLateQuiet,
    [],
    new Map([['e_late', sLateQuiet]]),
    'Equilibrado',
  );
  assert.equal(resAccNotExec.verdict, 'neutral');
  assert.equal(resAccNotExec.reason, 'approved_not_executed');

  // Determinism check
  const state = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const fx = state.fixtures.find((f) => f.leagueId === 'br_a' && !f.isKnockout)!;
  const r1 = simulateMatch(fx, state.clubs, state.players, { season: 1, worldSeed: 31337 });
  const r2 = simulateMatch(fx, state.clubs, state.players, { season: 1, worldSeed: 31337 });
  assert.equal(r1.homeGoals, r2.homeGoals);
  assert.equal(r1.awayGoals, r2.awayGoals);
  assert.deepEqual(r1.coachMemory, r2.coachMemory);
});
