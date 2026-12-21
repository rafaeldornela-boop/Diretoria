import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessPlayerReturnToPlay,
  countPostClearanceAppearancesFromFixtures,
  getPlayerAvailabilityStatus,
  toPreMatchReturnToPlayAdvisory,
} from './returnToPlayEngine';
import {
  advancePlayerInjuryRecovery,
  isPlayerUnavailableDueToInjury,
} from './injuryEngine';
import { assessPlayerPhysicalLoad } from './physicalLoadEngine';
import { selectDelegatedCoachLineup } from './coachLineupEngine';
import { evaluateCoachDecision } from './coachDecisionEngine';
import {
  COACH_FALSE_POSITIVE_ROLL_COUNT,
  COACH_JUDGMENT_ROLL_COUNT,
  COACH_PERCEPTION_ROLL_COUNT,
  buildCoachMatchProfile,
} from './coachDecisionInfrastructure';
import { createNewGameState } from './seasonEngine';
import { simulateMatch } from './matchSimulationEngine';
import { autoPickBestLineup } from './tacticsEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';
import { buildStaffContextSnapshot } from '../ai/staffAI';
import type {
  CoachDecisionEntropy,
  CoachMatchSnapshot,
  CoachPlayerSnapshot,
  PreMatchMedicalAdvisory,
} from '../types/coachDecision';
import type {
  ClubStaffCoach,
  GameState,
  InjuryFamily,
  InjuryHistoryEntry,
  InjurySeverity,
  Player,
  PlayerRole,
  Position,
  TacticsConfig,
} from '../types/game';
import type { PlayerMedicalIntelligenceReport } from './medicalIntelligenceEngine';

function buildBaseState(worldSeed = 2026): GameState {
  const state = createNewGameState('flamengo', undefined, { worldSeed });
  const clubId = state.userClubId;
  const nextPlayers = { ...state.players };
  for (const p of Object.values(state.players)) {
    if (p.clubId === clubId && isSeniorSquadPlayer(p)) {
      nextPlayers[p.id] = {
        ...p,
        fitness: 94,
        activeInjury: null,
        injuryHistory: [],
        physicalProfile: {
          injuryProneness: 30,
          muscleRecovery: 62,
          impactResistance: 62,
          jointStability: 62,
        },
      };
    }
  }
  return { ...state, players: nextPlayers };
}

function makeHistoryEntry(params: {
  id: string;
  family: InjuryFamily;
  severity: InjurySeverity;
  bodyArea?: string;
  season?: number;
  round?: number;
  roundsMissed?: number;
  clearedSeason?: number;
  clearedRound?: number;
  isRecurrence?: boolean;
}): InjuryHistoryEntry {
  const season = params.season ?? 1;
  const round = params.round ?? 2;
  const roundsMissed = params.roundsMissed ?? 3;
  return {
    id: params.id,
    family: params.family,
    severity: params.severity,
    bodyArea:
      params.bodyArea ??
      (params.family === 'muscular'
        ? 'posterior_coxa'
        : params.family === 'ligament_joint'
          ? 'joelho'
          : 'tornozelo'),
    label: `Lesão ${params.family} teste`,
    origin: 'match',
    season,
    round,
    roundsMissed,
    ...(params.isRecurrence !== undefined ? { isRecurrence: params.isRecurrence } : {}),
    ...(params.clearedSeason !== undefined ? { clearedSeason: params.clearedSeason } : {}),
    ...(params.clearedRound !== undefined ? { clearedRound: params.clearedRound } : {}),
  };
}

function makeCoach(overrides: Partial<ClubStaffCoach> = {}): ClubStaffCoach {
  return {
    id: 'coach-rtp-test',
    name: 'Treinador Teste',
    style: 'Equilibrado',
    rating: 78,
    preferredFormation: '4-3-3',
    weeklyWage: 50_000,
    trust: 80,
    isInterim: false,
    competencies: { perception: 82, judgment: 82, execution: 80 },
    personalityTraits: {
      riskAppetite: 40,
      patience: 60,
      adaptability: 70,
      demandingness: 45,
    },
    ...overrides,
  };
}

function makeNeutralMedicalReport(playerId: string, clubId: string): PlayerMedicalIntelligenceReport {
  return {
    playerId,
    clubId,
    season: 1,
    round: 6,
    medicalAssessment: {
      lens: 'medical',
      assessedSeason: 1,
      assessedRound: 6,
      conditionBand: 'otima',
      riskLevel: 'baixo',
      confidence: 'alta',
      suspectedSignals: [],
      confirmedInjury: null,
      recommendation: 'liberado',
      rationale: 'Teste',
      staffContextLabel: 'DM',
      advisoryOnly: true,
    },
    coachAssessment: {
      lens: 'coach',
      assessedSeason: 1,
      assessedRound: 6,
      conditionBand: 'otima',
      riskLevel: 'baixo',
      confidence: 'alta',
      suspectedSignals: [],
      confirmedInjury: null,
      recommendation: 'liberado',
      rationale: 'Teste',
      staffContextLabel: 'Treinador',
      advisoryOnly: true,
    },
    divergence: {
      hasDivergence: false,
      level: 'alinhada',
      riskGapSteps: 0,
      recommendationDiffers: false,
      summary: 'Alinhada',
    },
    advisoryOnly: true,
  };
}

function makeSnapPlayer(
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

function makeSubSnapshot(params: {
  minute: number;
  scoreDiff: number;
  isKnockout?: boolean;
  starterOverrides?: Partial<CoachPlayerSnapshot>;
  benchOverrides?: Partial<CoachPlayerSnapshot>;
}): CoachMatchSnapshot {
  const starters: CoachPlayerSnapshot[] = [
    makeSnapPlayer('gk', 'GOL', 'Goleiro Líbero', 0, { fitness: 96 }),
    makeSnapPlayer('le', 'LE', 'Lateral Ofensivo', 1),
    makeSnapPlayer('z1', 'ZAG', 'Zagueiro Construtor', 2),
    makeSnapPlayer('z2', 'ZAG', 'Zagueiro Rebatedor', 3),
    makeSnapPlayer('ld', 'LD', 'Lateral Ofensivo', 4),
    makeSnapPlayer('vol', 'VOL', 'Volante Primeiro', 5),
    makeSnapPlayer('mc1', 'MC', 'Box-to-Box', 6),
    makeSnapPlayer('mc2', 'MC', 'Armador Avançado', 7),
    makeSnapPlayer('pe', 'PE', 'Ponta Invertido', 8),
    makeSnapPlayer('ata', 'ATA', 'Centroavante Fixo', 9, {
      overall: 80,
      fitness: 86,
      minutesPlayed: params.minute,
      ...params.starterOverrides,
    }),
    makeSnapPlayer('pd', 'PD', 'Ponta Invertido', 10),
  ];
  const bench: CoachPlayerSnapshot[] = [
    makeSnapPlayer('b_ata', 'ATA', 'Centroavante Fixo', null, {
      overall: 78,
      fitness: 96,
      ...params.benchOverrides,
    }),
    makeSnapPlayer('b_mc', 'MC', 'Box-to-Box', null, { overall: 77, fitness: 95 }),
  ];
  const tactics: TacticsConfig = {
    formation: '4-3-3',
    mentality: 'equilibrada',
    defensiveLine: 'media',
    pressing: 'padrao',
    passingStyle: 'misto',
    tempo: 'padrao',
    width: 'equilibrada',
    starterIds: starters.map((s) => s.playerId),
    benchIds: bench.map((b) => b.playerId),
    slotRoles: {},
  };
  return {
    evaluationId: 'eval-rtp-test',
    evaluationIndex: 0,
    fixtureId: 'fx-rtp-test',
    season: 1,
    minute: params.minute,
    ownSide: 'home',
    isKnockout: Boolean(params.isKnockout),
    scoreDiff: params.scoreDiff,
    ownTeam: {
      clubId: 'home',
      side: 'home',
      score: params.scoreDiff >= 0 ? params.scoreDiff : 0,
      formation: '4-3-3',
      tactics,
      substitutionsUsed: 0,
      substitutionsRemaining: 5,
      subWindowsUsed: 0,
      subWindowsRemaining: 3,
      activePlayerCount: 11,
      averageFitness: 86,
      momentaryStats: {
        possessionPct: 54,
        shots: 10,
        shotsOnTarget: 4,
        shotsOffTarget: 6,
        bigChances: 1,
        bigChancesMissed: 0,
        xg: 1.2,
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
        counterAttacks: 1,
        setPieces: 2,
      },
      players: [...starters, ...bench],
    },
    opponentTeam: {
      clubId: 'away',
      side: 'away',
      score: params.scoreDiff < 0 ? Math.abs(params.scoreDiff) : 0,
      formation: '4-4-2',
      tactics: { ...tactics, formation: '4-4-2' },
      substitutionsUsed: 0,
      substitutionsRemaining: 5,
      subWindowsUsed: 0,
      subWindowsRemaining: 3,
      activePlayerCount: 11,
      averageFitness: 85,
      momentaryStats: {
        possessionPct: 46,
        shots: 6,
        shotsOnTarget: 2,
        shotsOffTarget: 4,
        bigChances: 0,
        bigChancesMissed: 0,
        xg: 0.6,
        passesAttempted: 230,
        passesCompleted: 185,
        passAccuracyPct: 80,
        tackles: 12,
        interceptions: 7,
        corners: 2,
        fouls: 9,
        yellowCards: 1,
        redCards: 0,
        saves: 3,
        counterAttacks: 1,
        setPieces: 1,
      },
      players: [],
    },
    deltaFromPrevious: null,
  };
}

function makeFixedEntropy(value = 0.5): CoachDecisionEntropy {
  return {
    perceptionRolls: new Array(COACH_PERCEPTION_ROLL_COUNT).fill(value),
    falsePositiveRolls: new Array(COACH_FALSE_POSITIVE_ROLL_COUNT).fill(value),
    judgmentRolls: new Array(COACH_JUDGMENT_ROLL_COUNT).fill(value),
  };
}

test('1. Lesão muscular: alta clínica não gera liberação irrestrita imediata de 90 min', () => {
  const state = buildBaseState();
  const base = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  )!;
  const cleared: Player = {
    ...base,
    activeInjury: null,
    injuryHistory: [
      makeHistoryEntry({
        id: 'm1',
        family: 'muscular',
        severity: 'incapacitating',
        round: 2,
        roundsMissed: 3,
        clearedSeason: 1,
        clearedRound: 5,
      }),
    ],
  };

  assert.equal(isPlayerUnavailableDueToInjury(cleared), false);
  const rtp = assessPlayerReturnToPlay({ player: cleared, season: 1, round: 5 });
  assert.equal(rtp.clinicalStatus, 'curado_recente');
  assert.equal(rtp.isClinicallyCleared, true);
  assert.equal(rtp.canPlayMatch, true);
  assert.equal(rtp.needsReconditioning, true);
  assert.equal(rtp.reconditioningPhase, 'recondicionamento_inicial');
  assert.equal(rtp.sportClearance, 'recondicionamento');
  assert.equal(rtp.recommendedMaxMinutes, 45);
  assert.equal(rtp.reconditioningProgress, 0);
  assert.equal(rtp.advisoryOnly, true);
});

test('2 & 3. Famílias distintas: ligamentar > muscular > contusão em cautela e duração de recondicionamento', () => {
  const state = buildBaseState();
  const base = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  )!;

  const makeCleared = (family: InjuryFamily): Player => ({
    ...base,
    activeInjury: null,
    injuryHistory: [
      makeHistoryEntry({
        id: `inj-${family}`,
        family,
        severity: 'incapacitating',
        round: 2,
        roundsMissed: 3,
        clearedSeason: 1,
        clearedRound: 5,
      }),
    ],
  });

  // Immediately after clearance (round 5): contusion has higher initial minute cap than muscular/ligament
  const c0 = assessPlayerReturnToPlay({ player: makeCleared('contusion'), season: 1, round: 5 });
  const m0 = assessPlayerReturnToPlay({ player: makeCleared('muscular'), season: 1, round: 5 });
  const l0 = assessPlayerReturnToPlay({ player: makeCleared('ligament_joint'), season: 1, round: 5 });
  assert.ok(c0.recommendedMaxMinutes > m0.recommendedMaxMinutes);
  assert.equal(l0.cautionLevel, 'alta');

  // After 2 rounds (round 7): contusion >= muscular > ligament progress
  const c2 = assessPlayerReturnToPlay({ player: makeCleared('contusion'), season: 1, round: 7 });
  const m2 = assessPlayerReturnToPlay({ player: makeCleared('muscular'), season: 1, round: 7 });
  const l2 = assessPlayerReturnToPlay({ player: makeCleared('ligament_joint'), season: 1, round: 7 });
  assert.equal(c2.sportClearance, 'liberado_pleno');
  assert.ok(m2.reconditioningProgress > l2.reconditioningProgress);
  assert.ok(c2.reconditioningProgress >= m2.reconditioningProgress);
  assert.ok(l2.estimatedRoundsToFullClearance >= m2.estimatedRoundsToFullClearance);
});

test('4. Capacidade individual de recuperação acelera/retarda recondicionamento sem vazar atributo oculto', () => {
  const state = buildBaseState();
  const base = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  )!;
  const hist = [
    makeHistoryEntry({
      id: 'm-ind',
      family: 'muscular',
      severity: 'incapacitating',
      round: 2,
      roundsMissed: 4,
      clearedSeason: 1,
      clearedRound: 6,
    }),
  ];

  const slow: Player = {
    ...base,
    injuryHistory: hist,
    physicalProfile: {
      injuryProneness: 30,
      muscleRecovery: 30,
      impactResistance: 60,
      jointStability: 60,
    },
  };
  const fast: Player = {
    ...base,
    injuryHistory: hist,
    physicalProfile: {
      injuryProneness: 30,
      muscleRecovery: 92,
      impactResistance: 60,
      jointStability: 60,
    },
  };

  const slowRes = assessPlayerReturnToPlay({ player: slow, season: 1, round: 7 });
  const fastRes = assessPlayerReturnToPlay({ player: fast, season: 1, round: 7 });

  assert.ok(
    fastRes.reconditioningProgress > slowRes.reconditioningProgress,
    `Expected fast (${fastRes.reconditioningProgress}) > slow (${slowRes.reconditioningProgress})`,
  );
  const textBlob = [...slowRes.drivers, slowRes.summary].join(' ');
  assert.equal(/muscleRecovery|jointStability|impactResistance|injuryProneness/i.test(textBlob), false);
  assert.equal(/\b30\b/.test(textBlob), false);
});

test('5. Histórico de recorrência aumenta cautela e alonga a transição pós-lesão', () => {
  const state = buildBaseState();
  const base = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  )!;

  const single: Player = {
    ...base,
    injuryHistory: [
      makeHistoryEntry({
        id: 'm-single',
        family: 'muscular',
        severity: 'incapacitating',
        round: 2,
        roundsMissed: 3,
        clearedSeason: 1,
        clearedRound: 5,
        isRecurrence: false,
      }),
    ],
  };
  const recurrent: Player = {
    ...base,
    injuryHistory: [
      makeHistoryEntry({
        id: 'm-prev',
        family: 'muscular',
        severity: 'incapacitating',
        round: 1,
        roundsMissed: 2,
        clearedSeason: 1,
        clearedRound: 2,
      }),
      makeHistoryEntry({
        id: 'm-rec',
        family: 'muscular',
        severity: 'incapacitating',
        round: 2,
        roundsMissed: 3,
        clearedSeason: 1,
        clearedRound: 5,
        isRecurrence: true,
      }),
    ],
  };

  const sRes = assessPlayerReturnToPlay({ player: single, season: 1, round: 6 });
  const rRes = assessPlayerReturnToPlay({ player: recurrent, season: 1, round: 6 });

  assert.ok(rRes.reconditioningProgress < sRes.reconditioningProgress);
  assert.ok(rRes.drivers.some((d) => d.toLowerCase().includes('recorrência')));
});

test('6. Evolução real rodada a rodada: alta clínica via advancePlayerInjuryRecovery -> transição -> liberado_pleno', () => {
  const state = buildBaseState();
  const base = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  )!;

  let player: Player = {
    ...base,
    activeInjury: {
      id: 'active-evo',
      family: 'muscular',
      severity: 'incapacitating',
      bodyArea: 'posterior_coxa',
      label: 'Estiramento no posterior da coxa',
      origin: 'match',
      startedSeason: 1,
      startedRound: 1,
      initialRounds: 2,
      roundsRemaining: 1,
      recoveryProgress: 0.5,
      unavailableForMatch: true,
      aggravationRisk: 0.5,
    },
    injuryHistory: [
      makeHistoryEntry({
        id: 'active-evo',
        family: 'muscular',
        severity: 'incapacitating',
        round: 1,
        roundsMissed: 2,
      }),
    ],
  };

  // Before clearance: clinical unavailability
  const before = assessPlayerReturnToPlay({ player, season: 1, round: 2 });
  assert.equal(before.clinicalStatus, 'lesionado');
  assert.equal(before.canPlayMatch, false);
  assert.equal(before.sportClearance, 'indisponivel_clinico');

  // Clinical clearance occurs on round 3 via real injuryEngine
  const adv = advancePlayerInjuryRecovery(player, 1, 3, 3, true);
  assert.equal(adv.recovered, true);
  player = { ...player, activeInjury: adv.activeInjury, injuryHistory: adv.injuryHistory };

  const progressTrack: number[] = [];
  const minutesTrack: number[] = [];
  for (let r = 3; r <= 7; r++) {
    const rtp = assessPlayerReturnToPlay({
      player,
      season: 1,
      round: r,
      trainingLevel: 3,
      hasFitnessCoach: true,
      recentPostClearanceAppearances: Math.max(0, r - 3),
    });
    progressTrack.push(rtp.reconditioningProgress);
    minutesTrack.push(rtp.recommendedMaxMinutes);
  }

  // Strictly non-decreasing progression ending in full clearance (90 min)
  for (let i = 1; i < progressTrack.length; i++) {
    assert.ok(progressTrack[i] >= progressTrack[i - 1]);
    assert.ok(minutesTrack[i] >= minutesTrack[i - 1]);
  }
  assert.equal(progressTrack[0], 0);
  assert.equal(progressTrack[progressTrack.length - 1], 100);
  assert.equal(minutesTrack[minutesTrack.length - 1], 90);

  // Confirm countPostClearanceAppearancesFromFixtures reads real match participation only
  const apps = countPostClearanceAppearancesFromFixtures(
    [
      {
        played: true,
        homeClubId: state.userClubId,
        awayClubId: 'palmeiras',
        report: {
          season: 1,
          round: 3,
          players: { [player.id]: { team: 'home', minutes: 32 } },
        },
      },
      {
        played: true,
        homeClubId: state.userClubId,
        awayClubId: 'palmeiras',
        report: {
          season: 1,
          round: 1, // BEFORE clearance — must not count
          players: { [player.id]: { team: 'home', minutes: 90 } },
        },
      },
    ],
    state.userClubId,
    player,
    1,
    4,
  );
  assert.equal(apps, 1);
});

test('7. Integração esportiva: escalação delegada (autonomia preservada), substituições, carga física e staffAI', () => {
  const state = buildBaseState();
  const squad = Object.values(state.players).filter(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  );
  const baseLineup = autoPickBestLineup(squad, '4-3-3');
  const starter =
    squad.find((p) => p.id === baseLineup.starterIds[9] && p.position === 'ATA') ??
    squad.find((p) => baseLineup.starterIds.includes(p.id) && p.position !== 'GOL')!;
  const backup =
    squad
      .filter((p) => !baseLineup.starterIds.includes(p.id) && p.position === starter.position)
      .sort((a, b) => b.overall - a.overall)[0] ??
    squad.filter((p) => !baseLineup.starterIds.includes(p.id) && p.position !== 'GOL')[0]!;

  const returningHistory = [
    makeHistoryEntry({
      id: 'rtp-int',
      family: 'ligament_joint',
      severity: 'long_term',
      round: 1,
      roundsMissed: 10,
      clearedSeason: 1,
      clearedRound: 6,
    }),
  ];

  const adjustedSquad = squad.map((p) => {
    if (p.id === starter.id) {
      return { ...p, overall: 84, fitness: 88, activeInjury: null, injuryHistory: returningHistory };
    }
    if (p.id === backup.id) {
      return { ...p, overall: 82, fitness: 95, activeInjury: null, injuryHistory: [] };
    }
    return p;
  });

  const reports: Record<string, PlayerMedicalIntelligenceReport> = {};
  for (const p of adjustedSquad) {
    reports[p.id] = makeNeutralMedicalReport(p.id, state.userClubId);
  }

  // Cautious coach in regular match protects returning player on bench
  const cautious = selectDelegatedCoachLineup({
    squadPlayers: adjustedSquad,
    formation: '4-3-3',
    clubId: state.userClubId,
    season: 1,
    round: 6,
    coach: makeCoach({
      personalityTraits: { riskAppetite: 15, patience: 80, adaptability: 80, demandingness: 30 },
    }),
    medicalReportsByPlayerId: reports,
  });
  // Bold coach in knockout keeps returning star as starter (coach autonomy preserved!)
  const boldKnockout = selectDelegatedCoachLineup({
    squadPlayers: adjustedSquad,
    formation: '4-3-3',
    clubId: state.userClubId,
    season: 1,
    round: 6,
    coach: makeCoach({
      personalityTraits: { riskAppetite: 95, patience: 20, adaptability: 25, demandingness: 85 },
    }),
    isKnockout: true,
    medicalReportsByPlayerId: reports,
  });

  assert.equal(cautious.starterIds.includes(starter.id), false);
  assert.equal(boldKnockout.starterIds.includes(starter.id), true);
  assert.equal(
    cautious.preMatchMedicalAdvisoriesByPlayerId[starter.id]?.returnToPlay?.recommendedMaxMinutes,
    30,
  );

  // Physical load engine upgrades training guidance to at least carga_reduzida
  const returningPlayer = adjustedSquad.find((p) => p.id === starter.id)!;
  const load = assessPlayerPhysicalLoad({
    player: returningPlayer,
    season: 1,
    round: 6,
  });
  assert.ok(
    load.trainingGuidance === 'carga_reduzida' || load.trainingGuidance === 'regenerativo',
  );
  assert.ok(load.returnToPlay);

  // In-match substitution engine considers frozen returnToPlay advisory + minutesPlayed (zero extra RNG)
  const frozenRtp = toPreMatchReturnToPlayAdvisory(cautious.returnToPlayByPlayerId?.[starter.id]);
  assert.ok(frozenRtp);
  const advisoryWithRtp: PreMatchMedicalAdvisory = {
    medicalRiskLevel: 'baixo',
    medicalRecommendation: 'liberado',
    medicalConfidence: 'alta',
    coachRiskLevel: 'baixo',
    coachRecommendation: 'liberado',
    coachConfidence: 'alta',
    returnToPlay: frozenRtp,
    advisoryOnly: true,
  };
  const profile = buildCoachMatchProfile(
    makeCoach({
      personalityTraits: { riskAppetite: 20, patience: 55, adaptability: 85, demandingness: 40 },
    }),
    { clubId: 'home', side: 'home', season: 1, isUserClub: true },
  );
  const snapPastLimit = makeSubSnapshot({
    minute: 50,
    scoreDiff: 2,
    starterOverrides: { minutesPlayed: 50, preMatchMedicalAdvisory: advisoryWithRtp },
  });
  const decisionPast = evaluateCoachDecision({
    snapshot: snapPastLimit,
    profile,
    previousRecords: [],
    entropy: makeFixedEntropy(0.5),
  });
  // Late sub who only played 10 minutes should NOT trigger minutes-exceeded sub just because clock is 50
  const snapFreshSub = makeSubSnapshot({
    minute: 50,
    scoreDiff: 2,
    starterOverrides: {
      started: false,
      enteredMinute: 40,
      minutesPlayed: 10,
      preMatchMedicalAdvisory: advisoryWithRtp,
    },
  });
  const decisionFresh = evaluateCoachDecision({
    snapshot: snapFreshSub,
    profile,
    previousRecords: [],
    entropy: makeFixedEntropy(0.5),
  });
  assert.equal(decisionPast.decision.type, 'substitution');
  if (decisionPast.decision.type === 'substitution') {
    assert.equal(decisionPast.decision.outPlayerId, 'ata');
  }
  assert.notEqual(
    decisionFresh.decision.type === 'substitution' ? decisionFresh.decision.outPlayerId : null,
    'ata',
    'Fresh sub with only 10 minutes played must not be pulled as over-limit at clock minute 50',
  );

  // staffAI surfaces playersInReconditioning cleanly
  const nextPlayers = { ...state.players };
  nextPlayers[starter.id] = returningPlayer;
  const staffSnap = buildStaffContextSnapshot({
    ...state,
    currentRound: 6,
    players: nextPlayers,
  });
  assert.ok(
    staffSnap.squadSummary.medicalIntelligence.playersInReconditioning?.some(
      (r) => r.playerId === starter.id,
    ),
  );
});

test('8. Jogadores sem histórico ou com desconforto mínimo mantêm disponibilidade irrestrita', () => {
  const state = buildBaseState();
  const base = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  )!;

  const healthy = getPlayerAvailabilityStatus(
    { ...base, activeInjury: null, injuryHistory: [] },
    1,
    10,
  );
  assert.equal(healthy.canPlayMatch, true);
  assert.equal(healthy.sportClearance, 'liberado_pleno');
  assert.equal(healthy.recommendedMaxMinutes, 90);
  assert.equal(healthy.assessment.needsReconditioning, false);

  const minorDiscomfort = getPlayerAvailabilityStatus(
    {
      ...base,
      activeInjury: null,
      injuryHistory: [
        makeHistoryEntry({
          id: 'disc-0',
          family: 'muscular',
          severity: 'discomfort',
          round: 9,
          roundsMissed: 0,
          clearedSeason: 1,
          clearedRound: 10,
        }),
      ],
    },
    1,
    10,
  );
  assert.equal(minorDiscomfort.sportClearance, 'liberado_pleno');
  assert.equal(minorDiscomfort.recommendedMaxMinutes, 90);
});

test('9. Compatibilidade retroativa com saves antigos (sem clearedSeason/clearedRound ou sem injuryHistory)', () => {
  const state = buildBaseState();
  const base = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  )!;

  const legacyNoHistory: Player = {
    ...base,
    activeInjury: undefined,
    injuryHistory: undefined,
  };
  const rLegacyNone = assessPlayerReturnToPlay({ player: legacyNoHistory, season: 1, round: 6 });
  assert.equal(rLegacyNone.sportClearance, 'liberado_pleno');
  assert.equal(rLegacyNone.recommendedMaxMinutes, 90);

  // Legacy history entry missing clearedSeason/clearedRound -> inferred safely
  const legacyEntryNoClearDate: Player = {
    ...base,
    activeInjury: null,
    injuryHistory: [
      makeHistoryEntry({
        id: 'old-save-inj',
        family: 'muscular',
        severity: 'incapacitating',
        season: 1,
        round: 3,
        roundsMissed: 2, // inferred clearance = round 5
      }),
    ],
  };
  const rLegacyInferred = assessPlayerReturnToPlay({
    player: legacyEntryNoClearDate,
    season: 1,
    round: 5,
  });
  assert.equal(rLegacyInferred.clinicalStatus, 'curado_recente');
  assert.equal(rLegacyInferred.needsReconditioning, true);
  assert.equal(rLegacyInferred.sourceInjury?.clearanceDateInferred, true);
  assert.equal(rLegacyInferred.reconditioningPhase, 'recondicionamento_inicial');

  // JSON round-trip requires zero schema migration
  const roundTripped: Player = JSON.parse(JSON.stringify(legacyEntryNoClearDate));
  assert.deepEqual(
    assessPlayerReturnToPlay({ player: roundTripped, season: 1, round: 5 }),
    rLegacyInferred,
  );
});

test('10. Determinismo, imutabilidade e ausência de regressão em simulateMatch / autoPickBestLineup', () => {
  const state = buildBaseState(202611);
  const home = state.clubs[state.userClubId];
  const away = Object.values(state.clubs).find((c) => c.id !== home.id)!;
  const fixture = state.fixtures.find(
    (f) => f.homeClubId === home.id && f.awayClubId === away.id,
  ) ?? state.fixtures[0];
  const homePlayers = Object.values(state.players).filter((p) => p.clubId === home.id);
  const awayPlayers = Object.values(state.players).filter((p) => p.clubId === away.id);

  const player = homePlayers[0];
  const sample: Player = {
    ...player,
    activeInjury: null,
    injuryHistory: [
      makeHistoryEntry({
        id: 'det-1',
        family: 'ligament_joint',
        severity: 'incapacitating',
        round: 1,
        roundsMissed: 3,
        clearedSeason: 1,
        clearedRound: 4,
      }),
    ],
  };
  const snapBefore = JSON.stringify(sample);
  const a1 = assessPlayerReturnToPlay({ player: sample, season: 1, round: 5 });
  const a2 = assessPlayerReturnToPlay({ player: sample, season: 1, round: 5 });
  assert.deepEqual(a1, a2);
  assert.equal(JSON.stringify(sample), snapBefore);

  // autoPickBestLineup unaffected
  const p1 = autoPickBestLineup(homePlayers, '4-3-3');
  const p2 = autoPickBestLineup(homePlayers, '4-3-3');
  assert.deepEqual(p1, p2);

  // simulateMatch deterministic with frozen returnToPlay advisory attached
  const adv = toPreMatchReturnToPlayAdvisory(a1);
  assert.ok(adv);
  const advMap: Record<string, PreMatchMedicalAdvisory> = {
    [player.id]: {
      medicalRiskLevel: 'baixo',
      medicalRecommendation: 'liberado',
      medicalConfidence: 'alta',
      coachRiskLevel: 'baixo',
      coachRecommendation: 'liberado',
      coachConfidence: 'alta',
      returnToPlay: adv,
      advisoryOnly: true,
    },
  };
  const simCtx = {
    season: state.season,
    worldSeed: state.worldSeed,
    ...(fixture.homeClubId === home.id
      ? { homePreMatchMedicalAdvisories: advMap }
      : { awayPreMatchMedicalAdvisories: advMap }),
  };
  const sim1 = simulateMatch(fixture, state.clubs, state.players, simCtx);
  const sim2 = simulateMatch(fixture, state.clubs, state.players, simCtx);
  assert.equal(sim1.homeGoals, sim2.homeGoals);
  assert.equal(sim1.awayGoals, sim2.awayGoals);
  assert.equal(sim1.seed, sim2.seed);
});
