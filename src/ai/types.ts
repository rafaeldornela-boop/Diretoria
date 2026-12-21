import type {
  ClubEmployeeRole,
  FormationKey,
  Mentality,
  NewsOutlet,
  PersonalityArchetype,
  Position,
} from '../types/game';

/**
 * Supported official Google Gemini models for Diretoria AI infrastructure.
 * Deprecated models (gemini-1.5-*, gemini-2.0-*, gemini-pro) are intentionally excluded.
 */
export type GeminiModelId =
  | 'gemini-4-hydrogen'
  | 'gemini-3.5-flash-lite'
  | 'gemini-4-neon'
  | 'gemini-4-carbon'
  | 'gemini-4-argon';

export type GeminiThinkingLevel = 'low' | 'medium' | 'high';

export type AICharacterRole =
  | 'player'
  | 'coach'
  | 'sporting_director'
  | 'staff'
  | 'agent'
  | 'journalist'
  | 'owner';

export type AITaskKind =
  | 'character_dialogue'
  | 'president_dialogue'
  | 'player_dialogue'
  | 'staff_dialogue'
  | 'staff_meeting'
  | 'press_article'
  | 'press_interview_start'
  | 'press_interview_publish'
  | 'tactical_analysis'
  | 'press_interpretation'
  | 'market_advisory'
  | 'decision_support'
  | 'health_probe';

export type AISchemaKey =
  | 'character_dialogue'
  | 'president_dialogue'
  | 'player_dialogue'
  | 'staff_dialogue'
  | 'staff_meeting'
  | 'press_article'
  | 'press_interview_start'
  | 'press_interview_publish'
  | 'tactical_analysis'
  | 'press_interpretation'
  | 'market_advisory'
  | 'decision_support'
  | 'health_probe';

export interface CharacterReference {
  role: AICharacterRole;
  /** Entity ID in GameState (playerId, employeeId, agentId, 'coach', 'sporting_director', 'owner', or NewsOutlet name). */
  entityId: string;
}

/**
 * Normalized, read-only personality view derived from existing Diretoria entities.
 * Never mutates or replaces PlayerPersonality, ClubStaffCoach, PlayerAgent, etc.
 */
export interface CharacterPersonalityProfile {
  role: AICharacterRole;
  entityId: string;
  displayName: string;
  archetypeLabel: string;
  /** Qualitative behavioral cues ready for prompt injection without exposing raw internal formulas. */
  traits: Record<string, string | number>;
  communicationStyle: string;
  motivations: string[];
  sensitivities: string[];
  sourceArchetype?: PersonalityArchetype;
}

export type AIMemorySentiment = 'positivo' | 'neutro' | 'negativo';

export type AIMemoryCategory =
  | 'promessa'
  | 'conversa'
  | 'conflito'
  | 'relacionamento'
  | 'vida_pessoal'
  | 'mercado'
  | 'desempenho'
  | 'tatica'
  | 'imprensa'
  | 'decisao';

export interface CharacterMemoryRecord {
  id: string;
  characterRole: AICharacterRole;
  characterId: string;
  season: number;
  round: number;
  category: AIMemoryCategory;
  summary: string;
  sentiment: AIMemorySentiment;
  importance: number; // 1..10
  relatedEntityId?: string;
  relatedEntityName?: string;
  source: 'player_behavior' | 'conversation' | 'negotiation' | 'news' | 'ai_memory';
}

export interface CharacterMemorySnapshot {
  characterRole: AICharacterRole;
  characterId: string;
  characterName: string;
  records: CharacterMemoryRecord[];
  activePromises: Array<{
    description: string;
    status: 'ativa' | 'cumprida' | 'quebrada';
    deadlineLabel: string;
  }>;
  keyRelationships: Array<{
    entityName: string;
    relationType: string;
    qualityLabel: string;
    note?: string;
  }>;
}

export interface AIClubSituationContext {
  clubId: string;
  clubName: string;
  shortName: string;
  leagueName: string;
  leaguePosition: number | null;
  points: number | null;
  season: number;
  round: number;
  totalRounds: number;
  transferWindowSummary: string;
  isTransferWindowOpen: boolean;
  fanApproval: number;
  dressingRoomAtmosphere?: number;
  dressingRoomCohesion?: string;
  formation: FormationKey;
  mentality: Mentality;
}

export interface AICharacterContext {
  taskKind: AITaskKind;
  generatedAtSeason: number;
  generatedAtRound: number;
  character: {
    role: AICharacterRole;
    entityId: string;
    name: string;
    titleOrPosition: string;
    age?: number;
    nationality?: string;
    clubName: string;
    competencies: Record<string, string | number>;
    currentStatus: string;
    contractSummary?: string;
    recentFormSummary?: string;
    careerSummary?: string;
    employeeRole?: ClubEmployeeRole;
    outlet?: NewsOutlet;
    position?: Position;
  };
  personality: CharacterPersonalityProfile;
  clubSituation: AIClubSituationContext;
  memory: CharacterMemorySnapshot;
  recentEvents: string[];
  tacticalContext?: {
    formation: FormationKey;
    mentality: Mentality;
    defensiveLine: string;
    pressing: string;
    passing: string;
    tempo: string;
    width: string;
    lastMatchSummary?: string;
  };
  marketContext?: {
    transferWindowOpen: boolean;
    windowSummary: string;
    clubFinancialHealth?: string;
    clubRecruitmentPolicy?: string;
    pendingIncomingOffersCount: number;
    transferRequested?: boolean;
    isTransferListed?: boolean;
  };
}

/**
 * Explicit set of engine domains that AI is strictly forbidden from mutating directly.
 */
export type ForbiddenEngineMutationType =
  | 'match_result'
  | 'player_attributes'
  | 'contract_direct_edit'
  | 'finances_direct_edit'
  | 'standings_direct_edit'
  | 'transfer_direct_execute'
  | 'save_state_overwrite';

/**
 * Strictly advisory actions that AI can propose for future phases.
 * Even when approved by AIActionGateway, execution ALWAYS belongs to the existing game engine.
 */
export type AllowedAIAdvisoryActionType =
  | 'suggest_dialogue_followup'
  | 'propose_contextual_memory'
  | 'propose_tactical_adjustment'
  | 'propose_training_adjustment'
  | 'flag_scouting_target'
  | 'suggest_contract_discussion'
  | 'suggest_press_angle'
  | 'adjust_press_relationship'
  | 'propose_press_repercussion'
  | 'flag_press_followup'
  | 'register_editorial_correction'
  | 'adjust_coach_relationship'
  | 'adjust_staff_trust'
  | 'register_behavioral_promise'
  | 'adjust_peer_relation'
  | 'suggest_medical_return_plan';

export interface AIActionProposal {
  id?: string;
  type: string;
  targetEntityId?: string;
  rationale: string;
  payload?: Record<string, unknown>;
}

export interface AIActionEvaluation {
  proposal: AIActionProposal;
  approved: boolean;
  reason: string;
  requiresEngineExecution: boolean;
  blockedAsForbiddenMutation?: boolean;
}

export interface AIActionGatewayResult {
  approvedProposals: AIActionEvaluation[];
  rejectedProposals: AIActionEvaluation[];
  mutatedGameState: false;
}

export type JSONSchemaType = 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean';

export interface JSONSchemaDefinition {
  type: JSONSchemaType;
  description?: string;
  properties?: Record<string, JSONSchemaDefinition>;
  required?: string[];
  items?: JSONSchemaDefinition;
  enum?: Array<string | number | boolean>;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  additionalProperties?: boolean;
}

export interface AIValidationIssue {
  path: string;
  message: string;
}

export interface AIValidationResult<T = unknown> {
  ok: boolean;
  data?: T;
  issues: AIValidationIssue[];
}

export type AIProviderErrorCode =
  | 'MISSING_API_KEY'
  | 'INVALID_API_KEY'
  | 'PERMISSION_DENIED'
  | 'RATE_LIMITED'
  | 'DAILY_QUOTA_EXCEEDED'
  | 'TOKEN_BUDGET_EXCEEDED'
  | 'MODEL_NOT_SUPPORTED'
  | 'MODEL_NOT_FOUND'
  | 'PAYLOAD_TOO_LARGE'
  | 'TIMEOUT'
  | 'INVALID_REQUEST'
  | 'INVALID_RESPONSE'
  | 'UPSTREAM_ERROR';

export interface AIProviderError {
  code: AIProviderErrorCode;
  message: string;
  statusCode: number;
  retryable: boolean;
  attempts: number;
}

export interface AIUsageMetrics {
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  totalTokens: number;
  latencyMs: number;
  attempts: number;
  model: GeminiModelId;
}

export interface AIProviderResponse<T = unknown> {
  ok: true;
  model: GeminiModelId;
  interactionId?: string;
  rawText: string;
  data: T;
  usage: AIUsageMetrics;
}

export interface AIProviderFailure {
  ok: false;
  error: AIProviderError;
}

export type AIProviderResult<T = unknown> = AIProviderResponse<T> | AIProviderFailure;

export interface AIUsageLimits {
  maxRequestsPerMinute: number;
  maxRequestsPerDay: number;
  maxTokensPerDay: number;
  maxPromptChars: number;
  duplicateCooldownMs: number;
  maxConcurrentRequests?: number;
  maxRequestsPerSessionPerMinute?: number;
}

export interface AIUsageFailureRecord {
  timestamp: string;
  code: AIProviderErrorCode;
  statusCode: number;
  taskKind?: AITaskKind;
  model?: GeminiModelId;
  retryable: boolean;
}

export interface AIUsageSnapshot {
  dayKey: string;
  requestsLastMinute: number;
  requestsToday: number;
  tokensToday: number;
  inputTokensToday?: number;
  outputTokensToday?: number;
  failedRequestsToday?: number;
  retriesToday?: number;
  activeRequests?: number;
  activeSessionsCount?: number;
  byModel?: Record<string, { requests: number; inputTokens: number; outputTokens: number }>;
  byTaskKind?: Record<string, { requests: number; inputTokens: number; outputTokens: number }>;
  recentFailures?: AIUsageFailureRecord[];
  limits: AIUsageLimits;
  remainingRequestsToday: number;
  remainingTokensToday: number;
}

export interface AIGenerateRequestPayload {
  taskKind: AITaskKind;
  schemaKey: AISchemaKey;
  prompt: string;
  systemInstruction?: string;
  context?: AICharacterContext;
  model?: GeminiModelId;
  thinkingLevel?: GeminiThinkingLevel;
  sessionId?: string;
}

export interface AIHealthResponse {
  status: 'ready' | 'unconfigured' | 'degraded';
  configured: boolean;
  defaultModel: GeminiModelId;
  supportedModels: GeminiModelId[];
  usage: AIUsageSnapshot;
  phase: 'phase_1_infrastructure';
  modules?: {
    presidentAI: boolean;
    playerAI: boolean;
    staffAI: boolean;
    pressAI: boolean;
    actionGateway: boolean;
    responseValidator: boolean;
  };
  security?: {
    serverOnlyKey: boolean;
    adminTokenConfigured: boolean;
    rateLimitingActive: boolean;
    concurrencyLimitActive: boolean;
    sessionTrackingActive: boolean;
  };
}
