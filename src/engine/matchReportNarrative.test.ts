import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createNewGameState } from './seasonEngine';
import { generatePostMatchReactions } from './matchReportNarrative';
import { applyPermanentTransferWithEcosystem } from './footballEcosystemEngine';
import type {
  GameState,
  MatchPlayerPerformance,
  MatchReactionComment,
  MatchReactionSource,
  MatchReport,
  MatchTeamStats,
} from '../types/game';
import type { CoachDecisionRecord, CoachMatchMemory } from '../types/coachDecision';

function makeStats(overrides: Partial<MatchTeamStats> = {}): MatchTeamStats {
  return {
    possessionPct: 50,
    shots: 10,
    shotsOnTarget: 4,
    shotsOffTarget: 6,
    bigChances: 1,
    bigChancesMissed: 1,
    xg: 1.2,
    passesAttempted: 380,
    passesCompleted: 315,
    passAccuracyPct: 83,
    tackles: 14,
    interceptions: 10,
    corners: 4,
    fouls: 11,
    yellowCards: 2,
    redCards: 0,
    saves: 2,
    substitutionsUsed: 3,
    counterAttacks: 2,
    setPieces: 3,
    ...overrides,
  };
}

function makePerf(
  playerId: string,
  playerName: string,
  team: 'home' | 'away',
  position: MatchPlayerPerformance['position'],
  overrides: Partial<MatchPlayerPerformance> = {},
): MatchPlayerPerformance {
  return {
    playerId,
    playerName,
    team,
    position,
    slotIndex: 0,
    started: true,
    minutes: 90,
    goals: 0,
    assists: 0,
    xg: 0.2,
    xa: 0.1,
    shots: 1,
    shotsOnTarget: 1,
    keyPasses: 1,
    passesAttempted: 35,
    passesCompleted: 29,
    dribblesWon: 1,
    duelsWon: 4,
    duelsLost: 2,
    tackles: 2,
    interceptions: 2,
    foulsCommitted: 1,
    saves: 0,
    goalsConceded: 0,
    cleanSheet: false,
    yellowCards: 0,
    redCards: 0,
    endFitness: 78,
    avgX: 50,
    avgY: 50,
    heatmap: Array(24).fill(1),
    offensiveActions: 3,
    defensiveActions: 3,
    rating: 6.9,
    ratingBreakdown: {
      base: 6.5,
      offensive: 0.2,
      playmaking: 0.1,
      defensive: 0.1,
      discipline: 0,
      resultImpact: 0,
    },
    ...overrides,
  };
}

function getBaseFixtureState(userClubId = 'flamengo', oppClubId = 'palmeiras') {
  const state = createNewGameState(userClubId, undefined, { worldSeed: 4040 });
  const userPlayers = Object.values(state.players).filter((p) => p.clubId === userClubId);
  const oppPlayers = Object.values(state.players).filter((p) => p.clubId === oppClubId);
  const gk = userPlayers.find((p) => p.position === 'GOL') || userPlayers[0];
  const def = userPlayers.find((p) => p.position === 'ZAG') || userPlayers[1];
  const mid = userPlayers.find((p) => p.position === 'MC' || p.position === 'MEI') || userPlayers[2];
  const fwd = userPlayers.find((p) => p.position === 'ATA') || userPlayers[3];
  const sub = userPlayers.find((p) => ![gk.id, def.id, mid.id, fwd.id].includes(p.id) && p.position !== 'GOL') || userPlayers[4];
  const oppFwd = oppPlayers.find((p) => p.position === 'ATA') || oppPlayers[0];
  return { state, userClub: state.clubs[userClubId], oppClub: state.clubs[oppClubId], gk, def, mid, fwd, sub, oppFwd };
}

function makeBaseReport(
  state: GameState,
  homeClubId: string,
  awayClubId: string,
  overrides: Partial<MatchReport> = {},
): MatchReport {
  const home = state.clubs[homeClubId];
  const away = state.clubs[awayClubId];
  return {
    version: 1,
    fixtureId: overrides.fixtureId || 'fx_narrative_test',
    season: state.season,
    round: 8,
    seed: 123456,
    competitionName: 'Brasileirão Série A',
    stageName: 'Rodada 8',
    isKnockout: false,
    stadiumName: home.stadiumName,
    homeClubId: home.id,
    awayClubId: away.id,
    homeClubName: home.name,
    awayClubName: away.name,
    homeShortName: home.shortName,
    awayShortName: away.shortName,
    homeFormation: '4-3-3',
    awayFormation: '4-2-3-1',
    homeGoals: 2,
    awayGoals: 0,
    teamStats: {
      home: makeStats(),
      away: makeStats(),
    },
    players: {},
    highlights: {
      mvpPlayerId: '',
      standoutPlayerIds: [],
      disappointmentPlayerIds: [],
      summaryHeadline: 'Resumo',
      narrativeSummary: 'Resumo narrativo.',
    },
    events: [],
    spatial: {
      teamHeatmaps: { home: Array(60).fill(1), away: Array(60).fill(1) },
      zoneTime: { homeDef: 28, midfield: 36, homeAtk: 36 },
      corridorUsage: {
        home: { left: 32, center: 34, right: 34 },
        away: { left: 33, center: 34, right: 33 },
      },
      recoveries: [],
      creationZones: [],
      shots: [],
      momentum: Array(18).fill(10),
    },
    controversies: [],
    reactions: [],
    ...overrides,
  };
}

function getBySource(reactions: MatchReactionComment[], source: MatchReactionSource): MatchReactionComment[] {
  return reactions.filter((r) => r.source === source);
}

function assertAllSixSources(reactions: MatchReactionComment[]) {
  const required: MatchReactionSource[] = ['imprensa', 'torcida', 'treinador', 'auxiliar', 'diretoria', 'jogador'];
  const present = new Set(reactions.map((r) => r.source));
  for (const src of required) {
    assert.ok(present.has(src), `Missing reaction source: ${src}`);
  }
  const ids = reactions.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, 'Reaction IDs must be unique');
  for (const r of reactions) {
    assert.ok(r.text && r.text.trim().length > 20, `Empty/too-short text for ${r.source}`);
    assert.ok(r.authorName && r.authorName.trim().length > 0, `Missing authorName for ${r.source}`);
    assert.ok(!r.text.includes('undefined') && !r.text.includes('NaN'), `Invalid interpolation in ${r.source}: ${r.text}`);
  }
}

function makeDecisionRecord(
  fixtureId: string,
  coachId: string,
  coachName: string,
  overrides: Partial<CoachDecisionRecord>,
): CoachDecisionRecord {
  return {
    recordId: 'rec_1',
    evaluationId: 'eval_1',
    minute: 62,
    side: 'home',
    coachId,
    coachName,
    observation: {
      minute: 62,
      scoreDiff: 0,
      possessionPct: 50,
      xgFor: 0.7,
      xgAgainst: 0.7,
      shotsFor: 7,
      shotsAgainst: 7,
      averageFitness: 75,
      summary: 'Jogo equilibrado',
      signals: [],
    },
    decision: {
      type: 'tactical_adjustment',
      decisionId: 'dec_1',
      changes: { mentality: 'ofensiva' },
      reason: 'Buscar o gol',
      confidence: 0.72,
    },
    rationale: 'Aumentar presença no terço final',
    confidence: 0.72,
    validationStatus: 'accepted',
    accepted: true,
    executed: true,
    consequences: {
      observedAtMinute: 90,
      minutesAfterDecision: 28,
      scoreDiffChange: 0,
      xgForDelta: 0.3,
      xgAgainstDelta: 0.2,
      possessionPctDelta: 2,
    },
    ...overrides,
  };
}

test('1. Vitória convincente gera tom positivo coerente nas 6 fontes', () => {
  const { state, userClub, oppClub, gk, def, mid, fwd } = getBaseFixtureState();
  const report = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_convincing_win',
    homeGoals: 4,
    awayGoals: 0,
    teamStats: {
      home: makeStats({ possessionPct: 62, shots: 20, shotsOnTarget: 9, xg: 3.1, bigChances: 4, bigChancesMissed: 1, passAccuracyPct: 88, passesAttempted: 520, passesCompleted: 458 }),
      away: makeStats({ possessionPct: 38, shots: 5, shotsOnTarget: 1, xg: 0.4, counterAttacks: 1 }),
    },
    players: {
      [gk.id]: makePerf(gk.id, gk.name, 'home', 'GOL', { cleanSheet: true, saves: 1, rating: 7.4 }),
      [def.id]: makePerf(def.id, def.name, 'home', 'ZAG', { cleanSheet: true, tackles: 4, interceptions: 4, rating: 7.8 }),
      [mid.id]: makePerf(mid.id, mid.name, 'home', 'MC', { assists: 2, keyPasses: 5, rating: 8.6 }),
      [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { goals: 3, xg: 2.1, rating: 9.4 }),
    },
    highlights: { mvpPlayerId: fwd.id, standoutPlayerIds: [fwd.id, mid.id], disappointmentPlayerIds: [], summaryHeadline: '', narrativeSummary: '' },
    events: [
      { minute: 14, team: 'home', type: 'goal', playerId: fwd.id, playerName: fwd.name, description: 'Gol' },
      { minute: 38, team: 'home', type: 'goal', playerId: fwd.id, playerName: fwd.name, description: 'Gol' },
      { minute: 67, team: 'home', type: 'goal', playerId: fwd.id, playerName: fwd.name, description: 'Gol' },
    ],
  });

  const reactions = generatePostMatchReactions(report, state);
  assertAllSixSources(reactions);
  assert.equal(getBySource(reactions, 'imprensa')[0].sentiment, 'positivo');
  assert.equal(getBySource(reactions, 'torcida')[0].sentiment, 'positivo');
  assert.equal(getBySource(reactions, 'treinador')[0].sentiment, 'positivo');
  assert.match(getBySource(reactions, 'imprensa')[0].headline || '', /4x0|atropela|Goleada|domina/i);
});

test('2. Vitória com desempenho inferior gera crítica/cobrança da imprensa e divergência da torcida', () => {
  const { state, userClub, oppClub, gk, fwd } = getBaseFixtureState();
  state.town.npcs = state.town.npcs.map((n) => (n.id === 'npc_fans' ? { ...n, approval: 70 } : n));
  const report = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_ugly_win',
    homeGoals: 1,
    awayGoals: 0,
    teamStats: {
      home: makeStats({ possessionPct: 36, shots: 5, shotsOnTarget: 2, xg: 0.45, bigChances: 1, bigChancesMissed: 0 }),
      away: makeStats({ possessionPct: 64, shots: 18, shotsOnTarget: 7, xg: 2.35, counterAttacks: 5 }),
    },
    players: {
      [gk.id]: makePerf(gk.id, gk.name, 'home', 'GOL', { saves: 7, cleanSheet: true, rating: 8.8 }),
      [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { goals: 1, xg: 0.3, rating: 7.4 }),
    },
    highlights: { mvpPlayerId: gk.id, standoutPlayerIds: [gk.id], disappointmentPlayerIds: [], summaryHeadline: '', narrativeSummary: '' },
  });

  const reactions = generatePostMatchReactions(report, state);
  assertAllSixSources(reactions);
  const press = getBySource(reactions, 'imprensa')[0];
  const fans = getBySource(reactions, 'torcida')[0];
  assert.equal(press.sentiment, 'neutro');
  assert.notEqual(fans.sentiment, 'positivo', 'Ugly win must not trigger blind fan celebration');
  assert.match(press.text, /defesas/);
  assert.match(getBySource(reactions, 'auxiliar')[0].text, /contra-ataques|Exposição|Alerta defensivo/i);
});

test('3. Derrota após domínio estatístico gera reconhecimento competitivo da torcida e leitura de desperdício', () => {
  const { state, userClub, oppClub, mid, fwd } = getBaseFixtureState();
  const report = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_unfair_loss',
    homeGoals: 0,
    awayGoals: 1,
    teamStats: {
      home: makeStats({ possessionPct: 63, shots: 22, shotsOnTarget: 8, xg: 2.6, bigChances: 4, bigChancesMissed: 4 }),
      away: makeStats({ possessionPct: 37, shots: 4, shotsOnTarget: 1, xg: 0.45 }),
    },
    players: {
      [mid.id]: makePerf(mid.id, mid.name, 'home', 'MC', { keyPasses: 6, rating: 7.9 }),
      [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { shots: 7, xg: 1.7, rating: 5.9 }),
    },
  });

  const reactions = generatePostMatchReactions(report, state);
  assertAllSixSources(reactions);
  const press = getBySource(reactions, 'imprensa')[0];
  const fans = getBySource(reactions, 'torcida')[0];
  assert.match(press.headline || '', /cria|pontaria|volume/i);
  assert.equal(fans.sentiment, 'neutro', 'Competitive dominant loss should earn fan recognition');
  assert.match(fans.text, /honrou|reconhece|aplausos|cabeça erguida/i);
});

test('4. Derrota com desempenho ruim gera alerta severo nas fontes', () => {
  const { state, userClub, oppClub, def, fwd } = getBaseFixtureState();
  const report = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_heavy_loss',
    homeGoals: 0,
    awayGoals: 4,
    teamStats: {
      home: makeStats({ possessionPct: 40, shots: 5, shotsOnTarget: 1, xg: 0.4 }),
      away: makeStats({ possessionPct: 60, shots: 19, shotsOnTarget: 9, xg: 3.1, counterAttacks: 4 }),
    },
    players: {
      [def.id]: makePerf(def.id, def.name, 'home', 'ZAG', { rating: 4.9 }),
      [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { rating: 5.4 }),
    },
  });

  const reactions = generatePostMatchReactions(report, state);
  assertAllSixSources(reactions);
  assert.ok(['critico', 'tenso'].includes(getBySource(reactions, 'imprensa')[0].sentiment));
  assert.equal(getBySource(reactions, 'torcida')[0].sentiment, 'tenso');
  assert.equal(getBySource(reactions, 'auxiliar')[0].sentiment, 'critico');
});

test('5 & 6. Empate com poucas oportunidades vs empate aberto diferem radicalmente', () => {
  const { state, userClub, oppClub, mid, fwd } = getBaseFixtureState();
  const dullReport = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_dull_draw',
    homeGoals: 0,
    awayGoals: 0,
    teamStats: {
      home: makeStats({ possessionPct: 58, shots: 5, shotsOnTarget: 1, xg: 0.35, bigChances: 0, bigChancesMissed: 0, passesAttempted: 420, passesCompleted: 374, passAccuracyPct: 89 }),
      away: makeStats({ possessionPct: 42, shots: 4, shotsOnTarget: 1, xg: 0.3, bigChances: 0, bigChancesMissed: 0 }),
    },
    players: {
      [mid.id]: makePerf(mid.id, mid.name, 'home', 'MC', { rating: 6.7 }),
      [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { rating: 6.1 }),
    },
  });

  const openReport = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_open_draw',
    homeGoals: 3,
    awayGoals: 3,
    teamStats: {
      home: makeStats({ possessionPct: 51, shots: 16, shotsOnTarget: 7, xg: 2.3, bigChances: 3, bigChancesMissed: 1 }),
      away: makeStats({ possessionPct: 49, shots: 15, shotsOnTarget: 7, xg: 2.1, bigChances: 3, bigChancesMissed: 1 }),
    },
    players: {
      [mid.id]: makePerf(mid.id, mid.name, 'home', 'MC', { assists: 2, keyPasses: 4, rating: 7.9 }),
      [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { goals: 2, rating: 8.3 }),
    },
    events: [
      { minute: 10, team: 'away', type: 'goal', playerId: 'o1', playerName: 'Rival', description: 'Gol' },
      { minute: 22, team: 'home', type: 'goal', playerId: fwd.id, playerName: fwd.name, description: 'Gol' },
      { minute: 88, team: 'home', type: 'goal', playerId: fwd.id, playerName: fwd.name, description: 'Gol' },
    ],
  });

  const dullR = generatePostMatchReactions(dullReport, state);
  const openR = generatePostMatchReactions(openReport, state);
  assertAllSixSources(dullR);
  assertAllSixSources(openR);

  assert.equal(getBySource(dullR, 'imprensa')[0].sentiment, 'critico');
  assert.match(getBySource(dullR, 'auxiliar')[0].text, /Posse estéril/i);
  assert.equal(getBySource(openR, 'imprensa')[0].sentiment, 'neutro');
  assert.notEqual(getBySource(dullR, 'imprensa')[0].headline, getBySource(openR, 'imprensa')[0].headline);
  assert.notEqual(getBySource(dullR, 'torcida')[0].text, getBySource(openR, 'torcida')[0].text);
});

test('7. Classificação e eliminação em mata-mata (incluindo pênaltis)', () => {
  const { state, userClub, oppClub, gk, fwd } = getBaseFixtureState();
  const winKo = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_ko_win',
    competitionName: 'Copa do Brasil',
    stageName: 'Quartas de Final',
    isKnockout: true,
    homeGoals: 1,
    awayGoals: 1,
    winnerClubId: userClub.id,
    penaltiesScore: '5x4 pên.',
    players: { [gk.id]: makePerf(gk.id, gk.name, 'home', 'GOL', { saves: 4, rating: 7.9 }) },
  });
  const loseKo = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_ko_loss',
    competitionName: 'Copa do Brasil',
    stageName: 'Quartas de Final',
    isKnockout: true,
    homeGoals: 0,
    awayGoals: 2,
    winnerClubId: oppClub.id,
    players: { [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { rating: 5.5 }) },
  });

  const rWin = generatePostMatchReactions(winKo, state);
  const rLoss = generatePostMatchReactions(loseKo, state);
  assertAllSixSources(rWin);
  assertAllSixSources(rLoss);
  assert.match(getBySource(rWin, 'imprensa')[0].headline || '', /pênaltis|penalidades/i);
  assert.match(getBySource(rWin, 'diretoria')[0].text, /Classificação|premiação/i);
  assert.match(getBySource(rLoss, 'diretoria')[0].text, /eliminação/i);
  assert.equal(getBySource(rLoss, 'torcida')[0].sentiment, 'tenso');
});

test('8. Controvérsia de arbitragem orienta imprensa, torcida e treinador sem contradição', () => {
  const { state, userClub, oppClub, fwd } = getBaseFixtureState();
  const report = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_controversy',
    homeGoals: 1,
    awayGoals: 2,
    players: { [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { goals: 1, rating: 7.5 }) },
    controversies: [
      {
        id: 'cont_1',
        minute: 84,
        type: 'gol_anulado',
        benefitedTeam: 'away',
        affectedTeam: 'home',
        playerId: fwd.id,
        playerName: fwd.name,
        headline: 'Gol de empate anulado por impedimento milimétrico',
        description: 'A arbitragem anulou o gol de empate após revisão inconclusiva.',
        impactOnScore: true,
      },
    ],
  });

  const reactions = generatePostMatchReactions(report, state);
  assertAllSixSources(reactions);
  assert.equal(getBySource(reactions, 'imprensa')[0].sentiment, 'tenso');
  assert.equal(getBySource(reactions, 'torcida')[0].sentiment, 'tenso');
  assert.equal(getBySource(reactions, 'treinador')[0].sentiment, 'tenso');
  assert.match(getBySource(reactions, 'imprensa')[0].text, /definiu|pesou diretamente/i);
  assert.match(getBySource(reactions, 'torcida')[0].text, /84'/);
});

test('9. Treinador reconhece falha tática quando decisão falha e só assume mérito quando funciona', () => {
  const { state, userClub, oppClub, fwd, sub } = getBaseFixtureState();
  state.owner.coach = {
    ...state.owner.coach,
    name: 'Marcelo Dias',
    style: 'Equilibrado',
    personalityTraits: { riskAppetite: 50, patience: 60, adaptability: 82, demandingness: 45 },
  };

  const memWorked: CoachMatchMemory = {
    fixtureId: 'fx_dec_worked',
    season: state.season,
    side: 'home',
    coachId: 'coach_user',
    coachName: 'Marcelo Dias',
    evaluationsCount: 1,
    lastSnapshot: null,
    records: [
      makeDecisionRecord('fx_dec_worked', 'coach_user', 'Marcelo Dias', {
        minute: 60,
        decision: {
          type: 'substitution',
          decisionId: 'd_sub',
          outPlayerId: fwd.id,
          inPlayerId: sub.id,
          reason: 'Dar velocidade ao ataque',
          confidence: 0.78,
        },
        consequences: {
          observedAtMinute: 90,
          minutesAfterDecision: 30,
          scoreDiffChange: 1,
          xgForDelta: 0.85,
          xgAgainstDelta: 0.1,
          possessionPctDelta: 4,
        },
      }),
    ],
  };

  const reportWorked = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_dec_worked',
    homeGoals: 2,
    awayGoals: 1,
    players: {
      [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { minutes: 60, subbedOutMinute: 60, rating: 6.4 }),
      [sub.id]: makePerf(sub.id, sub.name, 'home', 'ATA', { started: false, subbedInMinute: 60, minutes: 30, goals: 1, rating: 7.9 }),
    },
    coachMemory: { home: memWorked, away: { ...memWorked, side: 'away', records: [] } },
  });

  const rWorked = generatePostMatchReactions(reportWorked, state);
  assert.match(getBySource(rWorked, 'treinador')[0].text, new RegExp(sub.name));
  assert.match(getBySource(rWorked, 'imprensa')[0].headline || '', new RegExp(sub.name));
  // Super-sub protagonist should be heard instead of forcing starter!
  assert.equal(getBySource(rWorked, 'jogador')[0].relatedPlayerId, sub.id);

  const memBackfired: CoachMatchMemory = {
    ...memWorked,
    fixtureId: 'fx_dec_backfired',
    records: [
      makeDecisionRecord('fx_dec_backfired', 'coach_user', 'Marcelo Dias', {
        minute: 58,
        decision: {
          type: 'formation_change',
          decisionId: 'd_form',
          newFormation: '3-5-2',
          reason: 'Abrir o time',
          confidence: 0.65,
        },
        consequences: {
          observedAtMinute: 90,
          minutesAfterDecision: 32,
          scoreDiffChange: -2,
          xgForDelta: 0.05,
          xgAgainstDelta: 1.25,
          possessionPctDelta: -6,
        },
      }),
    ],
  };

  const reportBackfired = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_dec_backfired',
    homeGoals: 0,
    awayGoals: 2,
    players: {
      [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { rating: 5.6 }),
    },
    coachMemory: { home: memBackfired, away: { ...memBackfired, side: 'away', records: [] } },
  });

  const rBackfired = generatePostMatchReactions(reportBackfired, state);
  const coachText = getBySource(rBackfired, 'treinador')[0].text;
  assert.match(coachText, /não funcionou|assumo essa leitura/i);
  assert.doesNotMatch(coachText, /deu o retorno|trouxe melhora/i);
});

test('10. Atuação excepcional e falha individual (expulsão/pênalti perdido) geram vozes distintas', () => {
  const { state, userClub, oppClub, def, fwd, sub } = getBaseFixtureState();
  const report = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_hero_villain',
    homeGoals: 2,
    awayGoals: 1,
    players: {
      [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { goals: 2, rating: 9.1 }),
      [def.id]: makePerf(def.id, def.name, 'home', 'ZAG', { redCards: 1, minutes: 52, rating: 4.8 }),
      [sub.id]: makePerf(sub.id, sub.name, 'home', 'MC', { minutes: 40, started: false, rating: 6.8 }),
    },
    events: [
      { minute: 52, team: 'home', type: 'red_card', playerId: def.id, playerName: def.name, description: 'Expulsão' },
    ],
  });

  const reactions = generatePostMatchReactions(report, state);
  const playerVoices = getBySource(reactions, 'jogador');
  assert.equal(playerVoices.length, 2);
  assert.equal(playerVoices[0].relatedPlayerId, fwd.id);
  assert.equal(playerVoices[1].relatedPlayerId, def.id);
  assert.equal(playerVoices[1].sentiment, 'tenso');
  assert.match(playerVoices[1].text, /expulsão|dividida/i);
});

test('11. Personalidades diferentes do treinador produzem reações coerentes para o mesmo jogo', () => {
  const { state: s1, userClub, oppClub, fwd } = getBaseFixtureState();
  const s2 = structuredClone(s1);

  // Coach 1: Defensive & tolerant
  s1.owner.coach = {
    ...s1.owner.coach,
    name: 'Carlos Ferreira',
    style: 'Defesa Sólida',
    personalityTraits: { riskAppetite: 25, patience: 80, adaptability: 50, demandingness: 35 },
  };
  // Coach 2: Bold & highly demanding
  s2.owner.coach = {
    ...s2.owner.coach,
    name: 'Henrique Alves',
    style: 'Ofensivo',
    personalityTraits: { riskAppetite: 88, patience: 25, adaptability: 40, demandingness: 90 },
  };

  const report = makeBaseReport(s1, userClub.id, oppClub.id, {
    fixtureId: 'fx_personality_cmp',
    homeGoals: 1,
    awayGoals: 0,
    teamStats: {
      home: makeStats({ possessionPct: 35, shots: 5, shotsOnTarget: 2, xg: 0.45 }),
      away: makeStats({ possessionPct: 65, shots: 17, shotsOnTarget: 6, xg: 2.1 }),
    },
    players: { [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { goals: 1, rating: 7.4 }) },
  });

  const c1 = getBySource(generatePostMatchReactions(report, s1), 'treinador')[0];
  const c2 = getBySource(generatePostMatchReactions(report, s2), 'treinador')[0];
  assert.equal(c1.sentiment, 'positivo');
  assert.equal(c2.sentiment, 'neutro');
  assert.notEqual(c1.text, c2.text);
  assert.match(c1.text, /inteligente|protegemos/i);
  assert.match(c2.text, /não me satisfaço|volume cedido/i);
});

test('12. Relatório legado com dados opcionais ausentes não quebra', () => {
  const { state, userClub, oppClub, fwd } = getBaseFixtureState();
  const legacyReport = {
    version: 1,
    fixtureId: 'fx_legacy',
    season: 1,
    round: 3,
    seed: 99,
    competitionName: 'Campeonato',
    stageName: 'Rodada 3',
    isKnockout: false,
    stadiumName: userClub.stadiumName,
    homeClubId: userClub.id,
    awayClubId: oppClub.id,
    homeClubName: userClub.name,
    awayClubName: oppClub.name,
    homeShortName: userClub.shortName,
    awayShortName: oppClub.shortName,
    homeFormation: '4-3-3',
    awayFormation: '4-4-2',
    homeGoals: 1,
    awayGoals: 1,
    teamStats: {
      home: { shots: 8, xg: 0.9 } as MatchTeamStats,
      away: { shots: 9, xg: 1.0 } as MatchTeamStats,
    },
    players: {
      [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { goals: 1, rating: 7.1 }),
    },
    highlights: { mvpPlayerId: '', standoutPlayerIds: [], disappointmentPlayerIds: [], summaryHeadline: '', narrativeSummary: '' },
    reactions: [],
  } as unknown as MatchReport;

  const legacyState = {
    ...state,
    negotiations: undefined,
    governance: undefined,
    clubPresident: undefined,
    behaviorSystem: undefined,
    owner: { ...state.owner, coach: { ...state.owner.coach, personalityTraits: undefined } },
  };

  const reactions = generatePostMatchReactions(legacyReport, legacyState);
  assertAllSixSources(reactions);
});

test('13. Determinismo estrito e ausência de Math.random()', () => {
  const { state, userClub, oppClub, gk, fwd } = getBaseFixtureState();
  const report = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_determinism',
    homeGoals: 2,
    awayGoals: 1,
    players: {
      [gk.id]: makePerf(gk.id, gk.name, 'home', 'GOL', { saves: 3, rating: 7.3 }),
      [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { goals: 1, rating: 7.8 }),
    },
  });

  const run1 = generatePostMatchReactions(report, state);
  const run2 = generatePostMatchReactions(report, structuredClone(state));
  assert.deepStrictEqual(run1, run2);

  // Confirm no Math.random() in narrative files
  const files = [
    'src/engine/matchReportNarrative.ts',
    'src/engine/narrative/narrativeContext.ts',
    'src/engine/narrative/coreReactions.ts',
    'src/engine/narrative/stakeholderReactions.ts',
  ];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(!content.includes('Math.random'), `${file} must not use Math.random()`);
  }
});

test('14. Diversidade determinística entre cenários distintos e rotação de protagonistas', () => {
  const { state, userClub, oppClub, gk, def, mid, fwd, sub } = getBaseFixtureState();
  // Derby setup: Flamengo vs Fluminense
  const fluminense = state.clubs.fluminense || oppClub;
  const scenarios = [
    makeBaseReport(state, userClub.id, oppClub.id, {
      fixtureId: 'div_1',
      homeGoals: 3,
      awayGoals: 0,
      teamStats: { home: makeStats({ xg: 2.6, shots: 18 }), away: makeStats({ xg: 0.4, shots: 5 }) },
      players: { [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { goals: 2, rating: 9.0 }) },
    }),
    makeBaseReport(state, userClub.id, fluminense.id, {
      fixtureId: 'div_2',
      homeGoals: 2,
      awayGoals: 1,
      teamStats: { home: makeStats({ xg: 1.8, shots: 13 }), away: makeStats({ xg: 1.1, shots: 9 }) },
      players: {
        [def.id]: makePerf(def.id, def.name, 'home', 'ZAG', { tackles: 5, interceptions: 4, rating: 8.1 }),
        [sub.id]: makePerf(sub.id, sub.name, 'home', 'ATA', { started: false, subbedInMinute: 70, minutes: 20, goals: 1, rating: 7.7 }),
      },
    }),
    makeBaseReport(state, userClub.id, oppClub.id, {
      fixtureId: 'div_3',
      homeGoals: 1,
      awayGoals: 0,
      teamStats: { home: makeStats({ xg: 0.5, shots: 6 }), away: makeStats({ xg: 2.2, shots: 17 }) },
      players: { [gk.id]: makePerf(gk.id, gk.name, 'home', 'GOL', { saves: 6, cleanSheet: true, rating: 8.5 }) },
    }),
    makeBaseReport(state, userClub.id, oppClub.id, {
      fixtureId: 'div_4',
      homeGoals: 0,
      awayGoals: 0,
      teamStats: { home: makeStats({ xg: 0.3, shots: 4 }), away: makeStats({ xg: 0.35, shots: 5 }) },
      players: { [mid.id]: makePerf(mid.id, mid.name, 'home', 'MC', { rating: 6.8 }) },
    }),
    makeBaseReport(state, userClub.id, oppClub.id, {
      fixtureId: 'div_5',
      homeGoals: 0,
      awayGoals: 2,
      isKnockout: true,
      competitionName: 'Copa do Brasil',
      stageName: 'Semifinal',
      winnerClubId: oppClub.id,
      teamStats: { home: makeStats({ xg: 2.1, shots: 19, bigChancesMissed: 3 }), away: makeStats({ xg: 0.9, shots: 7 }) },
      players: { [def.id]: makePerf(def.id, def.name, 'home', 'ZAG', { rating: 5.5 }) },
    }),
  ];

  const headlines = new Set<string>();
  const firstProtagonists = new Set<string>();
  for (const rep of scenarios) {
    const reactions = generatePostMatchReactions(rep, state);
    assertAllSixSources(reactions);
    headlines.add(getBySource(reactions, 'imprensa')[0].headline || '');
    const p1 = getBySource(reactions, 'jogador')[0].relatedPlayerId;
    if (p1) firstProtagonists.add(p1);
  }
  assert.equal(headlines.size, scenarios.length, 'Each distinct scenario should produce a distinct press headline');
  assert.ok(firstProtagonists.size >= 4, `Expected varied player protagonists across scenarios, got ${firstProtagonists.size}`);
});

test('15. Jogador jovem com carreira anterior não é considerado estreante', () => {
  const { state, userClub, oppClub, mid } = getBaseFixtureState();
  state.players[mid.id] = {
    ...state.players[mid.id],
    age: 19,
    proDebutSeason: state.season - 1,
    seasonStats: { ...state.players[mid.id].seasonStats, matches: 1 },
    careerHistory: [
      {
        season: state.season - 1,
        clubName: oppClub.name,
        leagueName: 'Brasileirão Série A',
        matches: 14,
        goals: 1,
        assists: 2,
        avgRating: 6.7,
        xg: 1.4,
      },
    ],
    careerMilestones: [],
    transferHistory: [],
  };

  const report = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_young_non_debut',
    round: 8,
    homeGoals: 1,
    awayGoals: 0,
    players: { [mid.id]: makePerf(mid.id, mid.name, 'home', 'MC', { rating: 7.4 }) },
  });

  const reactions = generatePostMatchReactions(report, state);
  const playerVoice = getBySource(reactions, 'jogador')[0];
  assert.doesNotMatch(playerVoice.authorRole, /Estreante/i);
  assert.doesNotMatch(playerVoice.text, /Estrear|estreia/i);
});

test('16. Estreia profissional comprovada é reconhecida como estreante', () => {
  const { state, userClub, oppClub, mid } = getBaseFixtureState();
  state.players[mid.id] = {
    ...state.players[mid.id],
    age: 18,
    proDebutSeason: state.season,
    seasonStats: { ...state.players[mid.id].seasonStats, matches: 1 },
    careerHistory: [],
    careerMilestones: [
      {
        id: `ms_debut_${state.season}_${mid.id}`,
        season: state.season,
        round: 8,
        kind: 'estreia_pro',
        title: 'Estreia profissional',
        detail: 'Primeira partida oficial como profissional.',
        clubId: userClub.id,
        clubName: userClub.name,
      },
    ],
    transferHistory: [],
  };

  const report = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_pro_debut',
    round: 8,
    homeGoals: 2,
    awayGoals: 0,
    players: { [mid.id]: makePerf(mid.id, mid.name, 'home', 'MC', { rating: 7.4 }) },
  });

  const reactions = generatePostMatchReactions(report, state);
  const playerVoice = getBySource(reactions, 'jogador')[0];
  assert.equal(playerVoice.relatedPlayerId, mid.id);
  assert.match(playerVoice.authorRole, /Estreante/i);
  assert.doesNotMatch(playerVoice.authorRole, /Estreia pelo clube/i);
});

test('17. Transferido recentemente com carreira anterior é tratado como estreia pelo clube e não profissional', () => {
  const { state, userClub, oppClub, fwd } = getBaseFixtureState();
  state.players[fwd.id] = {
    ...state.players[fwd.id],
    age: 24,
    proDebutSeason: state.season - 4,
    seasonStats: { ...state.players[fwd.id].seasonStats, matches: 1 },
    careerHistory: [
      {
        season: state.season - 1,
        clubName: oppClub.name,
        leagueName: 'Brasileirão Série A',
        matches: 28,
        goals: 9,
        assists: 4,
        avgRating: 7.1,
        xg: 8.2,
      },
    ],
    transferHistory: [
      {
        id: 'tr_recent_debut',
        season: state.season,
        round: 7,
        type: 'transferencia',
        fromClubId: oppClub.id,
        fromClubName: oppClub.name,
        toClubId: userClub.id,
        toClubName: userClub.name,
        fee: 2_000_000,
        isInternational: false,
        solidarityDistributed: 0,
      },
    ],
  };

  const report = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_club_debut_transfer',
    round: 8,
    homeGoals: 2,
    awayGoals: 0,
    players: { [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { goals: 1, rating: 7.8 }) },
  });

  const reactions = generatePostMatchReactions(report, state);
  const playerVoice = getBySource(reactions, 'jogador')[0];
  assert.equal(playerVoice.relatedPlayerId, fwd.id);
  assert.match(playerVoice.authorRole, /Estreia pelo clube/i);
  assert.doesNotMatch(playerVoice.authorRole, /Estreante/i);
});

test('18. Informação pessoal com privacidade "clube" não aparece em reação pública', () => {
  const { state, userClub, oppClub, fwd } = getBaseFixtureState();
  state.players[fwd.id] = {
    ...state.players[fwd.id],
    behavior: {
      ...(state.players[fwd.id].behavior as NonNullable<typeof state.players[string]['behavior']>),
      personalLife: {
        maritalStatus: 'casado',
        hasChildren: true,
        childrenCount: 1,
        cityAdaptation: 70,
        familyStability: 80,
        activeEffect: {
          kind: 'nascimento_filho',
          privacy: 'clube',
          label: 'Nascimento de filho',
          summary: 'Nascimento do primeiro filho.',
          sentiment: 'positivo',
          focusModifier: 0.01,
          moraleModifier: 2,
          roundsRemaining: 2,
          startedSeason: state.season,
          startedRound: 7,
        },
      },
    },
  };

  const report = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_privacy_club',
    round: 8,
    homeGoals: 2,
    awayGoals: 0,
    players: { [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { goals: 1, rating: 7.9 }) },
  });

  const reactions = generatePostMatchReactions(report, state);
  for (const r of reactions) {
    assert.doesNotMatch(r.text, /filho|nascer|família/i);
  }
});

test('19. Privacidade "publico" ou "imprensa" permite narrativa de nascimento respeitando condições esportivas', () => {
  for (const privacy of ['publico', 'imprensa'] as const) {
    const { state, userClub, oppClub, fwd } = getBaseFixtureState();
    state.players[fwd.id] = {
      ...state.players[fwd.id],
      behavior: {
        ...(state.players[fwd.id].behavior as NonNullable<typeof state.players[string]['behavior']>),
        personalLife: {
          maritalStatus: 'casado',
          hasChildren: true,
          childrenCount: 1,
          cityAdaptation: 70,
          familyStability: 80,
          activeEffect: {
            kind: 'nascimento_filho',
            privacy,
            label: 'Nascimento de filho',
            summary: 'Nascimento do primeiro filho.',
            sentiment: 'positivo',
            focusModifier: 0.01,
            moraleModifier: 2,
            roundsRemaining: 2,
            startedSeason: state.season,
            startedRound: 7,
          },
        },
      },
    };

    const winReport = makeBaseReport(state, userClub.id, oppClub.id, {
      fixtureId: `fx_privacy_${privacy}_win`,
      round: 8,
      homeGoals: 1,
      awayGoals: 0,
      players: { [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { goals: 1, rating: 7.9 }) },
    });

    const winReactions = generatePostMatchReactions(winReport, state);
    const winPlayerVoice = getBySource(winReactions, 'jogador')[0];
    assert.equal(winPlayerVoice.relatedPlayerId, fwd.id);
    assert.match(winPlayerVoice.text, /filho|nascer/i);
  }
});

test('20. Jogador promovido internamente sem estreia profissional comprovada não é classificado como estreante', () => {
  const { state, userClub, oppClub, mid } = getBaseFixtureState();
  state.players[mid.id] = {
    ...state.players[mid.id],
    age: 18,
    proDebutSeason: undefined,
    seasonStats: { ...state.players[mid.id].seasonStats, matches: 1 },
    careerHistory: [],
    careerMilestones: [
      {
        id: 'ms_promo_only',
        season: state.season,
        round: 7,
        kind: 'promocao',
        title: 'Promovido ao elenco profissional',
        detail: 'Integrou o grupo principal.',
        clubId: userClub.id,
        clubName: userClub.name,
      },
    ],
    transferHistory: [
      {
        id: 'tr_promo_only',
        season: state.season,
        round: 7,
        type: 'promocao',
        fromClubId: userClub.id,
        fromClubName: userClub.name,
        toClubId: userClub.id,
        toClubName: userClub.name,
        fee: 0,
        isInternational: false,
        solidarityDistributed: 0,
      },
    ],
  };

  const report = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_internal_promo_no_debut',
    round: 8,
    homeGoals: 1,
    awayGoals: 0,
    players: { [mid.id]: makePerf(mid.id, mid.name, 'home', 'MC', { rating: 7.4 }) },
  });

  const reactions = generatePostMatchReactions(report, state);
  const playerVoice = getBySource(reactions, 'jogador')[0];
  assert.doesNotMatch(playerVoice.authorRole, /Estreante|Estreia pelo clube/i);
  assert.doesNotMatch(playerVoice.text, /Estrear|estreia/i);
});

test('21. Jogador com carreira anterior e promoção interna não é classificado como estreante pelo clube', () => {
  const { state, userClub, oppClub, fwd } = getBaseFixtureState();
  state.players[fwd.id] = {
    ...state.players[fwd.id],
    age: 21,
    proDebutSeason: state.season - 2,
    seasonStats: { ...state.players[fwd.id].seasonStats, matches: 1 },
    careerHistory: [
      {
        season: state.season - 1,
        clubName: userClub.name,
        leagueName: 'Brasileirão Série A',
        matches: 10,
        goals: 2,
        assists: 1,
        avgRating: 6.8,
        xg: 1.8,
      },
    ],
    careerMilestones: [
      {
        id: 'ms_promo_prior_career',
        season: state.season,
        round: 8,
        kind: 'promocao',
        title: 'Promoção ao elenco principal',
        detail: 'Retornou ao elenco principal.',
        clubId: userClub.id,
        clubName: userClub.name,
      },
    ],
    transferHistory: [
      {
        id: 'tr_promo_prior_career',
        season: state.season,
        round: 8,
        type: 'promocao',
        fromClubId: userClub.id,
        fromClubName: userClub.name,
        toClubId: userClub.id,
        toClubName: userClub.name,
        fee: 0,
        isInternational: false,
        solidarityDistributed: 0,
      },
    ],
  };

  const report = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_internal_promo_prior_career',
    round: 8,
    homeGoals: 2,
    awayGoals: 0,
    players: { [fwd.id]: makePerf(fwd.id, fwd.name, 'home', 'ATA', { goals: 1, rating: 7.7 }) },
  });

  const reactions = generatePostMatchReactions(report, state);
  const playerVoice = getBySource(reactions, 'jogador')[0];
  assert.doesNotMatch(playerVoice.authorRole, /Estreante|Estreia pelo clube/i);
  assert.doesNotMatch(playerVoice.text, /Estrear|estreia/i);
});

test('22. proDebutSeason anterior não é ignorado por causa de um marco promocao atual', () => {
  const { state, userClub, oppClub, mid } = getBaseFixtureState();
  state.players[mid.id] = {
    ...state.players[mid.id],
    age: 20,
    proDebutSeason: state.season - 1,
    seasonStats: { ...state.players[mid.id].seasonStats, matches: 1 },
    careerHistory: [],
    careerMilestones: [
      {
        id: 'ms_promo_with_prior_debut',
        season: state.season,
        round: 8,
        kind: 'promocao',
        title: 'Promoção',
        detail: 'Promoção administrativa.',
        clubId: userClub.id,
        clubName: userClub.name,
      },
      {
        id: 'ms_stale_debut_milestone',
        season: state.season,
        round: 8,
        kind: 'estreia_pro',
        title: 'Estreia pro',
        detail: 'Marco redundante.',
        clubId: userClub.id,
        clubName: userClub.name,
      },
    ],
    transferHistory: [],
  };

  const report = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_prior_pro_debut_season',
    round: 8,
    homeGoals: 1,
    awayGoals: 0,
    players: { [mid.id]: makePerf(mid.id, mid.name, 'home', 'MC', { rating: 7.4 }) },
  });

  const reactions = generatePostMatchReactions(report, state);
  const playerVoice = getBySource(reactions, 'jogador')[0];
  assert.doesNotMatch(playerVoice.authorRole, /Estreante|Estreia pelo clube/i);
  assert.doesNotMatch(playerVoice.text, /Estrear|estreia/i);
});

test('23. proDebutSeason atual com 1 partida e sem marco estreia_pro não classifica como estreante', () => {
  const { state, userClub, oppClub, mid } = getBaseFixtureState();
  state.players[mid.id] = {
    ...state.players[mid.id],
    age: 18,
    proDebutSeason: state.season,
    seasonStats: { ...state.players[mid.id].seasonStats, matches: 1 },
    careerHistory: [],
    careerMilestones: [],
    transferHistory: [],
  };

  const report = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_pro_debut_season_only',
    round: 8,
    homeGoals: 2,
    awayGoals: 0,
    players: { [mid.id]: makePerf(mid.id, mid.name, 'home', 'MC', { rating: 7.4 }) },
  });

  const reactions = generatePostMatchReactions(report, state);
  const playerVoice = getBySource(reactions, 'jogador')[0];
  assert.doesNotMatch(playerVoice.authorRole, /Estreante|Estreia pelo clube/i);
  assert.doesNotMatch(playerVoice.text, /Estrear|estreia/i);
});

test('24. Marco legado ms_tr_ com kind estreia_pro não é reconhecido como estreia', () => {
  const { state, userClub, oppClub, mid } = getBaseFixtureState();
  state.players[mid.id] = {
    ...state.players[mid.id],
    age: 20,
    proDebutSeason: state.season,
    seasonStats: { ...state.players[mid.id].seasonStats, matches: 1 },
    careerHistory: [],
    careerMilestones: [
      {
        id: `ms_tr_${state.season}_8_${mid.id}_${userClub.id}`,
        season: state.season,
        round: 8,
        kind: 'estreia_pro',
        title: `Acerto com ${userClub.shortName}`,
        detail: 'Marco legado gerado por transferência.',
        clubId: userClub.id,
        clubName: userClub.name,
      },
    ],
    transferHistory: [],
  };

  const report = makeBaseReport(state, userClub.id, oppClub.id, {
    fixtureId: 'fx_legacy_ms_tr_milestone',
    round: 8,
    homeGoals: 2,
    awayGoals: 0,
    players: { [mid.id]: makePerf(mid.id, mid.name, 'home', 'MC', { rating: 7.4 }) },
  });

  const reactions = generatePostMatchReactions(report, state);
  const playerVoice = getBySource(reactions, 'jogador')[0];
  assert.doesNotMatch(playerVoice.authorRole, /Estreante|Estreia pelo clube/i);
  assert.doesNotMatch(playerVoice.text, /Estrear|estreia/i);
});

test('25. Transferência comum não gera estreia_pro nem altera proDebut*; alto valor mantém grande_transferencia', () => {
  const { state: s1, userClub, oppFwd } = getBaseFixtureState();
  s1.players[oppFwd.id] = {
    ...s1.players[oppFwd.id],
    proDebutSeason: undefined,
    proDebutClubId: undefined,
    proDebutClubName: undefined,
    careerMilestones: [],
  };
  s1.clubs[userClub.id].balance = 50_000_000;
  s1.clubs[userClub.id].transferBudget = 50_000_000;

  const resCommon = applyPermanentTransferWithEcosystem({
    state: s1,
    playerId: oppFwd.id,
    buyingClubId: userClub.id,
    fee: 2_000_000,
  });
  const commonPlayer = resCommon.state.players[oppFwd.id];
  assert.ok(
    !(commonPlayer.careerMilestones || []).some((m) => m.kind === 'estreia_pro'),
    'Common transfer must not create estreia_pro milestone',
  );
  assert.equal(commonPlayer.proDebutSeason, undefined);
  assert.equal(commonPlayer.proDebutClubId, undefined);
  assert.equal(commonPlayer.proDebutClubName, undefined);

  const { state: s2, userClub: u2, oppFwd: f2 } = getBaseFixtureState();
  s2.players[f2.id] = {
    ...s2.players[f2.id],
    proDebutSeason: undefined,
    proDebutClubId: undefined,
    proDebutClubName: undefined,
    careerMilestones: [],
  };
  s2.clubs[u2.id].balance = 50_000_000;
  s2.clubs[u2.id].transferBudget = 50_000_000;

  const resBig = applyPermanentTransferWithEcosystem({
    state: s2,
    playerId: f2.id,
    buyingClubId: u2.id,
    fee: 12_000_000,
  });
  const bigPlayer = resBig.state.players[f2.id];
  assert.ok(
    (bigPlayer.careerMilestones || []).some((m) => m.kind === 'grande_transferencia'),
    'High-value transfer must keep grande_transferencia milestone',
  );
  assert.ok(
    !(bigPlayer.careerMilestones || []).some((m) => m.kind === 'estreia_pro'),
    'High-value transfer must not create estreia_pro milestone',
  );
  assert.equal(bigPlayer.proDebutSeason, undefined);
  assert.equal(bigPlayer.proDebutClubId, undefined);
  assert.equal(bigPlayer.proDebutClubName, undefined);

  const { state: s3, userClub: u3, oppFwd: f3 } = getBaseFixtureState();
  s3.players[f3.id] = {
    ...s3.players[f3.id],
    proDebutSeason: 2022,
    proDebutClubId: 'clube_origem_legado',
    proDebutClubName: 'Clube Origem Legado',
    careerMilestones: [],
  };
  s3.clubs[u3.id].balance = 50_000_000;
  s3.clubs[u3.id].transferBudget = 50_000_000;

  const resPreserved = applyPermanentTransferWithEcosystem({
    state: s3,
    playerId: f3.id,
    buyingClubId: u3.id,
    fee: 3_500_000,
  });
  const preservedPlayer = resPreserved.state.players[f3.id];
  assert.equal(preservedPlayer.proDebutSeason, 2022);
  assert.equal(preservedPlayer.proDebutClubId, 'clube_origem_legado');
  assert.equal(preservedPlayer.proDebutClubName, 'Clube Origem Legado');
});
