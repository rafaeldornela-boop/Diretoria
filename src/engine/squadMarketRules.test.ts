import test from 'node:test';
import assert from 'node:assert/strict';
import type { GameState, IncomingTransferOffer, Player } from '../types/game';
import {
  createNewGameState,
  evaluateTransferOffer,
  executeTransfer,
  sellUserPlayer,
  startNextSeason,
} from './seasonEngine';
import {
  advanceAutonomousMarketRound,
  evaluateClubMarketStrategy,
  respondToIncomingOffer,
} from './autonomousMarketEngine';
import { getEligibleLoanDestinations } from './loanEligibility';
import {
  evaluateLoanProposal,
  executeLoanAgreement,
  getDefaultLoanOfferTerms,
  returnLoanedPlayerToOrigin,
} from './loanEngine';
import {
  evaluateManualLoanOffer,
  loanPlayerToClub,
} from './footballEcosystemEngine';
import {
  getEligibleSwapPlayers,
  openOrResumeNegotiation,
  submitClubOffer,
  submitPersonalOffer,
  getDefaultPersonalOffer,
} from './negotiationEngine';
import {
  countClubProfessionalPlayers,
  evaluateSquadBalanceAfterMove,
  getClubProfessionalSquad,
  MAX_AI_SQUAD_FOR_BUY,
  MAX_PROFESSIONAL_SQUAD_FOR_LOAN,
  MIN_PROFESSIONAL_SQUAD_SIZE,
} from './squadMinimumRule';

function makeRichState(seed = 20262201): GameState {
  const base = createNewGameState('flamengo', undefined, { worldSeed: seed });
  return {
    ...base,
    currentRound: 2, // Open transfer window (janela_1)
    clubs: {
      ...base.clubs,
      flamengo: {
        ...base.clubs.flamengo,
        balance: 250_000_000,
        transferBudget: 180_000_000,
        wageBudget: 12_000_000,
      },
    },
  };
}

function addDepthPlayers(state: GameState, clubId: string, count: number, tag: string): GameState {
  const squad = getClubProfessionalSquad(state.players, clubId);
  const template = squad.find((p) => p.position !== 'GOL') || squad[0];
  const nextPlayers: Record<string, Player> = { ...state.players };
  for (let i = 0; i < count; i++) {
    const id = `et22_depth_${tag}_${clubId}_${i}`;
    nextPlayers[id] = {
      ...template,
      id,
      name: `Reserva ${tag} ${i + 1}`,
      clubId,
      activeLoan: null,
      activeInjury: null,
      isTransferListed: false,
      overall: Math.max(50, template.overall - 8),
    };
  }
  return { ...state, players: nextPlayers };
}

test('1. Venda e dispensa respeitam o mínimo de 32 profissionais (bloqueado em 32, permitido em 33+)', () => {
  const state = makeRichState(2201);
  const userClubId = state.userClubId;
  const userSquad = getClubProfessionalSquad(state.players, userClubId);
  assert.equal(userSquad.length, MIN_PROFESSIONAL_SQUAD_SIZE);

  const outfield = userSquad.find((p) => p.position !== 'GOL')!;
  const otherClubId = Object.keys(state.clubs).find((id) => id !== userClubId)!;
  const sellerSquad = getClubProfessionalSquad(state.players, otherClubId);
  const sellerOutfield = sellerSquad.find((p) => p.position !== 'GOL')!;

  // Venda direta pelo usuário em exatamente 32 deve ser bloqueada
  const afterBlockedSell = sellUserPlayer(state, outfield.id);
  assert.equal(afterBlockedSell.players[outfield.id].clubId, userClubId);
  assert.equal(countClubProfessionalPlayers(afterBlockedSell.players, userClubId), 32);

  // Avaliação e execução de compra de clube vendedor com 32 deve ser bloqueada
  const blockedBuyEval = evaluateTransferOffer(
    sellerOutfield,
    state.clubs[otherClubId],
    state.clubs[userClubId],
    sellerOutfield.marketValue * 2,
    sellerOutfield.wage * 2,
    { players: state.players, currentRound: 2, currentSeason: 1 },
  );
  assert.equal(blockedBuyEval.accepted, false);

  const afterBlockedBuy = executeTransfer(
    state,
    sellerOutfield.id,
    sellerOutfield.marketValue * 2,
    sellerOutfield.wage * 2,
    3,
  );
  assert.equal(afterBlockedBuy.players[sellerOutfield.id].clubId, otherClubId);

  // Proposta recebida aceita pelo usuário com exatamente 32 deve ser bloqueada
  const incomingOffer: IncomingTransferOffer = {
    id: 'et22_inc_block_32',
    kind: 'transferencia',
    playerId: outfield.id,
    playerName: outfield.name,
    playerPosition: outfield.position,
    buyingClubId: otherClubId,
    buyingClubName: state.clubs[otherClubId].name,
    buyingClubShortName: state.clubs[otherClubId].shortName,
    season: 1,
    round: 2,
    expiresRound: 6,
    status: 'pendente',
    rationale: 'Reforço imediato.',
    upfrontFee: outfield.marketValue * 2,
    installmentsTotal: 0,
    installmentSeasons: 1,
    performanceAddOns: 0,
    sellOnPct: 0,
    offeredWage: outfield.wage * 2,
    contractYears: 3,
    counterCount: 0,
    maxTotalValue: outfield.marketValue * 2.5,
  };
  const blockedInc = respondToIncomingOffer(
    {
      ...state,
      autonomousMarket: { ...state.autonomousMarket!, incomingOffers: [incomingOffer] },
    },
    incomingOffer.id,
    'accept',
  );
  assert.equal(blockedInc.ok, false);
  assert.equal(blockedInc.state.players[outfield.id].clubId, userClubId);

  // Com 33 profissionais, venda direta passa e preserva o mínimo de 32
  const withSurplus = addDepthPlayers(state, userClubId, 1, 'sell33');
  assert.equal(countClubProfessionalPlayers(withSurplus.players, userClubId), 33);
  const afterAllowedSell = sellUserPlayer(withSurplus, outfield.id);
  assert.notEqual(afterAllowedSell.players[outfield.id].clubId, userClubId);
  assert.equal(countClubProfessionalPlayers(afterAllowedSell.players, userClubId), 32);
});

test('2. Contratação de jogador livre ou definitivo completa/reforça elenco sem ultrapassar limite indevido', () => {
  const base = makeRichState(2202);
  const freeAgent = Object.values(base.players).find(
    (p) => p.clubId === null && p.careerStatus !== 'retired' && p.squadLevel !== 'youth',
  )!;
  assert.ok(freeAgent);

  // Compra de jogador livre traz clube de 32 para 33
  const afterFree = executeTransfer(base, freeAgent.id, 0, freeAgent.wage, 2);
  assert.equal(afterFree.players[freeAgent.id].clubId, base.userClubId);
  assert.equal(countClubProfessionalPlayers(afterFree.players, base.userClubId), 33);

  // Contratação de clube com 33 jogadores (vendedor termina em 32, comprador vai para 34)
  const sellerTargetRaw = Object.values(afterFree.players).find(
    (p) =>
      p.clubId !== null &&
      p.clubId !== afterFree.userClubId &&
      p.careerStatus !== 'retired' &&
      p.squadLevel !== 'youth' &&
      p.position !== 'GOL' &&
      !p.activeLoan &&
      p.marketValue >= 500_000 &&
      p.marketValue <= 40_000_000,
  )!;
  const sellerClubId = sellerTargetRaw.clubId!;
  const sellerReady = addDepthPlayers(afterFree, sellerClubId, 1, 'buy33');
  const sellerTarget = sellerReady.players[sellerTargetRaw.id];
  const evalOk = evaluateTransferOffer(
    sellerTarget,
    sellerReady.clubs[sellerClubId],
    sellerReady.clubs[sellerReady.userClubId],
    Math.round(sellerTarget.marketValue * 1.5),
    Math.round(sellerTarget.wage * 1.3),
    { players: sellerReady.players, currentRound: 2, currentSeason: 1 },
  );
  assert.equal(evalOk.accepted, true);
  const afterBuy = executeTransfer(
    sellerReady,
    sellerTarget.id,
    Math.round(sellerTarget.marketValue * 1.5),
    Math.round(sellerTarget.wage * 1.3),
    3,
  );
  assert.equal(afterBuy.players[sellerTarget.id].clubId, afterFree.userClubId);
  assert.equal(countClubProfessionalPlayers(afterBuy.players, sellerClubId), 32);
  assert.equal(countClubProfessionalPlayers(afterBuy.players, afterFree.userClubId), 34);
});

test('3. Empréstimos de saída e entrada unificam origem >= 32 e teto de destino (38) em todos os fluxos', () => {
  const base = makeRichState(2203);
  const userClubId = base.userClubId;
  const otherClubId = Object.keys(base.clubs).find((id) => id !== userClubId)!;
  const outfield = getClubProfessionalSquad(base.players, userClubId).find(
    (p) => p.position !== 'GOL',
  )!;
  const baseWithContract: GameState = {
    ...base,
    players: {
      ...base.players,
      [outfield.id]: { ...outfield, contractYears: 3 },
    },
  };
  const terms = getDefaultLoanOfferTerms(baseWithContract, baseWithContract.players[outfield.id], 'out', 'simples', otherClubId);

  // Origem em exatamente 32: elegibilidade, avaliação, execução e fachada bloqueiam de forma unificada
  assert.equal(getEligibleLoanDestinations(baseWithContract, outfield.id).length, 0);
  assert.equal(
    evaluateLoanProposal({
      state: baseWithContract,
      playerId: outfield.id,
      targetClubId: otherClubId,
      direction: 'out',
      terms,
    }).accepted,
    false,
  );
  assert.equal(
    executeLoanAgreement({
      state: baseWithContract,
      playerId: outfield.id,
      targetClubId: otherClubId,
      terms,
    }).ok,
    false,
  );
  assert.equal(
    evaluateManualLoanOffer({
      state: baseWithContract,
      playerId: outfield.id,
      targetClubId: otherClubId,
      durationSeasons: 1,
      wageSharePct: 0.7,
      direction: 'out',
    }).accepted,
    false,
  );
  assert.equal(
    loanPlayerToClub({
      state: baseWithContract,
      playerId: outfield.id,
      targetClubId: otherClubId,
    }).ok,
    false,
  );

  // Origem com 33 e destino com 32: saída permitida e contabilizada pelo clubId atual
  const originReady = addDepthPlayers(baseWithContract, userClubId, 1, 'loanout');
  const dests = getEligibleLoanDestinations(originReady, outfield.id);
  assert.ok(dests.length > 0);
  const destId = dests[0].club.id;
  const okTerms = getDefaultLoanOfferTerms(originReady, originReady.players[outfield.id], 'out', 'simples', destId);
  const execLoan = executeLoanAgreement({
    state: originReady,
    playerId: outfield.id,
    targetClubId: destId,
    terms: okTerms,
  });
  assert.equal(execLoan.ok, true, execLoan.message);
  assert.equal(countClubProfessionalPlayers(execLoan.state.players, userClubId), 32);
  assert.equal(countClubProfessionalPlayers(execLoan.state.players, destId), 33);

  // Destino no teto (38): todos os fluxos rejeitam de forma consistente
  const destAtCap = addDepthPlayers(
    originReady,
    destId,
    MAX_PROFESSIONAL_SQUAD_FOR_LOAN - countClubProfessionalPlayers(originReady.players, destId),
    'loancap',
  );
  assert.equal(
    getEligibleLoanDestinations(destAtCap, outfield.id).some((d) => d.club.id === destId),
    false,
  );
  assert.equal(
    evaluateLoanProposal({
      state: destAtCap,
      playerId: outfield.id,
      targetClubId: destId,
      direction: 'out',
      terms: okTerms,
    }).accepted,
    false,
  );
  assert.equal(
    executeLoanAgreement({
      state: destAtCap,
      playerId: outfield.id,
      targetClubId: destId,
      terms: okTerms,
    }).ok,
    false,
  );
  assert.equal(
    evaluateManualLoanOffer({
      state: destAtCap,
      playerId: outfield.id,
      targetClubId: destId,
      durationSeasons: 1,
      wageSharePct: 0.7,
      direction: 'out',
    }).accepted,
    false,
  );
  assert.equal(
    loanPlayerToClub({
      state: destAtCap,
      playerId: outfield.id,
      targetClubId: destId,
    }).ok,
    false,
  );
});

test('4. Troca 1-por-1 entre dois clubes com 32 jogadores é permitida pelo saldo final neutro; compra pura é bloqueada', () => {
  const state = makeRichState(2204);
  const userClubId = state.userClubId;
  const sellerClubId = 'palmeiras';
  assert.equal(countClubProfessionalPlayers(state.players, userClubId), 32);
  assert.equal(countClubProfessionalPlayers(state.players, sellerClubId), 32);

  const target = getClubProfessionalSquad(state.players, sellerClubId).find(
    (p) => p.position !== 'GOL' && p.marketValue >= 2_000_000 && p.marketValue <= 30_000_000,
  )!;
  const eligibleSwaps = getEligibleSwapPlayers(state, state.clubs[sellerClubId]);
  assert.ok(eligibleSwaps.length > 0, 'Clube com 32 jogadores deve poder ofertar atletas em troca neutra');

  const swapCandidate = eligibleSwaps.find((p) => p.position !== 'GOL')!;

  // Helper de saldo confirma matemática neutra
  assert.equal(
    evaluateSquadBalanceAfterMove({ currentCount: 32, outgoingCount: 1, incomingCount: 1 }).allowed,
    true,
  );
  assert.equal(
    evaluateSquadBalanceAfterMove({ currentCount: 32, outgoingCount: 1, incomingCount: 0 }).allowed,
    false,
  );

  const opened = openOrResumeNegotiation(state, target.id);
  assert.ok(opened.session);

  // Sem troca, vendedor em 32 ficaria com 31 -> bloqueado
  const pureCash = submitClubOffer(opened.state, target.id, {
    upfrontFee: Math.round(opened.session.hiddenLimits.sellerTargetValue * 1.2),
    installmentsTotal: 0,
    installmentSeasons: 1,
    performanceAddOns: 0,
    sellOnPct: 0,
    includedPlayerId: null,
  });
  assert.equal(pureCash.accepted, false);
  assert.match(pureCash.error || '', /32|troca/i);

  // Com troca 1-por-1, ambos terminam com 32 -> aceito e executado atomicamente
  const swapOffer = submitClubOffer(opened.state, target.id, {
    upfrontFee: Math.round(opened.session.hiddenLimits.sellerTargetValue * 1.35),
    installmentsTotal: 0,
    installmentSeasons: 1,
    performanceAddOns: 0,
    sellOnPct: 0,
    includedPlayerId: swapCandidate.id,
  });
  assert.equal(swapOffer.accepted, true, swapOffer.error || swapOffer.session?.clubReaction);
  assert.equal(swapOffer.session?.stage, 'pessoal');

  const pLimits = swapOffer.session!.hiddenLimits;
  const personalRes = submitPersonalOffer(swapOffer.state, target.id, {
    ...getDefaultPersonalOffer(swapOffer.state, target),
    weeklyWage: Math.round(pLimits.playerTargetWage * 1.2),
    signingBonus: Math.max(500_000, Math.round(pLimits.playerMinSigningBonus * 1.5)),
    agentCommission: Math.max(150_000, Math.round(pLimits.agentTargetCommission * 1.4)),
    promisedRole: 'titular_importante',
    squadImportance: 'Pilar do Elenco',
    contractYears: 3,
  });
  assert.equal(personalRes.accepted, true, personalRes.error || personalRes.session?.playerReaction);
  assert.equal(personalRes.state.players[target.id].clubId, userClubId);
  assert.equal(personalRes.state.players[swapCandidate.id].clubId, sellerClubId);
  assert.equal(countClubProfessionalPlayers(personalRes.state.players, userClubId), 32);
  assert.equal(countClubProfessionalPlayers(personalRes.state.players, sellerClubId), 32);
});

test('5. Retorno de empréstimo preserva ID/vínculo e virada de temporada repõe abaixo de 32 sem duplicar', () => {
  const base = makeRichState(2205);
  const userClubId = base.userClubId;
  const ready = addDepthPlayers(base, userClubId, 1, 'retloan');
  const outfield = getClubProfessionalSquad(ready.players, userClubId).find(
    (p) => p.position !== 'GOL',
  )!;
  const destId = getEligibleLoanDestinations(ready, outfield.id)[0].club.id;
  const terms = getDefaultLoanOfferTerms(ready, ready.players[outfield.id], 'out', 'simples', destId);

  const loaned = executeLoanAgreement({
    state: ready,
    playerId: outfield.id,
    targetClubId: destId,
    terms,
  });
  assert.equal(loaned.ok, true);
  assert.equal(loaned.state.players[outfield.id].clubId, destId);

  const ret = returnLoanedPlayerToOrigin({
    state: loaned.state,
    playerId: outfield.id,
  });
  assert.equal(ret.ok, true);
  assert.equal(ret.state.players[outfield.id].clubId, userClubId);
  assert.equal(ret.state.players[outfield.id].activeLoan, null);
  assert.equal(countClubProfessionalPlayers(ret.state.players, userClubId), 33);
  assert.equal(countClubProfessionalPlayers(ret.state.players, destId), 32);

  // Virada de temporada mantém todos os clubes >= 32 e sem IDs duplicados
  const nextSeason = startNextSeason(ret.state);
  const ids = Object.keys(nextSeason.players);
  assert.equal(new Set(ids).size, ids.length);
  for (const clubId of Object.keys(nextSeason.clubs)) {
    assert.ok(
      countClubProfessionalPlayers(nextSeason.players, clubId) >= MIN_PROFESSIONAL_SQUAD_SIZE,
      `Club ${clubId} below 32 after season rollover`,
    );
  }
});

test('6. Mercado autônomo em todas as divisões (Séries A–D) preserva mínimo de 32 e respeita teto', () => {
  let state = makeRichState(2206);
  // Avança as 6 rodadas da Janela 1
  for (let r = 0; r < 6; r++) {
    state = advanceAutonomousMarketRound(state, state.currentRound + r);
  }

  for (const div of ['br_a', 'br_b', 'br_c', 'br_d']) {
    const divClubs = Object.values(state.clubs).filter((c) => c.leagueId === div);
    assert.ok(divClubs.length > 0);
    for (const club of divClubs) {
      const count = countClubProfessionalPlayers(state.players, club.id);
      assert.ok(
        count >= MIN_PROFESSIONAL_SQUAD_SIZE,
        `${div} club ${club.id} dropped to ${count}`,
      );
      assert.ok(
        count <= MAX_AI_SQUAD_FOR_BUY + 2,
        `${div} club ${club.id} bloated to ${count}`,
      );
    }
  }
});

test('7. Proteção de goleiros (<= 2 nominais em empréstimo/troca) permanece preservada com elenco 33+', () => {
  const base = makeRichState(2207);
  const userClubId = base.userClubId;
  const otherClubId = Object.keys(base.clubs).find((id) => id !== userClubId)!;
  const gks = getClubProfessionalSquad(base.players, userClubId).filter((p) => p.position === 'GOL');
  assert.ok(gks.length >= 2);

  // Isola exatamente 2 GKs nominais mas mantém elenco total em 33 para isolar regra de goleiros
  const nextPlayers: Record<string, Player> = { ...base.players };
  for (let i = 2; i < gks.length; i++) {
    nextPlayers[gks[i].id] = { ...nextPlayers[gks[i].id], clubId: null };
  }
  const isolated = addDepthPlayers({ ...base, players: nextPlayers }, userClubId, gks.length - 1, 'gkprot');
  assert.ok(countClubProfessionalPlayers(isolated.players, userClubId) >= 33);
  assert.equal(getEligibleLoanDestinations(isolated, gks[0].id).length, 0);
  assert.equal(
    evaluateLoanProposal({
      state: isolated,
      playerId: gks[0].id,
      targetClubId: otherClubId,
      direction: 'out',
      terms: { type: 'simples', durationSeasons: 1, loanFee: 0, wageSharePct: 0.7 },
    }).accepted,
    false,
  );
  assert.equal(
    getEligibleSwapPlayers(isolated, isolated.clubs[otherClubId]).some((p) => p.id === gks[0].id),
    false,
  );
});

test('8. Lesionados, suspensos e afastados contam para o mínimo de 32 nas operações de mercado', () => {
  const base = makeRichState(2208);
  const userClubId = base.userClubId;
  const ready = addDepthPlayers(base, userClubId, 1, 'unavail'); // 33 total
  const squad = getClubProfessionalSquad(ready.players, userClubId);
  const outfield = squad.filter((p) => p.position !== 'GOL');
  const [injuredP, suspendedP, leaveP, departingP] = outfield;

  const modified: GameState = {
    ...ready,
    players: {
      ...ready.players,
      [injuredP.id]: {
        ...injuredP,
        activeInjury: {
          id: 'inj_mkt_1',
          family: 'muscular',
          severity: 'incapacitating',
          bodyArea: 'coxa',
          label: 'Lesão muscular',
          startedSeason: 1,
          startedRound: 1,
          initialRounds: 4,
          roundsRemaining: 4,
          unavailableForMatch: true,
          aggravationRisk: 0.25,
        },
      },
      [suspendedP.id]: {
        ...suspendedP,
        seasonStats: { ...suspendedP.seasonStats, redCards: 1 },
      },
      [leaveP.id]: {
        ...leaveP,
        behavior: leaveP.behavior
          ? {
              ...leaveP.behavior,
              personalLife: {
                ...leaveP.behavior.personalLife,
                activeLeave: {
                  requestId: 'leave_mkt_1',
                  reason: 'saude_familiar',
                  label: 'Licença pessoal',
                  privacy: 'privado',
                  startedSeason: 1,
                  startedRound: 1,
                  matchesRemaining: 3,
                  trainingDaysRemaining: 10,
                  totalMatchesApproved: 3,
                },
              },
            }
          : leaveP.behavior,
      },
    },
  };

  // Mesmo com 3 indisponíveis para partida, o clube ainda contabiliza 33 vinculados (>= 32)
  assert.equal(countClubProfessionalPlayers(modified.players, userClubId), 33);
  const afterOneSale = sellUserPlayer(modified, departingP.id);
  assert.notEqual(afterOneSale.players[departingP.id].clubId, userClubId);
  assert.equal(countClubProfessionalPlayers(afterOneSale.players, userClubId), 32);

  // Tentar vender mais um (32 -> 31) deve ser bloqueado
  const another = outfield[4];
  const afterBlocked = sellUserPlayer(afterOneSale, another.id);
  assert.equal(afterBlocked.players[another.id].clubId, userClubId);
  assert.equal(countClubProfessionalPlayers(afterBlocked.players, userClubId), 32);
});

test('9. Clubes já equilibrados com 32 profissionais não geram necessidades nem dispensas artificiais', () => {
  const base = makeRichState(2209);
  const clubId = 'flamengo';
  const squad = getClubProfessionalSquad(base.players, clubId);
  assert.equal(squad.length, 32);

  // Ajusta OVR/idade para garantir elenco equilibrado (sem carência técnica ou etária)
  const balancedPlayers: Record<string, Player> = { ...base.players };
  const targetOvr = base.clubs[clubId].reputation;
  for (const p of squad) {
    balancedPlayers[p.id] = {
      ...p,
      age: 24,
      overall: Math.max(p.overall, targetOvr),
      isTransferListed: false,
      transferRequested: false,
    };
  }
  const balancedState: GameState = {
    ...base,
    players: balancedPlayers,
    autonomousMarket: {
      ...base.autonomousMarket!,
      pendingReplacements: [],
    },
  };

  const strategy = evaluateClubMarketStrategy(balancedState, clubId);
  assert.ok(strategy);
  assert.equal(strategy.needs.length, 0, `Balanced 32-player club should have 0 needs, got ${strategy.needs.length}`);
  assert.equal(strategy.surplusPlayerIds.length, 0, 'Balanced 32-player club at exact minimum should list 0 surplus');
});
