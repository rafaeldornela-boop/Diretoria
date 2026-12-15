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

export class LiveMatchEngine {
  public homeClub: Club;
  public awayClub: Club;
  public userSide: 'home' | 'away';
  public players: Record<string, Player>;
  public state: LiveMatchSnapshot;

  private possessionTeam: 'home' | 'away' = 'home';
  private carrierIdx = 9; // striker kickoff
  private actionCooldown = 0.6;
  private passTargetIdx: number | null = null;
  private ballInFlight = false;
  private flightTeam: 'home' | 'away' = 'home';
  private isShotFlight = false;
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
      ballCarrierId: homeActors[9]?.playerId || null,
      lastEventBanner: `Pontapé inicial: ${homeClub.name} x ${awayClub.name}`,
      bannerTimer: 3.5,
      subsUsedHome: 0,
      subsUsedAway: 0,
      homeActors,
      awayActors,
      ball: { x: 0, y: 0.22, z: 0, vx: 0, vy: 0, vz: 0 },
    };
  }

  private buildActors(team: 'home' | 'away', tactics: TacticsConfig): LiveActor[] {
    const slots = FORMATION_SLOTS[tactics.formation];
    return slots.map((slot, idx) => {
      const pid = tactics.starterIds[idx];
      const p = this.players[pid];
      const adj = getAdjustedSlotCoordinates(slot, tactics);
      // Convert 0-100 to [-50, 50] and [-32, 32]
      const pitchX = team === 'home' ? (adj.x - 50) * 0.96 : (50 - adj.x) * 0.96;
      const pitchZ = team === 'home' ? (adj.y - 50) * 0.62 : (50 - adj.y) * 0.62;

      return {
        playerId: pid,
        name: p?.name || `Jogador ${idx + 1}`,
        team,
        slotIndex: idx,
        isGk: slot.position === 'GOL',
        x: idx === 9 && team === 'home' ? -0.5 : pitchX * 0.72,
        z: idx === 9 && team === 'home' ? 0 : pitchZ,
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

  public step(dtSeconds: number, speedMultiplier: number) {
    if (this.state.phase === 'fulltime' || this.state.phase === 'halftime') return;

    const simDt = Math.min(dtSeconds, 0.05) * speedMultiplier;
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
      this.state.lastEventBanner = 'Intervalo de Partida';
      this.state.bannerTimer = 4;
      return;
    }

    if (this.state.phase === 'second_half' && nextMin >= 90) {
      this.state.minute = 90;
      this.state.second = 0;
      this.state.phase = 'fulltime';
      this.state.lastEventBanner = `Fim de Jogo: ${this.homeClub.shortName} ${this.state.homeGoals} - ${this.state.awayGoals} ${this.awayClub.shortName}`;
      this.state.bannerTimer = 5;
      return;
    }

    this.state.minute = nextMin;
    this.state.second = nextSec;

    if (this.state.bannerTimer > 0) {
      this.state.bannerTimer = Math.max(0, this.state.bannerTimer - dtSeconds);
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
    this.possessionTeam = 'away';
    this.carrierIdx = 9;
    this.ballInFlight = false;
    this.state.ball = { x: 0, y: 0.22, z: 0, vx: 0, vy: 0, vz: 0 };
    for (const actor of [...this.state.homeActors, ...this.state.awayActors]) {
      const p = this.players[actor.playerId];
      const stamina = p?.attributes.stamina ?? 70;
      const maxFit = p?.fitness ?? 95;
      const recovery = actor.isGk ? 4 : 3 + (stamina / 100) * 5;
      actor.fatigue = Math.min(maxFit, actor.fatigue + recovery);
    }
    this.state.lastEventBanner = 'Início do 2º Tempo';
    this.state.bannerTimer = 2.5;
  }

  private updateBallAndActors(simDt: number) {
    const ball = this.state.ball;

    // Record heatmap & zone dominance
    const normX = Math.max(0, Math.min(99.9, ((ball.x + 52.5) / 105) * 100));
    const normZ = Math.max(0, Math.min(99.9, ((ball.z + 34) / 68) * 100));
    const gx = Math.min(9, Math.floor(normX / 10));
    const gz = Math.min(5, Math.floor((normZ / 100) * 6));
    this.state.heatmapGrid[gz * 10 + gx] += simDt * 3;

    if (ball.x < -17.5) this.zoneTicks.def += simDt;
    else if (ball.x > 17.5) this.zoneTicks.atk += simDt;
    else this.zoneTicks.mid += simDt;

    const totalZone = this.zoneTicks.def + this.zoneTicks.mid + this.zoneTicks.atk;
    this.state.zoneTime = {
      def: Math.round((this.zoneTicks.def / totalZone) * 100),
      mid: Math.round((this.zoneTicks.mid / totalZone) * 100),
      atk: Math.max(1, 100 - Math.round((this.zoneTicks.def / totalZone) * 100) - Math.round((this.zoneTicks.mid / totalZone) * 100)),
    };

    if (this.possessionTeam === 'home') this.homePossTicks += simDt;
    else this.awayPossTicks += simDt;
    this.state.homePossession = Math.round(
      (this.homePossTicks / (this.homePossTicks + this.awayPossTicks)) * 100,
    );

    // Move ball if in flight
    if (this.ballInFlight) {
      ball.x += ball.vx * simDt;
      ball.z += ball.vz * simDt;
      ball.y = Math.max(0.22, ball.y + ball.vy * simDt);
      if (ball.y > 0.22) ball.vy -= 14 * simDt;
      else ball.vy = 0;

      // Check shot arrival at goal line
      if (this.isShotFlight) {
        const goalLineX = this.flightTeam === 'home' ? 52.2 : -52.2;
        const reached = this.flightTeam === 'home' ? ball.x >= goalLineX : ball.x <= goalLineX;
        if (reached) {
          this.isShotFlight = false;
          this.ballInFlight = false;
          // Reset to defending GK after shot
          this.possessionTeam = this.flightTeam === 'home' ? 'away' : 'home';
          this.carrierIdx = 0;
          ball.x = this.possessionTeam === 'home' ? -46 : 46;
          ball.z = 0;
          ball.y = 0.22;
          ball.vx = 0;
          ball.vz = 0;
          this.actionCooldown = 0.55;
        }
      } else if (this.passTargetIdx !== null) {
        const receivers =
          this.flightTeam === 'home' ? this.state.homeActors : this.state.awayActors;
        const target = receivers[this.passTargetIdx];
        if (target && Math.hypot(ball.x - target.x, ball.z - target.z) < 2.2) {
          this.ballInFlight = false;
          this.possessionTeam = this.flightTeam;
          this.carrierIdx = this.passTargetIdx;
          this.passTargetIdx = null;
          this.state.ballCarrierId = target.playerId;
          this.actionCooldown = 0.28 + this.rng() * 0.28;
        }
      }
    } else {
      const carriers =
        this.possessionTeam === 'home' ? this.state.homeActors : this.state.awayActors;
      const carrier = carriers[this.carrierIdx] || carriers[9];
      this.state.ballCarrierId = carrier.playerId;

      // Carrier dribbles toward opponent goal
      const atkDir = this.possessionTeam === 'home' ? 1 : -1;
      const carrierPlayer = this.players[carrier.playerId];
      const carrierTechPace = carrierPlayer
        ? (carrierPlayer.attributes.pace + carrierPlayer.attributes.dribbling) / 2
        : 68;
      const dribbleSpeed = Math.max(
        4.2,
        Math.min(
          7.6,
          (5.4 + ((carrierTechPace - 50) / 50) * 1.6) *
            this.getFatiguePerformanceFactor(carrier.fatigue),
        ),
      );
      carrier.x += atkDir * dribbleSpeed * simDt;
      carrier.z += Math.sin(this.state.minute * 0.7 + this.carrierIdx) * 1.8 * simDt;
      carrier.x = Math.max(-49, Math.min(49, carrier.x));
      carrier.z = Math.max(-31, Math.min(31, carrier.z));

      ball.x = carrier.x + atkDir * 0.75;
      ball.z = carrier.z;
      ball.y = 0.22;

      this.actionCooldown -= simDt;
      if (this.actionCooldown <= 0) {
        this.decideCarrierAction(carrier);
      }
    }

    // Update all 22 actors toward tactical + ball-reactive positions
    this.moveTeamActors('home', this.homeClub.tactics, simDt);
    this.moveTeamActors('away', this.awayClub.tactics, simDt);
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
    const goalX = atkDir * 52.5;
    const distToGoal = Math.hypot(goalX - carrier.x, 0 - carrier.z);

    // Check interception / tackle risk from nearest defender
    let nearestOpp: LiveActor | null = null;
    let nearestDist = 999;
    for (const opp of oppActors) {
      if (opp.isGk) continue;
      const d = Math.hypot(opp.x - carrier.x, opp.z - carrier.z);
      if (d < nearestDist) {
        nearestDist = d;
        nearestOpp = opp;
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
    const tackleMentalDelta = this.getMentalMatchBonus(oppPlayer) - this.getMentalMatchBonus(carrierPlayer);

    const tackleChance =
      nearestDist < 5.5
        ? 0.18 +
          (oppMetrics.pressingIntensity - myMetrics.midfieldControl) * 0.003 +
          (oppDefense * oppFatFactor - carrierControl * carrierFatFactor) * 0.0035 +
          tackleMentalDelta
        : 0.05;

    if (nearestOpp && this.rng() < Math.max(0.04, Math.min(0.45, tackleChance))) {
      nearestOpp.tackles++;
      nearestOpp.actionState = 'tackle';
      nearestOpp.actionTimer = 0.65;
      nearestOpp.rating = Math.min(9.9, Number((nearestOpp.rating + 0.1).toFixed(1)));
      if (isHome) this.state.awayTackles++;
      else this.state.homeTackles++;

      this.possessionTeam = isHome ? 'away' : 'home';
      this.carrierIdx = nearestOpp.slotIndex;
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

    // Otherwise pass to a teammate
    const pObj = carrierPlayer;
    const passSkill = pObj
      ? pObj.attributes.passing * 0.72 + pObj.attributes.vision * 0.28
      : 74;
    const playmakerBonus =
      pObj &&
      (pObj.playingProfile === 'Armador' ||
        pObj.playingProfile === 'Zagueiro Construtor' ||
        pObj.playingProfile === 'Volante Construtor')
        ? 0.025
        : 0;
    const directBias = club.tactics.passingStyle === 'direto' ? 12 : 4;

    let bestTeammate = teamActors[(this.carrierIdx + 1) % 11];
    let bestScore = -999;
    for (const mate of teamActors) {
      if (mate.slotIndex === carrier.slotIndex) continue;
      const forwardGain = (mate.x - carrier.x) * atkDir;
      const dist = Math.hypot(mate.x - carrier.x, mate.z - carrier.z);
      if (dist > 48) continue;
      const score =
        forwardGain * (directBias * 0.18) -
        Math.abs(dist - 18) * 0.3 +
        (mate.isGk ? -25 : 0) +
        (this.rng() - 0.5) * 18;
      if (score > bestScore) {
        bestScore = score;
        bestTeammate = mate;
      }
    }

    carrier.passesAttempted++;
    carrier.actionState = 'pass';
    carrier.actionTimer = 0.55;
    const passSuccessProb = Math.max(
      0.52,
      Math.min(
        0.95,
        0.78 +
          (passSkill * carrierFatFactor - 65) * 0.004 +
          playmakerBonus +
          this.getMentalMatchBonus(pObj) * 0.5,
      ),
    );
    const passSuccess = this.rng() < passSuccessProb;

    if (passSuccess) {
      carrier.passesCompleted++;
      if (isHome) this.state.homePasses++;
      else this.state.awayPasses++;
      this.momentumAcc += isHome ? 2.5 : -2.5;

      this.ballInFlight = true;
      this.isShotFlight = false;
      this.flightTeam = team;
      this.passTargetIdx = bestTeammate.slotIndex;

      const dx = bestTeammate.x - this.state.ball.x;
      const dz = bestTeammate.z - this.state.ball.z;
      const len = Math.max(1, Math.hypot(dx, dz));
      const speed = 26;
      this.state.ball.vx = (dx / len) * speed;
      this.state.ball.vz = (dz / len) * speed;
      this.state.ball.vy = len > 25 ? 3.5 : 0.8;
    } else {
      // Turnover
      this.possessionTeam = isHome ? 'away' : 'home';
      this.carrierIdx = nearestOpp ? nearestOpp.slotIndex : 5;
      this.actionCooldown = 0.4;
    }
  }

  private executeShot(shooter: LiveActor, team: 'home' | 'away') {
    const isHome = team === 'home';
    const atkDir = isHome ? 1 : -1;
    const goalX = atkDir * 52.5;
    const dist = Math.hypot(goalX - shooter.x, shooter.z);
    const shotXg = Number(Math.max(0.04, Math.min(0.45, 0.42 - dist * 0.012 + this.rng() * 0.08)).toFixed(2));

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
    const mentalDelta = this.getMentalMatchBonus(shooterPlayer) - this.getMentalMatchBonus(gkPlayer);
    const goalProb = Math.max(
      0.06,
      Math.min(
        0.48,
        shotXg * (0.95 + (fin * shooterFatFactor - 72) * 0.012) -
          (gkAttr * gkFatFactor - 75) * 0.004 +
          mentalDelta,
      ),
    );
    const roll = this.rng();

    const pitchX01 = Math.max(5, Math.min(98, ((shooter.x + 52.5) / 105) * 100));
    const pitchY01 = Math.max(8, Math.min(92, ((shooter.z + 34) / 68) * 100));

    // Launch ball visual flight toward goal
    this.ballInFlight = true;
    this.isShotFlight = true;
    this.flightTeam = team;
    const targetZ = (this.rng() - 0.5) * 6.5;
    const dx = goalX - this.state.ball.x;
    const dz = targetZ - this.state.ball.z;
    const len = Math.max(1, Math.hypot(dx, dz));
    this.state.ball.vx = (dx / len) * 38;
    this.state.ball.vz = (dz / len) * 38;
    this.state.ball.vy = 4.2;

    if (roll < goalProb) {
      // GOAL!
      if (isHome) this.state.homeGoals++;
      else this.state.awayGoals++;
      shooter.goals++;
      shooter.actionState = 'celebrate';
      shooter.actionTimer = 2.0;
      shooter.rating = Math.min(9.9, Number((shooter.rating + 1.1).toFixed(1)));
      if (isHome) this.state.homeShotsOnTarget++;
      else this.state.awayShotsOnTarget++;

      // Pick recent teammate for assist credit
      const teamActors = isHome ? this.state.homeActors : this.state.awayActors;
      const assister =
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
    } else if (roll < goalProb + 0.42) {
      // Saved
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
      // Off target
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

  private moveTeamActors(team: 'home' | 'away', tactics: TacticsConfig, simDt: number) {
    const actors = team === 'home' ? this.state.homeActors : this.state.awayActors;
    const slots = FORMATION_SLOTS[tactics.formation];
    const hasBall = this.possessionTeam === team;
    const ball = this.state.ball;
    const atkDir = team === 'home' ? 1 : -1;

    actors.forEach((actor, idx) => {
      if (actor.actionTimer && actor.actionTimer > 0) {
        actor.actionTimer -= simDt;
        if (actor.actionTimer <= 0) {
          actor.actionTimer = 0;
          actor.actionState = 'idle';
        }
      }
      const slot = slots[idx] || slots[0];
      const adj = getAdjustedSlotCoordinates(slot, tactics);

      // Base formation coords on 105x68m pitch
      let tx = team === 'home' ? (adj.x - 50) * 0.94 : (50 - adj.x) * 0.94;
      let tz = team === 'home' ? (adj.y - 50) * 0.62 : (50 - adj.y) * 0.62;

      if (actor.isGk) {
        tx = team === 'home' ? -48.5 : 48.5;
        tz = Math.max(-5.5, Math.min(5.5, ball.z * 0.28));
      } else {
        // Shift team shape toward ball dynamically
        const ballShiftX = ball.x * 0.36;
        const ballShiftZ = ball.z * 0.28;
        const phaseShift = hasBall ? atkDir * 5.5 : -atkDir * 4.5;
        tx = Math.max(-47, Math.min(47, tx + ballShiftX + phaseShift));
        tz = Math.max(-31, Math.min(31, tz + ballShiftZ));

        // Pressing nearest player when defending
        if (!hasBall && tactics.pressing === 'gegenpress' && Math.hypot(actor.x - ball.x, actor.z - ball.z) < 16) {
          tx = ball.x;
          tz = ball.z;
        }
      }

      actor.targetX = tx;
      actor.targetZ = tz;

      // Apply carrier fatigue too (dribbling costs higher effort than holding shape)
      if (!this.ballInFlight && hasBall && idx === this.carrierIdx) {
        actor.vx = atkDir * 5.5;
        actor.vz = 0;
        this.drainActorFatigue(actor, tactics, simDt, 1.18);
        return;
      }

      const dx = tx - actor.x;
      const dz = tz - actor.z;
      const dist = Math.hypot(dx, dz);
      const actorPlayer = this.players[actor.playerId];
      const pace = actorPlayer?.attributes.pace ?? 70;
      const fatigueFactor = actor.isGk ? 1 : this.getFatiguePerformanceFactor(actor.fatigue);
      const maxSpeed = actor.isGk
        ? 6.5
        : Math.max(5.2, Math.min(9.2, (6.6 + ((pace - 50) / 50) * 1.8) * fatigueFactor));

      if (dist > 0.25) {
        const stepLen = Math.min(dist, maxSpeed * simDt);
        actor.vx = (dx / dist) * maxSpeed;
        actor.vz = (dz / dist) * maxSpeed;
        actor.x += (dx / dist) * stepLen;
        actor.z += (dz / dist) * stepLen;
      } else {
        actor.vx = 0;
        actor.vz = 0;
      }

      // Fatigue drain scaled by player stamina, tactical intensity, tempo, and movement effort
      const effortMult = dist > 0.25 ? 0.85 + 0.35 * Math.min(1, dist / 8) : 0.45;
      this.drainActorFatigue(actor, tactics, simDt, effortMult);
    });
  }

  public finalizeMatchResult() {
    const playerMatchStats: Record<string, {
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
    }> = {};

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
