import type {
  Club,
  ClubFinancialSnapshot,
  ClubManagementProfile,
  FinancialRecord,
  Fixture,
  GameState,
  LeagueStanding,
  Player,
} from '../types/game';
import {
  computeAllClubsEffectiveWeeklyWages,
  computeClubEffectiveWeeklyWages,
  getClubManagementProfile,
} from './footballEcosystemEngine';
import { isSeniorSquadPlayer } from './playerEligibility';
import {
  computeClubCaptureWeeklyCost,
  type CaptureWeeklyCostBreakdown,
} from './regionalCaptureEngine';
import { computeWeeklyStaffPayroll } from './staffMarketEngine';
import { DEFAULT_WORLD_SEED, isYouthAcademyPlayer } from './worldPopulationEngine';
import {
  computeClubYouthWeeklyCost,
  type YouthWeeklyCostBreakdown,
} from './youthAcademyEngine';

export { computeAllClubsEffectiveWeeklyWages, getClubManagementProfile };

const ZERO_YOUTH_COST: YouthWeeklyCostBreakdown = {
  infrastructureMaintenance: 0,
  categoriesOperational: 0,
  staffWages: 0,
  youthPlayerWages: 0,
  totalWeeklyCost: 0,
  activeCategoryCount: 0,
  totalYouthPlayers: 0,
};

const ZERO_CAPTURE_COST: CaptureWeeklyCostBreakdown = {
  partnershipsWeekly: 0,
  scoutsWeekly: 0,
  totalWeeklyCost: 0,
  activePartnershipsCount: 0,
  hiredScoutsCount: 0,
};

export function getAverageTicketPrice(leagueId: string): number {
  switch (leagueId) {
    case 'br_d':
      return 35;
    case 'br_c':
      return 48;
    case 'br_b':
      return 62;
    case 'br_a':
      return 85;
    case 'conmebol_ext':
      return 82;
    case 'eng_pl':
      return 112;
    case 'esp_ll':
      return 102;
    case 'ger_bl':
      return 96;
    case 'ita_sa':
      return 94;
    case 'fra_l1':
      return 90;
    default:
      return 85;
  }
}

/**
 * Expected fraction of season rounds (32 rounds total) in which a club plays at home.
 * Matches the real competition calendar:
 * - Brazilian leagues: 11 home league games + ~1.5 cup home games ≈ 12.5 / 32
 * - European top-5 leagues: 7 home league games / 32
 * - Conmebol external giants: ~1.5 Libertadores home games / 32
 */
export function getExpectedHomeMatchesPerRound(leagueId: string): number {
  if (leagueId === 'conmebol_ext') return 1.5 / 32;
  if (leagueId.startsWith('br_')) return 12.2 / 32;
  return 7 / 32;
}

function getSafeNonNegative(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function getClubFillRate(club: Club, isUserClub: boolean, town: GameState['town']): number {
  if (isUserClub) {
    const fansNpc = town.npcs.find((n) => n.id === 'npc_fans');
    const fanAttendanceBoost = ((fansNpc?.approval ?? 70) - 50) * 0.004;
    const transportBoost = town.projects.transport * 0.035;
    return Math.min(0.99, Math.max(0.55, 0.72 + fanAttendanceBoost + transportBoost));
  }
  const reputation =
    typeof club.reputation === 'number' && Number.isFinite(club.reputation)
      ? club.reputation
      : 65;
  return Math.min(0.99, Math.max(0.55, 0.52 + reputation * 0.0042));
}

function getClubYouthWeeklyCostIfPresent(
  club: Club,
  youthPlayers: Player[],
): YouthWeeklyCostBreakdown {
  if (!club.youthAcademy || !club.youthAcademy.categories) {
    return ZERO_YOUTH_COST;
  }
  return computeClubYouthWeeklyCost(club, youthPlayers);
}

function getClubCaptureWeeklyCostIfPresent(club: Club): CaptureWeeklyCostBreakdown {
  if (
    !club.captureNetwork ||
    !Array.isArray(club.captureNetwork.partnerships) ||
    !Array.isArray(club.captureNetwork.scouts)
  ) {
    return ZERO_CAPTURE_COST;
  }
  return computeClubCaptureWeeklyCost(club);
}

export interface ClubFinancialCommitments {
  pendingInstallmentsPayable: number;
  nextSeasonInstallmentsDue: number;
  pendingInstallmentsReceivable: number;
  pendingLoanBuyObligations: number;
  pendingConditionalBonuses: number;
  totalCommittedOutflows: number;
}

const ZERO_COMMITMENTS: ClubFinancialCommitments = {
  pendingInstallmentsPayable: 0,
  nextSeasonInstallmentsDue: 0,
  pendingInstallmentsReceivable: 0,
  pendingLoanBuyObligations: 0,
  pendingConditionalBonuses: 0,
  totalCommittedOutflows: 0,
};

/**
 * Computes real contractual future financial commitments for all clubs in O(P + I + B).
 * Covers transfer installments payable/receivable, mandatory loan buy obligations,
 * and unsettled conditional bonuses.
 */
export function computeAllClubsCommitments(
  state: GameState,
): Map<string, ClubFinancialCommitments> {
  const map = new Map<string, ClubFinancialCommitments>();
  const ensure = (clubId: string): ClubFinancialCommitments => {
    let entry = map.get(clubId);
    if (!entry) {
      entry = { ...ZERO_COMMITMENTS };
      map.set(clubId, entry);
    }
    return entry;
  };

  for (const inst of state.negotiations?.installments || []) {
    if (inst.seasonsRemaining <= 0 || inst.remainingAmount <= 0) continue;
    const nextDue =
      inst.seasonsRemaining === 1
        ? inst.remainingAmount
        : Math.min(inst.remainingAmount, inst.perSeasonAmount);
    if (inst.fromClubId && state.clubs[inst.fromClubId]) {
      const payer = ensure(inst.fromClubId);
      payer.pendingInstallmentsPayable += inst.remainingAmount;
      payer.nextSeasonInstallmentsDue += nextDue;
    }
    if (inst.toClubId && state.clubs[inst.toClubId]) {
      const seller = ensure(inst.toClubId);
      seller.pendingInstallmentsReceivable += inst.remainingAmount;
    }
  }

  for (const bon of state.negotiations?.activeBonuses || []) {
    if (bon.settled || bon.amount <= 0) continue;
    if (bon.payerClubId && state.clubs[bon.payerClubId]) {
      ensure(bon.payerClubId).pendingConditionalBonuses += bon.amount;
    }
  }

  for (const pid in state.players) {
    const p = state.players[pid];
    if (!p?.activeLoan || p.careerStatus === 'retired') continue;
    if (p.activeLoan.type === 'obrigacao_compra' && (p.activeLoan.buyFee ?? 0) > 0) {
      const buyerId = p.activeLoan.loanClubId;
      if (buyerId && state.clubs[buyerId]) {
        ensure(buyerId).pendingLoanBuyObligations += Math.round(p.activeLoan.buyFee!);
      }
    }
  }

  for (const entry of map.values()) {
    entry.totalCommittedOutflows =
      entry.nextSeasonInstallmentsDue +
      entry.pendingLoanBuyObligations +
      Math.round(entry.pendingConditionalBonuses * 0.4);
  }

  return map;
}

export function computeClubCommitments(
  state: GameState,
  clubId: string,
): ClubFinancialCommitments {
  return computeAllClubsCommitments(state).get(clubId) ?? { ...ZERO_COMMITMENTS };
}

export function getClubMinCashReserve(leagueTier: number, country: string): number {
  if (leagueTier === 1) {
    return country === 'Brasil' ? 6_000_000 : 12_000_000;
  }
  if (leagueTier === 2) return 2_200_000;
  if (leagueTier === 3) return 900_000;
  return 400_000;
}

function classifyFinancialHealth(params: {
  balance: number;
  effectiveAvailableCash: number;
  minCashReserve: number;
  expenseToRevenueRatio: number;
  expectedWeeklyNetCashflow: number;
  totalExpectedWeeklyRevenue: number;
  riskTolerance?: number;
}): ClubFinancialSnapshot['financialHealth'] {
  const {
    balance,
    effectiveAvailableCash,
    minCashReserve,
    expenseToRevenueRatio,
    expectedWeeklyNetCashflow,
    totalExpectedWeeklyRevenue,
  } = params;
  const riskAdj = params.riskTolerance ? Math.max(0.85, Math.min(1.15, params.riskTolerance)) : 1;

  if (
    balance < 0 ||
    effectiveAvailableCash < minCashReserve * 0.45 / riskAdj ||
    expenseToRevenueRatio > 1.14
  ) {
    return 'critica';
  }
  if (
    effectiveAvailableCash < minCashReserve / riskAdj ||
    expenseToRevenueRatio > 0.96 ||
    expectedWeeklyNetCashflow < -totalExpectedWeeklyRevenue * 0.04
  ) {
    return 'pressionada';
  }
  if (
    effectiveAvailableCash >= minCashReserve * 2.2 / riskAdj &&
    expenseToRevenueRatio <= 0.86
  ) {
    return 'solida';
  }
  return 'estavel';
}

/**
 * Single source of truth for real club financial snapshots across ALL 92 clubs in O(C + P + I).
 * Consumed by autonomousMarketEngine, livingUniverseEngine, footballEcosystemEngine, and youth/capture.
 */
export function computeAllClubsFinancialSnapshots(
  state: GameState,
): Record<string, ClubFinancialSnapshot> {
  const effectiveWagesByClub = computeAllClubsEffectiveWeeklyWages(state.players);
  const commitmentsByClub = computeAllClubsCommitments(state);
  const youthPlayersByClub = new Map<string, Player[]>();
  for (const pid in state.players) {
    const p = state.players[pid];
    if (!p?.clubId || p.careerStatus === 'retired') continue;
    if (isYouthAcademyPlayer(p)) {
      let list = youthPlayersByClub.get(p.clubId);
      if (!list) {
        list = [];
        youthPlayersByClub.set(p.clubId, list);
      }
      list.push(p);
    }
  }

  const leagueTierById = new Map<string, number>();
  for (const lg of state.leagues) {
    leagueTierById.set(lg.id, lg.tier);
  }

  const userScoutWages = state.scouts
    .filter((s) => s.hired)
    .reduce((sum, s) => sum + s.weeklyWage, 0);
  const userStaffWages = computeWeeklyStaffPayroll(state.owner).totalWeeklyStaffPayroll;

  const snapshots: Record<string, ClubFinancialSnapshot> = {};
  const clubIds = Object.keys(state.clubs).sort();

  for (const clubId of clubIds) {
    const club = state.clubs[clubId];
    const isUserClub = clubId === state.userClubId;
    const leagueTier = leagueTierById.get(club.leagueId) ?? (club.leagueId === 'conmebol_ext' ? 1 : 2);
    const fillRate = getClubFillRate(club, isUserClub, state.town);
    const avgTicketPrice = getAverageTicketPrice(club.leagueId);
    const expectedHomeRate = getExpectedHomeMatchesPerRound(club.leagueId);
    const expectedWeeklyTicketIncome = Math.round(
      getSafeNonNegative(club.stadiumCapacity) * fillRate * avgTicketPrice * expectedHomeRate,
    );

    const tvRightsWeekly = getSafeNonNegative(club.tvRightsWeekly);
    const sponsorWeekly = getSafeNonNegative(club.sponsorWeekly);
    const totalExpectedWeeklyRevenue = Math.max(
      60_000,
      tvRightsWeekly + sponsorWeekly + expectedWeeklyTicketIncome,
    );

    const effectiveWeeklyWages = effectiveWagesByClub.get(clubId) ?? 0;
    const youthWeeklyCost = getClubYouthWeeklyCostIfPresent(
      club,
      youthPlayersByClub.get(clubId) ?? [],
    ).totalWeeklyCost;
    const captureWeeklyCost = getClubCaptureWeeklyCostIfPresent(club).totalWeeklyCost;
    const ownerStaffWeeklyCost = isUserClub ? userScoutWages + userStaffWages : 0;
    const totalRecurringWeeklyExpenses =
      effectiveWeeklyWages + youthWeeklyCost + captureWeeklyCost + ownerStaffWeeklyCost;
    const expectedWeeklyNetCashflow = totalExpectedWeeklyRevenue - totalRecurringWeeklyExpenses;
    const payrollToRevenueRatio = Number(
      (effectiveWeeklyWages / totalExpectedWeeklyRevenue).toFixed(2),
    );
    const expenseToRevenueRatio = Number(
      (totalRecurringWeeklyExpenses / totalExpectedWeeklyRevenue).toFixed(2),
    );

    const commitments = commitmentsByClub.get(clubId) ?? ZERO_COMMITMENTS;
    const minCashReserve = getClubMinCashReserve(leagueTier, club.country);
    const effectiveAvailableCash = club.balance - commitments.totalCommittedOutflows;
    const profile: ClubManagementProfile = getClubManagementProfile(
      club,
      state.worldSeed ?? DEFAULT_WORLD_SEED,
    );

    const financialHealth = classifyFinancialHealth({
      balance: club.balance,
      effectiveAvailableCash,
      minCashReserve,
      expenseToRevenueRatio,
      expectedWeeklyNetCashflow,
      totalExpectedWeeklyRevenue,
      riskTolerance: profile.riskTolerance,
    });

    snapshots[clubId] = {
      clubId,
      leagueId: club.leagueId,
      leagueTier,
      balance: club.balance,
      transferBudget: club.transferBudget,
      wageBudget: club.wageBudget,
      tvRightsWeekly,
      sponsorWeekly,
      expectedWeeklyTicketIncome,
      totalExpectedWeeklyRevenue,
      effectiveWeeklyWages,
      youthWeeklyCost,
      captureWeeklyCost,
      ownerStaffWeeklyCost,
      totalRecurringWeeklyExpenses,
      expectedWeeklyNetCashflow,
      payrollToRevenueRatio,
      expenseToRevenueRatio,
      pendingInstallmentsPayable: commitments.pendingInstallmentsPayable,
      nextSeasonInstallmentsDue: commitments.nextSeasonInstallmentsDue,
      pendingInstallmentsReceivable: commitments.pendingInstallmentsReceivable,
      pendingLoanBuyObligations: commitments.pendingLoanBuyObligations,
      pendingConditionalBonuses: commitments.pendingConditionalBonuses,
      totalCommittedOutflows: commitments.totalCommittedOutflows,
      effectiveAvailableCash,
      minCashReserve,
      financialHealth,
    };
  }

  return snapshots;
}

export function computeClubFinancialSnapshot(
  state: GameState,
  clubId: string,
  precomputed?: Record<string, ClubFinancialSnapshot>,
): ClubFinancialSnapshot | null {
  if (precomputed && precomputed[clubId]) {
    return precomputed[clubId];
  }
  const club = state.clubs[clubId];
  if (!club) return null;
  const leagueTier =
    state.leagues.find((l) => l.id === club.leagueId)?.tier ??
    (club.leagueId === 'conmebol_ext' ? 1 : 2);
  const isUserClub = clubId === state.userClubId;
  const fillRate = getClubFillRate(club, isUserClub, state.town);
  const avgTicketPrice = getAverageTicketPrice(club.leagueId);
  const expectedWeeklyTicketIncome = Math.round(
    getSafeNonNegative(club.stadiumCapacity) *
      fillRate *
      avgTicketPrice *
      getExpectedHomeMatchesPerRound(club.leagueId),
  );
  const tvRightsWeekly = getSafeNonNegative(club.tvRightsWeekly);
  const sponsorWeekly = getSafeNonNegative(club.sponsorWeekly);
  const totalExpectedWeeklyRevenue = Math.max(
    60_000,
    tvRightsWeekly + sponsorWeekly + expectedWeeklyTicketIncome,
  );
  const effectiveWeeklyWages = computeClubEffectiveWeeklyWages(
    clubId,
    state.players,
  ).totalWeeklyWages;
  const clubYouthPlayers: Player[] = [];
  for (const pid in state.players) {
    const p = state.players[pid];
    if (p?.clubId === clubId && p.careerStatus !== 'retired' && isYouthAcademyPlayer(p)) {
      clubYouthPlayers.push(p);
    }
  }
  const youthWeeklyCost = getClubYouthWeeklyCostIfPresent(club, clubYouthPlayers).totalWeeklyCost;
  const captureWeeklyCost = getClubCaptureWeeklyCostIfPresent(club).totalWeeklyCost;
  const ownerStaffWeeklyCost = isUserClub
    ? state.scouts.filter((s) => s.hired).reduce((sum, s) => sum + s.weeklyWage, 0) +
      computeWeeklyStaffPayroll(state.owner).totalWeeklyStaffPayroll
    : 0;
  const totalRecurringWeeklyExpenses =
    effectiveWeeklyWages + youthWeeklyCost + captureWeeklyCost + ownerStaffWeeklyCost;
  const expectedWeeklyNetCashflow = totalExpectedWeeklyRevenue - totalRecurringWeeklyExpenses;
  const payrollToRevenueRatio = Number(
    (effectiveWeeklyWages / totalExpectedWeeklyRevenue).toFixed(2),
  );
  const expenseToRevenueRatio = Number(
    (totalRecurringWeeklyExpenses / totalExpectedWeeklyRevenue).toFixed(2),
  );
  const commitments = computeClubCommitments(state, clubId);
  const minCashReserve = getClubMinCashReserve(leagueTier, club.country);
  const effectiveAvailableCash = club.balance - commitments.totalCommittedOutflows;
  const profile = getClubManagementProfile(club, state.worldSeed ?? DEFAULT_WORLD_SEED);
  const financialHealth = classifyFinancialHealth({
    balance: club.balance,
    effectiveAvailableCash,
    minCashReserve,
    expenseToRevenueRatio,
    expectedWeeklyNetCashflow,
    totalExpectedWeeklyRevenue,
    riskTolerance: profile.riskTolerance,
  });

  return {
    clubId,
    leagueId: club.leagueId,
    leagueTier,
    balance: club.balance,
    transferBudget: club.transferBudget,
    wageBudget: club.wageBudget,
    tvRightsWeekly,
    sponsorWeekly,
    expectedWeeklyTicketIncome,
    totalExpectedWeeklyRevenue,
    effectiveWeeklyWages,
    youthWeeklyCost,
    captureWeeklyCost,
    ownerStaffWeeklyCost,
    totalRecurringWeeklyExpenses,
    expectedWeeklyNetCashflow,
    payrollToRevenueRatio,
    expenseToRevenueRatio,
    pendingInstallmentsPayable: commitments.pendingInstallmentsPayable,
    nextSeasonInstallmentsDue: commitments.nextSeasonInstallmentsDue,
    pendingInstallmentsReceivable: commitments.pendingInstallmentsReceivable,
    pendingLoanBuyObligations: commitments.pendingLoanBuyObligations,
    pendingConditionalBonuses: commitments.pendingConditionalBonuses,
    totalCommittedOutflows: commitments.totalCommittedOutflows,
    effectiveAvailableCash,
    minCashReserve,
    financialHealth,
  };
}

export interface ClubWeeklySettlement {
  clubId: string;
  isUserClub: boolean;
  isHomeGame: boolean;
  homeFixtureCount: number;
  fillRate: number;
  avgTicketPrice: number;
  ticketIncome: number;
  tvRightsIncome: number;
  sponsorIncome: number;
  effectiveWages: number;
  youthCost: number;
  captureCost: number;
  ownerScoutWages: number;
  ownerStaffWages: number;
  netCash: number;
}

export interface WeeklyFinancesAndTownResult {
  updatedClub: Club;
  updatedClubs: Record<string, Club>;
  settlementsByClubId: Record<string, ClubWeeklySettlement>;
  alreadySettled: boolean;
  settlementKey: string;
  updatedTown: GameState['town'];
  updatedOwner: GameState['owner'];
  newFinances: FinancialRecord[];
}

/**
 * Weekly club financial settlement for ALL clubs in `working.clubs`
 * (ticket income for home fixtures, TV rights, sponsors, effective wages
 * including loan wage-sharing, and real youth/capture structure costs).
 *
 * User-exclusive economics remain strictly scoped to `working.userClubId`:
 * - Owner-linked scouts and staff payroll
 * - `working.finances` ledger history
 * - Owner dividends, passive assets, and personal wealth
 * - Hometown population, happiness, and fan approval loop
 */
export function applyWeeklyClubFinancesAndTownLoop(
  working: GameState,
): WeeklyFinancesAndTownResult {
  const userClub = working.clubs[working.userClubId];
  const roundTvRecordId = `fin_tv_s${working.season}_r${working.currentRound}`;
  const settlementKey = `${working.season}_${working.currentRound}`;

  if (
    working.lastFinancialSettlementKey === settlementKey ||
    working.finances.some((r) => r.id === roundTvRecordId)
  ) {
    return {
      updatedClub: userClub,
      updatedClubs: { ...working.clubs },
      settlementsByClubId: {},
      alreadySettled: true,
      settlementKey,
      updatedTown: working.town,
      updatedOwner: working.owner,
      newFinances: [...working.finances],
    };
  }

  // Single-pass wage calculation (respects active loan wage-sharing) and squad/youth grouping
  const effectiveWagesByClub = computeAllClubsEffectiveWeeklyWages(working.players);
  const youthPlayersByClub = new Map<string, Player[]>();
  let userSeniorSquadCount = 0;

  for (const pid in working.players) {
    const p = working.players[pid];
    if (!p.clubId || p.careerStatus === 'retired') continue;
    if (isYouthAcademyPlayer(p)) {
      let list = youthPlayersByClub.get(p.clubId);
      if (!list) {
        list = [];
        youthPlayersByClub.set(p.clubId, list);
      }
      list.push(p);
    } else if (p.clubId === userClub.id && isSeniorSquadPlayer(p)) {
      userSeniorSquadCount += 1;
    }
  }

  // Single-pass round fixture index for deterministic home-match ticket accounting
  const homeFixtureCountByClub = new Map<string, number>();
  let userFixture: Fixture | undefined;
  for (const f of working.fixtures) {
    if (f.round !== working.currentRound) continue;
    if (f.homeClubId) {
      homeFixtureCountByClub.set(
        f.homeClubId,
        (homeFixtureCountByClub.get(f.homeClubId) ?? 0) + 1,
      );
    }
    if (!userFixture && (f.homeClubId === userClub.id || f.awayClubId === userClub.id)) {
      userFixture = f;
    }
  }

  // User-exclusive payroll items (never replicated onto AI clubs)
  const userWageBreakdown = computeClubEffectiveWeeklyWages(userClub.id, working.players);
  const userScoutWages = working.scouts
    .filter((s) => s.hired)
    .reduce((sum, s) => sum + s.weeklyWage, 0);
  const userStaffWages = computeWeeklyStaffPayroll(working.owner).totalWeeklyStaffPayroll;

  const updatedClubs: Record<string, Club> = {};
  const settlementsByClubId: Record<string, ClubWeeklySettlement> = {};
  const newFinances: FinancialRecord[] = [...working.finances];

  // Deterministic ordering across all clubs (each club, including userClub, is settled exactly once)
  const clubIds = Object.keys(working.clubs).sort();
  for (const clubId of clubIds) {
    const club = working.clubs[clubId];
    const isUserClub = clubId === userClub.id;
    const homeFixtureCount = homeFixtureCountByClub.get(clubId) ?? 0;
    const isHomeGame = homeFixtureCount > 0;
    const fillRate = getClubFillRate(club, isUserClub, working.town);
    const avgTicketPrice = getAverageTicketPrice(club.leagueId);
    const stadiumCapacity = getSafeNonNegative(club.stadiumCapacity);
    const ticketIncome = isHomeGame
      ? Math.round(stadiumCapacity * fillRate * avgTicketPrice) * homeFixtureCount
      : 0;

    const tvRightsIncome = getSafeNonNegative(club.tvRightsWeekly);
    const sponsorIncome = getSafeNonNegative(club.sponsorWeekly);
    const effectiveWages = isUserClub
      ? userWageBreakdown.totalWeeklyWages
      : effectiveWagesByClub.get(clubId) ?? 0;
    const youthCostBreakdown = getClubYouthWeeklyCostIfPresent(
      club,
      youthPlayersByClub.get(clubId) ?? [],
    );
    const captureCostBreakdown = getClubCaptureWeeklyCostIfPresent(club);
    const ownerScoutWages = isUserClub ? userScoutWages : 0;
    const ownerStaffWages = isUserClub ? userStaffWages : 0;

    const netCash =
      ticketIncome +
      tvRightsIncome +
      sponsorIncome -
      effectiveWages -
      ownerStaffWages -
      youthCostBreakdown.totalWeeklyCost -
      captureCostBreakdown.totalWeeklyCost -
      ownerScoutWages;

    updatedClubs[clubId] = {
      ...club,
      balance: club.balance + netCash,
    };

    settlementsByClubId[clubId] = {
      clubId,
      isUserClub,
      isHomeGame,
      homeFixtureCount,
      fillRate,
      avgTicketPrice,
      ticketIncome,
      tvRightsIncome,
      sponsorIncome,
      effectiveWages,
      youthCost: youthCostBreakdown.totalWeeklyCost,
      captureCost: captureCostBreakdown.totalWeeklyCost,
      ownerScoutWages,
      ownerStaffWages,
      netCash,
    };

    if (isUserClub) {
      if (ticketIncome > 0) {
        newFinances.unshift({
          id: `fin_ticket_s${working.season}_r${working.currentRound}`,
          round: working.currentRound,
          season: working.season,
          category: 'Bilheteria',
          description: `Renda em ${club.stadiumName} (${Math.round(fillRate * 100)}% lotação)`,
          amount: ticketIncome,
        });
      }
      const loanWageNote =
        userWageBreakdown.loanedInCount > 0 || userWageBreakdown.loanedOutCount > 0
          ? ` (${userWageBreakdown.loanedInCount} emp. receb., ${userWageBreakdown.loanedOutCount} emp. ced.)`
          : '';
      newFinances.unshift(
        {
          id: roundTvRecordId,
          round: working.currentRound,
          season: working.season,
          category: 'Direitos de TV',
          description: `Parcela semanal de transmissão (${club.name})`,
          amount: tvRightsIncome,
        },
        {
          id: `fin_spon_s${working.season}_r${working.currentRound}`,
          round: working.currentRound,
          season: working.season,
          category: 'Patrocínio',
          description: `Receita comercial e patrocinadores`,
          amount: sponsorIncome,
        },
        {
          id: `fin_wage_s${working.season}_r${working.currentRound}`,
          round: working.currentRound,
          season: working.season,
          category: 'Salários',
          description: `Folha do elenco (${userSeniorSquadCount})${loanWageNote} + comissão e staff`,
          amount: -(effectiveWages + ownerStaffWages),
        },
      );
      if (youthCostBreakdown.totalWeeklyCost > 0) {
        newFinances.unshift({
          id: `fin_youth_s${working.season}_r${working.currentRound}`,
          round: working.currentRound,
          season: working.season,
          category: 'Base & Formação',
          description: `Categorias de Base (${youthCostBreakdown.activeCategoryCount} cat. · ${youthCostBreakdown.totalYouthPlayers} atletas · Nível ${club.facilities.youth}/5)`,
          amount: -youthCostBreakdown.totalWeeklyCost,
        });
      }
      if (captureCostBreakdown.totalWeeklyCost > 0) {
        newFinances.unshift({
          id: `fin_capture_s${working.season}_r${working.currentRound}`,
          round: working.currentRound,
          season: working.season,
          category: 'Base & Formação',
          description: `Rede de Captação (${captureCostBreakdown.activePartnershipsCount} parceiros · ${captureCostBreakdown.hiredScoutsCount} captadores)`,
          amount: -captureCostBreakdown.totalWeeklyCost,
        });
      }
      if (ownerScoutWages > 0) {
        newFinances.unshift({
          id: `fin_scout_s${working.season}_r${working.currentRound}`,
          round: working.currentRound,
          season: working.season,
          category: 'Olheiros',
          description: `Operação global de observação`,
          amount: -ownerScoutWages,
        });
      }
    }
  }

  const updatedClub = updatedClubs[userClub.id];

  // Owner weekly income (dividends + passive assets) & Town mood update (user-exclusive)
  const passiveIncome = working.owner.assets
    .filter((a) => a.owned)
    .reduce((sum, a) => sum + a.weeklyPassiveIncome, 0);
  const ownerDividend = Math.max(
    35_000,
    Math.round((getSafeNonNegative(userClub.sponsorWeekly) + getSafeNonNegative(userClub.tvRightsWeekly)) * 0.04),
  );
  const userWonRound =
    userFixture &&
    userFixture.played &&
    ((userFixture.homeClubId === userClub.id && (userFixture.homeGoals ?? 0) > (userFixture.awayGoals ?? 0)) ||
      (userFixture.awayClubId === userClub.id && (userFixture.awayGoals ?? 0) > (userFixture.homeGoals ?? 0)) ||
      userFixture.winnerClubId === userClub.id);
  const userLostRound =
    userFixture &&
    userFixture.played &&
    !userWonRound &&
    ((userFixture.homeClubId === userClub.id && (userFixture.homeGoals ?? 0) < (userFixture.awayGoals ?? 0)) ||
      (userFixture.awayClubId === userClub.id && (userFixture.awayGoals ?? 0) < (userFixture.homeGoals ?? 0)));

  const updatedTown = {
    ...working.town,
    population: working.town.population + (userWonRound ? 650 : 120),
    happiness: Math.max(
      25,
      Math.min(100, working.town.happiness + (userWonRound ? 2 : userLostRound ? -2 : 0)),
    ),
    npcs: working.town.npcs.map((npc) =>
      npc.id === 'npc_fans'
        ? {
            ...npc,
            approval: Math.max(
              20,
              Math.min(100, npc.approval + (userWonRound ? 3 : userLostRound ? -2 : 0)),
            ),
          }
        : npc,
    ),
  };

  const updatedOwner = {
    ...working.owner,
    personalWealth: working.owner.personalWealth + ownerDividend + passiveIncome,
  };

  return {
    updatedClub,
    updatedClubs,
    settlementsByClubId,
    alreadySettled: false,
    settlementKey,
    updatedTown,
    updatedOwner,
    newFinances,
  };
}

// ============================================================================
// Annual Operational Maintenance, Debt Service & Division-Anchored Commercial Calibration
// ============================================================================

interface DivisionCommercialAnchor {
  tvBaseWeekly: number;
  sponsorBaseWeekly: number;
  repPivot: number;
  repSlope: number;
}

const DIVISION_COMMERCIAL_ANCHORS: Record<string, DivisionCommercialAnchor> = {
  br_a: { tvBaseWeekly: 2_650_000, sponsorBaseWeekly: 2_350_000, repPivot: 82, repSlope: 0.034 },
  br_b: { tvBaseWeekly: 1_020_000, sponsorBaseWeekly: 920_000, repPivot: 71, repSlope: 0.032 },
  br_c: { tvBaseWeekly: 365_000, sponsorBaseWeekly: 355_000, repPivot: 64, repSlope: 0.028 },
  br_d: { tvBaseWeekly: 145_000, sponsorBaseWeekly: 155_000, repPivot: 58, repSlope: 0.025 },
  conmebol_ext: { tvBaseWeekly: 2_350_000, sponsorBaseWeekly: 2_050_000, repPivot: 82, repSlope: 0.034 },
  eng_pl: { tvBaseWeekly: 4_350_000, sponsorBaseWeekly: 3_750_000, repPivot: 89, repSlope: 0.030 },
  esp_ll: { tvBaseWeekly: 3_950_000, sponsorBaseWeekly: 3_400_000, repPivot: 86, repSlope: 0.032 },
  ger_bl: { tvBaseWeekly: 3_700_000, sponsorBaseWeekly: 3_200_000, repPivot: 85, repSlope: 0.030 },
  ita_sa: { tvBaseWeekly: 3_750_000, sponsorBaseWeekly: 3_250_000, repPivot: 86, repSlope: 0.030 },
  fra_l1: { tvBaseWeekly: 3_450_000, sponsorBaseWeekly: 2_950_000, repPivot: 83, repSlope: 0.032 },
};

/**
 * Computes realistic annual non-youth operational & facility upkeep grounded strictly
 * in real existing club structures (`facilities.training`, `facilities.analytics`,
 * `facilities.stadium`, and `stadiumCapacity`), plus annual logistics/administrative
 * operations proportional to club scale.
 *
 * NEVER includes `facilities.youth` (already paid weekly via `computeClubYouthWeeklyCost`)
 * and NEVER duplicates player wages or capture network costs.
 */
export function computeAnnualClubOperationalMaintenance(
  club: Club,
  leagueTier: number,
  annualRevenueEstimate: number,
): {
  stadiumAndFacilitiesUpkeep: number;
  administrativeOverhead: number;
  totalAnnualOperationalCost: number;
} {
  const tierScale =
    leagueTier === 4
      ? 0.22
      : leagueTier === 3
        ? 0.44
        : leagueTier === 2
          ? 0.78
          : club.country === 'Brasil' || club.leagueId === 'conmebol_ext'
            ? 1.25
            : 1.85;

  const trainingLevel = Math.max(1, club.facilities?.training ?? 1);
  const analyticsLevel = Math.max(1, club.facilities?.analytics ?? 1);
  const capacity = getSafeNonNegative(club.stadiumCapacity);

  // Non-youth structural upkeep (stadium operations, pitch/CT maintenance, analytics tech)
  const trainingUpkeep = trainingLevel * 1_100_000 * tierScale;
  const analyticsUpkeep = analyticsLevel * 750_000 * tierScale;
  const stadiumUpkeep = (900_000 + capacity * 68) * tierScale;
  const stadiumAndFacilitiesUpkeep = Math.round(
    (trainingUpkeep + analyticsUpkeep + stadiumUpkeep) / 10_000,
  ) * 10_000;

  // Matchday logistics, medical/travel/security, legal & corporate taxes/overhead
  // Calibrated to real football club non-wage operating expense ratios (Deloitte/CBF benchmarks)
  const overheadRate =
    leagueTier === 4
      ? 0.08
      : leagueTier === 3
        ? 0.115
        : leagueTier === 2
          ? 0.175
          : club.country === 'Brasil'
            ? 0.235
            : club.leagueId === 'conmebol_ext'
              ? 0.205
              : club.leagueId === 'eng_pl'
                ? 0.245
                : club.leagueId === 'esp_ll'
                  ? 0.235
                  : club.leagueId === 'ger_bl' || club.leagueId === 'ita_sa'
                    ? 0.22
                    : 0.205;
  const administrativeOverhead =
    Math.round((Math.max(0, annualRevenueEstimate) * overheadRate) / 10_000) * 10_000;

  return {
    stadiumAndFacilitiesUpkeep,
    administrativeOverhead,
    totalAnnualOperationalCost: stadiumAndFacilitiesUpkeep + administrativeOverhead,
  };
}

export interface AnnualEconomicSettlementParams {
  state: GameState;
  finishedSeason: number;
  nextSeason: number;
  promotedClubIds: Set<string>;
  relegatedClubIds: Set<string>;
  championClubIds: Set<string>;
  previousStandings: Record<string, Record<string, LeagueStanding>>;
  /** Fraction of the finished season's weekly rounds actually played/settled (0..1, defaults to 1). */
  accrualFraction?: number;
}

export interface AnnualEconomicSettlementSummary {
  clubId: string;
  operationalCost: number;
  debtServiceCost: number;
  nextTvRightsWeekly: number;
  nextSponsorWeekly: number;
}

/**
 * Runs the unified annual economic settlement for ALL 92 clubs at season turnover:
 * 1. Charges real non-youth facility/stadium upkeep and operational overhead.
 * 2. Charges realistic annual debt service on negative balances (9% p.a., capped).
 * 3. Recalibrates TV rights and sponsorship contracts anchored to each club's
 *    new division, reputation, and sporting performance (eliminating yo-yo ratchets
 *    and frozen commercial revenues while preserving user town commerce bonuses).
 *
 * Strictly deterministic and idempotent (`lastAnnualEconomicSettlementSeason`).
 */
export function applyAnnualClubEconomicSettlement(
  params: AnnualEconomicSettlementParams,
): {
  state: GameState;
  alreadySettled: boolean;
  summariesByClubId: Record<string, AnnualEconomicSettlementSummary>;
} {
  const {
    state,
    finishedSeason,
    nextSeason,
    promotedClubIds,
    relegatedClubIds,
    championClubIds,
    previousStandings,
    accrualFraction = 1,
  } = params;

  if (state.lastAnnualEconomicSettlementSeason === finishedSeason) {
    return { state, alreadySettled: true, summariesByClubId: {} };
  }
  const safeAccrual = Math.max(0, Math.min(1, Number.isFinite(accrualFraction) ? accrualFraction : 1));

  const leagueTierById = new Map<string, number>();
  const leaguePrizeFirstById = new Map<string, number>();
  for (const lg of state.leagues) {
    leagueTierById.set(lg.id, lg.tier);
    leaguePrizeFirstById.set(lg.id, lg.prizePoolFirst);
  }

  // Compute real average weekly payroll per division so commercial markets co-evolve
  // smoothly with generational OVR/wage shifts across 20-50 seasons (no frozen anchors)
  const effectiveWagesByClub = computeAllClubsEffectiveWeeklyWages(state.players);
  const leagueWageTotals = new Map<string, { sum: number; count: number }>();
  for (const [cid, club] of Object.entries(state.clubs)) {
    const w = effectiveWagesByClub.get(cid) ?? 0;
    const acc = leagueWageTotals.get(club.leagueId) ?? { sum: 0, count: 0 };
    acc.sum += w;
    acc.count += 1;
    leagueWageTotals.set(club.leagueId, acc);
  }

  // Compute finishing rank fraction (0 = last, 1 = 1st) from finished season standings
  const rankFactorByClub = new Map<string, number>();
  for (const [leagueId, tableMap] of Object.entries(previousStandings)) {
    const entries = Object.values(tableMap).sort(
      (a, b) =>
        b.points - a.points ||
        b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst) ||
        b.goalsFor - a.goalsFor ||
        a.clubId.localeCompare(b.clubId),
    );
    const total = Math.max(1, entries.length);
    entries.forEach((e, idx) => {
      rankFactorByClub.set(e.clubId, total > 1 ? 1 - idx / (total - 1) : 0.5);
    });
    void leagueId;
  }

  const nextClubs: Record<string, Club> = { ...state.clubs };
  const nextFinances: FinancialRecord[] = [...state.finances];
  const summariesByClubId: Record<string, AnnualEconomicSettlementSummary> = {};

  const clubIds = Object.keys(nextClubs).sort();
  for (const clubId of clubIds) {
    const club = nextClubs[clubId];
    const isUser = clubId === state.userClubId;
    const leagueTier =
      leagueTierById.get(club.leagueId) ?? (club.leagueId === 'conmebol_ext' ? 1 : 2);
    const fillRate = getClubFillRate(club, isUser, state.town);
    const expectedWeeklyTicket = Math.round(
      getSafeNonNegative(club.stadiumCapacity) *
        fillRate *
        getAverageTicketPrice(club.leagueId) *
        getExpectedHomeMatchesPerRound(club.leagueId),
    );
    const finishScore = rankFactorByClub.get(clubId) ?? 0.5;
    const estPrizeShare =
      (leaguePrizeFirstById.get(club.leagueId) ?? (club.leagueId === 'conmebol_ext' ? 22_000_000 : 0)) *
      (0.32 + finishScore * 0.55);
    const annualRevenueEstimate =
      (getSafeNonNegative(club.tvRightsWeekly) +
        getSafeNonNegative(club.sponsorWeekly) +
        expectedWeeklyTicket) *
        32 +
      estPrizeShare;

    // 1. Annual real operational & non-youth structural upkeep (all 92 clubs equally)
    const opBreakdown = computeAnnualClubOperationalMaintenance(
      club,
      leagueTier,
      annualRevenueEstimate,
    );

    // Corporate taxation, squad title/performance bonuses, and capital reinvestment on large idle cash hoards
    // Applied equally to all 92 clubs (user and AI) above 6x minimum cash reserve — prevents multi-billion hoarding
    const minReserve = getClubMinCashReserve(leagueTier, club.country);
    const excessCashThreshold = minReserve * 6;
    const excessCashOutflow =
      club.balance > excessCashThreshold
        ? Math.round(((club.balance - excessCashThreshold) * 0.14) / 10_000) * 10_000
        : 0;
    const operationalCost = Math.round(
      (opBreakdown.totalAnnualOperationalCost + excessCashOutflow) * safeAccrual,
    );

    // 2. Annual debt service on negative balance (real financing cost, capped for realistic restructuring)
    const debtServiceCost =
      club.balance < 0
        ? Math.round(
            Math.min(
              Math.round(annualRevenueEstimate * 0.1),
              Math.round(Math.abs(club.balance) * 0.07),
            ) * safeAccrual,
          )
        : 0;

    // 3. Endogenous division-anchored commercial contract recalibration
    // Blends static division prestige anchor (40%) with actual division wage economy (60%)
    // so generational OVR/wage shifts over 20-50 seasons keep every tier economically grounded
    // while preserving real inequality between rich/winning clubs and modest/struggling clubs.
    const anchor =
      DIVISION_COMMERCIAL_ANCHORS[club.leagueId] ?? DIVISION_COMMERCIAL_ANCHORS.br_b;
    const lgWageInfo = leagueWageTotals.get(club.leagueId);
    const lgAvgWage = lgWageInfo && lgWageInfo.count > 0 ? lgWageInfo.sum / lgWageInfo.count : 0;
    const staticCommercialSum = anchor.tvBaseWeekly + anchor.sponsorBaseWeekly;
    const tvShare = anchor.tvBaseWeekly / Math.max(1, staticCommercialSum);
    // Target commercial-to-payroll multiplier per tier (accounts for tickets + prizes + youth + overhead)
    const targetCommercialToWage =
      leagueTier === 4
        ? 1.04
        : leagueTier === 3
          ? 1.10
          : leagueTier === 2
            ? 1.14
            : club.country === 'Brasil'
              ? 1.17
              : club.leagueId === 'conmebol_ext'
                ? 1.24
                : 1.16;
    const endogenousCommercialSum =
      lgAvgWage > 0
        ? staticCommercialSum * 0.35 + lgAvgWage * targetCommercialToWage * 0.65
        : staticCommercialSum;
    const dynamicTvBase = endogenousCommercialSum * tvShare;
    const dynamicSponsorBase = endogenousCommercialSum * (1 - tvShare);

    const repDelta = (club.reputation - anchor.repPivot) * anchor.repSlope;
    const repMult = Math.max(0.68, Math.min(1.42, 1 + repDelta));
    const sportingMult =
      0.92 + finishScore * 0.16 + (championClubIds.has(clubId) ? 0.06 : 0);

    const targetTv =
      Math.round((dynamicTvBase * repMult * (0.95 + finishScore * 0.1)) / 5_000) * 5_000;
    const userCommerceBonus =
      isUser && state.town?.projects?.commerce
        ? 1 + (state.town.projects.commerce - 1) * 0.05
        : 1;
    const targetSponsor =
      Math.round(
        (dynamicSponsorBase * repMult * sportingMult * userCommerceBonus) / 5_000,
      ) * 5_000;

    const wasPromoted = promotedClubIds.has(clubId);
    const wasRelegated = relegatedClubIds.has(clubId);

    // Promoted clubs step up promptly; relegated clubs receive partial parachute transition;
    // clubs remaining in the same tier converge smoothly toward the real division market.
    const tvWeightNew = wasPromoted ? 0.85 : wasRelegated ? 0.65 : 0.42;
    const sponsorWeightNew = wasPromoted ? 0.60 : wasRelegated ? 0.55 : 0.35;

    const nextTvRightsWeekly = Math.max(
      85_000,
      Math.round(
        (getSafeNonNegative(club.tvRightsWeekly) * (1 - tvWeightNew) +
          targetTv * tvWeightNew) /
          5_000,
      ) * 5_000,
    );
    const nextSponsorWeekly = Math.max(
      90_000,
      Math.round(
        (getSafeNonNegative(club.sponsorWeekly) * (1 - sponsorWeightNew) +
          targetSponsor * sponsorWeightNew) /
          5_000,
      ) * 5_000,
    );

    const nextBalance = club.balance - operationalCost - debtServiceCost;
    nextClubs[clubId] = {
      ...club,
      balance: nextBalance,
      tvRightsWeekly: nextTvRightsWeekly,
      sponsorWeekly: nextSponsorWeekly,
    };

    summariesByClubId[clubId] = {
      clubId,
      operationalCost,
      debtServiceCost,
      nextTvRightsWeekly,
      nextSponsorWeekly,
    };

    if (isUser) {
      if (operationalCost > 0) {
        nextFinances.unshift({
          id: `fin_annual_op_s${finishedSeason}`,
          round: 1,
          season: nextSeason,
          category: 'Infraestrutura',
          description: `Manutenção anual de estádio, CT, análise, tributos e operação (Temp. ${finishedSeason})`,
          amount: -operationalCost,
        });
      }
      if (debtServiceCost > 0) {
        nextFinances.unshift({
          id: `fin_annual_debt_s${finishedSeason}`,
          round: 1,
          season: nextSeason,
          category: 'Infraestrutura',
          description: `Encargos financeiros sobre saldo negativo (Temp. ${finishedSeason})`,
          amount: -debtServiceCost,
        });
      }
    }
  }

  return {
    state: {
      ...state,
      clubs: nextClubs,
      finances: nextFinances.slice(0, 90),
      lastAnnualEconomicSettlementSeason: finishedSeason,
    },
    alreadySettled: false,
    summariesByClubId,
  };
}

