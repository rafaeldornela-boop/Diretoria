import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendInjuryHistory,
  computeRecurrenceMultiplier,
  migrateInjurySystemState,
  ROUNDS_PER_SEASON_INDEX,
} from './injuryEngine';
import {
  createNewGameState,
  executeTransfer,
  startNextSeason,
  TOTAL_SEASON_ROUNDS,
} from './seasonEngine';
import { getClubYouthPlayers, promoteYouthPlayerToSenior } from './youthAcademyEngine';
import { InjuryHistoryEntry } from '../types/game';

function makeEntry(overrides: Partial<InjuryHistoryEntry> & { id: string }): InjuryHistoryEntry {
  return {
    family: 'muscular',
    severity: 'incapacitating',
    bodyArea: 'posterior_coxa',
    label: 'Estiramento no posterior da coxa',
    origin: 'match',
    season: 1,
    round: 4,
    roundsMissed: 2,
    clearedSeason: 1,
    clearedRound: 6,
    ...overrides,
  };
}

test('1. Injury history exceeding 12 entries is permanently preserved across appends and migrations', () => {
  let history: InjuryHistoryEntry[] = [];
  for (let i = 1; i <= 20; i++) {
    history = appendInjuryHistory(
      history,
      makeEntry({
        id: `inj_career_${i}`,
        season: Math.ceil(i / 4),
        round: ((i - 1) % 4) * 6 + 2,
        clearedSeason: Math.ceil(i / 4),
        clearedRound: ((i - 1) % 4) * 6 + 4,
        origin: i % 3 === 0 ? 'training' : 'match',
      }),
    );
  }

  assert.equal(history.length, 20, 'All 20 injury entries must be kept without a 12-item cap');
  assert.equal(history[0].id, 'inj_career_1', 'Oldest injury entry must not be evicted');
  assert.equal(history[19].id, 'inj_career_20');
  assert.equal(history[2].origin, 'training');

  const state = createNewGameState('flamengo', undefined, { worldSeed: 3101 });
  const playerId = Object.keys(state.players)[0];
  const withLongHistory = structuredClone(state);
  withLongHistory.players[playerId].injuryHistory = structuredClone(history);

  const migrated = migrateInjurySystemState(withLongHistory);
  assert.equal(migrated.players[playerId].injuryHistory?.length, 20);
  assert.deepEqual(migrated.players[playerId].injuryHistory, history);
  // Idempotent no-op when already migrated
  assert.equal(migrateInjurySystemState(migrated), migrated);
});

test('2. Full >12 injury history survives promotion, transfer, and season rollover', () => {
  const baseState = createNewGameState('flamengo', undefined, { worldSeed: 3102 });
  const youth = getClubYouthPlayers(baseState.players, baseState.userClubId).find((p) => p.age >= 15)!;
  const otherSenior = Object.values(baseState.players).find(
    (p) => p.clubId && p.clubId !== baseState.userClubId && p.squadLevel === 'senior',
  )!;
  assert.ok(youth && otherSenior);

  const longHistory: InjuryHistoryEntry[] = [];
  for (let i = 1; i <= 15; i++) {
    longHistory.push(
      makeEntry({
        id: `inj_keep_${i}`,
        origin: i <= 6 ? 'training' : 'match',
        season: 1,
        round: i,
        clearedSeason: 1,
        clearedRound: i + 1,
      }),
    );
  }

  let state = {
    ...baseState,
    players: {
      ...baseState.players,
      [youth.id]: { ...youth, injuryHistory: structuredClone(longHistory) },
      [otherSenior.id]: { ...otherSenior, injuryHistory: structuredClone(longHistory) },
    },
  };

  const promo = promoteYouthPlayerToSenior(state, youth.id);
  assert.equal(promo.ok, true);
  assert.equal(promo.state.players[youth.id].injuryHistory?.length, 15);
  assert.deepEqual(promo.state.players[youth.id].injuryHistory, longHistory);

  const transferred = executeTransfer(promo.state, otherSenior.id, 100000, 5000, 3);
  assert.equal(transferred.players[otherSenior.id].injuryHistory?.length, 15);
  assert.deepEqual(transferred.players[otherSenior.id].injuryHistory, longHistory);

  const nextSeason = startNextSeason(transferred);
  assert.equal(nextSeason.players[youth.id].injuryHistory?.length, 15);
  assert.equal(nextSeason.players[otherSenior.id].injuryHistory?.length, 15);
});

test('3. Repeated injuries in the same family and body area raise recurrence risk', () => {
  const oneEpisode = [
    makeEntry({ id: 'e1', clearedSeason: 1, clearedRound: 10 }),
  ];
  const twoEpisodes = [
    makeEntry({ id: 'e1', clearedSeason: 1, clearedRound: 10 }),
    makeEntry({ id: 'e2', clearedSeason: 1, clearedRound: 9 }),
  ];
  const threeEpisodes = [
    ...twoEpisodes,
    makeEntry({ id: 'e3', clearedSeason: 1, clearedRound: 8 }),
  ];

  const r1 = computeRecurrenceMultiplier(oneEpisode, 'muscular', 'posterior_coxa', 1, 11, 88);
  const r2 = computeRecurrenceMultiplier(twoEpisodes, 'muscular', 'posterior_coxa', 1, 11, 88);
  const r3 = computeRecurrenceMultiplier(threeEpisodes, 'muscular', 'posterior_coxa', 1, 11, 88);

  assert.ok(r1.multiplier > 1.0);
  assert.ok(r2.multiplier > r1.multiplier, `Two episodes (${r2.multiplier}) must exceed one (${r1.multiplier})`);
  assert.ok(r3.multiplier > r2.multiplier, `Three episodes (${r3.multiplier}) must exceed two (${r2.multiplier})`);
});

test('4 & 5. Different regions and families are properly distinguished', () => {
  const hamstringMuscular = [
    makeEntry({ id: 'm1', family: 'muscular', bodyArea: 'posterior_coxa', clearedSeason: 1, clearedRound: 10 }),
  ];
  const ankleLigament = [
    makeEntry({ id: 'l1', family: 'ligament_joint', bodyArea: 'tornozelo', clearedSeason: 1, clearedRound: 10 }),
  ];
  const ankleContusion = [
    makeEntry({ id: 'c1', family: 'contusion', bodyArea: 'tornozelo', clearedSeason: 1, clearedRound: 10 }),
  ];

  // Same family & same area > same family & different area
  const sameArea = computeRecurrenceMultiplier(hamstringMuscular, 'muscular', 'posterior_coxa', 1, 11, 88);
  const diffArea = computeRecurrenceMultiplier(hamstringMuscular, 'muscular', 'panturrilha', 1, 11, 88);
  assert.ok(sameArea.multiplier > diffArea.multiplier);

  // Ligament vs muscular on the SAME anatomical area must NOT trigger recurrence
  const ligVsMusc = computeRecurrenceMultiplier(ankleLigament, 'muscular', 'tornozelo', 1, 11, 88);
  assert.equal(ligVsMusc.multiplier, 1.0);
  assert.equal(ligVsMusc.matchedInjuryId, undefined);

  // Contusion must NOT mix with muscular or ligament, NOR recur on a different body area
  const contVsMusc = computeRecurrenceMultiplier(ankleContusion, 'muscular', 'tornozelo', 1, 11, 88);
  const contVsLig = computeRecurrenceMultiplier(ankleContusion, 'ligament_joint', 'tornozelo', 1, 11, 88);
  const contDiffArea = computeRecurrenceMultiplier(ankleContusion, 'contusion', 'ombro', 1, 11, 88);
  const contSameArea = computeRecurrenceMultiplier(ankleContusion, 'contusion', 'tornozelo', 1, 11, 88);

  assert.equal(contVsMusc.multiplier, 1.0);
  assert.equal(contVsLig.multiplier, 1.0);
  assert.equal(contDiffArea.multiplier, 1.0);
  assert.ok(contSameArea.multiplier > 1.0);
});

test('6 & 7. Recurrence decays progressively over time and never creates a permanent penalty', () => {
  const hist = [
    makeEntry({ id: 'd1', severity: 'long_term', clearedSeason: 1, clearedRound: 6, roundsMissed: 6 }),
  ];

  const r1 = computeRecurrenceMultiplier(hist, 'muscular', 'posterior_coxa', 1, 7, 88);
  const r3 = computeRecurrenceMultiplier(hist, 'muscular', 'posterior_coxa', 1, 9, 88);
  const r6 = computeRecurrenceMultiplier(hist, 'muscular', 'posterior_coxa', 1, 12, 88);
  const rBoundary = computeRecurrenceMultiplier(hist, 'muscular', 'posterior_coxa', 1, 14, 88);
  const rOld = computeRecurrenceMultiplier(hist, 'muscular', 'posterior_coxa', 3, 1, 88);

  assert.ok(r1.multiplier > r3.multiplier);
  assert.ok(r3.multiplier > r6.multiplier);
  assert.ok(r6.multiplier > rBoundary.multiplier);
  assert.equal(rBoundary.multiplier, 1.0);
  assert.equal(rOld.multiplier, 1.0);
  assert.equal(rOld.matchedInjuryId, undefined);
});

test('8. Calendar index matches TOTAL_SEASON_ROUNDS (32) and decays smoothly across season rollover', () => {
  assert.equal(ROUNDS_PER_SEASON_INDEX, 32);
  assert.equal(TOTAL_SEASON_ROUNDS, ROUNDS_PER_SEASON_INDEX);

  const hist = [
    makeEntry({
      id: 'cross_s1_s2',
      season: 1,
      round: 30,
      roundsMissed: 2,
      clearedSeason: 1,
      clearedRound: 32,
    }),
  ];

  // S2 R1 is exactly 1 round after S1 R32 (previously broken as 15 rounds due to 46-round index!)
  const s2r1 = computeRecurrenceMultiplier(hist, 'muscular', 'posterior_coxa', 2, 1, 88);
  const inSeason1After = computeRecurrenceMultiplier(
    [makeEntry({ id: 'same_s1', season: 1, round: 10, roundsMissed: 2, clearedSeason: 1, clearedRound: 12 })],
    'muscular',
    'posterior_coxa',
    1,
    13,
    88,
  );
  assert.equal(s2r1.multiplier, inSeason1After.multiplier);
  assert.ok(s2r1.multiplier > 1.5);

  // S2 R8 is exactly 8 rounds after S1 R32 -> expired back to 1.0
  const s2r8 = computeRecurrenceMultiplier(hist, 'muscular', 'posterior_coxa', 2, 8, 88);
  assert.equal(s2r8.multiplier, 1.0);
});

test('9. Legacy entries without clinical dates are preserved unchanged without inventing dates', () => {
  const legacyNoClearance: InjuryHistoryEntry = {
    id: 'inj_old_no_clear',
    family: 'muscular',
    severity: 'incapacitating',
    bodyArea: 'adutor',
    label: 'Lesão no adutor',
    season: 1,
    round: 10,
    roundsMissed: 3,
  };
  const legacyNoTemporal = {
    id: 'inj_old_no_date',
    family: 'muscular',
    severity: 'incapacitating',
    bodyArea: 'adutor',
    label: 'Lesão antiga sem data',
    roundsMissed: 2,
  } as unknown as InjuryHistoryEntry;

  const state = createNewGameState('flamengo', undefined, { worldSeed: 3109 });
  const playerId = Object.keys(state.players)[0];
  const legacyState = structuredClone(state);
  legacyState.players[playerId].injuryHistory = [legacyNoClearance, legacyNoTemporal];

  const migrated = migrateInjurySystemState(legacyState);
  const kept = migrated.players[playerId].injuryHistory!;
  assert.equal(kept.length, 2);
  assert.equal(kept[0].clearedSeason, undefined);
  assert.equal(kept[0].clearedRound, undefined);
  assert.equal(kept[1].season, undefined);
  assert.equal(kept[1].round, undefined);
  assert.equal(kept[1].clearedSeason, undefined);
  assert.equal(kept[1].clearedRound, undefined);

  // Entry without valid temporal coordinates must be safely ignored in recurrence calc (no crash / NaN)
  const onlyNoTemporal = computeRecurrenceMultiplier([legacyNoTemporal], 'muscular', 'adutor', 1, 12, 80);
  assert.equal(onlyNoTemporal.multiplier, 1.0);

  // Entry with valid season/round/roundsMissed but no clearedSeason/clearedRound uses read-only fallback
  const withFallback = computeRecurrenceMultiplier([legacyNoClearance], 'muscular', 'adutor', 1, 14, 88);
  assert.ok(withFallback.multiplier > 1.0);
  assert.equal(legacyNoClearance.clearedSeason, undefined);
  assert.equal(legacyNoClearance.clearedRound, undefined);
});

test('10. Recurrence multiplier strictly respects safety bounds [1.0, 2.3]', () => {
  const extremeHistory: InjuryHistoryEntry[] = [];
  for (let i = 1; i <= 10; i++) {
    extremeHistory.push(
      makeEntry({
        id: `ext_${i}`,
        severity: 'long_term',
        season: 2,
        round: 1,
        roundsMissed: 6,
        clearedSeason: 2,
        clearedRound: 5,
      }),
    );
  }

  const extreme = computeRecurrenceMultiplier(extremeHistory, 'muscular', 'posterior_coxa', 2, 5, 45);
  assert.ok(Number.isFinite(extreme.multiplier));
  assert.ok(extreme.multiplier >= 1.0 && extreme.multiplier <= 2.3);
  assert.equal(extreme.multiplier, 2.3);

  const empty = computeRecurrenceMultiplier([], 'muscular', 'posterior_coxa', 2, 5, 45);
  assert.equal(empty.multiplier, 1.0);
});
