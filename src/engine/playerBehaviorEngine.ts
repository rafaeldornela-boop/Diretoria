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

export {
  computeIgnoredSituationOutcome,
  createInitiativeReferral,
  evaluateCoachTacticalSuggestion,
  evaluatePlayerInitiativesForRound,
  INITIATIVE_COOLDOWN_ROUNDS,
  isInitiativeOnCooldown,
  isPendingSituationStillValid,
  makeInitiativeCooldownKey,
  MAX_IGNORED_SITUATION_IDS,
  MAX_INITIATIVE_COOLDOWN_ENTRIES,
  MAX_INITIATIVE_REFERRALS,
  processPendingCoachReferrals,
  pruneInitiativeCooldowns,
  recordInitiativeCooldown,
  upsertInitiativeReferral,
} from './playerInitiativeEngine';

export {
  AGENT_OUTREACH_COOLDOWN_ROUNDS,
  computeIgnoredOutreachOutcome,
  deriveAgentProfile,
  evaluateAgentOutreachesForRound,
  hasActiveOfficialNegotiation,
  isAgentOutreachOnCooldown,
  isAgentOutreachStillValid,
  makeAgentOutreachCooldownKey,
  MAX_AGENT_OUTREACH_COOLDOWN_ENTRIES,
  MAX_IGNORED_OUTREACH_IDS,
  MAX_RETAINED_OUTREACHES,
  pruneAgentOutreachCooldowns,
  recordAgentOutreachCooldown,
  resolveSuggestedNegotiationAction,
  type AgentArchetypeId,
  type DerivedAgentProfile,
  type SuggestedNegotiationAction,
  type SuggestedNegotiationActionKind,
} from './agentRelationshipEngine';
