import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState, advanceRoundAndSimulateOthers } from './seasonEngine';
import {
  AUTONOMOUS_MARKET_VERSION,
  TRANSFER_WINDOWS,
  advanceAutonomousMarketRound,
  advanceAutonomousMarketSeason,
  canExecuteMarketOperation,
  computeMarketValuation,
  countPendingMarketDecisions,
  evaluateClubMarketStrategy,
  evaluatePlayerTransferWillingness,
  getTransferWindowStatus,
  migrateAutonomousMarketState,
  respondToIncomingOffer,
  respondToMarketAgentPitch,
} from './autonomousMarketEngine';
import { validateNegotiationEligibility } from './negotiationEngine';
import { executeLoanAgreement, getDefaultLoanOfferTerms } from './loanEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';
import { MIN_PROFESSIONAL_SQUAD_SIZE } from './squadMinimumRule';
import type { GameState, IncomingTransferOffer, MarketAgentPitch } from '../types/game';

function createFixtureState(seed = 42026): GameState {
  return createNewGameState('flamengo', undefined, { worldSeed: seed });
}

function withExtraDepthPlayer(state: GameState, clubId: string, id: string): GameState {
  const template = Object.values(state.players).find(
    (p) => p.clubId === clubId && isSeniorSquadPlayer(p) && p.position !== 'GOL',
  )!;
  return {
    ...state,
    players: {
      ...state.players,
      [id]: {
        ...template,
        id,
        name: 'Reserva Extra',
        clubId,
        activeLoan: null,
        activeInjury: null,
        overall: Math.max(50, template.overall - 8),
      },
    },
  };
}

describe('Autonomous Transfer Market — Windows & Calendar Rules', () => {
  it('defines two seasonal windows aligned with the 32-round calendar (S1-S6 and S16-S21)', () => {
    assert.equal(TRANSFER_WINDOWS.length, 2);
    assert.equal(TRANSFER_WINDOWS[0].startRound, 1);
    assert.equal(TRANSFER_WINDOWS[0].endRound, 6);
    assert.equal(TRANSFER_WINDOWS[1].startRound, 16);
    assert.equal(TRANSFER_WINDOWS[1].endRound, 21);

    const w1 = getTransferWindowStatus(1, 32);
    assert.equal(w1.isOpen, true);
    assert.equal(w1.activeWindow?.id, 'janela_1');
    assert.equal(w1.roundsRemaining, 5);

    const closedMid = getTransferWindowStatus(10, 32);
    assert.equal(closedMid.isOpen, false);
    assert.equal(closedMid.nextWindow?.id, 'janela_2');
    assert.equal(closedMid.roundsUntilNext, 6);
    assert.equal(closedMid.allowFreeAgents, true);
    assert.equal(closedMid.allowRenewals, true);

    const w2 = getTransferWindowStatus(18, 32);
    assert.equal(w2.isOpen, true);
    assert.equal(w2.activeWindow?.id, 'janela_2');

    const closedLate = getTransferWindowStatus(25, 32);
    assert.equal(closedLate.isOpen, false);
    assert.equal(closedLate.allowFreeAgents, true);
  });

  it('blocks inter-club transfers and loans outside windows while permitting free agents and renewals', () => {
    const base = createFixtureState();
    const closedState: GameState = { ...base, currentRound: 10 };

    assert.equal(canExecuteMarketOperation(closedState, 'transfer').allowed, false);
    assert.equal(canExecuteMarketOperation(closedState, 'loan').allowed, false);
    assert.equal(canExecuteMarketOperation(closedState, 'free_agent').allowed, true);
    assert.equal(canExecuteMarketOperation(closedState, 'renewal').allowed, true);

    // Negotiation eligibility blocks contracted rival player outside window
    const rivalPlayer = Object.values(closedState.players).find(
      (p) =>
        isSeniorSquadPlayer(p) &&
        p.clubId !== null &&
        p.clubId !== closedState.userClubId &&
        !p.activeLoan,
    )!;
    const rivalCheck = validateNegotiationEligibility(closedState, rivalPlayer.id);
    assert.equal(rivalCheck.ok, false);
    assert.match(rivalCheck.reason || '', /Janela/i);

    // Negotiation eligibility still allows free agents outside window
    const freeAgent = Object.values(closedState.players).find(
      (p) => isSeniorSquadPlayer(p) && p.clubId === null,
    )!;
    const faCheck = validateNegotiationEligibility(closedState, freeAgent.id);
    assert.equal(faCheck.ok, true);

    // Loan execution also enforces open window
    const loanTerms = getDefaultLoanOfferTerms(closedState, rivalPlayer, 'in');
    const loanRes = executeLoanAgreement({
      state: closedState,
      playerId: rivalPlayer.id,
      targetClubId: closedState.userClubId,
      terms: loanTerms,
    });
    assert.equal(loanRes.ok, false);
    assert.match(loanRes.message, /Janela/i);
  });
});

describe('Autonomous Transfer Market — Valuation & Club Strategies', () => {
  it('differentiates estimatedValue vs askingPrice with financial distress, contract length, and youth potential', () => {
    const state = createFixtureState();
    const club = state.clubs['flamengo'];
    const basePlayer = Object.values(state.players).find(
      (p) =>
        isSeniorSquadPlayer(p) &&
        p.clubId === club.id &&
        p.age >= 24 &&
        p.age <= 27 &&
        !p.isTransferListed,
    )!;

    // Healthy club with long contract
    const healthyState: GameState = {
      ...state,
      clubs: {
        ...state.clubs,
        [club.id]: { ...club, balance: 60_000_000, transferBudget: 35_000_000 },
      },
      players: {
        ...state.players,
        [basePlayer.id]: {
          ...basePlayer,
          contractYears: 4,
          transferRequested: false,
          isTransferListed: false,
        },
      },
    };
    const healthyVal = computeMarketValuation(healthyState, healthyState.players[basePlayer.id]);

    // Same player in a financially distressed club with 1 year left
    const distressedState: GameState = {
      ...state,
      clubs: {
        ...state.clubs,
        [club.id]: { ...club, balance: 500_000, transferBudget: 100_000 },
      },
      players: {
        ...state.players,
        [basePlayer.id]: { ...basePlayer, contractYears: 1, transferRequested: true },
      },
    };
    const distressedVal = computeMarketValuation(
      distressedState,
      distressedState.players[basePlayer.id],
    );

    assert.ok(healthyVal.estimatedValue > 0);
    assert.ok(distressedVal.distressDiscountPct >= 12);
    assert.ok(
      distressedVal.askingPrice < healthyVal.askingPrice,
      `Distressed asking (${distressedVal.askingPrice}) should be lower than healthy (${healthyVal.askingPrice})`,
    );

    // Free agent has askingPrice 0 while still having positive estimatedValue
    const fa = Object.values(state.players).find(
      (p) => isSeniorSquadPlayer(p) && p.clubId === null,
    )!;
    const faVal = computeMarketValuation(state, fa);
    assert.equal(faVal.askingPrice, 0);
    assert.ok(faVal.estimatedValue > 0);
  });

  it('produces distinct strategies and strict spending guardrails for big vs distressed clubs', () => {
    const state = createFixtureState();
    const clubs = Object.values(state.clubs);
    const bigClub = state.clubs['flamengo'];
    const smallClub = clubs.reduce((a, b) => (a.reputation < b.reputation ? a : b));

    const richState: GameState = {
      ...state,
      clubs: {
        ...state.clubs,
        [bigClub.id]: {
          ...bigClub,
          reputation: 86,
          balance: 85_000_000,
          transferBudget: 40_000_000,
          tvRightsWeekly: Math.max(bigClub.tvRightsWeekly, 3_800_000),
          sponsorWeekly: Math.max(bigClub.sponsorWeekly, 2_800_000),
        },
        [smallClub.id]: {
          ...smallClub,
          reputation: 60,
          balance: 120_000,
          transferBudget: 80_000,
        },
      },
    };

    const bigStrategy = evaluateClubMarketStrategy(richState, bigClub.id)!;
    const smallStrategy = evaluateClubMarketStrategy(richState, smallClub.id)!;

    assert.equal(bigStrategy.financialHealth, 'solida');
    assert.equal(bigStrategy.policy, 'estrelas_prontas');
    assert.ok(bigStrategy.maxSingleFee > 5_000_000);

    assert.equal(smallStrategy.financialHealth, 'critica');
    assert.equal(smallStrategy.policy, 'base_e_livres');
    assert.equal(smallStrategy.maxSingleFee, 0);
    assert.equal(smallStrategy.preferYouthPromotion, true);
  });
});

describe('Autonomous Transfer Market — Player Willingness & Refusals', () => {
  it('allows loyal/happy players to refuse a downgrade even when club accepts an incoming offer', () => {
    const state = withExtraDepthPlayer(createFixtureState(), 'flamengo', 'mkt_refusal_extra_33');
    const userClub = state.clubs[state.userClubId];
    const smallerClub = Object.values(state.clubs).find(
      (c) => c.id !== userClub.id && c.reputation <= userClub.reputation - 10,
    )!;
    const starStarterId = userClub.tactics.starterIds[0];
    const starPlayer = state.players[starStarterId];

    const customState: GameState = {
      ...state,
      players: {
        ...state.players,
        [starPlayer.id]: {
          ...starPlayer,
          morale: 92,
          transferRequested: false,
          isTransferListed: false,
          personality: {
            ...starPlayer.personality,
            loyalty: 90,
            ambition: 85,
          },
        },
      },
    };

    const evalRes = evaluatePlayerTransferWillingness({
      state: customState,
      player: customState.players[starPlayer.id],
      destinationClub: smallerClub,
      offeredWage: Math.round(starPlayer.wage * 0.95),
      contractYears: 3,
      expectedStarter: false,
    });
    assert.equal(evalRes.willing, false);

    // Inject an incoming offer from the smaller club and accept it as manager -> player refuses!
    const offer: IncomingTransferOffer = {
      id: 'test_refusal_offer',
      kind: 'transferencia',
      playerId: starPlayer.id,
      playerName: starPlayer.name,
      playerPosition: starPlayer.position,
      buyingClubId: smallerClub.id,
      buyingClubName: smallerClub.name,
      buyingClubShortName: smallerClub.shortName,
      season: 1,
      round: 1,
      expiresRound: 3,
      status: 'pendente',
      rationale: 'Busca liderança técnica para o elenco.',
      upfrontFee: Math.min(smallerClub.balance * 0.5, starPlayer.marketValue),
      installmentsTotal: 0,
      installmentSeasons: 1,
      performanceAddOns: 0,
      sellOnPct: 0,
      offeredWage: Math.round(starPlayer.wage * 0.95),
      contractYears: 3,
      counterCount: 0,
      maxTotalValue: starPlayer.marketValue,
    };

    const withOffer: GameState = {
      ...customState,
      autonomousMarket: {
        ...customState.autonomousMarket!,
        incomingOffers: [offer],
      },
    };

    const res = respondToIncomingOffer(withOffer, offer.id, 'accept');
    assert.equal(res.ok, false);
    assert.equal(res.state.players[starPlayer.id].clubId, userClub.id);
    const updatedOffer = res.state.autonomousMarket!.incomingOffers.find((o) => o.id === offer.id)!;
    assert.equal(updatedOffer.status, 'recusada_jogador');
  });

  it('completes an accepted incoming offer with installments, sell-on clause, and consistent finances/squads', () => {
    const state = withExtraDepthPlayer(createFixtureState(), 'flamengo', 'mkt_accept_extra_33');
    const userClub = state.clubs[state.userClubId];
    const richBuyer = Object.values(state.clubs).find(
      (c) => c.id !== userClub.id && c.reputation >= userClub.reputation - 4,
    )!;
    // Choose a reserve player who wants to leave
    const reservePlayer = Object.values(state.players).find(
      (p) =>
        isSeniorSquadPlayer(p) &&
        p.clubId === userClub.id &&
        !userClub.tactics.starterIds.includes(p.id) &&
        !p.activeLoan &&
        p.position !== 'GOL',
    )!;

    const prepared: GameState = {
      ...state,
      clubs: {
        ...state.clubs,
        [richBuyer.id]: {
          ...richBuyer,
          reputation: Math.max(85, richBuyer.reputation),
          balance: 60_000_000,
          transferBudget: 30_000_000,
        },
      },
      players: {
        ...state.players,
        [reservePlayer.id]: {
          ...reservePlayer,
          morale: 42,
          transferRequested: true,
        },
      },
    };

    const offer: IncomingTransferOffer = {
      id: 'test_accept_offer',
      kind: 'transferencia',
      playerId: reservePlayer.id,
      playerName: reservePlayer.name,
      playerPosition: reservePlayer.position,
      buyingClubId: richBuyer.id,
      buyingClubName: richBuyer.name,
      buyingClubShortName: richBuyer.shortName,
      season: 1,
      round: 1,
      expiresRound: 3,
      status: 'pendente',
      rationale: 'Reforço direto para rotação de elenco.',
      upfrontFee: 4_000_000,
      installmentsTotal: 2_000_000,
      installmentSeasons: 2,
      performanceAddOns: 0,
      sellOnPct: 10,
      offeredWage: Math.round(reservePlayer.wage * 1.45),
      contractYears: 4,
      counterCount: 0,
      maxTotalValue: 7_500_000,
    };

    const withOffer: GameState = {
      ...prepared,
      autonomousMarket: {
        ...prepared.autonomousMarket!,
        incomingOffers: [offer],
      },
    };

    // First test counter-offer negotiation
    const counterRes = respondToIncomingOffer(withOffer, offer.id, 'counter', {
      upfrontFee: 4_500_000,
      installmentsTotal: 2_000_000,
      sellOnPct: 15,
    });
    assert.equal(counterRes.ok, true);
    const countered = counterRes.state.autonomousMarket!.incomingOffers.find(
      (o) => o.id === offer.id,
    )!;
    assert.equal(countered.status, 'contraproposta');
    assert.equal(countered.upfrontFee, 4_500_000);
    assert.equal(countered.sellOnPct, 15);

    const prevUserBalance = counterRes.state.clubs[userClub.id].balance;
    const prevBuyerBalance = counterRes.state.clubs[richBuyer.id].balance;

    // Now accept the agreed counter-offer
    const acceptRes = respondToIncomingOffer(counterRes.state, offer.id, 'accept');
    assert.equal(acceptRes.ok, true, acceptRes.message);
    assert.equal(acceptRes.state.players[reservePlayer.id].clubId, richBuyer.id);
    assert.equal(acceptRes.state.players[reservePlayer.id].transferRequested, false);
    assert.ok(acceptRes.state.clubs[userClub.id].balance > prevUserBalance);
    assert.ok(acceptRes.state.clubs[richBuyer.id].balance < prevBuyerBalance);

    // Installment schedule and sell-on clause recorded
    assert.ok(
      acceptRes.state.negotiations!.installments.some(
        (i) =>
          i.playerId === reservePlayer.id &&
          i.toClubId === userClub.id &&
          i.remainingAmount === 2_000_000,
      ),
    );
    assert.ok(
      acceptRes.state.negotiations!.sellOnClauses.some(
        (c) =>
          c.playerId === reservePlayer.id &&
          c.beneficiaryClubId === userClub.id &&
          c.percentage === 15 &&
          c.active,
      ),
    );
    assert.ok(
      acceptRes.state.autonomousMarket!.moves.some(
        (m) => m.playerId === reservePlayer.id && m.toClubId === richBuyer.id,
      ),
    );
  });

  it('handles proactive agent pitches and updates agent relations cleanly', () => {
    const state = createFixtureState();
    const targetPlayer = Object.values(state.players).find(
      (p) => isSeniorSquadPlayer(p) && p.clubId !== null && p.clubId !== state.userClubId,
    )!;
    const targetClub = state.clubs[targetPlayer.clubId!];
    const pitch: MarketAgentPitch = {
      id: 'pitch_test_1',
      agentId: 'agent_test_1',
      agentName: 'Carlos Mendes',
      agencyName: 'Mendes Sports',
      kind: 'apresentar_atleta',
      playerId: targetPlayer.id,
      playerName: targetPlayer.name,
      playerPosition: targetPlayer.position,
      playerAge: targetPlayer.age,
      currentClubName: targetClub.name,
      estimatedValue: targetPlayer.marketValue,
      askingPrice: targetPlayer.marketValue,
      headline: `${targetPlayer.name} oferecido por Carlos Mendes`,
      summary: 'Empresário sinaliza facilidade na negociação nesta janela.',
      suggestedActionLabel: 'Abrir Negociação',
      season: 1,
      round: 1,
      expiresRound: 3,
      status: 'pendente',
    };

    const withPitch: GameState = {
      ...state,
      autonomousMarket: {
        ...state.autonomousMarket!,
        agentPitches: [pitch],
      },
    };
    assert.ok(countPendingMarketDecisions(withPitch) >= 1);

    const res = respondToMarketAgentPitch(withPitch, pitch.id, 'accept');
    assert.equal(res.ok, true);
    assert.equal(res.openNegotiationPlayerId, targetPlayer.id);
    assert.equal(
      res.state.autonomousMarket!.agentPitches.find((p) => p.id === pitch.id)!.status,
      'aceita',
    );
    assert.ok(res.state.negotiations!.agentRelations['agent_test_1']);
  });
});

describe('Autonomous Transfer Market — Multi-Round World Autonomy & Invariants', () => {
  it('evolves autonomously across Window 1 and Closed Window without user intervention', () => {
    let state = createFixtureState(777);

    // Advance 8 rounds through Window 1 (S1-S6) and into closed window (S7-S8)
    for (let r = 0; r < 8; r++) {
      state = advanceRoundAndSimulateOthers(state);
    }

    const market = state.autonomousMarket!;
    assert.ok(market, 'autonomousMarket must exist');
    assert.ok(
      market.moves.length >= 4,
      `Expected multiple autonomous world moves across 8 rounds, got ${market.moves.length}`,
    );

    // Verify window close notification was emitted when exiting Janela 1
    assert.ok(
      state.newsFeed.some((n) => n.id.includes('news_mkt_win_close_s1_janela_1')),
      'Window 1 close news should be emitted',
    );

    // Verify moves during closed rounds (round > 6) are ONLY free-agent/renewal/release/youth_promotion (no inter-club transfers/loans!)
    const closedRoundMoves = market.moves.filter((m) => m.round > 6 && m.round < 16);
    for (const mv of closedRoundMoves) {
      assert.ok(
        mv.kind !== 'compra' && mv.kind !== 'emprestimo',
        `Inter-club move ${mv.kind} should NOT occur on closed round ${mv.round}`,
      );
    }

    // Verify all AI clubs respected squad safety & no player belongs to 2 clubs
    const playerClubCounts = new Map<string, number>();
    for (const club of Object.values(state.clubs)) {
      const uniqueStarters = new Set(club.tactics.starterIds);
      assert.equal(
        uniqueStarters.size,
        club.tactics.starterIds.length,
        `Club ${club.id} has duplicate starterIds`,
      );
      for (const sid of club.tactics.starterIds) {
        const p = state.players[sid];
        assert.ok(p, `Starter ${sid} must exist`);
        assert.equal(p.clubId, club.id, `Starter ${p.name} in ${club.id} must belong to ${club.id}`);
        playerClubCounts.set(sid, (playerClubCounts.get(sid) || 0) + 1);
      }
      if (club.id !== state.userClubId) {
        const seniors = Object.values(state.players).filter(
          (p) => p.clubId === club.id && isSeniorSquadPlayer(p),
        );
        assert.ok(
          seniors.length >= MIN_PROFESSIONAL_SQUAD_SIZE,
          `AI club ${club.shortName} dropped below safe squad floor (${seniors.length})`,
        );
      }
    }

    for (const [pid, count] of playerClubCounts.entries()) {
      assert.equal(count, 1, `Player ${pid} appears in starters of ${count} clubs!`);
    }

    // Verify no duplicate news IDs
    const newsIds = state.newsFeed.map((n) => n.id);
    assert.equal(new Set(newsIds).size, newsIds.length, 'News feed must not contain duplicate IDs');
  });

  it('migrates legacy saves cleanly and advances season state without losing history', () => {
    const state = createFixtureState();
    const legacy = { ...state };
    delete (legacy as Partial<GameState>).autonomousMarket;

    const migrated = migrateAutonomousMarketState(legacy);
    assert.ok(migrated.autonomousMarket);
    assert.equal(migrated.autonomousMarket!.version, AUTONOMOUS_MARKET_VERSION);
    assert.ok(Object.keys(migrated.autonomousMarket!.clubStrategies).length > 0);

    // Idempotent second call
    const migratedAgain = migrateAutonomousMarketState(migrated);
    assert.equal(migratedAgain, migrated);

    // Advance round directly then season transition
    const afterRound = advanceAutonomousMarketRound(migrated, 1);
    const nextSeason = advanceAutonomousMarketSeason(afterRound, 1, 2);
    assert.equal(nextSeason.autonomousMarket!.lastProcessedSeason, 2);
    assert.ok(
      nextSeason.newsFeed.some((n) => n.id === 'news_mkt_win_open_s2_janela_1'),
      'Season 2 Window 1 opening news should be emitted',
    );
  });
});
