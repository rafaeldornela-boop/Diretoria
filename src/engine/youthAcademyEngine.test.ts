import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FIRST_NAMES_BY_REGION,
  LAST_NAMES_BY_REGION,
  NATIONALITIES_BY_REGION,
} from '../data/worldDatabase';
import { GameState, Player, YouthCategoryId } from '../types/game';
import { createSeededRng } from './playerIdentityEngine';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  startNextSeason,
} from './seasonEngine';
import { autoPickBestLineup } from './tacticsEngine';
import {
  computePopulationSnapshot,
  isPlayerActive,
  isPlayerRetired,
  isSeniorSquadPlayer,
  isUnattachedYouth,
  isYouthAcademyPlayer,
} from './worldPopulationEngine';
import {
  buildClubYouthAcademy,
  buildYouthCategoryStaff,
  canAssignYouthToCategory,
  computeClubYouthWeeklyCost,
  developYouthPlayerForSeason,
  enrollYouthPlayerInAcademy,
  getClubYouthPlayers,
  getYouthFacilityUpgradeCost,
  getYouthInfrastructureSpec,
  getYouthObservableAssessment,
  migrateYouthAcademyState,
  moveYouthPlayerCategory,
  offerYouthContract,
  promoteYouthPlayerToSenior,
  releaseYouthPlayer,
  replenishAnnualYouthIntakes,
  runAnnualYouthDevelopmentAndAI,
  syncClubYouthAcademyWithFacilities,
  updateYouthCategoryStaffTier,
  upgradeClubYouthInfrastructure,
  YOUTH_CATEGORY_ORDER,
  YOUTH_CATEGORY_SPECS,
} from './youthAcademyEngine';

function seedSeasonAppearances(state: GameState): GameState {
  const nextPlayers = { ...state.players };
  for (const club of Object.values(state.clubs)) {
    const starterSet = new Set(club.tactics.starterIds);
    for (const pid of club.tactics.starterIds) {
      const p = nextPlayers[pid];
      if (!p || !isSeniorSquadPlayer(p)) continue;
      const matches = 22 + ((state.season * 3 + p.overall) % 10);
      const avg = 6.45 + ((p.overall - 50) / 40) * 1.05;
      nextPlayers[pid] = {
        ...p,
        seasonStats: {
          ...p.seasonStats,
          matches,
          minutes: matches * 84,
          goals: p.position === 'ATA' ? Math.max(2, Math.round((p.overall - 52) / 3)) : 1,
          assists: p.position === 'MEI' || p.position === 'MC' ? 4 : 1,
          ratingSum: Number((avg * matches).toFixed(2)),
          ratingCount: matches,
        },
      };
    }
    for (const pid of club.tactics.benchIds) {
      if (starterSet.has(pid)) continue;
      const p = nextPlayers[pid];
      if (!p || !isSeniorSquadPlayer(p)) continue;
      const matches = 6 + ((state.season + p.age) % 7);
      nextPlayers[pid] = {
        ...p,
        seasonStats: {
          ...p.seasonStats,
          matches,
          minutes: matches * 32,
          ratingSum: Number((6.4 * matches).toFixed(2)),
          ratingCount: matches,
        },
      };
    }
  }
  return { ...state, players: nextPlayers };
}

test('1. Four categories exist and progressive infrastructure levels unlock categories and capacity', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 101001 });
  const baseClub = state.clubs[state.userClubId];

  const expectedUnlocks: Record<number, YouthCategoryId[]> = {
    1: ['sub20'],
    2: ['sub17', 'sub20'],
    3: ['sub17', 'sub18', 'sub20'],
    4: ['sub15', 'sub17', 'sub18', 'sub20'],
    5: ['sub15', 'sub17', 'sub18', 'sub20'],
  };

  let prevCap = 0;
  let prevMaint = 0;
  let prevDevMult = 0;
  let prevRetention = -1;

  for (const level of [1, 2, 3, 4, 5]) {
    const spec = getYouthInfrastructureSpec(level);
    const clubAtLevel = syncClubYouthAcademyWithFacilities({
      ...baseClub,
      facilities: { ...baseClub.facilities, youth: level },
      youthAcademy: undefined,
    });
    const academy = clubAtLevel.youthAcademy!;
    assert.ok(academy, `Level ${level} must build youthAcademy`);

    for (const catId of YOUTH_CATEGORY_ORDER) {
      const cat = academy.categories[catId];
      assert.ok(cat, `Category ${catId} missing at level ${level}`);
      assert.equal(cat.active, expectedUnlocks[level].includes(catId));
      assert.equal(cat.maxCapacity, spec.capacityPerCategory);
      assert.ok(cat.staff.headName.length > 3);
      assert.ok(cat.trainingLevel >= 28 && cat.trainingLevel <= 99);
      if (cat.active) {
        assert.ok(cat.weeklyOperationalCost > 0);
      } else {
        assert.equal(cat.weeklyOperationalCost, 0);
      }
    }

    assert.ok(spec.capacityPerCategory > prevCap, `Capacity should rise at level ${level}`);
    assert.ok(spec.weeklyMaintenance > prevMaint, `Maintenance should rise at level ${level}`);
    assert.ok(spec.devMultiplier > prevDevMult, `Dev multiplier should rise at level ${level}`);
    assert.ok(spec.retentionBonus > prevRetention, `Retention bonus should rise at level ${level}`);
    prevCap = spec.capacityPerCategory;
    prevMaint = spec.weeklyMaintenance;
    prevDevMult = spec.devMultiplier;
    prevRetention = spec.retentionBonus;
  }
});

test('2. Youth generation reuses worldPopulationEngine with category-coherent ages and attributes', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 202002 });
  const club = syncClubYouthAcademyWithFacilities({
    ...state.clubs[state.userClubId],
    facilities: { ...state.clubs[state.userClubId].facilities, youth: 5 },
  });
  const rng = createSeededRng('youth_gen_test_v1');

  for (const catId of YOUTH_CATEGORY_ORDER) {
    const spec = YOUTH_CATEGORY_SPECS[catId];
    const roster: Player[] = [];
    for (let i = 0; i < 8; i++) {
      const yp = enrollYouthPlayerInAcademy({
        id: `p_test_${catId}_${i}`,
        season: 1,
        club,
        leagueTier: 1,
        categoryId: catId,
        existingCategoryRoster: roster,
        originSource: 'club_academy',
        rng,
      });
      assert.ok(yp, `Failed to enroll youngster in ${catId}`);
      assert.equal(isYouthAcademyPlayer(yp), true);
      assert.equal(isSeniorSquadPlayer(yp), false);
      assert.equal(yp.squadLevel, 'youth');
      assert.equal(yp.youthCategory, catId);
      assert.equal(yp.originType, 'club_youth_intake');
      assert.equal(yp.youthOriginSource, 'club_academy');
      assert.ok(
        yp.age >= spec.minAge && yp.age <= spec.maxAge,
        `${catId} generated out-of-range age ${yp.age}`,
      );
      assert.ok(yp.potential >= yp.overall && yp.potential <= 95);
      assert.ok(yp.playingProfile.length > 0);
      assert.ok(yp.personality && yp.specialTraits.length > 0);

      const [firstName, ...lastParts] = yp.name.split(' ');
      const lastName = lastParts.join(' ');
      assert.ok(FIRST_NAMES_BY_REGION[yp.region].includes(firstName));
      assert.ok(LAST_NAMES_BY_REGION[yp.region].includes(lastName));
      assert.ok(NATIONALITIES_BY_REGION[yp.region].includes(yp.nationality));

      if (yp.position === 'GOL') {
        assert.ok(yp.attributes.goalkeeping > yp.attributes.finishing);
      }
      roster.push(yp);
    }
    // Position balancing ensures at least 1 goalkeeper in an 8-player category
    assert.ok(roster.some((p) => p.position === 'GOL'), `${catId} should include a GK`);
  }
});

test('3. Category maximum capacity limits are strictly enforced on intake and manual moves', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 303003 });
  const club = syncClubYouthAcademyWithFacilities({
    ...state.clubs[state.userClubId],
    facilities: { ...state.clubs[state.userClubId].facilities, youth: 4 },
  });
  state = { ...state, clubs: { ...state.clubs, [club.id]: club } };

  const sub20Cap = club.youthAcademy!.categories.sub20.maxCapacity;
  const sub20Roster = getClubYouthPlayers(state.players, club.id, 'sub20');
  const rng = createSeededRng('cap_test');
  const workingPlayers = { ...state.players };
  let workingRoster = [...sub20Roster];

  // Fill Sub-20 to exact max capacity
  let seq = 1;
  while (workingRoster.length < sub20Cap) {
    const yp = enrollYouthPlayerInAcademy({
      id: `p_cap_fill_${seq++}`,
      season: 1,
      club,
      leagueTier: 1,
      categoryId: 'sub20',
      existingCategoryRoster: workingRoster,
      rng,
    });
    assert.ok(yp);
    workingPlayers[yp.id] = yp;
    workingRoster.push(yp);
  }
  assert.equal(workingRoster.length, sub20Cap);

  // Attempting to enroll one more must return null
  const overflow = enrollYouthPlayerInAcademy({
    id: 'p_cap_overflow',
    season: 1,
    club,
    leagueTier: 1,
    categoryId: 'sub20',
    existingCategoryRoster: workingRoster,
    rng,
  });
  assert.equal(overflow, null, 'Must reject enrollment beyond maxCapacity');

  // Attempting to manually move a 17yo from Sub-18 into full Sub-20 must fail
  const sub18Candidate = getClubYouthPlayers(workingPlayers, club.id, 'sub18')[0];
  assert.ok(sub18Candidate, 'Expected Sub-18 player');
  const fullState: GameState = {
    ...state,
    players: {
      ...workingPlayers,
      [sub18Candidate.id]: { ...sub18Candidate, age: 18 },
    },
  };
  const moveAttempt = moveYouthPlayerCategory(fullState, sub18Candidate.id, 'sub20');
  assert.equal(moveAttempt.ok, false);
  assert.match(moveAttempt.message, /capacidade máxima/i);

  // Replenishing annual intakes must also respect maxCapacity
  const afterIntake = replenishAnnualYouthIntakes({
    nextSeason: 2,
    worldSeed: 303003,
    populationSequence: 5000,
    userClubId: state.userClubId,
    leagues: state.leagues,
    clubs: fullState.clubs,
    players: fullState.players,
  });
  const sub20After = getClubYouthPlayers(afterIntake.players, club.id, 'sub20');
  assert.ok(sub20After.length <= sub20Cap, `Sub-20 exceeded cap: ${sub20After.length} > ${sub20Cap}`);
});

test('4. Youth development responds to staff quality, infrastructure, personality, and playing minutes', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 404004 });
  const baseClub = state.clubs[state.userClubId];

  const eliteClub = syncClubYouthAcademyWithFacilities({
    ...baseClub,
    facilities: { ...baseClub.facilities, youth: 5 },
    youthAcademy: undefined,
  });
  eliteClub.youthAcademy!.categories.sub18.staff = buildYouthCategoryStaff(
    eliteClub,
    'sub18',
    'especialista',
    'elite',
  );

  const weakClub = syncClubYouthAcademyWithFacilities({
    ...baseClub,
    facilities: { ...baseClub.facilities, youth: 1 },
    youthAcademy: undefined,
  });
  weakClub.youthAcademy!.categories.sub18.staff = buildYouthCategoryStaff(
    weakClub,
    'sub18',
    'basica',
    'weak',
  );

  const templateYouth = getClubYouthPlayers(state.players, baseClub.id)[0];
  assert.ok(templateYouth);

  const elitePlayerBase: Player = {
    ...templateYouth,
    age: 16,
    overall: 55,
    potential: 80,
    youthCategory: 'sub18',
    specialTraits: ['Profissional exemplar'],
    personality: {
      archetype: 'Profissional Exemplar',
      professionalism: 88,
      ambition: 82,
      loyalty: 72,
      temperament: 78,
      consistency: 85,
      composure: 78,
    },
  };

  const weakPlayerBase: Player = {
    ...templateYouth,
    age: 16,
    overall: 55,
    potential: 80,
    youthCategory: 'sub18',
    specialTraits: ['Inconsistente', 'Temperamental'],
    personality: {
      archetype: 'Irregular',
      professionalism: 42,
      ambition: 50,
      loyalty: 55,
      temperament: 44,
      consistency: 42,
      composure: 48,
    },
  };

  const trials = 260;
  let eliteGainSum = 0;
  let weakGainSum = 0;
  let eliteStalls = 0;
  let weakStalls = 0;

  for (let i = 0; i < trials; i++) {
    const rngA = createSeededRng(`dev_compare_elite_${i}`);
    const rngB = createSeededRng(`dev_compare_weak_${i}`);

    const resA = developYouthPlayerForSeason({
      player: elitePlayerBase,
      club: eliteClub,
      categoryState: eliteClub.youthAcademy!.categories.sub18,
      categoryRosterSize: 13, // healthy minutes
      finishedSeason: 1,
      rng: rngA,
    });
    const resB = developYouthPlayerForSeason({
      player: weakPlayerBase,
      club: weakClub,
      categoryState: weakClub.youthAcademy!.categories.sub18,
      categoryRosterSize: 24, // crowded roster -> fewer minutes
      finishedSeason: 1,
      rng: rngB,
    });

    eliteGainSum += resA.player.overall - elitePlayerBase.overall;
    weakGainSum += resB.player.overall - weakPlayerBase.overall;
    if (resA.entry.trend === 'estagnada') eliteStalls++;
    if (resB.entry.trend === 'estagnada') weakStalls++;
  }

  const avgElite = eliteGainSum / trials;
  const avgWeak = weakGainSum / trials;
  assert.ok(
    avgElite > avgWeak + 0.7,
    `Expected elite environment+mentality avg gain (${avgElite.toFixed(2)}) > weak (${avgWeak.toFixed(2)})`,
  );
  assert.ok(
    eliteStalls < weakStalls,
    `Expected fewer stalls in elite environment (${eliteStalls}) than weak (${weakStalls})`,
  );
});

test('5. Non-linear youth development produces busts, surprises, position changes, traits, and fallible observable assessments', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 505005 });
  const club = syncClubYouthAcademyWithFacilities({
    ...state.clubs[state.userClubId],
    facilities: { ...state.clubs[state.userClubId].facilities, youth: 4 },
  });

  const rng = createSeededRng('nonlinear_cohort_v1');
  const cohort: Player[] = [];
  for (let i = 0; i < 240; i++) {
    const p = enrollYouthPlayerInAcademy({
      id: `p_nl_${i}`,
      season: 1,
      club,
      leagueTier: 1,
      categoryId: i % 2 === 0 ? 'sub17' : 'sub18',
      existingCategoryRoster: cohort.slice(-12),
      ageOverride: 15 + (i % 3),
      rng,
    });
    assert.ok(p);
    cohort.push(p);
  }

  let stallsWithPotDrop = 0;
  let surprisesWithPotRise = 0;
  let acceleratedCount = 0;
  let steadyCount = 0;
  let slowCount = 0;
  let posChanges = 0;
  let gkShifted = false;
  let traitsDeveloped = 0;

  for (const baseP of cohort) {
    let cur = baseP;
    for (let yr = 1; yr <= 2; yr++) {
      const beforePot = cur.potential;
      const wasGK = cur.position === 'GOL';
      const { player: after, entry } = developYouthPlayerForSeason({
        player: cur,
        club,
        categoryState: club.youthAcademy!.categories[cur.youthCategory || 'sub17'],
        categoryRosterSize: 16,
        finishedSeason: yr,
        rng,
      });

      if (entry.trend === 'estagnada' && after.potential < beforePot) stallsWithPotDrop++;
      if (entry.trend === 'surpresa' && after.potential > beforePot) surprisesWithPotRise++;
      if (entry.trend === 'acelerada') acceleratedCount++;
      if (entry.trend === 'constante') steadyCount++;
      if (entry.trend === 'lenta') slowCount++;
      if (entry.positionChange) posChanges++;
      if (wasGK && after.position !== 'GOL') gkShifted = true;
      if (entry.traitDeveloped) traitsDeveloped++;

      cur = after;
    }
  }

  assert.ok(stallsWithPotDrop >= 20, `Expected stalled/busted promises, got ${stallsWithPotDrop}`);
  assert.ok(surprisesWithPotRise >= 8, `Expected positive surprises, got ${surprisesWithPotRise}`);
  assert.ok(acceleratedCount >= 10, `Expected accelerated growth, got ${acceleratedCount}`);
  assert.ok(steadyCount >= 20, `Expected steady growth, got ${steadyCount}`);
  assert.ok(slowCount >= 10, `Expected slow growth, got ${slowCount}`);
  assert.ok(posChanges >= 3, `Expected organic youth position changes, got ${posChanges}`);
  assert.equal(gkShifted, false, 'Goalkeepers must never change to outfield positions');
  assert.ok(traitsDeveloped >= 5, `Expected individual trait development, got ${traitsDeveloped}`);

  // Observable assessment returns qualitative bands and 0-100 internal ranges (formatted 0-10 in UI) with nonzero uncertainty
  const assessments = cohort.slice(0, 40).map((p) => getYouthObservableAssessment(p, club, 1));
  for (const a of assessments) {
    assert.ok(a.estimatedPotentialBand.length > 0);
    assert.ok(a.uncertaintyTenScale > 0 && a.uncertaintyTenScale <= 3.0);
    assert.ok(a.attributeRanges.passing.min <= a.attributeRanges.passing.max);
    assert.ok(a.attributeRanges.passing.max <= 100);
  }
});

test('6. Age-based category progression works with overlap and NEVER auto-promotes user youth to senior', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 606006 });
  const club = syncClubYouthAcademyWithFacilities({
    ...state.clubs[state.userClubId],
    facilities: { ...state.clubs[state.userClubId].facilities, youth: 5 },
  });
  state = { ...state, clubs: { ...state.clubs, [club.id]: club } };

  // Overlap rules check
  assert.equal(canAssignYouthToCategory(15, 'sub15', true), true);
  assert.equal(canAssignYouthToCategory(15, 'sub17', true), true);
  assert.equal(canAssignYouthToCategory(17, 'sub20', true), true); // early promotion allowed
  assert.equal(canAssignYouthToCategory(13, 'sub20', true), false); // impossible jump rejected

  // Pick a Sub-15 player aged 15 and a Sub-20 player aged 20 in user club
  const sub15Player = getClubYouthPlayers(state.players, club.id, 'sub15')[0];
  const sub20Player = getClubYouthPlayers(state.players, club.id, 'sub20')[0];
  assert.ok(sub15Player && sub20Player);

  // Clear some space in Sub-17 so the 15yo -> 16yo transition always has room
  const nextPlayers = { ...state.players };
  for (const p of getClubYouthPlayers(nextPlayers, club.id, 'sub17').slice(0, 4)) {
    delete nextPlayers[p.id];
  }

  nextPlayers[sub15Player.id] = { ...sub15Player, age: 15, youthCategory: 'sub15' };
  nextPlayers[sub20Player.id] = { ...sub20Player, age: 20, youthCategory: 'sub20', overall: 78 };

  const phaseA = runAnnualYouthDevelopmentAndAI({
    finishedSeason: 1,
    nextSeason: 2,
    worldSeed: 606006,
    userClubId: state.userClubId,
    leagues: state.leagues,
    clubs: state.clubs,
    players: nextPlayers,
  });

  // 15yo turned 16 -> progressed from Sub-15 to Sub-17 automatically
  const movedYoungster = phaseA.players[sub15Player.id];
  assert.equal(movedYoungster.age, 16);
  assert.equal(movedYoungster.squadLevel, 'youth');
  assert.equal(movedYoungster.youthCategory, 'sub17');

  // 20yo turned 21 in user Sub-20 -> MUST NOT be auto-promoted to senior; stays in Sub-20 with 1-year grace alert
  const agedSub20 = phaseA.players[sub20Player.id];
  assert.equal(agedSub20.age, 21);
  assert.equal(agedSub20.squadLevel, 'youth', 'User youth player must NOT be auto-promoted by age');
  assert.equal(agedSub20.youthCategory, 'sub20');
  assert.equal(agedSub20.ageLimitWarning, true);

  // One more season without promotion (21 -> 22): exits Sub-20 automatically into free agency (never ages forever in Sub-20)
  const phaseB = runAnnualYouthDevelopmentAndAI({
    finishedSeason: 2,
    nextSeason: 3,
    worldSeed: 606006,
    userClubId: state.userClubId,
    leagues: state.leagues,
    clubs: phaseA.clubs,
    players: phaseA.players,
  });
  const exitedSub20 = phaseB.players[sub20Player.id];
  assert.ok(exitedSub20, 'High-overall 22yo exiting Sub-20 should enter free agency');
  assert.equal(exitedSub20.age, 22);
  assert.equal(exitedSub20.clubId, null);
  assert.equal(exitedSub20.squadLevel, 'senior');
  assert.equal(isYouthAcademyPlayer(exitedSub20), false);
});

test('7. Promotion to senior squad preserves exact Player ID, identity, history, and avoids duplication', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 707007 });
  const clubId = state.userClubId;
  const sub20Player = getClubYouthPlayers(state.players, clubId, 'sub20')[0];
  assert.ok(sub20Player);

  // Test under-15 rejection
  const young14: Player = { ...sub20Player, id: 'p_young_14_test', age: 14, youthCategory: 'sub15' };
  const stateWith14 = { ...state, players: { ...state.players, [young14.id]: young14 } };
  const reject14 = promoteYouthPlayerToSenior(stateWith14, young14.id);
  assert.equal(reject14.ok, false);

  // Add a dummy history entry & strong overall so we verify lineup eligibility + preservation
  const preCount = Object.keys(state.players).length;
  const enrichedYouth: Player = {
    ...sub20Player,
    age: 18,
    overall: 85,
    potential: 89,
    careerHistory: [
      {
        season: 1,
        clubName: state.clubs[clubId].name,
        leagueName: 'Base · Sub-20',
        matches: 18,
        goals: 7,
        assists: 4,
        avgRating: 7.4,
        xg: 0,
      },
    ],
  };
  state = { ...state, players: { ...state.players, [sub20Player.id]: enrichedYouth } };

  const res = promoteYouthPlayerToSenior(state, sub20Player.id);
  assert.equal(res.ok, true);
  assert.equal(Object.keys(res.state.players).length, preCount, 'Promotion must not create a duplicate player');

  const promoted = res.state.players[sub20Player.id];
  assert.equal(promoted.id, sub20Player.id);
  assert.equal(promoted.name, sub20Player.name);
  assert.equal(promoted.squadLevel, 'senior');
  assert.equal(promoted.youthCategory, undefined);
  assert.equal(promoted.isHomegrown, true);
  assert.equal(promoted.youthContractType, 'profissional');
  assert.equal(promoted.careerHistory.length, 1);
  assert.equal(isSeniorSquadPlayer(promoted), true);
  assert.equal(isYouthAcademyPlayer(promoted), false);

  // Senior lineup picker now sees and selects the promoted player
  const clubPlayers = Object.values(res.state.players).filter((p) => p.clubId === clubId);
  const lineup = autoPickBestLineup(clubPlayers, res.state.clubs[clubId].tactics.formation);
  assert.ok(
    lineup.starterIds.includes(promoted.id) || lineup.benchIds.includes(promoted.id),
    'Promoted 85 OVR player must be eligible and picked in senior lineup',
  );
  // Meanwhile remaining youth academy players must NEVER enter senior lineup
  for (const pid of [...lineup.starterIds, ...lineup.benchIds]) {
    assert.equal(isSeniorSquadPlayer(res.state.players[pid]), true);
  }
});

test('8. Release respects age/contract rules and youth contract offers enforce minimum pro age', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 808008 });
  const clubId = state.userClubId;
  const youth = getClubYouthPlayers(state.players, clubId);
  assert.ok(youth.length >= 2);

  const older = youth[0];
  const younger = youth[1];
  state = {
    ...state,
    players: {
      ...state.players,
      [older.id]: { ...older, age: 18, youthCategory: 'sub20' },
      [younger.id]: { ...younger, age: 15, youthCategory: 'sub15' },
    },
  };

  // Contract rules: 15yo cannot sign pro contract, CAN sign formacao; 18yo CAN sign pro contract
  const rejectPro15 = offerYouthContract(state, younger.id, 'profissional', 3);
  assert.equal(rejectPro15.ok, false);
  const okForm15 = offerYouthContract(state, younger.id, 'formacao', 3);
  assert.equal(okForm15.ok, true);
  assert.equal(okForm15.state.players[younger.id].youthContractType, 'formacao');

  const okPro18 = offerYouthContract(okForm15.state, older.id, 'profissional', 4);
  assert.equal(okPro18.ok, true);
  assert.equal(okPro18.state.players[older.id].youthContractType, 'profissional');
  assert.equal(okPro18.state.players[older.id].contractYears, 4);

  // Renewing an expiring pro youth contract extends contractYears cleanly
  const expiringState: GameState = {
    ...okPro18.state,
    players: {
      ...okPro18.state.players,
      [older.id]: { ...okPro18.state.players[older.id], contractYears: 1 },
    },
  };
  const renewedPro18 = offerYouthContract(expiringState, older.id, 'profissional', 4);
  assert.equal(renewedPro18.ok, true);
  assert.equal(renewedPro18.state.players[older.id].contractYears, 4);

  // Release 18yo -> free agent market
  const relOlder = releaseYouthPlayer(renewedPro18.state, older.id);
  assert.equal(relOlder.ok, true);
  const pOlder = relOlder.state.players[older.id];
  assert.equal(pOlder.clubId, null);
  assert.equal(pOlder.squadLevel, 'senior');
  assert.equal(pOlder.isTransferListed, true);
  assert.equal(pOlder.contractYears, 0);

  // Release 15yo -> unattached amateur youth (NOT adult free agent market)
  const relYounger = releaseYouthPlayer(relOlder.state, younger.id);
  assert.equal(relYounger.ok, true);
  const pYounger = relYounger.state.players[younger.id];
  assert.equal(pYounger.clubId, null);
  assert.equal(pYounger.squadLevel, 'youth');
  assert.equal(pYounger.isTransferListed, false);
  assert.equal(pYounger.wage, 0);
  assert.equal(isUnattachedYouth(pYounger), true);
  assert.equal(isSeniorSquadPlayer(pYounger), false);
});

test('9. Career history preserves youth academy seasons through promotion and subsequent senior seasons', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 909009 });
  const clubId = state.userClubId;
  const kid = getClubYouthPlayers(state.players, clubId, 'sub18')[0] ??
    getClubYouthPlayers(state.players, clubId, 'sub20')[0];
  assert.ok(kid);

  // Set age 17 in Sub-18 so they develop for 2 youth seasons before promotion
  state = {
    ...state,
    players: {
      ...state.players,
      [kid.id]: { ...kid, age: 17, overall: 68, potential: 84, youthCategory: 'sub18' },
    },
  };

  // Season 1 -> Season 2 (youth season 1)
  state = startNextSeason(seedSeasonAppearances(state));
  const afterY1 = state.players[kid.id];
  assert.equal(afterY1.squadLevel, 'youth');
  assert.equal(afterY1.youthDevelopmentHistory?.length, 1);
  assert.equal(afterY1.careerHistory.length, 1);
  assert.match(afterY1.careerHistory[0].leagueName, /^Base · /);

  // Season 2 -> Season 3 (youth season 2)
  state = startNextSeason(seedSeasonAppearances(state));
  const afterY2 = state.players[kid.id];
  assert.equal(afterY2.squadLevel, 'youth');
  assert.equal(afterY2.youthDevelopmentHistory?.length, 2);
  assert.equal(afterY2.careerHistory.length, 2);

  // Promote to senior in Season 3 and play senior matches
  const promo = promoteYouthPlayerToSenior(state, kid.id);
  assert.equal(promo.ok, true);
  state = promo.state;
  const promoted = state.players[kid.id];
  state = {
    ...state,
    players: {
      ...state.players,
      [kid.id]: {
        ...promoted,
        seasonStats: {
          ...promoted.seasonStats,
          matches: 24,
          minutes: 1950,
          goals: 8,
          assists: 5,
          ratingSum: 172.8,
          ratingCount: 24,
        },
      },
    },
  };

  // Season 3 -> Season 4 (senior season archived right after youth history)
  state = startNextSeason(seedSeasonAppearances(state));
  const afterSenior = state.players[kid.id];
  assert.equal(afterSenior.id, kid.id);
  assert.equal(afterSenior.squadLevel, 'senior');
  assert.equal(afterSenior.youthDevelopmentHistory?.length, 2);
  assert.equal(afterSenior.careerHistory.length, 3);
  assert.match(afterSenior.careerHistory[0].leagueName, /^Base · /);
  assert.match(afterSenior.careerHistory[1].leagueName, /^Base · /);
  assert.equal(afterSenior.careerHistory[2].matches, 24);
  assert.equal(afterSenior.careerHistory[2].goals, 8);
  assert.ok(!afterSenior.careerHistory[2].leagueName.startsWith('Base · '));
});

test('10. Academy operational costs, staff upgrades, and infrastructure expansion integrate with club economy', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 101010 });
  const clubId = state.userClubId;

  // Put club at youth facility level 2 with generous balance so we can test upgrades cleanly
  const clubLvl2 = syncClubYouthAcademyWithFacilities({
    ...state.clubs[clubId],
    balance: 25_000_000,
    facilities: { ...state.clubs[clubId].facilities, youth: 2 },
    youthAcademy: undefined,
  });
  state = { ...state, clubs: { ...state.clubs, [clubId]: clubLvl2 } };

  const costBefore = computeClubYouthWeeklyCost(state.clubs[clubId], state.players);
  assert.ok(costBefore.infrastructureMaintenance > 0);
  assert.ok(costBefore.categoriesOperational > 0);
  assert.ok(costBefore.staffWages > 0);
  assert.equal(
    costBefore.totalWeeklyCost,
    costBefore.infrastructureMaintenance +
      costBefore.categoriesOperational +
      costBefore.staffWages +
      costBefore.youthPlayerWages,
  );

  // Upgrade Sub-20 staff to especialista -> raises staff wages & training level
  const prevTraining = state.clubs[clubId].youthAcademy!.categories.sub20.trainingLevel;
  const staffRes = updateYouthCategoryStaffTier(state, 'sub20', 'especialista');
  assert.equal(staffRes.ok, true);
  state = staffRes.state;
  const costAfterStaff = computeClubYouthWeeklyCost(state.clubs[clubId], state.players);
  assert.ok(costAfterStaff.staffWages > costBefore.staffWages);
  assert.ok(state.clubs[clubId].youthAcademy!.categories.sub20.trainingLevel >= prevTraining);

  // Upgrade youth infrastructure L2 -> L3 -> deducts balance, unlocks Sub-18, logs Base & Formação
  const upgradeCost = getYouthFacilityUpgradeCost(state.clubs[clubId]);
  const balanceBeforeUpgrade = state.clubs[clubId].balance;
  const upRes = upgradeClubYouthInfrastructure(state, clubId);
  assert.equal(upRes.ok, true);
  state = upRes.state;
  assert.equal(state.clubs[clubId].facilities.youth, 3);
  assert.equal(state.clubs[clubId].balance, balanceBeforeUpgrade - upgradeCost);
  assert.equal(state.clubs[clubId].youthAcademy!.categories.sub18.active, true);
  assert.ok(
    state.finances.some(
      (f) => f.category === 'Base & Formação' && f.amount === -upgradeCost,
    ),
  );

  // Advancing a round deducts weekly Base & Formação cost and logs a financial record
  const afterRound = advanceRoundAndSimulateOthers(state);
  const weeklyYouthCost = computeClubYouthWeeklyCost(state.clubs[clubId], state.players).totalWeeklyCost;
  const youthFinRecord = afterRound.finances.find(
    (f) =>
      f.category === 'Base & Formação' &&
      f.round === state.currentRound &&
      f.description.includes('Categorias de Base'),
  );
  assert.ok(youthFinRecord, 'Expected weekly Base & Formação financial entry');
  assert.equal(youthFinRecord.amount, -weeklyYouthCost);
});

test('11. AI clubs autonomously develop, promote, release, invest in infrastructure, and small clubs reveal talent', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 111111 });
  const initialInfraByClub: Record<string, number> = {};
  for (const club of Object.values(state.clubs)) {
    initialInfraByClub[club.id] = club.facilities.youth;
  }

  let totalAiUpgrades = 0;
  let smallClubGemsRevealed = 0;
  const seenSmallGems = new Set<string>();

  for (let yr = 1; yr <= 5; yr++) {
    state = startNextSeason(seedSeasonAppearances(state));
    for (const p of Object.values(state.players)) {
      if (
        p.clubId &&
        p.clubId !== state.userClubId &&
        (isYouthAcademyPlayer(p) || (p.isHomegrown && (p.youthDevelopmentHistory?.length ?? 0) > 0))
      ) {
        const club = state.clubs[p.clubId];
        if (club && club.reputation <= 65 && p.potential >= 76 && !seenSmallGems.has(p.id)) {
          seenSmallGems.add(p.id);
          smallClubGemsRevealed++;
        }
      }
    }
  }

  for (const club of Object.values(state.clubs)) {
    if (club.id === state.userClubId) continue;
    if (club.facilities.youth > initialInfraByClub[club.id]) {
      totalAiUpgrades++;
    }
    // No AI category ever exceeds its maxCapacity
    for (const catId of YOUTH_CATEGORY_ORDER) {
      const cap = club.youthAcademy!.categories[catId].maxCapacity;
      const count = getClubYouthPlayers(state.players, club.id, catId).length;
      assert.ok(count <= cap, `AI club ${club.id} ${catId} exceeded capacity: ${count} > ${cap}`);
    }
  }

  const aiPromoted = Object.values(state.players).filter(
    (p) =>
      p.clubId &&
      p.clubId !== state.userClubId &&
      isSeniorSquadPlayer(p) &&
      p.isHomegrown &&
      typeof p.promotedSeason === 'number',
  );

  assert.ok(aiPromoted.length >= 25, `Expected autonomous AI promotions across 5 seasons, got ${aiPromoted.length}`);
  assert.ok(totalAiUpgrades >= 3, `Expected AI infrastructure upgrades across 5 seasons, got ${totalAiUpgrades}`);
  assert.ok(
    smallClubGemsRevealed >= 10,
    `Expected smaller clubs (rep <= 65) to reveal promising talent, got ${smallClubGemsRevealed}`,
  );
});

test('12. Legacy save migration initializes academies cleanly and is strictly idempotent', () => {
  const fresh = createNewGameState('palmeiras', undefined, { worldSeed: 121212 });

  // Simulate an old pre-Etapa-2 save: strip youthAcademy from clubs and keep only legacy senior players without squadLevel
  const legacyClubs: GameState['clubs'] = {};
  for (const [id, club] of Object.entries(fresh.clubs)) {
    const clone = { ...club };
    delete clone.youthAcademy;
    legacyClubs[id] = clone;
  }

  const legacyPlayers: GameState['players'] = {};
  const legacySeniorIds: string[] = [];
  for (const [id, p] of Object.entries(fresh.players)) {
    if (isYouthAcademyPlayer(p)) continue;
    const clone = { ...p };
    delete clone.squadLevel;
    delete clone.youthCategory;
    delete clone.youthContractType;
    delete clone.youthOriginSource;
    delete clone.youthDevelopmentHistory;
    legacyPlayers[id] = clone;
    legacySeniorIds.push(id);
  }

  const legacySave: GameState = {
    ...fresh,
    clubs: legacyClubs,
    players: legacyPlayers,
  };

  const migrated1 = migrateYouthAcademyState(legacySave);
  assert.ok(Object.values(migrated1.clubs).every((c) => Boolean(c.youthAcademy)));

  // Every original senior player is preserved with exact ID and squadLevel: 'senior'
  for (const id of legacySeniorIds) {
    assert.ok(migrated1.players[id], `Legacy senior player ${id} was lost`);
    assert.equal(migrated1.players[id].squadLevel, 'senior');
  }

  // Active youth categories now have players within capacity
  const userYouth = getClubYouthPlayers(migrated1.players, migrated1.userClubId);
  assert.ok(userYouth.length >= 8, `Expected migrated user club youth players, got ${userYouth.length}`);

  // Running migration a second time is strictly idempotent
  const migrated2 = migrateYouthAcademyState(migrated1);
  assert.equal(migrated2, migrated1, 'Second migrateYouthAcademyState call should be a no-op');
  assert.equal(Object.keys(migrated2.players).length, Object.keys(migrated1.players).length);
});

test('13. Long multi-club simulations (10 and 20 seasons) preserve capacity, uniqueness, academy pipeline, and world equilibrium', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 20262020 });
  const initialClubCount = Object.keys(state.clubs).length;

  const checkpoints: Record<
    number,
    {
      activeSeniors: number;
      youthTotal: number;
      youthByCat: Record<YouthCategoryId, number>;
      retiredTotal: number;
      freeAgents: number;
      avgAge: number;
      avgOvr: number;
      promotedPipelineInSeniors: number;
      clubsWithHomegrownGraduates: number;
      maxCategoryOccupancyRatio: number;
    }
  > = {};

  const everRetiredIds = new Set<string>();
  let maxObservedYouthAge = 0;

  for (let yr = 1; yr <= 20; yr++) {
    state = startNextSeason(seedSeasonAppearances(state));

    // Track every retired player across every single season and ensure none EVER return to activity
    for (const p of Object.values(state.players)) {
      if (isPlayerRetired(p)) {
        everRetiredIds.add(p.id);
      } else {
        assert.equal(
          everRetiredIds.has(p.id),
          false,
          `T${yr}: retired player ${p.id} (${p.name}) returned to activity!`,
        );
      }
      if (isYouthAcademyPlayer(p)) {
        maxObservedYouthAge = Math.max(maxObservedYouthAge, p.age);
        assert.ok(
          p.age <= 21,
          `T${yr}: over-age youth player ${p.id} (${p.age}y in ${p.youthCategory} at ${p.clubId}) exceeded hard limit`,
        );
      }
    }

    if (yr === 10 || yr === 20) {
      const snap = computePopulationSnapshot(state.players, state.clubs);
      const seenIds = new Set<string>();
      let maxRatio = 0;

      for (const p of Object.values(state.players)) {
        assert.ok(!seenIds.has(p.id), `T${yr}: duplicate player ID ${p.id}`);
        seenIds.add(p.id);
        if (isYouthAcademyPlayer(p)) {
          assert.equal(isPlayerRetired(p), false, `T${yr}: retired player inside youth academy`);
        }
      }

      for (const club of Object.values(state.clubs)) {
        const academy = club.youthAcademy!;
        for (const catId of YOUTH_CATEGORY_ORDER) {
          const cat = academy.categories[catId];
          const count = getClubYouthPlayers(state.players, club.id, catId).length;
          assert.ok(
            count <= cat.maxCapacity,
            `T${yr}: ${club.id} ${catId} overflowed capacity (${count}/${cat.maxCapacity})`,
          );
          if (cat.active && cat.maxCapacity > 0) {
            maxRatio = Math.max(maxRatio, count / cat.maxCapacity);
          }
        }
        // Zero retired or youth players in senior matchday lineup
        for (const pid of [...club.tactics.starterIds, ...club.tactics.benchIds]) {
          const lp = state.players[pid];
          assert.ok(lp && isSeniorSquadPlayer(lp) && isPlayerActive(lp));
          assert.equal(everRetiredIds.has(pid), false);
        }
      }

      const graduates = Object.values(state.players).filter(
        (p) =>
          isSeniorSquadPlayer(p) &&
          p.isHomegrown &&
          ((p.youthDevelopmentHistory?.length ?? 0) > 0 || typeof p.promotedSeason === 'number'),
      );
      const clubsWithGrads = new Set(graduates.map((p) => p.clubId).filter(Boolean)).size;

      checkpoints[yr] = {
        activeSeniors: snap.activeCount,
        youthTotal: snap.youthAcademyCount,
        youthByCat: snap.youthByCategory,
        retiredTotal: snap.retiredCount,
        freeAgents: snap.freeAgentCount,
        avgAge: snap.averageAge,
        avgOvr: snap.averageOverall,
        promotedPipelineInSeniors: graduates.length,
        clubsWithHomegrownGraduates: clubsWithGrads,
        maxCategoryOccupancyRatio: Number(maxRatio.toFixed(2)),
      };

      // Verify Etapa 1 + Etapa 2 equilibrium invariants
      assert.equal(Object.keys(state.clubs).length, initialClubCount);
      assert.equal(snap.clubSquadDepth.clubsWithInvalidLineup, 0);
      assert.equal(snap.clubSquadDepth.clubsUnder16, 0);
      assert.equal(snap.clubSquadDepth.clubsUnderMinimum, 0);
      assert.ok(snap.activeCount >= 2850 && snap.activeCount <= 3450, `T${yr}: activeCount=${snap.activeCount}`);
      assert.ok(snap.averageAge >= 21.5 && snap.averageAge <= 27.5, `T${yr}: avgAge=${snap.averageAge}`);
      assert.ok(snap.averageOverall >= 56 && snap.averageOverall <= 76, `T${yr}: avgOvr=${snap.averageOverall}`);
      assert.ok(snap.youthAcademyCount >= 900 && snap.youthAcademyCount <= 4500, `T${yr}: youthTotal=${snap.youthAcademyCount}`);
      assert.ok(graduates.length >= 60, `T${yr}: expected sustained academy-to-senior flow, got ${graduates.length}`);
      assert.ok(clubsWithGrads >= 35, `T${yr}: expected wide multi-club promotion flow, got ${clubsWithGrads} clubs`);
    }
  }

  assert.ok(everRetiredIds.size >= 400, `Expected substantial cumulative retirements, got ${everRetiredIds.size}`);
  assert.ok(maxObservedYouthAge <= 21, `Expected max youth age <= 21 across all 92 clubs, got ${maxObservedYouthAge}`);

  console.log('\n=== SIMULAÇÃO CATEGORIAS DE BASE (10 e 20 TEMPORADAS) ===');
  console.log('T10:', JSON.stringify(checkpoints[10]));
  console.log('T20:', JSON.stringify(checkpoints[20]));
  console.log('Cumulative retired tracked (zero returns):', everRetiredIds.size, '| Max youth age:', maxObservedYouthAge);
});
