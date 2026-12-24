import assert from 'node:assert/strict';
import test from 'node:test';
import { GameState, Player, Position } from '../types/game';
import { migrateParsedSave } from './saveMigration';
import { createNewGameState, startNextSeason } from './seasonEngine';
import {
  computeProfessionalSquadDeficits,
  countClubProfessionalPlayers,
  ensureMinimumProfessionalSquads,
  getClubProfessionalSquad,
  isClubProfessionalPlayer,
  MIN_PROFESSIONAL_SQUAD_SIZE,
  PROFESSIONAL_SQUAD_POSITION_DISTRIBUTION,
  PROFESSIONAL_SQUAD_POSITION_TEMPLATE,
  runAnnualWorldPopulationCycle,
} from './worldPopulationEngine';

function sumDistribution(dist: Readonly<Record<Position, number>>): number {
  return Object.values(dist).reduce((acc, n) => acc + n, 0);
}

function trimClubToCount(state: GameState, clubId: string, keepCount: number): GameState {
  const clubPros = getClubProfessionalSquad(state.players, clubId)
    .sort((a, b) => b.overall - a.overall || a.id.localeCompare(b.id));
  const removeIds = new Set(clubPros.slice(keepCount).map((p) => p.id));
  const nextPlayers: Record<string, Player> = {};
  for (const [id, p] of Object.entries(state.players)) {
    if (!removeIds.has(id)) {
      nextPlayers[id] = p;
    }
  }
  const club = state.clubs[clubId];
  const nextStarters = club.tactics.starterIds.filter((id) => !removeIds.has(id));
  const nextBench = club.tactics.benchIds.filter((id) => !removeIds.has(id));
  return {
    ...state,
    players: nextPlayers,
    clubs: {
      ...state.clubs,
      [clubId]: {
        ...club,
        tactics: {
          ...club.tactics,
          starterIds: nextStarters,
          benchIds: nextBench,
        },
      },
    },
  };
}

test('1. Central constant and orientative distribution sum cleanly to 32', () => {
  assert.equal(MIN_PROFESSIONAL_SQUAD_SIZE, 32);
  assert.equal(sumDistribution(PROFESSIONAL_SQUAD_POSITION_DISTRIBUTION), 32);
  assert.equal(PROFESSIONAL_SQUAD_POSITION_TEMPLATE.length, 32);

  assert.equal(PROFESSIONAL_SQUAD_POSITION_DISTRIBUTION.GOL, 3);
  assert.equal(PROFESSIONAL_SQUAD_POSITION_DISTRIBUTION.ZAG, 4);
  assert.equal(
    PROFESSIONAL_SQUAD_POSITION_DISTRIBUTION.LD + PROFESSIONAL_SQUAD_POSITION_DISTRIBUTION.LE,
    4,
  );
  assert.equal(PROFESSIONAL_SQUAD_POSITION_DISTRIBUTION.VOL, 4);
  assert.equal(
    PROFESSIONAL_SQUAD_POSITION_DISTRIBUTION.MC + PROFESSIONAL_SQUAD_POSITION_DISTRIBUTION.MEI,
    6,
  );
  assert.equal(
    PROFESSIONAL_SQUAD_POSITION_DISTRIBUTION.PD + PROFESSIONAL_SQUAD_POSITION_DISTRIBUTION.PE,
    5,
  );
  assert.equal(PROFESSIONAL_SQUAD_POSITION_DISTRIBUTION.ATA, 6);
});

test('2. Initial world generation starts all 92 clubs with >= 32 professionals and realistic depth quality/wages', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 20262101 });
  const clubIds = Object.keys(state.clubs);
  assert.equal(clubIds.length, 92);

  for (const clubId of clubIds) {
    const squad = getClubProfessionalSquad(state.players, clubId);
    assert.ok(
      squad.length >= MIN_PROFESSIONAL_SQUAD_SIZE,
      `Club ${clubId} started with ${squad.length} professionals (expected >= ${MIN_PROFESSIONAL_SQUAD_SIZE})`,
    );
    assert.equal(squad.length, 32, `Club ${clubId} expected 32 initial professionals, got ${squad.length}`);

    // Verify top-19 core players average strictly higher quality and wages than bottom-13 depth players
    const sortedByOvr = [...squad].sort((a, b) => b.overall - a.overall);
    const core = sortedByOvr.slice(0, 19);
    const depth = sortedByOvr.slice(19);
    const coreAvgOvr = core.reduce((s, p) => s + p.overall, 0) / core.length;
    const depthAvgOvr = depth.reduce((s, p) => s + p.overall, 0) / depth.length;
    const coreAvgWage = core.reduce((s, p) => s + p.wage, 0) / core.length;
    const depthAvgWage = depth.reduce((s, p) => s + p.wage, 0) / depth.length;

    assert.ok(
      depthAvgOvr < coreAvgOvr,
      `Club ${clubId}: depth avg OVR (${depthAvgOvr.toFixed(1)}) should be lower than core avg OVR (${coreAvgOvr.toFixed(1)})`,
    );
    assert.ok(
      depthAvgWage < coreAvgWage,
      `Club ${clubId}: depth avg wage (${depthAvgWage.toFixed(0)}) should be lower than core avg wage (${coreAvgWage.toFixed(0)})`,
    );
  }

  // Verify Série D depth quality stays lower than Série A depth quality
  const brAClub = Object.values(state.clubs).find((c) => c.leagueId === 'br_a')!;
  const brDClub = Object.values(state.clubs).find((c) => c.leagueId === 'br_d')!;
  const brADepth = [...getClubProfessionalSquad(state.players, brAClub.id)]
    .sort((a, b) => a.overall - b.overall)
    .slice(0, 13);
  const brDDepth = [...getClubProfessionalSquad(state.players, brDClub.id)]
    .sort((a, b) => a.overall - b.overall)
    .slice(0, 13);
  const brAAvg = brADepth.reduce((s, p) => s + p.overall, 0) / brADepth.length;
  const brDAvg = brDDepth.reduce((s, p) => s + p.overall, 0) / brDDepth.length;
  assert.ok(
    brDAvg < brAAvg,
    `Expected Série D depth OVR (${brDAvg.toFixed(1)}) < Série A depth OVR (${brAAvg.toFixed(1)})`,
  );
});

test('3. Injured, suspended, and away/on-leave players count toward the 32 minimum', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 20262102 });
  const clubId = 'flamengo';
  const squad = getClubProfessionalSquad(base.players, clubId);
  assert.equal(squad.length, 32);

  const [injuredP, suspendedP, leaveP, disciplinaryP] = squad;
  const modifiedPlayers: Record<string, Player> = {
    ...base.players,
    [injuredP.id]: {
      ...injuredP,
      activeInjury: {
        id: 'inj_test_1',
        family: 'muscular',
        severity: 'incapacitating',
        bodyArea: 'coxa',
        label: 'Lesão muscular',
        startedSeason: 1,
        startedRound: 1,
        initialRounds: 4,
        roundsRemaining: 4,
        unavailableForMatch: true,
        aggravationRisk: 0.25,
      },
    },
    [suspendedP.id]: {
      ...suspendedP,
      seasonStats: {
        ...suspendedP.seasonStats,
        redCards: 1,
      },
    },
    [leaveP.id]: {
      ...leaveP,
      behavior: leaveP.behavior
        ? {
            ...leaveP.behavior,
            personalLife: {
              ...leaveP.behavior.personalLife,
              activeLeave: {
                requestId: 'leave_test_1',
                reason: 'saude_familiar',
                label: 'Licença pessoal',
                privacy: 'privado',
                startedSeason: 1,
                startedRound: 1,
                matchesRemaining: 3,
                trainingDaysRemaining: 10,
                totalMatchesApproved: 3,
              },
            },
          }
        : leaveP.behavior,
    },
    [disciplinaryP.id]: {
      ...disciplinaryP,
      behavior: disciplinaryP.behavior
        ? {
            ...disciplinaryP.behavior,
            personalLife: {
              ...disciplinaryP.behavior.personalLife,
              activeEffect: {
                kind: 'separacao',
                label: 'Afastamento disciplinar',
                summary: 'Afastado temporariamente pela diretoria.',
                sentiment: 'negativo',
                focusModifier: -0.04,
                moraleModifier: -3,
                roundsRemaining: 2,
                startedSeason: 1,
                startedRound: 1,
                unavailableRoundsRemaining: 2,
              },
            },
          }
        : disciplinaryP.behavior,
    },
  };

  assert.equal(isClubProfessionalPlayer(modifiedPlayers[injuredP.id], clubId), true);
  assert.equal(isClubProfessionalPlayer(modifiedPlayers[suspendedP.id], clubId), true);
  assert.equal(isClubProfessionalPlayer(modifiedPlayers[leaveP.id], clubId), true);
  assert.equal(isClubProfessionalPlayer(modifiedPlayers[disciplinaryP.id], clubId), true);
  assert.equal(countClubProfessionalPlayers(modifiedPlayers, clubId), 32);

  const result = ensureMinimumProfessionalSquads({
    season: base.season,
    worldSeed: base.worldSeed ?? 20262102,
    populationSequence: base.populationSequence ?? 1,
    clubs: base.clubs,
    players: modifiedPlayers,
    leagues: base.leagues,
  });
  assert.equal(result.generatedPlayerIds.length, 0);
  assert.equal(countClubProfessionalPlayers(result.players, clubId), 32);
});

test('4. Youth academy players do NOT count before promotion, and DO count once promoted', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 20262103 });
  const clubId = 'flamengo';

  // Ensure Flamengo has at least one youth player
  const youth = Object.values(base.players).find(
    (p) => p.clubId === clubId && p.squadLevel === 'youth' && p.careerStatus !== 'retired',
  );
  assert.ok(youth, 'Expected at least one youth academy player at Flamengo');

  // Trim Flamengo to 31 professionals while keeping all youth players
  const trimmed = trimClubToCount(base, clubId, 31);
  assert.equal(countClubProfessionalPlayers(trimmed.players, clubId), 31);
  assert.equal(isClubProfessionalPlayer(trimmed.players[youth.id], clubId), false);

  // Replenishment must generate exactly 1 professional player (not counting youth!)
  const filled = ensureMinimumProfessionalSquads({
    season: trimmed.season,
    worldSeed: trimmed.worldSeed ?? 20262103,
    populationSequence: trimmed.populationSequence ?? 1,
    clubs: trimmed.clubs,
    players: trimmed.players,
    leagues: trimmed.leagues,
  });
  assert.equal(filled.generatedPlayerIds.length, 1);
  assert.equal(countClubProfessionalPlayers(filled.players, clubId), 32);

  // Promoting that youth player directly puts count at 32 -> 0 generated!
  const promotedState: GameState = {
    ...trimmed,
    players: {
      ...trimmed.players,
      [youth.id]: {
        ...trimmed.players[youth.id],
        squadLevel: 'senior',
        youthCategory: undefined,
        promotedSeason: 1,
      },
    },
  };
  assert.equal(isClubProfessionalPlayer(promotedState.players[youth.id], clubId), true);
  assert.equal(countClubProfessionalPlayers(promotedState.players, clubId), 32);

  const afterPromo = ensureMinimumProfessionalSquads({
    season: promotedState.season,
    worldSeed: promotedState.worldSeed ?? 20262103,
    populationSequence: promotedState.populationSequence ?? 1,
    clubs: promotedState.clubs,
    players: promotedState.players,
    leagues: promotedState.leagues,
  });
  assert.equal(afterPromo.generatedPlayerIds.length, 0);
  assert.equal(afterPromo.players, promotedState.players);
});

test('5. Loaned players count strictly for their current clubId', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 20262104 });
  const originClubId = 'flamengo';
  const targetClubId = 'palmeiras';

  // Trim Palmeiras to 31 so we can observe the loaned-in player bringing it to 32
  const trimmed = trimClubToCount(base, targetClubId, 31);
  const loanedPlayer = getClubProfessionalSquad(trimmed.players, originClubId)[0];

  const withLoanPlayers: Record<string, Player> = {
    ...trimmed.players,
    [loanedPlayer.id]: {
      ...loanedPlayer,
      clubId: targetClubId,
      activeLoan: {
        id: 'loan_test_1',
        originClubId,
        targetClubId,
        startSeason: 1,
        startRound: 1,
        endSeason: 1,
        endRound: 32,
        wageSharePct: 100,
        loanFee: 0,
        status: 'active',
        hasBuyOption: false,
        buyOptionFee: 0,
        hasBuyObligation: false,
        obligationTriggered: false,
        appearancesOnLoan: 0,
        goalsOnLoan: 0,
        assistsOnLoan: 0,
        ratingSumOnLoan: 0,
        ratingCountOnLoan: 0,
      } as unknown as Player['activeLoan'],
    },
  };

  // Counts for destination (32), NOT for origin (31)!
  assert.equal(isClubProfessionalPlayer(withLoanPlayers[loanedPlayer.id], targetClubId), true);
  assert.equal(isClubProfessionalPlayer(withLoanPlayers[loanedPlayer.id], originClubId), false);
  assert.equal(countClubProfessionalPlayers(withLoanPlayers, targetClubId), 32);
  assert.equal(countClubProfessionalPlayers(withLoanPlayers, originClubId), 31);

  const filled = ensureMinimumProfessionalSquads({
    season: trimmed.season,
    worldSeed: trimmed.worldSeed ?? 20262104,
    populationSequence: trimmed.populationSequence ?? 1,
    clubs: trimmed.clubs,
    players: withLoanPlayers,
    leagues: trimmed.leagues,
  });

  // Only origin club (31) receives 1 replacement; destination club (32 with loaned-in) receives 0.
  assert.deepEqual(filled.replenishedClubIds, [originClubId]);
  assert.equal(filled.generatedPlayerIds.length, 1);
  assert.equal(countClubProfessionalPlayers(filled.players, originClubId), 32);
  assert.equal(countClubProfessionalPlayers(filled.players, targetClubId), 32);
});

test('6. Legacy saves with clubs below 32 are safely completed on migrateParsedSave and stay idempotent', () => {
  let legacy = createNewGameState('flamengo', undefined, { worldSeed: 20262105 });
  const brDClub = Object.values(legacy.clubs).find((c) => c.leagueId === 'br_d')!;

  // Simulate an old 19-man save for all clubs (plus one club down to 10 players)
  for (const clubId of Object.keys(legacy.clubs)) {
    const targetKeep = clubId === brDClub.id ? 10 : 19;
    legacy = trimClubToCount(legacy, clubId, targetKeep);
  }
  assert.equal(countClubProfessionalPlayers(legacy.players, 'flamengo'), 19);
  assert.equal(countClubProfessionalPlayers(legacy.players, brDClub.id), 10);

  // Add a conflicting ID matching p_gen_s1_1 to test collision-proof ID allocation
  const sampleExisting = getClubProfessionalSquad(legacy.players, 'flamengo')[0];
  legacy = {
    ...legacy,
    populationSequence: 1,
    players: {
      ...legacy.players,
      p_gen_s1_1: {
        ...sampleExisting,
        id: 'p_gen_s1_1',
        clubId: null,
      },
    },
  };

  const migrated: GameState | null = migrateParsedSave(legacy);
  assert.ok(migrated !== null);

  for (const clubId of Object.keys(migrated.clubs)) {
    const count = countClubProfessionalPlayers(migrated.players, clubId);
    assert.ok(count >= MIN_PROFESSIONAL_SQUAD_SIZE, `Club ${clubId} has only ${count} after migration`);
    const validStarters: string[] = migrated.clubs[clubId].tactics.starterIds.filter(
      (id) => isClubProfessionalPlayer(migrated.players[id], clubId),
    );
    assert.equal(validStarters.length, 11, `Club ${clubId} should have 11 valid starters after migration`);
  }

  // Conflicting player ID must not have been overwritten
  assert.equal(migrated.players.p_gen_s1_1.name, sampleExisting.name);
  assert.equal(migrated.players.p_gen_s1_1.clubId, null);

  // Newly generated Série D backfill players stay division-appropriate (not artificial stars)
  const brDAdded = getClubProfessionalSquad(migrated.players, brDClub.id).filter((p) =>
    p.id.startsWith('p_gen_s1_'),
  );
  assert.equal(brDAdded.length, 22);
  const brDAddedAvg = brDAdded.reduce((s, p) => s + p.overall, 0) / brDAdded.length;
  assert.ok(brDAddedAvg <= 62, `Série D backfill avg OVR too high: ${brDAddedAvg.toFixed(1)}`);

  // Idempotency: migrating again adds ZERO players and keeps exact player IDs
  const idsAfterFirst = Object.keys(migrated.players).sort();
  const seqAfterFirst = migrated.populationSequence;
  const migratedAgain = migrateParsedSave(structuredClone(migrated));
  assert.ok(migratedAgain !== null);
  assert.deepEqual(Object.keys(migratedAgain.players).sort(), idsAfterFirst);
  assert.equal(migratedAgain.populationSequence, seqAfterFirst);
});

test('7. Annual turnover replenishes to >= 32 without duplicates (including after season-end loan returns)', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 20262106 });

  // Place 3 loaned-in players at Palmeiras from Flamengo ending at season 1
  const palmeirasSquad = getClubProfessionalSquad(state.players, 'palmeiras');
  const flamengoSquad = getClubProfessionalSquad(state.players, 'flamengo');
  const toLoan = flamengoSquad.filter((p) => p.position !== 'GOL').slice(0, 3);
  const toRemoveFromPalmeiras = palmeirasSquad.filter((p) => p.position !== 'GOL').slice(0, 3);
  const nextPlayers = { ...state.players };
  for (const r of toRemoveFromPalmeiras) {
    delete nextPlayers[r.id];
  }
  for (let i = 0; i < toLoan.length; i++) {
    const lp = toLoan[i];
    nextPlayers[lp.id] = {
      ...lp,
      clubId: 'palmeiras',
      activeLoan: {
        id: `loan_end_s1_${i}`,
        originClubId: 'flamengo',
        targetClubId: 'palmeiras',
        startSeason: 1,
        startRound: 1,
        endSeason: 1,
        endRound: 32,
        wageSharePct: 100,
        loanFee: 0,
        status: 'active',
        hasBuyOption: false,
        buyOptionFee: 0,
        hasBuyObligation: false,
        obligationTriggered: false,
        appearancesOnLoan: 0,
        goalsOnLoan: 0,
        assistsOnLoan: 0,
        ratingSumOnLoan: 0,
        ratingCountOnLoan: 0,
      } as unknown as Player['activeLoan'],
    };
  }
  state = { ...state, players: nextPlayers };

  // Confirm Palmeiras starts with 32 (including the 3 loaned-in players)
  assert.equal(countClubProfessionalPlayers(state.players, 'palmeiras'), 32);

  const s2 = startNextSeason(state);

  // Every single club must have >= 32 professionals after loan returns + post-loan safeguard
  for (const clubId of Object.keys(s2.clubs)) {
    const count = countClubProfessionalPlayers(s2.players, clubId);
    assert.ok(
      count >= MIN_PROFESSIONAL_SQUAD_SIZE,
      `Club ${clubId} has ${count} professionals after season turnover (expected >= 32)`,
    );
  }

  // No duplicate IDs anywhere in s2.players
  const allIds = Object.keys(s2.players);
  assert.equal(new Set(allIds).size, allIds.length);

  // Re-running ensureMinimumProfessionalSquads or annual replenishment is strictly idempotent
  const repeatEnsure = ensureMinimumProfessionalSquads({
    season: s2.season,
    worldSeed: s2.worldSeed ?? 20262106,
    populationSequence: s2.populationSequence ?? 1,
    clubs: s2.clubs,
    players: s2.players,
    leagues: s2.leagues,
  });
  assert.equal(repeatEnsure.generatedPlayerIds.length, 0);
  assert.equal(repeatEnsure.players, s2.players);

  // Also test running runAnnualWorldPopulationCycle directly leaves all clubs >= 32 and avoids bloat
  const cycleRes = runAnnualWorldPopulationCycle({
    finishedSeason: 2,
    nextSeason: 3,
    worldSeed: s2.worldSeed ?? 20262106,
    populationSequence: s2.populationSequence ?? 1,
    userClubId: s2.userClubId,
    leagues: s2.leagues,
    clubs: s2.clubs,
    players: s2.players,
    scoutReports: s2.scoutReports,
    observedPlayerIds: s2.observedPlayerIds,
    observerReports: s2.observerReports,
  });
  for (const clubId of Object.keys(cycleRes.clubs)) {
    assert.ok(countClubProfessionalPlayers(cycleRes.players, clubId) >= MIN_PROFESSIONAL_SQUAD_SIZE);
  }
});

test('8. Positional distribution is orientative: already-complete skewed squad generates ZERO players', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 20262107 });
  const clubId = 'flamengo';
  const skewedSquad: Player[] = getClubProfessionalSquad(base.players, clubId).map((p) => ({
    ...p,
    position: 'ATA' as Position, // extreme skew: 32 attackers, 0 goalkeepers
  }));

  assert.equal(skewedSquad.length, 32);
  assert.deepEqual(computeProfessionalSquadDeficits(skewedSquad), []);

  const nextPlayers = { ...base.players };
  for (const p of skewedSquad) nextPlayers[p.id] = p;

  const res = ensureMinimumProfessionalSquads({
    season: base.season,
    worldSeed: base.worldSeed ?? 20262107,
    populationSequence: base.populationSequence ?? 1,
    clubs: base.clubs,
    players: nextPlayers,
    leagues: base.leagues,
  });
  assert.equal(res.generatedPlayerIds.length, 0);
  assert.equal(res.players, nextPlayers);
});
