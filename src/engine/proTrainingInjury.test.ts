import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceProTrainingInjuriesRound,
  buildActiveInjuryFromMatchDetail,
  buildActiveInjuryFromTraining,
  computeBetweenRoundsFitnessRecovery,
  computeProTrainingInjuryRisk,
  evaluateProTrainingInjury,
  isEligibleForProTrainingInjury,
} from './injuryEngine';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  startNextSeason,
  TOTAL_SEASON_ROUNDS,
} from './seasonEngine';
import { simulateMatch } from './matchSimulationEngine';
import { createSeededRng } from './playerIdentityEngine';
import { GameState, InjuryFamily, InjuryHistoryEntry, Player } from '../types/game';

function getSampleSenior(state: GameState, clubId = state.userClubId): Player {
  const found = Object.values(state.players).find(
    (p) =>
      p.clubId === clubId &&
      p.squadLevel !== 'youth' &&
      p.careerStatus !== 'retired' &&
      p.position !== 'GOL',
  );
  assert.ok(found, `Expected at least one outfield senior player in club ${clubId}`);
  return found;
}

function makeHistoryEntry(
  overrides: Partial<InjuryHistoryEntry> & { id: string },
): InjuryHistoryEntry {
  return {
    family: 'muscular',
    severity: 'incapacitating',
    bodyArea: 'posterior_coxa',
    label: 'Estiramento no posterior da coxa',
    origin: 'training',
    season: 1,
    round: 4,
    roundsMissed: 2,
    clearedSeason: 1,
    clearedRound: 6,
    ...overrides,
  };
}

test('1. Generates unified professional training injuries with origin="training", family, bodyArea, severity, and history', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 7201 });
  const sample = getSampleSenior(base);
  const stressedPlayer: Player = {
    ...structuredClone(sample),
    fitness: 56,
    activeInjury: null,
    injuryHistory: [],
    physicalProfile: {
      injuryProneness: 85,
      muscleRecovery: 30,
      impactResistance: 32,
      jointStability: 32,
    },
  };

  let generatedCount = 0;
  let generatedWithAbsence = 0;
  const familiesSeen = new Set<InjuryFamily>();

  for (let i = 0; i < 600; i++) {
    const detail = evaluateProTrainingInjury({
      player: stressedPlayer,
      fitness: 56,
      recentMatchMinutes: 90,
      trainingLevel: 1,
      hasFitnessCoach: false,
      season: 1,
      round: 8,
      rng: createSeededRng(`pro_test1_${i}`),
    });
    if (!detail) continue;
    generatedCount++;
    familiesSeen.add(detail.family);
    if (detail.rounds > 0) {
      generatedWithAbsence++;
      const active = buildActiveInjuryFromTraining({
        playerId: stressedPlayer.id,
        family: detail.family,
        bodyArea: detail.bodyArea,
        label: detail.label,
        season: 1,
        round: 8,
        rounds: detail.rounds,
        severity: detail.severity,
        origin: 'training',
        recurrenceOfInjuryId: detail.recurrenceOfInjuryId,
      });
      assert.equal(active.origin, 'training');
      assert.equal(active.family, detail.family);
      assert.equal(active.bodyArea, detail.bodyArea);
      assert.equal(active.severity, detail.severity);
      assert.equal(active.roundsRemaining, detail.rounds);
      assert.equal(active.initialRounds, detail.rounds);
      assert.equal(active.unavailableForMatch, true);
    }
  }

  assert.ok(generatedCount >= 5, `Expected multiple training injuries across 600 trials (got ${generatedCount})`);
  assert.ok(generatedWithAbsence >= 2, 'Expected injuries requiring absence (>0 rounds)');
  assert.ok(familiesSeen.has('muscular'));
  assert.ok(familiesSeen.size >= 2, 'Expected varied injury families in professional training');

  // Verify full round processing creates activeInjury + matching injuryHistory entry
  let state = createNewGameState('flamengo', undefined, { worldSeed: 7202 });
  let foundTrainingEntry: InjuryHistoryEntry | null = null;
  let foundActiveTrainingPlayer: Player | null = null;

  for (let r = 1; r <= 12 && (!foundTrainingEntry || !foundActiveTrainingPlayer); r++) {
    state = advanceProTrainingInjuriesRound(
      { ...state, currentRound: r },
      { round: r },
    );
    for (const p of Object.values(state.players)) {
      if (p.squadLevel === 'youth') continue;
      const entry = (p.injuryHistory ?? []).find(
        (h) => h.origin === 'training' && h.season === state.season && h.round === r,
      );
      if (entry) {
        foundTrainingEntry = entry;
      }
      if (
        p.activeInjury &&
        p.activeInjury.origin === 'training' &&
        p.activeInjury.roundsRemaining > 0 &&
        p.activeInjury.startedRound === r
      ) {
        foundActiveTrainingPlayer = p;
        break;
      }
    }
  }

  assert.ok(foundTrainingEntry, 'Expected at least one professional training history entry');
  assert.equal(foundTrainingEntry!.origin, 'training');
  assert.ok(foundActiveTrainingPlayer, 'Expected at least one active professional training injury');
  const matchingHist = foundActiveTrainingPlayer!.injuryHistory?.find(
    (h) => h.id === foundActiveTrainingPlayer!.activeInjury!.id,
  );
  assert.ok(matchingHist, 'Active training injury must have matching injuryHistory entry');
  assert.equal(matchingHist!.origin, 'training');
  assert.equal(matchingHist!.family, foundActiveTrainingPlayer!.activeInjury!.family);
  assert.equal(matchingHist!.bodyArea, foundActiveTrainingPlayer!.activeInjury!.bodyArea);
  assert.equal(matchingHist!.severity, foundActiveTrainingPlayer!.activeInjury!.severity);
});

test('2. Ineligible players (youth, retired, free agents, invalid club, no active contract) never receive training injuries', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 7203 });
  const sample = getSampleSenior(base);
  const youth = Object.values(base.players).find((p) => p.squadLevel === 'youth' && p.clubId)!;
  const freeAgent: Player = { ...structuredClone(sample), id: 'p_test_free', clubId: null, contractYears: 0 };
  const retired: Player = { ...structuredClone(sample), id: 'p_test_retired', careerStatus: 'retired' };
  const ghostClub: Player = { ...structuredClone(sample), id: 'p_test_ghost', clubId: 'club_does_not_exist' };
  const noContract: Player = { ...structuredClone(sample), id: 'p_test_nocontract', contractYears: 0 };

  assert.equal(isEligibleForProTrainingInjury(sample, base.clubs, 1, 1), true);
  assert.equal(isEligibleForProTrainingInjury(youth, base.clubs, 1, 1), false);
  assert.equal(isEligibleForProTrainingInjury(freeAgent, base.clubs, 1, 1), false);
  assert.equal(isEligibleForProTrainingInjury(retired, base.clubs, 1, 1), false);
  assert.equal(isEligibleForProTrainingInjury(ghostClub, base.clubs, 1, 1), false);
  assert.equal(isEligibleForProTrainingInjury(noContract, base.clubs, 1, 1), false);

  const syntheticPlayers: Record<string, Player> = {
    [youth.id]: { ...structuredClone(youth), fitness: 40, injuryHistory: [] },
    [freeAgent.id]: { ...freeAgent, fitness: 40, injuryHistory: [] },
    [retired.id]: { ...retired, fitness: 40, injuryHistory: [] },
    [ghostClub.id]: { ...ghostClub, fitness: 40, injuryHistory: [] },
    [noContract.id]: { ...noContract, fitness: 40, injuryHistory: [] },
  };

  let state: GameState = { ...base, players: syntheticPlayers };
  for (let r = 1; r <= 30; r++) {
    state = advanceProTrainingInjuriesRound({ ...state, currentRound: r }, { round: r });
  }

  for (const p of Object.values(state.players)) {
    assert.equal(p.activeInjury ?? null, null, `Ineligible player ${p.id} must not be injured`);
    assert.equal(
      (p.injuryHistory ?? []).filter((h) => h.origin === 'training').length,
      0,
      `Ineligible player ${p.id} must have zero training history entries`,
    );
  }
});

test('3. Players with an active injury (or same-round match injury) never receive a new training injury', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 7204 });
  const sample = getSampleSenior(base);

  const activeInj = buildActiveInjuryFromTraining({
    playerId: sample.id,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    label: 'Estiramento no posterior da coxa',
    season: 1,
    round: 3,
    rounds: 4,
    origin: 'training',
  });
  const activePlayer: Player = {
    ...structuredClone(sample),
    fitness: 45,
    activeInjury: activeInj,
    injuryHistory: [
      makeHistoryEntry({
        id: activeInj.id,
        season: 1,
        round: 3,
        roundsMissed: 4,
        clearedSeason: undefined,
        clearedRound: undefined,
      }),
    ],
  };

  // Fresh same-round monitoring match injury with 0 rounds remaining must also be respected
  const sameRoundMatchPlayer: Player = {
    ...structuredClone(sample),
    id: 'p_same_round_match',
    fitness: 50,
    activeInjury: buildActiveInjuryFromMatchDetail(
      {
        family: 'contusion',
        severity: 'monitoring',
        bodyArea: 'tornozelo',
        label: 'Contusão leve no tornozelo',
        rounds: 0,
        forcedExit: false,
      },
      'p_same_round_match',
      'fx_test_1',
      1,
      5,
    ),
    injuryHistory: [],
  };

  assert.equal(isEligibleForProTrainingInjury(activePlayer, base.clubs, 1, 5), false);
  assert.equal(isEligibleForProTrainingInjury(sameRoundMatchPlayer, base.clubs, 1, 5), false);

  let state: GameState = {
    ...base,
    players: {
      [activePlayer.id]: activePlayer,
      [sameRoundMatchPlayer.id]: sameRoundMatchPlayer,
    },
  };

  state = advanceProTrainingInjuriesRound({ ...state, currentRound: 5 }, { round: 5 });

  assert.deepEqual(state.players[activePlayer.id].activeInjury, activeInj);
  assert.equal(state.players[activePlayer.id].injuryHistory?.length, 1);
  assert.equal(state.players[sameRoundMatchPlayer.id].activeInjury?.origin, 'match');
  assert.equal(state.players[sameRoundMatchPlayer.id].injuryHistory?.length, 0);
});

test('4. Individual injuryProneness strongly influences training injury risk and frequency', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 7205 });
  const sample = getSampleSenior(base);

  const highProne: Player = {
    ...structuredClone(sample),
    injuryHistory: [],
    physicalProfile: { injuryProneness: 85, muscleRecovery: 55, impactResistance: 55, jointStability: 55 },
  };
  const lowProne: Player = {
    ...structuredClone(sample),
    injuryHistory: [],
    physicalProfile: { injuryProneness: 18, muscleRecovery: 55, impactResistance: 55, jointStability: 55 },
  };

  const highRisk = computeProTrainingInjuryRisk({
    player: highProne,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    fitness: 78,
    recentMatchMinutes: 90,
    trainingLevel: 3,
    hasFitnessCoach: false,
    season: 1,
    round: 10,
  });
  const lowRisk = computeProTrainingInjuryRisk({
    player: lowProne,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    fitness: 78,
    recentMatchMinutes: 90,
    trainingLevel: 3,
    hasFitnessCoach: false,
    season: 1,
    round: 10,
  });

  assert.ok(highRisk.probability > lowRisk.probability * 1.9);

  let highHits = 0;
  let lowHits = 0;
  for (let i = 0; i < 4000; i++) {
    if (
      evaluateProTrainingInjury({
        player: highProne,
        fitness: 72,
        recentMatchMinutes: 90,
        trainingLevel: 2,
        hasFitnessCoach: false,
        season: 1,
        round: 10,
        rng: createSeededRng(`pro_test4_${i}`),
      })
    ) {
      highHits++;
    }
    if (
      evaluateProTrainingInjury({
        player: lowProne,
        fitness: 72,
        recentMatchMinutes: 90,
        trainingLevel: 2,
        hasFitnessCoach: false,
        season: 1,
        round: 10,
        rng: createSeededRng(`pro_test4_${i}`),
      })
    ) {
      lowHits++;
    }
  }

  assert.ok(
    highHits > lowHits * 1.6,
    `Expected high proneness hits (${highHits}) >> low proneness hits (${lowHits})`,
  );
});

test('5. Family-specific physical attributes (muscleRecovery, impactResistance, jointStability), facilities, coach, and weekly exposure (not season minutes) affect risk', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 7206 });
  const sample = getSampleSenior(base);
  const club = base.clubs[base.userClubId];

  const makePlayer = (
    profile: NonNullable<Player['physicalProfile']>,
    seasonMinutes = 0,
  ): Player => ({
    ...structuredClone(sample),
    injuryHistory: [],
    physicalProfile: profile,
    seasonStats: { ...sample.seasonStats, minutes: seasonMinutes },
  });

  // muscular -> muscleRecovery
  const lowRec = computeProTrainingInjuryRisk({
    player: makePlayer({ injuryProneness: 45, muscleRecovery: 28, impactResistance: 60, jointStability: 60 }),
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    fitness: 82,
    recentMatchMinutes: 90,
    trainingLevel: 3,
    hasFitnessCoach: false,
    season: 1,
    round: 8,
  });
  const highRec = computeProTrainingInjuryRisk({
    player: makePlayer({ injuryProneness: 45, muscleRecovery: 92, impactResistance: 60, jointStability: 60 }),
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    fitness: 82,
    recentMatchMinutes: 90,
    trainingLevel: 3,
    hasFitnessCoach: false,
    season: 1,
    round: 8,
  });
  assert.ok(lowRec.familyAttributeFactor > highRec.familyAttributeFactor);
  assert.ok(lowRec.probability > highRec.probability * 1.4);

  // contusion -> impactResistance
  const lowImpact = computeProTrainingInjuryRisk({
    player: makePlayer({ injuryProneness: 45, muscleRecovery: 60, impactResistance: 25, jointStability: 60 }),
    family: 'contusion',
    bodyArea: 'tornozelo',
    fitness: 82,
    recentMatchMinutes: 90,
    trainingLevel: 3,
    hasFitnessCoach: false,
    season: 1,
    round: 8,
  });
  const highImpact = computeProTrainingInjuryRisk({
    player: makePlayer({ injuryProneness: 45, muscleRecovery: 60, impactResistance: 92, jointStability: 60 }),
    family: 'contusion',
    bodyArea: 'tornozelo',
    fitness: 82,
    recentMatchMinutes: 90,
    trainingLevel: 3,
    hasFitnessCoach: false,
    season: 1,
    round: 8,
  });
  assert.ok(lowImpact.familyAttributeFactor > highImpact.familyAttributeFactor);
  assert.ok(lowImpact.probability > highImpact.probability * 1.6);

  // ligament_joint -> jointStability
  const lowJoint = computeProTrainingInjuryRisk({
    player: makePlayer({ injuryProneness: 45, muscleRecovery: 60, impactResistance: 60, jointStability: 25 }),
    family: 'ligament_joint',
    bodyArea: 'joelho',
    fitness: 82,
    recentMatchMinutes: 90,
    trainingLevel: 3,
    hasFitnessCoach: false,
    season: 1,
    round: 8,
  });
  const highJoint = computeProTrainingInjuryRisk({
    player: makePlayer({ injuryProneness: 45, muscleRecovery: 60, impactResistance: 60, jointStability: 92 }),
    family: 'ligament_joint',
    bodyArea: 'joelho',
    fitness: 82,
    recentMatchMinutes: 90,
    trainingLevel: 3,
    hasFitnessCoach: false,
    season: 1,
    round: 8,
  });
  assert.ok(lowJoint.familyAttributeFactor > highJoint.familyAttributeFactor);
  assert.ok(lowJoint.probability > highJoint.probability * 1.6);

  // Cumulative season minutes must NOT be confused with weekly round exposure
  const restedZeroSeason = computeProTrainingInjuryRisk({
    player: makePlayer({ injuryProneness: 45, muscleRecovery: 60, impactResistance: 60, jointStability: 60 }, 0),
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    fitness: 88,
    recentMatchMinutes: 0,
    trainingLevel: 3,
    hasFitnessCoach: false,
    season: 1,
    round: 25,
  });
  const restedHighSeason = computeProTrainingInjuryRisk({
    player: makePlayer({ injuryProneness: 45, muscleRecovery: 60, impactResistance: 60, jointStability: 60 }, 2200),
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    fitness: 88,
    recentMatchMinutes: 0,
    trainingLevel: 3,
    hasFitnessCoach: false,
    season: 1,
    round: 25,
  });
  assert.equal(restedZeroSeason.probability, restedHighSeason.probability);

  // Higher current-round minutes increase risk gently
  const fullMatch = computeProTrainingInjuryRisk({
    player: makePlayer({ injuryProneness: 45, muscleRecovery: 60, impactResistance: 60, jointStability: 60 }, 0),
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    fitness: 88,
    recentMatchMinutes: 90,
    trainingLevel: 3,
    hasFitnessCoach: false,
    season: 1,
    round: 25,
  });
  assert.ok(fullMatch.probability > restedZeroSeason.probability);
  assert.ok(fullMatch.exposureFactor / restedZeroSeason.exposureFactor < 2.0);

  // Training infrastructure & fitness coach reduce risk
  const poorInfra = computeProTrainingInjuryRisk({
    player: makePlayer({ injuryProneness: 45, muscleRecovery: 60, impactResistance: 60, jointStability: 60 }),
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    fitness: 82,
    recentMatchMinutes: 90,
    trainingLevel: 1,
    hasFitnessCoach: false,
    season: 1,
    round: 8,
  });
  const eliteInfraWithCoach = computeProTrainingInjuryRisk({
    player: makePlayer({ injuryProneness: 45, muscleRecovery: 60, impactResistance: 60, jointStability: 60 }),
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    fitness: 82,
    recentMatchMinutes: 90,
    trainingLevel: 5,
    hasFitnessCoach: true,
    season: 1,
    round: 8,
  });
  assert.ok(eliteInfraWithCoach.probability < poorInfra.probability);

  // Confirm good muscleRecovery also increases between-rounds recovery (indirect protection)
  assert.ok(
    computeBetweenRoundsFitnessRecovery({
      player: makePlayer({ injuryProneness: 45, muscleRecovery: 92, impactResistance: 60, jointStability: 60 }),
      club,
      hasFitnessCoach: false,
      healthParkLevel: 0,
      isUserClub: false,
    }) >
      computeBetweenRoundsFitnessRecovery({
        player: makePlayer({ injuryProneness: 45, muscleRecovery: 28, impactResistance: 60, jointStability: 60 }),
        club,
        hasFitnessCoach: false,
        healthParkLevel: 0,
        isUserClub: false,
      }),
  );
});

test('6. Injury history and recurrence multiplier raise risk and mark recurrence on training injuries', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 7207 });
  const sample = getSampleSenior(base);

  const cleanPlayer: Player = {
    ...structuredClone(sample),
    injuryHistory: [],
    physicalProfile: { injuryProneness: 50, muscleRecovery: 55, impactResistance: 55, jointStability: 55 },
  };
  const recurrentPlayer: Player = {
    ...structuredClone(cleanPlayer),
    injuryHistory: [
      makeHistoryEntry({
        id: 'inj_prev_ham_1',
        family: 'muscular',
        bodyArea: 'posterior_coxa',
        severity: 'long_term',
        season: 1,
        round: 2,
        roundsMissed: 6,
        clearedSeason: 1,
        clearedRound: 8,
      }),
    ],
  };

  const cleanRisk = computeProTrainingInjuryRisk({
    player: cleanPlayer,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    fitness: 76,
    recentMatchMinutes: 90,
    trainingLevel: 3,
    hasFitnessCoach: false,
    season: 1,
    round: 9,
  });
  const recurrentRisk = computeProTrainingInjuryRisk({
    player: recurrentPlayer,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    fitness: 76,
    recentMatchMinutes: 90,
    trainingLevel: 3,
    hasFitnessCoach: false,
    season: 1,
    round: 9,
  });

  assert.equal(cleanRisk.recurrenceMultiplier, 1.0);
  assert.ok(recurrentRisk.recurrenceMultiplier > 1.5);
  assert.equal(recurrentRisk.matchedInjuryId, 'inj_prev_ham_1');
  assert.ok(recurrentRisk.probability > cleanRisk.probability * 1.5);

  // Verify evaluator stamps isRecurrence / recurrenceOfInjuryId when hitting same area within window
  let sawRecurrence = false;
  for (let i = 0; i < 2000 && !sawRecurrence; i++) {
    const detail = evaluateProTrainingInjury({
      player: recurrentPlayer,
      fitness: 68,
      recentMatchMinutes: 90,
      trainingLevel: 2,
      hasFitnessCoach: false,
      season: 1,
      round: 9,
      rng: createSeededRng(`pro_test6_${i}`),
    });
    if (detail?.family === 'muscular' && detail.bodyArea === 'posterior_coxa') {
      assert.equal(detail.isRecurrence, true);
      assert.equal(detail.recurrenceOfInjuryId, 'inj_prev_ham_1');
      sawRecurrence = true;
    }
  }
  assert.ok(sawRecurrence, 'Expected at least one muscular posterior_coxa recurrence hit');
});

test('7. Same round is never processed twice (strict idempotency and no duplicate history entries)', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 7208 });
  const afterRound1 = advanceProTrainingInjuriesRound({ ...base, currentRound: 1 }, { round: 1 });
  assert.equal(afterRound1.lastProTrainingInjurySeason, 1);
  assert.equal(afterRound1.lastProTrainingInjuryRound, 1);

  const afterDuplicateCall = advanceProTrainingInjuriesRound(afterRound1, { round: 1 });
  assert.equal(afterDuplicateCall, afterRound1, 'Re-running the same round must return the identical state');

  // Verify zero duplicate IDs across all players after full round call + repeat
  const afterFull = advanceRoundAndSimulateOthers(base);
  const completedRound = base.currentRound;
  const afterFullRepeat = advanceProTrainingInjuriesRound(afterFull, { round: completedRound });
  assert.equal(afterFullRepeat, afterFull);

  for (const p of Object.values(afterFull.players)) {
    const ids = (p.injuryHistory ?? []).map((h) => h.id);
    assert.equal(ids.length, new Set(ids).size, `Duplicate injury history IDs detected for ${p.id}`);
  }
});

test('8. Both user club and AI club senior players are processed by the professional training injury cycle', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 7209 });
  let userClubTrainingInj = 0;
  let aiClubTrainingInj = 0;

  for (let r = 1; r <= TOTAL_SEASON_ROUNDS; r++) {
    state = advanceRoundAndSimulateOthers(state);
  }

  for (const p of Object.values(state.players)) {
    if (p.squadLevel === 'youth' || !p.clubId) continue;
    const count = (p.injuryHistory ?? []).filter(
      (h) => h.origin === 'training' && h.season === 1,
    ).length;
    if (count === 0) continue;
    if (p.clubId === state.userClubId) userClubTrainingInj += count;
    else aiClubTrainingInj += count;
  }

  assert.ok(aiClubTrainingInj > 0, `Expected AI club seniors to sustain training injuries (got ${aiClubTrainingInj})`);

  // Also test user club explicitly over multiple seeds to ensure user club is processed identically
  if (userClubTrainingInj === 0) {
    let userFound = 0;
    for (const seed of [7210, 7211, 7212, 7213]) {
      let s = createNewGameState('flamengo', undefined, { worldSeed: seed });
      for (let r = 1; r <= 12; r++) {
        s = advanceProTrainingInjuriesRound({ ...s, currentRound: r }, { round: r });
      }
      userFound += Object.values(s.players)
        .filter((p) => p.clubId === s.userClubId && p.squadLevel !== 'youth')
        .reduce(
          (acc, p) =>
            acc + (p.injuryHistory ?? []).filter((h) => h.origin === 'training' && h.season === 1).length,
          0,
        );
      if (userFound > 0) break;
    }
    assert.ok(userFound > 0, 'Expected user club seniors to sustain training injuries');
  }

  // Season rollover resets round guard cleanly so season 2 processes from round 1
  const season2 = startNextSeason(state);
  assert.equal(season2.lastProTrainingInjurySeason, season2.season);
  assert.equal(season2.lastProTrainingInjuryRound, 0);
});

test('9. Official match simulation results and RNG sequence are completely unaffected', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 7215 });
  const fx = state.fixtures.find((f) => f.round === 1 && !f.played)!;
  assert.ok(fx);

  const simBefore = simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: state.worldSeed,
  });

  // Running professional training injuries must never affect simulateMatch for the same match inputs
  const afterTraining = advanceProTrainingInjuriesRound({ ...state, currentRound: 1 }, { round: 1 });
  const simCheckDirect = simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: state.worldSeed,
  });
  assert.deepEqual(simCheckDirect, simBefore);

  // Within advanceRoundAndSimulateOthers, fixtures for round 1 are simulated BEFORE training injuries run
  const afterFullRound = advanceRoundAndSimulateOthers(state);
  const playedFx = afterFullRound.fixtures.find((f) => f.id === fx.id)!;
  assert.equal(playedFx.played, true);
  assert.equal(playedFx.homeGoals, simBefore.homeGoals);
  assert.equal(playedFx.awayGoals, simBefore.awayGoals);
  assert.equal(afterTraining.lastProTrainingInjuryRound, 1);
});

test('10. Newly generated professional training injuries never receive recovery in the same cycle', () => {
  // Search deterministically for a (worldSeed, round) where a training injury with roundsRemaining > 0 occurs
  let verified = false;
  for (let seed = 7300; seed < 7320 && !verified; seed++) {
    let s = createNewGameState('flamengo', undefined, { worldSeed: seed });
    const round = s.currentRound;
    // Lower fitness of a batch of players to trigger a fast deterministic training injury on round 1
    const playersCopy = { ...s.players };
    const candidates = Object.values(playersCopy)
      .filter((p) => p.squadLevel !== 'youth' && p.careerStatus !== 'retired' && p.clubId && s.clubs[p.clubId])
      .slice(0, 60);
    for (const c of candidates) {
      playersCopy[c.id] = {
        ...c,
        fitness: 52,
        activeInjury: null,
        injuryHistory: [],
        physicalProfile: {
          injuryProneness: 85,
          muscleRecovery: 30,
          impactResistance: 30,
          jointStability: 30,
        },
      };
    }
    s = { ...s, players: playersCopy };

    const afterR1 = advanceRoundAndSimulateOthers(s);
    const freshTrainingInjured = Object.values(afterR1.players).filter(
      (p) =>
        p.squadLevel !== 'youth' &&
        p.activeInjury &&
        p.activeInjury.origin === 'training' &&
        p.activeInjury.startedSeason === s.season &&
        p.activeInjury.startedRound === round &&
        p.activeInjury.initialRounds > 0,
    );

    if (freshTrainingInjured.length > 0) {
      for (const p of freshTrainingInjured) {
        assert.equal(
          p.activeInjury!.roundsRemaining,
          p.activeInjury!.initialRounds,
          `Fresh training injury for ${p.id} must NOT decrement in the same cycle it was created`,
        );
      }

      // Now advance ONE more round and verify clinical recovery ticks on the NEXT cycle.
      // Because candidates have recovery attributes = 30 (< 60), Priority 4 may bank fractional
      // recoveryProgress (< 1.0) instead of decrementing a full integer round on the first tick.
      const tracked = freshTrainingInjured[0];
      const afterR2 = advanceRoundAndSimulateOthers(afterR1);
      const afterTracked = afterR2.players[tracked.id];
      const prevRounds = tracked.activeInjury!.roundsRemaining;
      const prevProg = tracked.activeInjury!.recoveryProgress ?? 0;
      if (afterTracked.activeInjury == null) {
        assert.ok(prevRounds <= 1, 'Injury should only clear when remaining rounds <= 1');
      } else {
        const progressed =
          afterTracked.activeInjury.roundsRemaining < prevRounds ||
          (afterTracked.activeInjury.recoveryProgress ?? 0) > prevProg;
        assert.equal(
          progressed,
          true,
          `Expected clinical recovery to advance on next cycle for ${tracked.id}`,
        );
      }
      verified = true;
    }
  }

  assert.ok(verified, 'Expected to find and verify a freshly generated professional training injury');
});

test('Diagnostic check: independent RNG stream yields identical result regardless of other players', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 7400 });
  const sample = getSampleSenior(base);
  const rngA = createSeededRng(`pro_train_inj_7400_s1_r5_${sample.id}`);
  const rngB = createSeededRng(`pro_train_inj_7400_s1_r5_${sample.id}`);
  assert.equal(rngA(), rngB());
  assert.equal(rngA(), rngB());
});
