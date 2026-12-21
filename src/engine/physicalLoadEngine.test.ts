import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessPlayerPhysicalLoad,
  assessSquadPhysicalLoad,
  buildTrainingLoadAdvisorySummary,
  extractRecentLoadExposureFromFixtures,
} from './physicalLoadEngine';
import { selectDelegatedCoachLineup } from './coachLineupEngine';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
} from './seasonEngine';
import { autoPickBestLineup } from './tacticsEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';
import { buildStaffContextSnapshot } from '../ai/staffAI';
import type {
  ClubStaffCoach,
  Fixture,
  GameState,
  MatchPlayerPerformance,
  MatchReport,
  Player,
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
        fitness: 95,
        activeInjury: null,
        injuryHistory: [],
        physicalProfile: {
          injuryProneness: 25,
          muscleRecovery: 70,
          impactResistance: 80,
          jointStability: 80,
        },
      };
    }
  }
  return { ...state, players: nextPlayers };
}

function makePerf(playerId: string, minutes: number, started: boolean, team: 'home' | 'away' = 'home'): MatchPlayerPerformance {
  return {
    playerId,
    playerName: `Atleta ${playerId}`,
    team,
    position: 'MEI',
    slotIndex: 0,
    started,
    minutes,
    goals: 0,
    assists: 0,
    xg: 0,
    xa: 0,
    shots: 0,
    shotsOnTarget: 0,
    keyPasses: 0,
    passesAttempted: 10,
    passesCompleted: 8,
    dribblesWon: 0,
    duelsWon: 2,
    duelsLost: 2,
    tackles: 1,
    interceptions: 1,
    foulsCommitted: 0,
    saves: 0,
    goalsConceded: 0,
    cleanSheet: false,
    yellowCards: 0,
    redCards: 0,
    endFitness: 75,
    avgX: 50,
    avgY: 50,
    heatmap: new Array(24).fill(0),
    offensiveActions: 2,
    defensiveActions: 2,
    rating: 6.5,
    ratingBreakdown: {
      base: 6.5,
      offensive: 0,
      playmaking: 0,
      defensive: 0,
      discipline: 0,
      resultImpact: 0,
    },
  };
}

function makePlayedFixture(params: {
  id: string;
  season: number;
  round: number;
  homeClubId: string;
  awayClubId: string;
  players: Record<string, MatchPlayerPerformance>;
}): Fixture {
  const report: MatchReport = {
    version: 1,
    fixtureId: params.id,
    season: params.season,
    round: params.round,
    seed: 1000 + params.round,
    competitionName: 'Liga Teste',
    stageName: `Rodada ${params.round}`,
    isKnockout: false,
    stadiumName: 'Estádio Teste',
    homeClubId: params.homeClubId,
    awayClubId: params.awayClubId,
    homeClubName: 'Casa',
    awayClubName: 'Fora',
    homeShortName: 'CAS',
    awayShortName: 'FOR',
    homeFormation: '4-3-3',
    awayFormation: '4-3-3',
    homeGoals: 1,
    awayGoals: 0,
    teamStats: {
      home: {
        possessionPct: 50,
        shots: 10,
        shotsOnTarget: 4,
        shotsOffTarget: 6,
        bigChances: 1,
        bigChancesMissed: 0,
        xg: 1.0,
        passesAttempted: 400,
        passesCompleted: 330,
        passAccuracyPct: 82,
        tackles: 15,
        interceptions: 10,
        corners: 4,
        fouls: 10,
        yellowCards: 1,
        redCards: 0,
        saves: 3,
        substitutionsUsed: 3,
        counterAttacks: 2,
        setPieces: 3,
      },
      away: {
        possessionPct: 50,
        shots: 8,
        shotsOnTarget: 3,
        shotsOffTarget: 5,
        bigChances: 1,
        bigChancesMissed: 1,
        xg: 0.7,
        passesAttempted: 380,
        passesCompleted: 300,
        passAccuracyPct: 79,
        tackles: 14,
        interceptions: 9,
        corners: 3,
        fouls: 12,
        yellowCards: 2,
        redCards: 0,
        saves: 3,
        substitutionsUsed: 3,
        counterAttacks: 1,
        setPieces: 2,
      },
    },
    players: params.players,
    highlights: {
      mvpPlayerId: Object.keys(params.players)[0] ?? '',
      standoutPlayerIds: [],
      disappointmentPlayerIds: [],
      summaryHeadline: 'Teste',
      narrativeSummary: 'Teste',
    },
    events: [],
    spatial: {
      teamHeatmaps: {
        home: new Array(60).fill(0),
        away: new Array(60).fill(0),
      },
      zoneTime: { homeDef: 33, midfield: 34, homeAtk: 33 },
      corridorUsage: {
        home: { left: 33, center: 34, right: 33 },
        away: { left: 33, center: 34, right: 33 },
      },
      recoveries: [],
      creationZones: [],
      shots: [],
      momentum: new Array(18).fill(0),
    },
    controversies: [],
    reactions: [],
  };
  return {
    id: params.id,
    leagueId: 'brasileirao_a',
    round: params.round,
    homeClubId: params.homeClubId,
    awayClubId: params.awayClubId,
    played: true,
    homeGoals: 1,
    awayGoals: 0,
    homeXg: 1.0,
    awayXg: 0.7,
    report,
  };
}

function makeCoach(overrides: Partial<ClubStaffCoach> = {}): ClubStaffCoach {
  return {
    id: 'coach-load-test',
    name: 'Treinador Teste',
    style: 'Equilibrado',
    rating: 78,
    preferredFormation: '4-3-3',
    weeklyWage: 50_000,
    trust: 80,
    isInterim: false,
    competencies: { perception: 78, judgment: 80, execution: 78 },
    personalityTraits: {
      riskAppetite: 50,
      patience: 55,
      adaptability: 55,
      demandingness: 50,
    },
    ...overrides,
  };
}

function makeMedicalReport(
  playerId: string,
  clubId: string,
  riskLevel: PlayerMedicalIntelligenceReport['medicalAssessment']['riskLevel'],
  recommendation: PlayerMedicalIntelligenceReport['medicalAssessment']['recommendation'],
  confidence: PlayerMedicalIntelligenceReport['medicalAssessment']['confidence'] = 'alta',
): PlayerMedicalIntelligenceReport {
  return {
    playerId,
    clubId,
    season: 1,
    round: 6,
    medicalAssessment: {
      lens: 'medical',
      assessedSeason: 1,
      assessedRound: 6,
      conditionBand: riskLevel === 'baixo' ? 'otima' : riskLevel === 'moderado' ? 'desgaste_leve' : 'sobrecarga',
      riskLevel,
      confidence,
      suspectedSignals: [],
      confirmedInjury: null,
      recommendation,
      rationale: 'Avaliação teste',
      staffContextLabel: 'DM',
      advisoryOnly: true,
    },
    coachAssessment: {
      lens: 'coach',
      assessedSeason: 1,
      assessedRound: 6,
      conditionBand: riskLevel === 'baixo' ? 'otima' : 'desgaste_leve',
      riskLevel: riskLevel === 'baixo' ? 'baixo' : 'moderado',
      confidence: 'media',
      suspectedSignals: [],
      confirmedInjury: null,
      recommendation: riskLevel === 'baixo' ? 'liberado' : 'observar',
      rationale: 'Avaliação teste',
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

function getSeniorStarterAndBackup(state: GameState): { starter: Player; backup: Player; squad: Player[] } {
  const squad = Object.values(state.players).filter(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  );
  const base = autoPickBestLineup(squad, '4-3-3');
  const starter = squad.find((p) => p.id === base.starterIds[9] && p.position === 'ATA')
    ?? squad.find((p) => base.starterIds.includes(p.id) && p.position !== 'GOL')!;
  const backup = squad
    .filter((p) => !base.starterIds.includes(p.id) && p.position === starter.position)
    .sort((a, b) => b.overall - a.overall)[0]
    ?? squad.filter((p) => !base.starterIds.includes(p.id) && p.position !== 'GOL')[0]!;
  assert.ok(starter && backup, 'Expected starter and backup player');
  return { starter, backup, squad };
}

test('1. Sequência intensa de partidas eleva carga e aciona recomendação proporcional', () => {
  const state = buildBaseState();
  const clubId = state.userClubId;
  const player = Object.values(state.players).find(
    (p) => p.clubId === clubId && isSeniorSquadPlayer(p),
  )!;
  const fatiguedPlayer: Player = { ...player, fitness: 66 };

  const fixtures: Fixture[] = [1, 2, 3, 4, 5].map((round) =>
    makePlayedFixture({
      id: `fx-r${round}`,
      season: 1,
      round,
      homeClubId: clubId,
      awayClubId: 'palmeiras',
      players: {
        [player.id]: makePerf(player.id, 90, true, 'home'),
        ['other-opp']: makePerf('other-opp', 90, true, 'away'),
      },
    }),
  );

  const extraction = extractRecentLoadExposureFromFixtures(fixtures, clubId, 1, 6, {
    lookbackRounds: 5,
    includeCurrentRound: false,
  });

  assert.equal(extraction.windowFixturesCount, 5);
  assert.equal(extraction.byPlayerId[player.id].appearances, 5);
  assert.equal(extraction.byPlayerId[player.id].starts, 5);
  assert.equal(extraction.byPlayerId[player.id].consecutiveAppearances, 5);
  assert.equal(extraction.byPlayerId[player.id].totalMinutes, 450);
  assert.equal(extraction.byPlayerId[player.id].participationRate, 1);
  // Does not pull opponent player into club exposure map
  assert.equal(extraction.byPlayerId['other-opp'], undefined);

  const assessment = assessPlayerPhysicalLoad({
    player: fatiguedPlayer,
    season: 1,
    round: 6,
    recentExposure: extraction.byPlayerId[player.id],
    medicalReport: makeMedicalReport(player.id, clubId, 'elevado', 'restringir_carga', 'alta'),
  });

  assert.ok(assessment.accumulatedExposureBonus > 15);
  assert.ok(assessment.loadLevel === 'elevado' || assessment.loadLevel === 'critico');
  assert.ok(
    assessment.recommendation === 'reduzir_carga' ||
      assessment.recommendation === 'descanso_recomendado' ||
      assessment.recommendation === 'preservar',
  );
  assert.ok(
    assessment.trainingGuidance === 'carga_reduzida' ||
      assessment.trainingGuidance === 'regenerativo',
  );
  assert.equal(assessment.dataQuality, 'completa');
  assert.equal(assessment.advisoryOnly, true);
});

test('2. Baixa capacidade de recuperação amplia desgaste sob mesma exposição sem vazar atributo oculto', () => {
  const state = buildBaseState();
  const basePlayer = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  )!;

  const lowRecovery: Player = {
    ...basePlayer,
    fitness: 72,
    physicalProfile: {
      injuryProneness: 30,
      muscleRecovery: 30,
      impactResistance: 70,
      jointStability: 70,
    },
  };
  const highRecovery: Player = {
    ...basePlayer,
    fitness: 72,
    physicalProfile: {
      injuryProneness: 30,
      muscleRecovery: 90,
      impactResistance: 70,
      jointStability: 70,
    },
  };

  const exposure = {
    hasRecentHistory: true,
    windowFixturesCount: 4,
    appearances: 4,
    starts: 4,
    consecutiveAppearances: 4,
    totalMinutes: 360,
    averageMinutesPerAppearance: 90,
    participationRate: 1,
    lastMatchMinutes: 90,
    sourceFixtureIds: ['f1', 'f2', 'f3', 'f4'],
  };

  const lowRes = assessPlayerPhysicalLoad({
    player: lowRecovery,
    season: 1,
    round: 5,
    recentExposure: exposure,
  });
  const highRes = assessPlayerPhysicalLoad({
    player: highRecovery,
    season: 1,
    round: 5,
    recentExposure: exposure,
  });

  assert.ok(lowRes.loadScore > highRes.loadScore, `Expected ${lowRes.loadScore} > ${highRes.loadScore}`);
  assert.ok(lowRes.accumulatedExposureBonus > highRes.accumulatedExposureBonus);

  // Verify zero numeric leakage of hidden muscleRecovery attribute (30) or label
  const textBlob = [...lowRes.drivers, lowRes.summary].join(' ');
  assert.equal(/muscleRecovery|injuryProneness|impactResistance|jointStability/i.test(textBlob), false);
  assert.equal(/\b30\b/.test(textBlob), false);
});

test('3. Histórico recorrente recente aumenta cautela e recomenda atenção proporcional', () => {
  const state = buildBaseState();
  const basePlayer = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  )!;

  const cleanPlayer: Player = { ...basePlayer, fitness: 82, injuryHistory: [] };
  const recurrentPlayer: Player = {
    ...basePlayer,
    fitness: 82,
    injuryHistory: [
      {
        id: 'inj-1',
        season: 1,
        round: 2,
        clearedSeason: 1,
        clearedRound: 4,
        family: 'muscular',
        severity: 'incapacitating',
        bodyArea: 'posterior_coxa',
        label: 'Estiramento no posterior da coxa',
        origin: 'match',
        roundsMissed: 2,
      },
      {
        id: 'inj-2',
        season: 1,
        round: 4,
        clearedSeason: 1,
        clearedRound: 5,
        family: 'muscular',
        severity: 'monitoring',
        bodyArea: 'posterior_coxa',
        label: 'Fadiga muscular no posterior da coxa',
        origin: 'training',
        roundsMissed: 1,
      },
    ],
  };

  const cleanRes = assessPlayerPhysicalLoad({ player: cleanPlayer, season: 1, round: 6 });
  const recRes = assessPlayerPhysicalLoad({ player: recurrentPlayer, season: 1, round: 6 });

  assert.ok(recRes.loadScore > cleanRes.loadScore);
  assert.ok(
    recRes.drivers.some((d) => d.toLowerCase().includes('recorrência')),
    'Expected qualitative recurrence driver',
  );
});

test('4. Atleta descansado e saudável permanece liberado para carga normal', () => {
  const state = buildBaseState();
  const basePlayer = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  )!;
  const rested: Player = {
    ...basePlayer,
    fitness: 97,
    activeInjury: null,
    injuryHistory: [],
  };

  const res = assessPlayerPhysicalLoad({
    player: rested,
    season: 1,
    round: 6,
    recentExposure: {
      hasRecentHistory: true,
      windowFixturesCount: 4,
      appearances: 0,
      starts: 0,
      consecutiveAppearances: 0,
      totalMinutes: 0,
      averageMinutesPerAppearance: 0,
      participationRate: 0,
      lastMatchMinutes: 0,
      sourceFixtureIds: [],
    },
    medicalReport: makeMedicalReport(rested.id, state.userClubId, 'baixo', 'liberado', 'alta'),
  });

  assert.equal(res.loadLevel, 'normal');
  assert.equal(res.recommendation, 'liberado');
  assert.equal(res.trainingGuidance, 'normal');
  assert.equal(res.accumulatedExposureBonus, 0);
});

test('5. Recomendações evoluem de forma monotônica e proporcional ao desgaste acumulado', () => {
  const state = buildBaseState();
  const basePlayer = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  )!;

  const scenarios = [
    {
      name: 'leve',
      fitness: 94,
      mins: 20,
      apps: 1,
      risk: 'baixo' as const,
      rec: 'liberado' as const,
    },
    {
      name: 'moderado',
      fitness: 73,
      mins: 255,
      apps: 3,
      risk: 'moderado' as const,
      rec: 'observar' as const,
    },
    {
      name: 'elevado',
      fitness: 66,
      mins: 360,
      apps: 4,
      risk: 'elevado' as const,
      rec: 'restringir_carga' as const,
    },
    {
      name: 'critico',
      fitness: 48,
      mins: 450,
      apps: 5,
      risk: 'alto' as const,
      rec: 'preservar' as const,
    },
  ];

  const scores: number[] = [];
  const levels: string[] = [];
  for (const s of scenarios) {
    const res = assessPlayerPhysicalLoad({
      player: { ...basePlayer, fitness: s.fitness },
      season: 1,
      round: 6,
      recentExposure: {
        hasRecentHistory: true,
        windowFixturesCount: 5,
        appearances: s.apps,
        starts: s.apps,
        consecutiveAppearances: s.apps,
        totalMinutes: s.mins,
        averageMinutesPerAppearance: s.apps > 0 ? s.mins / s.apps : 0,
        participationRate: s.apps / 5,
        lastMatchMinutes: s.apps > 0 ? s.mins / s.apps : 0,
        sourceFixtureIds: ['f1'],
      },
      medicalReport: makeMedicalReport(basePlayer.id, state.userClubId, s.risk, s.rec, 'alta'),
    });
    scores.push(res.loadScore);
    levels.push(res.loadLevel);
  }

  assert.ok(scores[0] < scores[1] && scores[1] < scores[2] && scores[2] < scores[3]);
  assert.deepEqual(levels, ['normal', 'atencao', 'elevado', 'critico']);
});

test('6. Ausência de histórico recente nunca inventa minutagem nem usa seasonStats.minutes', () => {
  const state = buildBaseState();
  const basePlayer = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  )!;
  const highSeasonMinutes: Player = {
    ...basePlayer,
    fitness: 92,
    seasonStats: { ...basePlayer.seasonStats, minutes: 3400, matches: 38 },
  };

  const extraction = extractRecentLoadExposureFromFixtures([], state.userClubId, 1, 1);
  assert.equal(extraction.windowFixturesCount, 0);
  assert.deepEqual(extraction.byPlayerId, {});

  const res = assessPlayerPhysicalLoad({
    player: highSeasonMinutes,
    season: 1,
    round: 1,
    recentExposure: extraction.byPlayerId[highSeasonMinutes.id] ?? null,
  });

  assert.equal(res.dataQuality, 'sem_historico');
  assert.equal(res.recentExposure.hasRecentHistory, false);
  assert.equal(res.recentExposure.totalMinutes, 0);
  assert.equal(res.recentExposure.participationRate, null);
  assert.equal(res.recentExposure.lastMatchMinutes, null);
  assert.equal(res.accumulatedExposureBonus, 0);
  assert.equal(res.loadLevel, 'normal');
});

test('7. Autonomia do treinador preservada: mata-mata/perfil arrojado podem manter titular; autoPickBestLineup e clubes IA intactos', () => {
  const state = buildBaseState();
  const { starter, backup, squad } = getSeniorStarterAndBackup(state);
  const adjustedSquad = squad.map((p) => {
    if (p.id === starter.id) {
      return {
        ...p,
        overall: 85,
        fitness: 72,
        physicalProfile: { injuryProneness: 30, muscleRecovery: 32, impactResistance: 70, jointStability: 70 },
      };
    }
    if (p.id === backup.id) {
      return { ...p, overall: 82, fitness: 96 };
    }
    return p;
  });

  const exposureMap = {
    [starter.id]: {
      hasRecentHistory: true,
      windowFixturesCount: 5,
      appearances: 5,
      starts: 5,
      consecutiveAppearances: 5,
      totalMinutes: 450,
      averageMinutesPerAppearance: 90,
      participationRate: 1,
      lastMatchMinutes: 90,
      sourceFixtureIds: ['f1', 'f2', 'f3', 'f4', 'f5'],
    },
  };
  const reports: Record<string, PlayerMedicalIntelligenceReport> = {};
  for (const p of adjustedSquad) {
    reports[p.id] = makeMedicalReport(
      p.id,
      state.userClubId,
      p.id === starter.id ? 'moderado' : 'baixo',
      p.id === starter.id ? 'observar' : 'liberado',
      'alta',
    );
  }

  // autoPickBestLineup remains strictly pure OVR selection
  const pureBase = autoPickBestLineup(adjustedSquad, '4-3-3');
  assert.ok(pureBase.starterIds.includes(starter.id));

  // Cautious coach in ordinary round applies accumulated exposure caution and can rotate
  const cautiousRes = selectDelegatedCoachLineup({
    squadPlayers: adjustedSquad,
    formation: '4-3-3',
    clubId: state.userClubId,
    season: 1,
    round: 6,
    coach: makeCoach({
      personalityTraits: { riskAppetite: 10, patience: 80, adaptability: 85, demandingness: 30 },
    }),
    recentExposureByPlayerId: exposureMap,
    isKnockout: false,
    medicalReportsByPlayerId: reports,
  });

  // Bold coach in knockout keeps superstar autonomy despite identical exposure
  const boldKnockoutRes = selectDelegatedCoachLineup({
    squadPlayers: adjustedSquad,
    formation: '4-3-3',
    clubId: state.userClubId,
    season: 1,
    round: 6,
    coach: makeCoach({
      personalityTraits: { riskAppetite: 95, patience: 25, adaptability: 25, demandingness: 85 },
    }),
    recentExposureByPlayerId: exposureMap,
    isKnockout: true,
    medicalReportsByPlayerId: reports,
  });

  assert.equal(cautiousRes.starterIds.includes(starter.id), false);
  assert.equal(boldKnockoutRes.starterIds.includes(starter.id), true);
  assert.ok((cautiousRes.physicalLoadByPlayerId?.[starter.id]?.accumulatedExposureBonus ?? 0) > 0);
  // Zero exposure map triggers zero accumulated bonus
  const noExposureRes = selectDelegatedCoachLineup({
    squadPlayers: adjustedSquad,
    formation: '4-3-3',
    clubId: state.userClubId,
    season: 1,
    round: 6,
    coach: makeCoach(),
    medicalReportsByPlayerId: reports,
  });
  assert.equal(noExposureRes.physicalLoadByPlayerId?.[starter.id]?.accumulatedExposureBonus, 0);

  // Manual lineup (delegateLineupToCoach = false) leaves starterIds untouched after advancing round
  const manualState: GameState = {
    ...state,
    owner: { ...state.owner, delegateLineupToCoach: false },
  };
  const manualStartersBefore = [...manualState.clubs[manualState.userClubId].tactics.starterIds];
  const aiClubId = Object.keys(manualState.clubs).find((id) => id !== manualState.userClubId)!;
  const afterRound = advanceRoundAndSimulateOthers(manualState);
  assert.ok(afterRound.clubs[aiClubId]); // AI club simulated normally
  assert.deepEqual(
    afterRound.clubs[manualState.userClubId].tactics.starterIds,
    manualStartersBefore,
  );
});

test('8. Determinismo, imutabilidade, integração staffAI e integridade de save JSON', () => {
  const state = buildBaseState(202609);
  const clubId = state.userClubId;
  const senior = Object.values(state.players).filter(
    (p) => p.clubId === clubId && isSeniorSquadPlayer(p),
  );
  const tired = senior[0];
  const fixturesWithReport: Fixture[] = [1, 2, 3].map((r) =>
    makePlayedFixture({
      id: `save-fx-${r}`,
      season: state.season,
      round: r,
      homeClubId: clubId,
      awayClubId: 'palmeiras',
      players: { [tired.id]: makePerf(tired.id, 90, true, 'home') },
    }),
  );

  const testState: GameState = {
    ...state,
    currentRound: 4,
    fixtures: [...fixturesWithReport, ...state.fixtures],
    players: {
      ...state.players,
      [tired.id]: { ...tired, fitness: 58 },
    },
  };

  const beforeJson = JSON.stringify(testState);
  const run1 = assessSquadPhysicalLoad(testState);
  const run2 = assessSquadPhysicalLoad(testState);
  const afterJson = JSON.stringify(testState);

  assert.equal(beforeJson, afterJson, 'assessSquadPhysicalLoad must never mutate GameState');
  assert.deepEqual(run1, run2, 'Repeated assessments in the same round must be identical');

  // Verify JSON save/load round-trip preserves real reports without new schema fields
  const reloaded: GameState = JSON.parse(beforeJson);
  const runReloaded = assessSquadPhysicalLoad(reloaded);
  assert.deepEqual(runReloaded.byPlayerId[tired.id], run1.byPlayerId[tired.id]);

  // Verify staffAI surfaces read-only training guidance
  const snap = buildStaffContextSnapshot(testState);
  assert.ok(snap.squadSummary.medicalIntelligence.trainingLoadSummary);
  assert.equal(snap.squadSummary.medicalIntelligence.trainingLoadSummary?.advisoryOnly, true);
  const summaryCheck = buildTrainingLoadAdvisorySummary(run1.byPlayerId);
  assert.equal(summaryCheck.advisoryOnly, true);
  assert.ok(
    summaryCheck.playersNeedingReducedLoad.length + summaryCheck.playersNeedingRegenerative.length > 0,
  );
});
