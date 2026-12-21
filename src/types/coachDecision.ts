import type { CharacterPersonalityProfile } from '../ai/types';
import type {
  ClubStaffCoach,
  CoachCompetencies,
  CoachPersonalityTraits,
  DefensiveLine,
  FormationKey,
  InjuryFamily,
  InjurySeverity,
  Mentality,
  PassingStyle,
  PlayerRole,
  PlayingProfile,
  Position,
  PressingStyle,
  TacticalMetrics,
  TacticsConfig,
  TempoStyle,
  WidthStyle,
} from './game';

export type { CoachCompetencies, CoachPersonalityTraits };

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
  personalityTraits?: CoachPersonalityTraits;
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

export type PreMatchMedicalRiskLevel =
  | 'baixo'
  | 'moderado'
  | 'elevado'
  | 'alto'
  | 'confirmado';

export type PreMatchMedicalRecommendation =
  | 'liberado'
  | 'observar'
  | 'restringir_carga'
  | 'preservar'
  | 'avaliacao_dm'
  | 'tratamento_dm';

export type PreMatchMedicalConfidence = 'baixa' | 'media' | 'alta';

/**
 * Frozen, read-only return-to-play projection for clinically cleared players
 * undergoing progressive post-injury reconditioning (Etapa 7.5).
 */
export interface PreMatchReturnToPlayAdvisory {
  readonly phase:
    | 'recondicionamento_inicial'
    | 'recondicionamento_progressivo'
    | 'liberado_progressivo';
  readonly sportClearance:
    | 'recondicionamento'
    | 'liberado_minutos_restritos'
    | 'liberado_gradual';
  readonly recommendedMaxMinutes: number;
  readonly reconditioningProgress: number;
  readonly cautionLevel: 'baixa' | 'moderada' | 'alta';
  readonly injuryFamily: InjuryFamily;
}

/**
 * Frozen, read-only summary of a player's pre-match medical & coach intelligence reports.
 * Never recalculated inside match checkpoints and never consumes match or coach RNG.
 */
export interface PreMatchMedicalAdvisory {
  readonly medicalRiskLevel: PreMatchMedicalRiskLevel;
  readonly medicalRecommendation: PreMatchMedicalRecommendation;
  readonly medicalConfidence: PreMatchMedicalConfidence;
  readonly coachRiskLevel: PreMatchMedicalRiskLevel;
  readonly coachRecommendation: PreMatchMedicalRecommendation;
  readonly coachConfidence: PreMatchMedicalConfidence;
  readonly confirmedMildInjurySeverity?: 'discomfort' | 'monitoring';
  readonly returnToPlay?: PreMatchReturnToPlayAdvisory;
  readonly advisoryOnly: true;
}

export interface CoachPlayerSnapshot {
  playerId: string;
  name: string;
  naturalPosition: Position;
  secondaryPositions: Position[];
  positionFamiliarity?: Partial<Record<Position, number>>;
  playingProfile?: PlayingProfile;
  matchPosition: Position;
  assignedRole: PlayerRole;
  positionalCompatibility: number; // 0..1 fit factor for matchPosition
  slotIndex: number | null;
  status: CoachPlayerPitchStatus;
  onPitch: boolean;
  started: boolean;
  sentOff: boolean;
  injured: boolean;
  injuryFamily?: InjuryFamily;
  injurySeverity?: InjurySeverity;
  incapacitated?: boolean;
  enteredMinute: number;
  exitedMinute: number | null;
  minutesPlayed: number;
  fitness: number;
  overall: number;
  availableForSubstitution: boolean;
  livePerformanceScore: number;
  preMatchMedicalAdvisory?: PreMatchMedicalAdvisory;
  stats: CoachPlayerAccumulatedStats;
}

export interface CoachTeamMomentaryStats {
  possessionPct: number;
  possessionUnits?: number;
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
  effectiveTactics?: TacticalMetrics;
  /** Runtime team cohesion factor (0.90..1.00) after structural/individual changes. */
  formationCohesionFactor?: number;
  /** Mean assimilation percentage (0..100) of tactical instructions toward intended tactics. */
  tacticalAssimilationPct?: number;
  substitutionsUsed: number;
  substitutionsRemaining: number;
  subWindowsUsed?: number;
  subWindowsRemaining?: number;
  activePlayerCount: number;
  averageFitness: number;
  momentaryStats: CoachTeamMomentaryStats;
  players: CoachPlayerSnapshot[];
}

export interface OpponentObservedSignals {
  dominantAttackCorridor: 'left' | 'center' | 'right' | 'balanced';
  perceivedWidth: WidthStyle;
  perceivedPressing: PressingStyle;
  perceivedTempo: TempoStyle;
  perceivedMentality: Mentality;
  xgEstimate: number;
  shotsObserved: number;
  shotsOnTargetObserved: number;
  possessionPctObserved: number;
  counterAttacksObserved: number;
  dangerousPlayerIds: string[];
  activePlayerCount: number;
  formationObserved: FormationKey;
}

export interface CoachPerceivedPlayer {
  playerId: string;
  name: string;
  perceivedFitness: number;
  perceivedFormScore: number;
  perceivedFormDelta: number;
  perceivedInjuryAlert?: {
    family: InjuryFamily;
    severity: InjurySeverity;
  };
  positionalCompatibility: number;
  matchPosition: Position;
  assignedRole: PlayerRole;
  slotIndex: number;
  yellowCards: number;
  goals: number;
  assists: number;
  shots: number;
  passesAttempted: number;
  duelsWon: number;
  duelsLost: number;
  foulsCommitted: number;
  overall: number;
  naturalPosition: Position;
  secondaryPositions: Position[];
  positionFamiliarity?: Partial<Record<Position, number>>;
  playingProfile?: PlayingProfile;
  injured: boolean;
  incapacitated?: boolean;
  minutesPlayed?: number;
  preMatchMedicalAdvisory?: PreMatchMedicalAdvisory;
}

export type CoachEvaluationTrigger = 'scheduled' | 'post_goal';

export interface CoachPerceivedObservation {
  evaluationId: string;
  trigger?: CoachEvaluationTrigger;
  minutesSincePreviousEvaluation?: number;
  recentGoalsForDelta?: number;
  recentGoalsAgainstDelta?: number;
  minute: number;
  scoreDiff: number;
  isKnockout: boolean;
  formation: FormationKey;
  intendedTactics: TacticsConfig;
  perceivedEffectiveTactics: TacticalMetrics | null;
  perceivedAvgFitness: number;
  perceivedPossessionPct: number;
  perceivedIntervalPossessionPct: number | null;
  perceivedXgFor: number;
  perceivedXgAgainst: number;
  perceivedXgForDelta: number;
  perceivedXgAgainstDelta: number;
  perceivedShotsFor: number;
  perceivedShotsAgainst: number;
  perceivedShotsForDelta: number;
  perceivedShotsAgainstDelta: number;
  perceivedPassAccuracyPct: number;
  perceivedTacklesDelta: number;
  perceivedInterceptionsDelta: number;
  opponentSignals: OpponentObservedSignals;
  onPitchPlayers: CoachPerceivedPlayer[];
  benchPlayers: CoachPlayerSnapshot[];
  substitutionsUsed: number;
  substitutionsRemaining: number;
  subWindowsUsed: number;
  subWindowsRemaining: number;
  activePlayerCount: number;
  opponentActiveCount: number;
  perceptionAccuracy: number; // 0..1 effective fidelity used
  missedSignalCount: number;
  falsePositiveCount: number;
  tacticalTransitionInProgress: boolean;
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
  /** Change in cumulative possession percentage since the previous evaluation. */
  possessionPctDelta: number;
  /** Estimated possession share exclusively during the interval between consecutive evaluations. */
  intervalPossessionPct?: number | null;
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
  trigger?: CoachEvaluationTrigger;
  fixtureId: string;
  season: number;
  minute: number;
  isKnockout: boolean;
  ownSide: 'home' | 'away';
  scoreDiff: number;
  ownTeam: CoachTeamSnapshot;
  opponentTeam: CoachTeamSnapshot;
  opponentObserved?: OpponentObservedSignals;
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
      /** Optional tactical formation resulting from an atomic reorganizing substitution. */
      newFormation?: FormationKey;
      /** Optional post-substitution slot distribution covering all active players atomically. */
      slotAssignments?: Array<{
        slotIndex: number;
        playerId: string;
        role?: PlayerRole;
      }>;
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

export type CoachDiagnosticType =
  | 'fatigue'
  | 'individual_underperformance'
  | 'defensive_pressure'
  | 'low_chance_creation'
  | 'attacking_inefficiency'
  | 'midfield_control'
  | 'disciplinary_risk'
  | 'game_state';

export interface CoachDiagnostic {
  type: CoachDiagnosticType;
  severity: number; // 0..100
  confidence: number; // 0..1
  evidence: string[];
  affectedPlayerId?: string;
}

export interface CoachMatchAnalysis {
  evaluationId: string;
  minute: number;
  diagnostics: CoachDiagnostic[];
  primaryConcern?: CoachDiagnosticType;
  summary: string;
}

export interface CoachDecisionEntropy {
  perceptionRolls: readonly number[];
  falsePositiveRolls: readonly number[];
  judgmentRolls: readonly number[];
}

export type CoachValidationStatus = 'not_validated' | 'accepted' | 'rejected';

export interface CoachDecisionRecord {
  recordId: string;
  evaluationId: string;
  trigger?: CoachEvaluationTrigger;
  minute: number;
  side: 'home' | 'away';
  coachId: string;
  coachName: string;
  observation: CoachDecisionObservation;
  analysis?: CoachMatchAnalysis;
  decision: CoachDecision;
  rationale: string;
  confidence: number; // 0..1
  /**
   * Validation status of the decision proposal.
   * In Phase 3C (perception & judgment only), proposals are always recorded as `'not_validated'`.
   */
  validationStatus?: CoachValidationStatus;
  /**
   * Indicates whether the match engine accepted the proposal.
   * Always `false` while `validationStatus === 'not_validated'` (Phase 3C).
   */
  accepted: boolean;
  rejectionReason?: string;
  /**
   * Indicates whether the match engine executed the proposal on match state.
   * Always `false` in Phase 3C; execution belongs to Phase 3D.
   */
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
