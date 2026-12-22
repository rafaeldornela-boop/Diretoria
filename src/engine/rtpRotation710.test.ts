import assert from 'node:assert/strict';
import test from 'node:test';
import { createNewGameState, advanceRoundAndSimulateOthers } from './seasonEngine';
import { rotateClubMatchdayLineupForRtp } from './coachLineupEngine';
import { evaluateCoachDecision } from './coachDecisionEngine';
import {
  buildCoachMatchProfile,
  sampleCoachDecisionEntropy,
} from './coachDecisionInfrastructure';
import { createSeededRng } from './playerIdentityEngine';
import type { ClubStaffCoach, Player } from '../types/game';
import type {
  CoachMatchProfile,
  CoachMatchSnapshot,
  PreMatchMedicalAdvisory,
} from '../types/coachDecision';

function makeCoach(riskAppetite: number, demandingness = 50): ClubStaffCoach {
  return {
    id: `coach_test_${riskAppetite}`,
    name: riskAppetite < 50 ? 'Técnico Cauteloso' : 'Técnico Arrojado',
    style: 'Equilibrado',
    rating: 75,
    trust: 70,
    preferredFormation: '4-3-3',
    weeklyWage: 20000,
    competencies: { perception: 82, judgment: 78, execution: 75 },
    personalityTraits: {
      riskAppetite,
      patience: 55,
      demandingness,
      adaptability: 78,
    },
  };
}

function makeRtpAdvisory(
  _playerId: string,
  recommendedMaxMinutes: number,
  phase: 'recondicionamento_inicial' | 'recondicionamento_progressivo' | 'liberado_progressivo' = 'recondicionamento_inicial',
  cautionLevel: 'alta' | 'moderada' | 'baixa' = 'alta',
): PreMatchMedicalAdvisory {
  return {
    advisoryOnly: true,
    medicalRecommendation: 'restringir_carga',
    medicalRiskLevel: cautionLevel === 'alta' ? 'alto' : 'moderado',
    medicalConfidence: 'alta',
    coachRecommendation: 'restringir_carga',
    coachRiskLevel: cautionLevel === 'alta' ? 'alto' : 'moderado',
    coachConfidence: 'alta',
    returnToPlay: {
      phase,
      sportClearance:
        phase === 'liberado_progressivo' ? 'liberado_gradual' : 'liberado_minutos_restritos',
      recommendedMaxMinutes,
      cautionLevel,
      reconditioningProgress: phase === 'recondicionamento_inicial' ? 25 : 65,
      injuryFamily: 'muscular',
    },
  };
}

function getFieldStarterAndBackup() {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 71010 });
  const club = state.clubs[state.userClubId];
  const starterId = club.tactics.starterIds.find((id) => state.players[id]?.position !== 'GOL')!;
  const starter = structuredClone(state.players[starterId]);
  const backupId = club.tactics.benchIds.find((id) => id !== starterId && state.players[id]?.position !== 'GOL')!;
  const backup = structuredClone(state.players[backupId]);
  return { state, club, starter, backup };
}

test('1 & 2. RTP starter rotates to bench with adequate backup, stays in XI without equivalent backup', () => {
  const { state, club, starter, backup } = getFieldStarterAndBackup();
  const players: Record<string, Player> = {
    ...state.players,
    [starter.id]: { ...starter, position: 'MEI', overall: 82, fitness: 74 },
    [backup.id]: { ...backup, position: 'MEI', overall: 77, fitness: 92 }, // -5 OVR gap -> acceptable!
  };
  const advisories = {
    [starter.id]: makeRtpAdvisory(starter.id, 45, 'recondicionamento_inicial', 'alta'),
  };
  const resWithBackup = rotateClubMatchdayLineupForRtp({
    starterIds: club.tactics.starterIds,
    benchIds: club.tactics.benchIds,
    players,
    preMatchMedicalAdvisoriesByPlayerId: advisories,
    coach: makeCoach(40),
    isKnockout: false,
  });
  assert.ok(resWithBackup.rotatedOutIds.includes(starter.id));
  assert.ok(resWithBackup.benchIds.includes(starter.id), 'Star should stay on bench as cover');
  assert.ok(resWithBackup.starterIds.includes(backup.id));

  // No equivalent backup (drop of 25 OVR) -> starter stays in XI
  const weakPlayers: Record<string, Player> = {
    ...state.players,
    [starter.id]: { ...starter, position: 'MEI', overall: 85, fitness: 74 },
    [backup.id]: { ...backup, position: 'MEI', overall: 58, fitness: 92 },
  };
  const allBenchWeak = [...club.tactics.benchIds];
  for (const bid of allBenchWeak) {
    if (weakPlayers[bid]) {
      weakPlayers[bid] = { ...weakPlayers[bid], overall: 55 };
    }
  }
  const resNoBackup = rotateClubMatchdayLineupForRtp({
    starterIds: club.tactics.starterIds,
    benchIds: allBenchWeak,
    players: weakPlayers,
    preMatchMedicalAdvisoriesByPlayerId: advisories,
    coach: makeCoach(40),
    isKnockout: false,
  });
  assert.equal(resNoBackup.rotatedOutIds.length, 0);
  assert.ok(resNoBackup.starterIds.includes(starter.id));
});

test('3 & 4. Decisive match & aggressive vs conservative coaches produce distinct RTP rotation decisions', () => {
  const { state, club, starter, backup } = getFieldStarterAndBackup();
  const players: Record<string, Player> = {
    ...state.players,
    [starter.id]: { ...starter, position: 'MEI', overall: 84, fitness: 78 },
    [backup.id]: { ...backup, position: 'MEI', overall: 75, fitness: 95 }, // -9 OVR gap
  };
  // Force other bench players lower so backup is the clear best option
  for (const bid of club.tactics.benchIds) {
    if (bid !== backup.id && players[bid]) {
      players[bid] = { ...players[bid], overall: 60 };
    }
  }
  const advisories = {
    [starter.id]: makeRtpAdvisory(starter.id, 45, 'recondicionamento_inicial', 'alta'),
  };

  // Conservative coach in regular league game rotates the -9 OVR returning star
  const consLeague = rotateClubMatchdayLineupForRtp({
    starterIds: club.tactics.starterIds,
    benchIds: club.tactics.benchIds,
    players,
    preMatchMedicalAdvisoriesByPlayerId: advisories,
    coach: makeCoach(20),
    isKnockout: false,
  });
  assert.ok(consLeague.rotatedOutIds.includes(starter.id));

  // Aggressive coach keeps the star in the starting XI
  const aggLeague = rotateClubMatchdayLineupForRtp({
    starterIds: club.tactics.starterIds,
    benchIds: club.tactics.benchIds,
    players,
    preMatchMedicalAdvisoriesByPlayerId: advisories,
    coach: makeCoach(92),
    isKnockout: false,
  });
  assert.equal(aggLeague.rotatedOutIds.includes(starter.id), false);

  // Knockout decisive match: even conservative coach keeps the -9 OVR star
  const consKnockout = rotateClubMatchdayLineupForRtp({
    starterIds: club.tactics.starterIds,
    benchIds: club.tactics.benchIds,
    players,
    preMatchMedicalAdvisoriesByPlayerId: advisories,
    coach: makeCoach(20),
    isKnockout: true,
  });
  assert.equal(consKnockout.rotatedOutIds.includes(starter.id), false);
});

test('5. AI club RTP rotation runs inside advanceRoundAndSimulateOthers without mutating persisted tactics', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 71015 });
  const aiClubId = Object.keys(state.clubs).find(
    (id) => id !== state.userClubId && state.clubs[id].leagueId === 'br_a',
  )!;
  const aiClub = state.clubs[aiClubId];
  const origStarters = [...aiClub.tactics.starterIds];
  const aiStarterId = origStarters.find((id) => state.players[id]?.position !== 'GOL')!;

  const patched = {
    ...state,
    players: {
      ...state.players,
      [aiStarterId]: {
        ...state.players[aiStarterId],
        fitness: 72,
        activeInjury: null,
        injuryHistory: [
          {
            id: 'inj_ai_rot_710',
            family: 'muscular' as const,
            severity: 'long_term' as const,
            bodyArea: 'posterior_coxa',
            label: 'Lesão muscular grave',
            origin: 'match' as const,
            season: 1,
            round: 1,
            roundsMissed: 6,
            clearedSeason: 1,
            clearedRound: 1,
          },
        ],
      },
    },
  };

  const next = advanceRoundAndSimulateOthers(patched);
  assert.deepEqual(next.clubs[aiClubId].tactics.starterIds, origStarters);
  assert.equal((next.clubs[aiClubId] as unknown as { staff?: unknown }).staff, undefined);
});

test('6 & 7. In-match coach substitutes returning RTP starter once over recommendedMaxMinutes even without tactical diagnostics', () => {
  const rtpAdvisory = makeRtpAdvisory('p_out', 45, 'recondicionamento_inicial', 'alta');
  const snapshot = {
    fixtureId: 'fx_rtp_test',
    season: 1,
    minute: 55,
    evaluationIndex: 4,
    trigger: 'scheduled',
    isKnockout: false,
    scoreDiff: 1,
    ownTeam: {
      clubId: 'club_a',
      clubName: 'Clube A',
      side: 'home',
      goals: 1,
      formation: '4-3-3',
      tactics: {
        formation: '4-3-3',
        mentality: 'equilibrada',
        pressing: 'padrao',
        tempo: 'padrao',
        passingStyle: 'misto',
        width: 'media',
        defensiveLine: 'media',
        starterIds: ['p_gk', 'p_out'],
        benchIds: ['p_in'],
      },
      intendedTactics: {
        formation: '4-3-3',
        mentality: 'equilibrada',
        pressing: 'padrao',
        tempo: 'padrao',
        passingStyle: 'misto',
        width: 'media',
        defensiveLine: 'media',
        starterIds: ['p_gk', 'p_out'],
        benchIds: ['p_in'],
      },
      tacticalBlend: 1,
      substitutionsUsed: 0,
      substitutionsRemaining: 5,
      subWindowsUsed: 0,
      subWindowsRemaining: 3,
      momentaryStats: {
        possessionPct: 54,
        xg: 1.4,
        shots: 9,
        shotsOnTarget: 4,
        bigChances: 2,
        passesAttempted: 240,
        passesCompleted: 205,
        passAccuracyPct: 85,
        tacklesWon: 8,
        interceptions: 6,
        fouls: 5,
        yellowCards: 0,
        redCards: 0,
        corners: 3,
        corridors: { left: 33, center: 34, right: 33 },
        avgTeamHeight: 52,
        defensiveCompactness: 68,
        pressingActivity: 50,
      },
      players: [
        {
          playerId: 'p_gk',
          name: 'Goleiro',
          naturalPosition: 'GOL',
          secondaryPositions: [],
          matchPosition: 'GOL',
          assignedRole: 'Goleiro',
          positionalCompatibility: 1,
          slotIndex: 0,
          status: 'on_pitch',
          onPitch: true,
          started: true,
          sentOff: false,
          injured: false,
          incapacitated: false,
          enteredMinute: 0,
          exitedMinute: null,
          minutesPlayed: 55,
          fitness: 94,
          overall: 78,
          availableForSubstitution: true,
          livePerformanceScore: 6.8,
          stats: {
            goals: 0, assists: 0, xg: 0, xa: 0, shots: 0, shotsOnTarget: 0, keyPasses: 0,
            passesAttempted: 12, passesCompleted: 10, crossesAttempted: 0, crossesCompleted: 0,
            dribblesAttempted: 0, dribblesCompleted: 0, duelsWon: 0, duelsLost: 0,
            tacklesWon: 0, interceptions: 0, foulsCommitted: 0, foulsSuffered: 0,
            yellowCards: 0, redCard: false, saves: 2, goalsConceded: 0, avgX: 8, avgY: 50,
          },
        },
        {
          playerId: 'p_out',
          name: 'Retorno RTP',
          naturalPosition: 'MEI',
          secondaryPositions: [],
          matchPosition: 'MEI',
          assignedRole: 'Meia Central',
          positionalCompatibility: 1,
          slotIndex: 1,
          status: 'on_pitch',
          onPitch: true,
          started: true,
          sentOff: false,
          injured: false,
          incapacitated: false,
          enteredMinute: 0,
          exitedMinute: null,
          minutesPlayed: 55,
          fitness: 82, // high fitness -> proves RTP itself drives the decision!
          overall: 80,
          availableForSubstitution: true,
          livePerformanceScore: 6.7,
          preMatchMedicalAdvisory: rtpAdvisory,
          stats: {
            goals: 0, assists: 0, xg: 0.1, xa: 0.1, shots: 1, shotsOnTarget: 1, keyPasses: 1,
            passesAttempted: 30, passesCompleted: 26, crossesAttempted: 0, crossesCompleted: 0,
            dribblesAttempted: 1, dribblesCompleted: 1, duelsWon: 3, duelsLost: 2,
            tacklesWon: 1, interceptions: 1, foulsCommitted: 0, foulsSuffered: 1,
            yellowCards: 0, redCard: false, saves: 0, goalsConceded: 0, avgX: 50, avgY: 50,
          },
        },
        {
          playerId: 'p_in',
          name: 'Reserva Saudável',
          naturalPosition: 'MEI',
          secondaryPositions: [],
          matchPosition: 'MEI',
          assignedRole: 'Meia Central',
          positionalCompatibility: 1,
          slotIndex: -1,
          status: 'bench',
          onPitch: false,
          started: false,
          sentOff: false,
          injured: false,
          incapacitated: false,
          enteredMinute: 0,
          exitedMinute: null,
          minutesPlayed: 0,
          fitness: 96,
          overall: 76,
          availableForSubstitution: true,
          livePerformanceScore: 6.5,
          stats: {
            goals: 0, assists: 0, xg: 0, xa: 0, shots: 0, shotsOnTarget: 0, keyPasses: 0,
            passesAttempted: 0, passesCompleted: 0, crossesAttempted: 0, crossesCompleted: 0,
            dribblesAttempted: 0, dribblesCompleted: 0, duelsWon: 0, duelsLost: 0,
            tacklesWon: 0, interceptions: 0, foulsCommitted: 0, foulsSuffered: 0,
            yellowCards: 0, redCard: false, saves: 0, goalsConceded: 0, avgX: 0, avgY: 0,
          },
        },
      ],
    },
    opponentTeam: {
      clubId: 'club_b',
      clubName: 'Clube B',
      side: 'away',
      goals: 0,
      formation: '4-3-3',
      momentaryStats: {
        possessionPct: 46,
        xg: 0.6,
        shots: 5,
        shotsOnTarget: 2,
        bigChances: 0,
        passesAttempted: 200,
        passesCompleted: 165,
        passAccuracyPct: 82,
        tacklesWon: 7,
        interceptions: 5,
        fouls: 6,
        yellowCards: 1,
        redCards: 0,
        corners: 2,
        corridors: { left: 33, center: 34, right: 33 },
        avgTeamHeight: 48,
        defensiveCompactness: 65,
        pressingActivity: 48,
      },
      players: [],
    },
    recentEvents: [],
    deltaFromPrevious: null,
    recentCoachDecisions: [],
    tacticalTransitionInProgress: false,
  } as unknown as CoachMatchSnapshot;

  const profile: CoachMatchProfile = buildCoachMatchProfile(makeCoach(35), {
    clubId: 'club_a',
    side: 'home',
    season: 1,
    isUserClub: true,
  });

  const evalRes = evaluateCoachDecision({
    snapshot,
    profile,
    previousRecords: [],
    entropy: sampleCoachDecisionEntropy(createSeededRng('rtp_sub_710')),
  });

  assert.equal(evalRes.decision.type, 'substitution');
  assert.equal(evalRes.decision.outPlayerId, 'p_out');
  assert.equal(evalRes.decision.inPlayerId, 'p_in');
});

test('8. Unrestricted players (no RTP advisory) are never rotated or altered', () => {
  const { state, club } = getFieldStarterAndBackup();
  const res = rotateClubMatchdayLineupForRtp({
    starterIds: club.tactics.starterIds,
    benchIds: club.tactics.benchIds,
    players: state.players,
    preMatchMedicalAdvisoriesByPlayerId: {},
    coach: makeCoach(15),
    isKnockout: false,
  });
  assert.equal(res.rotatedOutIds.length, 0);
  assert.deepEqual(res.starterIds, club.tactics.starterIds);
  assert.deepEqual(res.benchIds, club.tactics.benchIds);
});
