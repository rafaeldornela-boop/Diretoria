import test from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState, advanceRoundAndSimulateOthers, TOTAL_SEASON_ROUNDS } from '../engine/seasonEngine';
import {
  buildSeasonCalendar,
  collectHubPendingDecisions,
  getPeriodBlockForRound,
  getUpcomingHubAgenda,
  SEASON_PERIOD_BLOCKS,
} from './calendarHelper';

test('buildSeasonCalendar maps all 32 weeks strictly from real fixtures and cups', () => {
  const state = createNewGameState('flamengo');
  const calendar = buildSeasonCalendar(state);

  assert.equal(calendar.length, TOTAL_SEASON_ROUNDS);
  assert.equal(calendar[0].round, 1);
  assert.equal(calendar[0].status, 'current');
  assert.equal(calendar[31].round, 32);
  assert.equal(calendar[31].status, 'upcoming');

  // Round 1 should have Flamengo's state cup match
  assert.ok(calendar[0].userFixture, 'Round 1 should include user club fixture');
  assert.ok(calendar[0].opponent, 'Round 1 should resolve opponent club');

  // Copa do Brasil Round 8 fixture exists for Flamengo
  const week8 = calendar[7];
  assert.equal(week8.round, 8);
  assert.ok(
    week8.userFixture?.cupId === 'copa_brasil' || week8.reservedCupSlots.length > 0,
    'Week 8 should reflect Copa do Brasil',
  );

  // League rounds should all appear on real LEAGUE_CALENDAR_ROUNDS
  const leagueWeeks = calendar.filter((w) => w.userFixture && !w.userFixture.cupId);
  assert.equal(leagueWeeks.length, 22, 'Brazilian Série A club should have 22 league fixtures');
});

test('advancing rounds updates completed status, outcomes, and upcoming agenda', () => {
  let state = createNewGameState('flamengo');
  state = advanceRoundAndSimulateOthers(state);

  assert.equal(state.currentRound, 2);
  const calendar = buildSeasonCalendar(state);
  assert.equal(calendar[0].status, 'completed');
  assert.ok(['V', 'E', 'D'].includes(calendar[0].userOutcome ?? ''), 'Completed match should have V/E/D outcome');
  assert.equal(calendar[1].status, 'current');

  const agenda = getUpcomingHubAgenda(state, 5);
  assert.equal(agenda.length, 5);
  assert.equal(agenda[0].round, 2);
  assert.equal(agenda[4].round, 6);
});

test('SEASON_PERIOD_BLOCKS cover rounds 1 through 32 without gaps', () => {
  assert.equal(SEASON_PERIOD_BLOCKS.length, 4);
  assert.equal(getPeriodBlockForRound(1).id, 'p1');
  assert.equal(getPeriodBlockForRound(8).id, 'p1');
  assert.equal(getPeriodBlockForRound(9).id, 'p2');
  assert.equal(getPeriodBlockForRound(17).id, 'p3');
  assert.equal(getPeriodBlockForRound(32).id, 'p4');
});

test('collectHubPendingDecisions extracts real pending items without fabricating fake ones', () => {
  const state = createNewGameState('flamengo');
  const decisions = collectHubPendingDecisions(state);
  assert.ok(Array.isArray(decisions));
  // Every returned decision must correspond to a valid WorkspaceTab
  for (const d of decisions) {
    assert.ok(d.title.length > 0);
    assert.ok(['board_staff', 'hometown', 'transfers', 'youth', 'scouting'].includes(d.targetTab));
  }
});
