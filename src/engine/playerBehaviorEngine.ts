/**
 * Facade module preserving the complete public API of the player behavioral system.
 * Implementations are organized by cohesive domain modules with zero circular dependencies.
 */
export { isPlayerUnavailableBehaviorally } from './playerEligibility';

export {
  BEHAVIOR_SYSTEM_VERSION,
  computeDressingRoomAtmosphere,
  computeMatchBehavioralModifiers,
  computePersonalLifeContractModifiers,
  countUrgentBehavioralAlerts,
  deriveCoachRelationStatus,
  derivePlayerSituationTag,
  deriveSquadStandingLabel,
  ensurePlayerBehaviorProfile,
  getBehavioralRenewalModifiers,
  getPlayerBehavioralOverview,
  initializeBehavioralSystem,
  migrateBehavioralSystemState,
  onPlayerJoinedUserClub,
  recordPlayerMemory,
  type MatchBehavioralModifiers,
  type PersonalLifeContractModifiers,
} from './playerBehaviorCore';

export {
  applyPersonalLifeEvent,
  evaluatePersonalDisclosureReadiness,
  type PersonalDisclosureReadiness,
} from './playerPersonalLifeEngine';

export {
  createPersonalLeaveRequest,
  getPlayerUnavailabilityReason,
  isLeaveDepartmentAvailable,
  isPlayerAbsentFromTrainingByLeave,
  isPlayerOnApprovedLeave,
  isPlayerOnLeaveRequestCooldown,
  isPlayerUnavailableForMatchByLeave,
  PERSONAL_LEAVE_LABELS,
  processAutonomousDepartmentLeaveRequests,
  resolvePersonalLeaveRequest,
  resolvePersonalLeaveRouting,
  roundsElapsedAcrossSeasons,
  SPONTANEOUS_LEAVE_COOLDOWN_ROUNDS,
} from './playerPersonalLeaveEngine';

export {
  advanceChainedDialogueTurn,
  startChainedDialogue,
} from './playerDialogueEngine';

export {
  advanceBehavioralRound,
  advanceBehavioralSeason,
} from './playerBehaviorCycleEngine';

export {
  applyValidatedPlayerAIProposal,
  type PlayerAIProposalExecutionResult,
} from './playerAIProposalEngine';
