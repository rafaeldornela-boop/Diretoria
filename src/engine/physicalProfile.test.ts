import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWorldDatabase } from '../data/worldDatabase';
import { Player, PlayerPhysicalProfile, Position } from '../types/game';
import {
  ensurePlayerPhysicalProfile,
  migrateInjurySystemState,
} from './injuryEngine';
import { createSeededRng } from './playerIdentityEngine';
import {
  generateProceduralPlayer,
  runAnnualWorldPopulationCycle,
} from './worldPopulationEngine';
import {
  enrollYouthPlayerInAcademy,
  initializeWorldYouthAcademies,
  promoteYouthPlayerToSenior,
  replenishAnnualYouthIntakes,
} from './youthAcademyEngine';
import {
  advanceRegionalCaptureRound,
  initializeWorldCaptureNetworks,
} from './regionalCaptureEngine';
import { createNewGameState, sellUserPlayer } from './seasonEngine';
import {
  executePresidentConversation,
  getTopicsForContact,
} from './presidentConversationEngine';
import {
  promoteHeirToSquad,
  resolveExecutiveProposal,
} from './hometownEngine';
import { applyPermanentTransferWithEcosystem } from './footballEcosystemEngine';

const ALL_KEYS: Array<keyof PlayerPhysicalProfile> = [
  'injuryProneness',
  'muscleRecovery',
  'impactResistance',
  'jointStability',
];

function assertValidPhysicalProfile(
  profile: PlayerPhysicalProfile | undefined,
  label: string,
): asserts profile is PlayerPhysicalProfile {
  assert.ok(profile, `${label}: expected physicalProfile to be defined immediately`);
  for (const key of ALL_KEYS) {
    const val: number = profile[key];
    assert.equal(typeof val, 'number', `${label}: ${key} must be a number`);
    assert.ok(Number.isFinite(val), `${label}: ${key} must be finite`);
    assert.ok(val >= 0 && val <= 100, `${label}: ${key} (${val}) must be within [0, 100]`);
  }
}

function pearsonCorrelation(xs: number[], ys: number[]): number {
  const n = xs.length;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  if (denX === 0 || denY === 0) return 0;
  return num / Math.sqrt(denX * denY);
}

test('1-3. ensurePlayerPhysicalProfile generates 4 deterministic, varied, bounded (0-100) attributes without excessive extremes', () => {
  const sampleBase = {
    id: 'p_det_check_001',
    age: 24,
    position: 'MC' as Position,
    specialTraits: [] as Player['specialTraits'],
  };

  const p1 = ensurePlayerPhysicalProfile(sampleBase);
  const p2 = ensurePlayerPhysicalProfile(sampleBase);
  assertValidPhysicalProfile(p1, 'p1');
  assert.deepEqual(p1, p2);

  // Sample 300 distinct player IDs to verify individual variance and non-extreme distribution
  const pronenessVals: number[] = [];
  const recoveryVals: number[] = [];
  const impactVals: number[] = [];
  const jointVals: number[] = [];

  for (let i = 0; i < 300; i++) {
    const prof = ensurePlayerPhysicalProfile({
      id: `p_dist_${i}`,
      age: 18 + (i % 15),
      position: (['GOL', 'ZAG', 'LD', 'LE', 'VOL', 'MC', 'MEI', 'PD', 'PE', 'ATA'] as Position[])[i % 10],
      specialTraits: [],
    });
    assertValidPhysicalProfile(prof, `p_dist_${i}`);
    pronenessVals.push(prof.injuryProneness);
    recoveryVals.push(prof.muscleRecovery);
    impactVals.push(prof.impactResistance);
    jointVals.push(prof.jointStability);
  }

  for (const [name, vals] of [
    ['injuryProneness', pronenessVals],
    ['muscleRecovery', recoveryVals],
    ['impactResistance', impactVals],
    ['jointStability', jointVals],
  ] as const) {
    const unique = new Set(vals);
    assert.ok(unique.size >= 20, `${name} should exhibit rich individual variation (got ${unique.size} unique values)`);
    const extremes = vals.filter((v) => v <= 10 || v >= 96).length;
    assert.equal(extremes, 0, `${name} should avoid excessive extremes <=10 or >=96 (got ${extremes})`);
  }

  // impactResistance and jointStability should not move automatically with age
  const young = ensurePlayerPhysicalProfile({
    id: 'p_age_stability_test',
    age: 19,
    position: 'ATA',
    specialTraits: [],
  });
  const veteran = ensurePlayerPhysicalProfile({
    id: 'p_age_stability_test',
    age: 36,
    position: 'ATA',
    specialTraits: [],
  });
  assert.equal(young.impactResistance, veteran.impactResistance);
  assert.equal(young.jointStability, veteran.jointStability);
});

test('4. Physical profile attributes are independent of overall and traditional attributes', () => {
  const { players } = generateWorldDatabase();
  const list = Object.values(players);
  assert.ok(list.length > 500);

  const overalls = list.map((p) => p.overall);
  const strengths = list.map((p) => p.attributes.strength);
  const staminas = list.map((p) => p.attributes.stamina);
  const paces = list.map((p) => p.attributes.pace);

  for (const key of ALL_KEYS) {
    const vals = list.map((p) => {
      assertValidPhysicalProfile(p.physicalProfile, p.id);
      return p.physicalProfile[key];
    });
    const rOvr = Math.abs(pearsonCorrelation(overalls, vals));
    const rStr = Math.abs(pearsonCorrelation(strengths, vals));
    const rStam = Math.abs(pearsonCorrelation(staminas, vals));
    const rPace = Math.abs(pearsonCorrelation(paces, vals));

    assert.ok(rOvr < 0.2, `${key} correlation with overall (${rOvr.toFixed(3)}) must stay weak`);
    assert.ok(rStr < 0.2, `${key} correlation with strength (${rStr.toFixed(3)}) must stay weak`);
    assert.ok(rStam < 0.2, `${key} correlation with stamina (${rStam.toFixed(3)}) must stay weak`);
    assert.ok(rPace < 0.2, `${key} correlation with pace (${rPace.toFixed(3)}) must stay weak`);
  }

  // Also ensure the 4 physical attributes are not copies of each other
  const impacts = list.map((p) => p.physicalProfile!.impactResistance);
  const joints = list.map((p) => p.physicalProfile!.jointStability);
  const prones = list.map((p) => p.physicalProfile!.injuryProneness);
  const recs = list.map((p) => p.physicalProfile!.muscleRecovery);

  assert.ok(Math.abs(pearsonCorrelation(impacts, joints)) < 0.2);
  assert.ok(Math.abs(pearsonCorrelation(impacts, prones)) < 0.2);
  assert.ok(Math.abs(pearsonCorrelation(impacts, recs)) < 0.2);
  assert.ok(Math.abs(pearsonCorrelation(joints, prones)) < 0.2);
  assert.ok(Math.abs(pearsonCorrelation(joints, recs)) < 0.2);
});

test('5-6 & 10. Legacy 2-attribute preservation, backfill of missing fields, and normalization idempotency', () => {
  const legacyPlayer = {
    id: 'p_legacy_001',
    age: 26,
    position: 'ZAG' as Position,
    specialTraits: [] as Player['specialTraits'],
    physicalProfile: {
      injuryProneness: 71,
      muscleRecovery: 44,
    },
  };

  const normalized1 = ensurePlayerPhysicalProfile(legacyPlayer);
  assertValidPhysicalProfile(normalized1, 'legacy normalized1');
  // Original 2 attributes must be preserved verbatim
  assert.equal(normalized1.injuryProneness, 71);
  assert.equal(normalized1.muscleRecovery, 44);

  // Calling again must be strictly idempotent
  const normalized2 = ensurePlayerPhysicalProfile({
    ...legacyPlayer,
    physicalProfile: normalized1,
  });
  assert.deepEqual(normalized2, normalized1);

  // Invalid / NaN fields are normalized individually while valid ones stay untouched
  const partialInvalid = ensurePlayerPhysicalProfile({
    id: 'p_partial_nan',
    age: 22,
    position: 'ATA',
    specialTraits: [],
    physicalProfile: {
      injuryProneness: 33,
      muscleRecovery: Number.NaN,
      impactResistance: 82,
      jointStability: undefined,
    },
  });
  assertValidPhysicalProfile(partialInvalid, 'partialInvalid');
  assert.equal(partialInvalid.injuryProneness, 33);
  assert.equal(partialInvalid.impactResistance, 82);

  // State-level migration preserves existing history, activeInjury, and valid 2-field profiles
  const state = createNewGameState('flamengo', undefined, { worldSeed: 4242 });
  const targetId = Object.keys(state.players)[0];
  const sampleHistory = [
    {
      id: 'inj_hist_preserve',
      family: 'muscular' as const,
      severity: 'incapacitating' as const,
      bodyArea: 'posterior_coxa',
      label: 'Estiramento',
      season: 1,
      round: 2,
      roundsMissed: 2,
    },
  ];
  const legacyState = structuredClone(state);
  legacyState.players[targetId].physicalProfile = {
    injuryProneness: 67,
    muscleRecovery: 52,
  } as PlayerPhysicalProfile;
  legacyState.players[targetId].injuryHistory = structuredClone(sampleHistory);

  const mig1 = migrateInjurySystemState(legacyState);
  assertValidPhysicalProfile(mig1.players[targetId].physicalProfile, 'mig1 target');
  assert.equal(mig1.players[targetId].physicalProfile!.injuryProneness, 67);
  assert.equal(mig1.players[targetId].physicalProfile!.muscleRecovery, 52);
  assert.deepEqual(mig1.players[targetId].injuryHistory, sampleHistory);

  // Second run is a strict no-op returning the exact same state reference
  const mig2 = migrateInjurySystemState(mig1);
  assert.equal(mig2, mig1);
});

test('7 & 9. Immediate physicalProfile persistence across all player creation paths', () => {
  // 7a. Initial world database (stars, squad depth, global gems)
  const db = generateWorldDatabase();
  const dbPlayers = Object.values(db.players);
  assert.ok(dbPlayers.length > 1000);
  for (const p of dbPlayers) {
    assertValidPhysicalProfile(p.physicalProfile, `worldDatabase:${p.id}`);
  }

  // 7b. generateProceduralPlayer() directly
  const proc = generateProceduralPlayer({
    id: 'p_proc_direct_1',
    season: 2,
    region: 'América do Sul',
    position: 'MEI',
    clubId: null,
    leagueTier: 2,
    originType: 'regional_emergence',
    rng: createSeededRng('proc_direct_1'),
  });
  assertValidPhysicalProfile(proc.physicalProfile, 'generateProceduralPlayer');

  // 7c. initializeWorldYouthAcademies() + enrollYouthPlayerInAcademy()
  const youthInit = initializeWorldYouthAcademies({
    clubs: db.clubs,
    players: db.players,
    leagues: db.leagues,
    season: 1,
    worldSeed: 7777,
    populationSequence: 1,
    userClubId: 'flamengo',
  });
  const enrolled = enrollYouthPlayerInAcademy({
    id: 'p_enroll_direct_1',
    season: 1,
    club: youthInit.clubs['flamengo'],
    leagueTier: 1,
    categoryId: 'sub17',
    existingCategoryRoster: [],
    originSource: 'club_academy',
    rng: createSeededRng('enroll_direct_1'),
  });
  assert.ok(enrolled);
  assertValidPhysicalProfile(enrolled.physicalProfile, 'enrollYouthPlayerInAcademy');
  for (const p of Object.values(youthInit.players)) {
    assertValidPhysicalProfile(p.physicalProfile, `youthInit:${p.id}`);
  }

  // 7d. Annual senior world population generation (club deficits + global pool)
  const popRes = runAnnualWorldPopulationCycle({
    finishedSeason: 1,
    nextSeason: 2,
    worldSeed: 7777,
    populationSequence: youthInit.populationSequence,
    userClubId: 'flamengo',
    leagues: db.leagues,
    clubs: youthInit.clubs,
    players: youthInit.players,
    scoutReports: [],
    observedPlayerIds: [],
    observerReports: {},
  });
  assert.ok(popRes.summary.generatedPlayerIds.length > 0, 'Expected annual senior/global players generated');
  for (const gid of popRes.summary.generatedPlayerIds) {
    assertValidPhysicalProfile(popRes.players[gid]?.physicalProfile, `annualPop:${gid}`);
  }

  // 7e. Annual youth academy intake replenishment
  const intakeRes = replenishAnnualYouthIntakes({
    nextSeason: 2,
    worldSeed: 7777,
    populationSequence: popRes.populationSequence,
    userClubId: 'flamengo',
    leagues: db.leagues,
    clubs: popRes.clubs,
    players: popRes.players,
  });
  assert.ok(intakeRes.generatedYouthIds.length > 0, 'Expected annual youth intakes generated');
  for (const yid of intakeRes.generatedYouthIds) {
    assertValidPhysicalProfile(intakeRes.players[yid]?.physicalProfile, `annualYouth:${yid}`);
  }

  // 7f. Regional capture prospects (createRegionalYouthProspect exercised through initialize/advance)
  let capState = createNewGameState('flamengo', undefined, { worldSeed: 5151 });
  const captureInit = initializeWorldCaptureNetworks({
    clubs: capState.clubs,
    players: capState.players,
    leagues: capState.leagues,
    town: capState.town,
    userClubId: capState.userClubId,
    season: 1,
    worldSeed: 5151,
    populationSequence: capState.populationSequence ?? 1,
  });
  capState = {
    ...capState,
    clubs: captureInit.clubs,
    players: captureInit.players,
    populationSequence: captureInit.populationSequence,
  };
  for (let r = 1; r <= 6; r++) {
    capState = advanceRegionalCaptureRound({ ...capState, currentRound: r });
  }
  const regionalProspects = Object.values(capState.players).filter(
    (p) => p.originType === 'regional_emergence' || p.originType === 'scout_discovery',
  );
  assert.ok(regionalProspects.length > 0, 'Expected at least one regional capture prospect');
  for (const rp of regionalProspects) {
    assertValidPhysicalProfile(rp.physicalProfile, `regionalProspect:${rp.id}`);
  }

  // 7g. Open trial via president conversation (p_tryout_...)
  const convState = createNewGameState('flamengo', undefined, { worldSeed: 6161 });
  const scoutStaff = convState.owner.staff.find((s) => s.role === 'Chefe de Olheiros') ?? convState.owner.staff[0];
  const staffTopics = getTopicsForContact(convState, 'staff', scoutStaff.id);
  const tryoutTopic = staffTopics.find((t) => t.id === 'staff_scout_tryout');
  assert.ok(tryoutTopic, 'Expected staff_scout_tryout topic for Chefe de Olheiros');
  const beforeIds = new Set(Object.keys(convState.players));
  const tryoutRes = executePresidentConversation(convState, 'staff', scoutStaff.id, tryoutTopic.id);
  assert.equal(tryoutRes.error, undefined);
  const createdTryouts = Object.values(tryoutRes.state.players).filter((p) => !beforeIds.has(p.id));
  assert.ok(createdTryouts.length > 0, 'Expected tryout player to be created');
  for (const tp of createdTryouts) {
    assertValidPhysicalProfile(tp.physicalProfile, `tryout:${tp.id}`);
  }

  // 7h. Hometown youth proposal (youth_promotion without playerId)
  const propState = createNewGameState('flamengo', undefined, { worldSeed: 6262 });
  const syntheticProposal = {
    id: 'prop_youth_phys_test',
    round: 1,
    type: 'youth_promotion' as const,
    senderName: 'Diretor de Base',
    senderRole: 'Diretor de Categorias de Base',
    title: 'Promover joia local',
    description: 'Teste de criação de perfil físico na proposta da cidade.',
    cost: 0,
    youthCandidate: {
      name: 'Rafael Teste',
      age: 17,
      position: 'PD' as Position,
      overall: 60,
      potential: 78,
    },
  };
  const beforePropIds = new Set(Object.keys(propState.players));
  const afterProp = resolveExecutiveProposal(
    { ...propState, proposals: [syntheticProposal] },
    syntheticProposal.id,
    true,
  );
  const createdFromProp = Object.values(afterProp.players).filter((p) => !beforePropIds.has(p.id));
  assert.equal(createdFromProp.length, 1);
  assertValidPhysicalProfile(createdFromProp[0].physicalProfile, 'hometownProposalYouth');

  // 7i. Owner heir promotion to squad
  const heirState = createNewGameState('flamengo', undefined, { worldSeed: 6363 });
  const heirStateWithCandidate = {
    ...heirState,
    owner: {
      ...heirState.owner,
      heirs: [
        {
          id: 'heir_phys_test',
          name: 'Enzo Herdeiro',
          age: 18,
          talent: 79,
          ambition: 'Promessa da Base' as const,
          promotedToSquad: false,
        },
      ],
    },
  };
  const afterHeir = promoteHeirToSquad(heirStateWithCandidate, 'heir_phys_test');
  const heirPlayer = afterHeir.players['p_heir_heir_phys_test'];
  assert.ok(heirPlayer);
  assertValidPhysicalProfile(heirPlayer.physicalProfile, 'ownerHeir');
});

test('8. Physical profile is strictly preserved during youth promotion and club transfers', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 9090 });

  // Promotion preservation with custom distinctive profile
  const youth = Object.values(state.players).find(
    (p) => p.clubId === 'flamengo' && p.squadLevel === 'youth' && p.age >= 15,
  )!;
  assert.ok(youth);
  const customYouthProfile: PlayerPhysicalProfile = {
    injuryProneness: 61,
    muscleRecovery: 48,
    impactResistance: 77,
    jointStability: 39,
  };
  const stateWithCustomYouth = {
    ...state,
    players: {
      ...state.players,
      [youth.id]: {
        ...youth,
        physicalProfile: customYouthProfile,
      },
    },
  };

  const promoRes = promoteYouthPlayerToSenior(stateWithCustomYouth, youth.id);
  assert.equal(promoRes.ok, true);
  assert.deepEqual(promoRes.state.players[youth.id].physicalProfile, customYouthProfile);

  // Permanent transfer via ecosystem preserves profile verbatim
  const senior = Object.values(promoRes.state.players).find(
    (p) => p.clubId === 'flamengo' && p.squadLevel === 'senior' && p.id !== youth.id && !p.activeLoan,
  )!;
  const targetClub = Object.values(promoRes.state.clubs).find((c) => c.id !== 'flamengo')!;
  const customSeniorProfile: PlayerPhysicalProfile = {
    injuryProneness: 29,
    muscleRecovery: 83,
    impactResistance: 64,
    jointStability: 88,
  };
  const stateForTransfer = {
    ...promoRes.state,
    players: {
      ...promoRes.state.players,
      [senior.id]: {
        ...senior,
        physicalProfile: customSeniorProfile,
      },
    },
  };

  const ecoTransfer = applyPermanentTransferWithEcosystem({
    state: stateForTransfer,
    playerId: senior.id,
    buyingClubId: targetClub.id,
    fee: 1_000_000,
    rebuildSellerLineup: true,
    addToBuyerBenchIfRoom: false,
  });
  assert.deepEqual(ecoTransfer.state.players[senior.id].physicalProfile, customSeniorProfile);

  // Transfer via sellUserPlayer also preserves profile verbatim
  const anotherSenior = Object.values(ecoTransfer.state.players).find(
    (p) => p.clubId === 'flamengo' && p.squadLevel === 'senior' && !p.activeLoan,
  )!;
  const beforeSellProfile = structuredClone(anotherSenior.physicalProfile);
  assertValidPhysicalProfile(beforeSellProfile, 'beforeSellProfile');
  const stateWithDepthForSell = {
    ...ecoTransfer.state,
    players: {
      ...ecoTransfer.state.players,
      p_test_phys_depth_33: {
        ...anotherSenior,
        id: 'p_test_phys_depth_33',
        name: 'Reserva Profundidade Fisico',
        activeLoan: undefined,
        squadLevel: 'senior' as const,
      },
    },
  };
  const afterSell = sellUserPlayer(stateWithDepthForSell, anotherSenior.id);
  assert.notEqual(afterSell.players[anotherSenior.id].clubId, 'flamengo');
  assert.deepEqual(afterSell.players[anotherSenior.id].physicalProfile, beforeSellProfile);
});
