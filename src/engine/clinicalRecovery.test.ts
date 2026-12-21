import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ActivePlayerInjury,
  GameState,
  InjuryFamily,
  InjuryHistoryEntry,
  Player,
  PlayerPhysicalProfile,
} from '../types/game';
import { createNewGameState, advanceRoundAndSimulateOthers } from './seasonEngine';
import {
  advancePlayerInjuryRecovery,
  applyClinicalRecoveryBonus,
  buildActiveInjuryFromTraining,
  computeBetweenRoundsFitnessRecovery,
  computeClinicalMinimumRounds,
  computeClinicalRecoveryRate,
  getRecoveryAttributeForFamily,
} from './injuryEngine';
import { getClubYouthPlayers } from './youthAcademyEngine';
import { advanceYouthDevelopmentRound } from './youthDevelopmentEngine';

function withProfile(player: Player, overrides: Partial<PlayerPhysicalProfile>): Player {
  return {
    ...player,
    physicalProfile: {
      injuryProneness: 50,
      muscleRecovery: 60,
      impactResistance: 60,
      jointStability: 60,
      ...overrides,
    },
  };
}

function makeInjury(params: {
  id?: string;
  family: InjuryFamily;
  season?: number;
  round?: number;
  initialRounds: number;
  roundsRemaining?: number;
  recoveryProgress?: number;
  omitRecoveryProgress?: boolean;
}): ActivePlayerInjury {
  const injury: ActivePlayerInjury = {
    id: params.id ?? `inj_test_${params.family}`,
    family: params.family,
    severity: params.initialRounds >= 8 ? 'long_term' : 'incapacitating',
    bodyArea:
      params.family === 'muscular'
        ? 'posterior_coxa'
        : params.family === 'contusion'
          ? 'tornozelo'
          : 'joelho',
    label: `Lesão teste (${params.family})`,
    origin: 'training',
    startedSeason: params.season ?? 1,
    startedRound: params.round ?? 1,
    initialRounds: params.initialRounds,
    roundsRemaining: params.roundsRemaining ?? params.initialRounds,
    unavailableForMatch: true,
    aggravationRisk: 0.65,
  };
  if (!params.omitRecoveryProgress) {
    injury.recoveryProgress = params.recoveryProgress ?? 0;
  }
  return injury;
}

function makeHistory(injury: ActivePlayerInjury): InjuryHistoryEntry[] {
  return [
    {
      id: injury.id,
      family: injury.family,
      severity: injury.severity,
      bodyArea: injury.bodyArea,
      label: injury.label,
      origin: injury.origin,
      season: injury.startedSeason,
      round: injury.startedRound,
      roundsMissed: injury.initialRounds,
    },
  ];
}

function getSampleSenior(state: GameState): Player {
  const club = state.clubs[state.userClubId];
  const seniorId = club.tactics.starterIds[0];
  const senior = state.players[seniorId];
  assert.ok(senior);
  return structuredClone(senior);
}

test('1 & 2. Low vs high physical attribute yields expected clinical recovery rate and speed', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 4040 });
  const base = getSampleSenior(state);

  const lowAttr = withProfile(base, { muscleRecovery: 25, injuryProneness: 90 });
  const neutralAttr = withProfile(base, { muscleRecovery: 60, injuryProneness: 10 });
  const highAttr = withProfile(base, { muscleRecovery: 95, injuryProneness: 90 });

  assert.equal(computeClinicalRecoveryRate(lowAttr, 'muscular', 2, false), 0.8775);
  assert.equal(computeClinicalRecoveryRate(neutralAttr, 'muscular', 2, false), 1.0);
  assert.equal(computeClinicalRecoveryRate(highAttr, 'muscular', 2, false), 1.1225);

  // ensurePlayerPhysicalProfile clamps attributes to [25, 95], so values outside stay bounded
  const extremeLow = withProfile(base, { muscleRecovery: 0 });
  const extremeHigh = withProfile(base, { muscleRecovery: 100 });
  assert.equal(computeClinicalRecoveryRate(extremeLow, 'muscular', 2, false), 0.8775);
  assert.equal(computeClinicalRecoveryRate(extremeHigh, 'muscular', 2, false), 1.1225);

  // injuryProneness MUST NOT influence clinical recovery speed
  const proneLow = withProfile(base, { muscleRecovery: 60, injuryProneness: 5 });
  const proneHigh = withProfile(base, { muscleRecovery: 60, injuryProneness: 98 });
  assert.equal(
    computeClinicalRecoveryRate(proneLow, 'muscular', 3, false),
    computeClinicalRecoveryRate(proneHigh, 'muscular', 3, false),
  );
});

test('3. Each injury family uses exclusively its corresponding physical attribute', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 4041 });
  const base = getSampleSenior(state);

  assert.equal(getRecoveryAttributeForFamily('muscular'), 'muscleRecovery');
  assert.equal(getRecoveryAttributeForFamily('contusion'), 'impactResistance');
  assert.equal(getRecoveryAttributeForFamily('ligament_joint'), 'jointStability');

  const specialist = withProfile(base, {
    muscleRecovery: 90,
    impactResistance: 60,
    jointStability: 30,
    injuryProneness: 95,
  });

  const muscularRate = computeClinicalRecoveryRate(specialist, 'muscular', 2, false);
  const contusionRate = computeClinicalRecoveryRate(specialist, 'contusion', 2, false);
  const ligamentRate = computeClinicalRecoveryRate(specialist, 'ligament_joint', 2, false);

  assert.ok(muscularRate > contusionRate);
  assert.ok(contusionRate > ligamentRate);
  assert.equal(muscularRate, 1.105);
  assert.equal(contusionRate, 1.0);
  assert.equal(ligamentRate, 0.895);
});

test('4 & 5. Preparador Físico (+0.04) and plateau-free training infrastructure (1..5) apply and clamp to [0.78, 1.28]', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 4042 });
  const base = getSampleSenior(state);
  const mid = withProfile(base, { impactResistance: 60 });

  assert.equal(computeClinicalRecoveryRate(mid, 'contusion', 1, false), 0.97);
  assert.equal(computeClinicalRecoveryRate(mid, 'contusion', 2, false), 1.0);
  assert.equal(computeClinicalRecoveryRate(mid, 'contusion', 3, false), 1.015);
  assert.equal(computeClinicalRecoveryRate(mid, 'contusion', 4, false), 1.03);
  assert.equal(computeClinicalRecoveryRate(mid, 'contusion', 5, false), 1.045);
  assert.equal(computeClinicalRecoveryRate(mid, 'contusion', 2, true), 1.04);
  assert.equal(computeClinicalRecoveryRate(mid, 'contusion', 5, true), 1.085);
  assert.equal(computeClinicalRecoveryRate(mid, 'contusion', 1, true), 1.01);

  // Lower bound clamp: 0.80 - 0.03 = 0.77 -> clamped to 0.78
  const veryLow = withProfile(base, { impactResistance: 0 });
  assert.equal(computeClinicalRecoveryRate(veryLow, 'contusion', 1, false), 0.78);

  // Upper bound clamp: bounded safely <= 1.28
  const veryHigh = withProfile(base, { impactResistance: 100 });
  assert.ok(computeClinicalRecoveryRate(veryHigh, 'contusion', 5, true) <= 1.28);
});

test('6 & 7. Fractional recoveryProgress accumulates accurately and converts integer part to round decrements', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 4043 });
  const base = getSampleSenior(state);

  // muscleRecovery = 25, training 2, no coach => rate = 0.8775
  const slow = withProfile(base, { muscleRecovery: 25 });
  const inj = makeInjury({ family: 'muscular', season: 1, round: 1, initialRounds: 6 });
  let current: Player = { ...slow, activeInjury: inj, injuryHistory: makeHistory(inj) };

  // Round 2: 0 + 0.8775 = 0.8775 -> decrement 0, bank 0.8775, roundsRemaining 6
  const r1 = advancePlayerInjuryRecovery(current, 1, 2, 2, false);
  assert.equal(r1.recovered, false);
  assert.equal(r1.activeInjury?.roundsRemaining, 6);
  assert.equal(r1.activeInjury?.recoveryProgress, 0.8775);

  // Round 3: 0.8775 + 0.8775 = 1.755 -> decrement 1, bank 0.755, roundsRemaining 5
  current = { ...current, activeInjury: r1.activeInjury, injuryHistory: r1.injuryHistory };
  const r2 = advancePlayerInjuryRecovery(current, 1, 3, 2, false);
  assert.equal(r2.recovered, false);
  assert.equal(r2.activeInjury?.roundsRemaining, 5);
  assert.equal(r2.activeInjury?.recoveryProgress, 0.755);

  // Fast player: muscleRecovery = 90, training 4, coach => rate = 1.175
  const fast = withProfile(base, { muscleRecovery: 90 });
  const fastInj = makeInjury({ family: 'muscular', season: 1, round: 1, initialRounds: 10 });
  let fastCur: Player = { ...fast, activeInjury: fastInj, injuryHistory: makeHistory(fastInj) };

  // Accumulate 6 rounds: 6 * 1.175 = 7.05 => rounds 1..5 reduce 1 each, round 6 reduces 2 (total 7)
  let sawDoubleDecrement = false;
  for (let step = 1; step <= 6; step++) {
    const prevRounds = fastCur.activeInjury!.roundsRemaining;
    const res = advancePlayerInjuryRecovery(fastCur, 1, 1 + step, 4, true);
    if (res.activeInjury && prevRounds - res.activeInjury.roundsRemaining === 2) {
      sawDoubleDecrement = true;
    }
    fastCur = { ...fastCur, activeInjury: res.activeInjury, injuryHistory: res.injuryHistory };
  }
  assert.equal(sawDoubleDecrement, true, 'High recoveryProgress bank should produce a 2-unit step');
  assert.equal(fastCur.activeInjury?.roundsRemaining, 3);
  assert.equal(fastCur.activeInjury?.recoveryProgress, 0.05);
});

test('8. Single-round reduction is strictly capped at 2 units', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 4044 });
  const base = withProfile(getSampleSenior(state), { jointStability: 95 });
  const inj = makeInjury({
    family: 'ligament_joint',
    season: 1,
    round: 1,
    initialRounds: 10,
    roundsRemaining: 10,
    recoveryProgress: 2.9,
  });
  const player: Player = { ...base, activeInjury: inj, injuryHistory: makeHistory(inj) };

  const res = advancePlayerInjuryRecovery(player, 1, 2, 5, true, { bonusProgress: 2 });
  assert.equal(res.recovered, false);
  assert.equal(res.activeInjury?.roundsRemaining, 8, 'Reduction must never exceed 2 units per round');
});

test('9. Clinical minimum (~80% of initialRounds) prevents premature clearance', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 4045 });
  const base = withProfile(getSampleSenior(state), { muscleRecovery: 100 });
  assert.equal(computeClinicalMinimumRounds(10), 8);
  assert.equal(computeClinicalMinimumRounds(5), 4);
  assert.equal(computeClinicalMinimumRounds(2), 2);

  // Injury started S1 R1, initialRounds = 10 -> cannot clear before S1 R9 (elapsed = 8)
  const inj = makeInjury({
    family: 'muscular',
    season: 1,
    round: 1,
    initialRounds: 10,
    roundsRemaining: 1,
    recoveryProgress: 0.9,
  });
  const player: Player = { ...base, activeInjury: inj, injuryHistory: makeHistory(inj) };

  // Elapsed = 5 < 8 -> MUST stay injured with roundsRemaining = 1
  const tooEarly = advancePlayerInjuryRecovery(player, 1, 6, 5, true);
  assert.equal(tooEarly.recovered, false);
  assert.equal(tooEarly.activeInjury?.roundsRemaining, 1);
  assert.ok((tooEarly.activeInjury?.recoveryProgress ?? 0) < 1);

  // Elapsed = 8 >= 8 -> MUST clear cleanly and stamp injuryHistory
  const eligible = advancePlayerInjuryRecovery(
    { ...player, activeInjury: tooEarly.activeInjury, injuryHistory: tooEarly.injuryHistory },
    1,
    9,
    5,
    true,
  );
  assert.equal(eligible.recovered, true);
  assert.equal(eligible.activeInjury, null);
  assert.equal(eligible.injuryHistory[0].clearedSeason, 1);
  assert.equal(eligible.injuryHistory[0].clearedRound, 9);
});

test('10 & 11. recoveryProgress persists across rounds/JSON serialization and handles legacy saves without it', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 4046 });
  const base = withProfile(getSampleSenior(state), { impactResistance: 30 });

  // Legacy injury with undefined recoveryProgress
  const legacyInj = makeInjury({
    family: 'contusion',
    season: 1,
    round: 1,
    initialRounds: 5,
    omitRecoveryProgress: true,
  });
  assert.equal(legacyInj.recoveryProgress, undefined);

  const player: Player = { ...base, activeInjury: legacyInj, injuryHistory: makeHistory(legacyInj) };
  const afterRound = advancePlayerInjuryRecovery(player, 1, 2, 2, false);
  assert.ok(afterRound.activeInjury);
  assert.equal(afterRound.activeInjury!.recoveryProgress, 0.895);

  // Round-trip via JSON (simulating save/load)
  const serialized = JSON.parse(JSON.stringify(afterRound.activeInjury)) as ActivePlayerInjury;
  assert.equal(serialized.recoveryProgress, 0.895);

  const afterReload = advancePlayerInjuryRecovery(
    { ...player, activeInjury: serialized, injuryHistory: afterRound.injuryHistory },
    1,
    3,
    2,
    false,
  );
  assert.equal(afterReload.activeInjury?.roundsRemaining, 4);
  assert.equal(afterReload.activeInjury?.recoveryProgress, 0.79);
});

test('12, 13 & 14. Pro and youth recover on their separate cycles with no double-decrement', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 4047 });
  const clubId = state.userClubId;
  const club = state.clubs[clubId];
  const proId = club.tactics.benchIds[0] ?? club.tactics.starterIds[0];
  const pro = state.players[proId];
  const youth = getClubYouthPlayers(state.players, clubId).find((p) => p.age >= 15)!;
  assert.ok(pro && youth);

  // Normalize both profiles to 60 and ensure training facility level 2, no coach
  const proInj = makeInjury({
    id: 'inj_pro_4047',
    family: 'muscular',
    season: state.season,
    round: state.currentRound,
    initialRounds: 6,
  });
  const youthInj = buildActiveInjuryFromTraining({
    playerId: youth.id,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    label: 'Estiramento muscular',
    season: state.season,
    round: state.currentRound,
    rounds: 6,
  });

  state = {
    ...state,
    owner: {
      ...state.owner,
      staff: state.owner.staff.filter((s) => s.role !== 'Preparador Físico'),
    },
    clubs: {
      ...state.clubs,
      [clubId]: {
        ...club,
        facilities: { ...club.facilities, training: 2 },
        tactics: {
          ...club.tactics,
          starterIds: club.tactics.starterIds.filter((id) => id !== proId),
          benchIds: club.tactics.benchIds.filter((id) => id !== proId),
        },
      },
    },
    players: {
      ...state.players,
      [proId]: {
        ...withProfile(pro, { muscleRecovery: 60 }),
        activeInjury: proInj,
        injuryHistory: makeHistory(proInj),
      },
      [youth.id]: {
        ...withProfile(youth, { muscleRecovery: 60 }),
        activeInjury: youthInj,
        injuryHistory: makeHistory(youthInj),
        youthDevelopment: {
          ...youth.youthDevelopment!,
          activeSpecialProgram: null,
        },
      },
    },
  };

  // Full round tick: BOTH pro and youth must decrement EXACTLY ONCE (6 -> 5)
  const next = advanceRoundAndSimulateOthers(state);
  assert.equal(next.players[proId].activeInjury?.roundsRemaining, 5);
  assert.equal(next.players[youth.id].activeInjury?.roundsRemaining, 5);

  // Confirm fitness recovery remains independent from clinical recovery
  const fitHigh = computeBetweenRoundsFitnessRecovery({
    player: withProfile(pro, { muscleRecovery: 90 }),
    club: state.clubs[clubId],
    hasFitnessCoach: false,
    healthParkLevel: 0,
    isUserClub: true,
  });
  const fitLow = computeBetweenRoundsFitnessRecovery({
    player: withProfile(pro, { muscleRecovery: 30 }),
    club: state.clubs[clubId],
    hasFitnessCoach: false,
    healthParkLevel: 0,
    isUserClub: true,
  });
  assert.ok(fitHigh > fitLow);
});

test('15. Youth recuperacao_prevencao bonus respects fractional bank, 2-unit cap, and 80% clinical minimum', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 4048 });
  const clubId = state.userClubId;
  const youth = getClubYouthPlayers(state.players, clubId).find((p) => p.age >= 15)!;
  assert.ok(youth);

  // Test completion bonus directly through applyClinicalRecoveryBonus:
  // Even with bonus=5, cannot exceed 2-unit cap and cannot clear before 80% clinical floor
  const shortInj = makeInjury({
    id: 'inj_youth_short',
    family: 'muscular',
    season: state.season,
    round: state.currentRound,
    initialRounds: 5,
    roundsRemaining: 2,
    recoveryProgress: 0.2,
  });
  const youthWithShort: Player = {
    ...withProfile(youth, { muscleRecovery: 80 }),
    activeInjury: shortInj,
    injuryHistory: makeHistory(shortInj),
  };

  // Elapsed = 1 < ceil(5 * 0.8) = 4 -> MUST NOT clear prematurely
  const blocked = applyClinicalRecoveryBonus(youthWithShort, state.season, state.currentRound + 1, 5, {
    maxDecrement: 2,
  });
  assert.equal(blocked.recovered, false);
  assert.equal(blocked.activeInjury?.roundsRemaining, 1);

  // Full advanceYouthDevelopmentRound with recuperacao_prevencao completing on this round:
  // Combined natural recovery + ongoing bonus + completion bonus MUST NOT reduce more than 2 rounds
  const longInj = makeInjury({
    id: 'inj_youth_long',
    family: 'muscular',
    season: state.season,
    round: state.currentRound,
    initialRounds: 10,
    roundsRemaining: 10,
    recoveryProgress: 0.5,
  });
  state = {
    ...state,
    players: {
      ...state.players,
      [youth.id]: {
        ...withProfile(youth, { muscleRecovery: 90 }),
        activeInjury: longInj,
        injuryHistory: makeHistory(longInj),
        youthDevelopment: {
          ...youth.youthDevelopment!,
          activeSpecialProgram: {
            id: 'prog_rec_test',
            type: 'recuperacao_prevencao',
            startedSeason: state.season,
            startedRound: state.currentRound - 1,
            totalRounds: 2,
            roundsRemaining: 1,
            cost: 0,
            focusLabel: 'Recuperação e Prevenção',
          },
        },
      },
    },
  };

  const afterYouthRound = advanceYouthDevelopmentRound(state);
  const updatedYouth = afterYouthRound.players[youth.id];
  const reduced = 10 - (updatedYouth.activeInjury?.roundsRemaining ?? 0);
  assert.ok(reduced >= 1 && reduced <= 2, `Expected total youth reduction in [1, 2], got ${reduced}`);
});
