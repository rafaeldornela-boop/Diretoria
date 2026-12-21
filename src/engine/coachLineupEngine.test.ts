import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractRecentMatchMinutesFromLastReport,
  selectDelegatedCoachLineup,
} from './coachLineupEngine';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
} from './seasonEngine';
import { autoPickBestLineup } from './tacticsEngine';
import { simulateMatch } from './matchSimulationEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';
import type { ClubStaffCoach, GameState, Player } from '../types/game';
import type { PlayerMedicalIntelligenceReport } from './medicalIntelligenceEngine';

function buildFixtureState(worldSeed = 2026): GameState {
  const state = createNewGameState('flamengo', undefined, { worldSeed });
  const club = state.clubs[state.userClubId];
  const senior = Object.values(state.players)
    .filter((p) => p.clubId === club.id && isSeniorSquadPlayer(p))
    .map((p) => ({
      ...p,
      fitness: 95,
      activeInjury: null,
      injuryHistory: [],
      physicalProfile: {
        injuryProneness: 20,
        muscleRecovery: 85,
        impactResistance: 82,
        jointStability: 84,
      },
    }));
  const nextPlayers = { ...state.players };
  for (const p of senior) nextPlayers[p.id] = p;
  return {
    ...state,
    players: nextPlayers,
  };
}

function makeCoach(overrides: Partial<ClubStaffCoach> = {}): ClubStaffCoach {
  return {
    id: 'coach-test-1',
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

function makeSyntheticReport(
  playerId: string,
  clubId: string,
  medRec: PlayerMedicalIntelligenceReport['medicalAssessment']['recommendation'],
  medConf: PlayerMedicalIntelligenceReport['medicalAssessment']['confidence'],
  coachRec: PlayerMedicalIntelligenceReport['coachAssessment']['recommendation'],
  coachConf: PlayerMedicalIntelligenceReport['coachAssessment']['confidence'] = 'media',
): PlayerMedicalIntelligenceReport {
  return {
    playerId,
    clubId,
    season: 1,
    round: 1,
    medicalAssessment: {
      lens: 'medical',
      assessedSeason: 1,
      assessedRound: 1,
      conditionBand: medRec === 'liberado' ? 'otima' : 'sobrecarga',
      riskLevel: medRec === 'liberado' ? 'baixo' : 'alto',
      confidence: medConf,
      suspectedSignals: [],
      confirmedInjury: null,
      recommendation: medRec,
      rationale: 'Teste unitário',
      staffContextLabel: 'DM Teste',
      advisoryOnly: true,
    },
    coachAssessment: {
      lens: 'coach',
      assessedSeason: 1,
      assessedRound: 1,
      conditionBand: coachRec === 'liberado' ? 'otima' : 'sobrecarga',
      riskLevel: coachRec === 'liberado' ? 'baixo' : 'alto',
      confidence: coachConf,
      suspectedSignals: [],
      confirmedInjury: null,
      recommendation: coachRec,
      rationale: 'Teste unitário',
      staffContextLabel: 'Treinador Teste',
      advisoryOnly: true,
    },
    divergence: {
      hasDivergence: medRec !== coachRec,
      level: medRec === coachRec ? 'alinhada' : 'moderada',
      riskGapSteps: medRec === coachRec ? 0 : 2,
      recommendationDiffers: medRec !== coachRec,
      summary: 'Teste unitário',
    },
    advisoryOnly: true,
  };
}

function getTwoSamePositionPlayers(state: GameState): { starter: Player; backup: Player; squad: Player[] } {
  const squad = Object.values(state.players).filter(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  );
  const base = autoPickBestLineup(squad, '4-3-3');
  const starter = squad.find((p) => p.id === base.starterIds[9] && p.position === 'ATA')
    ?? squad.find((p) => base.starterIds.includes(p.id) && p.position !== 'GOL')!;
  const backup = squad
    .filter((p) => !base.starterIds.includes(p.id) && p.position === starter.position)
    .sort((a, b) => b.overall - a.overall)[0]
    ?? squad.filter((p) => !base.starterIds.includes(p.id) && p.position !== 'GOL')[0];
  assert.ok(starter && backup, 'Expected starter and same-position backup');
  return { starter, backup, squad };
}

test('1. Escalação sem delegação permanece idêntica em advanceRoundAndSimulateOthers', () => {
  const state = buildFixtureState(2026);
  const userClub = state.clubs[state.userClubId];
  const squad = Object.values(state.players).filter(
    (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p),
  );
  // Deliberately pick a reversed manual XI
  const manualStarterIds = squad.slice(-11).map((p) => p.id);
  const manualBenchIds = squad.slice(0, 7).map((p) => p.id);

  // Mark one manual starter heavily fatigued to ensure preventive selector would NOT override manual choice
  const tiredId = manualStarterIds[0];
  const prepared: GameState = {
    ...state,
    owner: {
      ...state.owner,
      delegateLineupToCoach: false,
    },
    players: {
      ...state.players,
      [tiredId]: {
        ...state.players[tiredId],
        fitness: 48,
      },
    },
    clubs: {
      ...state.clubs,
      [userClub.id]: {
        ...userClub,
        tactics: {
          ...userClub.tactics,
          starterIds: [...manualStarterIds],
          benchIds: [...manualBenchIds],
        },
      },
    },
  };

  const next = advanceRoundAndSimulateOthers(prepared);
  assert.deepEqual(next.clubs[userClub.id].tactics.starterIds, manualStarterIds);
  assert.deepEqual(next.clubs[userClub.id].tactics.benchIds, manualBenchIds);
});

test('2. Escalação delegada considera recomendações médicas e preserva jogador no banco', () => {
  const state = buildFixtureState(2026);
  const { starter, backup, squad } = getTwoSamePositionPlayers(state);
  // Set tight quality gap so caution meaningfully tips the decision
  const tunedSquad = squad.map((p) => {
    if (p.id === starter.id) {
      return {
        ...p,
        position: starter.position,
        overall: 84,
        fitness: 54,
        physicalProfile: {
          injuryProneness: 82,
          muscleRecovery: 30,
          impactResistance: 70,
          jointStability: 70,
        },
      };
    }
    if (p.id === backup.id) {
      return {
        ...p,
        position: starter.position,
        overall: 81,
        fitness: 97,
      };
    }
    return p;
  });

  // autoPickBestLineup MUST remain untouched and still start the higher-overall tired player
  const rawAuto = autoPickBestLineup(tunedSquad, '4-3-3');
  assert.ok(rawAuto.starterIds.includes(starter.id), 'autoPickBestLineup must remain strictly unchanged');

  const cautiousCoach = makeCoach({
    personalityTraits: {
      riskAppetite: 18,
      patience: 70,
      adaptability: 82,
      demandingness: 42,
    },
  });

  const reports: Record<string, PlayerMedicalIntelligenceReport> = {};
  for (const p of tunedSquad) {
    reports[p.id] = makeSyntheticReport(
      p.id,
      state.userClubId,
      p.id === starter.id ? 'preservar' : 'liberado',
      'alta',
      p.id === starter.id ? 'preservar' : 'liberado',
      'alta',
    );
  }

  const delegated = selectDelegatedCoachLineup({
    squadPlayers: tunedSquad,
    formation: '4-3-3',
    clubId: state.userClubId,
    season: 1,
    round: 5,
    coach: cautiousCoach,
    medicalReportsByPlayerId: reports,
  });

  assert.equal(delegated.fallbackUsed, false);
  assert.ok(!delegated.starterIds.includes(starter.id), 'Cautious coach should rotate warned starter');
  assert.ok(delegated.starterIds.includes(backup.id), 'Healthy close backup should start');
  assert.ok(delegated.benchIds.includes(starter.id), 'Preserved player stays clinically available on bench');
});

test('3. Recomendações médicas NÃO são veto absoluto (craque, coach arrojado e mata-mata)', () => {
  const state = buildFixtureState(2026);
  const { starter, backup, squad } = getTwoSamePositionPlayers(state);

  // Case A: huge overall gap (88 vs 72) -> even cautious coach in league keeps the superstar
  const starSquad = squad.map((p) => {
    if (p.id === starter.id) return { ...p, position: starter.position, overall: 88, fitness: 55 };
    if (p.id === backup.id) return { ...p, position: starter.position, overall: 72, fitness: 96 };
    return p;
  });
  const starReports: Record<string, PlayerMedicalIntelligenceReport> = {};
  for (const p of starSquad) {
    starReports[p.id] = makeSyntheticReport(
      p.id,
      state.userClubId,
      p.id === starter.id ? 'tratamento_dm' : 'liberado',
      'alta',
      p.id === starter.id ? 'tratamento_dm' : 'liberado',
      'alta',
    );
  }
  const cautiousCoach = makeCoach({
    personalityTraits: {
      riskAppetite: 15,
      patience: 75,
      adaptability: 90,
      demandingness: 40,
    },
  });
  const starPick = selectDelegatedCoachLineup({
    squadPlayers: starSquad,
    formation: '4-3-3',
    clubId: state.userClubId,
    season: 1,
    round: 8,
    coach: cautiousCoach,
    medicalReportsByPlayerId: starReports,
  });
  assert.ok(starPick.starterIds.includes(starter.id), 'Recommendation must never act as hard veto over huge gap');

  // Case B: close gap (80 vs 77) -> bold coach in knockout match keeps the warned starter
  const tightSquad = squad.map((p) => {
    if (p.id === starter.id) return { ...p, position: starter.position, overall: 80, fitness: 58 };
    if (p.id === backup.id) return { ...p, position: starter.position, overall: 77, fitness: 96 };
    return p;
  });
  const tightReports: Record<string, PlayerMedicalIntelligenceReport> = {};
  for (const p of tightSquad) {
    tightReports[p.id] = makeSyntheticReport(
      p.id,
      state.userClubId,
      p.id === starter.id ? 'preservar' : 'liberado',
      'alta',
      p.id === starter.id ? 'restringir_carga' : 'liberado',
      'media',
    );
  }
  const boldCoach = makeCoach({
    personalityTraits: {
      riskAppetite: 92,
      patience: 35,
      adaptability: 25,
      demandingness: 80,
    },
  });
  const knockoutPick = selectDelegatedCoachLineup({
    squadPlayers: tightSquad,
    formation: '4-3-3',
    clubId: state.userClubId,
    season: 1,
    round: 8,
    coach: boldCoach,
    isKnockout: true,
    medicalReportsByPlayerId: tightReports,
  });
  assert.ok(knockoutPick.starterIds.includes(starter.id), 'Bold coach in knockout match keeps warned starter');
});

test('4. Indisponibilidade clínica continua estritamente respeitada', () => {
  const state = buildFixtureState(2026);
  const { starter, squad } = getTwoSamePositionPlayers(state);
  const injuredSquad = squad.map((p) =>
    p.id === starter.id
      ? {
          ...p,
          overall: 95,
          activeInjury: {
            id: 'inj-out-1',
            family: 'muscular' as const,
            severity: 'incapacitating' as const,
            bodyArea: 'posterior_coxa',
            label: 'Lesão muscular grau II',
            origin: 'training' as const,
            startedSeason: 1,
            startedRound: 2,
            initialRounds: 3,
            roundsRemaining: 2,
            recoveryProgress: 0,
            unavailableForMatch: true,
            aggravationRisk: 0.5,
          },
        }
      : p,
  );

  const pick = selectDelegatedCoachLineup({
    squadPlayers: injuredSquad,
    formation: '4-3-3',
    clubId: state.userClubId,
    season: 1,
    round: 4,
    coach: makeCoach({ personalityTraits: { riskAppetite: 99, patience: 10, adaptability: 10, demandingness: 99 } }),
  });

  assert.ok(!pick.starterIds.includes(starter.id), 'Clinically unavailable player must not start');
  assert.ok(!pick.benchIds.includes(starter.id), 'Clinically unavailable player must not sit on bench');
});

test('5. Ausência de dados médicos faz fallback exato para autoPickBestLineup', () => {
  const state = buildFixtureState(2026);
  const squad = Object.values(state.players).filter(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  );
  const baseline = autoPickBestLineup(squad, '4-3-3');
  const fallback = selectDelegatedCoachLineup({
    squadPlayers: squad,
    formation: '4-3-3',
    clubId: state.userClubId,
    season: 1,
    round: 3,
    coach: makeCoach(),
    medicalReportsByPlayerId: null,
  });

  assert.equal(fallback.fallbackUsed, true);
  assert.equal(fallback.reportsEvaluatedCount, 0);
  assert.deepEqual(fallback.starterIds, baseline.starterIds);
  assert.deepEqual(fallback.benchIds, baseline.benchIds);
});

test('6. Determinismo, RNG isolado e não-mutação de simulateMatch / GameState', () => {
  const state = buildFixtureState(2026);
  const userClub = state.clubs[state.userClubId];
  const squad = Object.values(state.players).filter(
    (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p),
  );
  const beforeSnapshot = structuredClone(squad);
  const coach = makeCoach();

  const run1 = selectDelegatedCoachLineup({
    squadPlayers: squad,
    formation: '4-3-3',
    clubId: userClub.id,
    season: 1,
    round: 6,
    coach,
  });
  const run2 = selectDelegatedCoachLineup({
    squadPlayers: squad,
    formation: '4-3-3',
    clubId: userClub.id,
    season: 1,
    round: 6,
    coach,
  });
  assert.deepEqual(run1.starterIds, run2.starterIds);
  assert.deepEqual(run1.benchIds, run2.benchIds);
  assert.deepEqual(squad, beforeSnapshot, 'selectDelegatedCoachLineup must not mutate players');

  // Verify official match simulation result is bit-for-bit identical regardless of calling selector
  const fx = state.fixtures.find((f) => !f.played)!;
  const simA = simulateMatch(fx, state.clubs, state.players, { season: 1, worldSeed: 2026 });
  selectDelegatedCoachLineup({
    squadPlayers: squad,
    formation: '4-3-3',
    clubId: userClub.id,
    season: 1,
    round: 6,
    coach,
  });
  const simB = simulateMatch(fx, state.clubs, state.players, { season: 1, worldSeed: 2026 });
  assert.equal(simA.seed, simB.seed);
  assert.equal(simA.homeGoals, simB.homeGoals);
  assert.equal(simA.awayGoals, simB.awayGoals);
  assert.equal(simA.homeXg, simB.homeXg);
  assert.equal(simA.awayXg, simB.awayXg);
});

test('7. extractRecentMatchMinutesFromLastReport usa apenas MatchReport recente (nunca seasonStats.minutes)', () => {
  const state = buildFixtureState(2026);
  const userClubId = state.userClubId;
  const samplePlayer = Object.values(state.players).find(
    (p) => p.clubId === userClubId && isSeniorSquadPlayer(p),
  )!;
  const withSeasonMinutesOnly: GameState = {
    ...state,
    currentRound: 8,
    lastMatchResult: null,
    players: {
      ...state.players,
      [samplePlayer.id]: {
        ...samplePlayer,
        seasonStats: { ...samplePlayer.seasonStats, minutes: 630 },
      },
    },
  };
  const emptyExtract = extractRecentMatchMinutesFromLastReport(withSeasonMinutesOnly);
  assert.equal(emptyExtract.scope, 'unavailable');
  assert.deepEqual(emptyExtract.minutesByPlayerId, {});

  const userFx = state.fixtures.find(
    (f) => f.homeClubId === userClubId || f.awayClubId === userClubId,
  )!;
  const withReport: GameState = {
    ...withSeasonMinutesOnly,
    lastMatchResult: {
      ...userFx,
      played: true,
      round: 7,
      report: {
        version: 1,
        fixtureId: userFx.id,
        season: state.season,
        round: 7,
        seed: 1,
        competitionName: 'Liga',
        stageName: 'Rodada 7',
        isKnockout: false,
        stadiumName: 'Estádio',
        homeClubId: userFx.homeClubId,
        awayClubId: userFx.awayClubId,
        homeClubName: 'A',
        awayClubName: 'B',
        homeShortName: 'AAA',
        awayShortName: 'BBB',
        homeFormation: '4-3-3',
        awayFormation: '4-3-3',
        homeGoals: 1,
        awayGoals: 0,
        teamStats: { home: {} as never, away: {} as never },
        players: {
          [samplePlayer.id]: {
            playerId: samplePlayer.id,
            minutes: 90,
          } as never,
        },
        highlights: {
          mvpPlayerId: '',
          standoutPlayerIds: [],
          disappointmentPlayerIds: [],
          summaryHeadline: 'Vitória simples',
          narrativeSummary: 'Resumo de teste',
        },
        events: [],
        reactions: [],
        spatial: {} as never,
        controversies: [],
      },
    },
  };
  const validExtract = extractRecentMatchMinutesFromLastReport(withReport);
  assert.equal(validExtract.scope, 'last_match_report_only');
  assert.equal(validExtract.minutesByPlayerId[samplePlayer.id], 90);
});

test('8. Clubes de IA não são afetados pela escalação delegada do usuário', () => {
  const state = buildFixtureState(2026);
  const aiClub = Object.values(state.clubs).find((c) => c.id !== state.userClubId)!;
  const aiBaselineStarters = [...aiClub.tactics.starterIds];

  // Make one AI starter very fatigued
  const aiTiredId = aiBaselineStarters[5];
  const prepared: GameState = {
    ...state,
    owner: {
      ...state.owner,
      delegateLineupToCoach: true,
    },
    players: {
      ...state.players,
      [aiTiredId]: {
        ...state.players[aiTiredId],
        fitness: 45,
      },
    },
  };

  const next = advanceRoundAndSimulateOthers(prepared);
  assert.deepEqual(
    next.clubs[aiClub.id].tactics.starterIds,
    aiBaselineStarters,
    'AI club lineup must remain untouched by user club preventive delegation',
  );
});

test('9. Avaliação médica é executada exatamente uma vez por jogador elegível', () => {
  const state = buildFixtureState(2026);
  const squad = Object.values(state.players).filter(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  );
  const result = selectDelegatedCoachLineup({
    squadPlayers: squad,
    formation: '4-3-3',
    clubId: state.userClubId,
    season: 1,
    round: 4,
    coach: makeCoach(),
  });
  assert.equal(result.reportsEvaluatedCount, squad.length);
});
