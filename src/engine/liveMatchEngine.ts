import {
  Club,
  MatchEvent,
  Player,
  TacticsConfig,
} from '../types/game';
import {
  computeTacticalMetrics,
  FORMATION_SLOTS,
  getAdjustedSlotCoordinates,
} from './tacticsEngine';

export const PITCH_HALF_X = 52.5;
export const PITCH_HALF_Z = 34.0;
const ACTOR_MAX_X = 49.5;
const ACTOR_MAX_Z = 31.8;

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function distPointToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { dist: number; t: number; cx: number; cz: number } {
  const abx = bx - ax;
  const abz = bz - az;
  const abLenSq = abx * abx + abz * abz;
  if (abLenSq < 1e-6) {
    return { dist: Math.hypot(px - ax, pz - az), t: 0, cx: ax, cz: az };
  }
  const t = clamp(((px - ax) * abx + (pz - az) * abz) / abLenSq, 0, 1);
  const cx = ax + abx * t;
  const cz = az + abz * t;
  return { dist: Math.hypot(px - cx, pz - cz), t, cx, cz };
}

export interface LiveActor {
  playerId: string;
  name: string;
  team: 'home' | 'away';
  slotIndex: number;
  isGk: boolean;
  // Normalized pitch coords: x in [-52.5, 52.5] (length), z in [-34, 34] (width)
  x: number;
  z: number;
  vx: number;
  vz: number;
  targetX: number;
  targetZ: number;
  fatigue: number; // 0-100
  rating: number;
  goals: number;
  assists: number;
  shots: number;
  passesCompleted: number;
  passesAttempted: number;
  tackles: number;
  saves: number;
  xg: number;
  xa: number;
  yellowCard: boolean;
  actionState?: 'idle' | 'pass' | 'kick' | 'header' | 'tackle' | 'gk_save' | 'celebrate';
  actionTimer?: number;
}

export interface ShotPoint {
  x: number; // 0-100 pitch coord
  y: number; // 0-100 pitch coord
  team: 'home' | 'away';
  xg: number;
  isGoal: boolean;
  playerName: string;
  minute: number;
}

export interface LiveMatchSnapshot {
  minute: number;
  second: number;
  phase: 'prekickoff' | 'first_half' | 'halftime' | 'second_half' | 'fulltime';
  homeGoals: number;
  awayGoals: number;
  homeXg: number;
  awayXg: number;
  homePossession: number;
  homeShots: number;
  awayShots: number;
  homeShotsOnTarget: number;
  awayShotsOnTarget: number;
  homePasses: number;
  awayPasses: number;
  homeTackles: number;
  awayTackles: number;
  zoneTime: { def: number; mid: number; atk: number }; // % of ball time in thirds (from home perspective)
  momentum: number[]; // last 18 intervals (-100 away to +100 home)
  shots: ShotPoint[];
  heatmapGrid: number[]; // 10x6 grid (60 cells) of ball density
  events: MatchEvent[];
  ballCarrierId: string | null;
  lastEventBanner: string | null;
  bannerTimer: number;
  subsUsedHome: number;
  subsUsedAway: number;
  homeActors: LiveActor[];
  awayActors: LiveActor[];
  ball: { x: number; y: number; z: number; vx: number; vy: number; vz: number };
}

export interface LiveMatchFlightDiagnostics {
  ballInFlight: boolean;
  isShotFlight: boolean;
  flightTeam: 'home' | 'away';
  passTargetIdx: number | null;
  passOriginIdx: number | null;
  flightElapsed: number;
  flightMaxDuration: number;
  possessionTeam: 'home' | 'away';
  carrierIdx: number;
  ballCarrierId: string | null;
  ballOutOfBounds: boolean;
}

export interface LiveMatchSpatialDiagnostics {
  homeMeanPairwiseDist: number;
  awayMeanPairwiseDist: number;
  homeSpreadX: number;
  homeSpreadZ: number;
  awaySpreadX: number;
  awaySpreadZ: number;
  outfieldNearBall5m: number;
  homeGkInZone: boolean;
  awayGkInZone: boolean;
  ballDistToBoundary: number;
  hasNonFiniteValues: boolean;
  interceptions: number;
  outOfBoundsResolutions: number;
  flightTimeoutRecoveries: number;
  possessionSwitches: number;
  maxPassDuration: number;
  completedPassDurations: number[];
}

export class LiveMatchEngine {
  public homeClub: Club;
  public awayClub: Club;
  public userSide: 'home' | 'away';
  public players: Record<string, Player>;
  public state: LiveMatchSnapshot;

  private possessionTeam: 'home' | 'away' = 'home';
  private carrierIdx = 9;
  private actionCooldown = 0.6;
  private passTargetIdx: number | null = null;
  private passOriginIdx: number | null = null;
  private passIntendedSuccess = true;
  private ballInFlight = false;
  private flightTeam: 'home' | 'away' = 'home';
  private isShotFlight = false;
  private pendingShotOutcome: 'goal' | 'saved' | 'off_target' | null = null;
  private flightTargetX = 0;
  private flightTargetZ = 0;
  private flightElapsed = 0;
  private flightMaxDuration = 1.6;
  private passInterceptionAttempted = new Set<string>();
  private lastPasserId: { home: string | null; away: string | null } = {
    home: null,
    away: null,
  };

  // Internal diagnostic telemetry (read by tests only, no UI exposure)
  private diagInterceptions = 0;
  private diagOutOfBoundsResolutions = 0;
  private diagFlightTimeoutRecoveries = 0;
  private diagPossessionSwitches = 0;
  private diagMaxPassDuration = 0;
  private diagPassDurations: number[] = [];

  private zoneTicks = { def: 1, mid: 2, atk: 1 };
  private homePossTicks = 1;
  private awayPossTicks = 1;
  private momentumAcc = 0;
  private lastMomentumMinute = 0;
  private rng: () => number;
  private isBigMatch: boolean;

  constructor(
    homeClub: Club,
    awayClub: Club,
    players: Record<string, Player>,
    userClubId: string,
    options?: { rng?: () => number; isBigMatch?: boolean },
  ) {
    this.homeClub = structuredClone(homeClub);
    this.awayClub = structuredClone(awayClub);
    this.players = players;
    this.userSide = homeClub.id === userClubId ? 'home' : 'away';
    this.rng = options?.rng ?? Math.random;
    this.isBigMatch = Boolean(options?.isBigMatch);

    const homeActors = this.buildActors('home', this.homeClub.tactics);
    const awayActors = this.buildActors('away', this.awayClub.tactics);
    this.carrierIdx = this.getKickoffSlotIndex(this.homeClub.tactics);

    this.state = {
      minute: 0,
      second: 0,
      phase: 'first_half',
      homeGoals: 0,
      awayGoals: 0,
      homeXg: 0,
      awayXg: 0,
      homePossession: 50,
      homeShots: 0,
      awayShots: 0,
      homeShotsOnTarget: 0,
      awayShotsOnTarget: 0,
      homePasses: 0,
      awayPasses: 0,
      homeTackles: 0,
      awayTackles: 0,
      zoneTime: { def: 28, mid: 44, atk: 28 },
      momentum: [0, 5, -2, 8],
      shots: [],
      heatmapGrid: new Array(60).fill(0),
      events: [],
      ballCarrierId: homeActors[this.carrierIdx]?.playerId || null,
      lastEventBanner: `Pontapé inicial: ${homeClub.name} x ${awayClub.name}`,
      bannerTimer: 3.5,
      subsUsedHome: 0,
      subsUsedAway: 0,
      homeActors,
      awayActors,
      ball: { x: 0, y: 0.22, z: 0, vx: 0, vy: 0, vz: 0 },
    };

    this.positionTeamsForKickoff('home');
  }

  private getKickoffSlotIndex(tactics: TacticsConfig): number {
    const slots = FORMATION_SLOTS[tactics.formation];
    const strikerIdx = slots.findIndex((s) => s.position === 'ATA');
    if (strikerIdx >= 1) return strikerIdx;
    return 9;
  }

  private buildActors(team: 'home' | 'away', tactics: TacticsConfig): LiveActor[] {
    const slots = FORMATION_SLOTS[tactics.formation];
    const kickoffIdx = this.getKickoffSlotIndex(tactics);
    return slots.map((slot, idx) => {
      const pid = tactics.starterIds[idx];
      const p = this.players[pid];
      const adj = getAdjustedSlotCoordinates(slot, tactics);
      // Convert 0-100 to [-48, 48] and [-31, 31]
      const pitchX = team === 'home' ? (adj.x - 50) * 0.94 : (50 - adj.x) * 0.94;
      const pitchZ = team === 'home' ? (adj.y - 50) * 0.60 : (50 - adj.y) * 0.60;

      const isKickoffTaker = team === 'home' && idx === kickoffIdx;
      const ownHalfX =
        slot.position === 'GOL'
          ? team === 'home'
            ? -48.2
            : 48.2
          : team === 'home'
            ? Math.min(-1.5, pitchX * 0.65 - 12)
            : Math.max(1.5, pitchX * 0.65 + 12);

      return {
        playerId: pid,
        name: p?.name || `Jogador ${idx + 1}`,
        team,
        slotIndex: idx,
        isGk: slot.position === 'GOL',
        x: isKickoffTaker ? -0.6 : ownHalfX,
        z: isKickoffTaker ? 0 : pitchZ * 0.9,
        vx: 0,
        vz: 0,
        targetX: pitchX,
        targetZ: pitchZ,
        fatigue: p?.fitness ?? 95,
        rating: 6.6,
        goals: 0,
        assists: 0,
        shots: 0,
        passesCompleted: 0,
        passesAttempted: 0,
        tackles: 0,
        saves: 0,
        xg: 0,
        xa: 0,
        yellowCard: false,
      };
    });
  }

  private positionTeamsForKickoff(kickoffTeam: 'home' | 'away') {
    const placeTeam = (team: 'home' | 'away', tactics: TacticsConfig, actors: LiveActor[]) => {
      const slots = FORMATION_SLOTS[tactics.formation];
      const takerIdx = this.getKickoffSlotIndex(tactics);
      actors.forEach((actor, idx) => {
        const slot = slots[idx] || slots[0];
        const adj = getAdjustedSlotCoordinates(slot, tactics);
        const baseX = team === 'home' ? (adj.x - 50) * 0.94 : (50 - adj.x) * 0.94;
        const baseZ = team === 'home' ? (adj.y - 50) * 0.60 : (50 - adj.y) * 0.60;

        if (actor.isGk) {
          actor.x = team === 'home' ? -48.2 : 48.2;
          actor.z = 0;
        } else if (team === kickoffTeam && idx === takerIdx) {
          actor.x = team === 'home' ? -0.6 : 0.6;
          actor.z = 0;
        } else {
          // Place cleanly inside own half respecting formation shape
          const compressedX =
            team === 'home'
              ? clamp(baseX * 0.52 - 17, -42, -3.5)
              : clamp(baseX * 0.52 + 17, 3.5, 42);
          actor.x = compressedX;
          actor.z = clamp(baseZ * 0.92, -28, 28);
        }
        actor.vx = 0;
        actor.vz = 0;
        actor.targetX = actor.x;
        actor.targetZ = actor.z;
      });
    };

    placeTeam('home', this.homeClub.tactics, this.state.homeActors);
    placeTeam('away', this.awayClub.tactics, this.state.awayActors);

    const kickoffActors =
      kickoffTeam === 'home' ? this.state.homeActors : this.state.awayActors;
    const kickoffTactics =
      kickoffTeam === 'home' ? this.homeClub.tactics : this.awayClub.tactics;
    const takerIdx = this.getKickoffSlotIndex(kickoffTactics);

    this.clearFlightState();
    this.setPossession(kickoffTeam, takerIdx, false);
    this.state.ball = { x: 0, y: 0.22, z: 0, vx: 0, vy: 0, vz: 0 };
    this.state.ballCarrierId = kickoffActors[takerIdx]?.playerId || null;
    this.actionCooldown = 0.55;
  }

  private clearFlightState() {
    this.ballInFlight = false;
    this.isShotFlight = false;
    this.pendingShotOutcome = null;
    this.passTargetIdx = null;
    this.passOriginIdx = null;
    this.passIntendedSuccess = true;
    this.flightElapsed = 0;
    this.flightMaxDuration = 1.6;
    this.passInterceptionAttempted.clear();
  }

  private setPossession(team: 'home' | 'away', actorIdx: number, countSwitch = true) {
    const actors = team === 'home' ? this.state.homeActors : this.state.awayActors;
    const safeIdx = clamp(Math.floor(actorIdx), 0, Math.max(0, actors.length - 1));
    if (countSwitch && this.possessionTeam !== team) {
      this.diagPossessionSwitches++;
    }
    this.possessionTeam = team;
    this.carrierIdx = safeIdx;
    const carrier = actors[safeIdx];
    this.state.ballCarrierId = carrier ? carrier.playerId : null;
  }

  private getFatiguePerformanceFactor(fatigue: number): number {
    const f = Math.max(25, Math.min(100, fatigue));
    return 0.72 + (f / 100) * 0.28;
  }

  private getMentalMatchBonus(player: Player | undefined): number {
    if (!this.isBigMatch || !player?.specialTraits?.length) return 0;
    let delta = 0;
    for (const trait of player.specialTraits) {
      if (
        trait === 'Decisivo' ||
        trait === 'Bom em jogos decisivos' ||
        trait === 'Forte mentalmente'
      ) {
        delta += 0.035;
      } else if (
        trait === 'Treme em grandes jogos' ||
        trait === 'Propenso a perder a concentração'
      ) {
        delta -= 0.035;
      }
    }
    return Math.max(-0.08, Math.min(0.08, delta));
  }

  private drainActorFatigue(
    actor: LiveActor,
    tactics: TacticsConfig,
    simDt: number,
    effortMult: number,
  ) {
    if (actor.isGk) return;
    const player = this.players[actor.playerId];
    const stamina = player?.attributes.stamina ?? 70;
    const staminaResist = Math.max(0.55, Math.min(1.45, 1.68 - (stamina / 100) * 1.15));
    const pressingMult =
      tactics.pressing === 'gegenpress'
        ? 1.3
        : tactics.pressing === 'contencao'
          ? 0.84
          : 1.0;
    const tempoMult =
      tactics.tempo === 'veloz' ? 1.12 : tactics.tempo === 'lento' ? 0.88 : 1.0;
    const drain = 0.48 * staminaResist * pressingMult * tempoMult * effortMult * simDt;
    actor.fatigue = Math.max(25, actor.fatigue - drain);
  }

  public updateUserTactics(newTactics: TacticsConfig) {
    const club = this.userSide === 'home' ? this.homeClub : this.awayClub;
    club.tactics = structuredClone(newTactics);
  }

  public makeUserSubstitution(outPlayerId: string, inPlayerId: string): boolean {
    const subsUsed = this.userSide === 'home' ? this.state.subsUsedHome : this.state.subsUsedAway;
    if (subsUsed >= 5) return false;

    const club = this.userSide === 'home' ? this.homeClub : this.awayClub;
    const actors = this.userSide === 'home' ? this.state.homeActors : this.state.awayActors;
    const actorIdx = actors.findIndex((a) => a.playerId === outPlayerId);
    if (actorIdx === -1) return false;

    const inPlayer = this.players[inPlayerId];
    if (!inPlayer) return false;

    const oldName = actors[actorIdx].name;
    actors[actorIdx] = {
      ...actors[actorIdx],
      playerId: inPlayer.id,
      name: inPlayer.name,
      fatigue: inPlayer.fitness,
      rating: 6.5,
      goals: 0,
      assists: 0,
      shots: 0,
      passesCompleted: 0,
      passesAttempted: 0,
      tackles: 0,
      saves: 0,
      xg: 0,
      xa: 0,
      yellowCard: false,
    };

    if (this.state.ballCarrierId === outPlayerId) {
      this.state.ballCarrierId = inPlayer.id;
    }

    const starterPos = club.tactics.starterIds.indexOf(outPlayerId);
    if (starterPos >= 0) {
      club.tactics.starterIds[starterPos] = inPlayerId;
      club.tactics.benchIds = club.tactics.benchIds.filter((id) => id !== inPlayerId);
    }

    if (this.userSide === 'home') this.state.subsUsedHome++;
    else this.state.subsUsedAway++;

    this.state.events.unshift({
      minute: Math.max(1, this.state.minute),
      team: this.userSide,
      type: 'substitution',
      playerId: inPlayer.id,
      playerName: inPlayer.name,
      description: `Substituição (${club.shortName}): Entra ${inPlayer.name} no lugar de ${oldName}.`,
    });
    this.state.lastEventBanner = `Substituição: ${inPlayer.name} entra em campo`;
    this.state.bannerTimer = 2.8;
    return true;
  }

  public getFlightDiagnostics(): LiveMatchFlightDiagnostics {
    const ball = this.state.ball;
    return {
      ballInFlight: this.ballInFlight,
      isShotFlight: this.isShotFlight,
      flightTeam: this.flightTeam,
      passTargetIdx: this.passTargetIdx,
      passOriginIdx: this.passOriginIdx,
      flightElapsed: this.flightElapsed,
      flightMaxDuration: this.flightMaxDuration,
      possessionTeam: this.possessionTeam,
      carrierIdx: this.carrierIdx,
      ballCarrierId: this.state.ballCarrierId,
      ballOutOfBounds:
        Math.abs(ball.x) > PITCH_HALF_X + 0.01 || Math.abs(ball.z) > PITCH_HALF_Z + 0.01,
    };
  }

  public getSpatialDiagnostics(): LiveMatchSpatialDiagnostics {
    const computeTeamMetrics = (actors: LiveActor[]) => {
      const outfield = actors.filter((a) => !a.isGk);
      let pairSum = 0;
      let pairCount = 0;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;

      for (let i = 0; i < outfield.length; i++) {
        const a = outfield[i];
        if (a.x < minX) minX = a.x;
        if (a.x > maxX) maxX = a.x;
        if (a.z < minZ) minZ = a.z;
        if (a.z > maxZ) maxZ = a.z;
        for (let j = i + 1; j < outfield.length; j++) {
          const b = outfield[j];
          pairSum += Math.hypot(a.x - b.x, a.z - b.z);
          pairCount++;
        }
      }

      return {
        meanPairwiseDist: pairCount > 0 ? pairSum / pairCount : 0,
        spreadX: maxX > minX ? maxX - minX : 0,
        spreadZ: maxZ > minZ ? maxZ - minZ : 0,
      };
    };

    const home = computeTeamMetrics(this.state.homeActors);
    const away = computeTeamMetrics(this.state.awayActors);
    const ball = this.state.ball;

    const allActors = [...this.state.homeActors, ...this.state.awayActors];
    let outfieldNearBall5m = 0;
    let hasNonFiniteValues =
      !Number.isFinite(ball.x) ||
      !Number.isFinite(ball.y) ||
      !Number.isFinite(ball.z) ||
      !Number.isFinite(ball.vx) ||
      !Number.isFinite(ball.vy) ||
      !Number.isFinite(ball.vz);

    for (const a of allActors) {
      if (
        !Number.isFinite(a.x) ||
        !Number.isFinite(a.z) ||
        !Number.isFinite(a.vx) ||
        !Number.isFinite(a.vz) ||
        !Number.isFinite(a.targetX) ||
        !Number.isFinite(a.targetZ)
      ) {
        hasNonFiniteValues = true;
      }
      if (!a.isGk && Math.hypot(a.x - ball.x, a.z - ball.z) <= 5.0) {
        outfieldNearBall5m++;
      }
    }

    const homeGk = this.state.homeActors[0];
    const awayGk = this.state.awayActors[0];
    const homeGkInZone =
      Boolean(homeGk) && homeGk.x >= -51.5 && homeGk.x <= -35 && Math.abs(homeGk.z) <= 13;
    const awayGkInZone =
      Boolean(awayGk) && awayGk.x >= 35 && awayGk.x <= 51.5 && Math.abs(awayGk.z) <= 13;

    const ballDistToBoundary = Math.min(
      PITCH_HALF_X - Math.abs(ball.x),
      PITCH_HALF_Z - Math.abs(ball.z),
    );

    return {
      homeMeanPairwiseDist: home.meanPairwiseDist,
      awayMeanPairwiseDist: away.meanPairwiseDist,
      homeSpreadX: home.spreadX,
      homeSpreadZ: home.spreadZ,
      awaySpreadX: away.spreadX,
      awaySpreadZ: away.spreadZ,
      outfieldNearBall5m,
      homeGkInZone,
      awayGkInZone,
      ballDistToBoundary,
      hasNonFiniteValues,
      interceptions: this.diagInterceptions,
      outOfBoundsResolutions: this.diagOutOfBoundsResolutions,
      flightTimeoutRecoveries: this.diagFlightTimeoutRecoveries,
      possessionSwitches: this.diagPossessionSwitches,
      maxPassDuration: this.diagMaxPassDuration,
      completedPassDurations: [...this.diagPassDurations],
    };
  }

  public step(dtSeconds: number, speedMultiplier: number) {
    if (this.state.phase === 'fulltime' || this.state.phase === 'halftime') return;

    const safeDt = Number.isFinite(dtSeconds) ? Math.max(0, dtSeconds) : 0;
    const safeSpeed = Number.isFinite(speedMultiplier) ? Math.max(0, speedMultiplier) : 1;
    const simDt = Math.min(safeDt, 0.05) * safeSpeed;
    if (simDt <= 0) return;

    // 1 real second at 1x = 1.15 match minutes (~78s full match at 1x, ~20s at 4x)
    const matchSecondsDelta = simDt * 69;

    const prevTotalSec = this.state.minute * 60 + this.state.second;
    const nextTotalSec = prevTotalSec + matchSecondsDelta;

    const nextMin = Math.floor(nextTotalSec / 60);
    const nextSec = Math.floor(nextTotalSec % 60);

    if (this.state.phase === 'first_half' && nextMin >= 45) {
      this.state.minute = 45;
      this.state.second = 0;
      this.state.phase = 'halftime';
      this.clearFlightState();
      this.setPossession(this.possessionTeam, this.carrierIdx, false);
      this.state.lastEventBanner = 'Intervalo de Partida';
      this.state.bannerTimer = 4;
      return;
    }

    if (this.state.phase === 'second_half' && nextMin >= 90) {
      this.state.minute = 90;
      this.state.second = 0;
      this.state.phase = 'fulltime';
      this.clearFlightState();
      this.setPossession(this.possessionTeam, this.carrierIdx, false);
      this.state.lastEventBanner = `Fim de Jogo: ${this.homeClub.shortName} ${this.state.homeGoals} - ${this.state.awayGoals} ${this.awayClub.shortName}`;
      this.state.bannerTimer = 5;
      return;
    }

    this.state.minute = nextMin;
    this.state.second = nextSec;

    if (this.state.bannerTimer > 0) {
      this.state.bannerTimer = Math.max(0, this.state.bannerTimer - safeDt);
      if (this.state.bannerTimer === 0) this.state.lastEventBanner = null;
    }

    if (nextMin - this.lastMomentumMinute >= 5) {
      this.lastMomentumMinute = nextMin;
      const clampedMom = Math.max(-100, Math.min(100, Math.round(this.momentumAcc)));
      this.state.momentum = [...this.state.momentum.slice(-17), clampedMom];
      this.momentumAcc *= 0.4;
    }

    this.updateBallAndActors(simDt);
  }

  public resumeSecondHalf() {
    if (this.state.phase !== 'halftime') return;
    this.state.phase = 'second_half';
    this.state.minute = 45;
    this.state.second = 0;

    for (const actor of [...this.state.homeActors, ...this.state.awayActors]) {
      const p = this.players[actor.playerId];
      const stamina = p?.attributes.stamina ?? 70;
      const maxFit = p?.fitness ?? 95;
      const recovery = actor.isGk ? 4 : 3 + (stamina / 100) * 5;
      actor.fatigue = Math.min(maxFit, actor.fatigue + recovery);
    }

    this.positionTeamsForKickoff('away');
    this.state.lastEventBanner = 'Início do 2º Tempo';
    this.state.bannerTimer = 2.5;
  }

  private resolveBallOutOfBounds(exitX: number, exitZ: number) {
    this.diagOutOfBoundsResolutions++;
    const otherTeam: 'home' | 'away' = this.flightTeam === 'home' ? 'away' : 'home';
    const otherActors =
      otherTeam === 'home' ? this.state.homeActors : this.state.awayActors;
    const ball = this.state.ball;

    const crossedSideline = Math.abs(exitZ) >= PITCH_HALF_Z;
    const crossedGoalLine = Math.abs(exitX) >= PITCH_HALF_X;

    this.clearFlightState();
    ball.vx = 0;
    ball.vy = 0;
    ball.vz = 0;
    ball.y = 0.22;

    if (crossedGoalLine && !crossedSideline) {
      const atkGoalSide = this.flightTeam === 'home' ? 1 : -1;
      const wentOverOpponentEnd = Math.sign(exitX) === atkGoalSide;

      if (wentOverOpponentEnd) {
        // Goal kick for defending GK
        const gkX = otherTeam === 'home' ? -46 : 46;
        ball.x = gkX;
        ball.z = 0;
        const gk = otherActors[0];
        if (gk) {
          gk.x = otherTeam === 'home' ? -47.2 : 47.2;
          gk.z = 0;
        }
        this.setPossession(otherTeam, 0);
        this.actionCooldown = 0.5;
        return;
      }

      // Corner restart for opponent
      const cornerX = Math.sign(exitX) * 47.5;
      const cornerZ = (exitZ >= 0 ? 1 : -1) * 28.5;
      const taker = this.findNearestOutfieldActor(otherActors, cornerX, cornerZ);
      ball.x = cornerX;
      ball.z = cornerZ;
      if (taker) {
        taker.x = clamp(cornerX - Math.sign(cornerX) * 0.8, -ACTOR_MAX_X, ACTOR_MAX_X);
        taker.z = clamp(cornerZ, -ACTOR_MAX_Z, ACTOR_MAX_Z);
        this.setPossession(otherTeam, taker.slotIndex);
      } else {
        this.setPossession(otherTeam, 5);
      }
      this.actionCooldown = 0.45;
      return;
    }

    // Sideline throw-in for opponent at clamped touchline point
    const throwX = clamp(exitX, -46.5, 46.5);
    const throwZ = (exitZ >= 0 ? 1 : -1) * 31.0;
    const taker = this.findNearestOutfieldActor(otherActors, throwX, throwZ);
    ball.x = throwX;
    ball.z = throwZ;
    if (taker) {
      taker.x = throwX;
      taker.z = throwZ - Math.sign(throwZ) * 0.6;
      this.setPossession(otherTeam, taker.slotIndex);
    } else {
      this.setPossession(otherTeam, 1);
    }
    this.actionCooldown = 0.42;
  }

  private resolveLooseBallRecovery() {
    this.diagFlightTimeoutRecoveries++;
    const ball = this.state.ball;
    ball.x = clamp(ball.x, -49.0, 49.0);
    ball.z = clamp(ball.z, -31.2, 31.2);
    ball.y = 0.22;
    ball.vx = 0;
    ball.vy = 0;
    ball.vz = 0;

    const oppTeam: 'home' | 'away' = this.flightTeam === 'home' ? 'away' : 'home';
    const flightActors =
      this.flightTeam === 'home' ? this.state.homeActors : this.state.awayActors;
    const oppActors = oppTeam === 'home' ? this.state.homeActors : this.state.awayActors;

    let bestActor: LiveActor | null = null;
    let bestScore = Infinity;

    const evaluateCandidates = (actors: LiveActor[], isOpponent: boolean) => {
      for (const a of actors) {
        if (a.isGk) {
          const inOwnBox =
            a.team === 'home'
              ? ball.x <= -36 && Math.abs(ball.z) <= 18
              : ball.x >= 36 && Math.abs(ball.z) <= 18;
          if (!inOwnBox) continue;
        }
        const d = Math.hypot(a.x - ball.x, a.z - ball.z);
        // Missed passes give a realistic recovery edge to defending team
        const bias = !this.passIntendedSuccess && isOpponent ? -3.0 : 0;
        const score = d + bias;
        if (score < bestScore) {
          bestScore = score;
          bestActor = a;
        }
      }
    };

    evaluateCandidates(flightActors, false);
    evaluateCandidates(oppActors, true);

    const winner = bestActor ?? oppActors[5] ?? oppActors[0];
    const duration = this.flightElapsed;
    if (duration > this.diagMaxPassDuration) this.diagMaxPassDuration = duration;

    const wasIntendedReceiver =
      winner.team === this.flightTeam && winner.slotIndex === this.passTargetIdx;
    const originActor =
      this.passOriginIdx !== null ? flightActors[this.passOriginIdx] : null;

    if (wasIntendedReceiver && this.passIntendedSuccess && originActor) {
      originActor.passesCompleted++;
      if (this.flightTeam === 'home') this.state.homePasses++;
      else this.state.awayPasses++;
      this.lastPasserId[this.flightTeam] = originActor.playerId;
      this.diagPassDurations.push(duration);
    } else if (winner.team === oppTeam) {
      this.diagInterceptions++;
      winner.tackles++;
      if (oppTeam === 'home') this.state.homeTackles++;
      else this.state.awayTackles++;
    }

    // Bring winner gently to the loose ball without teleporting across the pitch
    const distToBall = Math.hypot(ball.x - winner.x, ball.z - winner.z);
    if (distToBall <= 3.5) {
      winner.x = clamp(ball.x, -ACTOR_MAX_X, ACTOR_MAX_X);
      winner.z = clamp(ball.z, -ACTOR_MAX_Z, ACTOR_MAX_Z);
    } else {
      ball.x = clamp(winner.x, -49, 49);
      ball.z = clamp(winner.z, -31, 31);
    }

    this.clearFlightState();
    this.setPossession(winner.team, winner.slotIndex);
    this.actionCooldown = 0.34;
  }

  private findNearestOutfieldActor(
    actors: LiveActor[],
    x: number,
    z: number,
  ): LiveActor | null {
    let best: LiveActor | null = null;
    let bestD = Infinity;
    for (const a of actors) {
      if (a.isGk) continue;
      const d = Math.hypot(a.x - x, a.z - z);
      if (d < bestD) {
        bestD = d;
        best = a;
      }
    }
    return best;
  }

  private updateBallAndActors(simDt: number) {
    const ball = this.state.ball;

    // Record heatmap & zone dominance using clamped pitch coordinates
    const safeBallX = clamp(ball.x, -PITCH_HALF_X, PITCH_HALF_X);
    const safeBallZ = clamp(ball.z, -PITCH_HALF_Z, PITCH_HALF_Z);
    const normX = clamp(((safeBallX + PITCH_HALF_X) / 105) * 100, 0, 99.9);
    const normZ = clamp(((safeBallZ + PITCH_HALF_Z) / 68) * 100, 0, 99.9);
    const gx = Math.min(9, Math.floor(normX / 10));
    const gz = Math.min(5, Math.floor((normZ / 100) * 6));
    this.state.heatmapGrid[gz * 10 + gx] += simDt * 3;

    if (safeBallX < -17.5) this.zoneTicks.def += simDt;
    else if (safeBallX > 17.5) this.zoneTicks.atk += simDt;
    else this.zoneTicks.mid += simDt;

    const totalZone = this.zoneTicks.def + this.zoneTicks.mid + this.zoneTicks.atk;
    const defPct = Math.round((this.zoneTicks.def / totalZone) * 100);
    const midPct = Math.round((this.zoneTicks.mid / totalZone) * 100);
    this.state.zoneTime = {
      def: defPct,
      mid: midPct,
      atk: Math.max(1, 100 - defPct - midPct),
    };

    if (this.possessionTeam === 'home') this.homePossTicks += simDt;
    else this.awayPossTicks += simDt;
    this.state.homePossession = Math.round(
      (this.homePossTicks / (this.homePossTicks + this.awayPossTicks)) * 100,
    );

    // Move ball if in flight
    if (this.ballInFlight) {
      const prevX = ball.x;
      const prevZ = ball.z;
      this.flightElapsed += simDt;

      ball.x += ball.vx * simDt;
      ball.z += ball.vz * simDt;
      ball.y = Math.max(0.22, ball.y + ball.vy * simDt);
      if (ball.y > 0.22) {
        ball.vy -= 14 * simDt;
      } else {
        ball.vy = 0;
        // Mild ground rolling drag for ground passes
        if (!this.isShotFlight) {
          const drag = Math.max(0.75, 1 - 0.55 * simDt);
          ball.vx *= drag;
          ball.vz *= drag;
        }
      }

      if (this.isShotFlight) {
        const goalLineX = this.flightTeam === 'home' ? 52.2 : -52.2;
        const reachedGoalLine =
          this.flightTeam === 'home' ? ball.x >= goalLineX : ball.x <= goalLineX;
        const outSide = Math.abs(ball.z) >= PITCH_HALF_Z;
        const timedOut = this.flightElapsed >= this.flightMaxDuration;

        if (reachedGoalLine || outSide || timedOut) {
          const outcome = this.pendingShotOutcome;
          const concedingTeam: 'home' | 'away' =
            this.flightTeam === 'home' ? 'away' : 'home';

          if (outcome === 'goal') {
            this.positionTeamsForKickoff(concedingTeam);
            this.diagPossessionSwitches++;
          } else {
            this.clearFlightState();
            const defActors =
              concedingTeam === 'home' ? this.state.homeActors : this.state.awayActors;
            ball.x = concedingTeam === 'home' ? -46 : 46;
            ball.z = 0;
            ball.y = 0.22;
            ball.vx = 0;
            ball.vy = 0;
            ball.vz = 0;
            if (defActors[0]) {
              defActors[0].x = concedingTeam === 'home' ? -47.5 : 47.5;
              defActors[0].z = 0;
            }
            this.setPossession(concedingTeam, 0);
            this.actionCooldown = 0.55;
          }
        }
      } else {
        this.updatePassFlight(prevX, prevZ);
      }
    } else {
      const carriers =
        this.possessionTeam === 'home' ? this.state.homeActors : this.state.awayActors;
      const carrier = carriers[this.carrierIdx] || carriers[this.getKickoffSlotIndex(
        this.possessionTeam === 'home' ? this.homeClub.tactics : this.awayClub.tactics,
      )];
      this.state.ballCarrierId = carrier.playerId;

      // Carrier dribbles toward opponent goal with smart lateral evasion
      const atkDir = this.possessionTeam === 'home' ? 1 : -1;
      const oppActors =
        this.possessionTeam === 'home' ? this.state.awayActors : this.state.homeActors;
      const carrierPlayer = this.players[carrier.playerId];
      const carrierTechPace = carrierPlayer
        ? (carrierPlayer.attributes.pace + carrierPlayer.attributes.dribbling) / 2
        : 68;
      const dribbleSpeed = clamp(
        (5.2 + ((carrierTechPace - 50) / 50) * 1.6) *
          this.getFatiguePerformanceFactor(carrier.fatigue),
        4.0,
        7.4,
      );

      // Steer gently inward from touchlines and subtly evade closest defender
      let desiredDirX = atkDir;
      let desiredDirZ = 0;
      if (carrier.isGk) {
        desiredDirX = atkDir * 0.25;
        desiredDirZ = -carrier.z * 0.12;
      } else {
        if (Math.abs(carrier.z) > 25) {
          desiredDirZ -= Math.sign(carrier.z) * 0.45;
        }
        // Soft curve toward goal mouth in attacking third
        if (carrier.x * atkDir > 26) {
          desiredDirZ += clamp(-carrier.z / 28, -0.4, 0.4);
        }
        // Subtle lateral weave away from nearest oncoming defender
        let closestOpp: LiveActor | null = null;
        let closestD = 999;
        for (const opp of oppActors) {
          if (opp.isGk) continue;
          const d = Math.hypot(opp.x - carrier.x, opp.z - carrier.z);
          if (d < closestD) {
            closestD = d;
            closestOpp = opp;
          }
        }
        if (closestOpp && closestD < 7.5) {
          const awayZ = carrier.z - closestOpp.z;
          desiredDirZ += (awayZ >= 0 ? 1 : -1) * 0.35;
        }
      }

      const dirLen = Math.max(0.001, Math.hypot(desiredDirX, desiredDirZ));
      const stepVx = (desiredDirX / dirLen) * dribbleSpeed;
      const stepVz = (desiredDirZ / dirLen) * dribbleSpeed;

      carrier.vx = stepVx;
      carrier.vz = stepVz;
      carrier.x = clamp(carrier.x + stepVx * simDt, -48.5, 48.5);
      carrier.z = clamp(carrier.z + stepVz * simDt, -30.5, 30.5);
      if (carrier.isGk) {
        carrier.x =
          this.possessionTeam === 'home'
            ? clamp(carrier.x, -49.2, -39.0)
            : clamp(carrier.x, 39.0, 49.2);
        carrier.z = clamp(carrier.z, -10, 10);
      }

      ball.x = clamp(carrier.x + atkDir * 0.72, -50.2, 50.2);
      ball.z = clamp(carrier.z, -31.5, 31.5);
      ball.y = 0.22;
      ball.vx = stepVx;
      ball.vy = 0;
      ball.vz = stepVz;

      this.actionCooldown -= simDt;
      if (this.actionCooldown <= 0) {
        this.decideCarrierAction(carrier);
      }
    }

    // Update all 22 actors toward tactical + ball-reactive positions
    this.moveTeamActors('home', this.homeClub.tactics, simDt);
    this.moveTeamActors('away', this.awayClub.tactics, simDt);
  }

  private updatePassFlight(prevX: number, prevZ: number) {
    const ball = this.state.ball;
    const receivers =
      this.flightTeam === 'home' ? this.state.homeActors : this.state.awayActors;
    const defenders =
      this.flightTeam === 'home' ? this.state.awayActors : this.state.homeActors;
    const oppTeam: 'home' | 'away' = this.flightTeam === 'home' ? 'away' : 'home';

    // 1. Check opponent interception along movement segment (prevents tunneling)
    if (this.flightElapsed >= 0.08 && ball.y <= 2.35) {
      let interceptor: LiveActor | null = null;
      let bestInterDist = Infinity;

      for (const opp of defenders) {
        if (this.passInterceptionAttempted.has(opp.playerId)) continue;
        const seg = distPointToSegment(opp.x, opp.z, prevX, prevZ, ball.x, ball.z);
        const oppPlayer = this.players[opp.playerId];
        const defSkill = oppPlayer
          ? (oppPlayer.attributes.marking + oppPlayer.attributes.tackling) / 2
          : 68;
        const reach = opp.isGk
          ? 2.2
          : 1.35 + ((defSkill - 50) / 100) * 0.45 + (this.passIntendedSuccess ? 0 : 0.65);

        if (seg.dist <= reach && seg.dist < bestInterDist) {
          // Only GK intercepts inside own box
          if (opp.isGk) {
            const inBox =
              opp.team === 'home'
                ? seg.cx <= -35 && Math.abs(seg.cz) <= 20
                : seg.cx >= 35 && Math.abs(seg.cz) <= 20;
            if (!inBox) continue;
          }
          bestInterDist = seg.dist;
          interceptor = opp;
        }
      }

      if (interceptor) {
        this.passInterceptionAttempted.add(interceptor.playerId);
        const oppPlayer = this.players[interceptor.playerId];
        const defAttr = oppPlayer
          ? (oppPlayer.attributes.marking + oppPlayer.attributes.tackling) / 2
          : 68;
        const interProb = this.passIntendedSuccess
          ? clamp(0.26 + (defAttr - 65) * 0.007, 0.16, 0.52)
          : 0.88;

        if (this.rng() < interProb) {
          const duration = this.flightElapsed;
          if (duration > this.diagMaxPassDuration) this.diagMaxPassDuration = duration;
          this.diagInterceptions++;

          interceptor.tackles++;
          interceptor.actionState = 'tackle';
          interceptor.actionTimer = 0.55;
          interceptor.rating = Math.min(9.9, Number((interceptor.rating + 0.1).toFixed(1)));
          if (oppTeam === 'home') this.state.homeTackles++;
          else this.state.awayTackles++;

          ball.x = clamp(interceptor.x, -49.5, 49.5);
          ball.z = clamp(interceptor.z, -31.5, 31.5);
          ball.y = 0.22;
          ball.vx = 0;
          ball.vy = 0;
          ball.vz = 0;

          this.clearFlightState();
          this.setPossession(oppTeam, interceptor.slotIndex);
          this.momentumAcc += oppTeam === 'home' ? 5 : -5;
          this.actionCooldown = 0.32;
          return;
        }
      }
    }

    // 2. Check intended receiver along movement segment
    if (this.passTargetIdx !== null) {
      const target = receivers[this.passTargetIdx];
      if (target && this.flightElapsed >= 0.05) {
        const seg = distPointToSegment(target.x, target.z, prevX, prevZ, ball.x, ball.z);
        const catchRadius = this.passIntendedSuccess ? 2.25 : 1.45;
        if (seg.dist <= catchRadius && ball.y <= 2.55) {
          const duration = this.flightElapsed;
          if (duration > this.diagMaxPassDuration) this.diagMaxPassDuration = duration;
          this.diagPassDurations.push(duration);

          const originActor =
            this.passOriginIdx !== null ? receivers[this.passOriginIdx] : null;
          if (originActor) {
            originActor.passesCompleted++;
            this.lastPasserId[this.flightTeam] = originActor.playerId;
          }
          if (this.flightTeam === 'home') this.state.homePasses++;
          else this.state.awayPasses++;
          this.momentumAcc += this.flightTeam === 'home' ? 2.5 : -2.5;

          ball.x = clamp(target.x, -49.5, 49.5);
          ball.z = clamp(target.z, -31.5, 31.5);
          ball.y = 0.22;
          ball.vx = 0;
          ball.vy = 0;
          ball.vz = 0;

          const team = this.flightTeam;
          const targetIdx = this.passTargetIdx;
          this.clearFlightState();
          this.setPossession(team, targetIdx, false);
          this.actionCooldown = 0.28 + this.rng() * 0.26;
          return;
        }
      }
    }

    // 3. Secondary teammate recovery if ball passes straight through another teammate
    if (this.flightElapsed >= 0.22 && ball.y <= 2.1) {
      for (const mate of receivers) {
        if (mate.slotIndex === this.passOriginIdx || mate.slotIndex === this.passTargetIdx) {
          continue;
        }
        const seg = distPointToSegment(mate.x, mate.z, prevX, prevZ, ball.x, ball.z);
        if (seg.dist <= 1.55) {
          const duration = this.flightElapsed;
          if (duration > this.diagMaxPassDuration) this.diagMaxPassDuration = duration;
          this.diagPassDurations.push(duration);

          const originActor =
            this.passOriginIdx !== null ? receivers[this.passOriginIdx] : null;
          if (originActor) {
            originActor.passesCompleted++;
            this.lastPasserId[this.flightTeam] = originActor.playerId;
          }
          if (this.flightTeam === 'home') this.state.homePasses++;
          else this.state.awayPasses++;

          ball.x = clamp(mate.x, -49.5, 49.5);
          ball.z = clamp(mate.z, -31.5, 31.5);
          ball.y = 0.22;
          ball.vx = 0;
          ball.vy = 0;
          ball.vz = 0;

          const team = this.flightTeam;
          this.clearFlightState();
          this.setPossession(team, mate.slotIndex, false);
          this.actionCooldown = 0.3;
          return;
        }
      }
    }

    // 4. Out-of-bounds physical boundary check (NEVER allow ball outside pitch unresolved)
    if (Math.abs(ball.x) >= PITCH_HALF_X || Math.abs(ball.z) >= PITCH_HALF_Z) {
      const duration = this.flightElapsed;
      if (duration > this.diagMaxPassDuration) this.diagMaxPassDuration = duration;
      this.resolveBallOutOfBounds(ball.x, ball.z);
      return;
    }

    // 5. Flight timeout or ball stopped/overshot target recovery
    const speedMag = Math.hypot(ball.vx, ball.vz);
    const distToLanding = Math.hypot(this.flightTargetX - ball.x, this.flightTargetZ - ball.z);
    const prevDistToLanding = Math.hypot(this.flightTargetX - prevX, this.flightTargetZ - prevZ);
    const overshotLanding =
      this.flightElapsed >= 0.35 &&
      distToLanding > prevDistToLanding + 0.05 &&
      prevDistToLanding < 3.5;

    if (
      this.flightElapsed >= this.flightMaxDuration ||
      speedMag < 2.2 ||
      (overshotLanding && this.flightElapsed >= this.flightMaxDuration * 0.65)
    ) {
      this.resolveLooseBallRecovery();
    }
  }

  private decideCarrierAction(carrier: LiveActor) {
    const team = this.possessionTeam;
    const isHome = team === 'home';
    const atkDir = isHome ? 1 : -1;
    const club = isHome ? this.homeClub : this.awayClub;
    const oppClub = isHome ? this.awayClub : this.homeClub;
    const teamActors = isHome ? this.state.homeActors : this.state.awayActors;
    const oppActors = isHome ? this.state.awayActors : this.state.homeActors;

    const myMetrics = computeTacticalMetrics(club.tactics, this.players);
    const oppMetrics = computeTacticalMetrics(oppClub.tactics, this.players);

    // Distance to opponent goal
    const goalX = atkDir * PITCH_HALF_X;
    const distToGoal = Math.hypot(goalX - carrier.x, 0 - carrier.z);

    // Check interception / tackle risk from nearest defender
    let nearestOpp: LiveActor | null = null;
    let nearestDist = 999;
    let secondOppDist = 999;
    for (const opp of oppActors) {
      if (opp.isGk) continue;
      const d = Math.hypot(opp.x - carrier.x, opp.z - carrier.z);
      if (d < nearestDist) {
        secondOppDist = nearestDist;
        nearestDist = d;
        nearestOpp = opp;
      } else if (d < secondOppDist) {
        secondOppDist = d;
      }
    }

    const carrierPlayer = this.players[carrier.playerId];
    const carrierFatFactor = this.getFatiguePerformanceFactor(carrier.fatigue);
    const oppPlayer = nearestOpp ? this.players[nearestOpp.playerId] : undefined;
    const oppFatFactor = nearestOpp ? this.getFatiguePerformanceFactor(nearestOpp.fatigue) : 1;
    const carrierControl = carrierPlayer
      ? (carrierPlayer.attributes.dribbling + carrierPlayer.attributes.strength) / 2
      : 68;
    const oppDefense = oppPlayer
      ? (oppPlayer.attributes.tackling + oppPlayer.attributes.marking + oppPlayer.attributes.strength) / 3
      : 68;
    const tackleMentalDelta =
      this.getMentalMatchBonus(oppPlayer) - this.getMentalMatchBonus(carrierPlayer);

    // Structured double-team support bonus when cover shadow is also nearby
    const pressingSupportBonus =
      oppClub.tactics.pressing === 'gegenpress' && nearestDist < 5.5 && secondOppDist < 9.5
        ? 0.05
        : 0;

    const tackleChance =
      nearestDist < 5.5
        ? 0.17 +
          pressingSupportBonus +
          (oppMetrics.pressingIntensity - myMetrics.midfieldControl) * 0.003 +
          (oppDefense * oppFatFactor - carrierControl * carrierFatFactor) * 0.0035 +
          tackleMentalDelta
        : 0.04;

    if (nearestOpp && !carrier.isGk && this.rng() < clamp(tackleChance, 0.03, 0.44)) {
      nearestOpp.tackles++;
      nearestOpp.actionState = 'tackle';
      nearestOpp.actionTimer = 0.65;
      nearestOpp.rating = Math.min(9.9, Number((nearestOpp.rating + 0.1).toFixed(1)));
      if (isHome) this.state.awayTackles++;
      else this.state.homeTackles++;

      this.clearFlightState();
      this.setPossession(isHome ? 'away' : 'home', nearestOpp.slotIndex);
      this.state.ball.x = clamp(nearestOpp.x, -49.5, 49.5);
      this.state.ball.z = clamp(nearestOpp.z, -31.5, 31.5);
      this.state.ball.vx = 0;
      this.state.ball.vz = 0;
      this.actionCooldown = 0.35;
      this.momentumAcc += isHome ? -6 : 6;
      return;
    }

    // Shoot if in range!
    const shootThreshold = club.tactics.mentality === 'pressao_total' ? 30 : 25;
    if (!carrier.isGk && distToGoal < shootThreshold && this.rng() < 0.56) {
      this.executeShot(carrier, team);
      return;
    }

    // Otherwise select pass target considering tactics, distance, and passing lane traffic
    const pObj = carrierPlayer;
    const passSkill = pObj
      ? pObj.attributes.passing * 0.72 + pObj.attributes.vision * 0.28
      : 74;
    const playmakerBonus =
      pObj &&
      (pObj.playingProfile === 'Armador' ||
        pObj.playingProfile === 'Zagueiro Construtor' ||
        pObj.playingProfile === 'Volante Construtor')
        ? 0.03
        : 0;

    const preferredDist =
      club.tactics.passingStyle === 'curto'
        ? 14
        : club.tactics.passingStyle === 'direto'
          ? 27
          : 19;
    const directBias =
      club.tactics.passingStyle === 'direto'
        ? 13
        : club.tactics.passingStyle === 'curto'
          ? 5
          : 8;

    let bestTeammate: LiveActor | null = null;
    let bestScore = -999;

    for (const mate of teamActors) {
      if (mate.slotIndex === carrier.slotIndex) continue;
      const forwardGain = (mate.x - carrier.x) * atkDir;
      const dist = Math.hypot(mate.x - carrier.x, mate.z - carrier.z);
      if (dist < 4.5 || dist > 48) continue;

      // Penalize passing lanes crowded by opponents
      let lanePenalty = 0;
      for (const opp of oppActors) {
        if (opp.isGk) continue;
        const seg = distPointToSegment(opp.x, opp.z, carrier.x, carrier.z, mate.x, mate.z);
        if (seg.t > 0.12 && seg.t < 0.92 && seg.dist < 3.2) {
          lanePenalty += (3.2 - seg.dist) * 4.5;
        }
      }

      const score =
        forwardGain * (directBias * 0.15) -
        Math.abs(dist - preferredDist) * 0.35 -
        lanePenalty +
        (mate.isGk ? -28 : 0) +
        (this.rng() - 0.5) * 14;

      if (score > bestScore) {
        bestScore = score;
        bestTeammate = mate;
      }
    }

    if (!bestTeammate) {
      let nearestMate: LiveActor | null = null;
      let nearestMateDist = Infinity;
      for (const mate of teamActors) {
        if (mate.slotIndex === carrier.slotIndex || mate.isGk) continue;
        const d = Math.hypot(mate.x - carrier.x, mate.z - carrier.z);
        if (d < nearestMateDist) {
          nearestMateDist = d;
          nearestMate = mate;
        }
      }
      bestTeammate = nearestMate ?? teamActors[(carrier.slotIndex + 1) % teamActors.length];
    }

    carrier.passesAttempted++;
    carrier.actionState = 'pass';
    carrier.actionTimer = 0.55;

    const rawDist = Math.max(4, Math.hypot(bestTeammate.x - this.state.ball.x, bestTeammate.z - this.state.ball.z));
    const longPassPenalty = rawDist > 28 ? (rawDist - 28) * 0.006 : 0;
    const pressurePenalty = nearestDist < 4.2 ? 0.08 : 0;

    const passSuccessProb = clamp(
      0.81 +
        (passSkill * carrierFatFactor - 65) * 0.004 +
        playmakerBonus +
        this.getMentalMatchBonus(pObj) * 0.5 -
        longPassPenalty -
        pressurePenalty,
      0.48,
      0.95,
    );
    const passSuccess = this.rng() < passSuccessProb;

    this.launchPass(carrier, bestTeammate, team, passSuccess, passSkill);
  }

  private launchPass(
    origin: LiveActor,
    target: LiveActor,
    team: 'home' | 'away',
    accurate: boolean,
    passSkill: number,
  ) {
    const ball = this.state.ball;
    const rawDist = Math.max(3, Math.hypot(target.x - ball.x, target.z - ball.z));
    const isLongPass = rawDist >= 24;
    const baseSpeed = isLongPass ? 28 + (passSkill - 65) * 0.08 : 22 + (passSkill - 65) * 0.06;
    const speed = clamp(baseSpeed, 19, 32);

    // Lead prediction: anticipate receiver's movement toward their tactical target
    const estFlightTime = clamp(rawDist / speed, 0.15, 1.85);
    const leadWeight = Math.min(0.55, estFlightTime * 0.45);
    const moveDx = target.targetX - target.x;
    const moveDz = target.targetZ - target.z;
    const moveLen = Math.hypot(moveDx, moveDz);
    const predStep = Math.min(moveLen, 6.0 * leadWeight);

    let aimX =
      moveLen > 0.4
        ? target.x + (moveDx / moveLen) * predStep
        : target.x + target.vx * leadWeight * 0.5;
    let aimZ =
      moveLen > 0.4
        ? target.z + (moveDz / moveLen) * predStep
        : target.z + target.vz * leadWeight * 0.5;

    if (accurate) {
      aimX = clamp(aimX + (this.rng() - 0.5) * 0.8, -48.5, 48.5);
      aimZ = clamp(aimZ + (this.rng() - 0.5) * 0.8, -30.8, 30.8);
    } else {
      // Errant pass: noticeable lateral/depth miss (can be intercepted, lost, or sail out of bounds)
      const angle = Math.atan2(aimZ - ball.z, aimX - ball.x);
      const errAngle = (this.rng() < 0.5 ? -1 : 1) * (0.20 + this.rng() * 0.32);
      const errDist = rawDist * (0.95 + this.rng() * 0.55);
      aimX = ball.x + Math.cos(angle + errAngle) * errDist;
      aimZ = ball.z + Math.sin(angle + errAngle) * errDist;
    }

    const dx = aimX - ball.x;
    const dz = aimZ - ball.z;
    const dist = Math.max(1.0, Math.hypot(dx, dz));

    this.ballInFlight = true;
    this.isShotFlight = false;
    this.pendingShotOutcome = null;
    this.flightTeam = team;
    this.passOriginIdx = origin.slotIndex;
    this.passTargetIdx = target.slotIndex;
    this.passIntendedSuccess = accurate;
    this.passInterceptionAttempted.clear();
    this.flightTargetX = clamp(aimX, -PITCH_HALF_X, PITCH_HALF_X);
    this.flightTargetZ = clamp(aimZ, -PITCH_HALF_Z, PITCH_HALF_Z);
    this.flightElapsed = 0;
    this.flightMaxDuration = clamp((dist / speed) * 1.45 + 0.35, 0.45, 2.75);
    this.state.ballCarrierId = null;

    ball.vx = (dx / dist) * speed;
    ball.vz = (dz / dist) * speed;
    ball.vy = isLongPass ? clamp(2.6 + (dist - 24) * 0.12, 2.6, 5.2) : 0.7;
  }

  private executeShot(shooter: LiveActor, team: 'home' | 'away') {
    const isHome = team === 'home';
    const atkDir = isHome ? 1 : -1;
    const goalX = atkDir * PITCH_HALF_X;
    const dist = Math.hypot(goalX - shooter.x, shooter.z);
    const shotXg = Number(
      Math.max(0.04, Math.min(0.45, 0.42 - dist * 0.012 + this.rng() * 0.08)).toFixed(2),
    );

    const shooterPlayer = this.players[shooter.playerId];
    const oppActors = isHome ? this.state.awayActors : this.state.homeActors;
    const oppGk = oppActors[0];
    const gkPlayer = this.players[oppGk.playerId];

    shooter.shots++;
    shooter.actionState = dist < 13 && this.rng() < 0.28 ? 'header' : 'kick';
    shooter.actionTimer = 0.65;
    shooter.xg = Number((shooter.xg + shotXg).toFixed(2));
    if (isHome) {
      this.state.homeShots++;
      this.state.homeXg = Number((this.state.homeXg + shotXg).toFixed(2));
    } else {
      this.state.awayShots++;
      this.state.awayXg = Number((this.state.awayXg + shotXg).toFixed(2));
    }

    const fin = shooterPlayer ? shooterPlayer.attributes.finishing : 75;
    const gkAttr = gkPlayer ? gkPlayer.attributes.goalkeeping : 76;
    const shooterFatFactor = this.getFatiguePerformanceFactor(shooter.fatigue);
    const gkFatFactor = this.getFatiguePerformanceFactor(oppGk.fatigue);
    const mentalDelta =
      this.getMentalMatchBonus(shooterPlayer) - this.getMentalMatchBonus(gkPlayer);
    const goalProb = clamp(
      shotXg * (0.95 + (fin * shooterFatFactor - 72) * 0.012) -
        (gkAttr * gkFatFactor - 75) * 0.004 +
        mentalDelta,
      0.06,
      0.48,
    );
    const roll = this.rng();

    const pitchX01 = clamp(((shooter.x + PITCH_HALF_X) / 105) * 100, 5, 98);
    const pitchY01 = clamp(((shooter.z + PITCH_HALF_Z) / 68) * 100, 8, 92);

    // Launch ball visual flight toward goal
    const isGoal = roll < goalProb;
    const isSaved = !isGoal && roll < goalProb + 0.42;
    const targetZ = isGoal
      ? (this.rng() - 0.5) * 5.8
      : isSaved
        ? (this.rng() - 0.5) * 4.2
        : (this.rng() < 0.5 ? -1 : 1) * (4.5 + this.rng() * 4.5);

    const dx = goalX - this.state.ball.x;
    const dz = targetZ - this.state.ball.z;
    const len = Math.max(1, Math.hypot(dx, dz));
    const shotSpeed = 38;

    this.ballInFlight = true;
    this.isShotFlight = true;
    this.pendingShotOutcome = isGoal ? 'goal' : isSaved ? 'saved' : 'off_target';
    this.flightTeam = team;
    this.passTargetIdx = null;
    this.passOriginIdx = shooter.slotIndex;
    this.flightTargetX = goalX;
    this.flightTargetZ = targetZ;
    this.flightElapsed = 0;
    this.flightMaxDuration = clamp((len / shotSpeed) * 1.4 + 0.35, 0.35, 2.1);
    this.state.ballCarrierId = null;

    this.state.ball.vx = (dx / len) * shotSpeed;
    this.state.ball.vz = (dz / len) * shotSpeed;
    this.state.ball.vy = isGoal ? 3.8 : 4.4;

    if (isGoal) {
      if (isHome) this.state.homeGoals++;
      else this.state.awayGoals++;
      shooter.goals++;
      shooter.actionState = 'celebrate';
      shooter.actionTimer = 2.0;
      shooter.rating = Math.min(9.9, Number((shooter.rating + 1.1).toFixed(1)));
      if (isHome) this.state.homeShotsOnTarget++;
      else this.state.awayShotsOnTarget++;

      const teamActors = isHome ? this.state.homeActors : this.state.awayActors;
      const lastPasserPid = this.lastPasserId[team];
      const assister =
        (lastPasserPid &&
          teamActors.find(
            (a) => a.playerId === lastPasserPid && a.playerId !== shooter.playerId,
          )) ||
        teamActors.find((a) => a.slotIndex !== shooter.slotIndex && !a.isGk && a.passesCompleted > 0) ||
        teamActors[7];
      if (assister && assister.playerId !== shooter.playerId) {
        assister.assists++;
        assister.xa = Number((assister.xa + shotXg * 0.85).toFixed(2));
        assister.rating = Math.min(9.9, Number((assister.rating + 0.6).toFixed(1)));
      }

      this.state.shots.push({
        x: pitchX01,
        y: pitchY01,
        team,
        xg: shotXg,
        isGoal: true,
        playerName: shooter.name,
        minute: this.state.minute,
      });

      this.state.events.unshift({
        minute: Math.max(1, this.state.minute),
        team,
        type: 'goal',
        playerId: shooter.playerId,
        playerName: shooter.name,
        assistPlayerId: assister?.playerId,
        assistPlayerName: assister?.name,
        xg: shotXg,
        description: `GOL! ${shooter.name} marca um golaço (${this.homeClub.shortName} ${this.state.homeGoals} - ${this.state.awayGoals} ${this.awayClub.shortName})!`,
      });
      this.state.lastEventBanner = `GOOOOL! ${shooter.name} (${Math.max(1, this.state.minute)}')`;
      this.state.bannerTimer = 3.5;
      this.momentumAcc += isHome ? 35 : -35;
    } else if (isSaved) {
      if (isHome) this.state.homeShotsOnTarget++;
      else this.state.awayShotsOnTarget++;
      oppGk.saves++;
      oppGk.actionState = 'gk_save';
      oppGk.actionTimer = 0.85;
      oppGk.rating = Math.min(9.9, Number((oppGk.rating + 0.3).toFixed(1)));

      this.state.shots.push({
        x: pitchX01,
        y: pitchY01,
        team,
        xg: shotXg,
        isGoal: false,
        playerName: shooter.name,
        minute: this.state.minute,
      });
      this.state.events.unshift({
        minute: Math.max(1, this.state.minute),
        team,
        type: 'shot_saved',
        playerId: shooter.playerId,
        playerName: shooter.name,
        xg: shotXg,
        description: `Defesa espetacular de ${oppGk.name} em chute de ${shooter.name}.`,
      });
      this.momentumAcc += isHome ? 10 : -10;
    } else {
      this.state.shots.push({
        x: pitchX01,
        y: pitchY01,
        team,
        xg: shotXg,
        isGoal: false,
        playerName: shooter.name,
        minute: this.state.minute,
      });
    }
  }

  private computeDefensivePressingRoles(
    team: 'home' | 'away',
    tactics: TacticsConfig,
    refBallX: number,
    refBallZ: number,
  ): {
    primaryIdx: number | null;
    coverIdx: number | null;
    primaryTarget: { x: number; z: number } | null;
    coverTarget: { x: number; z: number } | null;
  } {
    const actors = team === 'home' ? this.state.homeActors : this.state.awayActors;
    const oppActors = team === 'home' ? this.state.awayActors : this.state.homeActors;
    const slots = FORMATION_SLOTS[tactics.formation];
    const atkDir = team === 'home' ? 1 : -1;
    const ownGoalX = -atkDir * PITCH_HALF_X;

    // Determine pressing engagement radius by tactical style
    const maxPrimaryRadius =
      tactics.pressing === 'gegenpress'
        ? 24
        : tactics.pressing === 'padrao'
          ? 16
          : 11;

    // Score each outfield defender for primary pressing responsibility
    // Considers distance, sector fit (avoid dragging a CB into the opponent's half), and stamina
    let primaryIdx: number | null = null;
    let primaryScore = Infinity;
    let coverIdx: number | null = null;
    let coverScore = Infinity;

    const ballInOwnHalf = refBallX * atkDir < 0;

    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      if (a.isGk) continue;
      const slot = slots[i] || slots[0];
      const dist = Math.hypot(a.x - refBallX, a.z - refBallZ);
      if (dist > maxPrimaryRadius) continue;

      // Sector penalty: center-backs shouldn't sprint into the attacking third to press
      let sectorPenalty = 0;
      if (slot.position === 'ZAG' && !ballInOwnHalf) {
        sectorPenalty = 9.0;
      } else if ((slot.position === 'LE' || slot.position === 'LD') && refBallX * atkDir > 18) {
        sectorPenalty = 4.5;
      } else if (slot.position === 'ATA' && refBallX * atkDir < -22) {
        sectorPenalty = 5.0;
      }

      // In low-block containment, only press when ball enters own half or midfield
      if (tactics.pressing === 'contencao' && refBallX * atkDir > 12) {
        continue;
      }

      const score = dist + sectorPenalty;
      if (score < primaryScore) {
        coverScore = primaryScore;
        coverIdx = primaryIdx;
        primaryScore = score;
        primaryIdx = i;
      } else if (score < coverScore) {
        coverScore = score;
        coverIdx = i;
      }
    }

    if (primaryIdx === null) {
      return { primaryIdx: null, coverIdx: null, primaryTarget: null, coverTarget: null };
    }

    // Primary presser takes a goal-side engagement position ~1.3m from ball toward own goal
    const toOwnGoalX = ownGoalX - refBallX;
    const toOwnGoalZ = 0 - refBallZ;
    const toGoalLen = Math.max(1, Math.hypot(toOwnGoalX, toOwnGoalZ));
    const pressOffset = tactics.pressing === 'gegenpress' ? 1.15 : 1.75;

    const primaryTarget = {
      x: clamp(refBallX + (toOwnGoalX / toGoalLen) * pressOffset, -46.5, 46.5),
      z: clamp(refBallZ + (toOwnGoalZ / toGoalLen) * pressOffset * 0.5, -30.5, 30.5),
    };

    // Secondary cover / passing-lane shadow (active in gegenpress, or padrao when close)
    let coverTarget: { x: number; z: number } | null = null;
    const allowCover =
      coverIdx !== null &&
      (tactics.pressing === 'gegenpress' ||
        (tactics.pressing === 'padrao' && coverScore < 14));

    if (allowCover && coverIdx !== null) {
      // Find the most dangerous nearby opponent passing option to screen
      let bestPassThreat: LiveActor | null = null;
      let bestThreatScore = -Infinity;
      for (const opp of oppActors) {
        if (opp.isGk) continue;
        if (opp.playerId === this.state.ballCarrierId) continue;
        const dFromBall = Math.hypot(opp.x - refBallX, opp.z - refBallZ);
        if (dFromBall < 4 || dFromBall > 26) continue;
        // Prefer opponent teammates progressing toward our goal
        const threatProgress = (opp.x - refBallX) * (-atkDir);
        const threatScore = threatProgress * 0.8 - Math.abs(dFromBall - 13) * 0.5;
        if (threatScore > bestThreatScore) {
          bestThreatScore = threatScore;
          bestPassThreat = opp;
        }
      }

      if (bestPassThreat) {
        // Cut the passing lane ~48% between ball and threat, keeping >= 4m from primary presser
        let cx = refBallX + (bestPassThreat.x - refBallX) * 0.48;
        let cz = refBallZ + (bestPassThreat.z - refBallZ) * 0.48;
        const distFromPrimary = Math.hypot(cx - primaryTarget.x, cz - primaryTarget.z);
        if (distFromPrimary < 4.5) {
          const pushX = bestPassThreat.x - primaryTarget.x;
          const pushZ = bestPassThreat.z - primaryTarget.z;
          const pushLen = Math.max(0.5, Math.hypot(pushX, pushZ));
          cx = primaryTarget.x + (pushX / pushLen) * 5.0;
          cz = primaryTarget.z + (pushZ / pushLen) * 5.0;
        }
        coverTarget = {
          x: clamp(cx, -45.5, 45.5),
          z: clamp(cz, -30.0, 30.0),
        };
      } else {
        // Fallback: goal-side cover shadow 6m behind primary presser
        coverTarget = {
          x: clamp(refBallX + (toOwnGoalX / toGoalLen) * 6.5, -45.5, 45.5),
          z: clamp(refBallZ + (refBallZ >= 0 ? -4.5 : 4.5), -29.5, 29.5),
        };
      }
    } else {
      coverIdx = null;
    }

    return { primaryIdx, coverIdx, primaryTarget, coverTarget };
  }

  private moveTeamActors(team: 'home' | 'away', tactics: TacticsConfig, simDt: number) {
    const actors = team === 'home' ? this.state.homeActors : this.state.awayActors;
    const oppActors = team === 'home' ? this.state.awayActors : this.state.homeActors;
    const slots = FORMATION_SLOTS[tactics.formation];
    const hasBall = this.possessionTeam === team;
    const ball = this.state.ball;
    const atkDir = team === 'home' ? 1 : -1;

    // ALWAYS clamp ball reference inside physical pitch limits before computing formation shift
    const refBallX = clamp(ball.x, -PITCH_HALF_X, PITCH_HALF_X);
    const refBallZ = clamp(ball.z, -PITCH_HALF_Z, PITCH_HALF_Z);

    // Compute structured pressing roles when defending (1 primary presser + 1 lane/cover player max)
    const pressingRoles = !hasBall
      ? this.computeDefensivePressingRoles(team, tactics, refBallX, refBallZ)
      : { primaryIdx: null, coverIdx: null, primaryTarget: null, coverTarget: null };

    // Bounded collective formation shift (preserves sector depth and pitch width)
    const ballShiftX = clamp(refBallX * 0.24, -12.0, 12.0);
    const ballShiftZ = clamp(refBallZ * 0.19, -6.2, 6.2);
    const phaseShiftX = hasBall
      ? atkDir * 4.2
      : tactics.pressing === 'gegenpress'
        ? -atkDir * 1.5
        : tactics.pressing === 'contencao'
          ? -atkDir * 6.2
          : -atkDir * 3.8;

    // Pass 1: compute raw tactical targets for all 11 actors
    const desiredTargets: Array<{ x: number; z: number; locked: boolean }> = actors.map(
      (actor, idx) => {
        const slot = slots[idx] || slots[0];
        const adj = getAdjustedSlotCoordinates(slot, tactics);

        // Base formation coords on 105x68m pitch
        const baseX = team === 'home' ? (adj.x - 50) * 0.90 : (50 - adj.x) * 0.90;
        const baseZ = team === 'home' ? (adj.y - 50) * 0.60 : (50 - adj.y) * 0.60;

        if (actor.isGk) {
          const gkBaseX = team === 'home' ? -48.5 : 48.5;
          const gkAdvance =
            team === 'home'
              ? clamp((refBallX + 35) * 0.09, 0, 5.5)
              : -clamp((35 - refBallX) * 0.09, 0, 5.5);
          return {
            x: clamp(gkBaseX + gkAdvance, team === 'home' ? -49.5 : 41.5, team === 'home' ? -41.5 : 49.5),
            z: clamp(refBallZ * 0.22, -6.5, 6.5),
            locked: true,
          };
        }

        // Intended pass receiver runs actively toward the pass landing point
        if (
          this.ballInFlight &&
          !this.isShotFlight &&
          team === this.flightTeam &&
          idx === this.passTargetIdx
        ) {
          return {
            x: clamp(this.flightTargetX, -48.5, 48.5),
            z: clamp(this.flightTargetZ, -30.8, 30.8),
            locked: true,
          };
        }

        // Structured pressing assignments (strictly 1 primary presser + at most 1 cover/lane blocker)
        if (!hasBall && idx === pressingRoles.primaryIdx && pressingRoles.primaryTarget) {
          return {
            x: pressingRoles.primaryTarget.x,
            z: pressingRoles.primaryTarget.z,
            locked: true,
          };
        }
        if (!hasBall && idx === pressingRoles.coverIdx && pressingRoles.coverTarget) {
          return {
            x: pressingRoles.coverTarget.x,
            z: pressingRoles.coverTarget.z,
            locked: true,
          };
        }

        // Sector-aware longitudinal bounds prevent lines from collapsing onto the same X-wall
        const isDefSector = slot.x <= 34;
        const isMidSector = slot.x > 34 && slot.x < 68;
        const sectorBallWeightX = isDefSector ? 0.85 : isMidSector ? 1.0 : 0.92;

        let minSectorX = -43.5;
        let maxSectorX = 43.5;
        if (team === 'home') {
          if (isDefSector) {
            minSectorX = -43.0;
            maxSectorX = 24.0;
          } else if (isMidSector) {
            minSectorX = -32.0;
            maxSectorX = 36.5;
          } else {
            minSectorX = -18.0;
            maxSectorX = 45.5;
          }
        } else {
          if (isDefSector) {
            minSectorX = -24.0;
            maxSectorX = 43.0;
          } else if (isMidSector) {
            minSectorX = -36.5;
            maxSectorX = 32.0;
          } else {
            minSectorX = -45.5;
            maxSectorX = 18.0;
          }
        }

        let tx = clamp(
          baseX + ballShiftX * sectorBallWeightX + phaseShiftX,
          minSectorX,
          maxSectorX,
        );

        // Width-preserving lateral shift:
        // Ball-side wide players hold width without jamming into the touchline;
        // Central & far-side players tuck moderately for compact shape without crossing over
        const onBallSide = baseZ * refBallZ > 0;
        const lateralScale = onBallSide && Math.abs(baseZ) > 14 ? 0.5 : 0.88;
        const compactScale = !hasBall && tactics.pressing === 'gegenpress' ? 0.88 : 1.0;
        let tz = clamp(baseZ * compactScale + ballShiftZ * lateralScale, -30.0, 30.0);

        // Subtle zonal opponent tracking for defending shape players (never abandons sector)
        if (!hasBall) {
          let zoneOpp: LiveActor | null = null;
          let zoneDist = 11.0;
          for (const opp of oppActors) {
            if (opp.isGk) continue;
            const d = Math.hypot(opp.x - tx, opp.z - tz);
            if (d < zoneDist) {
              zoneDist = d;
              zoneOpp = opp;
            }
          }
          if (zoneOpp) {
            const pull = 0.22;
            tx = clamp(tx + (zoneOpp.x - tx) * pull, minSectorX, maxSectorX);
            tz = clamp(tz + (zoneOpp.z - tz) * pull, -30.0, 30.0);
          }
        }

        return { x: tx, z: tz, locked: false };
      },
    );

    // Pass 2: soft teammate spacing guard so two outfield teammates never stack on the same target
    const minTeammateSpacing = 4.4;
    for (let i = 1; i < desiredTargets.length; i++) {
      for (let j = i + 1; j < desiredTargets.length; j++) {
        const a = desiredTargets[i];
        const b = desiredTargets[j];
        if (a.locked && b.locked) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d < minTeammateSpacing) {
          const push = (minTeammateSpacing - d) * 0.55;
          const nx = d > 0.05 ? dx / d : i % 2 === 0 ? 0.7 : -0.7;
          const nz = d > 0.05 ? dz / d : 0.7;
          if (!a.locked) {
            a.x = clamp(a.x - nx * push, -45.5, 45.5);
            a.z = clamp(a.z - nz * push, -30.2, 30.2);
          }
          if (!b.locked) {
            b.x = clamp(b.x + nx * push, -45.5, 45.5);
            b.z = clamp(b.z + nz * push, -30.2, 30.2);
          }
        }
      }
    }

    // Pass 3: integrate actor motion & fatigue
    actors.forEach((actor, idx) => {
      if (actor.actionTimer && actor.actionTimer > 0) {
        actor.actionTimer -= simDt;
        if (actor.actionTimer <= 0) {
          actor.actionTimer = 0;
          actor.actionState = 'idle';
        }
      }

      const target = desiredTargets[idx];
      actor.targetX = target.x;
      actor.targetZ = target.z;

      // Active carrier already moved during dribble step; apply fatigue here
      if (!this.ballInFlight && hasBall && idx === this.carrierIdx) {
        this.drainActorFatigue(actor, tactics, simDt, 1.18);
        return;
      }

      const dx = target.x - actor.x;
      const dz = target.z - actor.z;
      const dist = Math.hypot(dx, dz);
      const actorPlayer = this.players[actor.playerId];
      const pace = actorPlayer?.attributes.pace ?? 70;
      const fatigueFactor = actor.isGk ? 1 : this.getFatiguePerformanceFactor(actor.fatigue);
      const maxSpeed = actor.isGk
        ? 6.6
        : clamp((6.5 + ((pace - 50) / 50) * 1.9) * fatigueFactor, 5.2, 9.2);

      if (dist > 0.25) {
        const stepLen = Math.min(dist, maxSpeed * simDt);
        actor.vx = (dx / dist) * maxSpeed;
        actor.vz = (dz / dist) * maxSpeed;
        actor.x = clamp(actor.x + (dx / dist) * stepLen, -ACTOR_MAX_X, ACTOR_MAX_X);
        actor.z = clamp(actor.z + (dz / dist) * stepLen, -ACTOR_MAX_Z, ACTOR_MAX_Z);
      } else {
        actor.vx = 0;
        actor.vz = 0;
      }

      // Fatigue drain scaled by player stamina, tactical intensity, tempo, and movement effort
      const isPressing = !hasBall && (idx === pressingRoles.primaryIdx || idx === pressingRoles.coverIdx);
      const effortMult =
        dist > 0.25
          ? (isPressing ? 1.05 : 0.85) + 0.35 * Math.min(1, dist / 8)
          : 0.45;
      this.drainActorFatigue(actor, tactics, simDt, effortMult);
    });
  }

  public finalizeMatchResult() {
    const playerMatchStats: Record<
      string,
      {
        minutes: number;
        goals: number;
        assists: number;
        xg: number;
        xa: number;
        shots: number;
        shotsOnTarget: number;
        passesAttempted: number;
        passesCompleted: number;
        tackles: number;
        interceptions: number;
        saves: number;
        yellowCards: number;
        redCards: number;
        rating: number;
      }
    > = {};

    for (const actor of [...this.state.homeActors, ...this.state.awayActors]) {
      playerMatchStats[actor.playerId] = {
        minutes: 90,
        goals: actor.goals,
        assists: actor.assists,
        xg: actor.xg,
        xa: actor.xa,
        shots: actor.shots,
        shotsOnTarget: Math.min(actor.shots, actor.goals + (actor.shots > 0 ? 1 : 0)),
        passesAttempted: Math.max(18, actor.passesAttempted),
        passesCompleted: Math.max(14, actor.passesCompleted),
        tackles: actor.tackles,
        interceptions: Math.floor(actor.tackles * 0.7),
        saves: actor.saves,
        yellowCards: actor.yellowCard ? 1 : 0,
        redCards: 0,
        rating: Number(Math.max(5.2, Math.min(9.9, actor.rating)).toFixed(1)),
      };
    }

    return {
      homeGoals: this.state.homeGoals,
      awayGoals: this.state.awayGoals,
      homeXg: this.state.homeXg,
      awayXg: this.state.awayXg,
      events: [...this.state.events].reverse(),
      playerMatchStats,
    };
  }
}
