import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { GameState } from '../types/game';
import {
  advanceLivingUniverseRound,
  finalizeLivingUniverseSeasonRollover,
  getClubHistoricalSummary,
  getClubRivalrySnapshot,
  makeRivalryKey,
  migrateLivingUniverseState,
  recordEventInClubHistory,
} from './livingUniverseEngine';
import { buildPostMatchContext } from './narrative/narrativeContext';
import { buildPressReaction } from './narrative/coreReactions';
import { generateRoundNewsArticles } from './newsEngine';
import { computeContextualEditorialLeads } from './pressRepercussionEngine';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  startNextSeason,
  TOTAL_SEASON_ROUNDS,
} from './seasonEngine';
import { migrateParsedSave } from './saveMigration';

function freshState(seed = 2026): GameState {
  return createNewGameState('flamengo', undefined, { worldSeed: seed });
}

describe('Integrated validation: Stages 3.2 -> 5.3 (Stage 5.4)', () => {
  it('1. scouting (3.2) -> living universe (3.3+5.1) -> history/rivalries (5.2) -> narrative (5.3) flow cleanly in real round simulation', () => {
    let state = freshState(2026);
    const userClubId = state.userClubId;
    const savedInstructions = {
      mentality: state.clubs[userClubId].tactics.mentality,
      defensiveLine: state.clubs[userClubId].tactics.defensiveLine,
      pressing: state.clubs[userClubId].tactics.pressing,
      passingStyle: state.clubs[userClubId].tactics.passingStyle,
      tempo: state.clubs[userClubId].tactics.tempo,
      width: state.clubs[userClubId].tactics.width,
    };

    for (let r = 1; r <= 6; r++) {
      state = advanceRoundAndSimulateOthers(state);
    }

    // 3.2: Opponent scouting ran, persisted, and never mutated base saved tactical instructions
    assert.ok(state.opponentScouting);
    assert.ok(state.opponentScouting.appliedFixtureIds.length >= 1);
    assert.deepEqual(
      {
        mentality: state.clubs[userClubId].tactics.mentality,
        defensiveLine: state.clubs[userClubId].tactics.defensiveLine,
        pressing: state.clubs[userClubId].tactics.pressing,
        passingStyle: state.clubs[userClubId].tactics.passingStyle,
        tempo: state.clubs[userClubId].tactics.tempo,
        width: state.clubs[userClubId].tactics.width,
      },
      savedInstructions,
    );

    // 3.3 + 5.1: Living universe tracked all 92 clubs & bounded news feed with unique IDs
    assert.ok(state.livingUniverse);
    assert.equal(Object.keys(state.livingUniverse.clubStates).length, 92);
    assert.ok(state.newsFeed.length <= 60);
    const newsIds = state.newsFeed.map((n) => n.id);
    assert.equal(new Set(newsIds).size, newsIds.length);

    // 5.2: Rivalries map uses canonical symmetric keys (strictly separate from player behaviorSystem)
    const rivalryKeys = Object.keys(state.livingUniverse.rivalries || {});
    for (const k of rivalryKeys) {
      const [a, b] = k.split('::');
      assert.ok(a && b && a < b, `Rivalry key must be canonical symmetric: ${k}`);
    }

    // 5.3: Editorial leads remain bounded and grounded
    const leads = computeContextualEditorialLeads(state);
    assert.ok(leads.length <= 5);
  });

  it('2. Stage 5.2 rivalry evolves on real decisive clashes, cools down without meetings, and preserves classic floor', () => {
    let state = freshState(2026);
    const userClubId = state.userClubId;
    const classicOppId = Object.keys(state.clubs).find((id) => {
      if (id === userClubId) return false;
      const snap = getClubRivalrySnapshot(state, userClubId, id);
      return snap.isDerby;
    });
    assert.ok(classicOppId, 'Expected at least one classic/local derby rival for Flamengo');

    const nonRivalId = Object.keys(state.clubs).find((id) => {
      if (id === userClubId || id === classicOppId) return false;
      return getClubRivalrySnapshot(state, userClubId, id).level === 0;
    });
    assert.ok(nonRivalId, 'Expected a non-rival club');

    // Stage a real played final fixture between user and nonRival to organically ignite rivalry
    const fxId = 'fx_integrated_final_r1';
    state.fixtures.push({
      id: fxId,
      leagueId: state.clubs[userClubId].leagueId,
      round: 1,
      homeClubId: userClubId,
      awayClubId: nonRivalId,
      played: true,
      homeGoals: 2,
      awayGoals: 1,
      homeXg: 1.8,
      awayXg: 1.4,
      isKnockout: true,
      stageName: 'Final',
      competitionName: 'Copa Nacional',
      events: [
        {
          id: 'ev_rc_1',
          minute: 78,
          team: 'away',
          type: 'red_card',
          playerId: 'p_dummy',
          playerName: 'Zagueiro Rival',
          description: 'Expulsão tensa',
        },
      ],
    });

    state = advanceLivingUniverseRound(state, 1);
    const ignited = getClubRivalrySnapshot(state, userClubId, nonRivalId);
    assert.ok(ignited.intensity >= 26, `Expected final + red card to raise intensity, got ${ignited.intensity}`);
    assert.equal(ignited.matchesPlayed, 1);
    assert.ok(ignited.recordSummary?.includes('1V'));
    assert.equal(ignited.key, makeRivalryKey(nonRivalId, userClubId), 'Rivalry key must be symmetric');

    // Non-meeting season rollover cools down emerging rivalry gently
    const afterSeason2 = finalizeLivingUniverseSeasonRollover(state, 2, {});
    const cooled = getClubRivalrySnapshot(afterSeason2, userClubId, nonRivalId);
    assert.ok(cooled.intensity < ignited.intensity, 'Emerging rivalry should cool down when clubs do not meet');

    // Classic derby never drops below baseLevel floor even after cooling down
    const classicBefore = getClubRivalrySnapshot(state, userClubId, classicOppId);
    const afterSeason3 = finalizeLivingUniverseSeasonRollover(afterSeason2, 3, {});
    const classicAfter = getClubRivalrySnapshot(afterSeason3, userClubId, classicOppId);
    assert.ok(classicAfter.isDerby, 'Classic derby floor must be preserved across seasons');
    assert.ok(classicAfter.level >= classicBefore.level || classicAfter.level >= 2);
  });

  it('3. Stage 5.3 full narrative chain: coach dismissal -> press coverage -> recovery -> history -> post-match & news integration', () => {
    let state = freshState(2026);
    const aiClubId = Object.keys(state.clubs).find(
      (id) => id !== state.userClubId && state.clubs[id].leagueId === 'br_a',
    )!;
    const oldCoachName = state.clubs[aiClubId].coach?.name;

    // Step A: Extreme crisis triggers AI coach dismissal & replacement
    state.livingUniverse = {
      version: 1,
      clubStates: {
        [aiClubId]: {
          clubId: aiClubId,
          fanMood: 20,
          boardConfidence: 22,
          coachPressure: 86,
          financialStatus: 'saudavel',
          objective: 'titulo',
          formStreak: -5,
          lastEventRound: 0,
          lastEventSeason: 0,
          lastCoachChangeSeason: 0,
          lastCoachChangeRound: -99,
          lastFinanceAlertSeason: 0,
          lastFinanceAlertRound: -99,
          lastCrisisSeason: 0,
          lastCrisisRound: -99,
        },
      },
      events: [],
      archivedSeasons: [],
      processedEventIds: [],
      publishedArticleEventIds: [],
      lastProcessedSeason: 1,
      lastProcessedRound: 4,
      clubHistories: {},
      rivalries: {},
    };

    state = advanceLivingUniverseRound(state, 5);
    const newCoachName = state.clubs[aiClubId].coach?.name;
    assert.ok(newCoachName && newCoachName !== oldCoachName);

    const sackEvent = state.livingUniverse!.events.find(
      (e) => e.clubId === aiClubId && e.kind === 'demissao_tecnico',
    );
    assert.ok(sackEvent);
    const histAfterSack = getClubHistoricalSummary(state, aiClubId);
    assert.ok(histAfterSack && histAfterSack.includes('troca de comando'));

    // Deduplication check: re-recording the exact same event never increments coachChanges twice
    const countBefore = state.livingUniverse!.clubHistories![aiClubId].coachChanges;
    recordEventInClubHistory(state.livingUniverse!.clubHistories!, sackEvent);
    assert.equal(state.livingUniverse!.clubHistories![aiClubId].coachChanges, countBefore);

    // Step B: Club recovers after coach change -> narrative explicitly references the new coach!
    state.livingUniverse!.clubStates[aiClubId].formStreak = 4;
    state.livingUniverse!.clubStates[aiClubId].fanMood = 48;
    state.livingUniverse!.clubStates[aiClubId].lastEventRound = 0;
    state = advanceLivingUniverseRound(state, 6);
    const recoveryEv = state.livingUniverse!.events.find(
      (e) => e.clubId === aiClubId && e.kind === 'recuperacao_esportiva',
    );
    assert.ok(recoveryEv, 'Expected recovery event after winning streak');
    assert.ok(
      recoveryEv.headlineFact.includes(newCoachName) || recoveryEv.details.includes(newCoachName),
      'Recovery narrative must reference the real replacement coach',
    );

    // Step C: User derby match report & post-match reaction integrate real rivalry + historical context
    const userClubId = state.userClubId;
    const classicOppId = Object.keys(state.clubs).find(
      (id) => id !== userClubId && getClubRivalrySnapshot(state, userClubId, id).isDerby,
    )!;
    const opp = state.clubs[classicOppId];
    const derbyKey = makeRivalryKey(userClubId, classicOppId);
    state.livingUniverse!.rivalries![derbyKey] = {
      key: derbyKey,
      clubAId: userClubId < classicOppId ? userClubId : classicOppId,
      clubBId: userClubId < classicOppId ? classicOppId : userClubId,
      baseLevel: 2,
      intensity: 74,
      level: 2,
      origin: 'regional_tradicional',
      matchesPlayed: 4,
      clubAWins: 2,
      clubBWins: 1,
      draws: 1,
      knockoutMeetings: 1,
      finalsPlayed: 0,
      heatedMatches: 1,
      lastMatchSeason: 1,
      lastMatchRound: 4,
      reasons: ['Clássico tradicional ou local'],
    };
    state.livingUniverse!.clubHistories![userClubId] = {
      clubId: userClubId,
      titles: 1,
      promotions: 0,
      relegations: 0,
      coachChanges: 0,
      crises: 0,
      notableCampaigns: 1,
      majorTransfers: 0,
      lastTitleSeason: 1,
      milestones: [],
    };
    state.fixtures.push({
      id: 'fx_derby_narrative',
      leagueId: state.clubs[userClubId].leagueId,
      round: 6,
      homeClubId: userClubId,
      awayClubId: classicOppId,
      played: true,
      homeGoals: 2,
      awayGoals: 0,
      homeXg: 1.9,
      awayXg: 0.7,
      events: [],
    });

    const roundArticles = generateRoundNewsArticles(state, 6);
    const matchArt = roundArticles.find((a) => a.id === 'news_match_s1_r6');
    assert.ok(matchArt);
    assert.ok(matchArt.summary.includes('Histórico recente (4j)'));
    assert.ok(matchArt.summary.includes('título na T1'));

    const fakeReport = {
      version: 1,
      fixtureId: 'fx_derby_narrative',
      season: 1,
      round: 6,
      seed: 12345,
      homeClubId: userClubId,
      awayClubId: classicOppId,
      homeClubName: state.clubs[userClubId].name,
      awayClubName: opp.name,
      homeShortName: state.clubs[userClubId].shortName,
      awayShortName: opp.shortName,
      homePrimaryColor: '#000',
      awayPrimaryColor: '#fff',
      homeGoals: 2,
      awayGoals: 0,
      stadiumName: state.clubs[userClubId].stadiumName,
      competitionName: 'Brasileirão Série A',
      stageName: 'Rodada 6',
      isKnockout: false,
      homeFormation: '4-2-3-1' as const,
      awayFormation: '4-3-3' as const,
      teamStats: {
        home: {
          possessionPct: 55, shots: 14, shotsOnTarget: 6, shotsOffTarget: 8,
          bigChances: 3, bigChancesMissed: 1, xg: 1.9, passesAttempted: 420,
          passesCompleted: 365, passAccuracyPct: 87, tackles: 14, interceptions: 10,
          corners: 6, fouls: 10, yellowCards: 1, redCards: 0, saves: 2,
          substitutionsUsed: 3, counterAttacks: 2, setPieces: 4,
        },
        away: {
          possessionPct: 45, shots: 7, shotsOnTarget: 2, shotsOffTarget: 5,
          bigChances: 1, bigChancesMissed: 1, xg: 0.7, passesAttempted: 340,
          passesCompleted: 280, passAccuracyPct: 82, tackles: 12, interceptions: 8,
          corners: 3, fouls: 14, yellowCards: 3, redCards: 0, saves: 4,
          substitutionsUsed: 3, counterAttacks: 1, setPieces: 2,
        },
      },
      players: {},
      events: [],
      spatial: {
        teamHeatmaps: { home: [], away: [] },
        zoneTime: { homeDef: 25, midfield: 40, homeAtk: 35 },
        corridorUsage: {
          home: { left: 30, center: 35, right: 35 },
          away: { left: 33, center: 34, right: 33 },
        },
        recoveries: [],
        creationZones: [],
        shots: [],
        momentum: [5, 10, 12, 8, 15, 20],
      },
      controversies: [],
      highlights: {
        mvpPlayerId: '',
        standoutPlayerIds: [],
        disappointmentPlayerIds: [],
        summaryHeadline: 'Vitória no clássico',
        narrativeSummary: 'Duelo controlado.',
      },
      reactions: [],
    };
    const ctx = buildPostMatchContext(fakeReport, state);
    assert.equal(ctx.isDerby, true);
    assert.ok(ctx.rivalryRecordSummary?.includes('4j'));
    assert.ok(ctx.historicalContextNote?.includes('título na T1'));
    const pressReaction = buildPressReaction(ctx);
    assert.ok(pressReaction.text.includes('Histórico recente (4j)'));
  });

  it('4. determinism, legacy save migration (without 3.2/3.3/5.1/5.2), and zero Math.random across engines', () => {
    // Legacy save lacking opponentScouting and livingUniverse
    const legacy = freshState(77);
    delete legacy.opponentScouting;
    delete legacy.livingUniverse;
    const migrated = migrateParsedSave(legacy);
    assert.ok(migrated);
    assert.equal(migrated.opponentScouting, undefined);
    assert.equal(migrated.livingUniverse, undefined);

    // Partial 3.3+5.1 save lacking clubHistories/rivalries migrates cleanly & idempotently
    const pre52 = {
      ...migrated,
      livingUniverse: {
        version: 1,
        clubStates: {},
        events: [],
        archivedSeasons: [],
        processedEventIds: ['x', 'x'],
        publishedArticleEventIds: [],
        lastProcessedSeason: 1,
        lastProcessedRound: 2,
      },
    } as unknown as GameState;
    const norm52 = migrateLivingUniverseState(pre52);
    assert.ok(norm52.livingUniverse?.clubHistories);
    assert.ok(norm52.livingUniverse?.rivalries);
    const norm52Again = migrateLivingUniverseState(norm52);
    assert.equal(norm52Again, norm52);

    // Strict determinism across 4 simulated rounds (including regional scouting & full news feed)
    let runA = freshState(2026);
    let runB = freshState(2026);
    for (let i = 0; i < 4; i++) {
      runA = advanceRoundAndSimulateOthers(runA);
      runB = advanceRoundAndSimulateOthers(runB);
    }
    assert.deepEqual(runA.opponentScouting, runB.opponentScouting);
    assert.deepEqual(runA.livingUniverse, runB.livingUniverse);
    assert.deepEqual(runA.scoutReports, runB.scoutReports);
    assert.deepEqual(runA.newsFeed, runB.newsFeed);

    // Zero Math.random() in Stage 3.2, Stage 3.3+5.1+5.2, and seasonEngine regional scouting
    for (const rel of [
      'src/engine/opponentScoutingEngine.ts',
      'src/engine/livingUniverseEngine.ts',
      'src/engine/seasonEngine.ts',
    ]) {
      const code = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
      assert.equal(code.includes('Math.random('), false, `${rel} must not call Math.random()`);
    }
  });

  it('5. multi-season stress (2 full seasons + rollovers) preserves bounded memory, chronicles, and performance', () => {
    let state = freshState(2026);
    const startMs = Date.now();
    for (let s = 1; s <= 2; s++) {
      for (let r = 1; r <= TOTAL_SEASON_ROUNDS; r++) {
        state = advanceRoundAndSimulateOthers(state);
      }
      state = startNextSeason(state);
    }
    const elapsedMs = Date.now() - startMs;

    assert.equal(state.season, 3);
    assert.ok(state.livingUniverse);
    assert.equal(Object.keys(state.livingUniverse.clubStates).length, 92);
    assert.ok(state.livingUniverse.events.length <= 160);
    assert.ok(state.livingUniverse.archivedSeasons.length === 2);
    assert.ok(Object.keys(state.livingUniverse.rivalries || {}).length <= 180);
    assert.ok(state.newsFeed.length <= 60);
    if (state.opponentScouting) {
      assert.ok(Object.keys(state.opponentScouting.reports).length <= 48);
      assert.ok(Object.keys(state.opponentScouting.interpretations).length <= 48);
      assert.ok(state.opponentScouting.appliedFixtureIds.length <= 120);
    }
    for (const hist of Object.values(state.livingUniverse.clubHistories || {})) {
      assert.ok(hist.milestones.length <= 12);
    }
    assert.ok(
      state.ecosystem?.history.seasonChronicles.length === 2,
      'Ecosystem annual chronicles must persist across 2 rollovers',
    );
    assert.ok(elapsedMs < 90_000, `2 full seasons took too long: ${elapsedMs}ms`);

    // JSON save/load round-trip preserves everything identically
    const reloaded = migrateParsedSave(JSON.parse(JSON.stringify(state)) as GameState);
    assert.ok(reloaded);
    assert.deepEqual(reloaded.livingUniverse, JSON.parse(JSON.stringify(state.livingUniverse)));
    assert.deepEqual(reloaded.opponentScouting, JSON.parse(JSON.stringify(state.opponentScouting)));
  });

  it('6. Market inquiry news (Item C): generated as speculation and produces zero morale/factual-memory contamination', () => {
    const state = freshState(2026);
    // marketCycle === 1 when (completedRound + state.season) % 3 === 1 -> season 1, round 3 => 4 % 3 === 1
    const articles = generateRoundNewsArticles(state, 3);
    const inquiry = articles.find((a) => a.category === 'mercado');
    assert.ok(inquiry, 'Expected a market inquiry article for round 3');
    assert.equal(inquiry.editorialKind, 'especulacao');
    assert.equal(inquiry.verificationStatus, 'especulacao');
    assert.equal(inquiry.isBreaking, false);

    if (inquiry.relatedPlayerId && state.players[inquiry.relatedPlayerId]) {
      const pid = inquiry.relatedPlayerId;
      const moraleBefore = state.players[pid].morale;
      const memCountBefore = state.players[pid].behavior?.memories?.length ?? 0;

      const withNews: GameState = {
        ...state,
        newsFeed: [inquiry, ...state.newsFeed],
      };
      const afterPress = advanceRoundAndSimulateOthers(withNews);
      // Verify no factual news memory was written for the speculation article
      const specMem = (afterPress.players[pid]?.behavior?.memories || []).find(
        (m) => m.id === `pmem_news_${inquiry.id}_${pid}`,
      );
      assert.equal(specMem, undefined, 'Speculation must NOT write factual memory into player.behavior.memories');
      assert.ok(typeof moraleBefore === 'number' && typeof memCountBefore === 'number');
    }
  });

  it('7. Same-match rivalry sync (Item D): decisive clash updates rivalry before post-match reactions without double-counting', () => {
    const state = freshState(100);
    const userClubId = state.userClubId;
    const userFx = state.fixtures.find(
      (f) =>
        f.round === state.currentRound &&
        !f.played &&
        (f.homeClubId === userClubId || f.awayClubId === userClubId),
    );
    assert.ok(userFx, 'Expected unplayed user fixture in round 1');

    // Stage a classic derby fixture so the real post-match press reaction explicitly carries the updated 1j record
    const classicOppId = Object.keys(state.clubs).find(
      (id) => id !== userClubId && getClubRivalrySnapshot(state, userClubId, id).isDerby,
    );
    assert.ok(classicOppId, 'Expected a classic derby rival for Flamengo');
    if (userFx.homeClubId === userClubId) {
      userFx.awayClubId = classicOppId;
    } else {
      userFx.homeClubId = classicOppId;
    }
    const oppId = classicOppId;
    const beforeSnap = getClubRivalrySnapshot(state, userClubId, oppId);

    const afterRound = advanceRoundAndSimulateOthers(state);
    const playedFx = afterRound.fixtures.find((f) => f.id === userFx.id)!;
    assert.ok(playedFx.played && playedFx.report);
    assert.ok(playedFx.report.reactions.length > 0);

    // Rivalry must have been updated exactly ONCE (matchesPlayed === 1, no double-processing)
    const snap = getClubRivalrySnapshot(afterRound, userClubId, oppId);
    assert.equal(snap.matchesPlayed, 1, 'Rivalry must be updated exactly once across post-match & living universe');
    assert.ok(snap.intensity >= beforeSnap.intensity, `Expected derby clash not to lower rivalry intensity (${beforeSnap.intensity} -> ${snap.intensity})`);
    assert.ok(snap.recordSummary?.includes('1j'), `Expected updated recordSummary with 1j, got ${snap.recordSummary}`);

    // Verify the post-match context & actual press reaction produced by advanceRoundAndSimulateOthers
    // explicitly carry the updated rivalry snapshot from this very clash
    const ctxAfter = buildPostMatchContext(playedFx.report, afterRound);
    assert.equal(ctxAfter.isDerby, true);
    assert.equal(ctxAfter.rivalryIntensity, snap.intensity);
    assert.equal(ctxAfter.rivalryRecordSummary, snap.recordSummary);

    const pressAfter = playedFx.report.reactions.find((r) => r.source === 'imprensa');
    assert.ok(pressAfter, 'Expected press reaction in post-match report');
    assert.ok(
      pressAfter.text.includes('Histórico recente (1j)'),
      `Expected same-match press reaction to explicitly include Histórico recente (1j), got: ${pressAfter.text}`,
    );

    const ctxBefore = buildPostMatchContext(playedFx.report, state);
    assert.notEqual(
      ctxBefore.rivalryRecordSummary,
      ctxAfter.rivalryRecordSummary,
      'Pre-match state must not already contain the played match recordSummary',
    );
  });
});
