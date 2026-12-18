import test from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState, advanceRoundAndSimulateOthers } from './seasonEngine';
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
  ensureCoachCompetencies,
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

test('opponent coach profiles are deterministic and stable across the entire season', () => {
  const state = createNewGameState('fla', undefined, { ownerName: 'Presidente Teste' });
  const opponentClub = Object.values(state.clubs).find((c) => c.id !== state.userClubId)!;

  const oppA = buildDeterministicOpponentCoach(opponentClub, 1, 7777);
  const oppB = buildDeterministicOpponentCoach(opponentClub, 1, 7777);
  assert.deepEqual(oppA, oppB);

  const oppNextSeason = buildDeterministicOpponentCoach(opponentClub, 2, 7777);
  assert.notEqual(oppA.name + oppA.rating, oppNextSeason.name + oppNextSeason.rating);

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

test('coach RNG streams are independent from main match RNG and match outcomes are unchanged', () => {
  const state = createNewGameState('fla', undefined, { ownerName: 'Presidente Teste' });
  const fx = state.fixtures.find((f) => f.round === state.currentRound)!;

  const homeProfile = buildCoachMatchProfile(state.owner.coach, {
    clubId: fx.homeClubId,
    side: 'home',
    season: state.season,
    isUserClub: fx.homeClubId === state.userClubId,
  });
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
      observedSnapshots.push(snap);
    },
  });

  assert.equal(withInfra.homeGoals, baseline.homeGoals);
  assert.equal(withInfra.awayGoals, baseline.awayGoals);
  assert.equal(withInfra.homeXg, baseline.homeXg);
  assert.equal(withInfra.awayXg, baseline.awayXg);
  assert.equal(withInfra.events.length, baseline.events.length);
  assert.equal(withInfra.coachProfiles?.home.name, homeProfile.name);
  assert.equal(withInfra.coachProfiles?.away.name, awayProfile.name);

  // Independent RNG streams for home and away are distinct & deterministic
  const homeSeed = deriveCoachStreamSeed(baseline.seed, 'home');
  const awaySeed = deriveCoachStreamSeed(baseline.seed, 'away');
  assert.notEqual(homeSeed, awaySeed);
  const r1 = createCoachRngStream(baseline.seed, 'home')();
  const r2 = createCoachRngStream(baseline.seed, 'home')();
  assert.equal(r1, r2);

  // Verify momentary snapshots & deltas
  const homeSnaps = observedSnapshots.filter((s) => s.ownSide === 'home');
  assert.equal(homeSnaps.length, 2);
  assert.equal(homeSnaps[0].deltaFromPrevious, null);
  assert.ok(homeSnaps[1].deltaFromPrevious !== null);
  assert.ok(homeSnaps[1].deltaFromPrevious!.minutesElapsed > 0);

  // Verify player snapshot fields & deep copy immutability
  const firstPlayer = homeSnaps[0].ownTeam.players[0];
  assert.ok(firstPlayer.naturalPosition);
  assert.ok(firstPlayer.matchPosition);
  assert.ok(firstPlayer.assignedRole);
  assert.equal(typeof firstPlayer.positionalCompatibility, 'number');
  assert.equal(typeof firstPlayer.availableForSubstitution, 'boolean');

  // Mutating snapshot must not affect match output or second snapshot
  homeSnaps[0].ownTeam.tactics.starterIds[0] = 'mutated_id';
  homeSnaps[0].ownTeam.players.length = 0;
  assert.ok(homeSnaps[1].ownTeam.players.length >= 11);
});

test('decision records and match memory use deterministic IDs and preserve null consequences', () => {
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
      if (s.ownSide === 'home') snaps.push(s);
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
  const memory1 = appendCoachDecisionRecord(
    memory0,
    {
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
    },
    snap,
  );

  assert.equal(memory1.evaluationsCount, 1);
  assert.equal(memory1.records.length, 1);
  assert.equal(memory1.records[0].consequences, null);
  assert.equal(memory1.records[0].recordId, recId);
});

test('advanceRoundAndSimulateOthers integrates home and away coach profiles cleanly', () => {
  const state = createNewGameState('fla', undefined, { ownerName: 'Presidente Teste' });
  const round1Fx = state.fixtures.find((f) => f.round === 1)!;
  const after = advanceRoundAndSimulateOthers(state);
  const playedFx = after.fixtures.find((f) => f.id === round1Fx.id)!;
  assert.equal(playedFx.played, true);
});
