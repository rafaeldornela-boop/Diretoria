import {
  FormationKey,
  Player,
  PlayerRole,
  Position,
  TacticalMetrics,
  TacticsConfig,
} from '../types/game';
import { isPlayerUnavailableDueToInjury } from './injuryEngine';
import {
  isPlayerUnavailableBehaviorally,
  isSeniorSquadPlayer,
} from './playerEligibility';

export interface FormationSlot {
  slotIndex: number;
  label: string;
  position: Position;
  defaultRole: PlayerRole;
  x: number; // 0 (own goal) to 100 (opponent goal)
  y: number; // 0 (left touchline) to 100 (right touchline)
}

export const FORMATION_SLOTS: Record<FormationKey, FormationSlot[]> = {
  '4-3-3': [
    { slotIndex: 0, label: 'GOL', position: 'GOL', defaultRole: 'Goleiro Líbero', x: 7, y: 50 },
    { slotIndex: 1, label: 'LE', position: 'LE', defaultRole: 'Lateral Ofensivo', x: 26, y: 15 },
    { slotIndex: 2, label: 'ZAG', position: 'ZAG', defaultRole: 'Zagueiro Construtor', x: 22, y: 38 },
    { slotIndex: 3, label: 'ZAG', position: 'ZAG', defaultRole: 'Zagueiro Rebatedor', x: 22, y: 62 },
    { slotIndex: 4, label: 'LD', position: 'LD', defaultRole: 'Lateral Ofensivo', x: 26, y: 85 },
    { slotIndex: 5, label: 'VOL', position: 'VOL', defaultRole: 'Volante Primeiro', x: 42, y: 50 },
    { slotIndex: 6, label: 'MC', position: 'MC', defaultRole: 'Box-to-Box', x: 54, y: 31 },
    { slotIndex: 7, label: 'MC', position: 'MC', defaultRole: 'Armador Avançado', x: 56, y: 69 },
    { slotIndex: 8, label: 'PE', position: 'PE', defaultRole: 'Ponta Invertido', x: 76, y: 18 },
    { slotIndex: 9, label: 'ATA', position: 'ATA', defaultRole: 'Centroavante Fixo', x: 83, y: 50 },
    { slotIndex: 10, label: 'PD', position: 'PD', defaultRole: 'Ponta Invertido', x: 76, y: 82 },
  ],
  '4-2-3-1': [
    { slotIndex: 0, label: 'GOL', position: 'GOL', defaultRole: 'Goleiro Líbero', x: 7, y: 50 },
    { slotIndex: 1, label: 'LE', position: 'LE', defaultRole: 'Lateral Ofensivo', x: 25, y: 15 },
    { slotIndex: 2, label: 'ZAG', position: 'ZAG', defaultRole: 'Zagueiro Construtor', x: 21, y: 38 },
    { slotIndex: 3, label: 'ZAG', position: 'ZAG', defaultRole: 'Zagueiro Rebatedor', x: 21, y: 62 },
    { slotIndex: 4, label: 'LD', position: 'LD', defaultRole: 'Lateral Ofensivo', x: 25, y: 85 },
    { slotIndex: 5, label: 'VOL', position: 'VOL', defaultRole: 'Volante Primeiro', x: 41, y: 36 },
    { slotIndex: 6, label: 'VOL', position: 'VOL', defaultRole: 'Box-to-Box', x: 41, y: 64 },
    { slotIndex: 7, label: 'PE', position: 'PE', defaultRole: 'Ponta Invertido', x: 65, y: 18 },
    { slotIndex: 8, label: 'MEI', position: 'MEI', defaultRole: 'Armador Avançado', x: 64, y: 50 },
    { slotIndex: 9, label: 'PD', position: 'PD', defaultRole: 'Extremo Clássico', x: 65, y: 82 },
    { slotIndex: 10, label: 'ATA', position: 'ATA', defaultRole: 'Centroavante Fixo', x: 84, y: 50 },
  ],
  '3-5-2': [
    { slotIndex: 0, label: 'GOL', position: 'GOL', defaultRole: 'Goleiro Líbero', x: 7, y: 50 },
    { slotIndex: 1, label: 'ZAG', position: 'ZAG', defaultRole: 'Zagueiro Construtor', x: 22, y: 26 },
    { slotIndex: 2, label: 'ZAG', position: 'ZAG', defaultRole: 'Zagueiro Rebatedor', x: 20, y: 50 },
    { slotIndex: 3, label: 'ZAG', position: 'ZAG', defaultRole: 'Zagueiro Construtor', x: 22, y: 74 },
    { slotIndex: 4, label: 'LE', position: 'LE', defaultRole: 'Lateral Ofensivo', x: 47, y: 12 },
    { slotIndex: 5, label: 'VOL', position: 'VOL', defaultRole: 'Volante Primeiro', x: 42, y: 38 },
    { slotIndex: 6, label: 'MC', position: 'MC', defaultRole: 'Box-to-Box', x: 48, y: 62 },
    { slotIndex: 7, label: 'MEI', position: 'MEI', defaultRole: 'Armador Avançado', x: 62, y: 50 },
    { slotIndex: 8, label: 'LD', position: 'LD', defaultRole: 'Lateral Ofensivo', x: 47, y: 88 },
    { slotIndex: 9, label: 'ATA', position: 'ATA', defaultRole: 'Falso 9', x: 80, y: 37 },
    { slotIndex: 10, label: 'ATA', position: 'ATA', defaultRole: 'Centroavante Fixo', x: 82, y: 63 },
  ],
  '4-4-2': [
    { slotIndex: 0, label: 'GOL', position: 'GOL', defaultRole: 'Goleiro Líbero', x: 7, y: 50 },
    { slotIndex: 1, label: 'LE', position: 'LE', defaultRole: 'Lateral Ofensivo', x: 25, y: 15 },
    { slotIndex: 2, label: 'ZAG', position: 'ZAG', defaultRole: 'Zagueiro Rebatedor', x: 21, y: 38 },
    { slotIndex: 3, label: 'ZAG', position: 'ZAG', defaultRole: 'Zagueiro Construtor', x: 21, y: 62 },
    { slotIndex: 4, label: 'LD', position: 'LD', defaultRole: 'Lateral Ofensivo', x: 25, y: 85 },
    { slotIndex: 5, label: 'PE', position: 'PE', defaultRole: 'Extremo Clássico', x: 52, y: 15 },
    { slotIndex: 6, label: 'MC', position: 'MC', defaultRole: 'Volante Primeiro', x: 46, y: 39 },
    { slotIndex: 7, label: 'MC', position: 'MC', defaultRole: 'Box-to-Box', x: 46, y: 61 },
    { slotIndex: 8, label: 'PD', position: 'PD', defaultRole: 'Extremo Clássico', x: 52, y: 85 },
    { slotIndex: 9, label: 'ATA', position: 'ATA', defaultRole: 'Falso 9', x: 79, y: 38 },
    { slotIndex: 10, label: 'ATA', position: 'ATA', defaultRole: 'Centroavante Fixo', x: 82, y: 62 },
  ],
  '5-3-2': [
    { slotIndex: 0, label: 'GOL', position: 'GOL', defaultRole: 'Goleiro Líbero', x: 7, y: 50 },
    { slotIndex: 1, label: 'LE', position: 'LE', defaultRole: 'Lateral Ofensivo', x: 32, y: 12 },
    { slotIndex: 2, label: 'ZAG', position: 'ZAG', defaultRole: 'Zagueiro Rebatedor', x: 20, y: 30 },
    { slotIndex: 3, label: 'ZAG', position: 'ZAG', defaultRole: 'Zagueiro Construtor', x: 18, y: 50 },
    { slotIndex: 4, label: 'ZAG', position: 'ZAG', defaultRole: 'Zagueiro Rebatedor', x: 20, y: 70 },
    { slotIndex: 5, label: 'LD', position: 'LD', defaultRole: 'Lateral Ofensivo', x: 32, y: 88 },
    { slotIndex: 6, label: 'VOL', position: 'VOL', defaultRole: 'Volante Primeiro', x: 45, y: 50 },
    { slotIndex: 7, label: 'MC', position: 'MC', defaultRole: 'Box-to-Box', x: 55, y: 30 },
    { slotIndex: 8, label: 'MC', position: 'MC', defaultRole: 'Armador Avançado', x: 55, y: 70 },
    { slotIndex: 9, label: 'ATA', position: 'ATA', defaultRole: 'Falso 9', x: 80, y: 38 },
    { slotIndex: 10, label: 'ATA', position: 'ATA', defaultRole: 'Centroavante Fixo', x: 82, y: 62 },
  ],
  '4-1-4-1': [
    { slotIndex: 0, label: 'GOL', position: 'GOL', defaultRole: 'Goleiro Líbero', x: 7, y: 50 },
    { slotIndex: 1, label: 'LE', position: 'LE', defaultRole: 'Lateral Ofensivo', x: 25, y: 15 },
    { slotIndex: 2, label: 'ZAG', position: 'ZAG', defaultRole: 'Zagueiro Construtor', x: 21, y: 38 },
    { slotIndex: 3, label: 'ZAG', position: 'ZAG', defaultRole: 'Zagueiro Rebatedor', x: 21, y: 62 },
    { slotIndex: 4, label: 'LD', position: 'LD', defaultRole: 'Lateral Ofensivo', x: 25, y: 85 },
    { slotIndex: 5, label: 'VOL', position: 'VOL', defaultRole: 'Volante Primeiro', x: 39, y: 50 },
    { slotIndex: 6, label: 'PE', position: 'PE', defaultRole: 'Extremo Clássico', x: 61, y: 15 },
    { slotIndex: 7, label: 'MC', position: 'MC', defaultRole: 'Box-to-Box', x: 56, y: 38 },
    { slotIndex: 8, label: 'MEI', position: 'MEI', defaultRole: 'Armador Avançado', x: 58, y: 62 },
    { slotIndex: 9, label: 'PD', position: 'PD', defaultRole: 'Ponta Invertido', x: 61, y: 85 },
    { slotIndex: 10, label: 'ATA', position: 'ATA', defaultRole: 'Centroavante Fixo', x: 83, y: 50 },
  ],
};

const POSITION_COMPATIBILITY: Record<Position, Position[]> = {
  GOL: ['GOL'],
  ZAG: ['ZAG', 'VOL', 'LD', 'LE'],
  LD: ['LD', 'LE', 'ZAG', 'PD'],
  LE: ['LE', 'LD', 'ZAG', 'PE'],
  VOL: ['VOL', 'MC', 'ZAG', 'MEI'],
  MC: ['MC', 'VOL', 'MEI'],
  MEI: ['MEI', 'MC', 'PD', 'PE', 'ATA'],
  PD: ['PD', 'PE', 'MEI', 'ATA', 'LD'],
  PE: ['PE', 'PD', 'MEI', 'ATA', 'LE'],
  ATA: ['ATA', 'PD', 'PE', 'MEI'],
};

export const COMPATIBLE_ROLES_BY_POSITION: Record<Position, readonly PlayerRole[]> = {
  GOL: ['Goleiro Líbero'],
  ZAG: ['Zagueiro Construtor', 'Zagueiro Rebatedor'],
  LD: ['Lateral Ofensivo', 'Ala Invertido'],
  LE: ['Lateral Ofensivo', 'Ala Invertido'],
  VOL: ['Volante Primeiro', 'Box-to-Box'],
  MC: ['Box-to-Box', 'Armador Avançado', 'Volante Primeiro'],
  MEI: ['Armador Avançado', 'Box-to-Box', 'Falso 9'],
  PD: ['Ponta Invertido', 'Extremo Clássico'],
  PE: ['Ponta Invertido', 'Extremo Clássico'],
  ATA: ['Centroavante Fixo', 'Falso 9'],
};

export function isRoleCompatibleWithPosition(role: PlayerRole, position: Position): boolean {
  const allowed = COMPATIBLE_ROLES_BY_POSITION[position];
  return Array.isArray(allowed) && allowed.includes(role);
}

export interface PositionalFitProfile {
  position: Position;
  secondaryPositions?: readonly Position[];
  positionFamiliarity?: Partial<Record<Position, number>>;
}

export type PositionalFitTier =
  | 'natural'
  | 'familiar'
  | 'secondary'
  | 'adjacent'
  | 'improvised'
  | 'incompatible_gk';

export interface PositionalFitResult {
  fitFactor: number;
  tier: PositionalFitTier;
  allowedForVoluntarySub: boolean;
  allowedForForcedSub: boolean;
}

/**
 * Single source of truth for positional compatibility across coach perception/judgment,
 * formation changes, and match engine substitution validation/execution.
 */
export function evaluatePositionalFit(
  playerOrPos: Position | PositionalFitProfile,
  slotPos: Position,
): PositionalFitResult {
  const playerPos: Position = typeof playerOrPos === 'string' ? playerOrPos : playerOrPos.position;
  const isGkMismatch = (playerPos === 'GOL') !== (slotPos === 'GOL');

  if (playerPos === slotPos) {
    return {
      fitFactor: 1.0,
      tier: 'natural',
      allowedForVoluntarySub: true,
      allowedForForcedSub: true,
    };
  }

  if (isGkMismatch) {
    return {
      fitFactor: 0.45,
      tier: 'incompatible_gk',
      allowedForVoluntarySub: false,
      // Allowed strictly as last-resort emergency fallback in forced injury replacement
      allowedForForcedSub: true,
    };
  }

  if (typeof playerOrPos !== 'string') {
    const explicitFam = playerOrPos.positionFamiliarity?.[slotPos];
    if (typeof explicitFam === 'number' && Number.isFinite(explicitFam)) {
      // 60-92 familiarity maps smoothly to 0.84-0.97 fit
      const fitFactor = Math.max(0.75, Math.min(0.98, 0.62 + (explicitFam / 100) * 0.37));
      return {
        fitFactor,
        tier: explicitFam >= 60 ? 'familiar' : 'improvised',
        allowedForVoluntarySub: fitFactor >= 0.84,
        allowedForForcedSub: true,
      };
    }
    if (playerOrPos.secondaryPositions?.includes(slotPos)) {
      return {
        fitFactor: 0.92,
        tier: 'secondary',
        allowedForVoluntarySub: true,
        allowedForForcedSub: true,
      };
    }
  }

  const compat = POSITION_COMPATIBILITY[slotPos] || [];
  const idx = compat.indexOf(playerPos);
  if (idx === 1) {
    return {
      fitFactor: 0.92,
      tier: 'adjacent',
      allowedForVoluntarySub: true,
      allowedForForcedSub: true,
    };
  }
  if (idx > 1) {
    return {
      fitFactor: 0.84,
      tier: 'adjacent',
      allowedForVoluntarySub: true,
      allowedForForcedSub: true,
    };
  }
  return {
    fitFactor: 0.72,
    tier: 'improvised',
    allowedForVoluntarySub: false,
    allowedForForcedSub: true,
  };
}

export function computePositionFitFactorFast(
  playerOrPos: Position | PositionalFitProfile,
  slotPos: Position,
): number {
  const playerPos: Position = typeof playerOrPos === 'string' ? playerOrPos : playerOrPos.position;
  if (playerPos === slotPos) return 1.0;
  if ((playerPos === 'GOL') !== (slotPos === 'GOL')) return 0.45;

  if (typeof playerOrPos !== 'string') {
    const explicitFam = playerOrPos.positionFamiliarity?.[slotPos];
    if (typeof explicitFam === 'number' && Number.isFinite(explicitFam)) {
      return Math.max(0.75, Math.min(0.98, 0.62 + (explicitFam / 100) * 0.37));
    }
    if (playerOrPos.secondaryPositions?.includes(slotPos)) return 0.92;
  }

  const compat = POSITION_COMPATIBILITY[slotPos];
  if (!compat) return 0.72;
  const idx = compat.indexOf(playerPos);
  if (idx === 1) return 0.92;
  if (idx > 1) return 0.84;
  return 0.72;
}

export function getPositionFitFactor(
  playerOrPos: Position | Player,
  slotPos: Position,
): number {
  return computePositionFitFactorFast(playerOrPos, slotPos);
}

export function getAdjustedSlotCoordinates(
  slot: FormationSlot,
  tactics: TacticsConfig,
): { x: number; y: number } {
  let x = slot.x;
  let y = slot.y;

  if (slot.position !== 'GOL') {
    const lineShift =
      tactics.defensiveLine === 'alta' ? 7 : tactics.defensiveLine === 'baixa' ? -7 : 0;
    const mentalityShift =
      tactics.mentality === 'pressao_total'
        ? 8
        : tactics.mentality === 'ofensiva'
          ? 4
          : tactics.mentality === 'defensiva'
            ? -6
            : 0;

    x = Math.max(14, Math.min(91, x + lineShift * 0.65 + mentalityShift * 0.75));

    const widthScale =
      tactics.width === 'larga' ? 1.15 : tactics.width === 'estreita' ? 0.84 : 1.0;
    y = 50 + (y - 50) * widthScale;
    y = Math.max(8, Math.min(92, y));
  }

  return { x, y };
}

export const MIN_ELIGIBLE_SENIORS_FOR_MATCH = 11;

/**
 * Pure read-only check: returns true if the player is an active senior squad player
 * who is currently eligible (medically and behaviorally) to play a match.
 */
export function isSeniorPlayerEligibleForMatch(
  player: Player,
  currentRound?: number,
  currentSeason?: number,
): boolean {
  return (
    isSeniorSquadPlayer(player) &&
    !isPlayerUnavailableDueToInjury(player) &&
    !isPlayerUnavailableBehaviorally(player, currentRound, currentSeason)
  );
}

/**
 * Counts active senior squad players currently eligible for a match.
 */
export function countEligibleSeniorPlayers(
  squadPlayers: readonly Player[],
  currentRound?: number,
  currentSeason?: number,
): number {
  let count = 0;
  for (const p of squadPlayers) {
    if (isSeniorPlayerEligibleForMatch(p, currentRound, currentSeason)) count++;
  }
  return count;
}

/**
 * Checks whether releasing a player (by permanent sale, swap, or loan) keeps the origin
 * club with at least `minEligible` (default 11) match-eligible senior players.
 * Correctly accounts for whether the departing player is already unavailable.
 */
export function canClubReleaseSeniorPlayer(
  originSquad: readonly Player[],
  departingPlayer: Player,
  currentRound?: number,
  currentSeason?: number,
  minEligible: number = MIN_ELIGIBLE_SENIORS_FOR_MATCH,
): {
  allowed: boolean;
  eligibleBefore: number;
  eligibleAfter: number;
  departingWasEligible: boolean;
} {
  const eligibleBefore = countEligibleSeniorPlayers(originSquad, currentRound, currentSeason);
  const departingInSquad = originSquad.some((p) => p.id === departingPlayer.id);
  const departingWasEligible =
    departingInSquad &&
    isSeniorPlayerEligibleForMatch(departingPlayer, currentRound, currentSeason);
  const eligibleAfter = departingWasEligible ? eligibleBefore - 1 : eligibleBefore;
  return {
    allowed: eligibleAfter >= minEligible,
    eligibleBefore,
    eligibleAfter,
    departingWasEligible,
  };
}

export const MIN_ELIGIBLE_SENIOR_GKS_FOR_RELEASE = 1;

/**
 * Pure read-only check: ensures releasing a senior goalkeeper leaves the selling club
 * with at least `minEligibleGks` (default 1) match-eligible active senior goalkeeper.
 * Counts only active senior GKs currently bonded to the club who are medically and
 * behaviorally eligible, subtracting the departing GK only when it itself is eligible.
 */
export function canClubReleaseSeniorGoalkeeper(
  originSquad: readonly Player[],
  departingPlayer: Player,
  currentRound?: number,
  currentSeason?: number,
  minEligibleGks: number = MIN_ELIGIBLE_SENIOR_GKS_FOR_RELEASE,
): {
  allowed: boolean;
  eligibleGksBefore: number;
  eligibleGksAfter: number;
  departingWasEligibleGk: boolean;
} {
  const sameClubSquad = departingPlayer.clubId
    ? originSquad.filter((p) => p.clubId === departingPlayer.clubId)
    : originSquad;

  let eligibleGksBefore = 0;
  for (const p of sameClubSquad) {
    if (
      p.position === 'GOL' &&
      isSeniorPlayerEligibleForMatch(p, currentRound, currentSeason)
    ) {
      eligibleGksBefore++;
    }
  }

  if (departingPlayer.position !== 'GOL') {
    return {
      allowed: true,
      eligibleGksBefore,
      eligibleGksAfter: eligibleGksBefore,
      departingWasEligibleGk: false,
    };
  }

  const departingInSquad = sameClubSquad.some((p) => p.id === departingPlayer.id);
  const departingWasEligibleGk =
    departingInSquad &&
    isSeniorPlayerEligibleForMatch(departingPlayer, currentRound, currentSeason);
  const eligibleGksAfter = departingWasEligibleGk
    ? eligibleGksBefore - 1
    : eligibleGksBefore;

  return {
    allowed: eligibleGksAfter >= minEligibleGks,
    eligibleGksBefore,
    eligibleGksAfter,
    departingWasEligibleGk,
  };
}

export function autoPickBestLineup(
  squadPlayers: Player[],
  formation: FormationKey,
  currentRound?: number,
  currentSeason?: number,
): { starterIds: string[]; benchIds: string[] } {
  const slots = FORMATION_SLOTS[formation];
  const senior = squadPlayers
    .filter((p) => isSeniorSquadPlayer(p))
    .sort((a, b) => b.overall - a.overall);
  const behaviorEligible = senior.filter(
    (p) => !isPlayerUnavailableBehaviorally(p, currentRound, currentSeason),
  );
  const healthy = behaviorEligible.filter((p) => !isPlayerUnavailableDueToInjury(p));
  // Never fall back to medically or behaviorally unavailable players; play short-handed if < 11 eligible
  const available = healthy;
  const used = new Set<string>();
  const starterIds: string[] = new Array(11);

  // First pass: exact position match
  slots.forEach((slot, idx) => {
    const match = available.find((p) => !used.has(p.id) && p.position === slot.position);
    if (match) {
      starterIds[idx] = match.id;
      used.add(match.id);
    }
  });

  // Second pass: best fit by compatibility
  slots.forEach((slot, idx) => {
    if (!starterIds[idx]) {
      let bestPlayer: Player | null = null;
      let bestScore = -1;
      for (const p of available) {
        if (used.has(p.id)) continue;
        const score = p.overall * getPositionFitFactor(p, slot.position);
        if (score > bestScore) {
          bestScore = score;
          bestPlayer = p;
        }
      }
      if (bestPlayer) {
        starterIds[idx] = bestPlayer.id;
        used.add(bestPlayer.id);
      }
    }
  });

  const benchIds = available
    .filter((p) => !used.has(p.id))
    .slice(0, 7)
    .map((p) => p.id);

  return { starterIds: starterIds.filter(Boolean), benchIds };
}

export interface TacticalMetricsBase {
  atkAvg: number;
  midAvg: number;
  defAvg: number;
  fitSum: number;
  paceAvgOffset: number;
  roleAtkMod: number;
  roleMidMod: number;
  roleDefMod: number;
  rolePressMod: number;
  roleWidthMod: number;
  outfieldBaseX: number[];
  outfieldIsGk: boolean[];
}

export function precomputeTacticalMetricsBase(
  tactics: TacticsConfig,
  playersMap: Record<string, Player>,
): TacticalMetricsBase {
  const slots = FORMATION_SLOTS[tactics.formation];
  let atkSum = 0;
  let atkCount = 0;
  let midSum = 0;
  let midCount = 0;
  let defSum = 0;
  let defCount = 0;
  let fitSum = 0;
  let paceSum = 0;
  let roleAtkMod = 0;
  let roleMidMod = 0;
  let roleDefMod = 0;
  let rolePressMod = 0;
  let roleWidthMod = 0;
  const outfieldBaseX = new Array<number>(Math.max(0, slots.length - 1));
  const outfieldIsGk = new Array<boolean>(Math.max(0, slots.length - 1));

  for (let idx = 0; idx < slots.length; idx++) {
    const slot = slots[idx];
    if (idx >= 1) {
      outfieldBaseX[idx - 1] = slot.x;
      outfieldIsGk[idx - 1] = slot.position === 'GOL';
    }
    const pid = tactics.starterIds[idx];
    const player = pid ? playersMap[pid] : undefined;
    if (!player || player.careerStatus === 'retired') continue;

    const assignedRole = tactics.slotRoles?.[idx] || slot.defaultRole;
    const fit = computePositionFitFactorFast(player, slot.position);
    fitSum += fit * 100;
    const moraleFactor = 0.92 + (player.morale / 100) * 0.1;
    const fitnessFactor = 0.85 + (player.fitness / 100) * 0.15;
    const leadershipBoost = player.specialTraits?.includes('Líder nato') ? 1.015 : 1.0;
    const effOvr = player.overall * fit * moraleFactor * fitnessFactor * leadershipBoost;
    paceSum += player.attributes.pace;

    switch (assignedRole) {
      case 'Lateral Ofensivo':
        roleAtkMod += 0.9;
        roleDefMod -= 0.7;
        roleWidthMod += 1.2;
        break;
      case 'Ala Invertido':
        roleMidMod += 0.9;
        roleDefMod += 0.8;
        roleWidthMod -= 1.0;
        break;
      case 'Volante Primeiro':
        roleDefMod += 1.1;
        roleAtkMod -= 0.5;
        break;
      case 'Box-to-Box':
        roleMidMod += 0.9;
        roleAtkMod += 0.5;
        rolePressMod += 0.9;
        break;
      case 'Armador Avançado':
        roleMidMod += 1.2;
        roleAtkMod += 1.0;
        roleDefMod -= 0.5;
        break;
      case 'Falso 9':
        roleMidMod += 1.3;
        roleAtkMod -= 0.3;
        break;
      case 'Centroavante Fixo':
        roleAtkMod += 1.0;
        roleMidMod -= 0.3;
        break;
      case 'Ponta Invertido':
        roleAtkMod += 0.9;
        roleWidthMod -= 0.8;
        break;
      case 'Extremo Clássico':
        roleWidthMod += 1.3;
        roleDefMod += 0.4;
        break;
      case 'Zagueiro Construtor':
        roleMidMod += 0.6;
        break;
      case 'Zagueiro Rebatedor':
        roleDefMod += 0.6;
        break;
      default:
        break;
    }

    const prof = player.playingProfile;
    const atkProfileBonus =
      prof === 'Finalizador' || prof === 'Ponta Driblador' || prof === 'Ponta Velocista' || prof === 'Atacante Móvel'
        ? 1.8
        : prof === 'Lateral Ofensivo'
          ? 1.0
          : 0;
    const midProfileBonus =
      prof === 'Armador' || prof === 'Volante Construtor' || prof === 'Box-to-Box' || prof === 'Zagueiro Construtor'
        ? 1.6
        : 0;
    const defProfileBonus =
      prof === 'Zagueiro Destruidor' ||
      prof === 'Zagueiro de Antecipação' ||
      prof === 'Volante Marcador' ||
      prof === 'Lateral Defensivo' ||
      prof === 'Goleiro Clássico'
        ? 1.8
        : 0;

    if (slot.position === 'ATA' || slot.position === 'PD' || slot.position === 'PE' || slot.position === 'MEI') {
      atkSum += effOvr * 0.62 + player.attributes.finishing * 0.2 + player.attributes.dribbling * 0.18 + atkProfileBonus;
      atkCount++;
    }
    if (slot.position === 'VOL' || slot.position === 'MC' || slot.position === 'MEI') {
      midSum += effOvr * 0.58 + player.attributes.passing * 0.24 + player.attributes.vision * 0.18 + midProfileBonus;
      midCount++;
    }
    if (slot.position === 'GOL' || slot.position === 'ZAG' || slot.position === 'LD' || slot.position === 'LE' || slot.position === 'VOL') {
      const defAttr =
        slot.position === 'GOL'
          ? player.attributes.goalkeeping
          : (player.attributes.tackling * 0.4 + player.attributes.marking * 0.4 + player.attributes.strength * 0.2);
      defSum += effOvr * 0.62 + defAttr * 0.38 + defProfileBonus;
      defCount++;
    }
  }

  return {
    atkAvg: atkCount ? atkSum / atkCount : 68,
    midAvg: midCount ? midSum / midCount : 68,
    defAvg: defCount ? defSum / defCount : 68,
    fitSum,
    paceAvgOffset: (paceSum / 11 - 70) * 0.25,
    roleAtkMod,
    roleMidMod,
    roleDefMod,
    rolePressMod,
    roleWidthMod,
    outfieldBaseX,
    outfieldIsGk,
  };
}

export function computeCompactnessFromBase(
  base: TacticalMetricsBase,
  mentality: TacticsConfig['mentality'],
  defensiveLine: TacticsConfig['defensiveLine'],
): number {
  const lineShift = defensiveLine === 'alta' ? 7 : defensiveLine === 'baixa' ? -7 : 0;
  const mentalityShift =
    mentality === 'pressao_total'
      ? 8
      : mentality === 'ofensiva'
        ? 4
        : mentality === 'defensiva'
          ? -6
          : 0;
  const totalShift = lineShift * 0.65 + mentalityShift * 0.75;
  let minX = Infinity;
  let maxX = -Infinity;
  const xs = base.outfieldBaseX;
  const gks = base.outfieldIsGk;
  for (let i = 0; i < xs.length; i++) {
    const x = gks[i] ? xs[i] : Math.max(14, Math.min(91, xs[i] + totalShift));
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
  }
  const spreadX = maxX - minX;
  return Math.min(98, Math.max(40, Math.round(115 - spreadX * 0.75)));
}

export function computeTacticalMetrics(
  tactics: TacticsConfig,
  playersMap: Record<string, Player>,
): TacticalMetrics {
  const slots = FORMATION_SLOTS[tactics.formation];
  const base = precomputeTacticalMetricsBase(tactics, playersMap);
  const coords: Array<{ x: number; y: number }> = new Array(slots.length);
  for (let idx = 0; idx < slots.length; idx++) {
    coords[idx] = getAdjustedSlotCoordinates(slots[idx], tactics);
  }

  const mentalityAtkMod =
    tactics.mentality === 'pressao_total'
      ? 9
      : tactics.mentality === 'ofensiva'
        ? 5
        : tactics.mentality === 'defensiva'
          ? -6
          : 0;
  const mentalityDefMod =
    tactics.mentality === 'defensiva'
      ? 7
      : tactics.mentality === 'pressao_total'
        ? -7
        : tactics.mentality === 'ofensiva'
          ? -3
          : 0;

  const passingMidMod =
    tactics.passingStyle === 'curto' ? 5 : tactics.passingStyle === 'direto' ? -4 : 1;

  const pressingIntensity = Math.min(
    99,
    Math.max(
      35,
      Math.round(
        (tactics.pressing === 'gegenpress' ? 86 : tactics.pressing === 'padrao' ? 64 : 44) +
          (tactics.defensiveLine === 'alta' ? 7 : tactics.defensiveLine === 'baixa' ? -8 : 0) +
          base.paceAvgOffset +
          base.rolePressMod,
      ),
    ),
  );

  // Compactness: inverse of average longitudinal spread between defense & attack
  const outfieldX = coords.slice(1).map((c) => c.x);
  const spreadX = Math.max(...outfieldX) - Math.min(...outfieldX);
  const compactness = Math.min(98, Math.max(40, Math.round(115 - spreadX * 0.75)));

  const widthSpread = Math.min(
    96,
    Math.max(
      42,
      Math.round(
        (tactics.width === 'larga' ? 88 : tactics.width === 'estreita' ? 54 : 71) + base.roleWidthMod,
      ),
    ),
  );

  const attackPower = Math.min(
    99,
    Math.max(40, Math.round(base.atkAvg + mentalityAtkMod + base.roleAtkMod)),
  );
  const midfieldControl = Math.min(
    99,
    Math.max(40, Math.round(base.midAvg + passingMidMod + base.roleMidMod)),
  );
  const defenseSolidity = Math.min(
    99,
    Math.max(40, Math.round(base.defAvg + mentalityDefMod + base.roleDefMod)),
  );

  const tacticalFit = Math.round(base.fitSum / 11);
  const expectedPossession = Math.min(
    72,
    Math.max(
      34,
      Math.round(
        48 +
          (midfieldControl - 72) * 0.45 +
          (tactics.passingStyle === 'curto' ? 6 : tactics.passingStyle === 'direto' ? -5 : 0) +
          (tactics.pressing === 'gegenpress' ? 4 : -2),
      ),
    ),
  );

  const rawAtkZone =
    26 +
    (tactics.mentality === 'pressao_total' ? 10 : tactics.mentality === 'ofensiva' ? 6 : tactics.mentality === 'defensiva' ? -7 : 0) +
    (tactics.defensiveLine === 'alta' ? 4 : -2);
  const rawDefZone =
    28 +
    (tactics.mentality === 'defensiva' ? 10 : tactics.mentality === 'pressao_total' ? -6 : 0) +
    (tactics.defensiveLine === 'baixa' ? 5 : -2);
  const rawMidZone = 100 - rawAtkZone - rawDefZone;

  const passingLinks: Array<{ fromSlot: number; toSlot: number; strength: number }> = [];
  for (let i = 0; i < coords.length; i++) {
    for (let j = i + 1; j < coords.length; j++) {
      const dx = coords[i].x - coords[j].x;
      const dy = coords[i].y - coords[j].y;
      const dist = Math.hypot(dx, dy);
      if (dist < 32) {
        const pA = playersMap[tactics.starterIds[i]];
        const pB = playersMap[tactics.starterIds[j]];
        const avgPass = pA && pB ? (pA.attributes.passing + pB.attributes.passing) / 2 : 72;
        const strength = Math.min(100, Math.round((1 - dist / 38) * 65 + avgPass * 0.45));
        passingLinks.push({ fromSlot: i, toSlot: j, strength });
      }
    }
  }

  return {
    attackPower,
    midfieldControl,
    defenseSolidity,
    pressingIntensity,
    compactness,
    widthSpread,
    tacticalFit,
    expectedPossession,
    zoneControl: {
      defensiveThird: Math.max(15, rawDefZone),
      middleThird: Math.max(25, rawMidZone),
      attackingThird: Math.max(15, rawAtkZone),
    },
    passingLinks: passingLinks.slice(0, 18),
  };
}

export interface FormationAssignmentCandidate {
  id: string;
  position: Position;
  secondaryPositions?: readonly Position[];
  positionFamiliarity?: Partial<Record<Position, number>>;
  overall?: number;
  slotIndex: number;
  slotPos: Position;
  role: PlayerRole;
}

export interface FormationSlotAssignment {
  slotIndex: number;
  playerId: string;
  role: PlayerRole;
  fitFactor: number;
}

export interface FormationAssignmentEvaluation {
  assignments: FormationSlotAssignment[];
  averageFit: number;
  qualityWeightedFit: number;
  roleRetentionRate: number;
  positionRetentionRate: number;
  averageEffectiveOverall: number;
}

function popcount32(x: number): number {
  let v = x;
  v -= (v >>> 1) & 0x55555555;
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

const MAX_SLOTS_SUPPORTED = 11;
const MAX_DP_STATES = 1 << MAX_SLOTS_SUPPORTED;
const POPCOUNT_11 = new Uint8Array(MAX_DP_STATES);
for (let i = 1; i < MAX_DP_STATES; i++) {
  POPCOUNT_11[i] = POPCOUNT_11[i >> 1] + (i & 1);
}
const DP_SCRATCH = new Float64Array(MAX_DP_STATES);
const PARENT_SCRATCH = new Int8Array(MAX_DP_STATES);
const SCORE_SCRATCH = new Float64Array(MAX_SLOTS_SUPPORTED * MAX_SLOTS_SUPPORTED);
const FIT_SCRATCH = new Float64Array(MAX_SLOTS_SUPPORTED * MAX_SLOTS_SUPPORTED);
const ROW_MAX_SCRATCH = new Float64Array(MAX_SLOTS_SUPPORTED);
const SUFFIX_MAX_SCRATCH = new Float64Array(MAX_SLOTS_SUPPORTED + 1);
const BIT_INDEX = new Uint8Array(MAX_DP_STATES);
for (let i = 0; i < MAX_SLOTS_SUPPORTED; i++) {
  BIT_INDEX[1 << i] = i;
}

const FORMATION_GK_META: Partial<
  Record<FormationKey, { gkSlotIdx: number; nonGkSlots: FormationSlot[]; hasSingleGkSlot: boolean }>
> = {};
for (const key of Object.keys(FORMATION_SLOTS) as FormationKey[]) {
  const fSlots = FORMATION_SLOTS[key];
  let gkCount = 0;
  let gkSlotIdx = -1;
  const nonGkSlots: FormationSlot[] = [];
  for (let i = 0; i < fSlots.length; i++) {
    if (fSlots[i].position === 'GOL') {
      gkCount++;
      if (gkSlotIdx < 0) gkSlotIdx = i;
    } else {
      nonGkSlots.push(fSlots[i]);
    }
  }
  FORMATION_GK_META[key] = {
    gkSlotIdx,
    nonGkSlots,
    hasSingleGkSlot: gkCount === 1 && gkSlotIdx >= 0,
  };
}

const HEURISTIC_ASSIGN_SCRATCH = new Int8Array(MAX_SLOTS_SUPPORTED);

/**
 * Shared, globally optimal, deterministic assignment of active on-pitch players (n <= 11)
 * to distinct slots of `targetFormation` (m = 11) via exact bitmask DP.
 * - Single source of truth used by both `coachDecisionEngine.ts` (evaluation) and
 *   `matchSimulationEngine.ts` (execution).
 * - Maximizes total positional compatibility across the entire team (not greedy).
 * - Uses zero RNG, deduplicates player IDs defensively, and leaves slots empty when n < 11.
 * - Preserves each player's previous role when compatible with the assigned slot;
 *   otherwise falls back to the slot's defaultRole.
 */
export function computeOptimalFormationAssignmentsFromProfiles(
  activePlayers: readonly FormationAssignmentCandidate[],
  targetFormation: FormationKey,
): FormationSlotAssignment[] {
  const slots = FORMATION_SLOTS[targetFormation];
  if (!slots || slots.length === 0 || activePlayers.length === 0) {
    return [];
  }

  // Deduplicate defensively by player ID (first occurrence wins after deterministic sort)
  const sorted = activePlayers.slice().sort((a, b) => {
    const aGk = a.position === 'GOL' || a.slotPos === 'GOL' ? 0 : 1;
    const bGk = b.position === 'GOL' || b.slotPos === 'GOL' ? 0 : 1;
    if (aGk !== bGk) return aGk - bGk;
    if (a.slotIndex !== b.slotIndex) return a.slotIndex - b.slotIndex;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const ordered: FormationAssignmentCandidate[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const cand = sorted[i];
    const cid = cand.id;
    let dup = false;
    for (let j = 0; j < ordered.length; j++) {
      if (ordered[j].id === cid) {
        dup = true;
        break;
      }
    }
    if (!dup) ordered.push(cand);
  }

  const m = slots.length;
  const n = Math.min(ordered.length, m);
  if (n === 0) return [];

  // Fast exact path: when there is a single GOL slot and a single natural GOL candidate,
  // locking them guarantees the exact same global optimum (gkAlignment penalty is -1.0)
  // while halving DP states from 2^11 (2048) to 2^10 (1024).
  const gkMeta = FORMATION_GK_META[targetFormation];
  let gkCount = 0;
  let singleGk: FormationAssignmentCandidate | null = null;
  if (gkMeta?.hasSingleGkSlot) {
    for (let i = 0; i < n; i++) {
      if (ordered[i].position === 'GOL') {
        gkCount++;
        singleGk = ordered[i];
        if (gkCount > 1) break;
      }
    }
  }
  const canLockGk = Boolean(gkMeta?.hasSingleGkSlot && gkCount === 1 && singleGk);

  const fixedAssignments: FormationSlotAssignment[] = [];
  let dpPlayers = ordered;
  let dpSlots = slots;

  if (canLockGk && gkMeta && singleGk) {
    dpPlayers = [];
    for (let i = 0; i < n; i++) {
      if (ordered[i] !== singleGk) dpPlayers.push(ordered[i]);
    }
    dpSlots = gkMeta.nonGkSlots;
    const slot = slots[gkMeta.gkSlotIdx];
    const role: PlayerRole = isRoleCompatibleWithPosition(singleGk.role, slot.position)
      ? singleGk.role
      : slot.defaultRole;
    fixedAssignments.push({
      slotIndex: slot.slotIndex,
      playerId: singleGk.id,
      role,
      fitFactor: computePositionFitFactorFast(singleGk, slot.position),
    });
  }

  const dm = dpSlots.length;
  const dn = Math.min(dpPlayers.length, dm);
  if (dn === 0) {
    return fixedAssignments.sort((a, b) => a.slotIndex - b.slotIndex);
  }

  const useScratch = dm <= MAX_SLOTS_SUPPORTED;
  const scoreFlat = useScratch ? SCORE_SCRATCH : new Float64Array(dn * dm);
  const fitFlat = useScratch ? FIT_SCRATCH : new Float64Array(dn * dm);
  const rowMax = useScratch ? ROW_MAX_SCRATCH : new Float64Array(dn);
  const suffixMax = useScratch ? SUFFIX_MAX_SCRATCH : new Float64Array(dn + 1);
  for (let pi = 0; pi < dn; pi++) {
    const p = dpPlayers[pi];
    const isGk = p.position === 'GOL';
    const rowOffset = pi * dm;
    let maxInRow = -Infinity;
    for (let si = 0; si < dm; si++) {
      const slot = dpSlots[si];
      const fit = computePositionFitFactorFast(p, slot.position);
      const gkAlignment = isGk === (slot.position === 'GOL') ? 0 : -1.0;
      const keepPosBonus = slot.position === p.slotPos ? 0.02 : 0;
      const keepRoleBonus = isRoleCompatibleWithPosition(p.role, slot.position) ? 0.01 : 0;
      const sVal = fit + gkAlignment + keepPosBonus + keepRoleBonus;
      fitFlat[rowOffset + si] = fit;
      scoreFlat[rowOffset + si] = sVal;
      if (sVal > maxInRow) maxInRow = sVal;
    }
    rowMax[pi] = maxInRow;
  }

  suffixMax[dn] = 0;
  for (let pi = dn - 1; pi >= 0; pi--) {
    suffixMax[pi] = suffixMax[pi + 1] + rowMax[pi];
  }

  // Maximization problem: any feasible assignment (greedy + 2-opt + free-slot move)
  // gives a valid LOWER BOUND L <= Z*. Every DP prefix completion has score <= cur + suffixMax[k].
  // Because the DP allows chained 1e-12 tie-breaks (at most (dn + 1) * 1e-12 <= 1.2e-11 below Z*),
  // subtracting 1e-9 (~83x larger than 1.2e-11 and ~10,000x larger than FP rounding) guarantees
  // neither the optimal path nor any winning tie-break path can ever be pruned.
  const hAssign = useScratch ? HEURISTIC_ASSIGN_SCRATCH : new Int8Array(dn);
  let greedyUsedMask = 0;
  for (let pi = 0; pi < dn; pi++) {
    const rowOffset = pi * dm;
    let bestS = -1;
    let bestVal = -Infinity;
    for (let si = 0; si < dm; si++) {
      if ((greedyUsedMask & (1 << si)) !== 0) continue;
      const v = scoreFlat[rowOffset + si];
      if (v > bestVal) {
        bestVal = v;
        bestS = si;
      }
    }
    greedyUsedMask |= 1 << bestS;
    hAssign[pi] = bestS;
  }
  for (let pass = 0; pass < 6; pass++) {
    let improved = false;
    for (let i = 0; i < dn; i++) {
      const si = hAssign[i];
      const offI = i * dm;
      for (let j = i + 1; j < dn; j++) {
        const sj = hAssign[j];
        const offJ = j * dm;
        const delta =
          scoreFlat[offI + sj] + scoreFlat[offJ + si] - (scoreFlat[offI + si] + scoreFlat[offJ + sj]);
        if (delta > 1e-12) {
          hAssign[i] = sj;
          hAssign[j] = si;
          improved = true;
          break;
        }
      }
    }
    if (!improved) break;
  }
  if (dn < dm) {
    for (let i = 0; i < dn; i++) {
      const si = hAssign[i];
      const offI = i * dm;
      let curVal = scoreFlat[offI + si];
      let bestFree = -1;
      for (let s = 0; s < dm; s++) {
        if ((greedyUsedMask & (1 << s)) !== 0) continue;
        const v = scoreFlat[offI + s];
        if (v > curVal + 1e-12) {
          curVal = v;
          bestFree = s;
        }
      }
      if (bestFree >= 0) {
        greedyUsedMask = (greedyUsedMask & ~(1 << si)) | (1 << bestFree);
        hAssign[i] = bestFree;
      }
    }
  }
  // Recompute the exact lower bound in the DP's canonical row order (zero delta-accumulation drift)
  let exactHeuristicScore = 0;
  for (let i = 0; i < dn; i++) {
    exactHeuristicScore += scoreFlat[i * dm + hAssign[i]];
  }
  const pruneFloor = exactHeuristicScore - 1e-9;

  const totalStates = 1 << dm;
  const fullMask = totalStates - 1;
  const dp = useScratch ? DP_SCRATCH : new Float64Array(totalStates);
  const parentSlot = useScratch ? PARENT_SCRATCH : new Int8Array(totalStates);
  dp.fill(-Infinity, 0, totalStates);
  parentSlot.fill(-1, 0, totalStates);
  dp[0] = 0;

  let bestMask = -1;
  let bestScore = -Infinity;
  for (let mask = 0; mask < totalStates; mask++) {
    const cur = dp[mask];
    if (cur === -Infinity) continue;
    const k = useScratch ? POPCOUNT_11[mask] : popcount32(mask);
    if (k === dn) {
      if (cur > bestScore + 1e-12) {
        bestScore = cur;
        bestMask = mask;
      }
      continue;
    }
    if (k > dn) continue;
    if (cur + suffixMax[k] < pruneFloor) continue;

    const nextSuffix = suffixMax[k + 1];
    const rowOffset = k * dm;
    let rem = fullMask & ~mask;
    while (rem !== 0) {
      const bit = rem & -rem;
      rem ^= bit;
      const s = useScratch ? BIT_INDEX[bit] : 31 - Math.clz32(bit);
      const cand = cur + scoreFlat[rowOffset + s];
      if (cand + nextSuffix < pruneFloor) continue;
      const nextMask = mask | bit;
      if (cand > dp[nextMask] + 1e-12) {
        dp[nextMask] = cand;
        parentSlot[nextMask] = s;
      }
    }
  }

  const assignedLocalSlots = new Array<number>(dn);
  let cursor = bestMask;
  for (let k = dn - 1; k >= 0; k--) {
    const s = parentSlot[cursor];
    assignedLocalSlots[k] = s;
    cursor &= ~(1 << s);
  }

  const result: FormationSlotAssignment[] = [...fixedAssignments];
  for (let k = 0; k < dn; k++) {
    const p = dpPlayers[k];
    const s = assignedLocalSlots[k];
    const slot = dpSlots[s];
    const role: PlayerRole = isRoleCompatibleWithPosition(p.role, slot.position)
      ? p.role
      : slot.defaultRole;
    result.push({
      slotIndex: slot.slotIndex,
      playerId: p.id,
      role,
      fitFactor: fitFlat[k * dm + s],
    });
  }

  result.sort((a, b) => a.slotIndex - b.slotIndex);
  return result;
}

/**
 * Evaluates a target formation using the exact same optimal assignment executed by the engine,
 * returning team-level compatibility, quality-weighted fit, and role/position retention metrics.
 */
export function evaluateFormationAssignment(
  activePlayers: readonly FormationAssignmentCandidate[],
  targetFormation: FormationKey,
): FormationAssignmentEvaluation {
  const slots = FORMATION_SLOTS[targetFormation];
  if (!slots || slots.length === 0 || activePlayers.length === 0) {
    return {
      assignments: [],
      averageFit: 0,
      qualityWeightedFit: 0,
      roleRetentionRate: 0,
      positionRetentionRate: 0,
      averageEffectiveOverall: 0,
    };
  }

  const assignments = computeOptimalFormationAssignmentsFromProfiles(activePlayers, targetFormation);
  const apLen = activePlayers.length;

  let fitSum = 0;
  let weightSum = 0;
  let weightedFitSum = 0;
  let effOverallSum = 0;
  let roleKeptCount = 0;
  let posKeptCount = 0;

  for (let i = 0; i < assignments.length; i++) {
    const a = assignments[i];
    const aid = a.playerId;
    let p: FormationAssignmentCandidate | undefined;
    for (let j = 0; j < apLen; j++) {
      if (activePlayers[j].id === aid) {
        p = activePlayers[j];
        break;
      }
    }
    const slot = slots[a.slotIndex];
    const ovr = p?.overall !== undefined && p.overall > 0 ? p.overall : 70;
    fitSum += a.fitFactor;
    weightSum += ovr;
    weightedFitSum += a.fitFactor * ovr;
    effOverallSum += a.fitFactor * ovr;
    if (p && isRoleCompatibleWithPosition(p.role, slot.position)) {
      roleKeptCount++;
    }
    if (p && p.slotPos === slot.position) {
      posKeptCount++;
    }
  }

  const count = Math.max(1, assignments.length);
  return {
    assignments,
    averageFit: fitSum / count,
    qualityWeightedFit: weightSum > 0 ? weightedFitSum / weightSum : fitSum / count,
    roleRetentionRate: roleKeptCount / count,
    positionRetentionRate: posKeptCount / count,
    averageEffectiveOverall: effOverallSum / count,
  };
}
