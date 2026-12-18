import type { CharacterPersonalityProfile } from '../ai/types';
import type {
  ClubStaffCoach,
  CoachCompetencies,
  DefensiveLine,
  FormationKey,
  Mentality,
  PassingStyle,
  PlayerRole,
  Position,
  PressingStyle,
  TacticsConfig,
  TempoStyle,
  WidthStyle,
} from './game';

export type { CoachCompetencies };

export type DeepReadonly<T> = T extends (...args: unknown[]) => unknown
  ? T
  : T extends readonly (infer U)[]
    ? readonly DeepReadonly<U>[]
    : T extends object
      ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
      : T;

export type ReadonlyCoachMatchSnapshot = DeepReadonly<CoachMatchSnapshot>;

export interface CoachMatchProfile {
  coachId: string;
  name: string;
  clubId: string;
  side: 'home' | 'away';
  style: ClubStaffCoach['style'];
  rating: number;
  preferredFormation: FormationKey;
  competencies: CoachCompetencies;
  personality: CharacterPersonalityProfile;
  isInterim: boolean;
  isUserClub: boolean;
}

export interface CoachPlayerAccumulatedStats {
  goals: number;
  assists: number;
  xg: number;
  xa: number;
  shots: number;
  shotsOnTarget: number;
  keyPasses: number;
  passesAttempted: number;
  passesCompleted: number;
  passAccuracyPct: number;
  tackles: number;
  interceptions: number;
  duelsWon: number;
  duelsLost: number;
  foulsCommitted: number;
  saves: number;
  goalsConceded: number;
  yellowCards: number;
  redCards: number;
  offensiveActions: number;
  defensiveActions: number;
}

export type CoachPlayerPitchStatus = 'on_pitch' | 'bench' | 'subbed_off' | 'sent_off';

export interface CoachPlayerSnapshot {
  playerId: string;
  name: string;
  naturalPosition: Position;
  secondaryPositions: Position[];
  matchPosition: Position;
  assignedRole: PlayerRole;
  positionalCompatibility: number; // 0..1 fit factor for matchPosition
  slotIndex: number | null;
  status: CoachPlayerPitchStatus;
  onPitch: boolean;
  started: boolean;
  sentOff: boolean;
  injured: boolean;
  enteredMinute: number;
  exitedMinute: number | null;
  minutesPlayed: number;
  fitness: number;
  overall: number;
  availableForSubstitution: boolean;
  livePerformanceScore: number;
  stats: CoachPlayerAccumulatedStats;
}

export interface CoachTeamMomentaryStats {
  possessionPct: number;
  shots: number;
  shotsOnTarget: number;
  shotsOffTarget: number;
  bigChances: number;
  bigChancesMissed: number;
  xg: number;
  passesAttempted: number;
  passesCompleted: number;
  passAccuracyPct: number;
  tackles: number;
  interceptions: number;
  corners: number;
  fouls: number;
  yellowCards: number;
  redCards: number;
  saves: number;
  counterAttacks: number;
  setPieces: number;
}

export interface CoachTeamSnapshot {
  clubId: string;
  side: 'home' | 'away';
  score: number;
  formation: FormationKey;
  tactics: TacticsConfig;
  substitutionsUsed: number;
  substitutionsRemaining: number;
  activePlayerCount: number;
  averageFitness: number;
  momentaryStats: CoachTeamMomentaryStats;
  players: CoachPlayerSnapshot[];
}

export interface CoachPerformanceDelta {
  previousEvaluationMinute: number;
  minutesElapsed: number;
  scoreDiffDelta: number;
  goalsForDelta: number;
  goalsAgainstDelta: number;
  xgForDelta: number;
  xgAgainstDelta: number;
  shotsForDelta: number;
  shotsOnTargetForDelta: number;
  shotsAgainstDelta: number;
  possessionPctDelta: number;
  passAccuracyPctDelta: number;
  tacklesDelta: number;
  interceptionsDelta: number;
  averageFitnessDelta: number;
  playerFitnessDeltas: Record<string, number>;
  playerPerformanceDeltas: Record<string, number>;
}

export interface CoachMatchSnapshot {
  evaluationId: string;
  evaluationIndex: number;
  fixtureId: string;
  season: number;
  minute: number;
  isKnockout: boolean;
  ownSide: 'home' | 'away';
  scoreDiff: number;
  ownTeam: CoachTeamSnapshot;
  opponentTeam: CoachTeamSnapshot;
  deltaFromPrevious: CoachPerformanceDelta | null;
}

export interface CoachTacticalAdjustment {
  mentality?: Mentality;
  pressing?: PressingStyle;
  defensiveLine?: DefensiveLine;
  width?: WidthStyle;
  tempo?: TempoStyle;
  passingStyle?: PassingStyle;
}

export type CoachDecision =
  | {
      type: 'substitution';
      decisionId: string;
      outPlayerId: string;
      inPlayerId: string;
      targetSlotIndex?: number;
      targetPosition?: Position;
      targetRole?: PlayerRole;
      reason: string;
      confidence: number; // 0..1
    }
  | {
      type: 'tactical_adjustment';
      decisionId: string;
      changes: CoachTacticalAdjustment;
      reason: string;
      confidence: number; // 0..1
    }
  | {
      type: 'formation_change';
      decisionId: string;
      newFormation: FormationKey;
      slotAssignments?: Array<{
        slotIndex: number;
        playerId: string;
        role?: PlayerRole;
      }>;
      reason: string;
      confidence: number; // 0..1
    }
  | {
      type: 'role_or_position_adjustment';
      decisionId: string;
      playerId: string;
      slotIndex: number;
      newPosition?: Position;
      newRole?: PlayerRole;
      reason: string;
      confidence: number; // 0..1
    }
  | {
      type: 'no_action';
      decisionId: string;
      reason: string;
      confidence: number; // 0..1
    };

export interface CoachDecisionObservation {
  minute: number;
  scoreDiff: number;
  possessionPct: number;
  xgFor: number;
  xgAgainst: number;
  shotsFor: number;
  shotsAgainst: number;
  averageFitness: number;
  summary: string;
  signals: string[];
}

export interface CoachDecisionConsequence {
  observedAtMinute: number;
  minutesAfterDecision: number;
  scoreDiffChange: number;
  xgForDelta: number;
  xgAgainstDelta: number;
  possessionPctDelta: number;
  summary?: string;
}

export interface CoachDecisionRecord {
  recordId: string;
  evaluationId: string;
  minute: number;
  side: 'home' | 'away';
  coachId: string;
  coachName: string;
  observation: CoachDecisionObservation;
  decision: CoachDecision;
  rationale: string;
  confidence: number; // 0..1
  accepted: boolean;
  rejectionReason?: string;
  executed: boolean;
  consequences: CoachDecisionConsequence | null;
}

export interface CoachMatchMemory {
  fixtureId: string;
  season: number;
  side: 'home' | 'away';
  coachId: string;
  coachName: string;
  evaluationsCount: number;
  lastSnapshot: CoachMatchSnapshot | null;
  records: CoachDecisionRecord[];
}
