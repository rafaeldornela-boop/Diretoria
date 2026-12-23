import type { Club, FinancialRecord, GameState } from '../types/game';
import { computeClubEffectiveWeeklyWages } from './footballEcosystemEngine';
import { isSeniorSquadPlayer } from './playerEligibility';
import { computeClubCaptureWeeklyCost } from './regionalCaptureEngine';
import { computeWeeklyStaffPayroll } from './staffMarketEngine';
import { computeClubYouthWeeklyCost } from './youthAcademyEngine';

export interface WeeklyFinancesAndTownResult {
  updatedClub: Club;
  updatedTown: GameState['town'];
  updatedOwner: GameState['owner'];
  newFinances: FinancialRecord[];
}

/**
 * Weekly club financial ledger (ticket income, TV rights, sponsors, wages,
 * youth academy, capture network, scouts, staff), owner dividends, and
 * hometown symbiotic population/happiness update.
 */
export function applyWeeklyClubFinancesAndTownLoop(
  working: GameState,
): WeeklyFinancesAndTownResult {
// Weekly Club Finances + Hometown Symbiotic Loop
  const userClub = working.clubs[working.userClubId];
  const squad = Object.values(working.players).filter(
    (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p),
  );
  const wageBreakdown = computeClubEffectiveWeeklyWages(userClub.id, working.players);
  const weeklyWages = wageBreakdown.totalWeeklyWages;
  const youthCost = computeClubYouthWeeklyCost(userClub, working.players);
  const scoutWages = working.scouts
    .filter((s) => s.hired)
    .reduce((sum, s) => sum + s.weeklyWage, 0);
  const staffWages = computeWeeklyStaffPayroll(working.owner).totalWeeklyStaffPayroll;

  const userFixture = working.fixtures.find(
    (f) =>
      f.round === working.currentRound &&
      (f.homeClubId === userClub.id || f.awayClubId === userClub.id),
  );
  const isHomeGame = userFixture?.homeClubId === userClub.id;
  const fansNpc = working.town.npcs.find((n) => n.id === 'npc_fans');
  const fanAttendanceBoost = ((fansNpc?.approval ?? 70) - 50) * 0.004;
  const transportBoost = working.town.projects.transport * 0.035;
  const fillRate = Math.min(0.99, Math.max(0.55, 0.72 + fanAttendanceBoost + transportBoost));
  const avgTicketPrice = userClub.leagueId === 'br_d' ? 35 : userClub.leagueId === 'br_c' ? 48 : userClub.leagueId === 'br_b' ? 62 : 85;
  const ticketIncome = isHomeGame ? Math.round(userClub.stadiumCapacity * fillRate * avgTicketPrice) : 0;

  const newFinances: FinancialRecord[] = [...working.finances];
  if (ticketIncome > 0) {
    newFinances.unshift({
      id: `fin_ticket_s${working.season}_r${working.currentRound}`,
      round: working.currentRound,
      season: working.season,
      category: 'Bilheteria',
      description: `Renda em ${userClub.stadiumName} (${Math.round(fillRate * 100)}% lotação)`,
      amount: ticketIncome,
    });
  }
  const loanWageNote =
    wageBreakdown.loanedInCount > 0 || wageBreakdown.loanedOutCount > 0
      ? ` (${wageBreakdown.loanedInCount} emp. receb., ${wageBreakdown.loanedOutCount} emp. ced.)`
      : '';
  newFinances.unshift(
    {
      id: `fin_tv_s${working.season}_r${working.currentRound}`,
      round: working.currentRound,
      season: working.season,
      category: 'Direitos de TV',
      description: `Parcela semanal de transmissão (${userClub.name})`,
      amount: userClub.tvRightsWeekly,
    },
    {
      id: `fin_spon_s${working.season}_r${working.currentRound}`,
      round: working.currentRound,
      season: working.season,
      category: 'Patrocínio',
      description: `Receita comercial e patrocinadores`,
      amount: userClub.sponsorWeekly,
    },
    {
      id: `fin_wage_s${working.season}_r${working.currentRound}`,
      round: working.currentRound,
      season: working.season,
      category: 'Salários',
      description: `Folha do elenco (${squad.length})${loanWageNote} + comissão e staff`,
      amount: -(weeklyWages + staffWages),
    },
  );
  const captureCost = computeClubCaptureWeeklyCost(userClub);
  if (youthCost.totalWeeklyCost > 0) {
    newFinances.unshift({
      id: `fin_youth_s${working.season}_r${working.currentRound}`,
      round: working.currentRound,
      season: working.season,
      category: 'Base & Formação',
      description: `Categorias de Base (${youthCost.activeCategoryCount} cat. · ${youthCost.totalYouthPlayers} atletas · Nível ${userClub.facilities.youth}/5)`,
      amount: -youthCost.totalWeeklyCost,
    });
  }
  if (captureCost.totalWeeklyCost > 0) {
    newFinances.unshift({
      id: `fin_capture_s${working.season}_r${working.currentRound}`,
      round: working.currentRound,
      season: working.season,
      category: 'Base & Formação',
      description: `Rede de Captação (${captureCost.activePartnershipsCount} parceiros · ${captureCost.hiredScoutsCount} captadores)`,
      amount: -captureCost.totalWeeklyCost,
    });
  }
  if (scoutWages > 0) {
    newFinances.unshift({
      id: `fin_scout_s${working.season}_r${working.currentRound}`,
      round: working.currentRound,
      season: working.season,
      category: 'Olheiros',
      description: `Operação global de observação`,
      amount: -scoutWages,
    });
  }

  const netCash =
    ticketIncome +
    userClub.tvRightsWeekly +
    userClub.sponsorWeekly -
    weeklyWages -
    staffWages -
    youthCost.totalWeeklyCost -
    captureCost.totalWeeklyCost -
    scoutWages;
  const updatedClub: Club = {
    ...userClub,
    balance: userClub.balance + netCash,
  };

  // Owner weekly income (dividends + passive assets) & Town mood update
  const passiveIncome = working.owner.assets
    .filter((a) => a.owned)
    .reduce((sum, a) => sum + a.weeklyPassiveIncome, 0);
  const ownerDividend = Math.max(
    35_000,
    Math.round((userClub.sponsorWeekly + userClub.tvRightsWeekly) * 0.04),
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
    updatedTown,
    updatedOwner,
    newFinances,
  };
}
