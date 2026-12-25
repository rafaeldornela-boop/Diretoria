import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { GameState } from '../types/game';
import {
  advanceLivingUniverseRound,
  choosePrimaryOutletForEvent,
  chooseSecondaryDivergentOutlet,
  composeArticleByOutlet,
  finalizeLivingUniverseSeasonRollover,
  migrateLivingUniverseState,
  scoreEventEditorialValue,
  type LivingUniverseEvent,
} from './livingUniverseEngine';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  startNextSeason,
  TOTAL_SEASON_ROUNDS,
} from './seasonEngine';
import { migrateParsedSave } from './saveMigration';

function buildState(seed = 2026): GameState {
  return createNewGameState('flamengo', undefined, { worldSeed: seed });
}

describe('livingUniverseEngine (Etapa 3.3 + 5.1)', () => {
  it('1. initializes living state for all 92 clubs and produces events aligned with each club reality', () => {
    const state = buildState();
    assert.equal(Object.keys(state.clubs).length, 92, 'Expected 92 clubs in world database');

    const aiClubIds = Object.keys(state.clubs).filter((id) => id !== state.userClubId);
    const richClub = aiClubIds
      .map((id) => state.clubs[id])
      .sort((a, b) => b.reputation - a.reputation)[0];
    const smallClub = aiClubIds
      .map((id) => state.clubs[id])
      .sort((a, b) => a.reputation - b.reputation)[0];

    // Give rich club a negative balance to trigger high-severity financial alert
    state.clubs[richClub.id] = {
      ...richClub,
      balance: -2_500_000,
      transferBudget: 5_000_000,
    };
    // Keep small club healthy
    state.clubs[smallClub.id] = {
      ...smallClub,
      balance: 2_000_000,
    };

    const next = advanceLivingUniverseRound(state, 1);
    assert.ok(next.livingUniverse);
    assert.equal(Object.keys(next.livingUniverse.clubStates).length, 92);

    const finEvent = next.livingUniverse.events.find(
      (e) => e.clubId === richClub.id && e.kind === 'alerta_financeiro',
    );
    assert.ok(finEvent, 'Expected financial alert for AI club in negative balance');
    assert.equal(finEvent.severity, 4);
    assert.equal(finEvent.verified, true);
    assert.equal(finEvent.isRumor, false);
    assert.equal(
      next.livingUniverse.events.some(
        (e) => e.clubId === smallClub.id && e.kind === 'alerta_financeiro',
      ),
      false,
      'Healthy small club must not get spurious financial alert',
    );

    // Proportional AI austerity consequence on transfer budget
    assert.ok(
      next.clubs[richClub.id].transferBudget < 5_000_000,
      'Deficit AI club should apply proportional budget contingency',
    );
  });

  it('2. converts relevant events into press articles and ignores low-value spam', () => {
    const state = buildState();
    const userClubId = state.userClubId;
    const bigAiId = Object.keys(state.clubs).find(
      (id) => id !== userClubId && state.clubs[id].reputation >= 80,
    )!;

    // Seed one huge market move and one trivial tiny move
    state.autonomousMarket = {
      ...(state.autonomousMarket || {
        version: 1,
        incomingOffers: [],
        agentPitches: [],
        moves: [],
        clubStrategies: {},
        pendingReplacements: [],
        transferRequestedPlayerIds: [],
        clubOfferCooldowns: {},
        processedMarketEventIds: [],
        lastProcessedSeason: 0,
        lastProcessedRound: 0,
      }),
      moves: [
        {
          id: 'mv_big',
          season: state.season,
          round: 1,
          windowId: 'janela_1',
          kind: 'compra',
          playerId: 'p_big',
          playerName: 'Estrela Cara',
          playerPosition: 'ATA',
          playerAge: 24,
          fromClubId: null,
          fromClubName: 'Clube Europeu',
          toClubId: bigAiId,
          toClubName: state.clubs[bigAiId].name,
          estimatedValue: 14_000_000,
          askingPrice: 15_000_000,
          agreedFee: 14_000_000,
          wageWeekly: 120_000,
          contractYears: 4,
          rationale: 'Reforço de peso',
          involvesUser: false,
        },
        {
          id: 'mv_tiny',
          season: state.season,
          round: 1,
          windowId: 'janela_1',
          kind: 'compra',
          playerId: 'p_tiny',
          playerName: 'Reserva Barato',
          playerPosition: 'ZAG',
          playerAge: 21,
          fromClubId: null,
          fromClubName: 'Clube Pequeno',
          toClubId: bigAiId,
          toClubName: state.clubs[bigAiId].name,
          estimatedValue: 120_000,
          askingPrice: 120_000,
          agreedFee: 120_000,
          wageWeekly: 8_000,
          contractYears: 2,
          rationale: 'Composição',
          involvesUser: false,
        },
      ],
    };

    const next = advanceLivingUniverseRound(state, 1);
    const bigEvent = next.livingUniverse!.events.find((e) => e.id === 'lu_mkt_mv_big');
    const tinyEvent = next.livingUniverse!.events.find((e) => e.id === 'lu_mkt_mv_tiny');
    assert.ok(bigEvent, 'Major market move must generate living universe event');
    assert.equal(tinyEvent, undefined, 'Trivial move must not generate noise event');

    const newArticles = next.newsFeed.filter((a) => a.id.startsWith('lu_art_'));
    assert.ok(newArticles.length > 0 && newArticles.length <= 3, 'Press round cap must be respected');
    assert.ok(
      newArticles.some((a) => a.headline.includes('Estrela Cara')),
      'Major signing must receive press coverage',
    );
    assert.equal(
      newArticles.some((a) => a.headline.includes('Reserva Barato')),
      false,
      'Irrelevant signing must not spam the news feed',
    );
  });

  it('3. produces distinct editorial voices and divergent opinions across outlets for the same major fact', () => {
    const majorEvent: LivingUniverseEvent = {
      id: 'ev_crisis_test',
      season: 1,
      round: 8,
      clubId: 'flamengo',
      clubName: 'Flamengo',
      leagueId: 'br_a',
      leagueName: 'Brasileirão Série A',
      kind: 'crise_esportiva',
      severity: 4,
      isRumor: false,
      verified: true,
      headlineFact: 'Crise no Flamengo: pressão dispara na Brasileirão Série A',
      details: 'Com 10º lugar e 4 derrotas seguidas, o ambiente entrou em alerta.',
      historicalTag: 'sporting_crisis',
      consequences: [
        { target: 'pressao_tecnico', delta: 10, reason: 'Sequência negativa eleva pressão' },
      ],
    };

    const primary = choosePrimaryOutletForEvent(majorEvent);
    const secondary = chooseSecondaryDivergentOutlet(primary, majorEvent);
    assert.equal(primary, 'Arena 360');
    assert.equal(secondary, 'Gazeta do Gramado');

    const artA = composeArticleByOutlet(majorEvent, primary, false, 0);
    const artB = composeArticleByOutlet(majorEvent, secondary!, true, 1);

    assert.notEqual(artA.outlet, artB.outlet);
    assert.notEqual(artA.journalistId, artB.journalistId);
    assert.notEqual(artA.headline, artB.headline);
    assert.notEqual(artA.summary, artB.summary);
    assert.equal(artA.verificationStatus, 'fato_confirmado');
    assert.equal(artB.editorialKind, 'analise');
    assert.equal(artB.verificationStatus, 'analise');

    // Rumor must always be flagged as speculation, never confirmed fact
    const rumorEvent: LivingUniverseEvent = {
      ...majorEvent,
      id: 'ev_rumor_test',
      kind: 'especulacao_mercado',
      severity: 2,
      isRumor: true,
      verified: false,
      headlineFact: 'Flamengo teria sondado Atacante X',
      details: 'Possível monitoramento sem proposta oficial.',
    };
    const rumorArt = composeArticleByOutlet(rumorEvent, 'Portal Mercado FC', false, 0);
    assert.equal(rumorArt.editorialKind, 'especulacao');
    assert.equal(rumorArt.verificationStatus, 'especulacao');
    assert.equal(rumorArt.verifiedEventRef, undefined);
    assert.ok(rumorArt.headline.startsWith('Especulação:'));

    // Editorial scoring prioritizes major & user-relevant events
    const state = buildState();
    const userScore = scoreEventEditorialValue(majorEvent, state.clubs.flamengo, 'flamengo', 'br_a');
    const rumorScore = scoreEventEditorialValue(rumorEvent, state.clubs.flamengo, 'flamengo', 'br_a');
    assert.ok(userScore > rumorScore);
  });

  it('4. prevents duplicate events/articles on repeated tick and preserves user CEO & coach autonomy', () => {
    const state = buildState();
    const userClubId = state.userClubId;
    const originalUserCoach = structuredClone(state.owner.coach);
    const originalUserBudget = state.clubs[userClubId].transferBudget;

    // Push user club into crisis conditions (negative balance + deep losing streak)
    state.clubs[userClubId] = {
      ...state.clubs[userClubId],
      balance: -10_000_000,
      transferBudget: originalUserBudget,
    };

    const r1 = advanceLivingUniverseRound(state, 1);
    const r1Again = advanceLivingUniverseRound(r1, 1);

    assert.equal(r1Again, r1, 'Same round must be strictly idempotent');
    assert.deepEqual(
      r1.owner.coach,
      originalUserCoach,
      'Living universe must NEVER auto-fire or replace the user club coach',
    );
    assert.equal(
      r1.clubs[userClubId].transferBudget,
      originalUserBudget,
      'Living universe must NEVER override user CEO budget decisions',
    );

    // Article IDs in feed must be unique
    const ids = r1.newsFeed.map((a) => a.id);
    assert.equal(new Set(ids).size, ids.length, 'News feed must contain zero duplicate IDs');
  });

  it('5. applies autonomous AI coach dismissal & replacement coherently under extreme sporting crisis', () => {
    let state = buildState();
    const aiClubId = Object.keys(state.clubs).find(
      (id) => id !== state.userClubId && state.clubs[id].leagueId === 'br_a',
    )!;
    const oldCoachName = state.clubs[aiClubId].coach?.name;

    // Pre-seed extreme coach pressure & losing streak on AI club
    state.livingUniverse = {
      version: 1,
      clubStates: {
        [aiClubId]: {
          clubId: aiClubId,
          fanMood: 22,
          boardConfidence: 24,
          coachPressure: 84,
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
    };

    state = advanceLivingUniverseRound(state, 5);
    const sackEvent = state.livingUniverse!.events.find(
      (e) => e.clubId === aiClubId && e.kind === 'demissao_tecnico',
    );
    assert.ok(sackEvent, 'AI club under extreme pressure should change coach');
    assert.ok(state.clubs[aiClubId].coach?.name);
    assert.notEqual(
      state.clubs[aiClubId].coach?.name,
      oldCoachName,
      'Replacement coach must differ from dismissed coach',
    );
    assert.equal(sackEvent.historicalTag, 'coach_change');
    assert.ok(sackEvent.consequences.some((c) => c.target === 'troca_tecnico'));
  });

  it('6. persists cleanly across legacy save migration, season rollover archiving, and stays strictly deterministic', () => {
    const legacy = buildState();
    delete legacy.livingUniverse;
    const migratedLegacy = migrateParsedSave(legacy);
    assert.ok(migratedLegacy);
    assert.equal(migratedLegacy.livingUniverse, undefined);

    // Partial/corrupted livingUniverse object is normalized safely
    const partial = {
      ...migratedLegacy,
      livingUniverse: { processedEventIds: ['a', 'a', 42], events: [] },
    } as unknown as GameState;
    const normalized = migrateLivingUniverseState(partial);
    assert.equal(normalized.livingUniverse?.version, 1);
    assert.deepEqual(normalized.livingUniverse?.processedEventIds, ['a']);

    // Determinism across identical runs
    const runA = advanceLivingUniverseRound(buildState(99), 3);
    const runB = advanceLivingUniverseRound(buildState(99), 3);
    assert.deepEqual(runA.livingUniverse, runB.livingUniverse);
    assert.deepEqual(runA.newsFeed, runB.newsFeed);

    // Zero Math.random() calls in engine source
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src/engine/livingUniverseEngine.ts'),
      'utf8',
    );
    assert.equal(src.includes('Math.random('), false);

    // Season rollover archiving & bounded retention
    const rolled = finalizeLivingUniverseSeasonRollover(runA, 1, {
      championClubIds: ['flamengo'],
      promotedClubIds: [{ clubId: 'asa_arapiraca', fromLeagueId: 'br_d', toLeagueId: 'br_c' }],
      relegatedClubIds: [],
    });
    assert.equal(rolled.livingUniverse?.archivedSeasons.length, 1);
    assert.equal(rolled.livingUniverse?.archivedSeasons[0].season, 1);
    assert.ok(
      rolled.livingUniverse?.events.some((e) => e.kind === 'titulo_conquistado' && e.clubId === 'flamengo'),
    );
    assert.ok(
      rolled.livingUniverse?.events.some((e) => e.kind === 'acesso' && e.clubId === 'asa_arapiraca'),
    );

    const jsonRoundtrip = migrateParsedSave(JSON.parse(JSON.stringify(rolled)) as GameState);
    assert.ok(jsonRoundtrip);
    assert.deepEqual(jsonRoundtrip.livingUniverse, rolled.livingUniverse);
  });

  it('7. integrates smoothly across a full simulated season and rollover with bounded history', () => {
    let state = buildState(2026);
    const startMs = Date.now();
    for (let r = 1; r <= TOTAL_SEASON_ROUNDS; r++) {
      state = advanceRoundAndSimulateOthers(state);
    }
    const nextSeason = startNextSeason(state);
    const elapsedMs = Date.now() - startMs;

    assert.equal(nextSeason.season, 2);
    assert.ok(nextSeason.livingUniverse);
    assert.equal(Object.keys(nextSeason.livingUniverse.clubStates).length, 92);
    assert.ok(nextSeason.livingUniverse.events.length <= 160, 'Active events must stay bounded');
    assert.ok(nextSeason.livingUniverse.archivedSeasons.length >= 1);
    assert.ok(nextSeason.newsFeed.length <= 60, 'News feed must stay bounded');
    assert.ok(elapsedMs < 60_000, `Full season took too long: ${elapsedMs}ms`);
  });

  it('8. handles AI-to-AI and user compra/venda with dual-club history and proportional consequences', () => {
    const state = buildState();
    const userClubId = state.userClubId;
    const aiClubs = Object.keys(state.clubs).filter(
      (id) => id !== userClubId && state.clubs[id].reputation >= 76,
    );
    const aiBuyerId = aiClubs[0];
    const aiSellerId = aiClubs[1];

    const initialHappiness = state.town.happiness;
    state.autonomousMarket = {
      ...(state.autonomousMarket || {
        version: 1,
        incomingOffers: [],
        agentPitches: [],
        moves: [],
        clubStrategies: {},
        pendingReplacements: [],
        transferRequestedPlayerIds: [],
        clubOfferCooldowns: {},
        processedMarketEventIds: [],
        lastProcessedSeason: 0,
        lastProcessedRound: 0,
      }),
      moves: [
        // AI-to-AI transfer
        {
          id: 'mv_ai_pair',
          season: state.season,
          round: 2,
          windowId: 'janela_1',
          kind: 'compra',
          playerId: 'p_pair',
          playerName: 'Meia Clássico',
          playerPosition: 'MEI',
          playerAge: 25,
          fromClubId: aiSellerId,
          fromClubName: state.clubs[aiSellerId].name,
          toClubId: aiBuyerId,
          toClubName: state.clubs[aiBuyerId].name,
          estimatedValue: 8_000_000,
          askingPrice: 8_500_000,
          agreedFee: 8_000_000,
          wageWeekly: 80_000,
          contractYears: 3,
          rationale: 'Reforço de criação',
          involvesUser: false,
        },
        // User sells a player to an AI club
        {
          id: 'mv_user_sell',
          season: state.season,
          round: 2,
          windowId: 'janela_1',
          kind: 'compra',
          playerId: 'p_usell',
          playerName: 'Ídolo Negociado',
          playerPosition: 'ATA',
          playerAge: 23,
          fromClubId: userClubId,
          fromClubName: state.clubs[userClubId].name,
          toClubId: aiBuyerId,
          toClubName: state.clubs[aiBuyerId].name,
          estimatedValue: 13_000_000,
          askingPrice: 13_000_000,
          agreedFee: 13_000_000,
          wageWeekly: 110_000,
          contractYears: 4,
          rationale: 'Venda estratégica',
          involvesUser: true,
        },
      ],
    };

    const next = advanceLivingUniverseRound(state, 2);
    const events = next.livingUniverse!.events;
    const histories = next.livingUniverse!.clubHistories!;

    // AI-to-AI: buyer gets contratacao_relevante (+fanMood), seller gets venda_relevante (-fanMood)
    const aiBuyEv = events.find((e) => e.id === 'lu_mkt_mv_ai_pair');
    const aiSellEv = events.find((e) => e.id === 'lu_mkt_sell_mv_ai_pair');
    assert.ok(aiBuyEv && aiBuyEv.kind === 'contratacao_relevante' && aiBuyEv.clubId === aiBuyerId);
    assert.ok(aiSellEv && aiSellEv.kind === 'venda_relevante' && aiSellEv.clubId === aiSellerId);
    assert.ok(aiBuyEv.consequences.some((c) => c.target === 'humor_torcida' && Number(c.delta) > 0));
    assert.ok(aiSellEv.consequences.some((c) => c.target === 'humor_torcida' && Number(c.delta) < 0));

    // User sale: seller gets venda_relevante and user town happiness drops slightly (-1)
    const userSellEv = events.find((e) => e.id === 'lu_mkt_sell_mv_user_sell');
    assert.ok(userSellEv && userSellEv.kind === 'venda_relevante' && userSellEv.clubId === userClubId);
    assert.ok(userSellEv.consequences.some((c) => c.target === 'aprovacao_torcida_usuario' && Number(c.delta) === -1));
    assert.equal(next.town.happiness, initialHappiness - 1);

    // Both buyer and seller histories updated with no duplication
    assert.equal(histories[aiBuyerId].majorTransfers, 2);
    assert.equal(histories[aiSellerId].majorTransfers, 1);
    assert.equal(histories[userClubId].majorTransfers, 1);
  });

  it('9. classifies emprestimo, liberacao, renovacao, and promocao_base cleanly without confusing them with sales', () => {
    const state = buildState();
    const userClubId = state.userClubId;
    const otherId = Object.keys(state.clubs).find((id) => id !== userClubId)!;

    state.autonomousMarket = {
      ...(state.autonomousMarket || {
        version: 1,
        incomingOffers: [],
        agentPitches: [],
        moves: [],
        clubStrategies: {},
        pendingReplacements: [],
        transferRequestedPlayerIds: [],
        clubOfferCooldowns: {},
        processedMarketEventIds: [],
        lastProcessedSeason: 0,
        lastProcessedRound: 0,
      }),
      moves: [
        {
          id: 'mv_loan',
          season: state.season,
          round: 3,
          windowId: 'janela_1',
          kind: 'emprestimo',
          playerId: 'p_loan',
          playerName: 'Jovem Emprestado',
          playerPosition: 'VOL',
          playerAge: 20,
          fromClubId: otherId,
          fromClubName: state.clubs[otherId].name,
          toClubId: userClubId,
          toClubName: state.clubs[userClubId].name,
          estimatedValue: 3_000_000,
          askingPrice: 3_000_000,
          agreedFee: 300_000,
          wageWeekly: 25_000,
          contractYears: 1,
          rationale: 'Ganho de minutos',
          involvesUser: true,
        },
        {
          id: 'mv_rel',
          season: state.season,
          round: 3,
          windowId: 'janela_1',
          kind: 'liberacao',
          playerId: 'p_rel',
          playerName: 'Veterano Liberado',
          playerPosition: 'ZAG',
          playerAge: 34,
          fromClubId: userClubId,
          fromClubName: state.clubs[userClubId].name,
          toClubId: null,
          toClubName: 'Sem clube',
          estimatedValue: 800_000,
          askingPrice: 0,
          agreedFee: 0,
          wageWeekly: 35_000,
          contractYears: 0,
          rationale: 'Fim de ciclo',
          involvesUser: true,
        },
        {
          id: 'mv_ren',
          season: state.season,
          round: 3,
          windowId: 'janela_1',
          kind: 'renovacao',
          playerId: 'p_ren',
          playerName: 'Pilar Renovado',
          playerPosition: 'GOL',
          playerAge: 27,
          fromClubId: userClubId,
          fromClubName: state.clubs[userClubId].name,
          toClubId: userClubId,
          toClubName: state.clubs[userClubId].name,
          estimatedValue: 6_000_000,
          askingPrice: 0,
          agreedFee: 0,
          wageWeekly: 70_000,
          contractYears: 3,
          rationale: 'Continuidade',
          involvesUser: true,
        },
        {
          id: 'mv_ypr',
          season: state.season,
          round: 3,
          windowId: 'janela_1',
          kind: 'promocao_base',
          playerId: 'p_ypr',
          playerName: 'Joia da Base',
          playerPosition: 'ATA',
          playerAge: 18,
          fromClubId: userClubId,
          fromClubName: state.clubs[userClubId].name,
          toClubId: userClubId,
          toClubName: state.clubs[userClubId].name,
          estimatedValue: 2_500_000,
          askingPrice: 0,
          agreedFee: 0,
          wageWeekly: 12_000,
          contractYears: 4,
          rationale: 'Transição para o profissional',
          involvesUser: true,
        },
      ],
    };

    const next = advanceLivingUniverseRound(state, 3);
    const events = next.livingUniverse!.events;
    const histories = next.livingUniverse!.clubHistories!;

    assert.equal(events.find((e) => e.id === 'lu_mkt_mv_loan')?.historicalTag, 'loan_move');
    assert.equal(events.find((e) => e.id === 'lu_mkt_mv_rel')?.historicalTag, 'player_release');
    assert.equal(events.find((e) => e.id === 'lu_mkt_mv_ren')?.historicalTag, 'contract_renewal');
    const youthEv = events.find((e) => e.id === 'lu_mkt_mv_ypr');
    assert.equal(youthEv?.kind, 'revelacao_base');
    assert.equal(youthEv?.historicalTag, 'youth_promotion');

    // None of these should be miscounted as permanent transfer sales/purchases
    assert.equal(histories[userClubId].majorTransfers, 0);
    // Lender club receives historical loan_out milestone
    assert.ok(
      histories[otherId].milestones.some((m) => m.historicalTag === 'loan_out'),
      'Lender club should record loan_out milestone in its history',
    );
  });

  it('10. deduplicates primary market news published by autonomousMarketEngine while preserving complementary divergent analysis', () => {
    const state = buildState();
    const aiClubs = Object.keys(state.clubs).filter(
      (id) => id !== state.userClubId && state.clubs[id].reputation >= 78,
    );
    const buyerId = aiClubs[0];
    const sellerId = aiClubs[1];
    const moveId = `mv_ai_${state.season}_4_p_dup_${buyerId}`;

    state.autonomousMarket = {
      ...(state.autonomousMarket || {
        version: 1,
        incomingOffers: [],
        agentPitches: [],
        moves: [],
        clubStrategies: {},
        pendingReplacements: [],
        transferRequestedPlayerIds: [],
        clubOfferCooldowns: {},
        processedMarketEventIds: [],
        lastProcessedSeason: 0,
        lastProcessedRound: 0,
      }),
      moves: [
        {
          id: moveId,
          season: state.season,
          round: 4,
          windowId: 'janela_1',
          kind: 'compra',
          playerId: 'p_dup',
          playerName: 'Astro Disputado',
          playerPosition: 'ATA',
          playerAge: 24,
          fromClubId: sellerId,
          fromClubName: state.clubs[sellerId].name,
          toClubId: buyerId,
          toClubName: state.clubs[buyerId].name,
          estimatedValue: 10_000_000,
          askingPrice: 10_000_000,
          agreedFee: 10_000_000,
          wageWeekly: 100_000,
          contractYears: 4,
          rationale: 'Reforço de impacto',
          involvesUser: false,
        },
      ],
    };

    // Simulate autonomousMarketEngine having already published the primary Portal Mercado FC news
    state.newsFeed = [
      {
        id: `news_mkt_${moveId}`,
        season: state.season,
        round: 4,
        dayLabel: 'T1 · Sem. 4 · Ter',
        category: 'mercado',
        outlet: 'Portal Mercado FC',
        headline: `Mercado fechado: ${state.clubs[buyerId].shortName} contrata Astro Disputado`,
        summary: 'Operação concluída.',
        relatedClubId: buyerId,
        relatedPlayerId: 'p_dup',
        verifiedEventRef: moveId,
      },
      ...state.newsFeed,
    ];

    const next = advanceLivingUniverseRound(state, 4);
    const articlesForPlayer = next.newsFeed.filter((a) => a.relatedPlayerId === 'p_dup');

    // Only ONE Portal Mercado FC primary article (no duplicate), PLUS one complementary Diário da Bola BR analysis
    const portalPrimary = articlesForPlayer.filter((a) => a.outlet === 'Portal Mercado FC');
    const secondaryAnalysis = articlesForPlayer.filter((a) => a.outlet === 'Diário da Bola BR');
    assert.equal(portalPrimary.length, 1, 'Must NOT duplicate primary Portal Mercado FC article');
    assert.equal(secondaryAnalysis.length, 1, 'Must preserve complementary divergent outlet analysis');
    assert.equal(secondaryAnalysis[0].editorialKind, 'analise');
  });

  it('11. Immutability (Item A): round advance and season rollover never mutate previous ClubLivingState or nested state', () => {
    const base = buildState(2026);
    const r1 = advanceLivingUniverseRound(base, 1);
    const beforeR2Snapshot = JSON.stringify(r1.livingUniverse);
    const prevClubStateRef = r1.livingUniverse!.clubStates[r1.userClubId];

    const r2 = advanceLivingUniverseRound(r1, 2);
    assert.equal(
      JSON.stringify(r1.livingUniverse),
      beforeR2Snapshot,
      'Previous livingUniverse must remain completely untouched after round advance',
    );
    assert.notEqual(
      r2.livingUniverse!.clubStates[r1.userClubId],
      prevClubStateRef,
      'ClubLivingState entries must be new objects on update',
    );

    const beforeRolloverSnapshot = JSON.stringify(r2.livingUniverse);
    const prevRolloverClubRef = r2.livingUniverse!.clubStates[r2.userClubId];
    const afterRollover = finalizeLivingUniverseSeasonRollover(r2, r2.season, {
      championClubIds: [r2.userClubId],
    });
    assert.equal(
      JSON.stringify(r2.livingUniverse),
      beforeRolloverSnapshot,
      'Previous livingUniverse must remain completely untouched after season rollover',
    );
    assert.notEqual(
      afterRollover.livingUniverse!.clubStates[r2.userClubId],
      prevRolloverClubRef,
      'ClubLivingState entries must be new objects on rollover',
    );
  });

  it('12. Market deduplication (Item B): generic speculation never suppresses confirmed transfer, and seller coverage is preserved', () => {
    const state = buildState(2026);
    const aiClubs = Object.keys(state.clubs).filter(
      (id) => id !== state.userClubId && state.clubs[id].leagueId === 'br_a',
    );
    const buyerId = aiClubs[0];
    const sellerId = aiClubs[1];
    const moveId = `mv_ai_${state.season}_5_p_rumor_deal_${buyerId}`;

    state.autonomousMarket = {
      ...(state.autonomousMarket || {
        version: 1,
        incomingOffers: [],
        agentPitches: [],
        moves: [],
        clubStrategies: {},
        pendingReplacements: [],
        transferRequestedPlayerIds: [],
        clubOfferCooldowns: {},
        processedMarketEventIds: [],
        lastProcessedSeason: 0,
        lastProcessedRound: 0,
      }),
      moves: [
        {
          id: moveId,
          season: state.season,
          round: 5,
          windowId: 'janela_1',
          kind: 'compra',
          playerId: 'p_rumor_deal',
          playerName: 'Meia Cobizado',
          playerPosition: 'MEI',
          playerAge: 23,
          fromClubId: sellerId,
          fromClubName: state.clubs[sellerId].name,
          toClubId: buyerId,
          toClubName: state.clubs[buyerId].name,
          estimatedValue: 8_000_000,
          askingPrice: 8_000_000,
          agreedFee: 8_000_000,
          wageWeekly: 85_000,
          contractYears: 4,
          rationale: 'Reforço de criação',
          involvesUser: false,
        },
      ],
    };

    // Generic speculation article with news_mkt_ prefix mentioning the same player (NO verifiedEventRef)
    state.newsFeed = [
      {
        id: `news_mkt_s${state.season}_r5`,
        season: state.season,
        round: 5,
        dayLabel: 'T1 · Sem. 5 · Ter',
        category: 'mercado',
        outlet: 'Portal Mercado FC',
        editorialKind: 'especulacao',
        verificationStatus: 'especulacao',
        headline: 'Mercado da Bola: Meia Cobizado desperta interesse',
        summary: 'Sondagem sem proposta oficial.',
        relatedPlayerId: 'p_rumor_deal',
      },
      ...state.newsFeed,
    ];

    const next = advanceLivingUniverseRound(state, 5);
    const confirmedArticles = next.newsFeed.filter(
      (a) => a.relatedPlayerId === 'p_rumor_deal' && a.verifiedEventRef === moveId,
    );
    assert.ok(
      confirmedArticles.length >= 1,
      'Generic speculation must NOT suppress the confirmed transfer article',
    );
    assert.ok(
      confirmedArticles.some((a) => a.outlet === 'Portal Mercado FC'),
      'Primary market outlet must still publish confirmed deal despite prior speculation',
    );

    // Now test buyer article present: buyer primary deduplicated, but seller coverage still allowed
    const stateWithBuyer = buildState(2026);
    stateWithBuyer.autonomousMarket = structuredClone(state.autonomousMarket);
    stateWithBuyer.newsFeed = [
      {
        id: `news_mkt_${moveId}`,
        season: stateWithBuyer.season,
        round: 5,
        dayLabel: 'T1 · Sem. 5 · Ter',
        category: 'mercado',
        outlet: 'Portal Mercado FC',
        headline: `Mercado fechado: ${stateWithBuyer.clubs[buyerId].shortName} contrata Meia Cobizado`,
        summary: 'Operação concluída pelo comprador.',
        relatedClubId: buyerId,
        relatedPlayerId: 'p_rumor_deal',
        verifiedEventRef: moveId,
      },
      ...stateWithBuyer.newsFeed,
    ];

    const nextBuyerSeller = advanceLivingUniverseRound(stateWithBuyer, 5);
    const buyerPrimary = nextBuyerSeller.newsFeed.filter(
      (a) =>
        a.relatedPlayerId === 'p_rumor_deal' &&
        a.outlet === 'Portal Mercado FC' &&
        a.relatedClubId === buyerId,
    );
    assert.equal(buyerPrimary.length, 1, 'Buyer primary article must not be duplicated');

    const sellerCoverage = nextBuyerSeller.newsFeed.filter(
      (a) =>
        a.relatedPlayerId === 'p_rumor_deal' &&
        a.relatedClubId === sellerId &&
        a.verifiedEventRef === moveId,
    );
    assert.ok(
      sellerCoverage.length >= 1,
      'Seller coverage must still be generated and linked to the same verifiedEventRef when buyer primary exists',
    );
    assert.ok(
      sellerCoverage.some((a) => a.outlet === 'Folha Regional'),
      'Seller coverage should be published by Folha Regional when Portal Mercado FC already covered the buyer',
    );
  });

  it('13. Rollover idempotency (Item G): running finalizeLivingUniverseSeasonRollover twice produces identical state', () => {
    const base = advanceLivingUniverseRound(buildState(2026), 1);
    const summary = {
      championClubIds: [base.userClubId],
      relegatedClubIds: [
        {
          clubId: Object.keys(base.clubs).find((id) => id !== base.userClubId)!,
          fromLeagueId: 'br_a',
          toLeagueId: 'br_b',
        },
      ],
    };

    const once = finalizeLivingUniverseSeasonRollover(base, base.season, summary);
    const onceSnapshot = JSON.stringify(once.livingUniverse);
    const onceFeedLen = once.newsFeed.length;

    const twice = finalizeLivingUniverseSeasonRollover(once, base.season, summary);
    assert.equal(twice, once, 'Second rollover for the same finishedSeason must be a strict no-op');
    assert.equal(JSON.stringify(twice.livingUniverse), onceSnapshot);
    assert.equal(twice.newsFeed.length, onceFeedLen);
    assert.ok(once.livingUniverse?.finalizedSeasons?.includes(base.season));
  });
});
