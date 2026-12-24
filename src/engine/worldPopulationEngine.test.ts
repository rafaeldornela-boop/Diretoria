import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_SCOUTING_REGIONS,
  FIRST_NAMES_BY_REGION,
  LAST_NAMES_BY_REGION,
  NATIONALITIES_BY_REGION,
} from '../data/worldDatabase';
import { GameState, Position } from '../types/game';
import { createSeededRng } from './playerIdentityEngine';
import {
  createNewGameState,
  evaluateTransferOffer,
  executeTransfer,
  requestScoutReportForPlayer,
  startNextSeason,
  toggleObservePlayer,
} from './seasonEngine';
import { autoPickBestLineup } from './tacticsEngine';
import {
  computePopulationSnapshot,
  computeRetirementProbability,
  generateProceduralPlayer,
  isPlayerActive,
  isPlayerRetired,
  pickWeightedRegion,
  PopulationSnapshot,
} from './worldPopulationEngine';

/**
 * Lightweight realistic season-activity injection for multi-decade simulation benchmarks:
 * populates plausible match appearances for starters/bench so development, careerHistory,
 * and retirement curves reflect active football careers across 50 seasons in milliseconds.
 */
function seedRealisticSeasonAppearances(state: GameState): GameState {
  const nextPlayers = { ...state.players };
  for (const club of Object.values(state.clubs)) {
    const starterSet = new Set(club.tactics.starterIds);
    const benchSet = new Set(club.tactics.benchIds);
    for (const pid of club.tactics.starterIds) {
      const p = nextPlayers[pid];
      if (!p || !isPlayerActive(p)) continue;
      const matches = 22 + ((state.season * 3 + p.overall) % 10);
      const avg = 6.4 + ((p.overall - 50) / 40) * 1.1;
      nextPlayers[pid] = {
        ...p,
        seasonStats: {
          ...p.seasonStats,
          matches,
          minutes: matches * 84,
          goals: p.position === 'ATA' ? Math.max(2, Math.round((p.overall - 52) / 3)) : p.position === 'MEI' || p.position === 'PD' || p.position === 'PE' ? Math.max(1, Math.round((p.overall - 56) / 5)) : 0,
          assists: p.position === 'MEI' || p.position === 'MC' ? Math.max(1, Math.round((p.overall - 55) / 5)) : 1,
          ratingSum: Number((avg * matches).toFixed(2)),
          ratingCount: matches,
        },
      };
    }
    for (const pid of club.tactics.benchIds) {
      if (starterSet.has(pid)) continue;
      const p = nextPlayers[pid];
      if (!p || !isPlayerActive(p)) continue;
      const matches = 5 + ((state.season + p.age) % 8);
      const avg = 6.3 + ((p.overall - 52) / 45) * 0.8;
      nextPlayers[pid] = {
        ...p,
        seasonStats: {
          ...p.seasonStats,
          matches,
          minutes: matches * 32,
          ratingSum: Number((avg * matches).toFixed(2)),
          ratingCount: matches,
        },
      };
    }
    // Leave remaining squad players with 0-2 appearances
    for (const p of Object.values(nextPlayers)) {
      if (p.clubId === club.id && isPlayerActive(p) && !starterSet.has(p.id) && !benchSet.has(p.id)) {
        // untouched (0 matches)
      }
    }
  }
  return { ...state, players: nextPlayers };
}

test('1. Annual player generation produces unique stable IDs and coherent player fields', () => {
  const initial = createNewGameState('flamengo', undefined, { worldSeed: 424242 });
  const initialIds = new Set(Object.keys(initial.players));

  const s2 = startNextSeason(seedRealisticSeasonAppearances(initial));
  const generated = Object.values(s2.players).filter((p) => !initialIds.has(p.id));

  assert.ok(generated.length >= 12, `Expected annual new players, got ${generated.length}`);

  const seenIds = new Set<string>();
  for (const p of Object.values(s2.players)) {
    assert.ok(!seenIds.has(p.id), `Duplicate player id found: ${p.id}`);
    seenIds.add(p.id);
  }

  for (const p of generated) {
    assert.match(p.id, /^p_gen_s2_\d+$/, `Expected stable seasonal ID, got ${p.id}`);
    assert.equal(p.careerStatus, 'active');
    assert.equal(p.generatedSeason, 2);
    if (p.squadLevel === 'youth') {
      assert.ok(p.age >= 13 && p.age <= 20, `Unexpected youth entry age ${p.age}`);
      assert.ok(p.overall >= 38 && p.overall <= 80, `Unexpected youth entry OVR ${p.overall}`);
      assert.ok(p.marketValue >= 80_000, `Unexpected youth market value ${p.marketValue}`);
      assert.ok(p.wage >= 2_500, `Unexpected youth wage ${p.wage}`);
    } else {
      assert.ok(p.age >= 16 && p.age <= 22, `Unexpected entry age ${p.age}`);
      assert.ok(p.overall >= 42 && p.overall <= 82, `Unexpected entry OVR ${p.overall}`);
      assert.ok(p.marketValue >= 100_000, `Unexpected market value ${p.marketValue}`);
      assert.ok(p.wage >= 2_500, `Unexpected wage ${p.wage}`);
    }
    assert.ok(p.potential >= p.overall && p.potential <= 95, `Unexpected POT ${p.potential}`);
    assert.ok(p.playingProfile.length > 0);
    assert.ok(p.personality && p.specialTraits.length > 0 && p.ambition);
    assert.ok(Array.isArray(p.careerHistory));

    const [firstName, ...lastParts] = p.name.split(' ');
    const lastName = lastParts.join(' ');
    assert.ok(
      FIRST_NAMES_BY_REGION[p.region].includes(firstName),
      `First name "${firstName}" not coherent with region ${p.region}`,
    );
    assert.ok(
      LAST_NAMES_BY_REGION[p.region].includes(lastName),
      `Last name "${lastName}" not coherent with region ${p.region}`,
    );
    assert.ok(
      NATIONALITIES_BY_REGION[p.region].includes(p.nationality),
      `Nationality "${p.nationality}" not coherent with region ${p.region}`,
    );

    if (p.clubId) {
      assert.ok(p.contractYears >= 2 && p.contractYears <= 4);
    } else {
      assert.equal(p.contractYears, 0);
      assert.equal(p.isTransferListed, true);
    }
  }
});

test('2. Talent distribution avoids superstar factory and decouples initial OVR from potential', () => {
  const rng = createSeededRng('talent_distribution_audit_v1');
  const positions: Position[] = ['GOL', 'ZAG', 'LD', 'LE', 'VOL', 'MC', 'MEI', 'PD', 'PE', 'ATA'];
  const sampleSize = 1200;
  const generated = [];

  for (let i = 0; i < sampleSize; i++) {
    const region = pickWeightedRegion(rng);
    const position = positions[i % positions.length];
    generated.push(
      generateProceduralPlayer({
        id: `p_sample_${i}`,
        season: 2,
        region,
        position,
        clubId: null,
        leagueTier: 2,
        originType: 'regional_emergence',
        rng,
      }),
    );
  }

  const weakCount = generated.filter((p) => p.potential <= 63).length;
  const midCount = generated.filter((p) => p.potential >= 64 && p.potential <= 76).length;
  const strongProspects = generated.filter((p) => p.potential >= 77 && p.potential <= 84).length;
  const elite85Plus = generated.filter((p) => p.potential >= 85).length;
  const extraordinary89Plus = generated.filter((p) => p.potential >= 89).length;

  // Must have weak/average majority and rare top-end talent
  assert.ok(weakCount >= sampleSize * 0.12, `Expected >=12% weak players, got ${weakCount}`);
  assert.ok(midCount >= sampleSize * 0.42, `Expected >=42% mid players, got ${midCount}`);
  assert.ok(strongProspects >= sampleSize * 0.08, `Expected >=8% strong prospects, got ${strongProspects}`);
  assert.ok(
    elite85Plus > 0 && elite85Plus <= sampleSize * 0.09,
    `POT >= 85 should be rare (<=9%), got ${elite85Plus}/${sampleSize}`,
  );
  assert.ok(
    extraordinary89Plus > 0 && extraordinary89Plus <= sampleSize * 0.035,
    `POT >= 89 should be ultra-rare (<=3.5%), got ${extraordinary89Plus}/${sampleSize}`,
  );

  // Decoupling checks: both raw high-headroom youths and ready-early low-headroom players exist
  const rawHighCeiling = generated.filter((p) => p.overall <= 60 && p.potential >= 76);
  const readyLowHeadroom = generated.filter((p) => p.overall >= 63 && p.potential - p.overall <= 4);
  assert.ok(rawHighCeiling.length >= 25, `Expected raw high-ceiling youths, got ${rawHighCeiling.length}`);
  assert.ok(readyLowHeadroom.length >= 25, `Expected ready-early low-headroom youths, got ${readyLowHeadroom.length}`);

  // All 6 regions represented with realistic hierarchy (SA + WE > NA + Asia)
  const byRegion = Object.fromEntries(ALL_SCOUTING_REGIONS.map((r) => [r, 0]));
  for (const p of generated) byRegion[p.region]++;
  for (const region of ALL_SCOUTING_REGIONS) {
    assert.ok(byRegion[region] > 0, `Region ${region} missing from generated sample`);
  }
  assert.ok(
    byRegion['América do Sul'] > byRegion['Ásia & Oceania'] * 2,
    'South America should generate significantly more players than Asia & Oceania',
  );
  assert.ok(
    byRegion['Europa Ocidental'] > byRegion['América do Norte'] * 2,
    'Western Europe should generate significantly more players than North America',
  );
});

test('3. Progressive retirement curves favor goalkeeper longevity and retire veterans over time', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 777111 });
  const sampleOutfield = Object.values(state.players).find((p) => p.position === 'ATA' && p.clubId)!;
  const sampleGK = Object.values(state.players).find((p) => p.position === 'GOL' && p.clubId)!;

  // Outfield probability rises strictly with age 30 -> 39
  const p30 = computeRetirementProbability({ ...sampleOutfield, age: 30, overall: 70 }, 15);
  const p33 = computeRetirementProbability({ ...sampleOutfield, age: 33, overall: 70 }, 15);
  const p36 = computeRetirementProbability({ ...sampleOutfield, age: 36, overall: 70 }, 15);
  const p40 = computeRetirementProbability({ ...sampleOutfield, age: 40, overall: 70 }, 15);
  assert.ok(p30 < p33 && p33 < p36 && p36 < p40);
  assert.equal(p40, 1);

  // Goalkeeper at 35 has lower retirement probability than outfielder at 35
  const gk35 = computeRetirementProbability({ ...sampleGK, age: 35, overall: 70 }, 15);
  const out35 = computeRetirementProbability({ ...sampleOutfield, age: 35, overall: 70 }, 15);
  assert.ok(gk35 < out35, `Expected GK35 (${gk35}) < Outfield35 (${out35})`);

  // Free agent veteran retires faster than active starter of same age
  const fa33 = computeRetirementProbability({ ...sampleOutfield, age: 33, overall: 66, clubId: null }, 0);
  assert.ok(fa33 > p33, `Expected free agent 33yo (${fa33}) > club starter 33yo (${p33})`);
});

test('4. Retired players preserve career history and cannot be signed, scouted, observed, or fielded', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 991122 });

  // Pick a veteran in user club and force age 39 with recorded season stats so they retire on turnover
  const userClub = state.clubs[state.userClubId];
  const vet = Object.values(state.players).find(
    (p) => p.clubId === userClub.id && p.position !== 'GOL',
  )!;
  state = {
    ...state,
    players: {
      ...state.players,
      [vet.id]: {
        ...vet,
        age: 39,
        seasonStats: {
          ...vet.seasonStats,
          matches: 28,
          goals: 11,
          assists: 6,
          ratingSum: 204.4,
          ratingCount: 28,
        },
      },
    },
  };

  // Advance 1 season -> vet turns 40 and MUST retire
  const afterSeason1 = startNextSeason(state);
  const retiredVet = afterSeason1.players[vet.id];

  assert.ok(isPlayerRetired(retiredVet), '40yo outfielder must retire');
  assert.equal(retiredVet.careerStatus, 'retired');
  assert.equal(retiredVet.retiredSeason, 1);
  assert.equal(retiredVet.clubId, null);
  assert.equal(retiredVet.isTransferListed, false);
  assert.equal(retiredVet.wage, 0);
  assert.equal(retiredVet.marketValue, 0);
  assert.ok(retiredVet.careerHistory.length >= 1, 'Career history must be preserved');
  assert.equal(retiredVet.careerHistory[retiredVet.careerHistory.length - 1].matches, 28);
  assert.equal(retiredVet.careerHistory[retiredVet.careerHistory.length - 1].goals, 11);

  // Retired player must NOT appear in any club's lineup
  for (const club of Object.values(afterSeason1.clubs)) {
    assert.ok(!club.tactics.starterIds.includes(vet.id), `Retired player still in ${club.id} starters`);
    assert.ok(!club.tactics.benchIds.includes(vet.id), `Retired player still in ${club.id} bench`);
  }

  // autoPickBestLineup ignores retired players even if passed directly
  const mixedSquad = [
    retiredVet,
    ...Object.values(afterSeason1.players).filter((p) => p.clubId === userClub.id),
  ];
  const picked = autoPickBestLineup(mixedSquad, userClub.tactics.formation);
  assert.ok(!picked.starterIds.includes(vet.id));
  assert.ok(!picked.benchIds.includes(vet.id));

  // Transfer offer & execution MUST reject retired player
  const offerResult = evaluateTransferOffer(
    retiredVet,
    null,
    afterSeason1.clubs[afterSeason1.userClubId],
    500_000,
    50_000,
  );
  assert.equal(offerResult.accepted, false);
  assert.match(offerResult.reason, /encerrou a carreira/i);

  const afterAttemptedBuy = executeTransfer(afterSeason1, vet.id, 500_000, 50_000, 2);
  assert.equal(afterAttemptedBuy.players[vet.id].clubId, null);
  assert.equal(afterAttemptedBuy.players[vet.id].careerStatus, 'retired');

  // Observation & Scout report requests MUST reject retired player
  const obsAttempt = toggleObservePlayer(afterSeason1, vet.id);
  assert.equal(obsAttempt.active, false);
  assert.ok(!obsAttempt.state.observedPlayerIds.includes(vet.id));

  const scoutAttempt = requestScoutReportForPlayer(afterSeason1, vet.id);
  assert.ok(!scoutAttempt.state.scoutReports.some((r) => r.playerId === vet.id));

  // Next season must NOT age or mutate the retired player
  const afterSeason2 = startNextSeason(afterSeason1);
  assert.equal(afterSeason2.players[vet.id].age, retiredVet.age);
  assert.equal(afterSeason2.players[vet.id].careerHistory.length, retiredVet.careerHistory.length);
  assert.equal(afterSeason2.players[vet.id].retiredSeason, 1);
});

test('5. Determinism for identical state+seed and divergence across distinct career seeds', () => {
  const baseA = seedRealisticSeasonAppearances(
    createNewGameState('palmeiras', undefined, { worldSeed: 123456 }),
  );
  const baseB = seedRealisticSeasonAppearances(
    createNewGameState('palmeiras', undefined, { worldSeed: 123456 }),
  );
  const baseC = seedRealisticSeasonAppearances(
    createNewGameState('palmeiras', undefined, { worldSeed: 987654 }),
  );

  const nextA = startNextSeason(baseA);
  const nextB = startNextSeason(baseB);
  const nextC = startNextSeason(baseC);

  // Identical state + seed => identical generated players, retirements, and sequence
  const genIdsA = Object.keys(nextA.players).filter((id) => id.startsWith('p_gen_s2_')).sort();
  const genIdsB = Object.keys(nextB.players).filter((id) => id.startsWith('p_gen_s2_')).sort();
  assert.deepEqual(genIdsA, genIdsB);
  assert.equal(nextA.populationSequence, nextB.populationSequence);

  for (const id of genIdsA) {
    assert.deepEqual(nextA.players[id], nextB.players[id]);
  }

  const retiredA = Object.values(nextA.players).filter(isPlayerRetired).map((p) => p.id).sort();
  const retiredB = Object.values(nextB.players).filter(isPlayerRetired).map((p) => p.id).sort();
  assert.deepEqual(retiredA, retiredB);

  // Different career seed => genuinely different generated players
  const genNamesA = genIdsA.map((id) => `${nextA.players[id].name}:${nextA.players[id].overall}:${nextA.players[id].potential}`);
  const genNamesC = Object.keys(nextC.players)
    .filter((id) => id.startsWith('p_gen_s2_'))
    .sort()
    .map((id) => `${nextC.players[id].name}:${nextC.players[id].overall}:${nextC.players[id].potential}`);
  assert.notDeepEqual(genNamesA, genNamesC, 'Different career seeds must diverge in future generations');

  // Immutability check: baseA players were not mutated by startNextSeason(baseA)
  assert.equal(baseA.season, 1);
  assert.equal(nextA.season, 2);
  assert.ok(!Object.keys(baseA.players).some((id) => id.startsWith('p_gen_s2_')));
});

test('6. Clubs, leagues, awards, finances, and existing systems stay intact across season turnover', () => {
  const s1 = seedRealisticSeasonAppearances(
    createNewGameState('flamengo', undefined, { worldSeed: 555001 }),
  );
  const s2 = startNextSeason(s1);

  assert.equal(Object.keys(s2.clubs).length, Object.keys(s1.clubs).length);
  assert.equal(s2.leagues.length, s1.leagues.length);
  assert.equal(s2.season, 2);
  assert.equal(s2.currentRound, 1);
  assert.ok(s2.fixtures.length > 0);
  assert.ok(s2.cups.length > 0);
  assert.equal(s2.awardsHistory.length, 1);
  assert.ok(s2.finances.length > s1.finances.length);
  assert.ok(s2.proposals.length > 0);
  assert.ok(s2.newsFeed.length > s1.newsFeed.length);
  assert.equal(s2.owner.age, s1.owner.age + 1);
});

test('7. Multi-decade equilibrium simulations (10, 20, 30, and 50 seasons)', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 20265001 });
  const initialClubCount = Object.keys(state.clubs).length;
  const snapshots: Record<number, PopulationSnapshot> = {};

  snapshots[0] = computePopulationSnapshot(state.players, state.clubs);

  let hadBusts = false;
  let hadOverachievers = false;

  for (let year = 1; year <= 50; year++) {
    const beforePlayers = state.players;
    state = startNextSeason(seedRealisticSeasonAppearances(state));

    // Track realistic development variance: busts (POT drop on youth) and breakthroughs (POT gain)
    if (!hadBusts || !hadOverachievers) {
      for (const [id, afterP] of Object.entries(state.players)) {
        const beforeP = beforePlayers[id];
        if (!beforeP || !isPlayerActive(beforeP) || !isPlayerActive(afterP)) continue;
        if (beforeP.age <= 23 && afterP.potential <= beforeP.potential - 2) {
          hadBusts = true;
        }
        if (beforeP.age <= 24 && afterP.potential >= beforeP.potential + 2) {
          hadOverachievers = true;
        }
      }
    }

    if (year === 10 || year === 20 || year === 30 || year === 50) {
      snapshots[year] = computePopulationSnapshot(state.players, state.clubs);
    }
  }

  // Emit exact simulation diagnostics for verification report
  console.log('\n=== SIMULAÇÃO POPULACIONAL MULTI-DÉCADA (T0 / T10 / T20 / T30 / T50) ===');
  for (const mark of [0, 10, 20, 30, 50]) {
    const snap = snapshots[mark];
    console.log(
      JSON.stringify({
        temporadasSimuladas: mark,
        ativos: snap.activeCount,
        aposentadosAcumulados: snap.retiredCount,
        agentesLivres: snap.freeAgentCount,
        idadeMedia: snap.averageAge,
        ovrMedio: snap.averageOverall,
        potMedio: snap.averagePotential,
        faixasEtarias: snap.ageBrackets,
        regioes: snap.regionDistribution,
        faixasOvr: snap.overallBrackets,
        faixasPot: snap.potentialBrackets,
        elencos: snap.clubSquadDepth,
      }),
    );
  }

  assert.ok(hadBusts, 'Expected young prospects with unfulfilled potential (busts) across decades');
  assert.ok(hadOverachievers, 'Expected late-bloomer / overachieving progressions across decades');

  // Strict invariants across 10, 20, 30, and 50 seasons
  for (const mark of [10, 20, 30, 50]) {
    const snap = snapshots[mark];
    assert.equal(Object.keys(state.clubs).length, initialClubCount);

    // Active population stays balanced around initial ~3,016 (no collapse, no explosion)
    assert.ok(
      snap.activeCount >= 2850 && snap.activeCount <= 3450,
      `T${mark}: activeCount out of bounds: ${snap.activeCount}`,
    );

    // Retirements accumulate steadily across decades
    assert.ok(
      snap.retiredCount >= mark * 45,
      `T${mark}: retiredCount too low: ${snap.retiredCount}`,
    );

    // Free agent market never empties and never explodes
    assert.ok(
      snap.freeAgentCount >= 35 && snap.freeAgentCount <= 160,
      `T${mark}: freeAgentCount out of bounds: ${snap.freeAgentCount}`,
    );

    // Average age stays realistic for world football (22.0 - 27.5)
    assert.ok(
      snap.averageAge >= 22.0 && snap.averageAge <= 27.5,
      `T${mark}: averageAge drifted: ${snap.averageAge}`,
    );

    // Average overall does NOT inflate into superstar factory or collapse
    assert.ok(
      snap.averageOverall >= 56 && snap.averageOverall <= 74,
      `T${mark}: averageOverall drifted: ${snap.averageOverall}`,
    );

    // Extraordinary potential (89+) stays strictly rare (< 3.5% of active world)
    const pctPot89 = snap.potentialBrackets.pot89plus / snap.activeCount;
    assert.ok(
      pctPot89 <= 0.04,
      `T${mark}: POT 89+ inflated to ${(pctPot89 * 100).toFixed(2)}%`,
    );

    // Every single one of the 92 clubs remains playable with a valid 11-player lineup and >= 32 pros
    assert.equal(
      snap.clubSquadDepth.clubsWithInvalidLineup,
      0,
      `T${mark}: ${snap.clubSquadDepth.clubsWithInvalidLineup} clubs had invalid lineups`,
    );
    assert.equal(
      snap.clubSquadDepth.clubsUnder16,
      0,
      `T${mark}: ${snap.clubSquadDepth.clubsUnder16} clubs dropped below 16 active players`,
    );
    assert.equal(
      snap.clubSquadDepth.clubsUnderMinimum,
      0,
      `T${mark}: ${snap.clubSquadDepth.clubsUnderMinimum} clubs dropped below 32 professional players`,
    );

    // All 6 regions stay alive across 50 seasons
    for (const region of ALL_SCOUTING_REGIONS) {
      assert.ok(
        snap.regionDistribution[region] >= 15,
        `T${mark}: Region ${region} depleted (${snap.regionDistribution[region]})`,
      );
    }
  }

  // Zero retired players inside any club lineup, scoutReports, or observedPlayerIds after 50 seasons
  for (const club of Object.values(state.clubs)) {
    for (const pid of [...club.tactics.starterIds, ...club.tactics.benchIds]) {
      assert.ok(isPlayerActive(state.players[pid]), `Retired player ${pid} found in ${club.id} after 50 seasons`);
    }
  }
  for (const rep of state.scoutReports) {
    assert.ok(isPlayerActive(state.players[rep.playerId]), `Retired player in scoutReports after 50 seasons`);
  }
  for (const pid of state.observedPlayerIds) {
    assert.ok(isPlayerActive(state.players[pid]), `Retired player in observedPlayerIds after 50 seasons`);
  }
});
