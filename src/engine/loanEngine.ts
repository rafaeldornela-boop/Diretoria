import type {
  Club,
  FinancialRecord,
  GameState,
  LoanHistoryEntry,
  LoanObligationCondition,
  LoanObligationConditionType,
  LoanOfferTerms,
  LoanType,
  Player,
  PlayerCareerMilestone,
  PlayerLoanState,
  PlayerTransferEvent,
  SellOnClauseRecord,
  TransferInstallmentSchedule,
} from '../types/game';
import { formatMoney } from '../utils/format';
import {
  appendCareerMilestone,
  appendTransferEvent,
  applyPermanentTransferWithEcosystem,
  migrateFootballEcosystemState,
} from './footballEcosystemEngine';
import { getEligibleLoanDestinations } from './loanEligibility';
import {
  adjustNegotiationRelationship,
  getClubRelationship,
  getClubRivalryLevel,
  getRelationshipQualitativeStatus,
  migrateNegotiationState,
  settleSellOnClauseOnSale,
} from './negotiationEngine';
import { createEcosystemNewsArticle, prependNewsArticles } from './newsEngine';
import {
  autoPickBestLineup,
  canClubReleaseSeniorPlayer,
} from './tacticsEngine';
import { canExecuteMarketOperation } from './transferWindowRules';
import { isPlayerActive, isSeniorSquadPlayer } from './worldPopulationEngine';
import {
  evaluateGoalkeeperProtectionAfterMove,
  MAX_PROFESSIONAL_SQUAD_FOR_LOAN,
  MIN_PROFESSIONAL_SQUAD_SIZE,
  PREFERRED_MIN_GOALKEEPERS,
} from './squadMinimumRule';

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function roundToStep(value: number, step: number): number {
  if (value <= 0) return 0;
  return Math.max(step, Math.round(value / step) * step);
}

function roundMoneyNice(amount: number): number {
  if (amount <= 0) return 0;
  if (amount < 100_000) return roundToStep(amount, 1_000);
  if (amount < 250_000) return roundToStep(amount, 5_000);
  if (amount < 1_000_000) return roundToStep(amount, 10_000);
  if (amount < 2_000_000) return roundToStep(amount, 50_000);
  if (amount < 15_000_000) return roundToStep(amount, 250_000);
  return roundToStep(amount, 500_000);
}

export const LOAN_TYPE_LABELS: Record<LoanType, string> = {
  simples: 'Empréstimo Simples',
  opcao_compra: 'Com Opção de Compra',
  obrigacao_compra: 'Com Obrigação de Compra',
};

export const OBLIGATION_CONDITION_LABELS: Record<LoanObligationConditionType, string> = {
  jogos: 'Número mínimo de jogos',
  participacao_pct: 'Percentual de participação',
  permanencia_divisao: 'Permanência na divisão',
  sem_condicao: 'Obrigatória ao fim do prazo',
};

export function buildObligationCondition(
  type: LoanObligationConditionType,
  targetValue?: number,
): LoanObligationCondition {
  switch (type) {
    case 'jogos': {
      const target = clamp(Math.round(targetValue ?? 12), 4, 30);
      return {
        type,
        targetValue: target,
        label: `Disputar ao menos ${target} jogos`,
        met: false,
      };
    }
    case 'participacao_pct': {
      const target = clamp(Math.round(targetValue ?? 55), 25, 85);
      return {
        type,
        targetValue: target,
        label: `Participar de pelo menos ${target}% das partidas`,
        met: false,
      };
    }
    case 'permanencia_divisao':
      return {
        type,
        targetValue: 1,
        label: 'Permanência do clube na divisão atual',
        met: false,
      };
    case 'sem_condicao':
    default:
      return {
        type: 'sem_condicao',
        targetValue: 1,
        label: 'Compra obrigatória ao término do empréstimo',
        met: false,
      };
  }
}

export function describeLoanObligationProgress(
  loan: PlayerLoanState,
): { label: string; progressPct: number; met: boolean } {
  const cond = loan.obligationCondition;
  if (!cond) {
    return { label: 'Sem condição cadastrada', progressPct: 0, met: false };
  }
  const matches = loan.matchesPlayed ?? 0;
  const teamMatches = loan.teamMatchesSinceStart ?? 0;

  if (cond.met || loan.status === 'obrigacao_ativada') {
    return {
      label: `Obrigação ativada (${cond.label})`,
      progressPct: 100,
      met: true,
    };
  }

  switch (cond.type) {
    case 'jogos': {
      const target = Math.max(1, cond.targetValue);
      return {
        label: `${matches}/${target} jogos disputados`,
        progressPct: clamp(Math.round((matches / target) * 100), 0, 100),
        met: matches >= target,
      };
    }
    case 'participacao_pct': {
      const pct = teamMatches > 0 ? Math.round((matches / teamMatches) * 100) : 0;
      const target = Math.max(1, cond.targetValue);
      return {
        label: `${pct}% de participação (meta: ${target}% · ${matches}/${teamMatches} jogos)`,
        progressPct: clamp(Math.round((pct / target) * 100), 0, 100),
        met: teamMatches > 0 && pct >= target,
      };
    }
    case 'permanencia_divisao':
      return {
        label: `Avaliada ao fim da Temp. ${loan.endSeason} (permanência na divisão)`,
        progressPct: 50,
        met: false,
      };
    case 'sem_condicao':
    default:
      return {
        label: `Compra obrigatória garantida ao fim da Temp. ${loan.endSeason}`,
        progressPct: 100,
        met: false,
      };
  }
}

export function normalizePlayerLoanState(
  loan: PlayerLoanState,
  player: Player,
  state: GameState,
): PlayerLoanState {
  const totalRounds = state.totalRounds || 32;
  const type: LoanType = loan.type || 'simples';
  const id =
    loan.id ||
    `loan_s${loan.startSeason}_${player.id}_${loan.originClubId}_${loan.loanClubId}`;
  const originClub = state.clubs[loan.originClubId];
  const loanClub = state.clubs[loan.loanClubId];

  return {
    ...loan,
    id,
    type,
    startRound: loan.startRound ?? 1,
    endRound: loan.endRound ?? totalRounds,
    wageSharePct: clamp(loan.wageSharePct ?? 0.65, 0, 1),
    loanFee: Math.max(0, Math.round(loan.loanFee ?? 0)),
    buyFee: Math.max(0, Math.round(loan.buyFee ?? 0)),
    buyInstallmentSeasons: loan.buyInstallmentSeasons ?? 1,
    sellOnPct: clamp(Math.round(loan.sellOnPct ?? 0), 0, 30),
    optionDeadlineSeason:
      type === 'opcao_compra' ? (loan.optionDeadlineSeason ?? loan.endSeason) : loan.optionDeadlineSeason,
    optionDeadlineRound:
      type === 'opcao_compra'
        ? (loan.optionDeadlineRound ?? Math.max(1, totalRounds - 2))
        : loan.optionDeadlineRound,
    optionDecision:
      type === 'opcao_compra' ? (loan.optionDecision ?? 'pendente') : loan.optionDecision,
    obligationCondition:
      type === 'obrigacao_compra'
        ? (loan.obligationCondition ?? buildObligationCondition('sem_condicao', 1))
        : loan.obligationCondition,
    status: loan.status || 'ativo',
    matchesPlayed: loan.matchesPlayed ?? 0,
    startsPlayed: loan.startsPlayed ?? 0,
    teamMatchesSinceStart: loan.teamMatchesSinceStart ?? 0,
    goalsDuringLoan: loan.goalsDuringLoan ?? 0,
    assistsDuringLoan: loan.assistsDuringLoan ?? 0,
    lastTrackedSeason: loan.lastTrackedSeason ?? state.season,
    lastTrackedRound: loan.lastTrackedRound ?? Math.max(0, state.currentRound - 1),
    lastSeasonMatchesSnapshot: loan.lastSeasonMatchesSnapshot ?? player.seasonStats.matches,
    lastSeasonGoalsSnapshot: loan.lastSeasonGoalsSnapshot ?? player.seasonStats.goals,
    lastSeasonAssistsSnapshot: loan.lastSeasonAssistsSnapshot ?? player.seasonStats.assists,
    originLeagueIdAtStart: loan.originLeagueIdAtStart ?? originClub?.leagueId,
    loanLeagueIdAtStart: loan.loanLeagueIdAtStart ?? loanClub?.leagueId,
  };
}

/**
 * Ensures backward-compatible migration for all saves loaded from IndexedDB or localStorage.
 */
export function migrateLoanSystemState(state: GameState): GameState {
  const withEco = state.ecosystem ? state : migrateFootballEcosystemState(state);
  const withNeg = migrateNegotiationState(withEco);

  const processedIds = Array.isArray(withNeg.negotiations?.processedLoanEventIds)
    ? withNeg.negotiations!.processedLoanEventIds
    : [];

  let playersChanged = false;
  let nextPlayers: Record<string, Player> | null = null;

  for (const pid in withNeg.players) {
    const p = withNeg.players[pid];
    if (!p.activeLoan) continue;

    const originExists = Boolean(withNeg.clubs[p.activeLoan.originClubId]);
    const destExists = Boolean(withNeg.clubs[p.activeLoan.loanClubId]);
    if (!originExists || !destExists || !isPlayerActive(p)) {
      if (!nextPlayers) nextPlayers = { ...withNeg.players };
      nextPlayers[pid] = { ...p, activeLoan: null };
      playersChanged = true;
      continue;
    }

    const normalized = normalizePlayerLoanState(p.activeLoan, p, withNeg);
    const needsSync =
      normalized.id !== p.activeLoan.id ||
      normalized.type !== p.activeLoan.type ||
      normalized.status !== p.activeLoan.status ||
      p.clubId !== normalized.loanClubId;

    if (needsSync) {
      if (!nextPlayers) nextPlayers = { ...withNeg.players };
      nextPlayers[pid] = {
        ...p,
        clubId: normalized.loanClubId,
        activeLoan: normalized,
      };
      playersChanged = true;
    }
  }

  const negNeedsUpdate = !Array.isArray(withNeg.negotiations?.processedLoanEventIds);
  if (!playersChanged && !negNeedsUpdate) {
    return withNeg;
  }

  return {
    ...withNeg,
    players: playersChanged && nextPlayers ? nextPlayers : withNeg.players,
    negotiations: withNeg.negotiations
      ? {
          ...withNeg.negotiations,
          processedLoanEventIds: processedIds,
        }
      : withNeg.negotiations,
  };
}

function hasProcessedLoanEvent(state: GameState, eventKey: string): boolean {
  return Boolean(state.negotiations?.processedLoanEventIds?.includes(eventKey));
}

function recordProcessedLoanEvent(state: GameState, eventKey: string): GameState {
  const withNeg = migrateNegotiationState(state);
  const existing = withNeg.negotiations!.processedLoanEventIds || [];
  if (existing.includes(eventKey)) return withNeg;
  return {
    ...withNeg,
    negotiations: {
      ...withNeg.negotiations!,
      processedLoanEventIds: [eventKey, ...existing].slice(0, 400),
    },
  };
}

function getPlayerSquadImportance(player: Player, club: Club, allPlayers: Record<string, Player>): {
  rankInPosition: number;
  isKeyStarter: boolean;
  isSurplus: boolean;
} {
  const samePos = Object.values(allPlayers)
    .filter((p) => p.clubId === club.id && isSeniorSquadPlayer(p) && p.position === player.position)
    .sort((a, b) => b.overall - a.overall);
  const rank = Math.max(1, samePos.findIndex((p) => p.id === player.id) + 1);
  const isKeyStarter =
    !player.isTransferListed &&
    ((rank === 1 && player.overall >= club.reputation + 1) ||
      (club.tactics.starterIds.includes(player.id) && player.overall >= club.reputation + 2));
  const isSurplus =
    player.isTransferListed ||
    (rank >= 3 && player.overall < club.reputation - 2) ||
    (player.age <= 21 && rank >= 2);
  return { rankInPosition: rank, isKeyStarter, isSurplus };
}

export function getDefaultLoanOfferTerms(
  state: GameState,
  player: Player,
  direction: 'in' | 'out',
  type: LoanType = 'simples',
  targetClubId?: string,
): LoanOfferTerms {
  const totalRounds = state.totalRounds || 32;
  let suggestedShare = direction === 'in' ? 0.7 : 0.65;
  if (direction === 'out' && targetClubId) {
    const dest = getEligibleLoanDestinations(state, player.id).find((d) => d.club.id === targetClubId);
    if (dest) suggestedShare = dest.suggestedWageSharePct;
  }

  const baseLoanFee =
    type === 'simples'
      ? direction === 'in'
        ? roundMoneyNice(player.marketValue * (player.isTransferListed ? 0.03 : 0.06))
        : roundMoneyNice(player.marketValue * 0.03)
      : type === 'opcao_compra'
        ? roundMoneyNice(player.marketValue * 0.06)
        : roundMoneyNice(player.marketValue * 0.04);

  const defaultBuyFee =
    type === 'opcao_compra'
      ? roundMoneyNice(player.marketValue * 1.08)
      : type === 'obrigacao_compra'
        ? roundMoneyNice(player.marketValue * 1.0)
        : 0;

  return {
    type,
    durationSeasons: 1,
    loanFee: baseLoanFee,
    wageSharePct: suggestedShare,
    buyFee: defaultBuyFee,
    buyInstallmentSeasons: 1,
    sellOnPct: type === 'simples' ? 0 : 10,
    optionDeadlineRound: Math.max(1, totalRounds - 2),
    obligationConditionType: type === 'obrigacao_compra' ? 'jogos' : undefined,
    obligationTargetValue: type === 'obrigacao_compra' ? 12 : undefined,
  };
}

export interface LoanProposalEvaluation {
  accepted: boolean;
  reason: string;
  counterTerms?: LoanOfferTerms;
  relationshipLabel: string;
  warning?: string;
}

/**
 * Evaluates a loan proposal (simple, buy option, or buy obligation) integrating
 * age/potential, squad importance, contract viability, sporting need,
 * financial capacity, and club-to-club relationship & rivalry.
 */
export function evaluateLoanProposal(params: {
  state: GameState;
  playerId: string;
  targetClubId: string;
  direction: 'in' | 'out';
  terms: LoanOfferTerms;
}): LoanProposalEvaluation {
  const { state, playerId, targetClubId, direction, terms } = params;
  const player = state.players[playerId];
  const targetClub = state.clubs[targetClubId];
  const otherClubId =
    direction === 'in' ? (player?.clubId || '') : targetClubId;
  const relRecord = otherClubId ? getClubRelationship(state, otherClubId) : null;
  const relationshipLabel = relRecord
    ? getRelationshipQualitativeStatus(relRecord.score).label
    : 'Neutra';

  if (!player || !isSeniorSquadPlayer(player) || !player.clubId) {
    return {
      accepted: false,
      reason: 'Atleta indisponível para negociação de empréstimo no elenco profissional.',
      relationshipLabel,
    };
  }
  if (player.activeLoan) {
    return {
      accepted: false,
      reason: `${player.name} já cumpre empréstimo até o fim da Temporada ${player.activeLoan.endSeason}.`,
      relationshipLabel,
    };
  }

  const originClub = state.clubs[player.clubId];
  if (!originClub || !targetClub || targetClub.id === originClub.id) {
    return {
      accepted: false,
      reason: 'Clube selecionado é inválido para esta operação.',
      relationshipLabel,
    };
  }

  if (terms.durationSeasons !== 1 && terms.durationSeasons !== 2) {
    return {
      accepted: false,
      reason: 'A duração do empréstimo deve ser de 1 ou 2 temporadas.',
      relationshipLabel,
    };
  }

  // Contract viability checks
  const remainingContract = Math.max(1, player.contractYears);
  if (terms.durationSeasons > remainingContract) {
    return {
      accepted: false,
      reason: `Vínculo atual (${remainingContract} temporada${remainingContract > 1 ? 's' : ''}) não comporta empréstimo de ${terms.durationSeasons} temporadas.`,
      relationshipLabel,
    };
  }

  const share = clamp(terms.wageSharePct, 0, 1);
  const loanFee = Math.max(0, Math.round(terms.loanFee));
  const buyFee = terms.type === 'simples' ? 0 : Math.max(0, Math.round(terms.buyFee ?? 0));
  const buyInstallments = clamp(terms.buyInstallmentSeasons || 1, 1, 3) as 1 | 2 | 3;
  const sellOnPct = terms.type === 'simples' ? 0 : clamp(Math.round(terms.sellOnPct || 0), 0, 25);

  if (terms.type !== 'simples' && buyFee < 50_000) {
    return {
      accepted: false,
      reason: 'Defina um valor de compra válido para empréstimos com opção ou obrigação.',
      relationshipLabel,
    };
  }

  // Squad integrity floors
  const originSquad = Object.values(state.players).filter(
    (p) => p.clubId === originClub.id && isSeniorSquadPlayer(p),
  );
  const targetSquad = Object.values(state.players).filter(
    (p) => p.clubId === targetClub.id && isSeniorSquadPlayer(p),
  );

  if (originSquad.length <= MIN_PROFESSIONAL_SQUAD_SIZE) {
    return {
      accepted: false,
      reason: `${originClub.shortName} não pode emprestar com elenco no limite mínimo (${originSquad.length}/${MIN_PROFESSIONAL_SQUAD_SIZE + 1}+ atletas necessários).`,
      relationshipLabel,
    };
  }
  const releaseCheck = canClubReleaseSeniorPlayer(
    originSquad,
    player,
    state.currentRound,
    state.season,
  );
  if (!releaseCheck.allowed) {
    return {
      accepted: false,
      reason: `${originClub.shortName} não pode emprestar ${player.name}: o elenco ficaria com apenas ${releaseCheck.eligibleAfter} profissionais aptos a jogar (mínimo: 11).`,
      relationshipLabel,
    };
  }
  const gkReleaseCheck = evaluateGoalkeeperProtectionAfterMove({
    currentSquad: originSquad,
    outgoingPlayer: player,
    currentRound: state.currentRound,
    currentSeason: state.season,
    requirePreferredDepth: true,
  });
  if (!gkReleaseCheck.allowed) {
    return {
      accepted: false,
      reason:
        gkReleaseCheck.reason === 'below_preferred_depth'
          ? `${originClub.shortName} precisa manter ao menos ${PREFERRED_MIN_GOALKEEPERS} goleiros no elenco principal.`
          : `${originClub.shortName} não pode emprestar ${player.name}: o elenco ficaria sem goleiro apto a jogar (mínimo: 1).`,
      relationshipLabel,
    };
  }
  if (targetSquad.length >= MAX_PROFESSIONAL_SQUAD_FOR_LOAN) {
    return {
      accepted: false,
      reason: `O elenco do ${targetClub.name} já atingiu o limite máximo para receber empréstimos (${MAX_PROFESSIONAL_SQUAD_FOR_LOAN} atletas).`,
      relationshipLabel,
    };
  }

  // Immediate financial viability for the borrowing club
  const weeklyDestCost = Math.round(player.wage * share);
  if (loanFee > targetClub.balance) {
    return {
      accepted: false,
      reason: `${targetClub.shortName} não possui saldo em caixa suficiente para pagar a taxa de empréstimo de ${formatMoney(loanFee)}.`,
      relationshipLabel,
    };
  }
  if (targetClub.id === state.userClubId && loanFee > targetClub.transferBudget) {
    return {
      accepted: false,
      reason: `Orçamento de transferências insuficiente para a taxa de empréstimo (${formatMoney(loanFee)}).`,
      relationshipLabel,
    };
  }
  if (targetClub.balance < loanFee + weeklyDestCost * 6) {
    return {
      accepted: false,
      reason: `${targetClub.shortName} não possui fluxo de caixa para cobrir a taxa e a parcela salarial acordada.`,
      relationshipLabel,
    };
  }

  // Check obligation financial feasibility so neither club commits to an impossible mandatory buyout
  if (terms.type === 'obrigacao_compra') {
    const upfrontBuy = Math.round(buyFee / buyInstallments);
    const maxFeasibleUpfront = Math.max(
      targetClub.transferBudget * 1.45,
      targetClub.balance * 0.85,
      targetClub.reputation * 65_000,
    );
    if (upfrontBuy > maxFeasibleUpfront) {
      return {
        accepted: false,
        reason: `O compromisso obrigatório de ${formatMoney(buyFee)} (${buyInstallments}x) excede a capacidade financeira projetada do ${targetClub.shortName}.`,
        relationshipLabel,
      };
    }
  }

  // Relationship and rivalry modifiers
  const relScore = relRecord?.score ?? 50;
  const rivalry = getClubRivalryLevel(originClub, targetClub);
  const relModifier = clamp((50 - relScore) * 0.0022, -0.09, 0.11); // negative = easier, positive = tougher
  const rivalryPenalty = rivalry >= 2 ? 0.12 : rivalry === 1 ? 0.05 : 0;

  const importance = getPlayerSquadImportance(player, originClub, state.players);
  const potentialUpside = Math.max(0, player.potential - player.overall);
  const youthFactor = player.age <= 22 && potentialUpside >= 4 ? 0.1 : 0;

  const samePosAtTarget = targetSquad.filter((p) => p.position === player.position);
  const targetMinNeeded = player.position === 'GOL' ? 2 : player.position === 'ZAG' ? 4 : 2;
  const targetPosNeed = Math.max(0, targetMinNeeded - samePosAtTarget.length);
  const targetAvgPosOvr =
    samePosAtTarget.length > 0
      ? samePosAtTarget.reduce((sum, p) => sum + p.overall, 0) / samePosAtTarget.length
      : targetClub.reputation - 4;
  const sportingFitBonus =
    (targetPosNeed > 0 ? 0.08 : 0) + (player.overall >= targetAvgPosOvr + 2 ? 0.07 : 0);

  // =========================================================================
  // DIRECTION: OUTGOING LOAN (User club loaning a player OUT to AI targetClub)
  // =========================================================================
  if (direction === 'out') {
    const destOption = getEligibleLoanDestinations(state, playerId).find(
      (d) => d.club.id === targetClub.id,
    );

    // Severe rivalry + bad relationship can make AI club reject helping user develop a jewel
    if (rivalry >= 2 && relScore < 35 && terms.type === 'simples') {
      return {
        accepted: false,
        reason: `Devido à rivalidade e relação desgastada, o ${targetClub.shortName} só aceita receber ${player.name} se houver cláusula de compra definitiva.`,
        relationshipLabel,
      };
    }

    const baseMaxShare = destOption ? destOption.maxWageSharePct : 0.7;
    const maxWillingShare =
      Math.round(
        clamp(
          baseMaxShare - relModifier * 0.5 - rivalryPenalty * 0.4 + (terms.type === 'opcao_compra' ? 0.05 : 0),
          0.4,
          1.0,
        ) * 20,
      ) / 20;

    const maxWillingLoanFee = roundMoneyNice(
      Math.min(
        targetClub.balance * 0.22,
        player.marketValue *
          clamp(
            0.06 + sportingFitBonus - relModifier * 0.35 + (terms.type === 'opcao_compra' ? 0.03 : 0),
            0.02,
            0.14,
          ),
      ),
    );

    if (share > maxWillingShare + 0.001) {
      return {
        accepted: false,
        reason: `${targetClub.shortName} aceita arcar com até ${Math.round(maxWillingShare * 100)}% do salário de ${player.name}.`,
        counterTerms: {
          ...terms,
          wageSharePct: maxWillingShare,
          loanFee: Math.min(loanFee, maxWillingLoanFee),
        },
        relationshipLabel,
      };
    }

    const outFeeTolerance = Math.min(25_000, Math.round(maxWillingLoanFee * 0.03));
    if (loanFee > maxWillingLoanFee + outFeeTolerance) {
      return {
        accepted: false,
        reason: `${targetClub.shortName} considera a taxa de empréstimo alta e topa pagar até ${formatMoney(maxWillingLoanFee)}.`,
        counterTerms: {
          ...terms,
          loanFee: maxWillingLoanFee,
        },
        relationshipLabel,
      };
    }

    if (terms.type === 'opcao_compra') {
      const maxOptionBuy = roundMoneyNice(
        player.marketValue * clamp(1.22 + youthFactor + sportingFitBonus - relModifier, 0.95, 1.45),
      );
      if (buyFee > maxOptionBuy) {
        return {
          accepted: false,
          reason: `${targetClub.shortName} considera a opção de compra fora da realidade e propõe fixá-la em ${formatMoney(maxOptionBuy)}.`,
          counterTerms: {
            ...terms,
            buyFee: maxOptionBuy,
          },
          relationshipLabel,
        };
      }
    }

    if (terms.type === 'obrigacao_compra') {
      const maxObligationBuy = roundMoneyNice(
        Math.min(
          targetClub.balance * 0.7 + targetClub.transferBudget * 0.9,
          player.marketValue * clamp(1.06 + youthFactor * 0.8 + sportingFitBonus - relModifier - sellOnPct * 0.006, 0.82, 1.28),
        ),
      );

      // AI refuses unconditional obligation on older/low-fit players
      if (terms.obligationConditionType === 'sem_condicao' && player.overall < targetAvgPosOvr) {
        return {
          accepted: false,
          reason: `${targetClub.shortName} exige uma meta esportiva (como número mínimo de jogos) para aceitar obrigação de compra.`,
          counterTerms: {
            ...terms,
            buyFee: Math.min(buyFee, maxObligationBuy),
            obligationConditionType: 'jogos',
            obligationTargetValue: 14,
          },
          relationshipLabel,
        };
      }

      if (buyFee > maxObligationBuy) {
        return {
          accepted: false,
          reason: `${targetClub.shortName} só assume obrigação de compra até ${formatMoney(maxObligationBuy)}.`,
          counterTerms: {
            ...terms,
            buyFee: maxObligationBuy,
          },
          relationshipLabel,
        };
      }
    }

    return {
      accepted: true,
      reason: `${targetClub.name} aceitou os termos de ${LOAN_TYPE_LABELS[terms.type].toLowerCase()} por ${player.name}!`,
      relationshipLabel,
    };
  }

  // =========================================================================
  // DIRECTION: INCOMING LOAN (User club borrowing FROM AI originClub)
  // =========================================================================
  if (importance.isKeyStarter && terms.type !== 'obrigacao_compra') {
    return {
      accepted: false,
      reason: `${originClub.name} considera ${player.name} peça-chave do elenco e só libera por empréstimo com obrigação de compra (ou venda definitiva).`,
      relationshipLabel,
    };
  }

  if (rivalry >= 2 && relScore < 40 && terms.type === 'simples') {
    return {
      accepted: false,
      reason: `${originClub.shortName} recusa ceder ${player.name} em empréstimo simples a um rival direto sem cláusula de compra.`,
      relationshipLabel,
    };
  }

  // Contract expiration caution: origin club resists simple loan in last contract year unless surplus/transfer-listed
  if (terms.type === 'simples' && remainingContract <= 1 && !importance.isSurplus) {
    const requiredExitFee = roundMoneyNice(player.marketValue * 0.14);
    if (loanFee < requiredExitFee) {
      return {
        accepted: false,
        reason: `Com apenas 1 ano de contrato restante, o ${originClub.shortName} pede taxa de ${formatMoney(requiredExitFee)} ou inclusão de opção/obrigação de compra.`,
        counterTerms: {
          ...terms,
          loanFee: requiredExitFee,
        },
        relationshipLabel,
      };
    }
  }

  const requiredShare =
    Math.round(
      clamp(
        0.55 +
          (player.overall >= originClub.reputation ? 0.15 : 0) +
          (player.age <= 22 && !player.isTransferListed ? 0.08 : 0) -
          (player.isTransferListed ? 0.15 : 0) +
          (terms.durationSeasons === 2 ? 0.05 : 0) +
          relModifier * 0.6 +
          rivalryPenalty * 0.5 -
          (terms.type === 'obrigacao_compra' ? 0.08 : 0),
        0.4,
        1.0,
      ) * 20,
    ) / 20;

  const baseLoanFeePct =
    terms.type === 'simples'
      ? importance.isSurplus
        ? 0.02
        : 0.07
      : terms.type === 'opcao_compra'
        ? 0.06
        : 0.04;

  const requiredLoanFee = roundMoneyNice(
    player.marketValue *
      clamp(
        baseLoanFeePct +
          (terms.durationSeasons === 2 ? 0.03 : 0) +
          youthFactor * 0.35 +
          relModifier * 0.35 +
          rivalryPenalty * 0.3 -
          (player.isTransferListed ? 0.03 : 0),
        0,
        0.18,
      ),
  );

  // Condition hardness factor for obligation
  let conditionPremium = 0;
  if (terms.type === 'obrigacao_compra') {
    const condType = terms.obligationConditionType ?? 'jogos';
    const condTarget = terms.obligationTargetValue ?? (condType === 'jogos' ? 12 : condType === 'participacao_pct' ? 55 : 1);
    if (condType === 'jogos') {
      conditionPremium = condTarget >= 20 ? 0.09 : condTarget >= 14 ? 0.04 : 0;
    } else if (condType === 'participacao_pct') {
      conditionPremium = condTarget >= 70 ? 0.09 : condTarget >= 55 ? 0.04 : 0;
    } else if (condType === 'permanencia_divisao') {
      conditionPremium = 0.03;
    } else {
      conditionPremium = -0.05; // unconditional obligation gives buyer a discount
    }
  }

  const sellOnDiscount = sellOnPct * 0.005;
  const installmentPremium = (buyInstallments - 1) * 0.04;

  const requiredBuyFee =
    terms.type === 'simples'
      ? 0
      : roundMoneyNice(
          player.marketValue *
            clamp(
              (terms.type === 'opcao_compra' ? 1.08 : 0.98) +
                youthFactor +
                conditionPremium +
                installmentPremium +
                relModifier +
                rivalryPenalty -
                sellOnDiscount -
                (player.isTransferListed ? 0.1 : 0),
              0.82,
              1.48,
            ),
        );

  const feeTolerance = Math.min(25_000, Math.round(requiredLoanFee * 0.03));
  const buyTolerance = Math.min(50_000, Math.round(requiredBuyFee * 0.03));
  const shareShort = share + 0.001 < requiredShare;
  const feeShort = loanFee + feeTolerance < requiredLoanFee;
  const buyShort = terms.type !== 'simples' && buyFee + buyTolerance < requiredBuyFee;

  if (shareShort || feeShort || buyShort) {
    const reasons: string[] = [];
    if (shareShort) reasons.push(`mínimo de ${Math.round(requiredShare * 100)}% do salário`);
    if (feeShort) reasons.push(`taxa de ${formatMoney(requiredLoanFee)}`);
    if (buyShort) {
      reasons.push(
        `${terms.type === 'opcao_compra' ? 'opção' : 'obrigação'} de compra a partir de ${formatMoney(requiredBuyFee)}`,
      );
    }
    return {
      accepted: false,
      reason: `${originClub.shortName} apresentou contraproposta exigindo ${reasons.join(', ')}.`,
      counterTerms: {
        ...terms,
        wageSharePct: Math.max(share, requiredShare),
        loanFee: Math.max(loanFee, requiredLoanFee),
        buyFee: terms.type === 'simples' ? 0 : Math.max(buyFee, requiredBuyFee),
      },
      relationshipLabel,
    };
  }

  const modalityPhrase =
    terms.type === 'simples'
      ? 'empréstimo simples'
      : `empréstimo (${LOAN_TYPE_LABELS[terms.type].toLowerCase()})`;

  return {
    accepted: true,
    reason: `${originClub.name} aprovou o ${modalityPhrase} de ${player.name} ao ${targetClub.shortName}!`,
    relationshipLabel,
  };
}

/**
 * Executes an approved loan agreement (simple, with buy option, or with buy obligation).
 * Never accounts for permanent buyFee upfront — only the upfront loanFee (if > 0) is settled now.
 */
export function executeLoanAgreement(params: {
  state: GameState;
  playerId: string;
  targetClubId: string;
  terms: LoanOfferTerms;
}): { state: GameState; ok: boolean; message: string } {
  const migrated = migrateLoanSystemState(params.state);
  const player = migrated.players[params.playerId];
  const targetClub = migrated.clubs[params.targetClubId];

  if (!player || !isSeniorSquadPlayer(player) || !player.clubId) {
    return { state: migrated, ok: false, message: 'Atleta indisponível para empréstimo.' };
  }
  if (!targetClub || targetClub.id === player.clubId) {
    return { state: migrated, ok: false, message: 'Clube de destino inválido.' };
  }
  if (player.activeLoan) {
    return { state: migrated, ok: false, message: 'Atleta já está emprestado.' };
  }

  const winCheck = canExecuteMarketOperation(migrated, 'loan');
  if (!winCheck.allowed) {
    return {
      state: migrated,
      ok: false,
      message: winCheck.reason || 'Janela de transferências fechada para novos empréstimos.',
    };
  }

  const originClub = migrated.clubs[player.clubId];
  if (!originClub) {
    return { state: migrated, ok: false, message: 'Clube de origem não encontrado.' };
  }

  const originSquadBefore = Object.values(migrated.players).filter(
    (p) => p.clubId === originClub.id && isSeniorSquadPlayer(p),
  );
  const targetSquadBefore = Object.values(migrated.players).filter(
    (p) => p.clubId === targetClub.id && isSeniorSquadPlayer(p),
  );
  if (originSquadBefore.length <= MIN_PROFESSIONAL_SQUAD_SIZE) {
    return {
      state: migrated,
      ok: false,
      message: `${originClub.shortName} não pode emprestar: o elenco precisa manter ao menos ${MIN_PROFESSIONAL_SQUAD_SIZE} profissionais.`,
    };
  }
  const execReleaseCheck = canClubReleaseSeniorPlayer(
    originSquadBefore,
    player,
    migrated.currentRound,
    migrated.season,
  );
  if (!execReleaseCheck.allowed) {
    return {
      state: migrated,
      ok: false,
      message: `${originClub.shortName} não pode emprestar ${player.name}: o elenco ficaria com apenas ${execReleaseCheck.eligibleAfter} profissionais aptos a jogar (mínimo: 11).`,
    };
  }
  const execGkReleaseCheck = evaluateGoalkeeperProtectionAfterMove({
    currentSquad: originSquadBefore,
    outgoingPlayer: player,
    currentRound: migrated.currentRound,
    currentSeason: migrated.season,
    requirePreferredDepth: true,
  });
  if (!execGkReleaseCheck.allowed) {
    return {
      state: migrated,
      ok: false,
      message:
        execGkReleaseCheck.reason === 'below_preferred_depth'
          ? `${originClub.shortName} precisa manter ao menos ${PREFERRED_MIN_GOALKEEPERS} goleiros no elenco.`
          : `${originClub.shortName} não pode emprestar ${player.name}: o elenco ficaria sem goleiro apto a jogar.`,
    };
  }
  if (targetSquadBefore.length >= MAX_PROFESSIONAL_SQUAD_FOR_LOAN) {
    return {
      state: migrated,
      ok: false,
      message: `${targetClub.name} atingiu o limite máximo do elenco para empréstimos (${MAX_PROFESSIONAL_SQUAD_FOR_LOAN} atletas).`,
    };
  }

  const maxAllowedEndSeason = migrated.season + Math.max(1, player.contractYears) - 1;
  const requestedEnd = migrated.season + params.terms.durationSeasons - 1;
  const endSeason = clamp(requestedEnd, migrated.season, maxAllowedEndSeason);
  const wageSharePct = clamp(params.terms.wageSharePct, 0, 1);
  const loanFee = Math.max(0, Math.round(params.terms.loanFee));
  const buyFee = params.terms.type === 'simples' ? 0 : Math.max(0, Math.round(params.terms.buyFee ?? 0));
  const buyInstallmentSeasons =
    params.terms.type === 'simples'
      ? 1
      : (clamp(params.terms.buyInstallmentSeasons || 1, 1, 3) as 1 | 2 | 3);
  const sellOnPct =
    params.terms.type === 'simples' ? 0 : clamp(Math.round(params.terms.sellOnPct || 0), 0, 25);

  if (loanFee > targetClub.balance) {
    return {
      state: migrated,
      ok: false,
      message: `${targetClub.shortName} não tem saldo suficiente para a taxa de empréstimo.`,
    };
  }
  if (targetClub.id === migrated.userClubId && loanFee > targetClub.transferBudget) {
    return {
      state: migrated,
      ok: false,
      message: 'Orçamento de transferências insuficiente para a taxa de empréstimo.',
    };
  }

  const totalRounds = migrated.totalRounds || 32;
  const loanId = `loan_s${migrated.season}_r${migrated.currentRound}_${player.id}_${targetClub.id}`;
  const optionDeadlineRound =
    params.terms.type === 'opcao_compra'
      ? clamp(params.terms.optionDeadlineRound ?? Math.max(1, totalRounds - 2), 1, totalRounds)
      : undefined;

  const obligationCondition =
    params.terms.type === 'obrigacao_compra'
      ? buildObligationCondition(
          params.terms.obligationConditionType ?? 'jogos',
          params.terms.obligationTargetValue,
        )
      : undefined;

  const activeLoan: PlayerLoanState = {
    id: loanId,
    type: params.terms.type,
    originClubId: originClub.id,
    originClubName: originClub.name,
    loanClubId: targetClub.id,
    loanClubName: targetClub.name,
    startSeason: migrated.season,
    startRound: migrated.currentRound,
    endSeason,
    endRound: totalRounds,
    wageSharePct,
    loanFee,
    buyFee,
    buyInstallmentSeasons,
    sellOnPct,
    optionDeadlineSeason: params.terms.type === 'opcao_compra' ? endSeason : undefined,
    optionDeadlineRound,
    optionDecision: params.terms.type === 'opcao_compra' ? 'pendente' : undefined,
    obligationCondition,
    status: 'ativo',
    matchesPlayed: 0,
    startsPlayed: 0,
    teamMatchesSinceStart: 0,
    goalsDuringLoan: 0,
    assistsDuringLoan: 0,
    lastTrackedSeason: migrated.season,
    lastTrackedRound: Math.max(0, migrated.currentRound - 1),
    lastSeasonMatchesSnapshot: player.seasonStats.matches,
    lastSeasonGoalsSnapshot: player.seasonStats.goals,
    lastSeasonAssistsSnapshot: player.seasonStats.assists,
    originLeagueIdAtStart: originClub.leagueId,
    loanLeagueIdAtStart: targetClub.leagueId,
  };

  const clauseSummary =
    params.terms.type === 'opcao_compra'
      ? ` Opção de compra fixada em ${formatMoney(buyFee)} até Rodada ${optionDeadlineRound} (T${endSeason}).`
      : params.terms.type === 'obrigacao_compra'
        ? ` Obrigação de compra de ${formatMoney(buyFee)} (${obligationCondition?.label}).`
        : '';

  const event: PlayerTransferEvent = {
    id: `tr_${loanId}`,
    season: migrated.season,
    round: migrated.currentRound,
    type: 'emprestimo',
    fromClubId: originClub.id,
    fromClubName: originClub.name,
    toClubId: targetClub.id,
    toClubName: targetClub.name,
    fee: loanFee,
    isInternational: originClub.country !== targetClub.country,
    solidarityDistributed: 0,
  };

  const milestone: PlayerCareerMilestone = {
    id: `ms_${loanId}`,
    season: migrated.season,
    round: migrated.currentRound,
    kind: 'emprestimo',
    title: `Emprestado ao ${targetClub.shortName}`,
    detail: `Cedido pelo ${originClub.shortName} até o fim da Temp. ${endSeason} (${Math.round(wageSharePct * 100)}% do salário).${clauseSummary}`,
    clubId: targetClub.id,
    clubName: targetClub.name,
  };

  const updatedPlayer: Player = {
    ...player,
    clubId: targetClub.id,
    isTransferListed: false,
    activeLoan,
    transferHistory: appendTransferEvent(player.transferHistory, event),
    careerMilestones: appendCareerMilestone(player.careerMilestones, milestone),
  };

  const nextPlayers: Record<string, Player> = {
    ...migrated.players,
    [player.id]: updatedPlayer,
  };

  const originSquad = Object.values(nextPlayers).filter(
    (p) => p.clubId === originClub.id && isSeniorSquadPlayer(p),
  );
  const targetSquad = Object.values(nextPlayers).filter(
    (p) => p.clubId === targetClub.id && isSeniorSquadPlayer(p),
  );
  const originLineup = autoPickBestLineup(originSquad, originClub.tactics.formation, migrated.currentRound, migrated.season);
  const targetLineup = autoPickBestLineup(targetSquad, targetClub.tactics.formation, migrated.currentRound, migrated.season);

  const nextClubs: Record<string, Club> = {
    ...migrated.clubs,
    [originClub.id]: {
      ...originClub,
      balance: originClub.balance + loanFee,
      transferBudget:
        originClub.transferBudget +
        (originClub.id === migrated.userClubId ? loanFee : Math.round(loanFee * 0.75)),
      tactics: {
        ...originClub.tactics,
        starterIds: originLineup.starterIds,
        benchIds: originLineup.benchIds,
      },
    },
    [targetClub.id]: {
      ...targetClub,
      balance: targetClub.balance - loanFee,
      transferBudget: targetClub.transferBudget - loanFee,
      tactics: {
        ...targetClub.tactics,
        starterIds: targetLineup.starterIds,
        benchIds: targetLineup.benchIds,
      },
    },
  };

  const nextFinances: FinancialRecord[] = [...migrated.finances];
  if (loanFee > 0) {
    if (targetClub.id === migrated.userClubId) {
      nextFinances.unshift({
        id: `fin_loan_fee_out_${loanId}`,
        season: migrated.season,
        round: migrated.currentRound,
        category: 'Taxa de Empréstimo',
        description: `Taxa de empréstimo por ${player.name} (${originClub.shortName})`,
        amount: -loanFee,
      });
    } else if (originClub.id === migrated.userClubId) {
      nextFinances.unshift({
        id: `fin_loan_fee_in_${loanId}`,
        season: migrated.season,
        round: migrated.currentRound,
        category: 'Taxa de Empréstimo',
        description: `Taxa recebida pelo empréstimo de ${player.name} (${targetClub.shortName})`,
        amount: loanFee,
      });
    }
  }

  let nextState: GameState = {
    ...migrated,
    players: nextPlayers,
    clubs: nextClubs,
    finances: nextFinances.slice(0, 90),
  };

  // Clear any pending transfer negotiation session for this player
  if (nextState.negotiations?.sessions[player.id]) {
    const restSessions = { ...nextState.negotiations.sessions };
    delete restSessions[player.id];
    nextState = {
      ...nextState,
      negotiations: {
        ...nextState.negotiations,
        sessions: restSessions,
      },
    };
  }

  // Positive club-to-club relationship update when user is involved
  if (originClub.id === migrated.userClubId || targetClub.id === migrated.userClubId) {
    const partnerId = originClub.id === migrated.userClubId ? targetClub.id : originClub.id;
    const prevRel = getClubRelationship(nextState, partnerId);
    nextState = adjustNegotiationRelationship(
      nextState,
      'club',
      partnerId,
      4,
      { completedDeals: prevRel.completedDeals + 1 },
    );

    const article = createEcosystemNewsArticle({
      id: `news_${loanId}`,
      season: migrated.season,
      round: migrated.currentRound,
      category: 'mercado',
      outlet: 'Portal Mercado FC',
      headline: `${LOAN_TYPE_LABELS[params.terms.type]}: ${player.name} reforça o ${targetClub.shortName}`,
      summary: `O ${originClub.name} acertou o empréstimo de ${player.name} (${player.position}) ao ${targetClub.name} até a Temp. ${endSeason}, com ${Math.round(wageSharePct * 100)}% do salário coberto pelo destino${loanFee > 0 ? ` e taxa de ${formatMoney(loanFee)}` : ''}.${clauseSummary}`,
      relatedClubId: migrated.userClubId,
      relatedPlayerId: player.id,
      isBreaking: params.terms.type !== 'simples' || player.overall >= 76,
    });
    nextState = {
      ...nextState,
      newsFeed: prependNewsArticles(nextState.newsFeed, [article]),
    };
  }

  return {
    state: nextState,
    ok: true,
    message: `${player.name} emprestado ao ${targetClub.name} (${LOAN_TYPE_LABELS[params.terms.type]}) até a Temp. ${endSeason}.`,
  };
}

function buildLoanHistoryEntry(
  loan: PlayerLoanState,
  player: Player,
  endSeason: number,
  endRound: number,
  outcome: LoanHistoryEntry['outcome'],
  finalFeePaid: number,
): LoanHistoryEntry {
  return {
    id: `lh_${loan.id || `${loan.startSeason}_${player.id}`}`,
    loanId: loan.id || `loan_${loan.startSeason}_${player.id}`,
    originClubId: loan.originClubId,
    originClubName: loan.originClubName,
    loanClubId: loan.loanClubId,
    loanClubName: loan.loanClubName,
    type: loan.type || 'simples',
    startSeason: loan.startSeason,
    startRound: loan.startRound ?? 1,
    endSeason,
    endRound,
    wageSharePct: loan.wageSharePct,
    loanFee: loan.loanFee ?? 0,
    buyFee: loan.buyFee ?? 0,
    sellOnPct: loan.sellOnPct ?? 0,
    outcome,
    matchesPlayed: loan.matchesPlayed ?? 0,
    goals: loan.goalsDuringLoan ?? 0,
    assists: loan.assistsDuringLoan ?? 0,
    finalFeePaid,
    conditionSummary: loan.obligationCondition?.label,
  };
}

/**
 * Converts an active loan into a permanent transfer (either via buy option or buy obligation).
 * Strictly idempotent: guarded by processedLoanEventIds so it can NEVER execute twice.
 */
export function convertLoanToPermanentTransfer(params: {
  state: GameState;
  playerId: string;
  trigger: 'opcao' | 'obrigacao';
  seasonOverride?: number;
  roundOverride?: number;
}): { state: GameState; ok: boolean; message: string } {
  return convertLoanToPermanentTransferInternal(params, false);
}

function convertLoanToPermanentTransferInternal(
  params: {
    state: GameState;
    playerId: string;
    trigger: 'opcao' | 'obrigacao';
    seasonOverride?: number;
    roundOverride?: number;
  },
  skipMigrate: boolean,
): { state: GameState; ok: boolean; message: string } {
  const migrated = skipMigrate ? params.state : migrateLoanSystemState(params.state);
  const player = migrated.players[params.playerId];
  if (!player || !player.activeLoan) {
    return { state: migrated, ok: false, message: 'Jogador não possui empréstimo ativo.' };
  }

  const loan = normalizePlayerLoanState(player.activeLoan, player, migrated);
  const convertKey = `loan_convert_${loan.id}`;
  if (hasProcessedLoanEvent(migrated, convertKey)) {
    return {
      state: migrated,
      ok: false,
      message: 'A conversão deste empréstimo já foi processada anteriormente.',
    };
  }

  const originClub = migrated.clubs[loan.originClubId];
  const buyingClub = migrated.clubs[loan.loanClubId];
  if (!originClub || !buyingClub) {
    return { state: migrated, ok: false, message: 'Clubes do contrato de empréstimo não encontrados.' };
  }

  const totalBuyFee = Math.max(0, Math.round(loan.buyFee ?? 0));
  const installments = clamp(loan.buyInstallmentSeasons || 1, 1, 3);
  const upfrontFee = installments > 1 ? Math.round(totalBuyFee / installments) : totalBuyFee;
  const deferredFee = Math.max(0, totalBuyFee - upfrontFee);

  // For optional buyout, buyer must be able to afford the upfront payment
  if (params.trigger === 'opcao') {
    if (upfrontFee > buyingClub.balance) {
      return {
        state: migrated,
        ok: false,
        message: `${buyingClub.shortName} não possui saldo em caixa suficiente (${formatMoney(upfrontFee)} à vista) para exercer a opção de compra.`,
      };
    }
    if (buyingClub.id === migrated.userClubId && upfrontFee > buyingClub.transferBudget) {
      return {
        state: migrated,
        ok: false,
        message: `Orçamento de transferências insuficiente para exercer a opção (${formatMoney(upfrontFee)} à vista).`,
      };
    }
  }

  // Remember whether the player was already in buyingClub's starters or bench
  const wasStarter = buyingClub.tactics.starterIds.includes(player.id);
  const wasBench = buyingClub.tactics.benchIds.includes(player.id);
  const prevStarterIds = [...buyingClub.tactics.starterIds];
  const prevBenchIds = [...buyingClub.tactics.benchIds];

  // Temporarily restore clubId to originClub & clear activeLoan so applyPermanentTransferWithEcosystem
  // runs all canonical accounting (buyer debit, seller credit, exact solidarity/training comp, records).
  const stagedState: GameState = {
    ...migrated,
    players: {
      ...migrated.players,
      [player.id]: {
        ...player,
        clubId: originClub.id,
        activeLoan: null,
      },
    },
  };

  const newContractYears = clamp(player.age <= 24 ? 4 : player.age <= 29 ? 3 : 2, 2, 5);
  const transferRes = applyPermanentTransferWithEcosystem({
    state: stagedState,
    playerId: player.id,
    buyingClubId: buyingClub.id,
    fee: upfrontFee,
    contractYears: newContractYears,
    rebuildSellerLineup: false,
    addToBuyerBenchIfRoom: false,
    fullUserSellerBudget: originClub.id === migrated.userClubId,
    financesDescriptionPrefix:
      params.trigger === 'obrigacao'
        ? `Compra obrigatória (empréstimo${installments > 1 ? ` · 1/${installments}` : ''}) de`
        : `Opção de compra exercida (${installments > 1 ? `1/${installments} · ` : ''}empréstimo) por`,
  });

  let nextState = transferRes.state;

  // Settle any prior sell-on clause owed by the origin club
  if (totalBuyFee > 0) {
    nextState = settleSellOnClauseOnSale(nextState, player.id, totalBuyFee, originClub.id);
  }

  // Record installment schedule for deferred buyFee if buyInstallmentSeasons > 1
  if (installments > 1 && deferredFee > 0) {
    const seasonsRemaining = installments - 1;
    const perSeasonAmount = Math.round(deferredFee / seasonsRemaining);
    const schedule: TransferInstallmentSchedule = {
      id: `inst_${loan.id}`,
      playerId: player.id,
      playerName: player.name,
      fromClubId: buyingClub.id,
      toClubId: originClub.id,
      totalAmount: deferredFee,
      remainingAmount: deferredFee,
      perSeasonAmount,
      seasonsRemaining,
      nextDueSeason: (params.seasonOverride ?? nextState.season) + 1,
      createdSeason: params.seasonOverride ?? nextState.season,
      createdRound: params.roundOverride ?? nextState.currentRound,
    };
    nextState = {
      ...nextState,
      negotiations: {
        ...nextState.negotiations!,
        installments: [schedule, ...(nextState.negotiations?.installments || [])],
      },
    };
  }

  // Register sell-on clause agreed in the loan contract
  if ((loan.sellOnPct ?? 0) > 0) {
    const sellOnRecord: SellOnClauseRecord = {
      id: `sellon_${loan.id}`,
      playerId: player.id,
      playerName: player.name,
      holdingClubId: buyingClub.id,
      beneficiaryClubId: originClub.id,
      beneficiaryClubName: originClub.name,
      percentage: loan.sellOnPct!,
      createdSeason: params.seasonOverride ?? nextState.season,
      active: true,
    };
    nextState = {
      ...nextState,
      negotiations: {
        ...nextState.negotiations!,
        sellOnClauses: [sellOnRecord, ...(nextState.negotiations?.sellOnClauses || [])],
      },
    };
  }

  // Append loan history entry & preserve buyer lineup slot
  const endSeason = params.seasonOverride ?? nextState.season;
  const endRound = params.roundOverride ?? nextState.currentRound;
  const historyEntry = buildLoanHistoryEntry(
    loan,
    player,
    endSeason,
    endRound,
    params.trigger === 'obrigacao' ? 'comprado_obrigacao' : 'comprado_opcao',
    totalBuyFee,
  );
  const transferredPlayer = nextState.players[player.id];
  const updatedPlayer: Player = {
    ...transferredPlayer,
    activeLoan: null,
    loanHistory: [historyEntry, ...(transferredPlayer.loanHistory || [])],
  };

  const updatedBuyerClub = nextState.clubs[buyingClub.id];
  nextState = {
    ...nextState,
    players: {
      ...nextState.players,
      [player.id]: updatedPlayer,
    },
    clubs: {
      ...nextState.clubs,
      [buyingClub.id]: {
        ...updatedBuyerClub,
        tactics: {
          ...updatedBuyerClub.tactics,
          starterIds: wasStarter ? prevStarterIds : updatedBuyerClub.tactics.starterIds,
          benchIds: wasBench ? prevBenchIds : updatedBuyerClub.tactics.benchIds,
        },
      },
    },
  };

  // Mark conversion & trigger idempotency keys
  nextState = recordProcessedLoanEvent(nextState, convertKey);
  nextState = recordProcessedLoanEvent(nextState, `loan_trigger_${loan.id}`);

  // Update relationship and press news when user club is involved
  if (originClub.id === nextState.userClubId || buyingClub.id === nextState.userClubId) {
    const partnerId = originClub.id === nextState.userClubId ? buyingClub.id : originClub.id;
    const prevRel = getClubRelationship(nextState, partnerId);
    nextState = adjustNegotiationRelationship(
      nextState,
      'club',
      partnerId,
      4,
      { completedDeals: prevRel.completedDeals + 1 },
    );

    const headline =
      params.trigger === 'obrigacao'
        ? `Obrigação ativada! ${buyingClub.shortName} compra ${player.name} em definitivo`
        : `Opção exercida! ${buyingClub.shortName} contrata ${player.name} em definitivo`;
    const summary =
      params.trigger === 'obrigacao'
        ? `Com a meta atingida (${loan.obligationCondition?.label || 'cláusula contratual'}), o ${buyingClub.name} efetivou a compra obrigatória de ${player.name} junto ao ${originClub.name} por ${formatMoney(totalBuyFee)}${installments > 1 ? ` em ${installments}x` : ''}.`
        : `O ${buyingClub.name} exerceu a opção de compra de ${player.name} junto ao ${originClub.name} por ${formatMoney(totalBuyFee)}${installments > 1 ? ` em ${installments}x` : ''}, assinando vínculo de ${newContractYears} temporadas.`;

    nextState = {
      ...nextState,
      newsFeed: prependNewsArticles(nextState.newsFeed, [
        createEcosystemNewsArticle({
          id: `news_convert_${loan.id}`,
          season: endSeason,
          round: endRound,
          category: 'mercado',
          outlet: 'Portal Mercado FC',
          headline,
          summary,
          relatedClubId: nextState.userClubId,
          relatedPlayerId: player.id,
          isBreaking: true,
        }),
      ]),
    };
  }

  return {
    state: nextState,
    ok: true,
    message:
      params.trigger === 'obrigacao'
        ? `Obrigação ativada: ${player.name} comprado em definitivo pelo ${buyingClub.shortName} por ${formatMoney(totalBuyFee)}.`
        : `Opção exercida: ${player.name} agora pertence em definitivo ao ${buyingClub.shortName} (${formatMoney(totalBuyFee)}).`,
  };
}

/**
 * Exercises an active buy option on a loaned player before the deadline expires.
 */
export function exerciseLoanBuyOption(
  state: GameState,
  playerId: string,
): { state: GameState; ok: boolean; message: string } {
  const migrated = migrateLoanSystemState(state);
  const player = migrated.players[playerId];
  if (!player || !player.activeLoan) {
    return { state: migrated, ok: false, message: 'Este jogador não possui empréstimo ativo.' };
  }

  const loan = normalizePlayerLoanState(player.activeLoan, player, migrated);
  if (loan.type !== 'opcao_compra') {
    return { state: migrated, ok: false, message: 'Este empréstimo não possui opção de compra.' };
  }
  if (loan.optionDecision === 'exercida') {
    return { state: migrated, ok: false, message: 'A opção de compra já foi exercida.' };
  }
  if (loan.optionDecision === 'recusada') {
    return { state: migrated, ok: false, message: 'A opção de compra já foi recusada anteriormente.' };
  }
  if (loan.optionDecision === 'expirada') {
    return { state: migrated, ok: false, message: 'O prazo para exercer a opção de compra já expirou.' };
  }

  const deadlineSeason = loan.optionDeadlineSeason ?? loan.endSeason;
  const deadlineRound = loan.optionDeadlineRound ?? migrated.totalRounds;
  const expired =
    migrated.season > deadlineSeason ||
    (migrated.season === deadlineSeason && migrated.currentRound > deadlineRound);
  if (expired) {
    return {
      state: migrated,
      ok: false,
      message: `O prazo da opção de compra (Temp. ${deadlineSeason} · Rodada ${deadlineRound}) expirou.`,
    };
  }

  return convertLoanToPermanentTransfer({
    state: migrated,
    playerId,
    trigger: 'opcao',
  });
}

/**
 * Declines an active buy option (player completes the loan and returns at endSeason).
 */
export function declineLoanBuyOption(
  state: GameState,
  playerId: string,
): { state: GameState; ok: boolean; message: string } {
  const migrated = migrateLoanSystemState(state);
  const player = migrated.players[playerId];
  if (!player || !player.activeLoan) {
    return { state: migrated, ok: false, message: 'Este jogador não possui empréstimo ativo.' };
  }

  const loan = normalizePlayerLoanState(player.activeLoan, player, migrated);
  if (loan.type !== 'opcao_compra') {
    return { state: migrated, ok: false, message: 'Este empréstimo não possui opção de compra.' };
  }
  if (loan.optionDecision && loan.optionDecision !== 'pendente') {
    return { state: migrated, ok: false, message: 'A decisão sobre esta opção já foi registrada.' };
  }

  const updatedLoan: PlayerLoanState = {
    ...loan,
    optionDecision: 'recusada',
    status: 'ativo',
  };

  let nextState: GameState = {
    ...migrated,
    players: {
      ...migrated.players,
      [player.id]: {
        ...player,
        activeLoan: updatedLoan,
      },
    },
  };

  if (loan.loanClubId === migrated.userClubId || loan.originClubId === migrated.userClubId) {
    const partnerId =
      loan.loanClubId === migrated.userClubId ? loan.originClubId : loan.loanClubId;
    nextState = adjustNegotiationRelationship(nextState, 'club', partnerId, -1);
    nextState = {
      ...nextState,
      newsFeed: prependNewsArticles(nextState.newsFeed, [
        createEcosystemNewsArticle({
          id: `news_opt_decline_${loan.id}`,
          season: migrated.season,
          round: migrated.currentRound,
          category: 'mercado',
          outlet: 'Portal Mercado FC',
          headline: `${loan.loanClubName} descarta exercer opção por ${player.name}`,
          summary: `O ${loan.loanClubName} decidiu não acionar a cláusula de ${formatMoney(loan.buyFee ?? 0)} por ${player.name}, que retornará ao ${loan.originClubName} ao fim da Temporada ${loan.endSeason}.`,
          relatedClubId: migrated.userClubId,
          relatedPlayerId: player.id,
          isBreaking: false,
        }),
      ]),
    };
  }

  return {
    state: nextState,
    ok: true,
    message: `Opção de compra recusada. ${player.name} retornará ao ${loan.originClubName} ao fim da Temp. ${loan.endSeason}.`,
  };
}

/**
 * Returns a loaned player cleanly to their origin club and archives the stint in loanHistory.
 * Strictly idempotent via processedLoanEventIds.
 */
interface LoanBatchContext {
  players: Record<string, Player>;
  clubs: Record<string, Club>;
  seniorSquadsByClub: Map<string, Player[]>;
  playerOrderIndex: Map<string, number>;
  processedEventIds: string[];
  processedEventSet: Set<string>;
}

function buildSeniorSquadsByClub(players: Record<string, Player>): {
  seniorSquadsByClub: Map<string, Player[]>;
  playerOrderIndex: Map<string, number>;
} {
  const seniorSquadsByClub = new Map<string, Player[]>();
  const playerOrderIndex = new Map<string, number>();
  let idx = 0;
  for (const p of Object.values(players)) {
    playerOrderIndex.set(p.id, idx++);
    if (!p.clubId || !isSeniorSquadPlayer(p)) continue;
    let squad = seniorSquadsByClub.get(p.clubId);
    if (!squad) {
      squad = [];
      seniorSquadsByClub.set(p.clubId, squad);
    }
    squad.push(p);
  }
  return { seniorSquadsByClub, playerOrderIndex };
}

function replaceSquadPlayer(
  seniorSquadsByClub: Map<string, Player[]>,
  playerOrderIndex: Map<string, number>,
  fromClubId: string | null,
  toClubId: string | null,
  updatedPlayer: Player,
): void {
  if (fromClubId && fromClubId !== toClubId) {
    const fromSquad = seniorSquadsByClub.get(fromClubId);
    if (fromSquad) {
      const idx = fromSquad.findIndex((p) => p.id === updatedPlayer.id);
      if (idx >= 0) fromSquad.splice(idx, 1);
    }
  }
  if (!toClubId) return;
  if (!isSeniorSquadPlayer(updatedPlayer)) {
    const targetSquad = seniorSquadsByClub.get(toClubId);
    if (targetSquad) {
      const idx = targetSquad.findIndex((p) => p.id === updatedPlayer.id);
      if (idx >= 0) targetSquad.splice(idx, 1);
    }
    return;
  }
  let toSquad = seniorSquadsByClub.get(toClubId);
  if (!toSquad) {
    toSquad = [];
    seniorSquadsByClub.set(toClubId, toSquad);
  }
  const existingIdx = toSquad.findIndex((p) => p.id === updatedPlayer.id);
  if (existingIdx >= 0) {
    toSquad[existingIdx] = updatedPlayer;
  } else {
    const targetOrder = playerOrderIndex.get(updatedPlayer.id) ?? Number.MAX_SAFE_INTEGER;
    let insertAt = toSquad.length;
    for (let i = 0; i < toSquad.length; i++) {
      const otherOrder = playerOrderIndex.get(toSquad[i].id) ?? Number.MAX_SAFE_INTEGER;
      if (otherOrder > targetOrder) {
        insertAt = i;
        break;
      }
    }
    toSquad.splice(insertAt, 0, updatedPlayer);
  }
}

export function returnLoanedPlayerToOrigin(params: {
  state: GameState;
  playerId: string;
  seasonOverride?: number;
  roundOverride?: number;
  reasonNote?: string;
}): { state: GameState; ok: boolean; message: string } {
  return returnLoanedPlayerInternal(params, undefined);
}

function returnLoanedPlayerInternal(
  params: {
    state: GameState;
    playerId: string;
    seasonOverride?: number;
    roundOverride?: number;
    reasonNote?: string;
  },
  batch?: LoanBatchContext,
): { state: GameState; ok: boolean; message: string } {
  const migrated = batch ? params.state : migrateLoanSystemState(params.state);
  const playersMap = batch ? batch.players : migrated.players;
  const clubsMap = batch ? batch.clubs : migrated.clubs;

  const player = playersMap[params.playerId];
  if (!player || !player.activeLoan) {
    return { state: migrated, ok: false, message: 'Atleta não possui empréstimo ativo.' };
  }

  const loan = normalizePlayerLoanState(player.activeLoan, player, migrated);
  const returnKey = `loan_return_${loan.id}`;
  const alreadyProcessed = batch
    ? batch.processedEventSet.has(returnKey)
    : hasProcessedLoanEvent(migrated, returnKey);
  if (alreadyProcessed) {
    return { state: migrated, ok: false, message: 'Retorno já processado anteriormente.' };
  }

  const originClub = clubsMap[loan.originClubId];
  const loanClub = clubsMap[loan.loanClubId];
  if (!originClub) {
    if (batch) {
      batch.players[player.id] = { ...player, activeLoan: null };
      batch.processedEventIds.unshift(returnKey);
      if (batch.processedEventIds.length > 400) {
        batch.processedEventIds.length = 400;
      }
      batch.processedEventSet = new Set(batch.processedEventIds);
      return {
        state: migrated,
        ok: true,
        message: 'Empréstimo encerrado.',
      };
    }
    return {
      state: recordProcessedLoanEvent(
        {
          ...migrated,
          players: {
            ...migrated.players,
            [player.id]: { ...player, activeLoan: null },
          },
        },
        returnKey,
      ),
      ok: true,
      message: 'Empréstimo encerrado.',
    };
  }

  const endSeason = params.seasonOverride ?? migrated.season;
  const endRound = params.roundOverride ?? migrated.totalRounds;

  const retEvent: PlayerTransferEvent = {
    id: `tr_ret_${loan.id}`,
    season: endSeason,
    round: endRound,
    type: 'retorno_emprestimo',
    fromClubId: loanClub?.id || loan.loanClubId,
    fromClubName: loanClub?.name || loan.loanClubName,
    toClubId: originClub.id,
    toClubName: originClub.name,
    fee: 0,
    isInternational: originClub.country !== (loanClub?.country || originClub.country),
    solidarityDistributed: 0,
  };

  const historyEntry = buildLoanHistoryEntry(loan, player, endSeason, endRound, 'retornou', 0);

  const updatedPlayer: Player = {
    ...player,
    clubId: originClub.id,
    activeLoan: null,
    transferHistory: appendTransferEvent(player.transferHistory, retEvent),
    loanHistory: [historyEntry, ...(player.loanHistory || [])],
  };

  let nextPlayers: Record<string, Player>;
  let nextClubs: Record<string, Club>;
  if (batch) {
    batch.players[player.id] = updatedPlayer;
    replaceSquadPlayer(
      batch.seniorSquadsByClub,
      batch.playerOrderIndex,
      player.clubId,
      originClub.id,
      updatedPlayer,
    );
    nextPlayers = batch.players;
    nextClubs = batch.clubs;
  } else {
    nextPlayers = {
      ...migrated.players,
      [player.id]: updatedPlayer,
    };
    nextClubs = { ...migrated.clubs };
  }

  const originSquad = batch
    ? batch.seniorSquadsByClub.get(originClub.id) ?? []
    : Object.values(nextPlayers).filter(
        (p) => p.clubId === originClub.id && isSeniorSquadPlayer(p),
      );
  const lineupRound = params.roundOverride ?? migrated.currentRound;
  const originLineup = autoPickBestLineup(originSquad, originClub.tactics.formation, lineupRound, migrated.season);
  nextClubs[originClub.id] = {
    ...originClub,
    tactics: {
      ...originClub.tactics,
      starterIds: originLineup.starterIds,
      benchIds: originLineup.benchIds,
    },
  };

  if (loanClub) {
    const destSquad = batch
      ? batch.seniorSquadsByClub.get(loanClub.id) ?? []
      : Object.values(nextPlayers).filter(
          (p) => p.clubId === loanClub.id && isSeniorSquadPlayer(p),
        );
    const destLineup = autoPickBestLineup(destSquad, loanClub.tactics.formation, lineupRound, migrated.season);
    nextClubs[loanClub.id] = {
      ...loanClub,
      tactics: {
        ...loanClub.tactics,
        starterIds: destLineup.starterIds,
        benchIds: destLineup.benchIds,
      },
    };
  }

  let nextState: GameState;
  if (batch) {
    if (!batch.processedEventSet.has(returnKey)) {
      batch.processedEventIds.unshift(returnKey);
      if (batch.processedEventIds.length > 400) {
        batch.processedEventIds.length = 400;
      }
      batch.processedEventSet = new Set(batch.processedEventIds);
    }
    nextState = migrated;
  } else {
    nextState = {
      ...migrated,
      players: nextPlayers,
      clubs: nextClubs,
    };
    nextState = recordProcessedLoanEvent(nextState, returnKey);
  }

  if (originClub.id === migrated.userClubId || loanClub?.id === migrated.userClubId) {
    nextState = {
      ...nextState,
      newsFeed: prependNewsArticles(nextState.newsFeed, [
        createEcosystemNewsArticle({
          id: `news_ret_${loan.id}`,
          season: endSeason,
          round: endRound,
          category: 'mercado',
          outlet: 'Portal Mercado FC',
          headline: `Fim de empréstimo: ${player.name} retorna ao ${originClub.shortName}`,
          summary: `${player.name} encerrou seu período no ${loan.loanClubName} (${loan.matchesPlayed ?? 0} jogos, ${loan.goalsDuringLoan ?? 0} gols, ${loan.assistsDuringLoan ?? 0} assistências) e se reapresenta ao ${originClub.name}.${params.reasonNote ? ` ${params.reasonNote}.` : ''}`,
          relatedClubId: migrated.userClubId,
          relatedPlayerId: player.id,
          isBreaking: false,
        }),
      ]),
    };
  }

  return {
    state: nextState,
    ok: true,
    message: `${player.name} retornou ao ${originClub.name} após o término do empréstimo.`,
  };
}

function shouldAiExerciseBuyOption(state: GameState, player: Player, loan: PlayerLoanState): boolean {
  const buyingClub = state.clubs[loan.loanClubId];
  if (!buyingClub) return false;
  const buyFee = loan.buyFee ?? 0;
  const installments = clamp(loan.buyInstallmentSeasons || 1, 1, 3);
  const upfront = Math.round(buyFee / installments);
  if (upfront > buyingClub.balance * 0.65 || upfront > buyingClub.transferBudget * 1.1) {
    return false;
  }

  const playedEnough = (loan.matchesPlayed ?? 0) >= 8 || player.overall >= buyingClub.reputation - 1;
  const goodValue = buyFee <= player.marketValue * (player.age <= 24 ? 1.18 : 1.05);
  return playedEnough && goodValue;
}

/**
 * Processes active loans after each completed calendar round:
 * - Tracks cumulative matches, goals, assists, and team matches during the loan
 * - Activates & converts mid-season 'jogos' buy obligations strictly once
 * - Flags upcoming buy option deadlines and resolves AI/expired option deadlines
 */
export function processRoundLoanUpdates(state: GameState, completedRound: number): GameState {
  let current = migrateLoanSystemState(state);
  const loanedPlayerIds = Object.keys(current.players)
    .filter((pid) => Boolean(current.players[pid]?.activeLoan && isPlayerActive(current.players[pid])))
    .sort();

  if (loanedPlayerIds.length === 0) return current;

  // Count how many played fixtures each club participated in during completedRound
  const clubFixturesThisRound = new Map<string, number>();
  for (const fx of current.fixtures) {
    if (fx.round !== completedRound || !fx.played) continue;
    clubFixturesThisRound.set(fx.homeClubId, (clubFixturesThisRound.get(fx.homeClubId) || 0) + 1);
    clubFixturesThisRound.set(fx.awayClubId, (clubFixturesThisRound.get(fx.awayClubId) || 0) + 1);
  }

  let nextPlayers: Record<string, Player> | null = null;
  const ensureNextPlayers = (): Record<string, Player> => {
    if (!nextPlayers) nextPlayers = { ...current.players };
    return nextPlayers;
  };
  const flushPlayersToCurrent = (): void => {
    if (nextPlayers) {
      current = { ...current, players: nextPlayers };
      nextPlayers = null;
    }
  };

  for (const pid of loanedPlayerIds) {
    const player = (nextPlayers ?? current.players)[pid];
    if (!player || !player.activeLoan) continue;
    let loan = normalizePlayerLoanState(player.activeLoan, player, current);

    // Idempotent per (season, round)
    if (loan.lastTrackedSeason === current.season && loan.lastTrackedRound === completedRound) {
      continue;
    }

    const deltaMatches = Math.max(0, player.seasonStats.matches - (loan.lastSeasonMatchesSnapshot ?? 0));
    const deltaGoals = Math.max(0, player.seasonStats.goals - (loan.lastSeasonGoalsSnapshot ?? 0));
    const deltaAssists = Math.max(0, player.seasonStats.assists - (loan.lastSeasonAssistsSnapshot ?? 0));
    const teamDelta = clubFixturesThisRound.get(loan.loanClubId) || 0;

    loan = {
      ...loan,
      matchesPlayed: (loan.matchesPlayed ?? 0) + deltaMatches,
      startsPlayed: (loan.startsPlayed ?? 0) + deltaMatches,
      teamMatchesSinceStart: (loan.teamMatchesSinceStart ?? 0) + Math.max(teamDelta, deltaMatches),
      goalsDuringLoan: (loan.goalsDuringLoan ?? 0) + deltaGoals,
      assistsDuringLoan: (loan.assistsDuringLoan ?? 0) + deltaAssists,
      lastTrackedSeason: current.season,
      lastTrackedRound: completedRound,
      lastSeasonMatchesSnapshot: player.seasonStats.matches,
      lastSeasonGoalsSnapshot: player.seasonStats.goals,
      lastSeasonAssistsSnapshot: player.seasonStats.assists,
    };

    // Persist updated stats snapshot in the batch player map (O(1) instead of cloning all players per loan)
    ensureNextPlayers()[pid] = {
      ...player,
      activeLoan: loan,
    };

    // 1. Mid-season obligation activation for 'jogos' condition (strictly once)
    if (
      loan.type === 'obrigacao_compra' &&
      loan.obligationCondition?.type === 'jogos' &&
      !loan.obligationCondition.met &&
      (loan.matchesPlayed ?? 0) >= loan.obligationCondition.targetValue
    ) {
      const triggerKey = `loan_trigger_${loan.id}`;
      if (!hasProcessedLoanEvent(current, triggerKey)) {
        const triggeredLoan: PlayerLoanState = {
          ...loan,
          status: 'obrigacao_ativada',
          obligationCondition: {
            ...loan.obligationCondition,
            met: true,
            metSeason: current.season,
            metRound: completedRound,
          },
        };
        ensureNextPlayers()[pid] = {
          ...ensureNextPlayers()[pid],
          activeLoan: triggeredLoan,
        };
        flushPlayersToCurrent();
        const conv = convertLoanToPermanentTransfer({
          state: current,
          playerId: pid,
          trigger: 'obrigacao',
          seasonOverride: current.season,
          roundOverride: completedRound,
        });
        current = conv.state;
        continue;
      }
    }

    // 2. Option deadline tracking & resolution
    if (loan.type === 'opcao_compra' && loan.optionDecision === 'pendente') {
      const deadlineSeason = loan.optionDeadlineSeason ?? loan.endSeason;
      const deadlineRound = loan.optionDeadlineRound ?? current.totalRounds;

      if (current.season === deadlineSeason && completedRound >= Math.max(1, deadlineRound - 4)) {
        if (loan.status !== 'opcao_pendente') {
          const pendingLoan: PlayerLoanState = {
            ...loan,
            status: 'opcao_pendente',
          };
          ensureNextPlayers()[pid] = {
            ...ensureNextPlayers()[pid],
            activeLoan: pendingLoan,
          };
          loan = pendingLoan;
        }
      }

      const deadlineReached =
        current.season > deadlineSeason ||
        (current.season === deadlineSeason && completedRound >= deadlineRound);

      if (deadlineReached) {
        if (loan.loanClubId !== current.userClubId) {
          flushPlayersToCurrent();
          // AI borrowing club evaluates option right at the deadline
          if (shouldAiExerciseBuyOption(current, current.players[pid], loan)) {
            const ex = exerciseLoanBuyOption(current, pid);
            current = ex.state;
          } else {
            const dec = declineLoanBuyOption(current, pid);
            current = dec.state;
          }
        } else if (
          current.season > deadlineSeason ||
          (current.season === deadlineSeason && completedRound > deadlineRound)
        ) {
          // User missed the option deadline
          const expiredLoan: PlayerLoanState = {
            ...loan,
            optionDecision: 'expirada',
            status: 'ativo',
          };
          ensureNextPlayers()[pid] = {
            ...ensureNextPlayers()[pid],
            activeLoan: expiredLoan,
          };
          flushPlayersToCurrent();
          current = {
            ...current,
            newsFeed: prependNewsArticles(current.newsFeed, [
              createEcosystemNewsArticle({
                id: `news_opt_exp_${loan.id}`,
                season: current.season,
                round: completedRound,
                category: 'mercado',
                outlet: 'Portal Mercado FC',
                headline: `Prazo encerrado: opção de compra por ${player.name} expirou`,
                summary: `O prazo para exercer a opção de ${formatMoney(loan.buyFee ?? 0)} por ${player.name} se encerrou na Rodada ${deadlineRound}. O atleta retornará ao ${loan.originClubName} ao fim da temporada.`,
                relatedClubId: current.userClubId,
                relatedPlayerId: pid,
                isBreaking: false,
              }),
            ]),
          };
        }
      }
    }
  }

  flushPlayersToCurrent();
  return current;
}

/**
 * Evaluates and settles all expiring loans at the end of a season (called in startNextSeason
 * BEFORE runAnnualFootballEcosystemCycle):
 * - Evaluates remaining obligation conditions (permanencia_divisao, participacao_pct, jogos, sem_condicao)
 * - Converts triggered obligations strictly once
 * - Resolves pending AI options
 * - Returns non-purchased / simple / declined loans to origin clubs cleanly
 * - Resets per-season stat snapshots for 2-season loans continuing into nextSeason
 */
export function processSeasonEndLoans(
  state: GameState,
  params: {
    finishedSeason: number;
    nextSeason: number;
    relegatedClubIds: Set<string>;
  },
): GameState {
  let current = migrateLoanSystemState(state);
  const { finishedSeason, nextSeason, relegatedClubIds } = params;

  const loanedPlayerIds = Object.keys(current.players)
    .filter((pid) => Boolean(current.players[pid]?.activeLoan))
    .sort();

  if (loanedPlayerIds.length === 0) {
    return current;
  }

  const initialProcessed = current.negotiations?.processedLoanEventIds || [];
  const initialIndex = buildSeniorSquadsByClub(current.players);
  const batch: LoanBatchContext = {
    players: { ...current.players },
    clubs: { ...current.clubs },
    seniorSquadsByClub: initialIndex.seniorSquadsByClub,
    playerOrderIndex: initialIndex.playerOrderIndex,
    processedEventIds: [...initialProcessed],
    processedEventSet: new Set(initialProcessed),
  };

  const flushBatchToCurrent = (): GameState => {
    const withNeg = current.negotiations
      ? {
          ...current.negotiations,
          processedLoanEventIds: batch.processedEventIds,
        }
      : current.negotiations;
    return {
      ...current,
      players: batch.players,
      clubs: batch.clubs,
      negotiations: withNeg,
    };
  };

  const refreshBatchFromState = (next: GameState): void => {
    current = next;
    batch.players = { ...next.players };
    batch.clubs = { ...next.clubs };
    const refreshedIndex = buildSeniorSquadsByClub(batch.players);
    batch.seniorSquadsByClub = refreshedIndex.seniorSquadsByClub;
    batch.playerOrderIndex = refreshedIndex.playerOrderIndex;
    const refreshedProcessed = next.negotiations?.processedLoanEventIds || [];
    batch.processedEventIds = [...refreshedProcessed];
    batch.processedEventSet = new Set(batch.processedEventIds);
  };

  for (const pid of loanedPlayerIds) {
    const player = batch.players[pid];
    if (!player || !player.activeLoan) continue;
    const loan = normalizePlayerLoanState(player.activeLoan, player, current);

    if (!isPlayerActive(player)) {
      batch.players[pid] = { ...player, activeLoan: null };
      continue;
    }

    // Multi-season loan continuing into nextSeason: reset per-season delta snapshots
    if (loan.endSeason > finishedSeason) {
      batch.players[pid] = {
        ...player,
        activeLoan: {
          ...loan,
          lastTrackedSeason: nextSeason,
          lastTrackedRound: 0,
          lastSeasonMatchesSnapshot: 0,
          lastSeasonGoalsSnapshot: 0,
          lastSeasonAssistsSnapshot: 0,
        },
      };
      continue;
    }

    // Loan ends at finishedSeason
    if (loan.type === 'obrigacao_compra') {
      const cond = loan.obligationCondition ?? buildObligationCondition('sem_condicao', 1);
      let conditionMet = Boolean(cond.met);

      if (!conditionMet) {
        switch (cond.type) {
          case 'sem_condicao':
            conditionMet = true;
            break;
          case 'jogos':
            conditionMet = (loan.matchesPlayed ?? 0) >= cond.targetValue;
            break;
          case 'participacao_pct': {
            const teamMatches = Math.max(1, loan.teamMatchesSinceStart ?? 0);
            const pct = ((loan.matchesPlayed ?? 0) / teamMatches) * 100;
            conditionMet = (loan.teamMatchesSinceStart ?? 0) > 0 && pct >= cond.targetValue;
            break;
          }
          case 'permanencia_divisao':
            conditionMet = !relegatedClubIds.has(loan.loanClubId);
            break;
        }
      }

      if (conditionMet) {
        const triggeredLoan: PlayerLoanState = {
          ...loan,
          status: 'obrigacao_ativada',
          obligationCondition: {
            ...cond,
            met: true,
            metSeason: finishedSeason,
            metRound: current.totalRounds,
          },
        };
        batch.players[pid] = {
          ...batch.players[pid],
          activeLoan: triggeredLoan,
        };
        const conv = convertLoanToPermanentTransferInternal(
          {
            state: flushBatchToCurrent(),
            playerId: pid,
            trigger: 'obrigacao',
            seasonOverride: finishedSeason,
            roundOverride: current.totalRounds,
          },
          true,
        );
        refreshBatchFromState(conv.state);
      } else {
        const ret = returnLoanedPlayerInternal(
          {
            state: current,
            playerId: pid,
            seasonOverride: finishedSeason,
            roundOverride: current.totalRounds,
            reasonNote: `Obrigação de compra não ativada (${cond.label})`,
          },
          batch,
        );
        current = ret.state;
      }
      continue;
    }

    if (loan.type === 'opcao_compra') {
      if (loan.optionDecision === 'pendente' && loan.loanClubId !== current.userClubId) {
        const clubState = { ...current, clubs: batch.clubs };
        if (shouldAiExerciseBuyOption(clubState, player, loan)) {
          const conv = convertLoanToPermanentTransferInternal(
            {
              state: flushBatchToCurrent(),
              playerId: pid,
              trigger: 'opcao',
              seasonOverride: finishedSeason,
              roundOverride: current.totalRounds,
            },
            true,
          );
          refreshBatchFromState(conv.state);
          continue;
        }
      }

      const ret = returnLoanedPlayerInternal(
        {
          state: current,
          playerId: pid,
          seasonOverride: finishedSeason,
          roundOverride: current.totalRounds,
          reasonNote:
            loan.optionDecision === 'recusada'
              ? 'Opção de compra não exercida'
              : 'Prazo da opção de compra encerrado sem exercício',
        },
        batch,
      );
      current = ret.state;
      continue;
    }

    // Simple loan: automatic return to origin club
    const ret = returnLoanedPlayerInternal(
      {
        state: current,
        playerId: pid,
        seasonOverride: finishedSeason,
        roundOverride: current.totalRounds,
      },
      batch,
    );
    current = ret.state;
  }

  return flushBatchToCurrent();
}
