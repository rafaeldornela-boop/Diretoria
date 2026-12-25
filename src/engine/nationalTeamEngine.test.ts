import assert from 'node:assert/strict';
import test from 'node:test';
import { NAME_POOLS_BY_NATIONALITY } from '../data/nameDatabase';
import { NATIONALITIES_BY_REGION } from '../data/worldDatabase';
import type { GameState, Player, Position } from '../types/game';
import {
  DEFAULT_NATIONAL_SQUAD_SIZE,
  advanceNationalTeamsSeason,
  computeNationalTeamPoolSummary,
  getCanonicalNationalities,
  getCurrentCallUpForTeam,
  getEligibleNationalTeamPlayers,
  getNationalTeamByNationality,
  getNationalTeamId,
  getPlayerInternationalStats,
  initializeNationalTeamsState,
  migrateNationalTeamsState,
  selectAutonomousNationalSquad,
} from './nationalTeamEngine';
import { migrateParsedSave } from './saveMigration';
import { createNewGameState, startNextSeason } from './seasonEngine';

function clonePlayer(base: Player, overrides: Partial<Player>): Player {
  return {
    ...base,
    attributes: { ...base.attributes },
    form: [...base.form],
    secondaryPositions: [...base.secondaryPositions],
    positionFamiliarity: { ...base.positionFamiliarity },
    specialTraits: [...base.specialTraits],
    seasonStats: { ...base.seasonStats },
    careerHistory: [...base.careerHistory],
    ...overrides,
  };
}

function makeSyntheticPlayer(
  base: Player,
  id: string,
  nationality: string,
  position: Position,
  overall: number,
  overrides: Partial<Player> = {},
): Player {
  return clonePlayer(base, {
    id,
    name: `Atleta ${id}`,
    nationality,
    position,
    secondaryPositions: [],
    positionFamiliarity: { [position]: 100 },
    overall,
    potential: overall + 3,
    age: 25,
    fitness: 92,
    form: [7.1, 7.2, 7.0, 7.3, 7.1],
    careerStatus: 'active',
    squadLevel: 'senior',
    activeInjury: null,
    clubId: 'flamengo',
    seasonStats: {
      matches: 12,
      minutes: 1020,
      goals: position === 'ATA' ? 7 : 1,
      assists: 2,
      xg: 4.5,
      xa: 2.1,
      shots: 18,
      shotsOnTarget: 9,
      passesAttempted: 300,
      passesCompleted: 255,
      tackles: 15,
      interceptions: 10,
      saves: position === 'GOL' ? 32 : 0,
      yellowCards: 1,
      redCards: 0,
      ratingSum: 86.4,
      ratingCount: 12,
      ovrDelta: 0,
    },
    ...overrides,
  });
}

test('1. Creates stable deterministic identities for all 33 canonical nationalities without adding to state.clubs', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 4242 });
  const clubIds = Object.keys(state.clubs);
  assert.equal(clubIds.length, 92, 'Must preserve exact 92 clubs');

  const canonical = getCanonicalNationalities();
  const regionFlattened = Object.values(NATIONALITIES_BY_REGION).flat();
  assert.equal(canonical.length, 33, 'Must use all 33 nationalities from nameDatabase.ts');
  assert.deepEqual(new Set(canonical), new Set(regionFlattened));

  const ntState = state.nationalTeams;
  assert.ok(ntState, 'state.nationalTeams must be initialized');
  assert.equal(Object.keys(ntState.teams).length, 33);

  for (const nat of canonical) {
    const teamId = getNationalTeamId(nat);
    const team = ntState.teams[teamId] as (typeof ntState.teams)[string] | undefined;
    assert.ok(team, `Missing national team for ${nat} (${teamId})`);
    assert.equal(team.nationality, nat);
    assert.equal(team.id, teamId);
    assert.ok(team.code.length === 3);
    assert.ok(team.coach.name.trim().length > 0);
    assert.ok(!state.clubs[teamId], `National team ${teamId} must NEVER exist inside state.clubs`);
  }

  // Verify exact pool matches NAME_POOLS_BY_NATIONALITY keys
  assert.deepEqual(
    Object.values(ntState.teams)
      .map((t) => t.nationality)
      .sort(),
    Object.keys(NAME_POOLS_BY_NATIONALITY).sort(),
  );
});

test('2. Call-ups are strictly deterministic for the same seed and state', () => {
  const stateA = createNewGameState('flamengo', undefined, { worldSeed: 9001 });
  const stateB = createNewGameState('flamengo', undefined, { worldSeed: 9001 });

  const brA = getNationalTeamByNationality(stateA, 'Brasil')!;
  const brB = getNationalTeamByNationality(stateB, 'Brasil')!;
  assert.deepEqual(brA.coach, brB.coach);

  const callUpA = getCurrentCallUpForTeam(stateA, brA.id)!;
  const callUpB = getCurrentCallUpForTeam(stateB, brB.id)!;
  assert.equal(callUpA.seed, callUpB.seed);
  assert.deepEqual(callUpA.playerIds, callUpB.playerIds);
  assert.equal(callUpA.confidence, callUpB.confidence);
  assert.deepEqual(callUpA.criteriaSummary, callUpB.criteriaSummary);

  const manualRepeat = selectAutonomousNationalSquad({
    team: brA,
    players: stateA.players,
    season: stateA.season,
    round: stateA.currentRound,
    worldSeed: stateA.worldSeed ?? 9001,
    window: 'pre_season',
  });
  assert.deepEqual(manualRepeat.playerIds, callUpA.playerIds);
});

test('3. Enforces nationality, active career, senior squad level, and excludes injured/unavailable players', () => {
  const baseState = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const sample = Object.values(baseState.players)[0];

  const nat = 'Uruguai';
  const syntheticPlayers: Record<string, Player> = {
    uru_ok_gk: makeSyntheticPlayer(sample, 'uru_ok_gk', nat, 'GOL', 80),
    uru_ok_def: makeSyntheticPlayer(sample, 'uru_ok_def', nat, 'ZAG', 78),
    uru_retired: makeSyntheticPlayer(sample, 'uru_retired', nat, 'ATA', 95, {
      careerStatus: 'retired',
      retiredSeason: 1,
      clubId: null,
    }),
    uru_youth: makeSyntheticPlayer(sample, 'uru_youth', nat, 'MEI', 92, {
      squadLevel: 'youth',
      age: 17,
    }),
    uru_injured: makeSyntheticPlayer(sample, 'uru_injured', nat, 'ATA', 94, {
      activeInjury: {
        id: 'inj_test_1',
        family: 'muscular',
        severity: 'incapacitating',
        bodyArea: 'posterior_coxa',
        label: 'Lesão muscular',
        origin: 'match',
        startedSeason: 1,
        startedRound: 1,
        initialRounds: 4,
        roundsRemaining: 4,
        unavailableForMatch: true,
        aggravationRisk: 0.25,
      },
    }),
    uru_leave: makeSyntheticPlayer(sample, 'uru_leave', nat, 'MC', 90, {
      behavior: {
        ...sample.behavior!,
        personalLife: {
          ...sample.behavior!.personalLife,
          activeLeave: {
            requestId: 'req_lv_1',
            reason: 'nascimento_adocao',
            label: 'Licença paternidade',
            privacy: 'privado',
            startedSeason: 1,
            startedRound: 1,
            matchesRemaining: 2,
            trainingDaysRemaining: 4,
            totalMatchesApproved: 2,
          },
        },
      },
    }),
    arg_foreigner: makeSyntheticPlayer(sample, 'arg_foreigner', 'Argentina', 'ATA', 99),
  };

  const eligible = getEligibleNationalTeamPlayers(syntheticPlayers, nat);
  const eligibleIds = eligible.map((p) => p.id);
  assert.ok(eligibleIds.includes('uru_ok_gk'));
  assert.ok(eligibleIds.includes('uru_ok_def'));
  assert.ok(!eligibleIds.includes('uru_retired'));
  assert.ok(!eligibleIds.includes('uru_youth'));
  assert.ok(!eligibleIds.includes('arg_foreigner'));

  const poolSummary = computeNationalTeamPoolSummary(syntheticPlayers, nat, 1, 1);
  assert.equal(poolSummary.excludedRetired, 1);
  assert.equal(poolSummary.excludedYouth, 1);
  assert.equal(poolSummary.excludedInjured, 1);
  assert.equal(poolSummary.excludedUnavailable, 1);
  assert.equal(poolSummary.totalEligible, 4);
  assert.equal(poolSummary.availableForCallUp, 2);

  const uruTeam = getNationalTeamByNationality(baseState, nat)!;
  const callUp = selectAutonomousNationalSquad({
    team: uruTeam,
    players: syntheticPlayers,
    season: 1,
    round: 1,
    worldSeed: 2026,
  });

  // Never creates artificial players
  assert.equal(callUp.entries.length, 2);
  assert.equal(callUp.isComplete, false);
  assert.deepEqual(new Set(callUp.playerIds), new Set(['uru_ok_gk', 'uru_ok_def']));
  assert.ok(!callUp.playerIds.includes('uru_retired'));
  assert.ok(!callUp.playerIds.includes('uru_youth'));
  assert.ok(!callUp.playerIds.includes('uru_injured'));
  assert.ok(!callUp.playerIds.includes('uru_leave'));
  assert.ok(!callUp.playerIds.includes('arg_foreigner'));
  assert.ok(callUp.omittedReasons.length > 0);
});

test('4. Ensures zero duplicate players, goalkeeper priority, and positional balance', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 777 });
  const brasil = getNationalTeamByNationality(state, 'Brasil')!;
  const callUp = getCurrentCallUpForTeam(state, brasil.id)!;

  assert.equal(callUp.entries.length, DEFAULT_NATIONAL_SQUAD_SIZE);
  assert.equal(callUp.isComplete, true);
  assert.equal(new Set(callUp.playerIds).size, callUp.playerIds.length, 'No duplicate players');

  const gks = callUp.entries.filter((e) => e.assignedPosition === 'GOL');
  assert.equal(gks.length, 3, 'Brasil must call up 3 goalkeepers');
  for (const gk of gks) {
    assert.equal(gk.primaryPosition, 'GOL');
  }

  for (const entry of callUp.entries) {
    assert.equal(entry.nationality, 'Brasil');
    assert.equal(state.players[entry.playerId].nationality, 'Brasil');
    assert.ok(entry.confidence >= 0 && entry.confidence <= 100);
    assert.ok(entry.criteriaTags.length > 0);
    assert.ok(entry.publicRationale.length > 0);
    // Must not leak raw internal overall/potential/attributes fields
    const rawKeys = Object.keys(entry);
    assert.ok(!rawKeys.includes('attributes'));
    assert.ok(!rawKeys.includes('potential'));
    assert.ok(!rawKeys.includes('overall'));
  }

  // Verify sector coverage
  const sectors = { GOL: 0, DEF: 0, MEI: 0, ATA: 0 };
  for (const entry of callUp.entries) {
    sectors[entry.assignedSector] += 1;
  }
  assert.equal(sectors.GOL, 3);
  assert.ok(sectors.DEF >= 6);
  assert.ok(sectors.MEI >= 5);
  assert.ok(sectors.ATA >= 3);
});

test('5. Never mutates club links (player.clubId) or PlayerSeasonStats', () => {
  const rawState = createNewGameState('flamengo', undefined, { worldSeed: 1234 });
  const withoutNT: GameState = { ...rawState, nationalTeams: undefined };

  const beforeClubIds = new Map<string, string | null>();
  const beforeSeasonStats = new Map<string, string>();
  const beforePlayerCount = Object.keys(withoutNT.players).length;

  for (const p of Object.values(withoutNT.players)) {
    beforeClubIds.set(p.id, p.clubId);
    beforeSeasonStats.set(p.id, JSON.stringify(p.seasonStats));
  }

  const initialized = initializeNationalTeamsState(withoutNT);
  assert.equal(Object.keys(initialized.players).length, beforePlayerCount);
  assert.equal(Object.keys(initialized.clubs).length, 92);

  for (const p of Object.values(initialized.players)) {
    assert.equal(p.clubId, beforeClubIds.get(p.id), `clubId altered for ${p.id}`);
    assert.equal(
      JSON.stringify(p.seasonStats),
      beforeSeasonStats.get(p.id),
      `seasonStats altered for ${p.id}`,
    );
  }

  // Verify international stats are tracked in their own separate structure
  const brCallUp = getCurrentCallUpForTeam(
    initialized,
    getNationalTeamByNationality(initialized, 'Brasil')!.id,
  )!;
  const firstCalledId = brCallUp.playerIds[0];
  const intlStats = getPlayerInternationalStats(initialized, firstCalledId);
  assert.ok(intlStats);
  assert.equal(intlStats.callUps, 1);
  assert.equal(intlStats.bySeason[1].callUps, 1);
});

test('6. Legacy save migration creates nationalTeams safely and preserves all existing data', () => {
  const fresh = createNewGameState('palmeiras', undefined, { worldSeed: 555 });
  const legacySave: GameState = JSON.parse(
    JSON.stringify({
      ...fresh,
      nationalTeams: undefined,
    }),
  );

  const migrated = migrateParsedSave(legacySave);
  assert.ok(migrated, 'Legacy save migration must succeed');
  assert.equal(Object.keys(migrated.clubs).length, 92);
  assert.equal(Object.keys(migrated.players).length, Object.keys(legacySave.players).length);
  assert.equal(migrated.userClubId, 'palmeiras');
  assert.ok(migrated.nationalTeams);
  assert.equal(Object.keys(migrated.nationalTeams.teams).length, 33);

  const historyLen = migrated.nationalTeams.callUpHistory.length;
  assert.equal(historyLen, 33);

  // Idempotency check
  const migratedAgain = migrateNationalTeamsState(migrated);
  assert.equal(migratedAgain.nationalTeams!.callUpHistory.length, historyLen);
});

test('7. History is preserved across seasons and retired players are naturally dropped', () => {
  const s1 = createNewGameState('flamengo', undefined, { worldSeed: 31415 });
  const brId = getNationalTeamId('Brasil');
  const s1CallUp = getCurrentCallUpForTeam(s1, brId)!;
  const s1HistoryCount = s1.nationalTeams!.callUpHistory.length;

  // Simulate one called-up Brazilian player retiring before season 2 rollover
  const retiringId = s1CallUp.playerIds[0];
  const s1WithRetired: GameState = {
    ...s1,
    players: {
      ...s1.players,
      [retiringId]: {
        ...s1.players[retiringId],
        careerStatus: 'retired',
        retiredSeason: 1,
        clubId: null,
      },
    },
  };

  const s2 = advanceNationalTeamsSeason(s1WithRetired, 1, 2);
  const s2CallUp = getCurrentCallUpForTeam(s2, brId)!;

  assert.equal(s2.nationalTeams!.callUpHistory.length, s1HistoryCount + 33);
  assert.ok(
    s2.nationalTeams!.callUpHistory.some((r) => r.id === s1CallUp.id),
    'Season 1 call-up record must be preserved in history',
  );
  assert.ok(
    !s2CallUp.playerIds.includes(retiringId),
    'Retired player must not be called up in Season 2',
  );
  assert.equal(s2CallUp.season, 2);

  // Also test full startNextSeason integration
  const nextSeasonState = startNextSeason(s1);
  assert.equal(nextSeasonState.season, 2);
  assert.equal(Object.keys(nextSeasonState.clubs).length, 92);
  assert.ok(nextSeasonState.nationalTeams);
  assert.equal(nextSeasonState.nationalTeams.callUpHistory.length, s1HistoryCount + 33);
});

test('8. Handles country with zero eligible goalkeepers and zero eligible players honestly without fabricating athletes', () => {
  const baseState = createNewGameState('flamengo', undefined, { worldSeed: 888 });
  const sample = Object.values(baseState.players)[0];

  // Country with 5 outfielders and 0 goalkeepers
  const noGkPlayers: Record<string, Player> = {
    sen_1: makeSyntheticPlayer(sample, 'sen_1', 'Senegal', 'ZAG', 78),
    sen_2: makeSyntheticPlayer(sample, 'sen_2', 'Senegal', 'MC', 79),
    sen_3: makeSyntheticPlayer(sample, 'sen_3', 'Senegal', 'ATA', 80),
    sen_4: makeSyntheticPlayer(sample, 'sen_4', 'Senegal', 'LD', 76),
    sen_5: makeSyntheticPlayer(sample, 'sen_5', 'Senegal', 'VOL', 77),
  };

  const senTeam = getNationalTeamByNationality(baseState, 'Senegal')!;
  const noGkCallUp = selectAutonomousNationalSquad({
    team: senTeam,
    players: noGkPlayers,
    season: 1,
    round: 1,
    worldSeed: 888,
  });

  assert.equal(noGkCallUp.entries.length, 5);
  assert.equal(noGkCallUp.isComplete, false);
  assert.equal(noGkCallUp.shortageBySector.GOL, 3);
  assert.ok(
    noGkCallUp.entries.every((e) => e.assignedPosition !== 'GOL'),
    'Outfield players must never be assigned as GOL',
  );
  assert.ok(noGkCallUp.omittedReasons.some((r) => r.includes('Déficit de goleiros')));
  assert.ok(noGkCallUp.confidence < 60);

  // Country with 0 eligible players
  const cmrTeam = getNationalTeamByNationality(baseState, 'Camarões')!;
  const emptyCallUp = selectAutonomousNationalSquad({
    team: cmrTeam,
    players: {},
    season: 1,
    round: 1,
    worldSeed: 888,
  });
  assert.equal(emptyCallUp.entries.length, 0);
  assert.equal(emptyCallUp.isComplete, false);
  assert.deepEqual(emptyCallUp.shortageBySector, { GOL: 3, DEF: 8, MEI: 7, ATA: 5 });
  assert.ok(emptyCallUp.confidence <= 20);
});

test('9. Secondary positions fill missing quotas without duplicating players', () => {
  const baseState = createNewGameState('flamengo', undefined, { worldSeed: 404 });
  const sample = Object.values(baseState.players)[0];
  const nat = 'Polônia';
  const team = getNationalTeamByNationality(baseState, nat)!;

  const pool: Record<string, Player> = {
    pol_gk1: makeSyntheticPlayer(sample, 'pol_gk1', nat, 'GOL', 80),
    pol_gk2: makeSyntheticPlayer(sample, 'pol_gk2', nat, 'GOL', 76),
    pol_versatile_ld: makeSyntheticPlayer(sample, 'pol_versatile_ld', nat, 'ZAG', 76, {
      secondaryPositions: ['LD'],
      positionFamiliarity: { ZAG: 100, LD: 86 },
    }),
    pol_zag1: makeSyntheticPlayer(sample, 'pol_zag1', nat, 'ZAG', 86),
    pol_zag2: makeSyntheticPlayer(sample, 'pol_zag2', nat, 'ZAG', 85),
    pol_zag3: makeSyntheticPlayer(sample, 'pol_zag3', nat, 'ZAG', 84),
    pol_zag4: makeSyntheticPlayer(sample, 'pol_zag4', nat, 'ZAG', 84),
  };

  const callUp = selectAutonomousNationalSquad({
    team,
    players: pool,
    season: 1,
    round: 1,
    worldSeed: 404,
  });

  assert.equal(callUp.entries.length, 7);
  assert.equal(new Set(callUp.playerIds).size, 7);
  const versatileEntry = callUp.entries.find((e) => e.playerId === 'pol_versatile_ld')!;
  assert.equal(versatileEntry.primaryPosition, 'ZAG');
  assert.equal(versatileEntry.assignedPosition, 'LD');
  assert.ok(versatileEntry.criteriaTags.includes('polivalencia'));
});

test('10. Call-up selection is invariant to players object key insertion order', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const team = getNationalTeamByNationality(state, 'Brasil')!;

  const forward = selectAutonomousNationalSquad({
    team,
    players: state.players,
    season: 1,
    round: 1,
    worldSeed: 2026,
  });

  const reversedEntries = Object.entries(state.players).reverse();
  const reversedPlayers = Object.fromEntries(reversedEntries);

  const reversed = selectAutonomousNationalSquad({
    team,
    players: reversedPlayers,
    season: 1,
    round: 1,
    worldSeed: 2026,
  });

  assert.deepEqual(reversed.playerIds, forward.playerIds);
  assert.deepEqual(reversed.entries, forward.entries);
  assert.equal(reversed.confidence, forward.confidence);
});

test('11. Migration repairs malformed/partial nationalTeams while preserving valid history and international stats', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 616 });
  const brId = getNationalTeamId('Brasil');
  const argId = getNationalTeamId('Argentina');
  const brCallUp = getCurrentCallUpForTeam(base, brId)!;
  const trackedPlayerId = brCallUp.playerIds[0];

  const partialTeams = { ...base.nationalTeams!.teams };
  // Simulate missing team and dangling currentCallUpId on Brasil
  delete partialTeams[argId];
  partialTeams[brId] = {
    ...partialTeams[brId],
    currentCallUpId: 'non_existent_callup_id',
  };

  const malformed: GameState = {
    ...base,
    nationalTeams: {
      ...base.nationalTeams!,
      teams: partialTeams,
      callUpHistory: [
        ...base.nationalTeams!.callUpHistory,
        null as unknown as NonNullable<typeof base.nationalTeams>['callUpHistory'][number],
      ],
    },
  };

  const migrated = migrateNationalTeamsState(malformed);
  assert.ok(migrated.nationalTeams);
  assert.equal(Object.keys(migrated.nationalTeams.teams).length, 33);
  assert.ok(migrated.nationalTeams.teams[argId], 'Missing team must be recreated');
  assert.equal(
    migrated.nationalTeams.teams[brId].currentCallUpId,
    brCallUp.id,
    'Dangling currentCallUpId must be repaired to latest valid record',
  );
  assert.ok(
    migrated.nationalTeams.callUpHistory.every((r) => r && typeof r.id === 'string'),
    'Malformed history entries must be filtered out',
  );
  assert.equal(
    getPlayerInternationalStats(migrated, trackedPlayerId)?.callUps,
    1,
    'Existing international stats must be preserved',
  );

  // Completely malformed container (teams as array) falls back safely
  const brokenContainer: GameState = {
    ...base,
    nationalTeams: {
      version: 1,
      teams: [] as unknown as Record<
        string,
        NonNullable<typeof base.nationalTeams>['teams'][string]
      >,
      callUpHistory: [],
      playerInternationalStats: {},
      lastUpdatedSeason: 1,
      lastUpdatedRound: 1,
    },
  };
  const recovered = migrateNationalTeamsState(brokenContainer);
  assert.equal(Object.keys(recovered.nationalTeams!.teams).length, 33);
});

test('12. Repeated advanceNationalTeamsSeason for the same season is idempotent', () => {
  const s1 = createNewGameState('flamengo', undefined, { worldSeed: 707 });
  const brId = getNationalTeamId('Brasil');

  const once = advanceNationalTeamsSeason(s1, 1, 2);
  const twice = advanceNationalTeamsSeason(once, 1, 2);

  assert.equal(
    twice.nationalTeams!.callUpHistory.length,
    once.nationalTeams!.callUpHistory.length,
  );
  const brPlayerId = getCurrentCallUpForTeam(once, brId)!.playerIds[0];
  const statsOnce = getPlayerInternationalStats(once, brPlayerId)!;
  const statsTwice = getPlayerInternationalStats(twice, brPlayerId)!;
  assert.equal(statsTwice.callUps, statsOnce.callUps);
  assert.equal(statsTwice.bySeason[2].callUps, statsOnce.bySeason[2].callUps);
});

