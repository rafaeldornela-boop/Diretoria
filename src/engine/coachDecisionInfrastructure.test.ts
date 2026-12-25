import test from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState, advanceRoundAndSimulateOthers, startNextSeason } from './seasonEngine';
import { simulateMatch } from './matchSimulationEngine';
import {
  AVAILABLE_COACHES,
  hireClubCoach,
} from './hometownEngine';
import {
  createInterimCoach,
  dismissClubCoach,
  ensureStaffMarketState,
  generateProceduralInitialCoach,
} from './staffMarketEngine';
import {
  appendCoachDecisionRecord,
  buildCoachMatchProfile,
  buildDeterministicOpponentCoach,
  buildObservationFromSnapshot,
  createCoachDecisionId,
  createCoachEvaluationId,
  createCoachRecordId,
  createCoachRngStream,
  createEmptyCoachMatchMemory,
  deriveCoachCompetencies,
  deriveCoachStreamSeed,
  ensureClubCoach,
  ensureCoachCompetencies,
  replaceClubCoach,
} from './coachDecisionInfrastructure';
import type { ClubStaffCoach } from '../types/game';
import type { CoachDecision, CoachMatchSnapshot } from '../types/coachDecision';

test('deriveCoachCompetencies and ensureCoachCompetencies backfill missing fields without overwriting valid ones', () => {
  const legacyCoach: ClubStaffCoach = {
    name: 'Técnico Legado',
    style: 'Posse & Base',
    rating: 80,
    preferredFormation: '4-3-3',
    weeklyWage: 50_000,
    trust: 76,
  };

  const migrated = ensureCoachCompetencies(legacyCoach);
  assert.ok(migrated.competencies);
  assert.equal(migrated.competencies.perception, 83);
  assert.equal(migrated.competencies.judgment, 82);
  assert.equal(migrated.competencies.execution, 79);

  // Existing valid competencies must never be overwritten
  const customCoach: ClubStaffCoach = {
    ...legacyCoach,
    competencies: { perception: 91, judgment: 67, execution: 74 },
  };
  const preserved = ensureCoachCompetencies(customCoach);
  assert.deepEqual(preserved.competencies, { perception: 91, judgment: 67, execution: 74 });

  // Partial competencies preserve valid fields and backfill missing ones
  const partialCoach = {
    ...legacyCoach,
    competencies: { perception: 95 } as unknown as ClubStaffCoach['competencies'],
  };
  const partialMigrated = ensureCoachCompetencies(partialCoach);
  assert.equal(partialMigrated.competencies?.perception, 95);
  assert.equal(partialMigrated.competencies?.judgment, 82);
  assert.equal(partialMigrated.competencies?.execution, 79);
});

test('all coach creation, hiring, dismissal, and state migration paths preserve competencies', () => {
  const state = createNewGameState('fla', undefined, { ownerName: 'Presidente Teste' });
  assert.ok(state.owner.coach.competencies);
  assert.ok(state.staffMarket?.coaches.every((c) => Boolean(c.competencies)));

  const interim = createInterimCoach('4-3-3');
  assert.deepEqual(interim.competencies, deriveCoachCompetencies(62, 'Equilibrado', true));

  const proc = generateProceduralInitialCoach(state.clubs[state.userClubId], 'test_seed');
  assert.ok(proc.competencies);

  assert.ok(AVAILABLE_COACHES.every((c) => Boolean(c.competencies)));

  // Hiring preserves custom competencies
  const candidateWithCustomComp: ClubStaffCoach = {
    ...AVAILABLE_COACHES[0],
    competencies: { perception: 88, judgment: 85, execution: 81 },
  };
  const afterHire = hireClubCoach(state, candidateWithCustomComp);
  assert.deepEqual(afterHire.owner.coach.competencies, {
    perception: 88,
    judgment: 85,
    execution: 81,
  });

  // Dismissal creates interim with competencies
  const dismissed = dismissClubCoach(afterHire);
  assert.equal(dismissed.ok, true);
  if (dismissed.ok) {
    assert.equal(dismissed.nextState.owner.coach.isInterim, true);
    assert.ok(dismissed.nextState.owner.coach.competencies);
  }

  // Legacy state migration backfills without overwriting
  const legacyState = {
    ...state,
    owner: {
      ...state.owner,
      coach: {
        name: state.owner.coach.name,
        style: state.owner.coach.style,
        rating: state.owner.coach.rating,
        preferredFormation: state.owner.coach.preferredFormation,
        weeklyWage: state.owner.coach.weeklyWage,
      },
    },
  };
  const migratedState = ensureStaffMarketState(legacyState);
  assert.ok(migratedState.owner.coach.competencies);
});

test('opponent coach profiles are deterministic and persist across seasons until explicitly replaced', () => {
  const state = createNewGameState('fla', undefined, { ownerName: 'Presidente Teste' });
  const opponentClub = Object.values(state.clubs).find((c) => c.id !== state.userClubId)!;
  assert.ok(opponentClub.coach, 'new game must persist opponent coach on club');

  // Persisted coach stays identical across calls and season numbers
  const oppA = buildDeterministicOpponentCoach(opponentClub, 1, 7777);
  const oppB = buildDeterministicOpponentCoach(opponentClub, 1, 7777);
  const oppNextSeason = buildDeterministicOpponentCoach(opponentClub, 2, 7777);
  assert.deepEqual(oppA, oppB);
  assert.deepEqual(oppNextSeason, oppA);

  // Club without persisted coach receives a valid, deterministic coach
  const clubWithoutCoach = { ...opponentClub, coach: undefined };
  const gen1 = buildDeterministicOpponentCoach(clubWithoutCoach, 1, 7777);
  const gen2 = buildDeterministicOpponentCoach(clubWithoutCoach, 1, 7777);
  assert.deepEqual(gen1, gen2);
  assert.ok(gen1.name.trim().length > 0);
  assert.ok(gen1.competencies);
  assert.ok(gen1.personalityTraits);

  const profile = buildCoachMatchProfile(oppA, {
    clubId: opponentClub.id,
    side: 'away',
    season: 1,
    isUserClub: false,
  });
  assert.equal(profile.personality.role, 'coach');
  assert.equal(profile.personality.displayName, oppA.name);
  assert.deepEqual(profile.competencies, oppA.competencies);
});

test('opponent coach continuity holds across season rollover, explicit replacement, save reload, and legacy migration', () => {
  const state = createNewGameState('fla', undefined, {
    ownerName: 'Presidente Teste',
    worldSeed: 9090,
  });
  const oppIds = Object.keys(state.clubs).filter((id) => id !== state.userClubId);
  assert.ok(oppIds.length > 0);
  assert.equal(state.clubs[state.userClubId].coach, undefined, 'user club stays governed by owner.coach');
  for (const id of oppIds) {
    assert.ok(state.clubs[id].coach, `opponent club ${id} must have a persisted coach`);
  }

  // Snapshot all opponent coaches before season transition
  const beforeByClub = new Map(oppIds.map((id) => [id, structuredClone(state.clubs[id].coach!)]));

  // (1 & 2) Season rollover preserves every opponent coach and all attributes
  const nextSeasonState = startNextSeason(state);
  assert.equal(nextSeasonState.season, state.season + 1);
  for (const id of oppIds) {
    assert.deepEqual(
      nextSeasonState.clubs[id].coach,
      beforeByClub.get(id),
      `opponent coach for ${id} must stay identical after startNextSeason`,
    );
  }

  // Verify match simulation uses the persisted coach on season 2
  const sampleOppId = oppIds[0];
  const sampleFx = nextSeasonState.fixtures.find(
    (f) => f.awayClubId === sampleOppId && f.homeClubId !== nextSeasonState.userClubId,
  )!;
  const simOut = simulateMatch(sampleFx, nextSeasonState.clubs, nextSeasonState.players, {
    season: nextSeasonState.season,
    worldSeed: nextSeasonState.worldSeed,
  });
  assert.equal(simOut.coachProfiles?.away.name, beforeByClub.get(sampleOppId)!.name);
  assert.equal(simOut.coachProfiles?.away.style, beforeByClub.get(sampleOppId)!.style);
  assert.deepEqual(
    simOut.coachProfiles?.away.competencies,
    beforeByClub.get(sampleOppId)!.competencies,
  );
  assert.deepEqual(
    simOut.coachProfiles?.away.personalityTraits,
    beforeByClub.get(sampleOppId)!.personalityTraits,
  );

  // (3) Explicit replacement changes coach and survives next season rollover
  const explicitCoach: ClubStaffCoach = {
    name: 'Carlos Explicit',
    style: 'Posse & Base',
    rating: 86,
    preferredFormation: '4-2-3-1',
    weeklyWage: 95_000,
    trust: 82,
    competencies: { perception: 88, judgment: 85, execution: 84 },
    personalityTraits: { riskAppetite: 58, patience: 74, adaptability: 66, demandingness: 60 },
  };
  const replacedState: typeof nextSeasonState = {
    ...nextSeasonState,
    clubs: {
      ...nextSeasonState.clubs,
      [sampleOppId]: replaceClubCoach(nextSeasonState.clubs[sampleOppId], explicitCoach),
    },
  };
  const season3State = startNextSeason(replacedState);
  const s3Coach = season3State.clubs[sampleOppId].coach!;
  assert.ok(typeof s3Coach.id === 'string' && s3Coach.id.length > 0);
  assert.notEqual(s3Coach.id, beforeByClub.get(sampleOppId)!.id);
  const { id: _s3CoachId, ...s3CoachWithoutId } = s3Coach;
  void _s3CoachId;
  assert.deepEqual(s3CoachWithoutId, explicitCoach);

  // (5) Save reload does not alter persisted coaches and migration is strictly idempotent
  const reloaded = ensureStaffMarketState(JSON.parse(JSON.stringify(season3State)));
  for (const id of oppIds) {
    assert.deepEqual(reloaded.clubs[id].coach, season3State.clubs[id].coach);
  }
  const reloadedTwice = ensureStaffMarketState(reloaded);
  assert.equal(reloadedTwice, reloaded, 'ensureStaffMarketState must be strictly idempotent');

  // (4 & 6) Legacy save without club.coach (and partial coach missing traits/competencies) backfills deterministically
  const legacySave = JSON.parse(JSON.stringify(state));
  const missingCoachId = oppIds[0];
  const partialCoachId = oppIds[1];
  delete legacySave.clubs[missingCoachId].coach;
  legacySave.clubs[partialCoachId].coach = {
    name: 'Técnico Antigo',
    style: 'Defesa Sólida',
    rating: 74,
    preferredFormation: '5-3-2',
    weeklyWage: 32_000,
    trust: 68,
  };
  const migratedA = ensureStaffMarketState(legacySave);
  const migratedB = ensureStaffMarketState(JSON.parse(JSON.stringify(legacySave)));
  assert.ok(migratedA.clubs[missingCoachId].coach);
  assert.deepEqual(migratedA.clubs[missingCoachId].coach, migratedB.clubs[missingCoachId].coach);
  assert.deepEqual(
    migratedA.clubs[missingCoachId].coach,
    ensureClubCoach(legacySave.clubs[missingCoachId], legacySave.worldSeed, legacySave.season),
  );
  // Partial coach keeps its original identity and only fills missing competencies/personalityTraits
  assert.equal(migratedA.clubs[partialCoachId].coach?.name, 'Técnico Antigo');
  assert.equal(migratedA.clubs[partialCoachId].coach?.style, 'Defesa Sólida');
  assert.equal(migratedA.clubs[partialCoachId].coach?.preferredFormation, '5-3-2');
  assert.ok(migratedA.clubs[partialCoachId].coach?.competencies);
  assert.ok(migratedA.clubs[partialCoachId].coach?.personalityTraits);
});

test('coach RNG streams are independent from main match RNG and match outcomes are unchanged', () => {
  const state = createNewGameState('fla', undefined, { ownerName: 'Presidente Teste' });
  const fx = state.fixtures.find((f) => f.round === state.currentRound)!;

  const homeProfile = buildCoachMatchProfile(
    buildDeterministicOpponentCoach(state.clubs[fx.homeClubId], state.season, state.worldSeed),
    {
      clubId: fx.homeClubId,
      side: 'home',
      season: state.season,
      isUserClub: fx.homeClubId === state.userClubId,
    },
  );
  const awayProfile = buildCoachMatchProfile(
    buildDeterministicOpponentCoach(state.clubs[fx.awayClubId], state.season, state.worldSeed),
    {
      clubId: fx.awayClubId,
      side: 'away',
      season: state.season,
      isUserClub: false,
    },
  );

  const baseline = simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: state.worldSeed,
  });

  const observedSnapshots: CoachMatchSnapshot[] = [];
  const withInfra = simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: state.worldSeed,
    homeCoach: homeProfile,
    awayCoach: awayProfile,
    onSnapshotObservation: (snap) => {
      const mutable = snap as unknown as CoachMatchSnapshot;
      observedSnapshots.push(mutable);
      // Attempt to mutate callback snapshot — must not affect internal memory
      mutable.ownTeam.tactics.starterIds[0] = 'mutated_id';
      mutable.ownTeam.players.length = 0;
    },
  });

  assert.equal(withInfra.homeGoals, baseline.homeGoals);
  assert.equal(withInfra.awayGoals, baseline.awayGoals);
  assert.equal(withInfra.homeXg, baseline.homeXg);
  assert.equal(withInfra.awayXg, baseline.awayXg);
  assert.equal(withInfra.events.length, baseline.events.length);
  assert.deepEqual(withInfra.playerMatchStats, baseline.playerMatchStats);
  assert.equal(withInfra.coachProfiles?.home.name, homeProfile.name);
  assert.equal(withInfra.coachProfiles?.away.name, awayProfile.name);

  // Independent RNG streams for home and away are distinct & deterministic
  const homeSeed = deriveCoachStreamSeed(baseline.seed, 'home');
  const awaySeed = deriveCoachStreamSeed(baseline.seed, 'away');
  assert.notEqual(homeSeed, awaySeed);
  const r1 = createCoachRngStream(baseline.seed, 'home')();
  const r2 = createCoachRngStream(baseline.seed, 'home')();
  assert.equal(r1, r2);

  // Verify matching scheduled + post_goal evaluations for both coaches even without callback
  const baseHomeCount = baseline.coachMemory!.home.evaluationsCount;
  assert.ok(baseHomeCount >= 8 || baseline.coachMemory!.home.records.some((r) => r.trigger === 'post_goal'));
  assert.equal(baseline.coachMemory?.away.evaluationsCount, baseHomeCount);
  assert.equal(withInfra.coachMemory?.home.evaluationsCount, baseHomeCount);
  assert.equal(withInfra.coachMemory?.away.evaluationsCount, baseHomeCount);

  // Verify checkpoint ordering and symmetric minutes for both coaches (no same-minute duplicates)
  const homeSnaps = observedSnapshots.filter((s) => s.ownSide === 'home');
  const awaySnaps = observedSnapshots.filter((s) => s.ownSide === 'away');
  assert.equal(homeSnaps.length, baseHomeCount);
  assert.equal(awaySnaps.length, baseHomeCount);

  homeSnaps.forEach((s, i) => {
    assert.equal(s.minute, awaySnaps[i].minute, `home and away evaluated at same minute (idx=${i}, home=${s.minute}, away=${awaySnaps[i].minute})`);
    if (i > 0) {
      assert.ok(
        s.minute > homeSnaps[i - 1].minute,
        `evaluation minutes must be strictly increasing (idx=${i}, prev=${homeSnaps[i - 1].minute}, curr=${s.minute}, trigger=${s.trigger ?? 'scheduled'})`,
      );
    }
    if ((s.trigger ?? 'scheduled') === 'scheduled') {
      assert.ok(
        [15, 25, 35, 45, 55, 65, 75, 85].some((m) => s.minute >= m && s.minute <= m + 2),
        `scheduled evaluation outside +2m checkpoint window: minute=${s.minute}, trigger=${s.trigger ?? 'scheduled'}, timeline=${homeSnaps.map((x) => `${x.minute}:${x.trigger ?? 'scheduled'}`).join(',')}`,
      );
    }
  });

  assert.equal(homeSnaps[0].deltaFromPrevious, null);
  assert.ok(homeSnaps[1].deltaFromPrevious !== null);
  assert.equal(homeSnaps[1].deltaFromPrevious!.previousEvaluationMinute, homeSnaps[0].minute);

  // Internal memory was not mutated by callback
  assert.ok(withInfra.coachMemory!.home.lastSnapshot!.ownTeam.players.length >= 11);
  assert.notEqual(withInfra.coachMemory!.home.lastSnapshot!.ownTeam.tactics.starterIds[0], 'mutated_id');

  // Callback throwing an error must not interrupt simulation
  const withThrowingCb = simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: state.worldSeed,
    onSnapshotObservation: () => {
      throw new Error('Callback failure must be ignored');
    },
  });
  assert.equal(withThrowingCb.homeGoals, baseline.homeGoals);
  assert.equal(withThrowingCb.coachMemory?.home.evaluationsCount, baseHomeCount);

  // Same seed & inputs produce equivalent snapshots
  assert.deepEqual(baseline.coachMemory?.home.lastSnapshot, withInfra.coachMemory?.home.lastSnapshot);
});

test('decision records and match memory use deterministic IDs and do not double-count evaluations', () => {
  const state = createNewGameState('fla', undefined, { ownerName: 'Presidente Teste' });
  const fx = state.fixtures.find((f) => f.round === state.currentRound)!;
  const profile = buildCoachMatchProfile(state.owner.coach, {
    clubId: state.userClubId,
    side: 'home',
    season: state.season,
    isUserClub: true,
  });

  const snaps: CoachMatchSnapshot[] = [];
  simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: state.worldSeed,
    homeCoach: profile,
    onSnapshotObservation: (s) => {
      if (s.ownSide === 'home') snaps.push(s as unknown as CoachMatchSnapshot);
    },
  });

  const snap = snaps[0];
  const evalId = createCoachEvaluationId(fx.id, 'home', snap.minute, 1);
  const decId = createCoachDecisionId(fx.id, 'home', snap.minute, 1);
  const recId = createCoachRecordId(fx.id, 'home', snap.minute, 1);

  assert.equal(snap.evaluationId, evalId);

  const decision: CoachDecision = {
    type: 'tactical_adjustment',
    decisionId: decId,
    changes: { pressing: 'gegenpress', mentality: 'ofensiva' },
    reason: 'Infraestrutura de teste',
    confidence: 0.75,
  };

  const memory0 = createEmptyCoachMatchMemory({
    fixtureId: fx.id,
    season: state.season,
    profile,
  });
  const obs = buildObservationFromSnapshot(snap, 'Observação inicial', ['posse_equilibrada']);
  const memory1 = appendCoachDecisionRecord(memory0, {
    recordId: recId,
    evaluationId: evalId,
    minute: snap.minute,
    side: 'home',
    coachId: profile.coachId,
    coachName: profile.name,
    observation: obs,
    decision,
    rationale: decision.reason,
    confidence: decision.confidence,
    accepted: true,
    executed: true,
    consequences: null,
  });

  // Decision recording must NOT increment evaluationsCount
  assert.equal(memory1.evaluationsCount, 0);
  assert.equal(memory1.records.length, 1);
  assert.equal(memory1.records[0].consequences, null);
  assert.equal(memory1.records[0].recordId, recId);
});

test('advanceRoundAndSimulateOthers integrates home and away coach profiles and persists coachMemory in MatchReport', () => {
  let state = createNewGameState('fla', undefined, { ownerName: 'Presidente Teste' });
  const userFx = state.fixtures.find(
    (f) => !f.played && (f.homeClubId === state.userClubId || f.awayClubId === state.userClubId),
  )!;
  while (state.currentRound <= userFx.round) {
    state = advanceRoundAndSimulateOthers(state);
  }
  const playedFx = state.fixtures.find((f) => f.id === userFx.id)!;
  assert.equal(playedFx.played, true);
  const homeMem = playedFx.report?.coachMemory?.home;
  const awayMem = playedFx.report?.coachMemory?.away;
  assert.ok(homeMem && awayMem);
  assert.equal(homeMem.evaluationsCount, homeMem.records.length);
  assert.equal(awayMem.evaluationsCount, awayMem.records.length);
  assert.equal(homeMem.evaluationsCount, awayMem.evaluationsCount);
  assert.ok(homeMem.evaluationsCount >= 8 || homeMem.records.some((r) => r.trigger === 'post_goal'));
});

test('Stage 2 (1-7): coachId adversário permanece estável entre temporadas, único entre clubes, muda em substituição legítima e preserva migração/determinismo', () => {
  const state = createNewGameState('fla', undefined, {
    ownerName: 'Presidente Teste',
    worldSeed: 202607,
  });
  const oppIds = Object.keys(state.clubs).filter((id) => id !== state.userClubId);
  assert.ok(oppIds.length >= 90);

  // (1 & 2) Sem colisões entre treinadores diferentes e mesmo coachId após startNextSeason
  const s1Ids = new Set<string>();
  const idByClubS1 = new Map<string, string>();
  const coachBefore = new Map<string, string>();
  for (const clubId of oppIds) {
    const coach = buildDeterministicOpponentCoach(state.clubs[clubId], state.season, state.worldSeed);
    const prof = buildCoachMatchProfile(coach, {
      clubId,
      side: 'away',
      season: state.season,
      isUserClub: false,
    });
    assert.ok(prof.coachId.length > 0);
    assert.equal(prof.coachId.includes(`_s${state.season}`), false, `coachId não deve conter sufixo sazonal: ${prof.coachId}`);
    assert.equal(s1Ids.has(prof.coachId), false, `colisão de coachId detectada: ${prof.coachId}`);
    s1Ids.add(prof.coachId);
    idByClubS1.set(clubId, prof.coachId);
    coachBefore.set(clubId, JSON.stringify(state.clubs[clubId].coach));
  }

  const nextState = startNextSeason(state);
  for (const clubId of oppIds) {
    // (5) Persistência de Club.coach intacta
    assert.equal(JSON.stringify(nextState.clubs[clubId].coach), coachBefore.get(clubId));
    const profS2 = buildCoachMatchProfile(
      buildDeterministicOpponentCoach(nextState.clubs[clubId], nextState.season, nextState.worldSeed),
      { clubId, side: 'away', season: nextState.season, isUserClub: false },
    );
    // (1) Mesmo coachId na virada de temporada
    assert.equal(profS2.coachId, idByClubS1.get(clubId));
  }

  // (3) Substituição legítima produz nova identidade (mesmo se atributos/nome coincidirem)
  const sampleClub = nextState.clubs[oppIds[0]];
  const oldId = idByClubS1.get(oppIds[0])!;
  const replacedDiff = replaceClubCoach(sampleClub, {
    name: 'Novo Treinador Substituto',
    style: 'Ofensivo',
    rating: 78,
    preferredFormation: '4-3-3',
    weeklyWage: 50_000,
  });
  const replacedDiffProf = buildCoachMatchProfile(replacedDiff.coach!, {
    clubId: sampleClub.id,
    side: 'away',
    season: nextState.season,
    isUserClub: false,
  });
  assert.notEqual(replacedDiffProf.coachId, oldId);

  const replacedClone = replaceClubCoach(sampleClub, {
    ...sampleClub.coach!,
  });
  assert.notEqual(replacedClone.coach!.id, sampleClub.coach!.id);

  // (4) Saves antigos sem coach.id migram de forma estável e idempotente
  const legacyCoach = { ...sampleClub.coach! };
  delete legacyCoach.id;
  const legacyState = {
    ...state,
    clubs: {
      ...state.clubs,
      [sampleClub.id]: { ...sampleClub, coach: legacyCoach },
    },
  };
  const migrated1 = ensureStaffMarketState(legacyState);
  const migratedId1 = migrated1.clubs[sampleClub.id].coach!.id;
  assert.ok(migratedId1 && !migratedId1.includes('_s1'));
  const migrated2 = ensureStaffMarketState(migrated1);
  assert.equal(migrated2.clubs[sampleClub.id].coach!.id, migratedId1);
  assert.equal(migrated2.clubs[sampleClub.id].coach, migrated1.clubs[sampleClub.id].coach);

  // (4b) Mesmo sem migrar previamente, buildCoachMatchProfile mantém ID estável entre temporadas
  const legacyProfS1 = buildCoachMatchProfile(legacyCoach, {
    clubId: sampleClub.id,
    side: 'away',
    season: 1,
    isUserClub: false,
  });
  const legacyProfS3 = buildCoachMatchProfile(legacyCoach, {
    clubId: sampleClub.id,
    side: 'away',
    season: 3,
    isUserClub: false,
  });
  assert.equal(legacyProfS1.coachId, legacyProfS3.coachId);

  // (6 & 7) Determinismo preservado na simulação de partida
  const fx = state.fixtures.find((f) => f.leagueId === 'br_a' && !f.isKnockout)!;
  const hc = buildCoachMatchProfile(
    buildDeterministicOpponentCoach(state.clubs[fx.homeClubId], 1, state.worldSeed),
    { clubId: fx.homeClubId, side: 'home', season: 1, isUserClub: false },
  );
  const ac = buildCoachMatchProfile(
    buildDeterministicOpponentCoach(state.clubs[fx.awayClubId], 1, state.worldSeed),
    { clubId: fx.awayClubId, side: 'away', season: 1, isUserClub: false },
  );
  const simA = simulateMatch(fx, state.clubs, state.players, { season: 1, worldSeed: 4242, homeCoach: hc, awayCoach: ac });
  const simB = simulateMatch(fx, state.clubs, state.players, { season: 1, worldSeed: 4242, homeCoach: hc, awayCoach: ac });
  assert.equal(simA.homeGoals, simB.homeGoals);
  assert.equal(simA.awayGoals, simB.awayGoals);
  assert.deepEqual(simA.coachMemory, simB.coachMemory);
});

test('Estabilização 1.1: caminhos de saída antecipada preservam janela [15..85]+2, pós-gol, ausência de duplicidade e determinismo', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const fixtures = state.fixtures.filter((f) => f.leagueId === 'br_a' && !f.isKnockout).slice(0, 6);
  const checkpoints = [15, 25, 35, 45, 55, 65, 75, 85];
  let sawPostGoalEval = false;

  for (const fx of fixtures) {
    for (const seed of [101, 202, 303, 404, 505]) {
      const snaps: CoachMatchSnapshot[] = [];
      const resA = simulateMatch(fx, state.clubs, state.players, {
        season: state.season,
        worldSeed: seed,
        onSnapshotObservation: (snap) => {
          snaps.push(snap as CoachMatchSnapshot);
        },
      });
      const resB = simulateMatch(fx, state.clubs, state.players, {
        season: state.season,
        worldSeed: seed,
      });

      assert.equal(resA.homeGoals, resB.homeGoals);
      assert.equal(resA.awayGoals, resB.awayGoals);
      assert.deepEqual(resA.coachMemory, resB.coachMemory);

      const homeSnaps = snaps.filter((s) => s.ownSide === 'home');
      const awaySnaps = snaps.filter((s) => s.ownSide === 'away');
      assert.equal(homeSnaps.length, awaySnaps.length);

      for (let i = 0; i < homeSnaps.length; i++) {
        const hs = homeSnaps[i];
        const as = awaySnaps[i];
        assert.equal(
          hs.minute,
          as.minute,
          `fx=${fx.id} seed=${seed} idx=${i}: home(${hs.minute}) !== away(${as.minute})`,
        );
        const trig = hs.trigger ?? 'scheduled';
        if (i > 0) {
          assert.ok(
            hs.minute > homeSnaps[i - 1].minute,
            `fx=${fx.id} seed=${seed}: duplicate/non-increasing minute ${hs.minute} (${trig}) after ${homeSnaps[i - 1].minute}`,
          );
        }
        if (trig === 'scheduled') {
          assert.ok(
            checkpoints.some((m) => hs.minute >= m && hs.minute <= m + 2),
            `fx=${fx.id} seed=${seed}: scheduled eval out of window at minute=${hs.minute}, trigger=${trig}, timeline=${homeSnaps.map((x) => `${x.minute}:${x.trigger ?? 'scheduled'}`).join(',')}`,
          );
        } else if (trig === 'post_goal') {
          sawPostGoalEval = true;
          assert.ok(hs.minute < 90, `fx=${fx.id} seed=${seed}: post_goal eval must occur before 90'`);
        }
      }

      // Every expected checkpoint must either be covered by a scheduled eval in [m, m+2]
      // or absorbed by a post_goal eval in [m-2, m+2]
      for (const cp of checkpoints) {
        const covered = homeSnaps.some((s) => {
          const trig = s.trigger ?? 'scheduled';
          if (trig === 'scheduled') return s.minute >= cp && s.minute <= cp + 2;
          return s.minute >= cp - 2 && s.minute <= cp + 2;
        });
        assert.ok(
          covered,
          `fx=${fx.id} seed=${seed}: checkpoint ${cp}' missed! timeline=${homeSnaps.map((x) => `${x.minute}:${x.trigger ?? 'scheduled'}`).join(',')}`,
        );
      }
    }
  }

  assert.ok(sawPostGoalEval, 'Expected at least one post_goal evaluation across sampled matches');
});

