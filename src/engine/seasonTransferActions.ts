import type { Club, GameState, Player } from '../types/game';
import { formatMoney } from '../utils/format';
import { applyPermanentTransferWithEcosystem } from './footballEcosystemEngine';
import { settleSellOnClauseOnSale } from './negotiationEngine';
import { createTransferNewsArticle, prependNewsArticles } from './newsEngine';
import { isPlayerActive, isSeniorSquadPlayer } from './playerEligibility';
import { canClubReleaseSeniorPlayer } from './tacticsEngine';
import {
  evaluateGoalkeeperProtectionAfterMove,
  MIN_PROFESSIONAL_SQUAD_SIZE,
} from './squadMinimumRule';

/**
 * Direct user/CEO permanent transfer evaluation, purchase, and sale actions.
 */

export function evaluateTransferOffer(
  player: Player,
  sellingClub: Club | null,
  buyingClub: Club,
  offerFee: number,
  offeredWage: number,
  context?: { players?: Record<string, Player>; currentRound?: number; currentSeason?: number },
): { accepted: boolean; reason: string; counterFee?: number } {
  if (!isPlayerActive(player)) {
    return {
      accepted: false,
      reason: `${player.name} já encerrou a carreira e não pode ser contratado.`,
    };
  }
  if (player.activeLoan) {
    return {
      accepted: false,
      reason: `${player.name} está atualmente emprestado (${player.activeLoan.originClubName} → ${player.activeLoan.loanClubName}) até o fim da Temporada ${player.activeLoan.endSeason}.`,
    };
  }
  if (sellingClub && context?.players && isSeniorSquadPlayer(player)) {
    const sellerSquad = Object.values(context.players).filter(
      (p) => p.clubId === sellingClub.id && isSeniorSquadPlayer(p),
    );
    if (sellerSquad.length <= MIN_PROFESSIONAL_SQUAD_SIZE) {
      return {
        accepted: false,
        reason: `${sellingClub.shortName} não pode vender ${player.name}: o elenco precisa manter ao menos ${MIN_PROFESSIONAL_SQUAD_SIZE} profissionais vinculados.`,
      };
    }
    const releaseCheck = canClubReleaseSeniorPlayer(
      sellerSquad,
      player,
      context.currentRound,
      context.currentSeason,
    );
    if (!releaseCheck.allowed) {
      return {
        accepted: false,
        reason: `${sellingClub.shortName} não pode vender ${player.name}: o elenco ficaria com apenas ${releaseCheck.eligibleAfter} profissionais aptos a jogar (mínimo: 11).`,
      };
    }
    const gkReleaseCheck = evaluateGoalkeeperProtectionAfterMove({
      currentSquad: sellerSquad,
      outgoingPlayer: player,
      currentRound: context.currentRound,
      currentSeason: context.currentSeason,
      requirePreferredDepth: false,
    });
    if (!gkReleaseCheck.allowed) {
      return {
        accepted: false,
        reason: `${sellingClub.shortName} não pode vender ${player.name}: o elenco ficaria sem goleiro profissional apto a jogar (mínimo: 1).`,
      };
    }
  }
  if (offerFee > buyingClub.transferBudget) {
    return {
      accepted: false,
      reason: 'Orçamento de transferências insuficiente para esta proposta.',
    };
  }
  if (offeredWage < Math.round(player.wage * 0.85)) {
    return {
      accepted: false,
      reason: `${player.name} recusou a proposta salarial (mínimo esperado: ${formatMoney(Math.round(player.wage * 0.95), false)}/sem).`,
    };
  }

  const askingMultiplier = sellingClub
    ? player.isTransferListed
      ? 0.92
      : 1.12 + (sellingClub.reputation - buyingClub.reputation) * 0.005
    : 0.88;
  const minAcceptable = Math.round(player.marketValue * Math.max(0.85, askingMultiplier));

  if (offerFee >= minAcceptable) {
    return {
      accepted: true,
      reason: sellingClub
        ? `${sellingClub.name} aceitou a proposta de ${formatMoney(offerFee)} e ${player.name} assinou contrato!`
        : `${player.name} aceitou os termos contratuais e chega ao elenco!`,
    };
  }

  return {
    accepted: false,
    reason: sellingClub
      ? `${sellingClub.name} considerou o valor abaixo do esperado e pede ${formatMoney(minAcceptable)}.`
      : `Taxa de assinatura recusada. Valor mínimo pedido: ${formatMoney(minAcceptable)}.`,
    counterFee: minAcceptable,
  };
}

export function executeTransfer(
  state: GameState,
  playerId: string,
  fee: number,
  newWage: number,
  contractYears: number,
): GameState {
  const player = state.players[playerId];
  if (!player || !isPlayerActive(player) || player.activeLoan) return state;
  const buyingClub = state.clubs[state.userClubId];
  if (player.clubId === buyingClub.id) return state;
  const sellingClub = player.clubId ? state.clubs[player.clubId] || null : null;
  if (sellingClub && isSeniorSquadPlayer(player)) {
    const sellerSquad = Object.values(state.players).filter(
      (p) => p.clubId === sellingClub.id && isSeniorSquadPlayer(p),
    );
    if (
      sellerSquad.length <= MIN_PROFESSIONAL_SQUAD_SIZE ||
      !canClubReleaseSeniorPlayer(sellerSquad, player, state.currentRound, state.season).allowed ||
      !evaluateGoalkeeperProtectionAfterMove({
        currentSquad: sellerSquad,
        outgoingPlayer: player,
        currentRound: state.currentRound,
        currentSeason: state.season,
        requirePreferredDepth: false,
      }).allowed
    ) {
      return state;
    }
  }

  const ecoRes = applyPermanentTransferWithEcosystem({
    state,
    playerId,
    buyingClubId: buyingClub.id,
    fee,
    newWage,
    contractYears,
    rebuildSellerLineup: Boolean(sellingClub),
    addToBuyerBenchIfRoom: true,
  });

  const movedPlayer = ecoRes.state.players[playerId];
  const updatedPlayer: Player = {
    ...movedPlayer,
    morale: 88,
  };

  const transferArticle = createTransferNewsArticle(
    state,
    'buy',
    updatedPlayer,
    sellingClub,
    fee,
  );

  return {
    ...ecoRes.state,
    players: {
      ...ecoRes.state.players,
      [playerId]: updatedPlayer,
    },
    newsFeed: prependNewsArticles(ecoRes.state.newsFeed, [transferArticle]),
  };
}

export function sellUserPlayer(state: GameState, playerId: string): GameState {
  const player = state.players[playerId];
  const userClub = state.clubs[state.userClubId];
  if (!player || !isPlayerActive(player) || player.activeLoan || player.clubId !== userClub.id) {
    return state;
  }

  const userSquad = Object.values(state.players).filter(
    (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p),
  );
  if (userSquad.length <= MIN_PROFESSIONAL_SQUAD_SIZE) return state;
  if (
    isSeniorSquadPlayer(player) &&
    (!canClubReleaseSeniorPlayer(userSquad, player, state.currentRound, state.season).allowed ||
      !evaluateGoalkeeperProtectionAfterMove({
        currentSquad: userSquad,
        outgoingPlayer: player,
        currentRound: state.currentRound,
        currentSeason: state.season,
        requirePreferredDepth: false,
      }).allowed)
  ) {
    return state;
  }

  const saleFee = Math.round(player.marketValue * 0.95);
  const otherClubs = Object.values(state.clubs).filter((c) => c.id !== userClub.id);
  const affordableBuyers = otherClubs
    .filter((c) => c.transferBudget >= saleFee && c.balance >= saleFee)
    .sort((a, b) => b.reputation - a.reputation);
  const candidatePool =
    affordableBuyers.length > 0
      ? affordableBuyers
      : [...otherClubs].sort((a, b) => b.transferBudget - a.transferBudget);
  const buyer =
    candidatePool[Math.floor(Math.random() * Math.min(8, candidatePool.length))] || otherClubs[0];

  const ecoRes = applyPermanentTransferWithEcosystem({
    state,
    playerId,
    buyingClubId: buyer.id,
    fee: saleFee,
    rebuildSellerLineup: true,
    fullUserSellerBudget: true,
  });
  const movedPlayer = ecoRes.state.players[playerId];

  const saleArticle = createTransferNewsArticle(
    state,
    'sell',
    movedPlayer,
    buyer,
    saleFee,
  );

  const settledState = settleSellOnClauseOnSale(ecoRes.state, playerId, saleFee);

  return {
    ...settledState,
    newsFeed: prependNewsArticles(settledState.newsFeed, [saleArticle]),
  };
}
