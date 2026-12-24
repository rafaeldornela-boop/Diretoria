import type { Club, GameState, Player } from '../types/game';
import { clamp } from './playerIdentityEngine';
import { canClubReleaseSeniorPlayer } from './tacticsEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';
import {
  evaluateGoalkeeperProtectionAfterMove,
  LOAN_ROOM_SCORE_REFERENCE,
  LOAN_SPACE_GUARANTEED_THRESHOLD,
  MAX_PROFESSIONAL_SQUAD_FOR_LOAN,
  MIN_PROFESSIONAL_SQUAD_SIZE,
} from './squadMinimumRule';

export interface EligibleLoanDestination {
  club: Club;
  fitScore: number;
  suggestedWageSharePct: number;
  maxWageSharePct: number;
  interestReason: string;
}

/**
 * Lists AI clubs interested/eligible to take a player on loan based on squad size,
 * positional depth, reputation fit, and active market interest.
 */
export function getEligibleLoanDestinations(
  state: GameState,
  playerId: string,
): EligibleLoanDestination[] {
  const player = state.players[playerId];
  if (!player || !isSeniorSquadPlayer(player) || !player.clubId || player.activeLoan) {
    return [];
  }
  const originClub = state.clubs[player.clubId];
  if (!originClub) return [];

  const originSquad = Object.values(state.players).filter(
    (p) => p.clubId === originClub.id && isSeniorSquadPlayer(p),
  );
  if (originSquad.length <= MIN_PROFESSIONAL_SQUAD_SIZE) return [];
  if (
    !canClubReleaseSeniorPlayer(originSquad, player, state.currentRound, state.season).allowed
  ) {
    return [];
  }
  if (
    !evaluateGoalkeeperProtectionAfterMove({
      currentSquad: originSquad,
      outgoingPlayer: player,
      currentRound: state.currentRound,
      currentSeason: state.season,
      requirePreferredDepth: true,
    }).allowed
  ) {
    return [];
  }

  const squadsByClub = new Map<string, Player[]>();
  for (const p of Object.values(state.players)) {
    if (!isSeniorSquadPlayer(p) || !p.clubId) continue;
    let arr = squadsByClub.get(p.clubId);
    if (!arr) {
      arr = [];
      squadsByClub.set(p.clubId, arr);
    }
    arr.push(p);
  }

  const interestSet = new Set(player.marketInterestClubIds || []);
  const results: EligibleLoanDestination[] = [];

  for (const c of Object.values(state.clubs)) {
    if (c.id === originClub.id || c.leagueId === 'conmebol_ext') continue;
    const squad = squadsByClub.get(c.id) || [];
    if (squad.length >= MAX_PROFESSIONAL_SQUAD_FOR_LOAN) continue;
    if (c.balance < player.wage * 6) continue;

    const samePosCount = squad.filter((x) => x.position === player.position).length;
    const minNeeded = player.position === 'GOL' ? 2 : player.position === 'ZAG' ? 4 : 2;
    const posNeed = Math.max(0, minNeeded - samePosCount);
    const hasInterest = interestSet.has(c.id);

    const avgPosOvr =
      samePosCount > 0
        ? squad
            .filter((x) => x.position === player.position)
            .reduce((s, x) => s + x.overall, 0) / samePosCount
        : c.reputation - 5;

    const tierFit =
      player.overall >= avgPosOvr - 2 && c.reputation <= originClub.reputation + 6
        ? 12 - Math.abs(c.reputation - (player.overall - 2)) * 0.4
        : 0;
    const squadRoomScore = Math.max(0, LOAN_ROOM_SCORE_REFERENCE - squad.length) * 1.4;
    const fitScore =
      (hasInterest ? 14 : 0) + posNeed * 9 + tierFit + squadRoomScore;

    if (fitScore <= 4) continue;

    const affordRatio = clamp(c.wageBudget / Math.max(150_000, player.wage * 12), 0.35, 1.0);
    const maxShare =
      Math.round(
        clamp(
          0.5 +
            (c.reputation - 52) * 0.011 +
            (player.overall >= avgPosOvr + 2 ? 0.12 : 0) +
            (posNeed > 0 ? 0.1 : 0) +
            affordRatio * 0.1,
          0.5,
          1.0,
        ) * 20,
      ) / 20;
    const suggested =
      Math.round(clamp(maxShare - 0.1, 0.4, Math.min(0.9, maxShare)) * 20) / 20;

    let reason = 'Busca opção para compor elenco';
    if (hasInterest) reason = 'Monitorou o atleta na última janela';
    else if (posNeed > 0) reason = `Carência na posição (${player.position})`;
    else if (player.overall >= avgPosOvr + 2) reason = 'Reforço técnico imediato';
    else if (squad.length <= LOAN_SPACE_GUARANTEED_THRESHOLD) reason = 'Espaço garantido no grupo';

    results.push({
      club: c,
      fitScore,
      suggestedWageSharePct: suggested,
      maxWageSharePct: maxShare,
      interestReason: reason,
    });
  }

  return results
    .sort((a, b) => b.fitScore - a.fitScore || b.club.reputation - a.club.reputation || a.club.id.localeCompare(b.club.id))
    .slice(0, 20);
}
