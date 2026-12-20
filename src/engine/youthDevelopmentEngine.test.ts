import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceYouthDevelopmentRound,
  assignYouthTrainingPlan,
  createInitialYouthDevelopment,
  developYouthPlayerIndividualSeason,
  evaluatePlanCompatibility,
  getClubSpecialProgramCapacity,
  getMaturationAgeMultiplier,
  getSpecialProgramCost,
  getYouthDevelopmentDiagnostic,
  migrateYouthDevelopmentState,
  startYouthSpecialProgram,
  YOUTH_TRAINING_PLAN_ORDER,
} from './youthDevelopmentEngine';
import {
  buildYouthCategoryStaff,
  getClubYouthPlayers,
  getYouthInfrastructureSpec,
  moveYouthPlayerCategory,
  promoteYouthPlayerToSenior,
} from './youthAcademyEngine';
import { createNewGameState, startNextSeason } from './seasonEngine';
import { createSeededRng } from './playerIdentityEngine';
import { isPlayerActive, isYouthAcademyPlayer } from './worldPopulationEngine';
import { Club, Player, YouthIndividualDevelopment } from '../types/game';

function makeTestYouth(
  base: Player,
  overrides: Partial<Player> = {},
  devOverrides: Partial<YouthIndividualDevelopment> = {},
): Player {
  const merged: Player = {
    ...base,
    ...overrides,
    attributes: {
      ...base.attributes,
      ...(overrides.attributes || {}),
    },
    personality: {
      ...base.personality,
      ...(overrides.personality || {}),
    },
  };
  const baseDev = createInitialYouthDevelopment(merged, 1, 1);
  merged.youthDevelopment = {
    ...baseDev,
    ...devOverrides,
    competitiveLog: {
      ...baseDev.competitiveLog,
      ...(devOverrides.competitiveLog || {}),
    },
  };
  return merged;
}

test('1. Maturation curves & age brackets create distinct non-linear trajectories and asymmetric growth', () => {
  // Precoce peaks early (14-16), tapers at 19+; Tardia starts slow (14-15) and surges at 18-20
  assert.ok(
    getMaturationAgeMultiplier('precoce', 15) > getMaturationAgeMultiplier('tardia', 15),
    'Early maturer should grow faster at age 15',
  );
  assert.ok(
    getMaturationAgeMultiplier('tardia', 19) > getMaturationAgeMultiplier('precoce', 19),
    'Late maturer should outgrow early maturer at age 19',
  );

  const state = createNewGameState('flamengo');
  const club = state.clubs[state.userClubId];
  const sample = getClubYouthPlayers(state.players, club.id).find((p) => p.position !== 'GOL')!;
  const catState = club.youthAcademy!.categories[sample.youthCategory || 'sub17'];
  const infra = getYouthInfrastructureSpec(club.facilities.youth);

  let earlyAt15Gain = 0;
  let lateAt15Gain = 0;
  let earlyAt19Gain = 0;
  let lateAt19Gain = 0;
  let techAsymTechGain = 0;
  let techAsymPhysGain = 0;
  let physAsymPhysGain = 0;
  let physAsymTechGain = 0;

  const TRIALS = 40;
  for (let i = 0; i < TRIALS; i++) {
    const pEarly15 = makeTestYouth(
      sample,
      { id: `e15_${i}`, age: 15, overall: 56, potential: 82 },
      { maturationCurve: 'precoce', currentPlan: 'equilibrado', intensity: 'padrao' },
    );
    const pLate15 = makeTestYouth(
      sample,
      { id: `l15_${i}`, age: 15, overall: 56, potential: 82 },
      { maturationCurve: 'tardia', currentPlan: 'equilibrado', intensity: 'padrao' },
    );
    earlyAt15Gain +=
      developYouthPlayerIndividualSeason({
        player: pEarly15,
        club,
        categoryState: catState,
        categoryRosterSize: 16,
        infraDevMultiplier: infra.devMultiplier,
        infraRecoveryBonus: infra.recoveryBonus,
        infraRetentionBonus: infra.retentionBonus,
        categoryLabel: 'Sub-17',
        finishedSeason: 1,
        rng: createSeededRng(`m15_${i}`),
      }).player.overall - pEarly15.overall;
    lateAt15Gain +=
      developYouthPlayerIndividualSeason({
        player: pLate15,
        club,
        categoryState: catState,
        categoryRosterSize: 16,
        infraDevMultiplier: infra.devMultiplier,
        infraRecoveryBonus: infra.recoveryBonus,
        infraRetentionBonus: infra.retentionBonus,
        categoryLabel: 'Sub-17',
        finishedSeason: 1,
        rng: createSeededRng(`m15_${i}`),
      }).player.overall - pLate15.overall;

    const pEarly19 = makeTestYouth(
      sample,
      { id: `e19_${i}`, age: 19, overall: 60, potential: 82, youthCategory: 'sub20' },
      { maturationCurve: 'precoce', currentPlan: 'equilibrado', intensity: 'padrao' },
    );
    const pLate19 = makeTestYouth(
      sample,
      { id: `l19_${i}`, age: 19, overall: 60, potential: 82, youthCategory: 'sub20' },
      { maturationCurve: 'tardia', currentPlan: 'equilibrado', intensity: 'padrao' },
    );
    earlyAt19Gain +=
      developYouthPlayerIndividualSeason({
        player: pEarly19,
        club,
        categoryState: club.youthAcademy!.categories.sub20,
        categoryRosterSize: 16,
        infraDevMultiplier: infra.devMultiplier,
        infraRecoveryBonus: infra.recoveryBonus,
        infraRetentionBonus: infra.retentionBonus,
        categoryLabel: 'Sub-20',
        finishedSeason: 1,
        rng: createSeededRng(`m19_${i}`),
      }).player.overall - pEarly19.overall;
    lateAt19Gain +=
      developYouthPlayerIndividualSeason({
        player: pLate19,
        club,
        categoryState: club.youthAcademy!.categories.sub20,
        categoryRosterSize: 16,
        infraDevMultiplier: infra.devMultiplier,
        infraRecoveryBonus: infra.recoveryBonus,
        infraRetentionBonus: infra.retentionBonus,
        categoryLabel: 'Sub-20',
        finishedSeason: 1,
        rng: createSeededRng(`m19_${i}`),
      }).player.overall - pLate19.overall;

    // Asymmetric technical vs physical growth
    const pTech = makeTestYouth(
      sample,
      {
        id: `at_${i}`,
        age: 16,
        overall: 58,
        potential: 84,
        attributes: {
          ...sample.attributes,
          passing: 56,
          dribbling: 56,
          finishing: 56,
          pace: 56,
          stamina: 56,
          strength: 56,
        },
      },
      { growthAsymmetry: 'tecnico', currentPlan: 'equilibrado' },
    );
    const rTech = developYouthPlayerIndividualSeason({
      player: pTech,
      club,
      categoryState: catState,
      categoryRosterSize: 16,
      infraDevMultiplier: infra.devMultiplier,
      infraRecoveryBonus: infra.recoveryBonus,
      infraRetentionBonus: infra.retentionBonus,
      categoryLabel: 'Sub-17',
      finishedSeason: 1,
      rng: createSeededRng(`asym_${i}`),
    }).player;
    techAsymTechGain +=
      rTech.attributes.passing - 56 + (rTech.attributes.dribbling - 56) + (rTech.attributes.finishing - 56);
    techAsymPhysGain +=
      rTech.attributes.pace - 56 + (rTech.attributes.stamina - 56) + (rTech.attributes.strength - 56);

    const pPhys = makeTestYouth(
      sample,
      {
        id: `ap_${i}`,
        age: 16,
        overall: 58,
        potential: 84,
        attributes: {
          ...sample.attributes,
          passing: 56,
          dribbling: 56,
          finishing: 56,
          pace: 56,
          stamina: 56,
          strength: 56,
        },
      },
      { growthAsymmetry: 'fisico', currentPlan: 'equilibrado' },
    );
    const rPhys = developYouthPlayerIndividualSeason({
      player: pPhys,
      club,
      categoryState: catState,
      categoryRosterSize: 16,
      infraDevMultiplier: infra.devMultiplier,
      infraRecoveryBonus: infra.recoveryBonus,
      infraRetentionBonus: infra.retentionBonus,
      categoryLabel: 'Sub-17',
      finishedSeason: 1,
      rng: createSeededRng(`asym_${i}`),
    }).player;
    physAsymPhysGain +=
      rPhys.attributes.pace - 56 + (rPhys.attributes.stamina - 56) + (rPhys.attributes.strength - 56);
    physAsymTechGain +=
      rPhys.attributes.passing - 56 + (rPhys.attributes.dribbling - 56) + (rPhys.attributes.finishing - 56);
  }

  assert.ok(earlyAt15Gain > lateAt15Gain, `Early 15yo (${earlyAt15Gain}) should outgain late 15yo (${lateAt15Gain})`);
  assert.ok(lateAt19Gain > earlyAt19Gain, `Late 19yo (${lateAt19Gain}) should outgain early 19yo (${earlyAt19Gain})`);
  assert.ok(techAsymTechGain > techAsymPhysGain, 'Technical asymmetry must emphasize technical attributes over physical');
  assert.ok(physAsymPhysGain > physAsymTechGain, 'Physical asymmetry must emphasize physical attributes over technical');
});

test('2. Personality, coaching staff quality, infrastructure & competitive minutes measurably influence evolution', () => {
  const state = createNewGameState('flamengo');
  const club = state.clubs[state.userClubId];
  const sample = getClubYouthPlayers(state.players, club.id).find((p) => p.position !== 'GOL')!;
  const catBase = club.youthAcademy!.categories.sub18;
  const infraHigh = getYouthInfrastructureSpec(5);
  const infraLow = getYouthInfrastructureSpec(1);
  const staffElite = { ...catBase, staff: buildYouthCategoryStaff(club, 'sub18', 'especialista', 't_elite') };
  const staffBasic = { ...catBase, staff: buildYouthCategoryStaff(club, 'sub18', 'basica', 't_basic') };

  let highProfTotal = 0;
  let lowProfTotal = 0;
  let eliteEnvTotal = 0;
  let basicEnvTotal = 0;
  let starterTotal = 0;
  let benchTotal = 0;

  const TRIALS = 45;
  for (let i = 0; i < TRIALS; i++) {
    // Personality comparison
    const pHighProf = makeTestYouth(
      sample,
      {
        id: `hp_${i}`,
        age: 17,
        overall: 58,
        potential: 84,
        specialTraits: ['Profissional exemplar'],
        personality: { ...sample.personality, professionalism: 88, ambition: 82, consistency: 80 },
      },
      { maturationCurve: 'equilibrada', currentPlan: 'equilibrado' },
    );
    const pLowProf = makeTestYouth(
      sample,
      {
        id: `lp_${i}`,
        age: 17,
        overall: 58,
        potential: 84,
        specialTraits: ['Inconsistente', 'Temperamental'],
        personality: { ...sample.personality, professionalism: 38, ambition: 44, consistency: 40 },
      },
      { maturationCurve: 'equilibrada', currentPlan: 'equilibrado' },
    );
    highProfTotal +=
      developYouthPlayerIndividualSeason({
        player: pHighProf,
        club,
        categoryState: catBase,
        categoryRosterSize: 16,
        infraDevMultiplier: infraHigh.devMultiplier,
        infraRecoveryBonus: infraHigh.recoveryBonus,
        infraRetentionBonus: infraHigh.retentionBonus,
        categoryLabel: 'Sub-18',
        finishedSeason: 1,
        rng: createSeededRng(`pers_${i}`),
      }).player.overall - 58;
    lowProfTotal +=
      developYouthPlayerIndividualSeason({
        player: pLowProf,
        club,
        categoryState: catBase,
        categoryRosterSize: 16,
        infraDevMultiplier: infraHigh.devMultiplier,
        infraRecoveryBonus: infraHigh.recoveryBonus,
        infraRetentionBonus: infraHigh.retentionBonus,
        categoryLabel: 'Sub-18',
        finishedSeason: 1,
        rng: createSeededRng(`pers_${i}`),
      }).player.overall - 58;

    // Staff & Infrastructure comparison
    const pEnv = makeTestYouth(
      sample,
      { id: `env_${i}`, age: 17, overall: 58, potential: 84 },
      { maturationCurve: 'equilibrada', currentPlan: 'equilibrado' },
    );
    eliteEnvTotal +=
      developYouthPlayerIndividualSeason({
        player: pEnv,
        club: { ...club, facilities: { ...club.facilities, youth: 5 } },
        categoryState: staffElite,
        categoryRosterSize: 16,
        infraDevMultiplier: infraHigh.devMultiplier,
        infraRecoveryBonus: infraHigh.recoveryBonus,
        infraRetentionBonus: infraHigh.retentionBonus,
        categoryLabel: 'Sub-18',
        finishedSeason: 1,
        rng: createSeededRng(`env_${i}`),
      }).player.overall - 58;
    basicEnvTotal +=
      developYouthPlayerIndividualSeason({
        player: pEnv,
        club: { ...club, facilities: { ...club.facilities, youth: 1 } },
        categoryState: staffBasic,
        categoryRosterSize: 16,
        infraDevMultiplier: infraLow.devMultiplier,
        infraRecoveryBonus: infraLow.recoveryBonus,
        infraRetentionBonus: infraLow.retentionBonus,
        categoryLabel: 'Sub-18',
        finishedSeason: 1,
        rng: createSeededRng(`env_${i}`),
      }).player.overall - 58;

    // Regular starter vs unused bench player
    const pStarter = makeTestYouth(
      sample,
      { id: `st_${i}`, age: 17, overall: 58, potential: 84, youthCategory: 'sub17' },
      {
        maturationCurve: 'equilibrada',
        currentPlan: 'equilibrado',
        competitiveLog: {
          season: 1,
          matches: 18,
          minutes: 1520,
          ratingSum: 18 * 7.2,
          ratingCount: 18,
          avgOpponentLevel: 60,
          naturalRoleShare: 1.0,
          pressureMatches: 6,
        },
      },
    );
    const pBench = makeTestYouth(
      sample,
      { id: `bn_${i}`, age: 17, overall: 58, potential: 84, youthCategory: 'sub20' },
      {
        maturationCurve: 'equilibrada',
        currentPlan: 'equilibrado',
        competitiveLog: {
          season: 1,
          matches: 6,
          minutes: 130,
          ratingSum: 6 * 6.0,
          ratingCount: 6,
          avgOpponentLevel: 67,
          naturalRoleShare: 0.67,
          pressureMatches: 1,
        },
      },
    );
    starterTotal +=
      developYouthPlayerIndividualSeason({
        player: pStarter,
        club,
        categoryState: club.youthAcademy!.categories.sub17,
        categoryRosterSize: 16,
        infraDevMultiplier: infraHigh.devMultiplier,
        infraRecoveryBonus: infraHigh.recoveryBonus,
        infraRetentionBonus: infraHigh.retentionBonus,
        categoryLabel: 'Sub-17',
        finishedSeason: 1,
        rng: createSeededRng(`min_${i}`),
      }).player.overall - 58;
    benchTotal +=
      developYouthPlayerIndividualSeason({
        player: pBench,
        club,
        categoryState: club.youthAcademy!.categories.sub20,
        categoryRosterSize: 16,
        infraDevMultiplier: infraHigh.devMultiplier,
        infraRecoveryBonus: infraHigh.recoveryBonus,
        infraRetentionBonus: infraHigh.retentionBonus,
        categoryLabel: 'Sub-20',
        finishedSeason: 1,
        rng: createSeededRng(`min_${i}`),
      }).player.overall - 58;
  }

  assert.ok(highProfTotal > lowProfTotal, `High prof (${highProfTotal}) should beat low prof (${lowProfTotal})`);
  assert.ok(eliteEnvTotal > basicEnvTotal, `Elite staff+infra (${eliteEnvTotal}) should beat basic (${basicEnvTotal})`);
  assert.ok(starterTotal > benchTotal, `Regular starter (${starterTotal}) should clearly beat bench warmer (${benchTotal})`);
});

test('3. Individual plans shape target attributes, enforce mutual exclusivity & warn on incompatibility', () => {
  const state = createNewGameState('flamengo');
  const club = state.clubs[state.userClubId];
  const youthList = getClubYouthPlayers(state.players, club.id);
  const gk = youthList.find((p) => p.position === 'GOL');
  const striker = youthList.find((p) => p.position === 'ATA') || youthList.find((p) => p.position !== 'GOL')!;

  assert.equal(YOUTH_TRAINING_PLAN_ORDER.length, 8, 'Must offer all 8 individual training plans');

  if (gk) {
    const gkFinCompat = evaluatePlanCompatibility(gk, 'finalizacao', 'padrao');
    assert.equal(gkFinCompat.level, 'baixa', 'Finishing plan must be flagged low compatibility for goalkeeper');
  }

  const assigned = assignYouthTrainingPlan(state, striker.id, 'finalizacao', 'padrao');
  assert.equal(assigned.ok, true);
  assert.equal(assigned.state.players[striker.id].youthDevelopment?.currentPlan, 'finalizacao');
  assert.equal(assigned.state.players[striker.id].youthDevelopment?.intensity, 'padrao');

  // Changing intensity only keeps continuity; changing focus resets continuity
  const withContinuity = {
    ...assigned.state,
    players: {
      ...assigned.state.players,
      [striker.id]: {
        ...assigned.state.players[striker.id],
        youthDevelopment: {
          ...assigned.state.players[striker.id].youthDevelopment!,
          continuityRounds: 10,
        },
      },
    },
  };
  const intensityOnly = assignYouthTrainingPlan(withContinuity, striker.id, 'finalizacao', 'leve');
  assert.equal(intensityOnly.state.players[striker.id].youthDevelopment?.continuityRounds, 10);

  const planSwitch = assignYouthTrainingPlan(withContinuity, striker.id, 'evolucao_defensiva', 'padrao');
  assert.equal(planSwitch.state.players[striker.id].youthDevelopment?.continuityRounds, 0);
});

test('4. Special training enforces club slot caps, costs, cooldown, season limits, uncertainty & anti-pay-to-win cap', () => {
  let state = createNewGameState('flamengo');
  const club = state.clubs[state.userClubId];
  const maxSlots = getClubSpecialProgramCapacity(club);
  const youths = getClubYouthPlayers(state.players, club.id);
  assert.ok(youths.length > maxSlots, 'Club should have enough youths to test slot cap');

  // Fill every simultaneous slot
  const initialBalance = state.clubs[club.id].balance;
  const expectedCost = getSpecialProgramCost(club, 'especialista_individual');
  for (let i = 0; i < maxSlots; i++) {
    const res = startYouthSpecialProgram(state, youths[i].id, 'especialista_individual');
    assert.equal(res.ok, true, `Slot ${i + 1}/${maxSlots} should succeed: ${res.message}`);
    state = res.state;
  }

  // Balance must drop accurately and finance entry recorded
  assert.equal(state.clubs[club.id].balance, initialBalance - expectedCost * maxSlots);
  assert.ok(state.finances.some((f) => f.category === 'Base & Formação' && f.amount === -expectedCost));

  // Extra simultaneous enrollment must be blocked by club slot limit
  const overSlot = startYouthSpecialProgram(state, youths[maxSlots].id, 'aperfeicoamento_tecnico');
  assert.equal(overSlot.ok, false);
  assert.match(overSlot.message, /Limite simultâneo/);

  // Advance 6 rounds so active 6-round programs complete
  for (let r = 0; r < 6; r++) {
    state = { ...state, currentRound: state.currentRound + 1 };
    state = advanceYouthDevelopmentRound(state);
  }

  // Verify completed programs recorded & cooldown active
  const p0Dev = state.players[youths[0].id].youthDevelopment!;
  assert.equal(p0Dev.activeSpecialProgram, null);
  assert.equal(p0Dev.completedSpecialPrograms.length, 1);
  assert.ok(p0Dev.specialProgramCooldownRounds > 0, 'Cooldown must trigger after completing a program');

  const blockedCooldown = startYouthSpecialProgram(state, youths[0].id, 'aperfeicoamento_tecnico');
  assert.equal(blockedCooldown.ok, false);
  assert.match(blockedCooldown.message, /intervalo/);

  // Anti-pay-to-win test: low-potential youngster near cap cannot be turned into an elite star by special programs
  const lowPotPlayer = makeTestYouth(
    youths[0],
    { id: youths[0].id, overall: 61, potential: 62, age: 17 },
    {
      activeSpecialProgram: null,
      specialProgramCooldownRounds: 0,
      seasonSpecialProgramsCount: 0,
      completedSpecialPrograms: [],
    },
  );
  let p2wState = {
    ...state,
    clubs: {
      ...state.clubs,
      [club.id]: { ...state.clubs[club.id], balance: 50_000_000 },
    },
    players: { ...state.players, [lowPotPlayer.id]: lowPotPlayer },
  };

  for (let cycle = 0; cycle < 2; cycle++) {
    // Clear cooldown to simulate back-to-back allowed programs in the same season
    p2wState = {
      ...p2wState,
      players: {
        ...p2wState.players,
        [lowPotPlayer.id]: {
          ...p2wState.players[lowPotPlayer.id],
          youthDevelopment: {
            ...p2wState.players[lowPotPlayer.id].youthDevelopment!,
            specialProgramCooldownRounds: 0,
          },
        },
      },
    };
    const started = startYouthSpecialProgram(p2wState, lowPotPlayer.id, 'aperfeicoamento_tecnico');
    assert.equal(started.ok, true);
    p2wState = started.state;
    for (let r = 0; r < 5; r++) {
      p2wState = { ...p2wState, currentRound: p2wState.currentRound + 1 };
      p2wState = advanceYouthDevelopmentRound(p2wState);
    }
  }

  // 3rd program in same season must be blocked!
  p2wState = {
    ...p2wState,
    players: {
      ...p2wState.players,
      [lowPotPlayer.id]: {
        ...p2wState.players[lowPotPlayer.id],
        youthDevelopment: {
          ...p2wState.players[lowPotPlayer.id].youthDevelopment!,
          specialProgramCooldownRounds: 0,
        },
      },
    },
  };
  const thirdAttempt = startYouthSpecialProgram(p2wState, lowPotPlayer.id, 'preparacao_fisica');
  assert.equal(thirdAttempt.ok, false);
  assert.match(thirdAttempt.message, /limite de 2/);

  // Overall must NEVER bypass hidden potential ceiling
  assert.ok(
    p2wState.players[lowPotPlayer.id].overall <= lowPotPlayer.potential,
    'Paid special programs must never force a youngster past natural potential ceiling',
  );
});

test('5. Overload, injuries, recovery & prevention work coherently in continuous rounds', () => {
  let state = createNewGameState('flamengo');
  const clubId = state.userClubId;
  // Downgrade club youth facility to 1 to stress-test overload & injury risk under intense physical load
  state = {
    ...state,
    clubs: {
      ...state.clubs,
      [clubId]: {
        ...state.clubs[clubId],
        facilities: { ...state.clubs[clubId].facilities, youth: 1 },
      },
    },
  };

  const youths = getClubYouthPlayers(state.players, clubId);
  const stressedIds = youths.slice(0, 6).map((p) => p.id);
  const calmIds = youths.slice(6, 12).map((p) => p.id);

  for (const id of stressedIds) {
    state = assignYouthTrainingPlan(state, id, 'desenvolvimento_fisico', 'intensa').state;
  }
  for (const id of calmIds) {
    state = assignYouthTrainingPlan(state, id, 'equilibrado', 'leve').state;
  }

  for (let r = 1; r <= 14; r++) {
    state = { ...state, currentRound: r };
    state = advanceYouthDevelopmentRound(state);
  }

  const avgStressedLoad =
    stressedIds.reduce((s, id) => s + (state.players[id].youthDevelopment?.trainingLoad ?? 0), 0) /
    stressedIds.length;
  const avgCalmLoad =
    calmIds.reduce((s, id) => s + (state.players[id].youthDevelopment?.trainingLoad ?? 0), 0) /
    calmIds.length;
  const stressedOverloadedOrInjured = stressedIds.filter((id) => {
    const p = state.players[id];
    const d = p.youthDevelopment!;
    const seasonInjuries = (p.injuryHistory ?? []).filter((h) => h.season === state.season).length;
    return (
      d.overloadState === 'sobrecarga' ||
      d.overloadState === 'esgotado' ||
      seasonInjuries > 0
    );
  }).length;

  assert.ok(
    avgStressedLoad > avgCalmLoad + 15,
    `Intense physical load (${avgStressedLoad.toFixed(1)}) must clearly exceed light load (${avgCalmLoad.toFixed(1)})`,
  );
  assert.ok(
    stressedOverloadedOrInjured >= 1,
    'Sustained intense physical training at low facility must produce overload or injury',
  );

  // Recovery & Prevention program reduces fatigue and load
  const targetId = stressedIds[0];
  state = {
    ...state,
    players: {
      ...state.players,
      [targetId]: {
        ...state.players[targetId],
        youthDevelopment: {
          ...state.players[targetId].youthDevelopment!,
          trainingLoad: 86,
          fatigue: 78,
          overloadState: 'esgotado',
          activeSpecialProgram: null,
        },
      },
    },
  };
  const startedRec = startYouthSpecialProgram(state, targetId, 'recuperacao_prevencao');
  assert.equal(startedRec.ok, true);
  state = startedRec.state;
  state = assignYouthTrainingPlan(state, targetId, 'equilibrado', 'leve').state;
  for (let r = 15; r <= 19; r++) {
    state = { ...state, currentRound: r };
    state = advanceYouthDevelopmentRound(state);
  }
  const recoveredDev = state.players[targetId].youthDevelopment!;
  assert.ok(recoveredDev.fatigue < 50, `Recovery program must lower fatigue (got ${recoveredDev.fatigue})`);
  assert.ok(recoveredDev.trainingLoad < 70, `Recovery program must lower load (got ${recoveredDev.trainingLoad})`);
});

test('6. Identity evolution, category transfer & promotion preserve exact ID, profile and history; zero hidden potential leaks in UI diagnostic', () => {
  let state = createNewGameState('flamengo');
  const club = state.clubs[state.userClubId];
  const target = getClubYouthPlayers(state.players, club.id).find(
    (p) => p.youthCategory === 'sub17' && p.age >= 15 && p.position !== 'GOL',
  )!;
  assert.ok(target, 'Need an eligible Sub-17 youth');

  // Assign specific plan and run a development season to check profile/trait continuity
  state = assignYouthTrainingPlan(state, target.id, 'inteligencia_tatica', 'padrao').state;

  // Diagnostic must NEVER expose raw numeric hidden potential or raw curve names
  const diag = getYouthDevelopmentDiagnostic(state.players[target.id], club, state.season, state.currentRound);
  const serializedDiagText = [
    diag.planLabel,
    diag.conditionLabel,
    diag.recentEvolutionLabel,
    diag.competitiveSummary,
    ...diag.observedStrengths,
    ...diag.observedDifficulties,
    ...diag.staffRecommendations,
  ].join(' ');
  assert.ok(!/potencial\s*\d{2}/i.test(serializedDiagText), 'Diagnostic must not leak numeric potential');
  assert.ok(!/\b(precoce|tardia)\b/i.test(serializedDiagText), 'Diagnostic must not leak raw maturation curve enum');

  // Move category Sub-17 -> Sub-18 preserves ID and youthDevelopment
  const moved = moveYouthPlayerCategory(state, target.id, 'sub18');
  assert.equal(moved.ok, true);
  state = moved.state;
  assert.equal(state.players[target.id].youthCategory, 'sub18');
  assert.equal(state.players[target.id].youthDevelopment?.currentPlan, 'inteligencia_tatica');
  assert.ok(
    state.players[target.id].youthDevelopment?.recentEvents.some((e) => e.title.includes('Sub-18')),
    'Category transition event should be recorded',
  );

  // Promote to senior preserves exact player ID, playingProfile, and youthDevelopment history
  const promoted = promoteYouthPlayerToSenior(state, target.id);
  assert.equal(promoted.ok, true);
  const senior = promoted.state.players[target.id];
  assert.equal(senior.id, target.id);
  assert.equal(senior.squadLevel, 'senior');
  assert.ok(senior.youthDevelopment, 'Formative history must remain attached after senior promotion');
  assert.equal(senior.youthDevelopment?.activeSpecialProgram, null);
  assert.ok(
    senior.youthDevelopment?.recentEvents.some((e) => e.title.includes('Promovido')),
    'Promotion milestone should be logged',
  );
});

test('7. Legacy save migration & AI club management across all 91 AI clubs operate cleanly without errors', () => {
  let state = createNewGameState('flamengo');
  const userClubId = state.userClubId;

  // Strip youthDevelopment from all youths to simulate a legacy Etapa 3 save
  const strippedPlayers = { ...state.players };
  for (const [id, p] of Object.entries(strippedPlayers)) {
    if (isYouthAcademyPlayer(p)) {
      const { youthDevelopment: _drop, ...rest } = p;
      strippedPlayers[id] = rest;
    }
  }
  const legacyState = { ...state, players: strippedPlayers };
  const migrated1 = migrateYouthDevelopmentState(legacyState);
  const migrated2 = migrateYouthDevelopmentState(migrated1);

  assert.equal(migrated1, migrated2, 'migrateYouthDevelopmentState must be idempotent');
  const allYouthAfter = Object.values(migrated1.players).filter(isYouthAcademyPlayer);
  assert.ok(allYouthAfter.every((p) => Boolean(p.youthDevelopment)), 'All youths must be hydrated');

  // Stress an AI youth with overload & verify AI club lowers intensity on management tick (round % 4 === 2)
  const aiYouth = allYouthAfter.find((p) => p.clubId && p.clubId !== userClubId)!;
  let aiTestState = {
    ...migrated1,
    currentRound: 2,
    players: {
      ...migrated1.players,
      [aiYouth.id]: {
        ...aiYouth,
        youthDevelopment: {
          ...aiYouth.youthDevelopment!,
          intensity: 'intensa' as const,
          trainingLoad: 85,
          fatigue: 72,
          overloadState: 'sobrecarga' as const,
        },
      },
    },
  };
  aiTestState = advanceYouthDevelopmentRound(aiTestState);
  assert.equal(
    aiTestState.players[aiYouth.id].youthDevelopment?.intensity,
    'leve',
    'AI club must reduce intensity when youngster hits overload',
  );

  // Run 12 rounds across all 92 clubs and verify competitive logs populate & no negative AI balances from special programs
  for (let r = 5; r <= 16; r++) {
    aiTestState = { ...aiTestState, currentRound: r };
    aiTestState = advanceYouthDevelopmentRound(aiTestState);
  }
  const aiWithMinutes = Object.values(aiTestState.players).filter(
    (p) => isYouthAcademyPlayer(p) && p.clubId !== userClubId && (p.youthDevelopment?.competitiveLog.matches ?? 0) >= 3,
  );
  assert.ok(aiWithMinutes.length > 200, `AI youths should accumulate real matchdays (got ${aiWithMinutes.length})`);
});

test('8. Long-horizon 10, 20 and 50-season world simulation: no inflation, scarce elites, no rich-club monopoly, late bloomers & strong performance', () => {
  const startTime = Date.now();
  let state = createNewGameState('flamengo');

  const snapshots: Record<
    number,
    {
      activeCount: number;
      meanSeniorOvr: number;
      elites85: number;
      elites88: number;
      youthCount: number;
      lateBloomerBreakthroughs: number;
    }
  > = {};

  let cumulativeLateBloomers = 0;
  let totalGraduatesRich = 0;
  let totalGraduatesMidSmall = 0;
  const seenGradIds = new Set<string>();

  for (let s = 1; s <= 50; s++) {
    // Run 4 representative in-season rounds every 5th season so in-season continuous engine is exercised too
    if (s % 5 === 1) {
      for (const r of [2, 4, 8, 12]) {
        state = advanceYouthDevelopmentRound({ ...state, currentRound: r });
      }
    }
    state = startNextSeason(state);

    // Track late bloomer surges (age 18-21 with surpresa or acelerada in recent history) and homegrown origin clubs
    for (const p of Object.values(state.players)) {
      if (!isPlayerActive(p)) continue;
      const lastH = p.youthDevelopmentHistory?.[p.youthDevelopmentHistory.length - 1];
      if (
        lastH &&
        lastH.season === s &&
        p.age >= 18 &&
        p.age <= 21 &&
        (lastH.trend === 'surpresa' || lastH.trend === 'acelerada') &&
        p.youthDevelopment?.maturationCurve === 'tardia'
      ) {
        cumulativeLateBloomers++;
      }

      if (p.squadLevel === 'senior' && p.isHomegrown && p.promotedSeason === s && !seenGradIds.has(p.id)) {
        seenGradIds.add(p.id);
        const club: Club | undefined = p.clubId ? state.clubs[p.clubId] : undefined;
        if (club) {
          if (club.reputation >= 80) totalGraduatesRich++;
          else totalGraduatesMidSmall++;
        }
      }
    }

    if (s === 10 || s === 20 || s === 50) {
      const active = Object.values(state.players).filter(isPlayerActive);
      const seniors = active.filter((p) => p.squadLevel !== 'youth');
      const youths = active.filter(isYouthAcademyPlayer);
      const meanSeniorOvr =
        seniors.reduce((sum, p) => sum + p.overall, 0) / Math.max(1, seniors.length);
      const elites85 = seniors.filter((p) => p.overall >= 85).length;
      const elites88 = seniors.filter((p) => p.overall >= 88).length;
      snapshots[s] = {
        activeCount: active.length,
        meanSeniorOvr: Number(meanSeniorOvr.toFixed(2)),
        elites85,
        elites88,
        youthCount: youths.length,
        lateBloomerBreakthroughs: cumulativeLateBloomers,
      };
    }
  }

  const elapsedMs = Date.now() - startTime;
  const s10 = snapshots[10];
  const s20 = snapshots[20];
  const s50 = snapshots[50];

  // Check zero attribute inflation across 10, 20 and 50 seasons
  for (const [label, snap] of [
    ['S10', s10],
    ['S20', s20],
    ['S50', s50],
  ] as const) {
    assert.ok(
      snap.meanSeniorOvr >= 58 && snap.meanSeniorOvr <= 76,
      `${label} mean senior OVR (${snap.meanSeniorOvr}) must remain realistic without inflation`,
    );
    assert.ok(
      snap.elites85 <= 120,
      `${label} 85+ players (${snap.elites85}) must remain scarce`,
    );
    assert.ok(
      snap.elites88 <= 35,
      `${label} 88+ world-class players (${snap.elites88}) must remain genuinely rare`,
    );
    assert.ok(snap.youthCount >= 1200 && snap.youthCount <= 5200, `${label} youth population (${snap.youthCount}) must stay balanced`);
  }

  // No rich-club monopoly: mid/small clubs (rep < 80) must produce a substantial share (>= 35%) of graduates
  const totalGrads = totalGraduatesMidSmall + totalGraduatesRich;
  const midSmallShare = totalGrads > 0 ? totalGraduatesMidSmall / totalGrads : 0;
  assert.ok(
    totalGraduatesMidSmall >= 500 && midSmallShare >= 0.35,
    `Mid/small clubs (${totalGraduatesMidSmall}/${totalGrads} = ${(midSmallShare * 100).toFixed(1)}%) must keep developing a strong share of players alongside rich clubs (${totalGraduatesRich})`,
  );

  // Late bloomers must genuinely emerge over the decades
  assert.ok(
    cumulativeLateBloomers >= 15,
    `Late bloomers should visibly emerge across 50 seasons (got ${cumulativeLateBloomers})`,
  );

  // Performance budget: 50 full seasons must run smoothly (< 45s across 92 clubs & 4000+ players)
  assert.ok(elapsedMs < 45_000, `50-season simulation took ${elapsedMs}ms (must be < 45s)`);
});
