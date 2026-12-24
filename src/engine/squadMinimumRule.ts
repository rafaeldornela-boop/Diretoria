import type { Player, Position } from '../types/game';
import { isSeniorSquadPlayer } from './playerEligibility';
import {
  canClubReleaseSeniorGoalkeeper,
  isSeniorPlayerEligibleForMatch,
} from './tacticsEngine';

/**
 * Central rule for the minimum number of professional players per club (Etapa 2.1).
 * Counts every non-retired, non-youth player currently linked to the club (`clubId`),
 * including injured, suspended, on personal leave/away, and loaned-in players.
 * Loaned-out players count for the destination club where their `clubId` points.
 */
export const MIN_PROFESSIONAL_SQUAD_SIZE = 32;

/**
 * Shared squad-size ceilings and thresholds derived from MIN_PROFESSIONAL_SQUAD_SIZE
 * so loans, autonomous market, and ecosystem transfers share a single source of truth.
 */
export const MAX_PROFESSIONAL_SQUAD_FOR_LOAN = MIN_PROFESSIONAL_SQUAD_SIZE + 6; // 38
export const LOAN_ROOM_SCORE_REFERENCE = MAX_PROFESSIONAL_SQUAD_FOR_LOAN - 2; // 36
export const LOAN_SPACE_GUARANTEED_THRESHOLD = MIN_PROFESSIONAL_SQUAD_SIZE; // 32
export const MAX_AI_SQUAD_FOR_BUY = MIN_PROFESSIONAL_SQUAD_SIZE + 5; // 37
export const MAX_AI_SQUAD_FOR_FREE_AGENT = MIN_PROFESSIONAL_SQUAD_SIZE + 4; // 36
export const MAX_AI_SQUAD_FOR_YOUTH_REPLACEMENT = MIN_PROFESSIONAL_SQUAD_SIZE + 4; // 36
export const MAX_AI_SQUAD_FOR_LOAN_RECEIVER = MIN_PROFESSIONAL_SQUAD_SIZE + 3; // 35
export const AI_STARTER_REPLACEMENT_TRIGGER_MAX_SQUAD = MIN_PROFESSIONAL_SQUAD_SIZE + 2; // 34

/**
 * Core 19-player skeleton preserved from the original world generation template.
 * Used as the baseline core group before filling the 13 complementary depth slots
 * in initial world generation.
 */
export const CORE_SQUAD_POSITION_TEMPLATE: readonly Position[] = [
  'GOL', 'GOL',
  'ZAG', 'ZAG', 'ZAG', 'ZAG',
  'LD', 'LD',
  'LE', 'LE',
  'VOL', 'VOL',
  'MC', 'MC',
  'MEI',
  'PD', 'PE',
  'ATA', 'ATA',
];

/**
 * Orientative 32-player positional distribution (reference for initial generation
 * and replenishment — never a rigid quota for already-complete squads):
 * - Goleiros: 3 (GOL: 3)
 * - Zagueiros: 4 (ZAG: 4)
 * - Laterais: 4 (LD: 2, LE: 2)
 * - Volantes: 4 (VOL: 4)
 * - Meias: 6 (MC: 3, MEI: 3)
 * - Pontas: 5 (PD: 3, PE: 2)
 * - Atacantes: 6 (ATA: 6)
 */
export const PROFESSIONAL_SQUAD_POSITION_DISTRIBUTION: Readonly<Record<Position, number>> = {
  GOL: 3,
  ZAG: 4,
  LD: 2,
  LE: 2,
  VOL: 4,
  MC: 3,
  MEI: 3,
  PD: 3,
  PE: 2,
  ATA: 6,
};

/**
 * Complementary 13 depth slots extending the 19-man core template to 32 players.
 */
export const DEPTH_SQUAD_POSITION_TEMPLATE: readonly Position[] = [
  'GOL',
  'VOL', 'VOL',
  'MC',
  'MEI', 'MEI',
  'PD', 'PD',
  'PE',
  'ATA', 'ATA', 'ATA', 'ATA',
];

/**
 * Full 32-player orientative position template (core 19 + depth 13).
 */
export const PROFESSIONAL_SQUAD_POSITION_TEMPLATE: Position[] = [
  ...CORE_SQUAD_POSITION_TEMPLATE,
  ...DEPTH_SQUAD_POSITION_TEMPLATE,
];

const ORIENTATIVE_POSITION_ORDER: readonly Position[] = [
  'GOL',
  'ZAG',
  'LD',
  'LE',
  'VOL',
  'MC',
  'MEI',
  'PD',
  'PE',
  'ATA',
];

export const MIN_OPERATIONAL_GOALKEEPERS = 1;
export const PREFERRED_MIN_GOALKEEPERS = 2;
const CRITICAL_MIN_GOALKEEPERS = PREFERRED_MIN_GOALKEEPERS;

/**
 * Returns true if the player counts toward `clubId`'s professional squad total.
 * - Counts injured, suspended, and away/on-leave players.
 * - Counts loaned players strictly for their current `clubId`.
 * - Excludes retired players and unpromoted youth academy players (`squadLevel === 'youth'`).
 */
export function isClubProfessionalPlayer(
  player: Player | undefined | null,
  clubId: string,
): boolean {
  return Boolean(player && player.clubId === clubId && isSeniorSquadPlayer(player));
}

/**
 * Returns all professional players currently linked to `clubId`.
 */
export function getClubProfessionalSquad(
  players: Record<string, Player> | readonly Player[],
  clubId: string,
): Player[] {
  const list = Array.isArray(players) ? players : Object.values(players);
  return list.filter((p) => isClubProfessionalPlayer(p, clubId));
}

/**
 * Counts professional players currently linked to `clubId`.
 */
export function countClubProfessionalPlayers(
  players: Record<string, Player> | readonly Player[],
  clubId: string,
): number {
  const list = Array.isArray(players) ? players : Object.values(players);
  let count = 0;
  for (let i = 0; i < list.length; i++) {
    if (isClubProfessionalPlayer(list[i], clubId)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Evaluates a club's final professional squad count after a movement (sale, release,
 * loan, signing, or multi-player swap) against the central minimum floor.
 */
export function evaluateSquadBalanceAfterMove(params: {
  currentCount: number;
  outgoingCount: number;
  incomingCount: number;
  minSize?: number;
}): { allowed: boolean; afterCount: number; minSize: number } {
  const minSize = params.minSize ?? MIN_PROFESSIONAL_SQUAD_SIZE;
  const afterCount = params.currentCount - params.outgoingCount + params.incomingCount;
  return {
    allowed: afterCount >= minSize,
    afterCount,
    minSize,
  };
}

/**
 * Standardized goalkeeper protection across sales, buys, loans, swaps, and autonomous market:
 * - Operational minimum: ALWAYS preserves at least 1 fit professional GK (`MIN_OPERATIONAL_GOALKEEPERS = 1`).
 * - Preferred depth: 2 professional GKs (`PREFERRED_MIN_GOALKEEPERS = 2`), enforced when `requirePreferredDepth`
 *   is true (loans, AI market, swaps without GK replacement).
 * - Planned replacement exception: incoming GKs count toward both final count and fit GK count
 *   (e.g., GK-for-GK swaps keep depth intact).
 */
export function evaluateGoalkeeperProtectionAfterMove(params: {
  currentSquad: readonly Player[];
  outgoingPlayer: Player;
  incomingPlayers?: readonly Player[];
  currentRound?: number;
  currentSeason?: number;
  requirePreferredDepth?: boolean;
}): {
  allowed: boolean;
  gksBefore: number;
  gksAfter: number;
  fitGksAfter: number;
  belowPreferredDepth: boolean;
  reason?: 'no_fit_gk' | 'below_preferred_depth';
} {
  const { currentSquad, outgoingPlayer, currentRound, currentSeason } = params;
  const incomingPlayers = params.incomingPlayers ?? [];
  const requirePreferredDepth = params.requirePreferredDepth ?? true;

  const gksBefore = currentSquad.filter((p) => p.position === 'GOL').length;
  const incomingGks = incomingPlayers.filter(
    (p) => p.position === 'GOL' && isSeniorSquadPlayer(p),
  );
  const incomingFitGks = incomingGks.filter((p) =>
    isSeniorPlayerEligibleForMatch(p, currentRound, currentSeason),
  ).length;

  if (outgoingPlayer.position !== 'GOL') {
    const gksAfter = gksBefore + incomingGks.length;
    return {
      allowed: true,
      gksBefore,
      gksAfter,
      fitGksAfter: gksAfter,
      belowPreferredDepth: gksAfter < PREFERRED_MIN_GOALKEEPERS,
    };
  }

  const gksAfter = gksBefore - 1 + incomingGks.length;
  const baseCheck = canClubReleaseSeniorGoalkeeper(
    currentSquad,
    outgoingPlayer,
    currentRound,
    currentSeason,
  );
  const fitGksAfter = baseCheck.eligibleGksAfter + incomingFitGks;

  if (fitGksAfter < MIN_OPERATIONAL_GOALKEEPERS) {
    return {
      allowed: false,
      gksBefore,
      gksAfter,
      fitGksAfter,
      belowPreferredDepth: gksAfter < PREFERRED_MIN_GOALKEEPERS,
      reason: 'no_fit_gk',
    };
  }

  const belowPreferredDepth = gksAfter < PREFERRED_MIN_GOALKEEPERS;
  if (requirePreferredDepth && belowPreferredDepth) {
    return {
      allowed: false,
      gksBefore,
      gksAfter,
      fitGksAfter,
      belowPreferredDepth: true,
      reason: 'below_preferred_depth',
    };
  }

  return {
    allowed: true,
    gksBefore,
    gksAfter,
    fitGksAfter,
    belowPreferredDepth,
  };
}

/**
 * Computes the exact list of positions needed to bring `activeSquad` up to `targetSize`
 * (defaults to MIN_PROFESSIONAL_SQUAD_SIZE = 32).
 *
 * Guarantees idempotency: if `activeSquad.length >= targetSize`, always returns `[]`
 * regardless of the squad's existing positional breakdown.
 */
export function computeProfessionalSquadDeficits(
  activeSquad: readonly Player[],
  targetSize: number = MIN_PROFESSIONAL_SQUAD_SIZE,
): Position[] {
  const neededTotal = Math.max(0, targetSize - activeSquad.length);
  if (neededTotal === 0) return [];

  const counts: Record<Position, number> = {
    GOL: 0,
    ZAG: 0,
    LD: 0,
    LE: 0,
    VOL: 0,
    MC: 0,
    MEI: 0,
    PD: 0,
    PE: 0,
    ATA: 0,
  };
  for (const p of activeSquad) {
    counts[p.position] = (counts[p.position] || 0) + 1;
  }

  const deficits: Position[] = [];

  // 1. Prioritize critical goalkeeper floor (up to 2 GKs, capped at neededTotal)
  while (
    deficits.length < neededTotal &&
    counts.GOL + deficits.length < CRITICAL_MIN_GOALKEEPERS
  ) {
    deficits.push('GOL');
  }
  if (deficits.length >= neededTotal) return deficits;

  // 2. Fill remaining gaps against the orientative 32-player distribution
  const remainingByPos: Array<{ pos: Position; missing: number }> = [];
  for (const pos of ORIENTATIVE_POSITION_ORDER) {
    const alreadyQueued = pos === 'GOL' ? deficits.length : 0;
    const missing = Math.max(
      0,
      PROFESSIONAL_SQUAD_POSITION_DISTRIBUTION[pos] - counts[pos] - alreadyQueued,
    );
    if (missing > 0) {
      remainingByPos.push({ pos, missing });
    }
  }

  // Round-robin through positions with remaining deficits (prioritizing larger gaps)
  // so small refills remain balanced instead of dumping everything into one line.
  remainingByPos.sort((a, b) => b.missing - a.missing);
  while (deficits.length < neededTotal) {
    let addedInPass = false;
    for (const entry of remainingByPos) {
      if (entry.missing > 0 && deficits.length < neededTotal) {
        deficits.push(entry.pos);
        entry.missing -= 1;
        addedInPass = true;
      }
    }
    if (!addedInPass) break;
  }

  // 3. Fallback when existing surplus in some positions hides gaps elsewhere
  let fallbackIdx = 0;
  while (deficits.length < neededTotal) {
    const pos =
      PROFESSIONAL_SQUAD_POSITION_TEMPLATE[
        fallbackIdx % PROFESSIONAL_SQUAD_POSITION_TEMPLATE.length
      ];
    if (pos !== 'GOL') {
      deficits.push(pos);
    }
    fallbackIdx += 1;
  }

  return deficits;
}
