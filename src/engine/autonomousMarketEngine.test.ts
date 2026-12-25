import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState, advanceRoundAndSimulateOthers } from './seasonEngine';
import {
  AUTONOMOUS_MARKET_VERSION,
  TRANSFER_WINDOWS,
  advanceAutonomousMarketRound,
  advanceAutonomousMarketSeason,
  canExecuteMarketOperation,
  classifyAcquisitionObjective,
  computeMarketValuation,
  countPendingMarketDecisions,
  evaluateClubMarketStrategy,
  evaluateClubPlayerPerception,
  evaluatePlayerTransferWillingness,
  getTransferWindowStatus,
  migrateAutonomousMarketState,
  respondToIncomingOffer,
  respondToMarketAgentPitch,
  runSeasonalAutonomousMarketCycle,
  type AutonomousMarketDiagnostics,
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

describe('Autonomous Transfer Market — Etapa A.2 Matchmaking, Loans & Diagnostics', () => {
  it('emits in-memory diagnostics with all seven rejection keys without persisting them in GameState', () => {
    const state = createFixtureState(7711);
    let captured: AutonomousMarketDiagnostics | null = null;
    const aiClubCount = Object.keys(state.clubs).filter((cid) => cid !== state.userClubId).length;

    const after = advanceAutonomousMarketRound(state, 1, {
      clubsPerPass: aiClubCount,
      maxAiTransfers: 6,
      maxAiLoans: 4,
      maxFreeSignings: 2,
      onDiagnostics: (diag) => {
        captured = diag;
      },
    });

    assert.ok(captured, 'onDiagnostics callback should be called during open window');
    const d = captured!;
    for (const key of [
      'sportingMismatch',
      'priceOrBudget',
      'playerUnavailable',
      'ownerRefusal',
      'playerRefusal',
      'squadOrGoalkeeperConstraint',
      'wageConditions',
      'transfersExecuted',
      'loansExecuted',
    ] as const) {
      assert.equal(typeof d[key], 'number', `Diagnostic key ${key} must be a number`);
      assert.ok(d[key] >= 0, `Diagnostic key ${key} must be non-negative`);
    }
    assert.equal(
      'diagnostics' in (after.autonomousMarket as unknown as Record<string, unknown>),
      false,
      'Diagnostics must stay in memory and never be persisted in GameState',
    );
  });

  it('prevents redundant moves in the same sector while allowing distinct-sector operations and preserving 92 clubs', () => {
    const state = createFixtureState(9901);
    const aiClubCount = Object.keys(state.clubs).filter((cid) => cid !== state.userClubId).length;
    let captured: AutonomousMarketDiagnostics | null = null;

    const after = advanceAutonomousMarketRound(state, 1, {
      clubsPerPass: aiClubCount,
      maxAiTransfers: 10,
      maxAiLoans: 6,
      maxFreeSignings: 2,
      onDiagnostics: (diag) => {
        captured = diag;
      },
    });

    assert.ok(captured);
    const newMoves = after.autonomousMarket!.moves.filter(
      (m) => m.season === after.season && m.round === after.currentRound && !m.involvesUser && m.kind !== 'livre',
    );
    const sectorsByClub = new Map<string, Set<string>>();
    for (const mv of newMoves) {
      if (!mv.toClubId) continue;
      const set = sectorsByClub.get(mv.toClubId) ?? new Set<string>();
      const sector =
        mv.playerPosition === 'GOL'
          ? 'GOL'
          : mv.playerPosition === 'ZAG'
            ? 'ZAG'
            : mv.playerPosition === 'LD' || mv.playerPosition === 'LE'
              ? 'LAT'
              : mv.playerPosition === 'VOL' || mv.playerPosition === 'MC' || mv.playerPosition === 'MEI'
                ? 'MEIO'
                : 'ATA';
      assert.equal(
        set.has(sector),
        false,
        `Club ${mv.toClubId} should not make two redundant moves in sector ${sector} in the same pass`,
      );
      set.add(sector);
      sectorsByClub.set(mv.toClubId, set);
    }

    assert.equal(Object.keys(after.clubs).length, 92, 'All 92 clubs must remain intact');
    for (const club of Object.values(after.clubs)) {
      const seniors = Object.values(after.players).filter(
        (p) => p.clubId === club.id && isSeniorSquadPlayer(p),
      );
      assert.ok(
        seniors.length >= MIN_PROFESSIONAL_SQUAD_SIZE,
        `${club.name} dropped below minimum squad size (${seniors.length})`,
      );
    }
  });

  it('allows autonomous loans for players over 23 years old when sporting and wage conditions fit', () => {
    const base = createFixtureState(5151);
    const seller = Object.values(base.clubs).find(
      (c) => c.id !== base.userClubId && c.reputation >= 80,
    )!;
    const buyer = Object.values(base.clubs).find(
      (c) => c.id !== base.userClubId && c.id !== seller.id && c.reputation <= 70,
    )!;

    // Give seller an extra non-starter veteran (age 27) with affordable wage
    const template = Object.values(base.players).find(
      (p) => p.clubId === seller.id && isSeniorSquadPlayer(p) && p.position === 'MC',
    )!;
    const veteranId = 'test_loan_vet_27';
    const working: GameState = {
      ...base,
      clubs: {
        ...base.clubs,
        [buyer.id]: {
          ...buyer,
          balance: Math.max(buyer.balance, 10_000_000),
          transferBudget: Math.max(buyer.transferBudget, 2_000_000),
        },
      },
      players: {
        ...base.players,
        [veteranId]: {
          ...template,
          id: veteranId,
          name: 'Veterano Emprestável',
          age: 27,
          overall: buyer.reputation + 1,
          potential: buyer.reputation + 1,
          wage: 20_000,
          contractYears: 2,
          activeLoan: null,
          isTransferListed: true,
        },
      },
    };

    const terms = getDefaultLoanOfferTerms(working, working.players[veteranId], 'out', 'simples', buyer.id);
    const res = executeLoanAgreement({
      state: working,
      playerId: veteranId,
      targetClubId: buyer.id,
      terms: { ...terms, loanFee: 0, wageSharePct: 0.65 },
    });
    assert.equal(res.ok, true, `Expected over-23 loan to succeed via executeLoanAgreement: ${res.message}`);
    assert.equal(res.state.players[veteranId].activeLoan?.loanClubId, buyer.id);

    // Also verify willingness works for a 27yo non-starter getting guaranteed minutes
    const willing = evaluatePlayerTransferWillingness({
      state: working,
      player: working.players[veteranId],
      destinationClub: working.clubs[buyer.id],
      offeredWage: 20_000,
      contractYears: 1,
      expectedStarter: true,
      isLoan: true,
    });
    assert.equal(typeof willing.willing, 'boolean');
    assert.ok(willing.reason.length > 0);
  });

  it('produces deterministic results across identical worldSeeds in seasonal cycle', () => {
    const s1 = createFixtureState(202612);
    const s2 = createFixtureState(202612);

    const out1 = runSeasonalAutonomousMarketCycle(s1);
    const out2 = runSeasonalAutonomousMarketCycle(s2);

    const moves1 = out1.autonomousMarket!.moves.map((m) => `${m.kind}:${m.playerId}:${m.toClubId}:${m.agreedFee}`);
    const moves2 = out2.autonomousMarket!.moves.map((m) => `${m.kind}:${m.playerId}:${m.toClubId}:${m.agreedFee}`);
    assert.deepEqual(moves1, moves2, 'Seasonal market cycle must be strictly deterministic for the same worldSeed');
  });

  it('prevents hidden potential leakage to uninformed buyers while differentiating scouted knowledge', () => {
    const state = createFixtureState(4242);
    const sellerId = Object.keys(state.clubs).find((id) => {
      const c = state.clubs[id];
      return id !== state.userClubId && c.reputation >= 66 && c.reputation <= 74;
    })!;
    const buyerUninformedId = state.userClubId;
    const buyerScoutedId = Object.keys(state.clubs).find(
      (id) => id !== state.userClubId && id !== sellerId,
    )!;
    const seller = state.clubs[sellerId];
    const basePlayer = Object.values(state.players).find((p) => p.clubId === sellerId)!;

    const lowPotPlayer = { ...basePlayer, age: 19, overall: 70, potential: 72, marketValue: 2_000_000 };
    const highPotPlayer = { ...basePlayer, age: 19, overall: 70, potential: 90, marketValue: 2_000_000 };

    const uninformedLow = computeMarketValuation(state, lowPotPlayer, seller, undefined, {
      viewerClubId: buyerUninformedId,
      perspective: 'buyer',
    });
    const uninformedHigh = computeMarketValuation(state, highPotPlayer, seller, undefined, {
      viewerClubId: buyerUninformedId,
      perspective: 'buyer',
    });

    assert.equal(uninformedLow.estimatedValue, uninformedHigh.estimatedValue, 'Uninformed buyer estimate must not leak hidden potential');
    assert.equal(uninformedLow.askingPrice, uninformedHigh.askingPrice, 'Uninformed buyer asking price must not leak hidden potential');
    assert.equal(uninformedLow.reasonTag, uninformedHigh.reasonTag, 'Uninformed buyer reasonTag must not leak hidden potential');
    assert.doesNotMatch(uninformedHigh.reasonTag, /alto potencial/i);

    // Informed buyer with reliable scout report observing high potential sees a distinct valuation
    const scoutedHigh = computeMarketValuation(state, highPotPlayer, seller, undefined, {
      viewerClubId: buyerScoutedId,
      perspective: 'buyer',
      observedOverall: 70,
      observedPotential: 89,
      scoutConfidence: 82,
    });
    assert.ok(
      scoutedHigh.askingPrice > uninformedHigh.askingPrice,
      `Informed buyer with reliable scouted potential (${scoutedHigh.askingPrice}) should value prospect higher than uninformed buyer (${uninformedHigh.askingPrice})`,
    );
  });

  it('prevents same-season repeat transfers and A->B->A ping-pong cycles', () => {
    const state = createFixtureState(5151);
    const out = runSeasonalAutonomousMarketCycle(state);
    const compras = (out.autonomousMarket?.moves || []).filter(
      (m) => m.kind === 'compra' && m.season === out.season && !m.involvesUser,
    );
    const movedIds = compras.map((m) => m.playerId);
    assert.equal(
      new Set(movedIds).size,
      movedIds.length,
      'No player should be permanently transferred twice in the same season',
    );
  });
});

describe('Autonomous Transfer Market — Etapa A.4 Perception, Potential & Split Diagnostics', () => {
  it('hides true potential when scouting knowledge is insufficient (no report) and rejects with insufficientInfo', () => {
    const state = createFixtureState(44001);
    const buyer = Object.values(state.clubs).find((c) => c.id !== state.userClubId && c.reputation >= 80 && c.facilities.youth >= 3)!;
    const seller = Object.values(state.clubs).find((c) => c.id !== state.userClubId && c.id !== buyer.id && c.reputation <= 70)!;
    const template = Object.values(state.players).find((p) => p.clubId === seller.id && isSeniorSquadPlayer(p) && p.position === 'ATA')!;

    const youth = {
      ...template,
      id: 'a4_youth_no_report',
      age: 19,
      overall: buyer.reputation - 15,
      potential: 92,
    };

    const perception = evaluateClubPlayerPerception({
      state,
      club: buyer,
      player: youth,
      overrideKnowledge: 15,
      overrideJudgingAccuracy: 16,
    });
    assert.equal(perception.confidence, 'insuficiente');
    assert.equal(perception.isReliableForPotential, false);
    assert.equal(perception.estimatedPotentialBand, null, 'True potential must NOT leak when knowledge < 35');
    assert.equal(perception.potentialAssessment, 'desconhecido');

    const buyerStrat = evaluateClubMarketStrategy(state, buyer.id)!;
    const cls = classifyAcquisitionObjective({ buyer, buyerStrat, player: youth, perception });
    assert.equal(cls.objective, null);
    assert.equal(cls.rejectionReason, 'insufficientInfo');
  });

  it('allows development investment for a modest-overall youth when a reliable scout report shows high potential', () => {
    const state = createFixtureState(44002);
    const buyer = Object.values(state.clubs).find((c) => c.id !== state.userClubId && c.reputation >= 80 && c.facilities.youth >= 3)!;
    const seller = Object.values(state.clubs).find((c) => c.id !== state.userClubId && c.id !== buyer.id && c.reputation <= 70)!;
    const template = Object.values(state.players).find((p) => p.clubId === seller.id && isSeniorSquadPlayer(p) && p.position === 'ATA')!;

    const youth = {
      ...template,
      id: 'a4_youth_reliable',
      age: 19,
      overall: buyer.reputation - 14,
      potential: 91,
    };
    const perception = evaluateClubPlayerPerception({
      state,
      club: buyer,
      player: youth,
      overrideKnowledge: 88,
      overrideJudgingAccuracy: 18,
    });
    assert.equal(perception.isReliableForPotential, true);
    assert.equal(perception.potentialAssessment, 'alto');

    const buyerStrat = evaluateClubMarketStrategy(state, buyer.id)!;
    const cls = classifyAcquisitionObjective({ buyer, buyerStrat, player: youth, perception });
    assert.equal(cls.objective, 'desenvolvimento');
    assert.equal(cls.rejectionReason, null);
  });

  it('rejects a youth with reliable low potential assessment via unfavorablePotential', () => {
    const state = createFixtureState(44003);
    const buyer = Object.values(state.clubs).find((c) => c.id !== state.userClubId && c.reputation >= 80 && c.facilities.youth >= 3)!;
    const seller = Object.values(state.clubs).find((c) => c.id !== state.userClubId && c.id !== buyer.id && c.reputation <= 70)!;
    const template = Object.values(state.players).find((p) => p.clubId === seller.id && isSeniorSquadPlayer(p) && p.position === 'ATA')!;

    const lowPotYouth = {
      ...template,
      id: 'a4_youth_low_pot',
      age: 19,
      overall: 58,
      potential: 62,
    };
    const perception = evaluateClubPlayerPerception({
      state,
      club: buyer,
      player: lowPotYouth,
      overrideKnowledge: 90,
      overrideJudgingAccuracy: 18,
    });
    assert.equal(perception.isReliableForPotential, true);
    assert.equal(perception.potentialAssessment, 'baixo');

    const buyerStrat = evaluateClubMarketStrategy(state, buyer.id)!;
    const cls = classifyAcquisitionObjective({ buyer, buyerStrat, player: lowPotYouth, perception });
    assert.equal(cls.objective, null);
    assert.equal(cls.rejectionReason, 'unfavorablePotential');
  });

  it('treats inaccurate/low-knowledge reports as unreliable and produces distinct perceptions across clubs', () => {
    const state = createFixtureState(44004);
    const clubs = Object.values(state.clubs).filter((c) => c.id !== state.userClubId);
    const clubA = clubs[0];
    const clubB = clubs[1];
    const seller = clubs.find((c) => c.id !== clubA.id && c.id !== clubB.id)!;
    const player = Object.values(state.players).find((p) => p.clubId === seller.id && isSeniorSquadPlayer(p))!;

    const weakReport = evaluateClubPlayerPerception({
      state,
      club: clubA,
      player,
      overrideKnowledge: 45,
      overrideJudgingAccuracy: 4,
    });
    const strongReport = evaluateClubPlayerPerception({
      state,
      club: clubB,
      player,
      overrideKnowledge: 90,
      overrideJudgingAccuracy: 19,
    });
    assert.equal(weakReport.isReliableForPotential, false);
    assert.equal(weakReport.confidence, 'baixa');
    assert.equal(strongReport.isReliableForPotential, true);
    assert.ok(
      weakReport.overallErrorMargin >= strongReport.overallErrorMargin,
      'Weaker scout reports must carry greater or equal error margins',
    );

    // Determinism check for identical inputs
    const repeat = evaluateClubPlayerPerception({
      state,
      club: clubB,
      player,
      overrideKnowledge: 90,
      overrideJudgingAccuracy: 19,
    });
    assert.deepEqual(strongReport, repeat);
  });

  it('keeps experienced players eligible for immediate impact and persists scout knowledge across seasons', () => {
    const state = createFixtureState(44005);
    const buyer = Object.values(state.clubs).find((c) => c.id !== state.userClubId && c.reputation >= 78)!;
    const seller = Object.values(state.clubs).find((c) => c.id !== state.userClubId && c.id !== buyer.id)!;
    const template = Object.values(state.players).find((p) => p.clubId === seller.id && isSeniorSquadPlayer(p) && p.position === 'MC')!;

    const expPlayer = {
      ...template,
      id: 'a4_exp_player',
      age: 28,
      overall: buyer.reputation,
      potential: buyer.reputation,
      isTransferListed: false,
      contractYears: 3,
    };
    const perception = evaluateClubPlayerPerception({
      state,
      club: buyer,
      player: expPlayer,
      overrideKnowledge: 82,
      overrideJudgingAccuracy: 15,
    });
    const buyerStrat = evaluateClubMarketStrategy(state, buyer.id)!;
    const cls = classifyAcquisitionObjective({ buyer, buyerStrat, player: expPlayer, perception });
    assert.equal(cls.objective, 'rendimento_imediato');

    // Run one open round and verify split diagnostics & knowledge persistence across season rollover
    const aiClubCount = Object.keys(state.clubs).filter((cid) => cid !== state.userClubId).length;
    const captured: { value: AutonomousMarketDiagnostics | null } = { value: null };
    const afterRound = advanceAutonomousMarketRound(state, 1, {
      clubsPerPass: aiClubCount,
      maxAiTransfers: 6,
      maxAiLoans: 4,
      onDiagnostics: (d) => {
        captured.value = d;
      },
    });
    assert.ok(captured.value);
    const diag = captured.value!;
    assert.ok(diag.transferDiagnostics, 'Must expose separate transferDiagnostics');
    assert.ok(diag.loanDiagnostics, 'Must expose separate loanDiagnostics');
    assert.equal(diag.transfersExecuted, diag.transferDiagnostics.executed);
    assert.equal(diag.loansExecuted, diag.loanDiagnostics.executed);

    const savedKnowledgeCount = Object.keys(afterRound.autonomousMarket?.clubScoutKnowledge || {}).length;
    const nextSeason = advanceAutonomousMarketSeason(
      { ...afterRound, season: 2, currentRound: 1 },
      1,
      2,
    );
    assert.ok(
      Object.keys(nextSeason.autonomousMarket?.clubScoutKnowledge || {}).length >= savedKnowledgeCount,
      'Club scout knowledge must persist across season transitions',
    );
    assert.equal(Object.keys(nextSeason.clubs).length, 92);
  });

  it('prevents hidden true potential from leaking through computeMarketValuation for uninformed buyers', () => {
    const state = createFixtureState(44006);
    const buyer = Object.values(state.clubs).find((c) => c.id !== state.userClubId && c.reputation >= 80)!;
    const seller = Object.values(state.clubs).find((c) => c.id !== state.userClubId && c.id !== buyer.id)!;
    const template = Object.values(state.players).find((p) => p.clubId === seller.id && isSeniorSquadPlayer(p) && p.position === 'ATA')!;

    const lowTruePot = { ...template, id: 'a4_leak_check', age: 19, overall: 65, potential: 66 };
    const highTruePot = { ...template, id: 'a4_leak_check', age: 19, overall: 65, potential: 94 };

    const uninformedLow = evaluateClubPlayerPerception({
      state,
      club: buyer,
      player: lowTruePot,
      overrideKnowledge: 15,
      overrideJudgingAccuracy: 12,
    });
    const uninformedHigh = evaluateClubPlayerPerception({
      state,
      club: buyer,
      player: highTruePot,
      overrideKnowledge: 15,
      overrideJudgingAccuracy: 12,
    });

    const valLow = computeMarketValuation(state, lowTruePot, seller, undefined, {
      viewerClubId: buyer.id,
      perspective: 'buyer',
      observedOverall: uninformedLow.estimatedOverall,
      observedPotential: null,
      scoutConfidence: uninformedLow.knowledge,
    });
    const valHigh = computeMarketValuation(state, highTruePot, seller, undefined, {
      viewerClubId: buyer.id,
      perspective: 'buyer',
      observedOverall: uninformedHigh.estimatedOverall,
      observedPotential: null,
      scoutConfidence: uninformedHigh.knowledge,
    });
    assert.equal(
      valLow.estimatedValue,
      valHigh.estimatedValue,
      'Uninformed buyer estimatedValue must NOT change when hidden true potential changes',
    );
    assert.equal(
      valLow.askingPrice,
      valHigh.askingPrice,
      'Uninformed buyer askingPrice estimate must NOT leak hidden true potential',
    );

    // Blind buyer without viewerClubId or observedOverall must also never leak true potential
    const blindLow = computeMarketValuation(state, lowTruePot, seller, undefined, {
      perspective: 'buyer',
    });
    const blindHigh = computeMarketValuation(state, highTruePot, seller, undefined, {
      perspective: 'buyer',
    });
    assert.equal(
      blindLow.estimatedValue,
      blindHigh.estimatedValue,
      'Blind buyer estimatedValue must NOT leak hidden true potential',
    );
    assert.equal(
      blindLow.askingPrice,
      blindHigh.askingPrice,
      'Blind buyer askingPrice must NOT leak hidden true potential',
    );

    const informedHigh = evaluateClubPlayerPerception({
      state,
      club: buyer,
      player: highTruePot,
      overrideKnowledge: 90,
      overrideJudgingAccuracy: 18,
    });
    const valInformedHigh = computeMarketValuation(state, highTruePot, seller, undefined, {
      viewerClubId: buyer.id,
      perspective: 'buyer',
      observedOverall: informedHigh.estimatedOverall,
      observedPotential:
        informedHigh.isReliableForPotential && informedHigh.potentialAssessment === 'alto'
          ? informedHigh.estimatedOverall + 8
          : null,
      scoutConfidence: informedHigh.knowledge,
    });
    assert.ok(
      valInformedHigh.askingPrice > valHigh.askingPrice,
      'Informed buyer who scouted high potential should estimate higher value than uninformed buyer',
    );
  });

  it('keeps uninformed perception and blind buyer valuation strictly invariant to hidden overall, potential, and marketValue', () => {
    const state = createFixtureState(44007);
    const buyer = Object.values(state.clubs).find((c) => c.id !== state.userClubId && c.reputation >= 80)!;
    const seller = Object.values(state.clubs).find((c) => c.id !== state.userClubId && c.id !== buyer.id)!;
    const template = Object.values(state.players).find((p) => p.clubId === seller.id && isSeniorSquadPlayer(p) && p.position === 'ATA')!;

    const hiddenLow = {
      ...template,
      id: 'a4_invariance_target',
      age: 20,
      overall: 52,
      potential: 55,
      marketValue: 150_000,
    };
    const hiddenHigh = {
      ...template,
      id: 'a4_invariance_target',
      age: 20,
      overall: 93,
      potential: 97,
      marketValue: 180_000_000,
    };

    const percLow = evaluateClubPlayerPerception({
      state,
      club: buyer,
      player: hiddenLow,
      overrideKnowledge: 20,
      overrideJudgingAccuracy: 10,
    });
    const percHigh = evaluateClubPlayerPerception({
      state,
      club: buyer,
      player: hiddenHigh,
      overrideKnowledge: 20,
      overrideJudgingAccuracy: 10,
    });
    assert.deepEqual(
      percLow,
      percHigh,
      'With insufficient knowledge, changing hidden overall/potential/marketValue must NOT alter perception',
    );

    const blindLow = computeMarketValuation(state, hiddenLow, seller, undefined, { perspective: 'buyer' });
    const blindHigh = computeMarketValuation(state, hiddenHigh, seller, undefined, { perspective: 'buyer' });
    assert.equal(
      blindLow.estimatedValue,
      blindHigh.estimatedValue,
      'Blind buyer estimatedValue must be strictly invariant to hidden overall, potential, and marketValue',
    );
    assert.equal(
      blindLow.askingPrice,
      blindHigh.askingPrice,
      'Blind buyer askingPrice must be strictly invariant to hidden overall, potential, and marketValue',
    );

    // Reliable scouting (knowledge: 90) legitimately differentiates low vs high true overall
    const scoutLow = evaluateClubPlayerPerception({
      state,
      club: buyer,
      player: hiddenLow,
      overrideKnowledge: 90,
      overrideJudgingAccuracy: 18,
    });
    const scoutHigh = evaluateClubPlayerPerception({
      state,
      club: buyer,
      player: hiddenHigh,
      overrideKnowledge: 90,
      overrideJudgingAccuracy: 18,
    });
    assert.ok(
      scoutHigh.estimatedOverall > scoutLow.estimatedOverall + 15,
      'Reliable scouting must legitimately distinguish a 93-OVR player from a 52-OVR player',
    );
  });
});





