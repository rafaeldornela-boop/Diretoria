import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceRoundAndSimulateOthers,
  applyMatchResultToState,
  createNewGameState,
  simulateMatchInstant,
  sortLeagueStandings,
} from './seasonEngine';
import { simulateMatch } from './matchSimulationEngine';
import { generatePostMatchReactions } from './matchReportNarrative';
import { Fixture, MatchReactionSource } from '../types/game';

test('single source of truth: simulateMatch and simulateMatchInstant are deterministic and identical', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 4242 });
  const fx = state.fixtures.find(
    (f) => f.round === 1 && (f.homeClubId === 'flamengo' || f.awayClubId === 'flamengo'),
  )!;
  assert.ok(fx, 'Expected round 1 fixture for Flamengo');

  const resA = simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: state.worldSeed,
  });
  const resB = simulateMatchInstant(fx, state.clubs, state.players, undefined, {
    season: state.season,
    worldSeed: state.worldSeed,
  });

  assert.equal(resA.seed, resB.seed);
  assert.equal(resA.homeGoals, resB.homeGoals);
  assert.equal(resA.awayGoals, resB.awayGoals);
  assert.equal(resA.homeXg, resB.homeXg);
  assert.equal(resA.awayXg, resB.awayXg);
  assert.equal(resA.events.length, resB.events.length);
  assert.deepEqual(resA.report?.teamStats, resB.report?.teamStats);
});

test('characterization: repeated simulateMatch calls with identical inputs and seed produce equivalent full results', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 4242 });
  const fx = state.fixtures.find(
    (f) => f.round === 1 && (f.homeClubId === 'flamengo' || f.awayClubId === 'flamengo'),
  )!;
  assert.ok(fx, 'Expected round 1 fixture for Flamengo');

  const clubsA = structuredClone(state.clubs);
  const clubsB = structuredClone(state.clubs);
  const playersA = structuredClone(state.players);
  const playersB = structuredClone(state.players);
  const fxA = structuredClone(fx);
  const fxB = structuredClone(fx);

  const ctx = {
    season: state.season,
    worldSeed: state.worldSeed,
    includeFullReport: true,
  };

  const runA = simulateMatch(fxA, clubsA, playersA, ctx);
  const runB = simulateMatch(fxB, clubsB, playersB, ctx);

  assert.ok(runA.report, 'Expected full MatchReport on first run');
  assert.ok(runB.report, 'Expected full MatchReport on second run');

  assert.strictEqual(runA.seed, runB.seed);
  assert.strictEqual(runA.homeGoals, runB.homeGoals);
  assert.strictEqual(runA.awayGoals, runB.awayGoals);
  assert.strictEqual(runA.homeXg, runB.homeXg);
  assert.strictEqual(runA.awayXg, runB.awayXg);
  assert.strictEqual(runA.winnerClubId, runB.winnerClubId);
  assert.strictEqual(runA.penaltiesScore, runB.penaltiesScore);
  assert.deepStrictEqual(runA.events, runB.events);
  assert.deepStrictEqual(runA.playerMatchStats, runB.playerMatchStats);
  assert.deepStrictEqual(runA.report.teamStats, runB.report.teamStats);
  assert.deepStrictEqual(runA.report.players, runB.report.players);
  assert.deepStrictEqual(runA.report.spatial, runB.report.spatial);
  assert.deepStrictEqual(runA.report.highlights, runB.report.highlights);
  assert.deepStrictEqual(runA.report.controversies, runB.report.controversies);
  assert.deepStrictEqual(runA.report.reactions, runB.report.reactions);
  assert.deepStrictEqual(runA.report, runB.report);
  assert.deepStrictEqual(runA, runB);
});

test('tactical settings genuinely change spatial telemetry, corridors, passes, and average height', () => {
  const baseState = createNewGameState('flamengo', undefined, { worldSeed: 777 });
  const fx: Fixture = {
    id: 'tactical_probe_fx',
    leagueId: 'br_a',
    round: 1,
    homeClubId: 'flamengo',
    awayClubId: 'palmeiras',
    played: false,
    homeGoals: null,
    awayGoals: null,
    homeXg: 0,
    awayXg: 0,
  };

  // Config A: Wide + Short passing + High line + Pressão total
  const clubsA = structuredClone(baseState.clubs);
  clubsA.flamengo.tactics = {
    ...clubsA.flamengo.tactics,
    width: 'larga',
    passingStyle: 'curto',
    defensiveLine: 'alta',
    mentality: 'pressao_total',
  };

  // Config B: Narrow + Direct passing + Low line + Defensiva
  const clubsB = structuredClone(baseState.clubs);
  clubsB.flamengo.tactics = {
    ...clubsB.flamengo.tactics,
    width: 'estreita',
    passingStyle: 'direto',
    defensiveLine: 'baixa',
    mentality: 'defensiva',
  };

  let wideFlankSum = 0;
  let narrowFlankSum = 0;
  let shortPassesSum = 0;
  let directPassesSum = 0;
  let highAvgXSum = 0;
  let lowAvgXSum = 0;

  const samples = 24;
  for (let i = 0; i < samples; i++) {
    const rA = simulateMatch(fx, clubsA, baseState.players, { worldSeed: 1000 + i });
    const rB = simulateMatch(fx, clubsB, baseState.players, { worldSeed: 1000 + i });
    const repA = rA.report!;
    const repB = rB.report!;

    wideFlankSum += repA.spatial.corridorUsage.home.left + repA.spatial.corridorUsage.home.right;
    narrowFlankSum += repB.spatial.corridorUsage.home.left + repB.spatial.corridorUsage.home.right;
    shortPassesSum += repA.teamStats.home.passesAttempted;
    directPassesSum += repB.teamStats.home.passesAttempted;

    const outfieldA = Object.values(repA.players).filter(
      (p) => p.team === 'home' && p.started && p.position !== 'GOL',
    );
    const outfieldB = Object.values(repB.players).filter(
      (p) => p.team === 'home' && p.started && p.position !== 'GOL',
    );
    highAvgXSum += outfieldA.reduce((s, p) => s + p.avgX, 0) / outfieldA.length;
    lowAvgXSum += outfieldB.reduce((s, p) => s + p.avgX, 0) / outfieldB.length;
  }

  assert.ok(
    wideFlankSum > narrowFlankSum + 100,
    `Expected wide tactics (${wideFlankSum}) to use flanks more than narrow (${narrowFlankSum})`,
  );
  assert.ok(
    shortPassesSum > directPassesSum,
    `Expected short passing (${shortPassesSum}) to attempt more passes than direct (${directPassesSum})`,
  );
  assert.ok(
    highAvgXSum / samples > lowAvgXSum / samples + 2,
    `Expected high line avgX (${(highAvgXSum / samples).toFixed(1)}) > low line avgX (${(lowAvgXSum / samples).toFixed(1)})`,
  );
});

test('stronger club outperforms weaker club and match statistics stay realistic across 60 matches', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 9001 });
  const brDClub = Object.values(state.clubs).find((c) => c.leagueId === 'br_d')!;
  assert.ok(brDClub, 'Expected a Série D club');

  const mismatchFx: Fixture = {
    id: 'mismatch_probe',
    leagueId: 'br_a',
    round: 1,
    homeClubId: 'flamengo',
    awayClubId: brDClub.id,
    played: false,
    homeGoals: null,
    awayGoals: null,
    homeXg: 0,
    awayXg: 0,
  };

  let strongWins = 0;
  let weakWins = 0;
  let strongXg = 0;
  let weakXg = 0;
  for (let i = 0; i < 40; i++) {
    const res = simulateMatch(mismatchFx, state.clubs, state.players, { worldSeed: 5000 + i });
    if (res.homeGoals > res.awayGoals) strongWins++;
    if (res.awayGoals > res.homeGoals) weakWins++;
    strongXg += res.homeXg;
    weakXg += res.awayXg;
  }
  assert.ok(
    strongWins > weakWins * 2 && strongXg > weakXg * 1.4,
    `Expected Série A contender to clearly outperform Série D club (wins ${strongWins} vs ${weakWins}, xG ${strongXg.toFixed(1)} vs ${weakXg.toFixed(1)})`,
  );

  // Even Série A matchups: realistic goals, stats, spatial telemetry, and ratings
  const evenFx: Fixture = {
    id: 'even_probe',
    leagueId: 'br_a',
    round: 1,
    homeClubId: 'flamengo',
    awayClubId: 'palmeiras',
    played: false,
    homeGoals: null,
    awayGoals: null,
    homeXg: 0,
    awayXg: 0,
  };

  let totalGoals = 0;
  let blowouts = 0;
  let controversyMatches = 0;
  const n = 120;
  for (let i = 0; i < n; i++) {
    const res = simulateMatch(evenFx, state.clubs, state.players, { worldSeed: 8000 + i });
    const rep = res.report!;
    totalGoals += res.homeGoals + res.awayGoals;
    if (Math.abs(res.homeGoals - res.awayGoals) >= 6) blowouts++;
    if (rep.controversies.length > 0) controversyMatches++;

    assert.ok(rep.controversies.length <= 1, 'Max 1 controversy per match');
    assert.equal(rep.teamStats.home.possessionPct + rep.teamStats.away.possessionPct, 100);
    assert.ok(rep.teamStats.home.shotsOnTarget <= rep.teamStats.home.shots);
    assert.ok(rep.teamStats.away.shotsOnTarget <= rep.teamStats.away.shots);
    assert.ok(rep.teamStats.home.passesCompleted <= rep.teamStats.home.passesAttempted);
    assert.equal(
      rep.spatial.zoneTime.homeDef + rep.spatial.zoneTime.midfield + rep.spatial.zoneTime.homeAtk,
      100,
    );
    assert.equal(rep.spatial.teamHeatmaps.home.length, 60);
    assert.equal(rep.spatial.teamHeatmaps.away.length, 60);
    assert.equal(rep.spatial.momentum.length, 18);

    // Check transparent rating breakdown consistency
    for (const p of Object.values(rep.players)) {
      assert.equal(p.heatmap.length, 24);
      assert.ok(p.heatmap.reduce((a, b) => a + b, 0) > 0, 'Heatmap must record real activity');
      assert.ok(p.avgX >= 0 && p.avgX <= 100 && p.avgY >= 0 && p.avgY <= 100);
      const b = p.ratingBreakdown;
      const sum = Math.max(
        3.8,
        Math.min(9.9, b.base + b.offensive + b.playmaking + b.defensive + b.discipline + b.resultImpact),
      );
      assert.ok(
        Math.abs(p.rating - Number(sum.toFixed(1))) <= 0.11,
        `Rating ${p.rating} should match breakdown sum ${sum.toFixed(2)}`,
      );
    }
  }

  const avgGoals = totalGoals / n;
  assert.ok(avgGoals >= 1.5 && avgGoals <= 3.7, `Avg goals (${avgGoals.toFixed(2)}) should be realistic`);
  assert.ok(blowouts <= 3, `Extreme 6+ goal blowouts (${blowouts}/${n}) should be very rare`);
  assert.ok(
    controversyMatches >= 1 && controversyMatches <= 25,
    `Controversies (${controversyMatches}/${n}) should be rare but present`,
  );
});

test('applyMatchResultToState is strictly idempotent (never double-applies standings or stats)', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 313 });
  const fx = state.fixtures.find(
    (f) => !f.isKnockout && (f.homeClubId === 'flamengo' || f.awayClubId === 'flamengo'),
  )!;
  assert.ok(fx);

  const sim = simulateMatch(fx, state.clubs, state.players, { worldSeed: state.worldSeed });
  const afterOnce = applyMatchResultToState(state, fx.id, sim);
  const afterTwice = applyMatchResultToState(afterOnce, fx.id, sim);

  const st1 = afterOnce.standings[fx.leagueId][fx.homeClubId];
  const st2 = afterTwice.standings[fx.leagueId][fx.homeClubId];
  assert.equal(st1.played, 1);
  assert.equal(st2.played, 1, 'Second application must not increment played count');
  assert.equal(st2.points, st1.points);
  assert.equal(st2.goalsFor, st1.goalsFor);

  const samplePlayerId = Object.keys(sim.playerMatchStats)[0];
  assert.equal(
    afterTwice.players[samplePlayerId].seasonStats.matches,
    afterOnce.players[samplePlayerId].seasonStats.matches,
  );
});

test('advanceRoundAndSimulateOthers attaches full MatchReport, 6-voice reactions, and deduplicated news', () => {
  const initial = createNewGameState('flamengo', undefined, { worldSeed: 2027 });
  const afterRound1 = advanceRoundAndSimulateOthers(initial);

  assert.equal(afterRound1.currentRound, 2);
  const userFx = afterRound1.lastMatchResult;
  assert.ok(userFx && userFx.played, 'User fixture should be played and stored as lastMatchResult');
  assert.ok(userFx.report, 'User fixture should contain full MatchReport');

  const sources = new Set<MatchReactionSource>(userFx.report.reactions.map((r) => r.source));
  for (const required of ['imprensa', 'torcida', 'treinador', 'auxiliar', 'diretoria', 'jogador'] as MatchReactionSource[]) {
    assert.ok(sources.has(required), `Missing required post-match reaction voice: ${required}`);
  }

  // Verify newsFeed has no duplicate IDs
  const newsIds = afterRound1.newsFeed.map((n) => n.id);
  assert.equal(new Set(newsIds).size, newsIds.length, 'News articles must not have duplicate IDs');

  // Verify generatePostMatchReactions works standalone too
  const regenerated = generatePostMatchReactions(userFx.report, afterRound1);
  assert.ok(regenerated.length >= 6);
});

test('knockout match always resolves winnerClubId and penaltiesScore when tied', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 555 });
  const koFx: Fixture = {
    id: 'ko_pen_test',
    leagueId: 'copa_brasil',
    cupId: 'copa_brasil',
    competitionName: 'Copa do Brasil',
    stageName: 'Quartas de Final',
    isKnockout: true,
    round: 10,
    homeClubId: 'flamengo',
    awayClubId: 'palmeiras',
    played: false,
    homeGoals: null,
    awayGoals: null,
    homeXg: 0,
    awayXg: 0,
  };

  let foundShootout = false;
  for (let i = 0; i < 40; i++) {
    const res = simulateMatch(koFx, state.clubs, state.players, { worldSeed: 900 + i });
    assert.ok(
      res.winnerClubId === 'flamengo' || res.winnerClubId === 'palmeiras',
      'Knockout must always have a winnerClubId',
    );
    if (res.homeGoals === res.awayGoals) {
      foundShootout = true;
      assert.ok(res.penaltiesScore && res.penaltiesScore.includes('pên.'));
    }
  }
  assert.ok(foundShootout, 'Expected at least one tied knockout to reach penalty shootout');
});

test('full season completes with valid league integrity', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 1234 });
  while (state.currentRound <= state.totalRounds) {
    state = advanceRoundAndSimulateOthers(state);
  }

  const brATable = sortLeagueStandings(state.standings.br_a);
  assert.equal(brATable.length, 12);
  for (const row of brATable) {
    assert.equal(row.played, 22, 'Every Série A club must play exactly 22 league matches');
  }
});
