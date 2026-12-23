import type { ActivePersonalLeave, Player } from '../types/game';

/**
 * Pure, read-only player lifecycle, squad-level, and non-medical behavioral eligibility predicates.
 * Zero engine dependencies to prevent circular imports across tactics, population, behavior, news,
 * and return-to-play modules.
 */
export function isPlayerActive(player: Player | undefined | null): boolean {
  return Boolean(player && player.careerStatus !== 'retired');
}

export function isYouthAcademyPlayer(player: Player | undefined | null): boolean {
  return Boolean(
    player &&
      player.careerStatus !== 'retired' &&
      player.squadLevel === 'youth' &&
      player.clubId !== null,
  );
}

export function isSeniorSquadPlayer(player: Player | undefined | null): boolean {
  return Boolean(
    player &&
      player.careerStatus !== 'retired' &&
      player.squadLevel !== 'youth',
  );
}

/**
 * Pure read-only check for whether an approved personal leave has started for the given round/season.
 */
export function hasLeaveStarted(
  leave: ActivePersonalLeave,
  currentRound?: number,
  currentSeason?: number,
): boolean {
  if (currentRound === undefined) return true;
  if (currentSeason !== undefined) {
    if (currentSeason > leave.startedSeason) return true;
    if (currentSeason < leave.startedSeason) return false;
  }
  return currentRound >= leave.startedRound;
}

/**
 * Pure read-only check for temporary non-medical unavailability (approved leave OR disciplinary/legal).
 * Kept strictly separate from medical injury checks (isPlayerUnavailableDueToInjury).
 */
export function isPlayerUnavailableBehaviorally(
  player: Player,
  currentRound?: number,
  currentSeason?: number,
): boolean {
  const leave = player.behavior?.personalLife.activeLeave;
  const leaveActive = Boolean(
    leave && leave.matchesRemaining > 0 && hasLeaveStarted(leave, currentRound, currentSeason),
  );
  return (
    (player.behavior?.personalLife.activeEffect?.unavailableRoundsRemaining ?? 0) > 0 ||
    leaveActive
  );
}
