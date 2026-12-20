import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCoachDecision } from './coachDecisionEngine';
import {
  buildCoachMatchProfile,
  createCoachRngStream,
  deriveCoachPersonalityTraits,
  sampleCoachDecisionEntropy,
} from './coachDecisionInfrastructure';
import { simulateMatch } from './matchSimulationEngine';
import { createNewGameState } from './seasonEngine';
import type {
  CoachDecisionRecord,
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
    secondaryPositions: pos === 'VOL' ? ['MC', 'MEI'] : [],
    positionFamiliarity: pos === 'VOL' ? { MEI: 75, MC: 85 } : undefined,
    matchPosition: pos,
    assignedRole: role,
    positionalCompatibility: 1,
    slotIndex,
    status: isBench ? 'bench' : 'on_pitch',
    onPitch: !isBench,
    started: !isBench,
    sentOff: false,
    injured: false,
    enteredMinute: 0,
    exitedMinute: null,
    minutesPlayed: isBench ? 0 : 30,
    fitness: isBench ? 96 : 86,
    overall: 78,
    availableForSubstitution: true,
    livePerformanceScore: 6.7,
    stats: {
      goals: 0,
      assists: 0,
      xg: 0.05,
      xa: 0.04,
      shots: 1,
      shotsOnTarget: 0,
      keyPasses: 1,
      passesAttempted: 16,
      passesCompleted: 14,
      passAccuracyPct: 87,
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

function makeProfile(
  style: ClubStaffCoach['style'],
  side: 'home' | 'away' = 'home',
  clubId = 'flamengo',
  competency = 76,
): CoachMatchProfile {
  const coach: ClubStaffCoach = {
    name: `Coach ${style}`,
    style,
    rating: competency,
    preferredFormation: '4-3-3',
    weeklyWage: 25000,
    trust: 70,
    isInterim: false,
    competencies: { perception: competency, judgment: competency, execution: competency },
    personalityTraits: deriveCoachPersonalityTraits({
      name: `Coach ${style}`,
      style,
      rating: competency,
      isInterim: false,
    }),
  };
  return buildCoachMatchProfile(coach, {
    clubId,
    side,
    season: 1,
    isUserClub: false,
  });
}

function makePostGoalSnapshot(params: {
  minute: number;
  ownGoals: number;
  oppGoals: number;
  goalsForDelta: number;
  goalsAgainstDelta: number;
  previousMinute?: number;
  intervalPossessionPct?: number;
  isKnockout?: boolean;
  mentality?: 'defensiva' | 'equilibrada' | 'ofensiva' | 'pressao_total';
}): CoachMatchSnapshot {
  const scoreDiff = params.ownGoals - params.oppGoals;
  const prevMin = params.previousMinute ?? Math.max(0, params.minute - 5);
  const starters = [
    makePlayer('gk', 'GOL', 'Goleiro Líbero', 0, { fitness: 96 }),
    makePlayer('le', 'LE', 'Lateral Ofensivo', 1),
    makePlayer('z1', 'ZAG', 'Zagueiro Construtor', 2),
    makePlayer('z2', 'ZAG', 'Zagueiro Rebatedor', 3),
    makePlayer('ld', 'LD', 'Ala Invertido', 4),
    makePlayer('v1', 'VOL', 'Volante Primeiro', 5),
    makePlayer('mc1', 'MC', 'Box-to-Box', 6),
    makePlayer('mc2', 'MC', 'Box-to-Box', 7),
    makePlayer('pe', 'PE', 'Ponta Invertido', 8),
    makePlayer('pd', 'PD', 'Extremo Clássico', 9),
    makePlayer('ata', 'ATA', 'Centroavante Fixo', 10),
  ];
  const bench = [
    makePlayer('b_gk', 'GOL', 'Goleiro Líbero', null),
    makePlayer('b_mc', 'MC', 'Box-to-Box', null, { overall: 74 }),
    makePlayer('b_ata', 'ATA', 'Centroavante Fixo', null, { overall: 74 }),
  ];

  return {
    evaluationId: `eval_pg_m${params.minute}`,
    evaluationIndex: 9,
    trigger: 'post_goal',
    fixtureId: 'fx_pg_test',
    season: 1,
    minute: params.minute,
    isKnockout: params.isKnockout ?? false,
    ownSide: 'home',
    scoreDiff,
    ownTeam: {
      clubId: 'flamengo',
      side: 'home',
      score: params.ownGoals,
      formation: '4-3-3',
      tactics: {
        mentality: params.mentality ?? 'equilibrada',
        pressing: 'padrao',
        defensiveLine: 'media',
        width: 'equilibrada',
        tempo: 'padrao',
        passingStyle: 'misto',
        formation: '4-3-3',
        starterIds: starters.map((p) => p.playerId),
        benchIds: bench.map((p) => p.playerId),
        slotRoles: {},
      },
      formationCohesionFactor: 1,
      tacticalAssimilationPct: 100,
      substitutionsUsed: 0,
      substitutionsRemaining: 5,
      subWindowsUsed: 0,
      subWindowsRemaining: 3,
      activePlayerCount: 11,
      averageFitness: 86,
      momentaryStats: {
        possessionPct: 50,
        possessionUnits: 50,
        shots: Math.max(2, Math.round(params.minute / 10)),
        shotsOnTarget: Math.max(1, params.ownGoals + 1),
        shotsOffTarget: 2,
        bigChances: Math.max(1, params.ownGoals),
        bigChancesMissed: 0,
        xg: Math.max(0.25, params.ownGoals * 0.35 + 0.2),
        passesAttempted: params.minute * 4,
        passesCompleted: Math.round(params.minute * 3.4),
        passAccuracyPct: 85,
        tackles: 6,
        interceptions: 5,
        corners: 3,
        fouls: 5,
        yellowCards: 0,
        redCards: 0,
        saves: 2,
        counterAttacks: 1,
        setPieces: 2,
      },
      players: [...starters, ...bench],
    },
    opponentTeam: {
      clubId: 'palmeiras',
      side: 'away',
      score: params.oppGoals,
      formation: '4-2-3-1',
      tactics: {
        mentality: 'equilibrada',
        pressing: 'padrao',
        defensiveLine: 'media',
        width: 'equilibrada',
        tempo: 'padrao',
        passingStyle: 'misto',
        formation: '4-2-3-1',
        starterIds: [],
        benchIds: [],
        slotRoles: {},
      },
      substitutionsUsed: 0,
      substitutionsRemaining: 5,
      activePlayerCount: 11,
      averageFitness: 86,
      momentaryStats: {
        possessionPct: 50,
        possessionUnits: 50,
        shots: Math.max(2, Math.round(params.minute / 10)),
        shotsOnTarget: Math.max(1, params.oppGoals + 1),
        shotsOffTarget: 2,
        bigChances: Math.max(1, params.oppGoals),
        bigChancesMissed: 0,
        xg: Math.max(0.25, params.oppGoals * 0.35 + 0.2),
        passesAttempted: params.minute * 4,
        passesCompleted: Math.round(params.minute * 3.3),
        passAccuracyPct: 82,
        tackles: 6,
        interceptions: 5,
        corners: 3,
        fouls: 5,
        yellowCards: 0,
        redCards: 0,
        saves: 2,
        counterAttacks: 1,
        setPieces: 2,
      },
      players: [],
    },
    deltaFromPrevious: {
      previousEvaluationMinute: prevMin,
      minutesElapsed: Math.max(1, params.minute - prevMin),
      scoreDiffDelta: params.goalsForDelta - params.goalsAgainstDelta,
      goalsForDelta: params.goalsForDelta,
      goalsAgainstDelta: params.goalsAgainstDelta,
      xgForDelta: params.goalsForDelta > 0 ? 0.32 : 0.02,
      xgAgainstDelta: params.goalsAgainstDelta > 0 ? 0.32 : 0.02,
      shotsForDelta: params.goalsForDelta > 0 ? 1 : 0,
      shotsOnTargetForDelta: params.goalsForDelta > 0 ? 1 : 0,
      shotsAgainstDelta: params.goalsAgainstDelta > 0 ? 1 : 0,
      possessionPctDelta: 0,
      intervalPossessionPct: params.intervalPossessionPct ?? 50,
      passAccuracyPctDelta: 0,
      tacklesDelta: 0,
      interceptionsDelta: 0,
      averageFitnessDelta: -0.5,
      playerFitnessDeltas: {},
      playerPerformanceDeltas: {},
    },
  };
}

function getEntropy(seed: number) {
  return sampleCoachDecisionEntropy(createCoachRngStream(seed, 'home'));
}

test('Post-goal: gol marcado aos 20 minutos permite manter o plano (no_action) e evita ruído de intervalo curto', () => {
  const snap = makePostGoalSnapshot({
    minute: 20,
    ownGoals: 1,
    oppGoals: 0,
    goalsForDelta: 1,
    goalsAgainstDelta: 0,
    previousMinute: 15,
  });

  const balanced = makeProfile('Equilibrado');
  const res = evaluateCoachDecision({
    snapshot: snap,
    profile: balanced,
    previousRecords: [],
    entropy: getEntropy(101),
  });

  assert.equal(res.observation?.trigger, 'post_goal');
  assert.equal(res.observation?.scoreDiff, 1);
  assert.equal(res.observation?.recentGoalsForDelta, 1);
  assert.equal(res.decision.type, 'no_action');
  // 5-min window is full? Use 2-min interval to verify noise suppression
  const shortSnap = makePostGoalSnapshot({
    minute: 38,
    ownGoals: 1,
    oppGoals: 0,
    goalsForDelta: 1,
    goalsAgainstDelta: 0,
    previousMinute: 35,
    intervalPossessionPct: 35,
  });
  const shortRes = evaluateCoachDecision({
    snapshot: shortSnap,
    profile: balanced,
    previousRecords: [],
    entropy: getEntropy(102),
  });
  assert.ok(!shortRes.analysis.diagnostics.some((d) => d.type === 'low_chance_creation'));
  assert.ok(!shortRes.analysis.diagnostics.some((d) => d.type === 'midfield_control'));
});

test('Post-goal: gol sofrido aos 30 minutos registra contexto game_state sem obrigar troca imediata', () => {
  const snap = makePostGoalSnapshot({
    minute: 30,
    ownGoals: 0,
    oppGoals: 1,
    goalsForDelta: 0,
    goalsAgainstDelta: 1,
    previousMinute: 25,
  });

  const defensive = makeProfile('Defesa Sólida');
  const res = evaluateCoachDecision({
    snapshot: snap,
    profile: defensive,
    previousRecords: [],
    entropy: getEntropy(202),
  });

  const gsDiag = res.analysis.diagnostics.find((d) => d.type === 'game_state');
  assert.ok(gsDiag, 'gol sofrido aos 30m deve gerar contexto game_state');
  assert.equal(res.observation?.scoreDiff, -1);
  assert.equal(res.observation?.recentGoalsAgainstDelta, 1);
  assert.ok(gsDiag!.evidence.some((e) => e.includes('Gol sofrido aos 30')));
  assert.equal(res.decision.type, 'no_action');
});

test('Post-goal: gol sofrido aos 80 minutos gera reação ofensiva coerente sem recuo defensivo', () => {
  const snap = makePostGoalSnapshot({
    minute: 80,
    ownGoals: 0,
    oppGoals: 1,
    goalsForDelta: 0,
    goalsAgainstDelta: 1,
    previousMinute: 75,
    mentality: 'equilibrada',
  });

  const styles: ClubStaffCoach['style'][] = [
    'Ofensivo',
    'Equilibrado',
    'Posse & Base',
    'Defesa Sólida',
  ];
  for (const style of styles) {
    const res = evaluateCoachDecision({
      snapshot: snap,
      profile: makeProfile(style),
      previousRecords: [],
      entropy: getEntropy(303),
    });
    assert.equal(res.observation?.scoreDiff, -1);
    assert.notEqual(res.decision.type, 'no_action');
    if (res.decision.type === 'tactical_adjustment') {
      assert.notEqual(res.decision.changes.defensiveLine, 'baixa');
      assert.notEqual(res.decision.changes.mentality, 'defensiva');
    }
    if (res.decision.type === 'role_or_position_adjustment') {
      assert.notEqual(res.decision.newRole, 'Volante Primeiro');
      assert.notEqual(res.decision.newRole, 'Ala Invertido');
      assert.notEqual(res.decision.newRole, 'Extremo Clássico');
    }
  }
});

test('Post-goal: gol de empate e gol de virada/vantagem refletem placar atualizado e diferenciam estilos', () => {
  // Gol que empata em jogo eliminatório aos 80'
  const tieSnap = makePostGoalSnapshot({
    minute: 80,
    ownGoals: 1,
    oppGoals: 1,
    goalsForDelta: 1,
    goalsAgainstDelta: 0,
    previousMinute: 75,
    isKnockout: true,
  });
  const tieRes = evaluateCoachDecision({
    snapshot: tieSnap,
    profile: makeProfile('Ofensivo'),
    previousRecords: [],
    entropy: getEntropy(404),
  });
  assert.equal(tieRes.observation?.scoreDiff, 0);
  const tieDiag = tieRes.analysis.diagnostics.find((d) => d.type === 'game_state');
  assert.ok(tieDiag?.evidence.some((e) => e.includes('Empate após gol')));

  // Gol que coloca a equipe em vantagem aos 72'
  const leadSnap = makePostGoalSnapshot({
    minute: 72,
    ownGoals: 2,
    oppGoals: 1,
    goalsForDelta: 1,
    goalsAgainstDelta: 0,
    previousMinute: 65,
    mentality: 'ofensiva',
  });
  const defRes = evaluateCoachDecision({
    snapshot: leadSnap,
    profile: makeProfile('Defesa Sólida'),
    previousRecords: [],
    entropy: getEntropy(505),
  });
  const offRes = evaluateCoachDecision({
    snapshot: leadSnap,
    profile: makeProfile('Ofensivo'),
    previousRecords: [],
    entropy: getEntropy(505),
  });
  assert.equal(defRes.observation?.scoreDiff, 1);
  assert.equal(offRes.observation?.scoreDiff, 1);
  assert.ok(
    defRes.analysis.diagnostics.find((d) => d.type === 'game_state')?.evidence.some((e) =>
      e.includes('Gol marcado aos 72'),
    ),
  );
  // Across styles on the same lead goal at 72' (with no pending role tweak), Defesa Sólida closes down while Ofensivo does not
  const leadMentSnap = makePostGoalSnapshot({
    minute: 72,
    ownGoals: 2,
    oppGoals: 1,
    goalsForDelta: 1,
    goalsAgainstDelta: 0,
    previousMinute: 65,
    mentality: 'equilibrada',
  });
  leadMentSnap.ownTeam.players = leadMentSnap.ownTeam.players.map((p) =>
    p.matchPosition === 'LD' || p.matchPosition === 'LE'
      ? { ...p, assignedRole: 'Ala Invertido' }
      : p.matchPosition === 'VOL' || p.matchPosition === 'MC'
        ? { ...p, assignedRole: 'Volante Primeiro' }
        : p,
  );
  const defLeadTac = evaluateCoachDecision({
    snapshot: leadMentSnap,
    profile: makeProfile('Defesa Sólida'),
    previousRecords: [],
    entropy: getEntropy(505),
  });
  const offLeadTac = evaluateCoachDecision({
    snapshot: leadMentSnap,
    profile: makeProfile('Ofensivo'),
    previousRecords: [],
    entropy: getEntropy(505),
  });
  assert.equal(defLeadTac.decision.type, 'tactical_adjustment');
  if (defLeadTac.decision.type === 'tactical_adjustment') {
    assert.equal(defLeadTac.decision.changes.mentality, 'defensiva');
  }
  assert.ok(
    !(offLeadTac.decision.type === 'tactical_adjustment' && offLeadTac.decision.changes.mentality === 'defensiva'),
    'Ofensivo não deve recuar para defensiva imediatamente após marcar aos 72m',
  );
  assert.notDeepEqual(defLeadTac.decision, offLeadTac.decision);
});

test('Post-goal: cooldowns existentes impedem repetir a mesma intervenção em gols consecutivos', () => {
  const firstPrior: CoachDecisionRecord = {
    recordId: 'rec_prior_1',
    evaluationId: 'eval_prior_1',
    trigger: 'post_goal',
    minute: 58,
    side: 'home',
    coachId: 'pg_Equilibrado_home',
    coachName: 'Coach Equilibrado',
    observation: {
      minute: 58,
      scoreDiff: -1,
      possessionPct: 50,
      xgFor: 0.4,
      xgAgainst: 0.8,
      shotsFor: 5,
      shotsAgainst: 6,
      averageFitness: 84,
      summary: 'prior',
      signals: ['game_state'],
    },
    decision: {
      type: 'tactical_adjustment',
      decisionId: 'dec_prior_1',
      changes: { mentality: 'ofensiva' },
      reason: 'Avançar mentalidade.',
      confidence: 0.72,
    },
    rationale: 'prior',
    confidence: 0.72,
    validationStatus: 'accepted',
    accepted: true,
    executed: true,
    consequences: null,
  };

  const snapConsecutive = makePostGoalSnapshot({
    minute: 61,
    ownGoals: 0,
    oppGoals: 2,
    goalsForDelta: 0,
    goalsAgainstDelta: 1,
    previousMinute: 58,
    mentality: 'equilibrada',
  });

  const res = evaluateCoachDecision({
    snapshot: snapConsecutive,
    profile: makeProfile('Equilibrado'),
    previousRecords: [firstPrior],
    entropy: getEntropy(606),
  });

  assert.ok(
    !(res.decision.type === 'tactical_adjustment' && res.decision.changes.mentality === 'ofensiva'),
    'cooldown deve impedir repetir imediatamente mentality: ofensiva após gol consecutivo',
  );
});

test('Post-goal integrado: gols reais geram avaliações pós-gol com placar atualizado, sem duplicidade no mesmo minuto, sem rajada adjacente a checkpoint e com determinismo estrito', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  let sawPostGoal = false;
  let sawConsecutiveGoals = false;
  let sawGoalNearCheckpoint = false;
  let sawPostGoalNoAction = false;
  let checkedDeterminism = false;

  for (let i = 0; i < 60; i++) {
    const worldSeed = 5100 + i;
    const fx = {
      id: `pg_int_${worldSeed}`,
      leagueId: 'br_a',
      competitionId: 'br_a',
      stageName: 'Rodada 10',
      isKnockout: false,
      round: 10,
      homeClubId: 'flamengo',
      awayClubId: 'palmeiras',
      played: false,
      homeGoals: null,
      awayGoals: null,
      homeXg: 0,
      awayXg: 0,
    };

    const out = simulateMatch(fx, state.clubs, state.players, {
      worldSeed,
      homeCoach: makeProfile('Ofensivo', 'home', 'flamengo'),
      awayCoach: makeProfile('Defesa Sólida', 'away', 'palmeiras'),
      includeFullReport: true,
    });

    const goalEvents = out.events.filter((e) => e.type === 'goal' && e.minute < 90);
    const homeMem = out.coachMemory!.home;
    const awayMem = out.coachMemory!.away;

    assert.equal(homeMem.evaluationsCount, homeMem.records.length);
    assert.equal(awayMem.evaluationsCount, awayMem.records.length);
    assert.equal(homeMem.evaluationsCount, awayMem.evaluationsCount);

    // Strictly increasing evaluation minutes (zero same-minute duplicates)
    const evalIds = new Set<string>();
    const recIds = new Set<string>();
    for (let k = 0; k < homeMem.records.length; k++) {
      const r = homeMem.records[k];
      assert.ok(!evalIds.has(r.evaluationId), `duplicate evaluationId ${r.evaluationId}`);
      assert.ok(!recIds.has(r.recordId), `duplicate recordId ${r.recordId}`);
      evalIds.add(r.evaluationId);
      recIds.add(r.recordId);

      assert.equal(r.minute, awayMem.records[k].minute);
      assert.equal(r.trigger, awayMem.records[k].trigger);
      assert.equal(r.observation.scoreDiff + awayMem.records[k].observation.scoreDiff, 0);

      if (k > 0) {
        const prev = homeMem.records[k - 1];
        assert.ok(r.minute > prev.minute, `minute must strictly increase (${prev.minute} -> ${r.minute})`);
        if (r.trigger === 'scheduled' && prev.trigger === 'post_goal') {
          assert.ok(
            r.minute - prev.minute > 2,
            `scheduled checkpoint at ${r.minute}' should be absorbed after post_goal at ${prev.minute}'`,
          );
        }
      }

      if (r.trigger === 'post_goal') {
        sawPostGoal = true;
        if (r.decision.type === 'no_action') sawPostGoalNoAction = true;

        // Verify updated score matches all goals registered up to that evaluation minute
        const goalsUpToMin = goalEvents.filter((g) => g.minute <= r.minute);
        const hGoals = goalsUpToMin.filter((g) => g.team === 'home').length;
        const aGoals = goalsUpToMin.filter((g) => g.team === 'away').length;
        assert.equal(r.observation.scoreDiff, hGoals - aGoals);

        // Verify goal happened close to a scheduled checkpoint was absorbed cleanly
        if ([15, 25, 35, 45, 55, 65, 75, 85].some((cp) => cp >= r.minute && cp - r.minute <= 2)) {
          sawGoalNearCheckpoint = true;
        }
      }
      if (r.executed) {
        assert.ok(r.consequences !== null);
        assert.equal(r.consequences!.minutesAfterDecision, r.consequences!.observedAtMinute - r.minute);
      }
    }

    // Check consecutive goals (<= 5 min apart)
    for (let g = 1; g < goalEvents.length; g++) {
      if (goalEvents[g].minute - goalEvents[g - 1].minute <= 5 && goalEvents[g].minute > goalEvents[g - 1].minute) {
        sawConsecutiveGoals = true;
      }
    }

    if (!checkedDeterminism && goalEvents.length >= 2) {
      const replay = simulateMatch(fx, state.clubs, state.players, {
        worldSeed,
        homeCoach: makeProfile('Ofensivo', 'home', 'flamengo'),
        awayCoach: makeProfile('Defesa Sólida', 'away', 'palmeiras'),
        includeFullReport: true,
      });
      assert.deepEqual(replay.coachMemory, out.coachMemory);
      assert.deepEqual(replay.events, out.events);
      checkedDeterminism = true;
    }
  }

  assert.ok(sawPostGoal, 'expected at least one post_goal evaluation across 60 matches');
  assert.ok(sawPostGoalNoAction, 'expected at least one post_goal evaluation that kept the plan (no_action)');
  assert.ok(sawGoalNearCheckpoint, 'expected at least one goal near a scheduled checkpoint');
  assert.ok(sawConsecutiveGoals, 'expected at least one pair of consecutive goals');
  assert.ok(checkedDeterminism, 'expected strict determinism replay on a multi-goal match');
});
