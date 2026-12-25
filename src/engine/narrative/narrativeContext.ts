import type { CoachDecisionRecord } from '../../types/coachDecision';
import type {
  Club,
  ClubStaffCoach,
  CoachPersonalityTraits,
  GameState,
  InstitutionalObjective,
  MatchControversy,
  MatchEvent,
  MatchPlayerPerformance,
  MatchReport,
  MatchTeamStats,
  Player,
} from '../../types/game';
import { ensureCoachPersonalityTraits } from '../coachDecisionInfrastructure';
import { extractPresentedCoachDecisions } from '../matchPresentationHelper';
import { deriveMatchSeed } from '../matchSeed';
import { getClubRivalryLevel } from '../negotiationEngine';
import {
  getClubHistoricalSummary,
  getClubRivalrySnapshot,
} from '../livingUniverseEngine';
import { sortLeagueStandings } from '../seasonCompetitions';

export type MatchOutcome = 'win' | 'draw' | 'loss';
export type ExpectationTier =
  | 'claro_favorito'
  | 'favorito'
  | 'equilibrado'
  | 'azarao'
  | 'grande_azarao';
export type DecisionOutcome = 'worked' | 'backfired' | 'neutral';
export type MomentumPattern = 'surge_late' | 'collapse_late' | 'dominant' | 'dominated' | 'even';
export type BalanceHealth = 'critica' | 'apertada' | 'estavel' | 'confortavel';

export interface AnalyzedCoachDecision {
  record: CoachDecisionRecord;
  title: string;
  typeLabel: string;
  outcome: DecisionOutcome;
  impactScore: number;
  isSubstitution: boolean;
  subInPlayer?: MatchPlayerPerformance;
  subOutPlayer?: MatchPlayerPerformance;
  subInScoredOrAssisted: boolean;
  subInSavedKey: boolean;
  subInSentOff: boolean;
}

export interface StreakInfo {
  winStreak: number;
  unbeatenStreak: number;
  lossStreak: number;
  winlessStreak: number;
  recentForm: Array<'V' | 'E' | 'D'>;
}

export interface PostMatchNarrativeContext {
  report: MatchReport;
  state: GameState;
  baseSeed: number;
  userSide: 'home' | 'away';
  oppSide: 'home' | 'away';
  isUserHome: boolean;
  userClub: Club;
  oppClub: Club;
  myGoals: number;
  oppGoals: number;
  goalDiff: number;
  totalGoals: number;
  myStats: MatchTeamStats;
  oppStats: MatchTeamStats;
  outcome: MatchOutcome;
  won: boolean;
  drew: boolean;
  lost: boolean;
  decidedOnPenalties: boolean;
  isKnockout: boolean;
  isFinal: boolean;
  isSemifinal: boolean;
  stageLabel: string;
  competitionLabel: string;
  inCompText: string;

  // Rivalry & expectation
  rivalryLevel: number; // 0 none, 1 regional, 2 classic derby, 3 fierce historic
  isDerby: boolean;
  rivalryIntensity?: number;
  rivalryRecordSummary?: string | null;
  historicalContextNote?: string | null;
  expectationTier: ExpectationTier;
  isUpsetWin: boolean;
  isShockLoss: boolean;
  isExpectedWin: boolean;
  isExpectedLoss: boolean;

  // Standings, streaks, objectives & finances
  myRank: number;
  oppRank: number;
  leagueSize: number;
  inTitleZone: boolean;
  inTopFour: boolean;
  inRelegationZone: boolean;
  streak: StreakInfo;
  leagueObjective?: InstitutionalObjective;
  financialObjective?: InstitutionalObjective;
  presidentLeagueTarget?: string;
  presidentCupTarget?: string;
  presidentAmbition?: 'titulo' | 'vaga_continental' | 'consolidacao' | 'acesso_crescimento';
  balanceHealth: BalanceHealth;

  // Tactical / statistical profile
  xgDiff: number;
  shotsDiff: number;
  totalShots: number;
  totalXg: number;
  dominantByStats: boolean;
  slightEdgeByStats: boolean;
  outplayedByStats: boolean;
  slightOutplayedByStats: boolean;
  highScoring: boolean;
  blowoutWin: boolean;
  heavyLoss: boolean;
  lowActionDraw: boolean;
  openThrillingDraw: boolean;
  userCleanSheet: boolean;
  userFailedToScore: boolean;
  clinicalWin: boolean;
  wastefulLoss: boolean;
  wastefulDraw: boolean;
  defensiveCollapse: boolean;
  poorBallRetention: boolean;
  strongBallRetention: boolean;
  counterAttackDangerUser: boolean;
  counterAttackDangerOpp: boolean;

  // Events & controversy
  events: MatchEvent[];
  controversy?: MatchControversy;
  controversyHurtUser: boolean;
  controversyHelpedUser: boolean;
  lateGoalByUser?: MatchEvent;
  lateGoalByOpp?: MatchEvent;
  isComebackWin: boolean;
  isThrownLeadLoss: boolean;
  isThrownLeadDraw: boolean;
  missedPenaltyByUser?: MatchEvent;
  missedPenaltyByOpp?: MatchEvent;
  disallowedGoalUser?: MatchEvent;
  disallowedGoalOpp?: MatchEvent;
  redCardUserEvents: MatchEvent[];
  redCardOppEvents: MatchEvent[];
  injuryUserEvents: MatchEvent[];

  // Coach decisions & memory
  coachDecisions: AnalyzedCoachDecision[];
  workedDecisions: AnalyzedCoachDecision[];
  backfiredDecisions: AnalyzedCoachDecision[];
  rejectedDecisions: CoachDecisionRecord[];
  decisiveSubHero?: AnalyzedCoachDecision;

  // Spatial & fitness (safe when spatial missing in legacy reports)
  hasSpatial: boolean;
  dominantCorridorLabel?: string;
  dominantCorridorPct?: number;
  myOffensiveZonePct?: number;
  oppOffensiveZonePct?: number;
  momentumPattern: MomentumPattern;
  lowFitnessCount: number;
  avgEndFitness: number;
  exhaustedStarters: MatchPlayerPerformance[];

  // Actors & personalities
  coach: ClubStaffCoach;
  coachName: string;
  coachTraits: CoachPersonalityTraits;
  coachTrust: number;
  coachUnderPressure: boolean;
  assistantName: string;
  assistantRole: string;
  directorName: string;
  directorRole: string;
  directorSpecialty: string;
  fanLeaderName: string;
  fanApproval: number;
  fanExpectationsHigh: boolean;

  // Players
  userPlayers: MatchPlayerPerformance[];
  oppPlayers: MatchPlayerPerformance[];
  mvp?: MatchPlayerPerformance;
  bestUserPlayer?: MatchPlayerPerformance;
  worstUserPlayer?: MatchPlayerPerformance;
  scorerUsers: MatchPlayerPerformance[];
  assistUsers: MatchPlayerPerformance[];
  superSubHero?: MatchPlayerPerformance;
  gkHero?: MatchPlayerPerformance;
  defensiveAnchor?: MatchPlayerPerformance;
  redCardUsers: MatchPlayerPerformance[];
  subFrictionUsers: MatchPlayerPerformance[];
  individualFailureUsers: MatchPlayerPerformance[];
  debutUsers: Array<{ perf: MatchPlayerPerformance; player: Player; debutKind: DebutKind }>;
  departingUsers: Array<{ perf: MatchPlayerPerformance; player: Player }>;
  captainPerf?: MatchPlayerPerformance;
  personalLifeUser?: { perf: MatchPlayerPerformance; player: Player; kind: string; isPublicSafe: boolean };
}

export type DebutKind = 'pro' | 'club';

export function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function pickVariant<T>(seed: number, salt: string, options: readonly T[]): T {
  if (options.length === 1) return options[0];
  const idx = hashString(`${seed}:${salt}`) % options.length;
  return options[idx];
}

export function inCompetition(name: string): string {
  const clean = name.trim() || 'competição';
  const lower = clean.toLowerCase();
  const isFeminine =
    lower.startsWith('copa') ||
    lower.startsWith('taça') ||
    lower.startsWith('taca') ||
    lower.startsWith('libertadores') ||
    lower.startsWith('sul-americana') ||
    lower.startsWith('champions') ||
    lower.startsWith('liga') ||
    lower.startsWith('série') ||
    lower.startsWith('serie') ||
    lower.startsWith('supercopa') ||
    lower.startsWith('recopa') ||
    lower.startsWith('premier') ||
    lower.startsWith('la liga') ||
    lower.startsWith('bundesliga') ||
    lower.startsWith('competição');
  return `${isFeminine ? 'na' : 'no'} ${clean}`;
}

export function formatScore(myGoals: number, oppGoals: number): string {
  return `${myGoals}x${oppGoals}`;
}

export function safeTeamStats(stats: Partial<MatchTeamStats> | undefined, goals: number): MatchTeamStats {
  const shots = Number.isFinite(stats?.shots) ? stats!.shots! : Math.max(goals, 0);
  const shotsOnTarget = Number.isFinite(stats?.shotsOnTarget) ? stats!.shotsOnTarget! : Math.min(shots, goals);
  const passesAttempted = Number.isFinite(stats?.passesAttempted) ? stats!.passesAttempted! : 0;
  const passesCompleted = Number.isFinite(stats?.passesCompleted) ? stats!.passesCompleted! : 0;
  const passAccuracyPct = Number.isFinite(stats?.passAccuracyPct)
    ? stats!.passAccuracyPct!
    : passesAttempted > 0
      ? Math.round((passesCompleted / passesAttempted) * 100)
      : 78;

  return {
    possessionPct: Number.isFinite(stats?.possessionPct) ? stats!.possessionPct! : 50,
    shots,
    shotsOnTarget,
    shotsOffTarget: Number.isFinite(stats?.shotsOffTarget) ? stats!.shotsOffTarget! : Math.max(0, shots - shotsOnTarget),
    bigChances: Number.isFinite(stats?.bigChances) ? stats!.bigChances! : 0,
    bigChancesMissed: Number.isFinite(stats?.bigChancesMissed) ? stats!.bigChancesMissed! : 0,
    xg: Number.isFinite(stats?.xg) ? stats!.xg! : 0,
    passesAttempted,
    passesCompleted,
    passAccuracyPct,
    tackles: Number.isFinite(stats?.tackles) ? stats!.tackles! : 0,
    interceptions: Number.isFinite(stats?.interceptions) ? stats!.interceptions! : 0,
    corners: Number.isFinite(stats?.corners) ? stats!.corners! : 0,
    fouls: Number.isFinite(stats?.fouls) ? stats!.fouls! : 0,
    yellowCards: Number.isFinite(stats?.yellowCards) ? stats!.yellowCards! : 0,
    redCards: Number.isFinite(stats?.redCards) ? stats!.redCards! : 0,
    saves: Number.isFinite(stats?.saves) ? stats!.saves! : 0,
    substitutionsUsed: Number.isFinite(stats?.substitutionsUsed) ? stats!.substitutionsUsed! : 0,
    counterAttacks: Number.isFinite(stats?.counterAttacks) ? stats!.counterAttacks! : 0,
    setPieces: Number.isFinite(stats?.setPieces) ? stats!.setPieces! : 0,
  };
}

function getLeagueStandingsTable(state: GameState, club: Club): Array<{ clubId: string; form: ('V' | 'E' | 'D')[] }> {
  const standings = state.standings?.[club.leagueId];
  if (!standings) return [];
  return sortLeagueStandings(standings);
}

function computeStreak(form: Array<'V' | 'E' | 'D'> | undefined): StreakInfo {
  const recentForm = Array.isArray(form) ? form : [];
  let winStreak = 0;
  let unbeatenStreak = 0;
  let lossStreak = 0;
  let winlessStreak = 0;

  for (let i = recentForm.length - 1; i >= 0; i--) {
    if (recentForm[i] === 'V') winStreak++;
    else break;
  }
  for (let i = recentForm.length - 1; i >= 0; i--) {
    if (recentForm[i] === 'V' || recentForm[i] === 'E') unbeatenStreak++;
    else break;
  }
  for (let i = recentForm.length - 1; i >= 0; i--) {
    if (recentForm[i] === 'D') lossStreak++;
    else break;
  }
  for (let i = recentForm.length - 1; i >= 0; i--) {
    if (recentForm[i] === 'D' || recentForm[i] === 'E') winlessStreak++;
    else break;
  }

  return { winStreak, unbeatenStreak, lossStreak, winlessStreak, recentForm };
}

function computeExpectationTier(
  userClub: Club,
  oppClub: Club,
  state: GameState,
  userSide: 'home' | 'away',
  myRank: number,
  oppRank: number,
  isSameLeague: boolean,
): ExpectationTier {
  const userTier = state.leagues?.find((l) => l.id === userClub.leagueId)?.tier ?? 2;
  const oppTier = state.leagues?.find((l) => l.id === oppClub.leagueId)?.tier ?? 2;
  const repDiff = (userClub.reputation ?? 65) - (oppClub.reputation ?? 65);
  const homeBonus = userSide === 'home' ? 4 : -4;
  const tierDiff = (oppTier - userTier) * 10;
  const rankDiff = isSameLeague && myRank > 0 && oppRank > 0 ? (oppRank - myRank) * 0.8 : 0;

  const score = repDiff + homeBonus + tierDiff + rankDiff;
  if (score >= 16) return 'claro_favorito';
  if (score >= 6) return 'favorito';
  if (score <= -16) return 'grande_azarao';
  if (score <= -6) return 'azarao';
  return 'equilibrado';
}

function classifyMomentum(momentum: number[] | undefined, userSide: 'home' | 'away'): MomentumPattern {
  if (!Array.isArray(momentum) || momentum.length < 6) return 'even';
  const sign = userSide === 'home' ? 1 : -1;
  const oriented = momentum.map((v) => v * sign);
  const third = Math.floor(oriented.length / 3);
  const early = oriented.slice(0, third * 2);
  const late = oriented.slice(third * 2);

  const avgAll = oriented.reduce((s, v) => s + v, 0) / oriented.length;
  const avgEarly = early.reduce((s, v) => s + v, 0) / Math.max(1, early.length);
  const avgLate = late.reduce((s, v) => s + v, 0) / Math.max(1, late.length);

  if (avgLate >= avgEarly + 24 && avgLate >= 12) return 'surge_late';
  if (avgEarly - avgLate >= 24 && avgLate <= -10) return 'collapse_late';
  if (avgAll >= 16) return 'dominant';
  if (avgAll <= -16) return 'dominated';
  return 'even';
}

function analyzeScoreProgression(events: MatchEvent[], userSide: 'home' | 'away'): {
  isComebackWin: boolean;
  isThrownLeadLoss: boolean;
  isThrownLeadDraw: boolean;
  lateGoalByUser?: MatchEvent;
  lateGoalByOpp?: MatchEvent;
} {
  const regularGoals = events
    .filter((e) => e.type === 'goal' && !e.description?.startsWith('Decisão nos pênaltis'))
    .sort((a, b) => a.minute - b.minute);

  let diff = 0;
  let maxLead = 0;
  let maxTrail = 0;
  let lateGoalByUser: MatchEvent | undefined;
  let lateGoalByOpp: MatchEvent | undefined;

  for (const g of regularGoals) {
    if (g.team === userSide) {
      diff += 1;
      if (g.minute >= 80) lateGoalByUser = g;
    } else {
      diff -= 1;
      if (g.minute >= 80) lateGoalByOpp = g;
    }
    if (diff > maxLead) maxLead = diff;
    if (diff < maxTrail) maxTrail = diff;
  }

  return {
    isComebackWin: diff > 0 && maxTrail < 0,
    isThrownLeadLoss: diff < 0 && maxLead > 0,
    isThrownLeadDraw: diff === 0 && maxLead > 0,
    lateGoalByUser,
    lateGoalByOpp,
  };
}

function evaluateDecisionOutcome(
  record: CoachDecisionRecord,
  subIn?: MatchPlayerPerformance,
): { outcome: DecisionOutcome; impactScore: number } {
  const c = record.consequences;
  let score = 0;

  if (c) {
    score += c.scoreDiffChange * 3.0;
    const netXg = c.xgForDelta - c.xgAgainstDelta;
    score += netXg * 2.5;
    if (Math.abs(c.possessionPctDelta) >= 4) {
      score += c.possessionPctDelta * 0.08;
    }
  }

  if (record.decision.type === 'substitution' && subIn) {
    score += subIn.goals * 2.2 + subIn.assists * 1.4;
    if (subIn.position === 'GOL' && subIn.saves >= 2) score += 1.2;
    if (subIn.redCards > 0) score -= 2.8;
    if (subIn.minutes >= 15 && subIn.rating >= 7.2) score += 0.8;
    if (subIn.minutes >= 15 && subIn.rating <= 5.6) score -= 0.9;
  }

  // Require real evidence before calling a decision worked/backfired
  const hasRealDelta =
    Boolean(c && (c.scoreDiffChange !== 0 || Math.abs(c.xgForDelta - c.xgAgainstDelta) >= 0.22)) ||
    Boolean(subIn && (subIn.goals > 0 || subIn.assists > 0 || subIn.redCards > 0));

  if (!hasRealDelta && Math.abs(score) < 1.0) {
    return { outcome: 'neutral', impactScore: Number(score.toFixed(2)) };
  }
  if (score >= 0.85) {
    return { outcome: 'worked', impactScore: Number(score.toFixed(2)) };
  }
  if (score <= -0.85) {
    return { outcome: 'backfired', impactScore: Number(score.toFixed(2)) };
  }
  return { outcome: 'neutral', impactScore: Number(score.toFixed(2)) };
}

function resolveClubFallback(clubId: string, name: string, shortName: string, stadiumName: string): Club {
  return {
    id: clubId,
    name,
    shortName,
    leagueId: 'br_a',
    country: 'Brasil',
    city: '',
    primaryColor: '#0F764A',
    secondaryColor: '#FFFFFF',
    stadiumName,
    stadiumCapacity: 25000,
    reputation: 65,
    transferBudget: 5_000_000,
    wageBudget: 300_000,
    balance: 2_000_000,
    sponsorWeekly: 100_000,
    tvRightsWeekly: 150_000,
    facilities: { training: 2, youth: 2, analytics: 2 },
    tactics: {
      formation: '4-3-3',
      mentality: 'equilibrada',
      defensiveLine: 'media',
      pressing: 'padrao',
      passingStyle: 'misto',
      tempo: 'padrao',
      width: 'equilibrada',
      starterIds: [],
      benchIds: [],
      slotRoles: {},
    },
  };
}

function classifyDebut(player: Player, userClub: Club, report: MatchReport): DebutKind | null {
  const hasPriorCareer = (player.careerHistory?.length ?? 0) > 0;
  const hasPriorProDebut =
    player.proDebutSeason !== undefined && player.proDebutSeason < report.season;

  const recentMilestone = player.careerMilestones?.some(
    (m) =>
      m.kind === 'estreia_pro' &&
      !m.id.startsWith('ms_tr_') &&
      m.season === report.season &&
      (m.round === undefined || Math.abs(m.round - report.round) <= 1),
  );
  if (recentMilestone && player.seasonStats.matches <= 2 && !hasPriorProDebut) {
    return hasPriorCareer ? 'club' : 'pro';
  }

  const recentTransfer = player.transferHistory?.some(
    (t) =>
      t.toClubId === userClub.id &&
      t.type !== 'promocao' &&
      t.fromClubId !== userClub.id &&
      t.season === report.season &&
      t.round >= Math.max(1, report.round - 2),
  );
  if (recentTransfer && player.seasonStats.matches <= 2) {
    return 'club';
  }

  return null;
}

export function buildPostMatchContext(
  report: MatchReport,
  state: GameState,
): PostMatchNarrativeContext {
  const userClubId = state.userClubId;
  const isUserHome = report.homeClubId === userClubId;
  const isUserAway = report.awayClubId === userClubId;
  const userSide: 'home' | 'away' = isUserAway ? 'away' : 'home';
  const oppSide: 'home' | 'away' = userSide === 'home' ? 'away' : 'home';

  const userClub =
    state.clubs?.[isUserHome || isUserAway ? userClubId : report.homeClubId] ||
    resolveClubFallback(
      userSide === 'home' ? report.homeClubId : report.awayClubId,
      userSide === 'home' ? report.homeClubName : report.awayClubName,
      userSide === 'home' ? report.homeShortName : report.awayShortName,
      report.stadiumName || 'Estádio',
    );
  const oppClub =
    state.clubs?.[userSide === 'home' ? report.awayClubId : report.homeClubId] ||
    resolveClubFallback(
      oppSide === 'home' ? report.homeClubId : report.awayClubId,
      oppSide === 'home' ? report.homeClubName : report.awayClubName,
      oppSide === 'home' ? report.homeShortName : report.awayShortName,
      report.stadiumName || 'Estádio',
    );

  const myGoals = userSide === 'home' ? report.homeGoals : report.awayGoals;
  const oppGoals = oppSide === 'home' ? report.homeGoals : report.awayGoals;
  const goalDiff = myGoals - oppGoals;
  const totalGoals = myGoals + oppGoals;

  const myStats = safeTeamStats(report.teamStats?.[userSide], myGoals);
  const oppStats = safeTeamStats(report.teamStats?.[oppSide], oppGoals);

  const isKnockout = Boolean(report.isKnockout);
  const won = report.winnerClubId ? report.winnerClubId === userClub.id : myGoals > oppGoals;
  const drew = !isKnockout && myGoals === oppGoals;
  const lost = !won && !drew;
  const outcome: MatchOutcome = won ? 'win' : drew ? 'draw' : 'loss';
  const decidedOnPenalties = Boolean(report.penaltiesScore && myGoals === oppGoals);

  const stageLabel = report.stageName || `Rodada ${report.round}`;
  const stageLower = stageLabel.toLowerCase();
  const isFinal = isKnockout && stageLower.includes('final') && !stageLower.includes('semi') && !stageLower.includes('quart') && !stageLower.includes('oitav');
  const isSemifinal = isKnockout && stageLower.includes('semi');
  const competitionLabel = report.competitionName || 'Campeonato';
  const inCompText = inCompetition(competitionLabel);

  const baseSeed = Number.isFinite(report.seed)
    ? report.seed
    : deriveMatchSeed(report.fixtureId, report.season ?? 1, state.worldSeed ?? 2026);

  // Standings & rivalry
  const table = getLeagueStandingsTable(state, userClub);
  const rankIdx = table.findIndex((s) => s.clubId === userClub.id);
  const myRank = rankIdx >= 0 ? rankIdx + 1 : 1;
  const oppRankIdx = table.findIndex((s) => s.clubId === oppClub.id);
  const oppRank = oppRankIdx >= 0 ? oppRankIdx + 1 : 0;
  const leagueSize = table.length || Object.keys(state.standings?.[userClub.leagueId] || {}).length || 12;
  const isSameLeague = userClub.leagueId === oppClub.leagueId;
  const userStandingRow = rankIdx >= 0 ? table[rankIdx] : undefined;
  const streak = computeStreak(userStandingRow?.form);

  const leagueMeta = state.leagues?.find((l) => l.id === userClub.leagueId);
  const relegationSpots = leagueMeta?.relegationSpots ?? 4;
  const inTitleZone = !isKnockout && myRank <= 2;
  const inTopFour = !isKnockout && myRank <= 4;
  const inRelegationZone = !isKnockout && leagueSize >= 8 && myRank > leagueSize - relegationSpots;

  const storedRivalry = state.negotiations?.clubRelations?.[oppClub.id]?.rivalryLevel;
  const rivalrySnapshot = getClubRivalrySnapshot(state, userClub.id, oppClub.id);
  const rivalryLevel = Math.max(
    storedRivalry ?? getClubRivalryLevel(userClub, oppClub),
    rivalrySnapshot.level,
  );
  const isDerby = rivalryLevel >= 2;
  const rivalryIntensity = rivalrySnapshot.intensity;
  const rivalryRecordSummary = rivalrySnapshot.recordSummary;
  const historicalContextNote =
    getClubHistoricalSummary(state, userClub.id) ||
    getClubHistoricalSummary(state, oppClub.id);

  const expectationTier = computeExpectationTier(
    userClub,
    oppClub,
    state,
    userSide,
    myRank,
    oppRank,
    isSameLeague,
  );
  const isUpsetWin = won && (expectationTier === 'azarao' || expectationTier === 'grande_azarao');
  const isShockLoss = lost && (expectationTier === 'claro_favorito' || (expectationTier === 'favorito' && goalDiff <= -2));
  const isExpectedWin = won && (expectationTier === 'claro_favorito' || expectationTier === 'favorito');
  const isExpectedLoss = lost && (expectationTier === 'azarao' || expectationTier === 'grande_azarao');

  // Objectives & financial health
  const activeObjectives = (state.governance?.objectives || []).filter((o) => o.season === (report.season ?? state.season));
  const leagueObjective = activeObjectives.find((o) => o.metricKey === 'league_position');
  const financialObjective = activeObjectives.find((o) => o.metricKey === 'club_balance');
  const presidentObjectives = state.clubPresident?.currentObjectives;
  const balance = userClub.balance ?? 0;
  const weeklyWageRef = Math.max(100_000, userClub.wageBudget ?? 200_000);
  const balanceHealth: BalanceHealth =
    balance < 0 ? 'critica' : balance < weeklyWageRef * 4 ? 'apertada' : balance < weeklyWageRef * 20 ? 'estavel' : 'confortavel';

  // Statistical profile
  const xgDiff = Number((myStats.xg - oppStats.xg).toFixed(2));
  const shotsDiff = myStats.shots - oppStats.shots;
  const totalShots = myStats.shots + oppStats.shots;
  const totalXg = Number((myStats.xg + oppStats.xg).toFixed(2));

  const dominantByStats = xgDiff >= 0.45 && shotsDiff >= 3;
  const slightEdgeByStats = !dominantByStats && (xgDiff >= 0.28 || (shotsDiff >= 4 && xgDiff >= 0.1));
  const outplayedByStats = xgDiff <= -0.45 && shotsDiff <= -3;
  const slightOutplayedByStats = !outplayedByStats && (xgDiff <= -0.28 || (shotsDiff <= -4 && xgDiff <= -0.1));

  const highScoring = totalGoals >= 4;
  const blowoutWin = won && goalDiff >= 3;
  const heavyLoss = lost && goalDiff <= -3;
  const lowActionDraw = drew && totalGoals <= 1 && totalShots <= 15 && totalXg <= 1.85;
  const openThrillingDraw = drew && (totalGoals >= 4 || totalShots >= 24 || totalXg >= 3.2);
  const userCleanSheet = oppGoals === 0;
  const userFailedToScore = myGoals === 0;
  const clinicalWin = won && myGoals >= Math.max(2, Math.ceil(myStats.xg + 0.85)) && myStats.shotsOnTarget > 0;
  const wastefulLoss = lost && (dominantByStats || myStats.bigChancesMissed >= 2 || (xgDiff >= 0.3 && userFailedToScore));
  const wastefulDraw = drew && (dominantByStats || myStats.bigChancesMissed >= 2);
  const defensiveCollapse = oppStats.xg >= 2.1 || oppGoals >= 3;
  const poorBallRetention = myStats.passesAttempted >= 150 && myStats.passAccuracyPct < 74;
  const strongBallRetention = myStats.passesAttempted >= 250 && myStats.passAccuracyPct >= 86;
  const counterAttackDangerOpp = oppStats.counterAttacks >= 4;
  const counterAttackDangerUser = myStats.counterAttacks >= 4;

  // Events & controversies (legacy-safe!)
  const events: MatchEvent[] = Array.isArray(report.events) ? report.events : [];
  const controversies = Array.isArray(report.controversies) ? report.controversies : [];
  const controversy = controversies[0];
  const controversyHurtUser = Boolean(controversy && controversy.affectedTeam === userSide);
  const controversyHelpedUser = Boolean(controversy && controversy.benefitedTeam === userSide);

  const progression = analyzeScoreProgression(events, userSide);
  const missedPenaltyByUser = events.find((e) => e.type === 'penalty_missed' && e.team === userSide);
  const missedPenaltyByOpp = events.find((e) => e.type === 'penalty_missed' && e.team === oppSide);
  const disallowedGoalUser = events.find((e) => e.type === 'goal_disallowed' && e.team === userSide);
  const disallowedGoalOpp = events.find((e) => e.type === 'goal_disallowed' && e.team === oppSide);
  const redCardUserEvents = events.filter((e) => e.type === 'red_card' && e.team === userSide);
  const redCardOppEvents = events.filter((e) => e.type === 'red_card' && e.team === oppSide);
  const injuryUserEvents = events.filter((e) => e.type === 'injury' && e.team === userSide);

  // Players
  const reportPlayersMap = report.players || {};
  const allPlayers = Object.values(reportPlayersMap).sort((a, b) => b.rating - a.rating);
  const userPlayers = allPlayers.filter((p) => p.team === userSide);
  const oppPlayers = allPlayers.filter((p) => p.team === oppSide);

  const mvp = allPlayers[0];
  const bestUserPlayer = userPlayers[0];
  const worstUserPlayer = userPlayers.filter((p) => p.minutes >= 45).slice(-1)[0];
  const scorerUsers = userPlayers
    .filter((p) => p.goals > 0)
    .sort((a, b) => b.goals - a.goals || b.rating - a.rating);
  const assistUsers = userPlayers
    .filter((p) => p.assists > 0)
    .sort((a, b) => b.assists - a.assists || b.keyPasses - a.keyPasses);

  const superSubHero = userPlayers.find(
    (p) => !p.started && (p.goals > 0 || p.assists > 0) && p.minutes <= 45,
  );
  const gkUser = userPlayers.find((p) => p.position === 'GOL');
  const gkHero =
    gkUser && (gkUser.saves >= 4 || (gkUser.saves >= 3 && (gkUser.cleanSheet || outplayedByStats || slightOutplayedByStats)))
      ? gkUser
      : undefined;
  const defensiveAnchor = userPlayers
    .filter((p) => ['ZAG', 'LD', 'LE', 'VOL'].includes(p.position) && p.minutes >= 60)
    .sort((a, b) => b.tackles + b.interceptions - (a.tackles + a.interceptions) || b.rating - a.rating)
    .find((p) => p.tackles + p.interceptions >= 5 && p.rating >= 6.8);

  const redCardUsers = userPlayers.filter((p) => p.redCards > 0);
  const subFrictionUsers = userPlayers.filter((p) => p.subbedEarlyFriction);
  const individualFailureUsers = userPlayers
    .filter((p) => p.minutes >= 40 && (p.rating <= 5.7 || (p.position === 'GOL' && p.goalsConceded >= 3 && p.saves <= 1)))
    .sort((a, b) => a.rating - b.rating);

  const captainId = state.behaviorSystem?.dressingRooms?.[userClub.id]?.captainId;
  const captainPerf = captainId ? userPlayers.find((p) => p.playerId === captainId) : undefined;

  const debutUsers: Array<{ perf: MatchPlayerPerformance; player: Player; debutKind: DebutKind }> = [];
  const departingUsers: Array<{ perf: MatchPlayerPerformance; player: Player }> = [];
  let personalLifeUser: PostMatchNarrativeContext['personalLifeUser'];

  for (const perf of userPlayers) {
    const player = state.players?.[perf.playerId];
    if (!player) continue;
    const debutKind = classifyDebut(player, userClub, report);
    if (debutKind) {
      debutUsers.push({ perf, player, debutKind });
    }
    if (player.transferRequested || player.isTransferListed) {
      departingUsers.push({ perf, player });
    }
    const effect = player.behavior?.personalLife?.activeEffect;
    if (!personalLifeUser && effect && effect.kind === 'nascimento_filho') {
      const privacy = effect.privacy ?? 'clube';
      const isPublicSafe = privacy === 'publico' || privacy === 'imprensa';
      if (isPublicSafe) {
        personalLifeUser = {
          perf,
          player,
          kind: effect.kind,
          isPublicSafe,
        };
      }
    }
  }

  // Coach decisions from report.coachMemory (uses matchPresentationHelper for titles!)
  const presentedById = new Map(
    extractPresentedCoachDecisions(report, { includeNoAction: false }).map((d) => [d.id, d]),
  );
  const userCoachMem = report.coachMemory?.[userSide];
  const rawCoachRecords = Array.isArray(userCoachMem?.records) ? userCoachMem.records : [];
  const coachDecisions: AnalyzedCoachDecision[] = [];
  const rejectedDecisions: CoachDecisionRecord[] = [];

  for (const rec of rawCoachRecords) {
    if (rec.decision.type === 'no_action') continue;
    if (!rec.executed) {
      if (rec.validationStatus === 'rejected') rejectedDecisions.push(rec);
      continue;
    }
    const presented = presentedById.get(rec.recordId);
    const isSub = rec.decision.type === 'substitution';
    const subIn = isSub && rec.decision.type === 'substitution' ? reportPlayersMap[rec.decision.inPlayerId] : undefined;
    const subOut = isSub && rec.decision.type === 'substitution' ? reportPlayersMap[rec.decision.outPlayerId] : undefined;
    const { outcome: decOutcome, impactScore } = evaluateDecisionOutcome(rec, subIn);
    coachDecisions.push({
      record: rec,
      title: presented?.title || rec.decision.reason,
      typeLabel: presented?.typeLabel || 'Ajuste',
      outcome: decOutcome,
      impactScore,
      isSubstitution: isSub,
      subInPlayer: subIn,
      subOutPlayer: subOut,
      subInScoredOrAssisted: Boolean(subIn && (subIn.goals > 0 || subIn.assists > 0)),
      subInSavedKey: Boolean(subIn && subIn.position === 'GOL' && subIn.saves >= 2),
      subInSentOff: Boolean(subIn && subIn.redCards > 0),
    });
  }

  const workedDecisions = coachDecisions
    .filter((d) => d.outcome === 'worked')
    .sort((a, b) => b.impactScore - a.impactScore);
  const backfiredDecisions = coachDecisions
    .filter((d) => d.outcome === 'backfired')
    .sort((a, b) => a.impactScore - b.impactScore);
  const decisiveSubHero = workedDecisions.find((d) => d.isSubstitution && d.subInScoredOrAssisted);

  // Spatial & fitness (legacy-safe!)
  const hasSpatial = Boolean(report.spatial && report.spatial.corridorUsage && report.spatial.zoneTime);
  let dominantCorridorLabel: string | undefined;
  let dominantCorridorPct: number | undefined;
  let myOffensiveZonePct: number | undefined;
  let oppOffensiveZonePct: number | undefined;

  if (hasSpatial) {
    const myCorr = report.spatial.corridorUsage[userSide];
    if (myCorr) {
      if (myCorr.left >= myCorr.center && myCorr.left >= myCorr.right) {
        dominantCorridorLabel = 'corredor esquerdo';
        dominantCorridorPct = myCorr.left;
      } else if (myCorr.right >= myCorr.center) {
        dominantCorridorLabel = 'corredor direito';
        dominantCorridorPct = myCorr.right;
      } else {
        dominantCorridorLabel = 'faixa central';
        dominantCorridorPct = myCorr.center;
      }
    }
    myOffensiveZonePct = userSide === 'home' ? report.spatial.zoneTime.homeAtk : report.spatial.zoneTime.homeDef;
    oppOffensiveZonePct = userSide === 'home' ? report.spatial.zoneTime.homeDef : report.spatial.zoneTime.homeAtk;
  }

  const momentumPattern = classifyMomentum(report.spatial?.momentum, userSide);
  const starters = userPlayers.filter((p) => p.started);
  const exhaustedStarters = starters.filter((p) => p.endFitness <= 72);
  const lowFitnessCount = exhaustedStarters.length;
  const avgEndFitness =
    starters.length > 0
      ? Math.round(starters.reduce((s, p) => s + p.endFitness, 0) / starters.length)
      : 80;

  // Institutional & personal voices
  const rawCoach: ClubStaffCoach = state.owner?.coach || {
    name: 'Treinador',
    style: 'Equilibrado',
    rating: 74,
    preferredFormation: report[userSide === 'home' ? 'homeFormation' : 'awayFormation'] || '4-3-3',
    weeklyWage: 30_000,
  };
  const normalizedCoach = ensureCoachPersonalityTraits(rawCoach);
  const coachTraits = normalizedCoach.personalityTraits!;
  const coachTrust = normalizedCoach.trust ?? 70;
  const coachUnderPressure =
    coachTrust <= 48 || streak.lossStreak >= 3 || (streak.winlessStreak >= 4 && !won);

  const staffList = Array.isArray(state.owner?.staff) ? state.owner.staff : [];
  const assistantStaff = staffList.find(
    (s) => s.role.toLowerCase().includes('auxiliar') || s.role.toLowerCase().includes('analista'),
  );
  const assistantName = assistantStaff?.name || 'Rodrigo Bastos';
  const assistantRole = assistantStaff?.role || 'Auxiliar Técnico';

  const canonicalDirector = state.governance?.orgChart?.find(
    (m) => m.roleId === 'sporting_director' && m.active,
  );
  const directorName = canonicalDirector?.name || state.owner?.sportingDirector?.name || 'Diretor de Futebol';
  const directorRole = canonicalDirector?.roleLabel || 'Diretor de Futebol';
  const directorSpecialty = canonicalDirector?.specialty || state.owner?.sportingDirector?.specialty || 'Gestão Esportiva';

  const fanNpc = state.town?.npcs?.find((n) => n.id === 'npc_fans');
  const fanLeaderName = fanNpc?.name || 'Torcida Organizada';
  const fanApproval = fanNpc?.approval ?? 68;
  const fanExpectationsHigh =
    expectationTier === 'claro_favorito' ||
    inTitleZone ||
    inTopFour ||
    isDerby ||
    isKnockout ||
    userClub.reputation >= 80;

  return {
    report,
    state,
    baseSeed,
    userSide,
    oppSide,
    isUserHome,
    userClub,
    oppClub,
    myGoals,
    oppGoals,
    goalDiff,
    totalGoals,
    myStats,
    oppStats,
    outcome,
    won,
    drew,
    lost,
    decidedOnPenalties,
    isKnockout,
    isFinal,
    isSemifinal,
    stageLabel,
    competitionLabel,
    inCompText,
    rivalryLevel,
    isDerby,
    rivalryIntensity,
    rivalryRecordSummary,
    historicalContextNote,
    expectationTier,
    isUpsetWin,
    isShockLoss,
    isExpectedWin,
    isExpectedLoss,
    myRank,
    oppRank,
    leagueSize,
    inTitleZone,
    inTopFour,
    inRelegationZone,
    streak,
    leagueObjective,
    financialObjective,
    presidentLeagueTarget: presidentObjectives?.leagueTarget,
    presidentCupTarget: presidentObjectives?.cupTarget,
    presidentAmbition: state.clubPresident?.personality?.sportingAmbition,
    balanceHealth,
    xgDiff,
    shotsDiff,
    totalShots,
    totalXg,
    dominantByStats,
    slightEdgeByStats,
    outplayedByStats,
    slightOutplayedByStats,
    highScoring,
    blowoutWin,
    heavyLoss,
    lowActionDraw,
    openThrillingDraw,
    userCleanSheet,
    userFailedToScore,
    clinicalWin,
    wastefulLoss,
    wastefulDraw,
    defensiveCollapse,
    poorBallRetention,
    strongBallRetention,
    counterAttackDangerOpp,
    counterAttackDangerUser,
    events,
    controversy,
    controversyHurtUser,
    controversyHelpedUser,
    lateGoalByUser: progression.lateGoalByUser,
    lateGoalByOpp: progression.lateGoalByOpp,
    isComebackWin: progression.isComebackWin,
    isThrownLeadLoss: progression.isThrownLeadLoss,
    isThrownLeadDraw: progression.isThrownLeadDraw,
    missedPenaltyByUser,
    missedPenaltyByOpp,
    disallowedGoalUser,
    disallowedGoalOpp,
    redCardUserEvents,
    redCardOppEvents,
    injuryUserEvents,
    coachDecisions,
    workedDecisions,
    backfiredDecisions,
    rejectedDecisions,
    decisiveSubHero,
    hasSpatial,
    dominantCorridorLabel,
    dominantCorridorPct,
    myOffensiveZonePct,
    oppOffensiveZonePct,
    momentumPattern,
    lowFitnessCount,
    avgEndFitness,
    exhaustedStarters,
    coach: normalizedCoach,
    coachName: normalizedCoach.name,
    coachTraits,
    coachTrust,
    coachUnderPressure,
    assistantName,
    assistantRole,
    directorName,
    directorRole,
    directorSpecialty,
    fanLeaderName,
    fanApproval,
    fanExpectationsHigh,
    userPlayers,
    oppPlayers,
    mvp,
    bestUserPlayer,
    worstUserPlayer,
    scorerUsers,
    assistUsers,
    superSubHero,
    gkHero,
    defensiveAnchor,
    redCardUsers,
    subFrictionUsers,
    individualFailureUsers,
    debutUsers,
    departingUsers,
    captainPerf,
    personalLifeUser,
  };
}
