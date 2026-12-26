import type { Club, FinancialRecord, Fixture, GameState, Player } from '../types/game';
import {
  computeAllClubsEffectiveWeeklyWages,
  computeClubEffectiveWeeklyWages,
} from './footballEcosystemEngine';
import { isSeniorSquadPlayer } from './playerEligibility';
import {
  computeClubCaptureWeeklyCost,
  type CaptureWeeklyCostBreakdown,
} from './regionalCaptureEngine';
import { computeWeeklyStaffPayroll } from './staffMarketEngine';
import { isYouthAcademyPlayer } from './worldPopulationEngine';
import {
  computeClubYouthWeeklyCost,
  type YouthWeeklyCostBreakdown,
} from './youthAcademyEngine';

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

function getAverageTicketPrice(leagueId: string): number {
  return leagueId === 'br_d' ? 35 : leagueId === 'br_c' ? 48 : leagueId === 'br_b' ? 62 : 85;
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

  if (working.finances.some((r) => r.id === roundTvRecordId)) {
    return {
      updatedClub: userClub,
      updatedClubs: { ...working.clubs },
      settlementsByClubId: {},
      alreadySettled: true,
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
    if (!p.clubId) continue;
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
    updatedTown,
    updatedOwner,
    newFinances,
  };
}
