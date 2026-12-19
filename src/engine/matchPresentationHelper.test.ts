import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState, advanceRoundAndSimulateOthers } from './seasonEngine';
import {
  buildLiveMatchSnapshotAtMinute,
  extractPresentedCoachDecisions,
} from './matchPresentationHelper';

describe('Match Presentation Helper & Coach Decisions Integration', () => {
  it('1. Simulates a full match via official engine and extracts coachMemory decisions and live minute snapshots', () => {
    let state = createNewGameState('flamengo', undefined, { worldSeed: 9021 });
    const nextFixture = state.fixtures.find(
      (f) =>
        f.round === state.currentRound &&
        !f.played &&
        (f.homeClubId === state.userClubId || f.awayClubId === state.userClubId),
    );
    assert.ok(nextFixture, 'Expected an initial user fixture');

    state = advanceRoundAndSimulateOthers(state);
    const played = state.fixtures.find((f) => f.id === nextFixture.id);
    assert.ok(played?.played && played.report, 'Played fixture must have MatchReport');

    const report = played.report!;
    assert.ok(report.coachMemory, 'MatchReport must include coachMemory');
    assert.ok(report.coachMemory!.home.records.length > 0);
    assert.ok(report.coachMemory!.away.records.length > 0);

    const allWithNoAction = extractPresentedCoachDecisions(report, { includeNoAction: true });
    assert.ok(allWithNoAction.length >= 2, 'Should format coach decisions from coachMemory');

    const snap0 = buildLiveMatchSnapshotAtMinute(report, 0);
    assert.equal(snap0.minute, 0);
    assert.equal(snap0.activeHomePlayers.length, 11);
    assert.equal(snap0.activeAwayPlayers.length, 11);

    const snap90 = buildLiveMatchSnapshotAtMinute(report, 90);
    assert.equal(snap90.minute, 90);
    assert.equal(snap90.homeGoals, report.homeGoals);
    assert.equal(snap90.awayGoals, report.awayGoals);
    assert.ok(snap90.activeHomePlayers.length <= 11 && snap90.activeHomePlayers.length >= 7);
    assert.ok(snap90.activeAwayPlayers.length <= 11 && snap90.activeAwayPlayers.length >= 7);
  });

  it('2. Handles legacy MatchReport without coachMemory gracefully', () => {
    let state = createNewGameState('palmeiras', undefined, { worldSeed: 9022 });
    const nextFixture = state.fixtures.find(
      (f) =>
        f.round === state.currentRound &&
        !f.played &&
        (f.homeClubId === state.userClubId || f.awayClubId === state.userClubId),
    )!;
    state = advanceRoundAndSimulateOthers(state);
    const played = state.fixtures.find((f) => f.id === nextFixture.id)!;
    const legacyReport = { ...played.report!, coachMemory: undefined };

    const decisions = extractPresentedCoachDecisions(legacyReport, { includeNoAction: true });
    assert.deepEqual(decisions, []);

    const snap90 = buildLiveMatchSnapshotAtMinute(legacyReport, 90, decisions);
    assert.equal(snap90.homeGoals, legacyReport.homeGoals);
    assert.equal(snap90.awayGoals, legacyReport.awayGoals);
    assert.deepEqual(snap90.visibleDecisions, []);
  });
});
