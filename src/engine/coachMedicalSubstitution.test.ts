import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCoachDecision } from './coachDecisionEngine';
import {
  COACH_FALSE_POSITIVE_ROLL_COUNT,
  COACH_JUDGMENT_ROLL_COUNT,
  COACH_PERCEPTION_ROLL_COUNT,
  buildCoachMatchProfile,
} from './coachDecisionInfrastructure';
import { advanceRoundAndSimulateOthers, createNewGameState } from './seasonEngine';
import { simulateMatch } from './matchSimulationEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';
import type {
  CoachDecisionEntropy,
  CoachMatchProfile,
  CoachMatchSnapshot,
  CoachPlayerSnapshot,
  PreMatchMedicalAdvisory,
  ReadonlyCoachMatchSnapshot,
} from '../types/coachDecision';
import type { ClubStaffCoach, GameState, PlayerRole, Position, TacticsConfig } from '../types/game';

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
    minutesPlayed: isBench ? 0 : 65,
    fitness: isBench ? 96 : 84,
    overall: 79,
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

function makeTactics(starterIds: string[], benchIds: string[]): TacticsConfig {
  return {
    formation: '4-3-3',
    mentality: 'equilibrada',
    defensiveLine: 'media',
    pressing: 'padrao',
    passingStyle: 'misto',
    tempo: 'padrao',
    width: 'equilibrada',
    starterIds,
    benchIds,
    slotRoles: {},
  };
}

function makeSnapshot(params: {
  minute?: number;
  scoreDiff?: number;
  isKnockout?: boolean;
  subsUsed?: number;
  subWindowsUsed?: number;
  targetStarterOverrides?: Partial<CoachPlayerSnapshot>;
  benchOverrides?: Partial<CoachPlayerSnapshot>;
  emptyBench?: boolean;
} = {}): CoachMatchSnapshot {
  const minute = params.minute ?? 65;
  const scoreDiff = params.scoreDiff ?? 2;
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
    makePlayer('ata', 'ATA', 'Centroavante Fixo', 9, {
      overall: 80,
      fitness: 82,
      ...params.targetStarterOverrides,
    }),
    makePlayer('pd', 'PD', 'Ponta Invertido', 10),
  ];
  const bench: CoachPlayerSnapshot[] = params.emptyBench
    ? []
    : [
        makePlayer('b_ata', 'ATA', 'Centroavante Fixo', null, {
          overall: 79,
          fitness: 96,
          ...params.benchOverrides,
        }),
        makePlayer('b_mc', 'MC', 'Box-to-Box', null, { overall: 77, fitness: 96 }),
      ];

  const opps = starters.map((p) => makePlayer(`opp_${p.playerId}`, p.matchPosition, p.assignedRole, p.slotIndex));
  const tactics = makeTactics(
    starters.map((p) => p.playerId),
    bench.map((p) => p.playerId),
  );
  const subsUsed = params.subsUsed ?? 0;
  const subWindowsUsed = params.subWindowsUsed ?? 0;
  const momentary = {
    possessionPct: 52,
    shots: 8,
    shotsOnTarget: 4,
    shotsOffTarget: 4,
    bigChances: 1,
    bigChancesMissed: 0,
    xg: 1.4,
    passesAttempted: 280,
    passesCompleted: 235,
    passAccuracyPct: 84,
    tackles: 10,
    interceptions: 8,
    corners: 4,
    fouls: 7,
    yellowCards: 1,
    redCards: 0,
    saves: 2,
    counterAttacks: 2,
    setPieces: 2,
  };
  return {
    evaluationId: 'eval_test_1',
    evaluationIndex: 5,
    trigger: 'scheduled',
    fixtureId: 'fx_test_med_sub',
    season: 1,
    minute,
    isKnockout: Boolean(params.isKnockout),
    ownSide: 'home',
    scoreDiff,
    ownTeam: {
      clubId: 'club_home',
      side: 'home',
      score: Math.max(0, scoreDiff),
      formation: '4-3-3',
      tactics,
      substitutionsUsed: subsUsed,
      substitutionsRemaining: Math.max(0, 5 - subsUsed),
      subWindowsUsed,
      subWindowsRemaining: Math.max(0, 3 - subWindowsUsed),
      activePlayerCount: 11,
      averageFitness: 84,
      momentaryStats: momentary,
      players: [...starters, ...bench],
    },
    opponentTeam: {
      clubId: 'club_away',
      side: 'away',
      score: Math.max(0, -scoreDiff),
      formation: '4-3-3',
      tactics,
      substitutionsUsed: 0,
      substitutionsRemaining: 5,
      subWindowsUsed: 0,
      subWindowsRemaining: 3,
      activePlayerCount: 11,
      averageFitness: 84,
      momentaryStats: { ...momentary, xg: 0.7 },
      players: opps,
    },
    deltaFromPrevious: null,
  };
}

function makeProfile(overrides: Partial<ClubStaffCoach> = {}): CoachMatchProfile {
  return buildCoachMatchProfile(
    {
      id: 'coach_med_sub_test',
      name: 'Treinador Sub Teste',
      style: 'Equilibrado',
      rating: 78,
      preferredFormation: '4-3-3',
      weeklyWage: 50_000,
      trust: 80,
      isInterim: false,
      competencies: { perception: 82, judgment: 82, execution: 80 },
      personalityTraits: {
        riskAppetite: 20,
        patience: 55,
        adaptability: 85,
        demandingness: 42,
      },
      ...overrides,
    },
    { clubId: 'club_home', side: 'home', season: 1, isUserClub: true },
  );
}

function makeNeutralEntropy(): CoachDecisionEntropy {
  return {
    perceptionRolls: new Array(COACH_PERCEPTION_ROLL_COUNT).fill(0.5),
    falsePositiveRolls: new Array(COACH_FALSE_POSITIVE_ROLL_COUNT).fill(0.99),
    judgmentRolls: new Array(COACH_JUDGMENT_ROLL_COUNT).fill(0.5),
  };
}

const PRESERVAR_ADVISORY: PreMatchMedicalAdvisory = Object.freeze({
  medicalRiskLevel: 'alto',
  medicalRecommendation: 'preservar',
  medicalConfidence: 'alta',
  coachRiskLevel: 'elevado',
  coachRecommendation: 'preservar',
  coachConfidence: 'alta',
  advisoryOnly: true,
});

test('1. Jogador com recomendação preventiva pré-jogo pode ser substituído mesmo com fitness >= 74 e sem lesão em campo', () => {
  const profile = makeProfile();
  const entropy = makeNeutralEntropy();
  const withoutAdvisory = evaluateCoachDecision({
    snapshot: makeSnapshot(),
    profile,
    previousRecords: [],
    entropy,
  });
  const withAdvisory = evaluateCoachDecision({
    snapshot: makeSnapshot({
      targetStarterOverrides: { preMatchMedicalAdvisory: PRESERVAR_ADVISORY },
    }),
    profile,
    previousRecords: [],
    entropy,
  });

  assert.notEqual(
    withoutAdvisory.decision.type === 'substitution' ? withoutAdvisory.decision.outPlayerId : null,
    'ata',
    'Without pre-match advisory or fatigue, healthy ata should not be pulled preventively',
  );
  assert.equal(withAdvisory.decision.type, 'substitution');
  if (withAdvisory.decision.type === 'substitution') {
    assert.equal(withAdvisory.decision.outPlayerId, 'ata');
    assert.equal(withAdvisory.decision.inPlayerId, 'b_ata');
    assert.match(withAdvisory.decision.reason, /recomendação médica pré-jogo/i);
  }
});

test('2. Jogador com recomendação preventiva também pode permanecer em campo (craque/mata-mata/derrota)', () => {
  const starTrailingKnockout = makeSnapshot({
    minute: 65,
    scoreDiff: -1,
    isKnockout: true,
    targetStarterOverrides: {
      overall: 90,
      fitness: 84,
      preMatchMedicalAdvisory: PRESERVAR_ADVISORY,
    },
    benchOverrides: {
      overall: 70,
      fitness: 95,
    },
  });
  const boldCoach = makeProfile({
    personalityTraits: {
      riskAppetite: 92,
      patience: 60,
      adaptability: 25,
      demandingness: 85,
    },
  });

  const res = evaluateCoachDecision({
    snapshot: starTrailingKnockout,
    profile: boldCoach,
    previousRecords: [],
    entropy: makeNeutralEntropy(),
  });
  assert.ok(
    !(res.decision.type === 'substitution' && res.decision.outPlayerId === 'ata'),
    'Pre-match advisory must never act as automatic veto for a key star trailing in knockout',
  );
});

test('3. Treinadores com perfis diferentes tomam decisões diferentes sobre o mesmo snapshot', () => {
  const snap = makeSnapshot({
    minute: 60,
    scoreDiff: 1,
    isKnockout: false,
    targetStarterOverrides: {
      overall: 81,
      fitness: 83,
      preMatchMedicalAdvisory: {
        medicalRiskLevel: 'elevado',
        medicalRecommendation: 'preservar',
        medicalConfidence: 'alta',
        coachRiskLevel: 'moderado',
        coachRecommendation: 'restringir_carga',
        coachConfidence: 'media',
        advisoryOnly: true,
      },
    },
    benchOverrides: {
      overall: 77,
      fitness: 96,
    },
  });

  const cautious = makeProfile({
    id: 'coach_cautious',
    personalityTraits: { riskAppetite: 15, patience: 40, adaptability: 90, demandingness: 38 },
  });
  const bold = makeProfile({
    id: 'coach_bold',
    personalityTraits: { riskAppetite: 95, patience: 85, adaptability: 15, demandingness: 88 },
  });

  const rCautious = evaluateCoachDecision({
    snapshot: snap,
    profile: cautious,
    previousRecords: [],
    entropy: makeNeutralEntropy(),
  });
  const rBold = evaluateCoachDecision({
    snapshot: snap,
    profile: bold,
    previousRecords: [],
    entropy: makeNeutralEntropy(),
  });

  const cautiousPulled = rCautious.decision.type === 'substitution' && rCautious.decision.outPlayerId === 'ata';
  const boldPulled = rBold.decision.type === 'substitution' && rBold.decision.outPlayerId === 'ata';
  assert.equal(cautiousPulled, true, 'Cautious adaptable coach should substitute warned player');
  assert.equal(boldPulled, false, 'Bold dogmatic coach should keep warned player on pitch');
});

test('4. Ausência de parecer médico preserva o comportamento anterior e não consome RNG extra', () => {
  assert.equal(COACH_PERCEPTION_ROLL_COUNT, 8);
  assert.equal(COACH_FALSE_POSITIVE_ROLL_COUNT, 2);
  assert.equal(COACH_JUDGMENT_ROLL_COUNT, 21);

  const trackArray = (arr: number[], maxAllowed: number) =>
    new Proxy(arr, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && /^\d+$/.test(prop)) {
          const idx = Number(prop);
          assert.ok(idx < maxAllowed, `Unexpected RNG roll access at index ${idx} >= ${maxAllowed}`);
        }
        return Reflect.get(target, prop, receiver);
      },
    });

  const trackedEntropy: CoachDecisionEntropy = {
    perceptionRolls: trackArray(new Array(COACH_PERCEPTION_ROLL_COUNT).fill(0.5), COACH_PERCEPTION_ROLL_COUNT),
    falsePositiveRolls: trackArray(
      new Array(COACH_FALSE_POSITIVE_ROLL_COUNT).fill(0.99),
      COACH_FALSE_POSITIVE_ROLL_COUNT,
    ),
    judgmentRolls: trackArray(new Array(COACH_JUDGMENT_ROLL_COUNT).fill(0.5), COACH_JUDGMENT_ROLL_COUNT),
  };

  const withAdvisory = evaluateCoachDecision({
    snapshot: makeSnapshot({ targetStarterOverrides: { preMatchMedicalAdvisory: PRESERVAR_ADVISORY } }),
    profile: makeProfile(),
    previousRecords: [],
    entropy: trackedEntropy,
  });
  assert.ok(withAdvisory.decision);

  // Without advisory in simulateMatch, outcomes remain strictly deterministic
  const state = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const fx = state.fixtures.find((f) => !f.played)!;
  const run1 = simulateMatch(fx, state.clubs, state.players, { season: 1, worldSeed: 2026 });
  const run2 = simulateMatch(fx, state.clubs, state.players, { season: 1, worldSeed: 2026 });
  assert.deepEqual(run1.coachMemory?.home.records.map((r) => r.decision), run2.coachMemory?.home.records.map((r) => r.decision));
  assert.equal(run1.homeGoals, run2.homeGoals);
  assert.equal(run1.awayGoals, run2.awayGoals);
});

test('5. Regras de substituição e janelas continuam estritamente respeitadas', () => {
  const profile = makeProfile();
  const entropy = makeNeutralEntropy();

  const noSubsLeft = evaluateCoachDecision({
    snapshot: makeSnapshot({
      subsUsed: 5,
      targetStarterOverrides: { preMatchMedicalAdvisory: PRESERVAR_ADVISORY },
    }),
    profile,
    previousRecords: [],
    entropy,
  });
  assert.notEqual(noSubsLeft.decision.type, 'substitution');

  const noWindowsLeft = evaluateCoachDecision({
    snapshot: makeSnapshot({
      minute: 65,
      subWindowsUsed: 3,
      targetStarterOverrides: { preMatchMedicalAdvisory: PRESERVAR_ADVISORY },
    }),
    profile,
    previousRecords: [],
    entropy,
  });
  assert.notEqual(noWindowsLeft.decision.type, 'substitution');

  const emptyBench = evaluateCoachDecision({
    snapshot: makeSnapshot({
      emptyBench: true,
      targetStarterOverrides: { preMatchMedicalAdvisory: PRESERVAR_ADVISORY },
    }),
    profile,
    previousRecords: [],
    entropy,
  });
  assert.notEqual(emptyBench.decision.type, 'substitution');
});

test('6. simulateMatch reutiliza parecer congelado em todos os checkpoints e mantém determinismo e saídas forçadas', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const fx = state.fixtures.find((f) => f.homeClubId === state.userClubId || f.awayClubId === state.userClubId)!;
  const isHome = fx.homeClubId === state.userClubId;
  const club = state.clubs[state.userClubId];
  const targetId = club.tactics.starterIds[9];
  const advisories: Record<string, PreMatchMedicalAdvisory> = {
    [targetId]: PRESERVAR_ADVISORY,
  };

  const observedRefs: PreMatchMedicalAdvisory[] = [];
  const ctx = {
    season: 1,
    worldSeed: 2026,
    ...(isHome
      ? { homePreMatchMedicalAdvisories: advisories }
      : { awayPreMatchMedicalAdvisories: advisories }),
    onSnapshotObservation: (snap: ReadonlyCoachMatchSnapshot) => {
      if (snap.ownTeam.clubId !== state.userClubId) return;
      const p = snap.ownTeam.players.find((pl) => pl.playerId === targetId);
      if (p?.preMatchMedicalAdvisory) observedRefs.push(p.preMatchMedicalAdvisory);
    },
  };

  const simA = simulateMatch(fx, state.clubs, state.players, ctx);
  const simB = simulateMatch(fx, state.clubs, state.players, ctx);

  assert.ok(observedRefs.length >= 2, 'Expected frozen advisory across multiple checkpoints');
  for (const ref of observedRefs) {
    assert.deepEqual(ref, PRESERVAR_ADVISORY);
    assert.equal(ref.advisoryOnly, true);
  }
  assert.equal(simA.seed, simB.seed);
  assert.equal(simA.homeGoals, simB.homeGoals);
  assert.equal(simA.awayGoals, simB.awayGoals);
  assert.deepEqual(
    simA.coachMemory?.[isHome ? 'home' : 'away'].records.map((r) => r.decision),
    simB.coachMemory?.[isHome ? 'home' : 'away'].records.map((r) => r.decision),
  );
});

test('7. Escalação manual permanece inalterada em advanceRoundAndSimulateOthers com delegação desativada', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const club = base.clubs[base.userClubId];
  const senior = Object.values(base.players).filter(
    (p) => p.clubId === club.id && isSeniorSquadPlayer(p),
  );
  const manualStarterIds = senior.slice(-11).map((p) => p.id);
  const manualBenchIds = senior.slice(0, 7).map((p) => p.id);
  const prepared: GameState = {
    ...base,
    owner: { ...base.owner, delegateLineupToCoach: false },
    clubs: {
      ...base.clubs,
      [club.id]: {
        ...club,
        tactics: {
          ...club.tactics,
          starterIds: [...manualStarterIds],
          benchIds: [...manualBenchIds],
        },
      },
    },
  };
  const next = advanceRoundAndSimulateOthers(prepared);
  assert.deepEqual(next.clubs[club.id].tactics.starterIds, manualStarterIds);
  assert.deepEqual(next.clubs[club.id].tactics.benchIds, manualBenchIds);
});
