import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateCoachAssessment,
  evaluateMedicalAssessment,
  evaluatePlayerMedicalIntelligence,
} from './medicalIntelligenceEngine';
import { createNewGameState } from './seasonEngine';
import { simulateMatch } from './matchSimulationEngine';
import type {
  ActivePlayerInjury,
  ClubStaffCoach,
  InjuryHistoryEntry,
  Player,
} from '../types/game';

function getBasePlayer(overrides: Partial<Player> = {}): Player {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const sample = Object.values(state.players).find(
    (p) =>
      p.clubId === state.userClubId &&
      p.squadLevel !== 'youth' &&
      p.careerStatus !== 'retired' &&
      p.position !== 'GOL',
  );
  assert.ok(sample, 'Expected a sample outfield senior player');
  return {
    ...structuredClone(sample),
    id: 'test-player-med-1',
    age: 26,
    fitness: 90,
    activeInjury: null,
    injuryHistory: [],
    physicalProfile: {
      injuryProneness: 28,
      muscleRecovery: 82,
      impactResistance: 80,
      jointStability: 82,
    },
    ...overrides,
  };
}

function makeHistoryEntry(
  overrides: Partial<InjuryHistoryEntry> & { id: string },
): InjuryHistoryEntry {
  return {
    family: 'muscular',
    severity: 'incapacitating',
    bodyArea: 'posterior_coxa',
    label: 'Estiramento muscular no posterior da coxa',
    origin: 'training',
    season: 1,
    round: 3,
    roundsMissed: 2,
    clearedSeason: 1,
    clearedRound: 5,
    ...overrides,
  };
}

function makeActiveInjury(
  overrides: Partial<ActivePlayerInjury> = {},
): ActivePlayerInjury {
  return {
    id: 'inj-active-1',
    family: 'muscular',
    severity: 'incapacitating',
    bodyArea: 'posterior_coxa',
    label: 'Estiramento muscular grau II',
    origin: 'training',
    startedSeason: 1,
    startedRound: 4,
    initialRounds: 4,
    roundsRemaining: 3,
    recoveryProgress: 0,
    unavailableForMatch: true,
    aggravationRisk: 0.45,
    ...overrides,
  };
}

const ELITE_FITNESS_COACH = {
  name: 'Dr. Roberto Campos',
  rating: 94,
  trust: 85,
  specialty: 'Fisiologia e Prevenção',
};

const ELITE_COACH: Partial<ClubStaffCoach> = {
  name: 'Marcos Oliveira',
  style: 'Equilibrado',
  rating: 90,
  preferredFormation: '4-3-3',
  weeklyWage: 50000,
  competencies: { perception: 93, judgment: 90, execution: 86 },
  personalityTraits: { riskAppetite: 48, patience: 60, adaptability: 60, demandingness: 50 },
};

const LOW_PERCEPTION_COACH: Partial<ClubStaffCoach> = {
  name: 'Jorge Lima',
  style: 'Ofensivo',
  rating: 62,
  preferredFormation: '4-2-4' as ClubStaffCoach['preferredFormation'],
  weeklyWage: 12000,
  competencies: { perception: 42, judgment: 44, execution: 58 },
  personalityTraits: { riskAppetite: 82, patience: 35, adaptability: 40, demandingness: 84 },
};

test('1. Determinismo: chamadas repetidas na mesma rodada produzem resultado idêntico', () => {
  const player = getBasePlayer();
  const input = {
    player,
    season: 1,
    round: 8,
    clubId: 'club-a',
    trainingLevel: 3,
    healthParkLevel: 0,
    fitnessCoach: ELITE_FITNESS_COACH,
    coach: ELITE_COACH,
    recentMatchMinutes: 75,
  };

  const first = evaluatePlayerMedicalIntelligence(input);
  const second = evaluatePlayerMedicalIntelligence(input);
  const medOnly = evaluateMedicalAssessment(input);
  const coachOnly = evaluateCoachAssessment(input);

  assert.deepEqual(first, second);
  assert.deepEqual(first.medicalAssessment, medOnly);
  assert.deepEqual(first.coachAssessment, coachOnly);
  assert.equal(first.advisoryOnly, true);
  assert.equal(first.medicalAssessment.advisoryOnly, true);
  assert.equal(first.coachAssessment.advisoryOnly, true);

  // Changing round or clubId yields an independent evaluation stream
  const diffRound = evaluatePlayerMedicalIntelligence({ ...input, round: 9 });
  assert.equal(diffRound.round, 9);
  assert.notEqual(diffRound.medicalAssessment.assessedRound, first.medicalAssessment.assessedRound);
});

test('2. Precisão e confiança escalam com estrutura, preparador físico e percepção do treinador', () => {
  const player = getBasePlayer();

  const eliteMed = evaluateMedicalAssessment({
    player,
    season: 1,
    round: 6,
    clubId: 'club-elite',
    trainingLevel: 5,
    healthParkLevel: 5,
    fitnessCoach: ELITE_FITNESS_COACH,
  });

  const midMed = evaluateMedicalAssessment({
    player,
    season: 1,
    round: 6,
    clubId: 'club-mid',
    trainingLevel: 3,
    healthParkLevel: 0,
    fitnessCoach: { name: 'Ana', rating: 72, trust: 60, specialty: 'Preparação' },
  });

  const poorMed = evaluateMedicalAssessment({
    player,
    season: 1,
    round: 6,
    clubId: 'club-poor',
    trainingLevel: 1,
    healthParkLevel: 0,
    fitnessCoach: null,
  });

  assert.equal(eliteMed.confidence, 'alta');
  assert.equal(midMed.confidence, 'media');
  assert.equal(poorMed.confidence, 'baixa');

  const sharpCoach = evaluateCoachAssessment({
    player,
    season: 1,
    round: 6,
    clubId: 'club-a',
    coach: ELITE_COACH,
  });
  const dullCoach = evaluateCoachAssessment({
    player,
    season: 1,
    round: 6,
    clubId: 'club-a',
    coach: LOW_PERCEPTION_COACH,
  });

  assert.equal(sharpCoach.confidence, 'alta');
  assert.equal(dullCoach.confidence, 'baixa');
});

test('3. Erros orgânicos de percepção ocorrem sem salto artificial que inverta as faixas de risco', () => {
  const veryHealthy = getBasePlayer({
    id: 'healthy-fp',
    age: 22,
    fitness: 94,
    physicalProfile: {
      injuryProneness: 18,
      muscleRecovery: 92,
      impactResistance: 90,
      jointStability: 92,
    },
    injuryHistory: [],
  });

  const borderline = getBasePlayer({
    id: 'borderline-fp',
    age: 26,
    fitness: 76,
    physicalProfile: {
      injuryProneness: 44,
      muscleRecovery: 64,
      impactResistance: 62,
      jointStability: 64,
    },
    injuryHistory: [],
  });

  const highRisk = getBasePlayer({
    id: 'fragile-fn',
    age: 32,
    fitness: 56,
    physicalProfile: {
      injuryProneness: 85,
      muscleRecovery: 28,
      impactResistance: 45,
      jointStability: 32,
    },
    injuryHistory: [
      makeHistoryEntry({
        id: 'hist-rec-1',
        family: 'muscular',
        bodyArea: 'posterior_coxa',
        season: 1,
        round: 4,
        clearedSeason: 1,
        clearedRound: 6,
      }),
    ],
  });

  let artificialHighJumps = 0;
  let organicFalseAlarmSignals = 0;
  let borderlineBandCrossings = 0;
  let artificialLowDrops = 0;
  let organicFalseNegatives = 0;

  for (let round = 1; round <= 80; round++) {
    const healthyReport = evaluateMedicalAssessment({
      player: veryHealthy,
      season: 1,
      round,
      clubId: 'club-low',
      trainingLevel: 1,
      healthParkLevel: 0,
      fitnessCoach: null,
      recentMatchMinutes: 0,
    });
    if (healthyReport.riskLevel === 'elevado' || healthyReport.riskLevel === 'alto') {
      artificialHighJumps++;
    }
    if (healthyReport.suspectedSignals.length > 0) {
      organicFalseAlarmSignals++;
    }

    const borderReport = evaluateMedicalAssessment({
      player: borderline,
      season: 1,
      round,
      clubId: 'club-border',
      trainingLevel: 1,
      healthParkLevel: 0,
      fitnessCoach: null,
      recentMatchMinutes: 60,
    });
    if (borderReport.riskLevel === 'moderado' || borderReport.riskLevel === 'elevado') {
      borderlineBandCrossings++;
    }

    const fnReport = evaluateMedicalAssessment({
      player: highRisk,
      season: 1,
      round: 7 + (round % 4),
      clubId: `club-fn-${round}`,
      trainingLevel: 1,
      healthParkLevel: 0,
      fitnessCoach: null,
      recentMatchMinutes: 90,
    });
    if (fnReport.riskLevel === 'baixo') {
      artificialLowDrops++;
    }
    const hasSpecificAlert = fnReport.suspectedSignals.some(
      (s) => s.kind === 'family_vulnerability' || s.kind === 'recurrence_watch',
    );
    if (fnReport.riskLevel !== 'alto' || !hasSpecificAlert) {
      organicFalseNegatives++;
    }
  }

  assert.equal(
    artificialHighJumps,
    0,
    `Ultra-healthy player must never jump artificially to elevado/alto, got ${artificialHighJumps}`,
  );
  assert.equal(
    artificialLowDrops,
    0,
    `Extreme high-risk player must never drop artificially to baixo, got ${artificialLowDrops}`,
  );
  assert.ok(
    organicFalseAlarmSignals > 0,
    `Expected organic low-certainty false alarm signals at low precision, got ${organicFalseAlarmSignals}`,
  );
  assert.ok(
    borderlineBandCrossings > 0,
    `Expected organic perception noise crossings on borderline player, got ${borderlineBandCrossings}`,
  );
  assert.ok(
    organicFalseNegatives > 0,
    `Expected organic signal/observation misses at low precision, got ${organicFalseNegatives}`,
  );
});

test('4. Vulnerabilidades por família (muscular, articular/ligamentar e impacto) e recorrência', () => {
  const muscularPlayer = getBasePlayer({
    id: 'fam-musc',
    fitness: 62,
    physicalProfile: {
      injuryProneness: 72,
      muscleRecovery: 26,
      impactResistance: 88,
      jointStability: 88,
    },
    injuryHistory: [
      makeHistoryEntry({
        id: 'h-musc-1',
        family: 'muscular',
        bodyArea: 'posterior_coxa',
        season: 1,
        round: 4,
        clearedSeason: 1,
        clearedRound: 6,
      }),
    ],
  });

  const jointPlayer = getBasePlayer({
    id: 'fam-joint',
    fitness: 88,
    physicalProfile: {
      injuryProneness: 70,
      muscleRecovery: 88,
      impactResistance: 88,
      jointStability: 18,
    },
    injuryHistory: [
      makeHistoryEntry({
        id: 'h-joint-1',
        family: 'ligament_joint',
        bodyArea: 'joelho',
        label: 'Entorse no joelho',
        season: 1,
        round: 5,
        clearedSeason: 1,
        clearedRound: 7,
      }),
    ],
  });

  const impactPlayer = getBasePlayer({
    id: 'fam-cont',
    fitness: 92,
    physicalProfile: {
      injuryProneness: 60,
      muscleRecovery: 90,
      impactResistance: 12,
      jointStability: 90,
    },
  });

  const common = {
    season: 1,
    round: 8,
    clubId: 'club-elite',
    trainingLevel: 5,
    healthParkLevel: 5,
    fitnessCoach: ELITE_FITNESS_COACH,
    isInMatchPerceivedContext: true, // exact signal routing without random drop for family verification
  };

  const muscRes = evaluateMedicalAssessment({ ...common, player: muscularPlayer });
  const jointRes = evaluateMedicalAssessment({ ...common, player: jointPlayer });
  const impactRes = evaluateMedicalAssessment({ ...common, player: impactPlayer });

  assert.ok(
    muscRes.suspectedSignals.some((s) => s.kind === 'family_vulnerability' && s.family === 'muscular'),
    `Expected muscular vulnerability signal, got ${JSON.stringify(muscRes.suspectedSignals)}`,
  );
  assert.ok(
    muscRes.suspectedSignals.some((s) => s.kind === 'recurrence_watch' && s.family === 'muscular'),
    'Expected muscular recurrence watch signal',
  );

  assert.ok(
    jointRes.suspectedSignals.some((s) => s.kind === 'family_vulnerability' && s.family === 'ligament_joint'),
    `Expected ligament_joint vulnerability signal, got ${JSON.stringify(jointRes.suspectedSignals)}`,
  );
  assert.ok(
    jointRes.suspectedSignals.some((s) => s.kind === 'recurrence_watch' && s.family === 'ligament_joint'),
    'Expected ligament_joint recurrence watch signal',
  );

  assert.ok(
    impactRes.suspectedSignals.some((s) => s.kind === 'family_vulnerability' && s.family === 'contusion'),
    `Expected contusion vulnerability signal, got ${JSON.stringify(impactRes.suspectedSignals)}`,
  );
});

test('5. Divergência natural entre avaliação médica e percepção do treinador', () => {
  const player = getBasePlayer({
    id: 'div-player',
    fitness: 64,
    physicalProfile: {
      injuryProneness: 68,
      muscleRecovery: 42,
      impactResistance: 62,
      jointStability: 50,
    },
    injuryHistory: [
      makeHistoryEntry({
        id: 'div-h1',
        family: 'muscular',
        bodyArea: 'posterior_coxa',
        season: 1,
        round: 4,
        clearedSeason: 1,
        clearedRound: 6,
      }),
    ],
  });

  let sawDivergence = false;
  let sawSignificantOrModerate = false;

  for (let round = 7; round <= 30; round++) {
    const report = evaluatePlayerMedicalIntelligence({
      player,
      season: 1,
      round,
      clubId: 'club-div',
      trainingLevel: 5,
      healthParkLevel: 5,
      fitnessCoach: ELITE_FITNESS_COACH,
      coach: LOW_PERCEPTION_COACH,
      recentMatchMinutes: 85,
    });

    if (report.divergence.hasDivergence) {
      sawDivergence = true;
      if (report.divergence.level === 'moderada' || report.divergence.level === 'significativa') {
        sawSignificantOrModerate = true;
      }
    }
  }

  assert.ok(sawDivergence, 'Expected medical and coach lenses to diverge across rounds');
  assert.ok(sawSignificantOrModerate, 'Expected moderate or significant divergence with contrasting staff profiles');
});

test('6. Lesões ativas confirmadas são fatos (não suspeitas) e recoveryProgress afeta estimativa de retorno', () => {
  const injuredZeroProgress = getBasePlayer({
    id: 'inj-fact-1',
    fitness: 70,
    activeInjury: makeActiveInjury({
      startedSeason: 1,
      startedRound: 1,
      initialRounds: 3,
      roundsRemaining: 2,
      recoveryProgress: 0,
      unavailableForMatch: true,
    }),
  });

  const injuredHighProgress = getBasePlayer({
    id: 'inj-fact-1',
    fitness: 70,
    activeInjury: makeActiveInjury({
      startedSeason: 1,
      startedRound: 1,
      initialRounds: 3,
      roundsRemaining: 2,
      recoveryProgress: 0.96,
      unavailableForMatch: true,
    }),
  });

  const zeroRes = evaluatePlayerMedicalIntelligence({
    player: injuredZeroProgress,
    season: 1,
    round: 6, // past clinical minimum floor so progress directly shortens return window
    clubId: 'club-elite',
    trainingLevel: 5,
    healthParkLevel: 5,
    fitnessCoach: ELITE_FITNESS_COACH,
    coach: ELITE_COACH,
    isInMatchPerceivedContext: true,
  });

  const highRes = evaluatePlayerMedicalIntelligence({
    player: injuredHighProgress,
    season: 1,
    round: 6,
    clubId: 'club-elite',
    trainingLevel: 5,
    healthParkLevel: 5,
    fitnessCoach: ELITE_FITNESS_COACH,
    coach: ELITE_COACH,
    isInMatchPerceivedContext: true,
  });

  // Both lenses treat active injury strictly as confirmed fact
  for (const lensRes of [zeroRes.medicalAssessment, zeroRes.coachAssessment]) {
    assert.equal(lensRes.riskLevel, 'confirmado');
    assert.equal(lensRes.conditionBand, 'lesionado');
    assert.equal(lensRes.recommendation, 'tratamento_dm');
    assert.deepEqual(lensRes.suspectedSignals, []);
    assert.ok(lensRes.confirmedInjury);
    assert.equal(lensRes.confirmedInjury.isFact, true);
    assert.equal(lensRes.confirmedInjury.unavailableForMatch, true);
    assert.ok(lensRes.confirmedInjury.estimatedReturn);
  }

  // Higher recoveryProgress produces a strictly shorter return estimate
  const zeroMin = zeroRes.medicalAssessment.confirmedInjury!.estimatedReturn!.minRounds;
  const highMin = highRes.medicalAssessment.confirmedInjury!.estimatedReturn!.minRounds;
  assert.ok(
    highMin < zeroMin,
    `Expected recoveryProgress=0.96 (${highMin}) to estimate earlier return than 0 (${zeroMin})`,
  );

  // Confirmed discomfort (roundsRemaining === 0) remains a confirmed fact without indisponibilidade
  const discomfortPlayer = getBasePlayer({
    id: 'inj-discomfort',
    fitness: 78,
    activeInjury: makeActiveInjury({
      severity: 'discomfort',
      roundsRemaining: 0,
      unavailableForMatch: false,
      label: 'Desconforto muscular leve',
    }),
  });
  const discRes = evaluateMedicalAssessment({
    player: discomfortPlayer,
    season: 1,
    round: 6,
    clubId: 'club-elite',
    trainingLevel: 4,
    fitnessCoach: ELITE_FITNESS_COACH,
  });
  assert.equal(discRes.riskLevel, 'confirmado');
  assert.ok(discRes.confirmedInjury?.isFact);
  assert.equal(discRes.confirmedInjury?.unavailableForMatch, false);
  assert.equal(discRes.confirmedInjury?.estimatedReturn, null);
});

test('7. Compatibilidade com dados legados e ausência de vazamento numérico de physicalProfile', () => {
  const base = getBasePlayer({
    id: 'legacy-player',
    physicalProfile: {
      injuryProneness: 73,
      muscleRecovery: 37,
      impactResistance: 41,
      jointStability: 29,
    },
  });
  const legacyPlayer = {
    ...base,
    physicalProfile: undefined,
    activeInjury: undefined,
    injuryHistory: undefined,
  } as Player;

  const legacyReport = evaluatePlayerMedicalIntelligence({
    player: legacyPlayer,
    season: 1,
    round: 3,
    clubId: 'legacy-club',
    // omit trainingLevel, healthParkActive, fitnessCoach, coach, recentMatchMinutes
  });

  assert.equal(legacyReport.medicalAssessment.confidence, 'baixa');
  assert.equal(legacyReport.medicalAssessment.confirmedInjury, null);
  assert.equal(legacyReport.coachAssessment.confirmedInjury, null);
  assert.equal(legacyReport.advisoryOnly, true);

  // Check zero leakage of raw numeric physical profile fields/values in serialized report
  const withProfileReport = evaluatePlayerMedicalIntelligence({
    player: base,
    season: 1,
    round: 3,
    clubId: 'club-a',
    trainingLevel: 4,
    fitnessCoach: ELITE_FITNESS_COACH,
    coach: ELITE_COACH,
  });
  const serialized = JSON.stringify(withProfileReport);
  for (const forbidden of [
    'injuryProneness',
    'muscleRecovery',
    'impactResistance',
    'jointStability',
    'physicalProfile',
    '73',
    '37',
    '41',
    '29',
  ]) {
    assert.equal(
      serialized.includes(forbidden),
      false,
      `Report must not leak "${forbidden}": ${serialized}`,
    );
  }
});

test('8. Ausência de mutação no estado recebido', () => {
  const player = getBasePlayer({
    activeInjury: null,
    injuryHistory: [makeHistoryEntry({ id: 'imm-h1' })],
  });
  const coach: Partial<ClubStaffCoach> = {
    name: 'Carlos',
    style: 'Equilibrado',
    rating: 74,
  };
  const fitnessCoach = { ...ELITE_FITNESS_COACH };

  const playerBefore = structuredClone(player);
  const coachBefore = structuredClone(coach);
  const fitnessCoachBefore = structuredClone(fitnessCoach);

  Object.freeze(player);
  Object.freeze(player.physicalProfile);
  Object.freeze(player.injuryHistory);
  Object.freeze(coach);
  Object.freeze(fitnessCoach);

  const report = evaluatePlayerMedicalIntelligence({
    player,
    season: 2,
    round: 10,
    clubId: 'club-freeze',
    trainingLevel: 4,
    healthParkLevel: 5,
    fitnessCoach,
    coach,
    recentMatchMinutes: 90,
  });

  assert.ok(report.medicalAssessment);
  assert.deepEqual(player, playerBefore);
  assert.deepEqual(coach, coachBefore);
  assert.deepEqual(fitnessCoach, fitnessCoachBefore);
});

test('9. Independência do RNG oficial das partidas e guarda isInMatchPerceivedContext', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const fixture = state.fixtures.find((f) => f.round === 1 && !f.played);
  assert.ok(fixture, 'Expected at least one round 1 fixture');

  const clubPlayers = (clubId: string) =>
    Object.values(state.players).filter((p) => p.clubId === clubId && p.squadLevel !== 'youth');

  const baselineReport = simulateMatch(fixture, state.clubs, state.players, {
    season: state.season,
    worldSeed: state.worldSeed,
  });

  // Call medical intelligence repeatedly for every player of both clubs
  for (const p of [...clubPlayers(fixture.homeClubId), ...clubPlayers(fixture.awayClubId)]) {
    evaluatePlayerMedicalIntelligence({
      player: p,
      season: state.season,
      round: 1,
      clubId: p.clubId!,
      trainingLevel: state.clubs[p.clubId!].facilities.training,
      coach: state.owner.coach,
    });
  }

  const afterReport = simulateMatch(fixture, state.clubs, state.players, {
    season: state.season,
    worldSeed: state.worldSeed,
  });

  assert.deepEqual(afterReport, baselineReport);

  // Guard: when isInMatchPerceivedContext=true, zero stochastic false positive/negative noise is added
  const healthy = getBasePlayer({
    id: 'in-match-guard',
    fitness: 95,
    physicalProfile: {
      injuryProneness: 16,
      muscleRecovery: 92,
      impactResistance: 92,
      jointStability: 92,
    },
  });
  for (let round = 1; round <= 30; round++) {
    const guarded = evaluateMedicalAssessment({
      player: healthy,
      season: 1,
      round,
      clubId: 'club-guard',
      trainingLevel: 1,
      fitnessCoach: null,
      isInMatchPerceivedContext: true,
    });
    assert.equal(guarded.riskLevel, 'baixo');
    assert.equal(guarded.conditionBand, 'otima');
    assert.deepEqual(guarded.suspectedSignals, []);
  }
});

test('10. Etapa 7.3D.3: alinhamento aos motores (goleiros, fadiga ligamentar e força em contusão)', () => {
  const rank = { baixo: 0, moderado: 1, elevado: 2, alto: 3, confirmado: 4 };
  const common = {
    season: 1,
    round: 8,
    clubId: 'club-elite',
    trainingLevel: 5,
    healthParkLevel: 5,
    fitnessCoach: ELITE_FITNESS_COACH,
    isInMatchPerceivedContext: true,
  };

  // Goalkeeper damping vs outfield player with identical fatigue and profile
  const fatiguedOutfield = getBasePlayer({
    id: 'outfield-fatigued',
    position: 'ATA',
    fitness: 64,
    physicalProfile: {
      injuryProneness: 55,
      muscleRecovery: 48,
      impactResistance: 60,
      jointStability: 60,
    },
  });
  const fatiguedGK = { ...fatiguedOutfield, id: 'gk-fatigued', position: 'GOL' as const };
  const outRes = evaluateMedicalAssessment({ ...common, player: fatiguedOutfield, recentMatchMinutes: 90 });
  const gkRes = evaluateMedicalAssessment({ ...common, player: fatiguedGK, recentMatchMinutes: 90 });
  assert.ok(
    rank[gkRes.riskLevel] < rank[outRes.riskLevel],
    `Expected GK risk (${gkRes.riskLevel}) < outfield risk (${outRes.riskLevel})`,
  );

  // Fatigue elevates ligament/joint vulnerability when jointStability is already weak
  const restedJoint = getBasePlayer({
    id: 'joint-rested',
    fitness: 94,
    physicalProfile: {
      injuryProneness: 45,
      muscleRecovery: 88,
      impactResistance: 88,
      jointStability: 48,
    },
  });
  const tiredJoint = { ...restedJoint, id: 'joint-tired', fitness: 60 };
  const restedJointRes = evaluateMedicalAssessment({ ...common, player: restedJoint });
  const tiredJointRes = evaluateMedicalAssessment({ ...common, player: tiredJoint, recentMatchMinutes: 90 });
  assert.ok(
    rank[tiredJointRes.riskLevel] > rank[restedJointRes.riskLevel],
    `Expected tired joint risk (${tiredJointRes.riskLevel}) > rested (${restedJointRes.riskLevel})`,
  );

  // Strength influences contusion vulnerability (matching strengthShield in evaluateContactContusion)
  const strongImpact = getBasePlayer({
    id: 'cont-strong',
    fitness: 92,
    attributes: { ...getBasePlayer().attributes, strength: 92 },
    physicalProfile: {
      injuryProneness: 50,
      muscleRecovery: 90,
      impactResistance: 42,
      jointStability: 90,
    },
  });
  const weakImpact = {
    ...strongImpact,
    id: 'cont-weak',
    attributes: { ...strongImpact.attributes, strength: 30 },
  };
  const strongRes = evaluateMedicalAssessment({ ...common, player: strongImpact });
  const weakRes = evaluateMedicalAssessment({ ...common, player: weakImpact });
  assert.ok(
    weakRes.suspectedSignals.some((s) => s.kind === 'family_vulnerability' && s.family === 'contusion'),
    `Expected weak strength player to surface contusion signal, got ${JSON.stringify(weakRes.suspectedSignals)}`,
  );
  assert.ok(
    rank[weakRes.riskLevel] >= rank[strongRes.riskLevel],
    `Expected weak strength risk (${weakRes.riskLevel}) >= strong (${strongRes.riskLevel})`,
  );
});


test('10. Etapa 7.3D.3: alinhamento aos motores (goleiros, fadiga ligamentar e força em contusão)', () => {
  const rank = { baixo: 0, moderado: 1, elevado: 2, alto: 3, confirmado: 4 };
  const common = {
    season: 1,
    round: 8,
    clubId: 'club-elite',
    trainingLevel: 5,
    healthParkLevel: 5,
    fitnessCoach: ELITE_FITNESS_COACH,
    isInMatchPerceivedContext: true,
  };

  // Goalkeeper damping vs outfield player with identical fatigue and profile
  const fatiguedOutfield = getBasePlayer({
    id: 'outfield-fatigued',
    position: 'ATA',
    fitness: 64,
    physicalProfile: {
      injuryProneness: 55,
      muscleRecovery: 48,
      impactResistance: 60,
      jointStability: 60,
    },
  });
  const fatiguedGK = { ...fatiguedOutfield, id: 'gk-fatigued', position: 'GOL' as const };
  const outRes = evaluateMedicalAssessment({ ...common, player: fatiguedOutfield, recentMatchMinutes: 90 });
  const gkRes = evaluateMedicalAssessment({ ...common, player: fatiguedGK, recentMatchMinutes: 90 });
  assert.ok(
    rank[gkRes.riskLevel] < rank[outRes.riskLevel],
    `Expected GK risk (${gkRes.riskLevel}) < outfield risk (${outRes.riskLevel})`,
  );

  // Fatigue elevates ligament/joint vulnerability when jointStability is already weak
  const restedJoint = getBasePlayer({
    id: 'joint-rested',
    fitness: 94,
    physicalProfile: {
      injuryProneness: 45,
      muscleRecovery: 88,
      impactResistance: 88,
      jointStability: 48,
    },
  });
  const tiredJoint = { ...restedJoint, id: 'joint-tired', fitness: 60 };
  const restedJointRes = evaluateMedicalAssessment({ ...common, player: restedJoint });
  const tiredJointRes = evaluateMedicalAssessment({ ...common, player: tiredJoint, recentMatchMinutes: 90 });
  assert.ok(
    rank[tiredJointRes.riskLevel] > rank[restedJointRes.riskLevel],
    `Expected tired joint risk (${tiredJointRes.riskLevel}) > rested (${restedJointRes.riskLevel})`,
  );

  // Strength influences contusion vulnerability (matching strengthShield in evaluateContactContusion)
  const strongImpact = getBasePlayer({
    id: 'cont-strong',
    fitness: 92,
    attributes: { ...getBasePlayer().attributes, strength: 92 },
    physicalProfile: {
      injuryProneness: 50,
      muscleRecovery: 90,
      impactResistance: 42,
      jointStability: 90,
    },
  });
  const weakImpact = {
    ...strongImpact,
    id: 'cont-weak',
    attributes: { ...strongImpact.attributes, strength: 30 },
  };
  const strongRes = evaluateMedicalAssessment({ ...common, player: strongImpact });
  const weakRes = evaluateMedicalAssessment({ ...common, player: weakImpact });
  assert.ok(
    weakRes.suspectedSignals.some((s) => s.kind === 'family_vulnerability' && s.family === 'contusion'),
    `Expected weak strength player to surface contusion signal, got ${JSON.stringify(weakRes.suspectedSignals)}`,
  );
  assert.ok(
    rank[weakRes.riskLevel] >= rank[strongRes.riskLevel],
    `Expected weak strength risk (${weakRes.riskLevel}) >= strong (${strongRes.riskLevel})`,
  );
});

