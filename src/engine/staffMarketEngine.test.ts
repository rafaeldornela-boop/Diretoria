import test from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState } from './seasonEngine';
import {
  ALL_STAFF_ROLES,
  dismissClubCoach,
  dismissClubScout,
  dismissClubStaffMember,
  hireClubStaffMember,
  refreshStaffMarket,
} from './staffMarketEngine';
import { hireClubCoach } from './hometownEngine';
import { migrateGovernanceState } from './governanceEngine';
import { getOrCreateStaffConversation, migrateStaffAIState } from '../ai/staffAI';

test('new careers with different seeds generate varied initial staff, coach, scouts, and market candidates', () => {
  const gameA = createNewGameState('flamengo', undefined, { worldSeed: 10101, ownerName: 'Rafael Dornela' });
  const gameB = createNewGameState('flamengo', undefined, { worldSeed: 90909, ownerName: 'Rafael Dornela' });

  // Owner name is wired into both owner profile and canonical CEO governance identity
  assert.equal(gameA.owner.name, 'Rafael Dornela');
  assert.equal(gameA.governance?.ceoIdentity.name, 'Rafael Dornela');

  // All 6 executive staff roles are populated initially
  assert.equal(gameA.owner.staff.length, ALL_STAFF_ROLES.length);
  assert.equal(gameB.owner.staff.length, ALL_STAFF_ROLES.length);

  // Initial staff names differ across seeds
  const namesA = gameA.owner.staff.map((e) => e.name);
  const namesB = gameB.owner.staff.map((e) => e.name);
  assert.notDeepEqual(namesA, namesB);

  // Initial coach differs across seeds
  assert.notEqual(gameA.owner.coach.name, gameB.owner.coach.name);

  // Scouts differ across seeds
  const scoutNamesA = gameA.scouts.map((s) => s.name);
  const scoutNamesB = gameB.scouts.map((s) => s.name);
  assert.notDeepEqual(scoutNamesA, scoutNamesB);

  // Staff market candidates exist and differ across seeds
  assert.ok(gameA.staffMarket && gameA.staffMarket.employees.length >= 12);
  assert.ok(gameA.staffMarket && gameA.staffMarket.coaches.length >= 6);
  assert.notDeepEqual(
    gameA.staffMarket.employees.map((e) => e.name),
    gameB.staffMarket?.employees.map((e) => e.name),
  );

  // Owner name never collides with any generated professional
  const allGeneratedNames = new Set([
    gameA.owner.coach.name,
    ...namesA,
    ...scoutNamesA,
    ...gameA.staffMarket.employees.map((e) => e.name),
    ...gameA.staffMarket.coaches.map((c) => c.name),
  ]);
  assert.equal(allGeneratedNames.has('Rafael Dornela'), false);
});

test('CEO can dismiss Diretor de Futebol and Diretor de Base from turn 1 and vacancies persist across governance migration', () => {
  const initial = createNewGameState('palmeiras', undefined, { worldSeed: 4242, ownerName: 'Camila Braga' });
  const startBalance = initial.clubs[initial.userClubId].balance;

  const director = initial.owner.staff.find((e) => e.role === 'Diretor de Futebol');
  assert.ok(director);

  const resDir = dismissClubStaffMember(initial, director.id);
  assert.equal(resDir.ok, true);
  if (!resDir.ok) return;

  assert.equal(resDir.nextState.owner.staff.some((e) => e.role === 'Diretor de Futebol'), false);
  assert.ok(resDir.nextState.owner.vacantStaffRoles?.includes('Diretor de Futebol'));
  assert.equal(resDir.nextState.owner.sportingDirector.name, 'Cargo Vago');
  assert.ok(resDir.nextState.clubs[initial.userClubId].balance < startBalance);

  // Governance migration must NOT resurrect an intentionally dismissed director
  const afterMigration = migrateGovernanceState(resDir.nextState);
  assert.equal(afterMigration.owner.staff.some((e) => e.role === 'Diretor de Futebol'), false);

  // Also dismiss Diretor de Base
  const youthDir = afterMigration.owner.staff.find((e) => e.role === 'Diretor de Base');
  assert.ok(youthDir);
  const resYouth = dismissClubStaffMember(afterMigration, youthDir.id);
  assert.equal(resYouth.ok, true);
  if (!resYouth.ok) return;

  const afterSecondMigration = migrateGovernanceState(resYouth.nextState);
  assert.equal(afterSecondMigration.owner.staff.some((e) => e.role === 'Diretor de Base'), false);
  assert.ok(afterSecondMigration.owner.vacantStaffRoles?.includes('Diretor de Base'));
});

test('CEO can hire a new staff member from the market, syncing governance, town NPC, and isolating AI memory', () => {
  const initial = createNewGameState('flamengo', undefined, { worldSeed: 7777, ownerName: 'Lucas Moura CEO' });
  const oldDirector = initial.owner.staff.find((e) => e.role === 'Diretor de Futebol');
  assert.ok(oldDirector);

  // Seed an active AI conversation for the outgoing director
  const migrated = migrateStaffAIState(initial);
  const oldConv = getOrCreateStaffConversation(migrated, 'staff_director');
  assert.equal(oldConv.personName, oldDirector.name);
  const withExistingAIConv = {
    ...migrated,
    staffAI: {
      ...migrated.staffAI!,
      conversations: {
        ...migrated.staffAI!.conversations,
        staff_director: oldConv,
      },
    },
  };

  // Dismiss old director
  const dismissed = dismissClubStaffMember(withExistingAIConv, oldDirector.id);
  assert.equal(dismissed.ok, true);
  if (!dismissed.ok) return;

  // Pick a Diretor de Futebol candidate from the market
  const candidate = dismissed.nextState.staffMarket?.employees.find((c) => c.role === 'Diretor de Futebol');
  assert.ok(candidate);

  const hired = hireClubStaffMember(dismissed.nextState, candidate);
  assert.equal(hired.ok, true);
  if (!hired.ok) return;

  const next = migrateStaffAIState(hired.nextState);
  const activeDirector = next.owner.staff.find((e) => e.role === 'Diretor de Futebol');
  assert.equal(activeDirector?.name, candidate.name);
  assert.equal(next.owner.sportingDirector.name, candidate.name);
  assert.equal(next.owner.vacantStaffRoles?.includes('Diretor de Futebol'), false);
  assert.equal(
    next.town.npcs.find((n) => n.id === 'npc_director')?.name,
    candidate.name,
  );
  // Candidate removed from market
  assert.equal(next.staffMarket?.employees.some((e) => e.id === candidate.id), false);
  // AI memory isolated: active thread belongs to new director and old thread was archived
  assert.equal(next.staffAI?.conversations['staff_director']?.personName, candidate.name);
  const archivedKeys = Object.keys(next.staffAI?.conversations || {}).filter((k) =>
    k.startsWith('staff_director__former_'),
  );
  assert.equal(archivedKeys.length, 1);
  assert.equal(next.staffAI?.conversations[archivedKeys[0]]?.personName, oldDirector.name);
});

test('CEO can dismiss Head Coach (activating Interim Coach) and hire a new coach from the market', () => {
  const initial = createNewGameState('corinthians', undefined, { worldSeed: 31337, ownerName: 'Marina Alves' });
  const originalCoachName = initial.owner.coach.name;
  assert.equal(initial.owner.coach.isInterim, false);

  const dismissed = dismissClubCoach(initial);
  assert.equal(dismissed.ok, true);
  if (!dismissed.ok) return;

  assert.equal(dismissed.nextState.owner.coach.isInterim, true);
  assert.equal(dismissed.nextState.owner.coach.name, 'Comissão Interina');
  assert.equal(dismissed.nextState.owner.coach.weeklyWage, 0);

  // Dismissing again while interim is blocked cleanly
  const dismissedAgain = dismissClubCoach(dismissed.nextState);
  assert.equal(dismissedAgain.ok, false);

  // Hire a coach from staffMarket
  const coachCandidate = dismissed.nextState.staffMarket?.coaches[0];
  assert.ok(coachCandidate);
  assert.notEqual(coachCandidate.name, originalCoachName);

  const hiredState = hireClubCoach(dismissed.nextState, coachCandidate, {
    signingFee: coachCandidate.signingFee,
    chargeSeverance: true,
  });

  assert.equal(hiredState.owner.coach.name, coachCandidate.name);
  assert.equal(hiredState.owner.coach.isInterim, false);
  assert.equal(
    hiredState.staffMarket?.coaches.some((c) => c.name === coachCandidate.name),
    false,
  );
});

test('CEO can refresh staff market and dismiss hired scouts', () => {
  const initial = createNewGameState('sao_paulo', undefined, { worldSeed: 5555, ownerName: 'Diego Costa CEO' });
  const beforeMarketNames = initial.staffMarket?.employees.map((e) => e.name) ?? [];
  const refreshed = refreshStaffMarket(initial);
  const afterMarketNames = refreshed.staffMarket?.employees.map((e) => e.name) ?? [];
  assert.notDeepEqual(beforeMarketNames, afterMarketNames);

  const hiredScout = refreshed.scouts.find((s) => s.hired);
  assert.ok(hiredScout);
  const dismissedScout = dismissClubScout(refreshed, hiredScout.id);
  assert.equal(dismissedScout.ok, true);
  if (!dismissedScout.ok) return;

  assert.equal(
    dismissedScout.nextState.scouts.find((s) => s.id === hiredScout.id)?.hired,
    false,
  );
});
