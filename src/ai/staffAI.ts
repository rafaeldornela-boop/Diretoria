import type {
  ClubEmployee,
  ClubEmployeeRole,
  ClubStaffCoach,
  Fixture,
  GameState,
  InjuryFamily,
  InjurySeverity,
  Player,
  StaffAIConversationState,
  StaffAIDialogueMessage,
  StaffAIDialogueTone,
  StaffAIMemoryCategory,
  StaffAIMemoryEntry,
  StaffAIStance,
  StaffAISystemState,
  StaffRecommendationRecord,
  StaffRecommendationStatus,
  TechnicalMeetingContribution,
  TechnicalMeetingRecord,
  TechnicalMeetingTopicId,
} from '../types/game';
import { COACH_CONTACT_ID } from '../engine/presidentConversationEngine';
import {
  computeTacticalMetrics,
  FORMATION_SLOTS,
  getPositionFitFactor,
} from '../engine/tacticsEngine';
import { canExecuteMarketOperation } from '../engine/transferWindowRules';
import { formatGovernanceContextForPrompt } from '../engine/governanceEngine';
import {
  formatOpponentIntelForStaffPrompt,
  prepareNextMatchOpponentIntel,
} from '../engine/opponentScoutingEngine';
import {
  describeInstitutionalMedicalCapacity,
  resolveClubMedicalSupport,
} from '../engine/injuryEngine';
import { describePlayerMedicalBehaviorQualitative } from '../engine/playerMedicalBehaviorEngine';
import { computeWeeklyStaffPayroll } from '../engine/staffMarketEngine';
import {
  evaluatePlayerMedicalIntelligence,
  type AdvisoryRecommendation,
  type AssessmentConfidence,
  type MedicalAssessmentDivergence,
  type MedicalIntelligenceAssessment,
  type MedicalSignal,
  type PerceivedConditionBand,
  type PerceivedRiskLevel,
} from '../engine/medicalIntelligenceEngine';
import {
  assessPlayerPhysicalLoad,
  buildTrainingLoadAdvisorySummary,
  createEmptyRecentLoadExposure,
  extractRecentLoadExposureFromFixtures,
  type PhysicalLoadDataQuality,
  type PhysicalLoadLevel,
  type PhysicalLoadRecommendation,
  type PlayerPhysicalLoadAssessment,
  type TrainingLoadAdvisorySummary,
  type TrainingLoadGuidance,
} from '../engine/physicalLoadEngine';
import {
  assessPlayerReturnToPlay,
  countPostClearanceAppearancesFromFixtures,
  type ReconditioningPhase,
  type SportClearanceStatus,
} from '../engine/returnToPlayEngine';
import { formatMoney } from '../utils/format';
import {
  buildCoachPersonalityProfile,
  buildStaffPersonalityProfile,
} from './characterPersonality';
import { evaluateAIActionProposals } from './aiActionGateway';
import { requestStructuredAI } from './aiClient';
import { captureAIRequestGuard, type AIRequestStateGuard } from './aiStateGuard';
import { DEFAULT_AI_USAGE_LIMITS } from './aiUsageManager';
import type {
  AIActionProposal,
  AIGenerateRequestPayload,
  AIProviderError,
  AIProviderResult,
  CharacterPersonalityProfile,
} from './types';

export const STAFF_AI_VERSION = 1;
export const TECHNICAL_MEETING_CONTACT_ID = 'technical_meeting';

const MAX_ACTIVE_MEMORIES_PER_STAFF = 10;
const MAX_RECENT_TRANSCRIPT = 20;
const MAX_COMPACTED_ARCHIVE_CHARS = 520;
const MAX_STORED_RECOMMENDATIONS = 30;
const MAX_STORED_MEETINGS = 12;
const STAFF_DIALOGUE_COOLDOWN_MS = 1_500;
const STAFF_MEETING_COOLDOWN_MS = 2_500;
const STAFF_CACHE_TTL_MS = 5 * 60_000;
const MAX_CACHE_ENTRIES = 60;

export type StaffMemberKind = 'coach' | 'employee';

export interface CoachingStaffMemberDescriptor {
  staffId: string;
  kind: StaffMemberKind;
  name: string;
  roleLabel: string;
  employeeRole?: ClubEmployeeRole;
  specialty: string;
  rating: number;
  trust: number;
  weeklyWage: number;
  coachStyle?: ClubStaffCoach['style'];
  preferredFormation?: ClubStaffCoach['preferredFormation'];
  /** Whether this professional is part of the core technical/football room (vs commercial support). */
  isTechnicalCore: boolean;
}

export interface StaffProfessionalIdentity {
  staffId: string;
  name: string;
  roleLabel: string;
  personalityLabel: string;
  personalityDescription: string;
  formationAndSpecialty: string;
  workPhilosophy: string;
  professionalExperience: string;
  methodologicalPreferences: string[];
  ambitionLevel: string;
  leadershipProfile: string;
  relationWithManager: string;
  squadAndProjectOpinion: string;
  communicationStyle: string;
  disagreementTriggers: string[];
  baseProfile: CharacterPersonalityProfile;
}

export interface StaffContextSnapshot {
  generatedAtSeason: number;
  generatedAtRound: number;
  club: {
    name: string;
    leagueName: string;
    position: number | null;
    points: number | null;
    goalDifference: number | null;
    playedMatches: number;
    recentForm: string;
    fanApproval: number;
    balance: number;
    transferBudget: number;
    weeklyWageBill: number;
    transferWindowOpen: boolean;
    transferWindowLabel: string;
    facilitiesLevel: number;
    healthParkLevel: number;
  };
  tactics: {
    formation: string;
    mentality: string;
    defensiveLine: string;
    pressing: string;
    passing: string;
    tempo: string;
    width: string;
    delegateLineupToCoach: boolean;
    attackScore: number;
    midfieldScore: number;
    defenseScore: number;
    cohesionScore: number;
    outOfPositionCount: number;
    outOfPositionDetails: string[];
  };
  squadSummary: {
    seniorCount: number;
    youthCount: number;
    averageAge: number;
    averageOverall: number;
    startersAverageFitness: number;
    fatiguedStarters: string[];
    fatiguedBenchOrSquad: string[];
    injuredSeniorPlayers: string[];
    injuredYouthPlayers: string[];
    medicalIntelligence: StaffMedicalIntelligenceSummary;
    goalkeepers: string[];
    thinPositions: string[];
    expiringContracts: string[];
    lowMoralePlayers: string[];
    topPerformers: string[];
    keyStarters: string[];
  };
  lastMatchSummary: string | null;
  nextMatchSummary: string | null;
  scoutingSummary: {
    activeMissions: number;
    completedReports: number;
    observedPlayersCount: number;
    highlights: string[];
    opponentIntelSummary?: string | null;
  };
  dataGroundedAlerts: string[];
  missingDataNotes: string[];
}

export interface StaffMedicalSignalSummary {
  kind: MedicalSignal['kind'];
  family?: InjuryFamily;
  label: string;
  certainty: AssessmentConfidence;
}

export interface StaffMedicalPlayerEntry {
  playerId: string;
  playerName: string;
  position: string;
  isStarter: boolean;
  medicalConditionBand: PerceivedConditionBand;
  medicalRiskLevel: PerceivedRiskLevel;
  medicalConfidence: AssessmentConfidence;
  medicalSignals: StaffMedicalSignalSummary[];
  medicalRecommendation: AdvisoryRecommendation;
  medicalRationale: string;
  coachConditionBand: PerceivedConditionBand;
  coachRiskLevel: PerceivedRiskLevel;
  coachConfidence: AssessmentConfidence;
  coachSignals: StaffMedicalSignalSummary[];
  coachRecommendation: AdvisoryRecommendation;
  coachRationale: string;
  confirmedInjury: {
    isFact: true;
    family: InjuryFamily;
    severity: InjurySeverity;
    bodyArea: string;
    label: string;
    unavailableForMatch: boolean;
    estimatedReturnLabel: string | null;
  } | null;
  divergence: {
    hasDivergence: boolean;
    level: MedicalAssessmentDivergence['level'];
    riskGapSteps: number;
    recommendationDiffers: boolean;
    summary: string;
  };
  physicalLoad?: {
    loadLevel: PhysicalLoadLevel;
    recommendation: PhysicalLoadRecommendation;
    trainingGuidance: TrainingLoadGuidance;
    dataQuality: PhysicalLoadDataQuality;
    summary: string;
  };
  returnToPlay?: {
    phase: ReconditioningPhase;
    sportClearance: SportClearanceStatus;
    recommendedMaxMinutes: number;
    reconditioningProgress: number;
    summary: string;
  };
  advisoryOnly: true;
}

export interface StaffMedicalIntelligenceSummary {
  confirmedSeniorInjuries: StaffMedicalPlayerEntry[];
  riskAlerts: StaffMedicalPlayerEntry[];
  divergences: StaffMedicalPlayerEntry[];
  totalAssessed: number;
  highOrElevatedRiskCount: number;
  divergenceCount: number;
  hasFitnessCoach: boolean;
  hasDoctor?: boolean;
  hasPhysio?: boolean;
  medicalCapacityLabel?: string;
  medicalCapacitySummary?: string;
  trainingLoadSummary?: TrainingLoadAdvisorySummary;
  playersInReconditioning?: Array<{
    playerId: string;
    playerName: string;
    phase: ReconditioningPhase;
    sportClearance: SportClearanceStatus;
    recommendedMaxMinutes: number;
    reconditioningProgress: number;
    summary: string;
  }>;
  behavioralHealthAlerts?: Array<{
    playerId: string;
    playerName: string;
    tag: string;
    summary: string;
    urgency: 'baixa' | 'media' | 'alta';
  }>;
  advisoryOnly: true;
}

export interface TechnicalMeetingTopicDefinition {
  id: TechnicalMeetingTopicId;
  label: string;
  shortLabel: string;
  description: string;
  defaultParticipantIds: string[];
  agendaGuidance: string;
}

export const TECHNICAL_MEETING_TOPICS: TechnicalMeetingTopicDefinition[] = [
  {
    id: 'desempenho_recente',
    label: 'Desempenho Recente & Padrão de Jogo',
    shortLabel: 'Desempenho',
    description: 'Avaliação da campanha atual, último resultado, encaixe tático e rendimento coletivo.',
    defaultParticipantIds: [COACH_CONTACT_ID, 'staff_director', 'staff_fitness', 'staff_scout'],
    agendaGuidance:
      'Analisar desempenho real da equipe na temporada, encaixe do esquema atual, eficiência competitiva e desgaste acumulado.',
  },
  {
    id: 'situacao_elenco',
    label: 'Situação do Elenco, Titulares & Base',
    shortLabel: 'Elenco',
    description: 'Profundidade por setor, jogadores improvisados, moral do grupo, contratos curtos e transição da base.',
    defaultParticipantIds: [COACH_CONTACT_ID, 'staff_director', 'staff_scout', 'staff_fitness'],
    agendaGuidance:
      'Avaliar carências por posição, equilíbrio entre titulares e reservas, atletas com contrato curto ou baixa moral e aproveitamento da base.',
  },
  {
    id: 'preparacao_partida',
    label: 'Preparação para a Próxima Partida',
    shortLabel: 'Próximo Jogo',
    description: 'Leitura do próximo adversário, ajustes táticos preventivos e condições físicas dos titulares.',
    defaultParticipantIds: [COACH_CONTACT_ID, 'staff_fitness', 'staff_scout'],
    agendaGuidance:
      'Planejar abordagem tática e controle de carga física especificamente para o próximo jogo listado no calendário.',
  },
  {
    id: 'planejamento_treinos',
    label: 'Planejamento de Treinos & Metodologia',
    shortLabel: 'Treinos',
    description: 'Foco semanal entre organização tática, intensidade física, recuperação e integração de jovens.',
    defaultParticipantIds: [COACH_CONTACT_ID, 'staff_fitness', 'staff_director'],
    agendaGuidance:
      'Definir prioridades de treino da semana equilibrando ideias táticas, recuperação muscular e desenvolvimento do grupo.',
  },
  {
    id: 'problemas_fisicos',
    label: 'Condição Física, Fadiga & Prevenção',
    shortLabel: 'Físico & Carga',
    description: 'Monitoramento de atletas desgastados, risco de lesão, rotação segura e infraestrutura médica.',
    defaultParticipantIds: ['staff_fitness', 'staff_doctor', 'staff_physio', COACH_CONTACT_ID, 'staff_director'],
    agendaGuidance:
      'Avaliar condição física real dos titulares e reservas, sinalizar riscos de sobrecarga e discutir gestão de minutos.',
  },
  {
    id: 'necessidades_clube',
    label: 'Necessidades do Clube, Mercado & Orçamento',
    shortLabel: 'Mercado & Caixa',
    description: 'Prioridades de reforços, janela de transferências, teto salarial e equilíbrio financeiro.',
    defaultParticipantIds: ['staff_director', 'staff_cfo', 'staff_scout', COACH_CONTACT_ID],
    agendaGuidance:
      'Cruzar carências esportivas do elenco com realidade financeira, folha salarial, janela de mercado e alvos de observação.',
  },
];

interface StaffDialogueModelOutput {
  reply: string;
  tone: StaffAIDialogueTone;
  stance: StaffAIStance;
  divergencePoint?: string;
  summaryForMemory?: string;
  memoryCategory?:
    | 'nenhuma'
    | 'conversa'
    | 'recomendacao'
    | 'avaliacao'
    | 'divergencia'
    | 'objetivo';
  memoryImportance?: number;
  recommendationTitle?: string;
  recommendationDetail?: string;
  proposedActions?: Array<{
    type: string;
    targetEntityId?: string;
    rationale: string;
    direction?: 'positiva' | 'neutra' | 'negativa';
    formation?: string;
    mentality?: string;
  }>;
}

interface StaffMeetingModelOutput {
  meetingHeadline: string;
  executiveSynthesis: string;
  contributions: Array<{
    staffId: string;
    staffName: string;
    roleLabel: string;
    stance: StaffAIStance;
    analysis: string;
    keyDataPoint: string;
    specificRecommendation: string;
  }>;
  divergences: string[];
  agreedNextSteps: string[];
  proposedActions?: Array<{
    type: string;
    targetEntityId?: string;
    rationale: string;
  }>;
}

interface CachedStaffReply {
  createdAt: number;
  data: StaffDialogueModelOutput;
  model: string;
  estimatedTokens: number;
}

interface CachedStaffMeeting {
  createdAt: number;
  data: StaffMeetingModelOutput;
  model: string;
  estimatedTokens: number;
}

const staffDialogueCache = new Map<string, CachedStaffReply>();
const staffMeetingCache = new Map<string, CachedStaffMeeting>();
const staffLastRequestAt = new Map<string, number>();
let lastMeetingRequestAt = 0;
const inFlightStaffRequests = new Set<string>();

export function clearStaffAIRuntimeCache(): void {
  staffDialogueCache.clear();
  staffMeetingCache.clear();
  staffLastRequestAt.clear();
  lastMeetingRequestAt = 0;
  inFlightStaffRequests.clear();
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function trimText(value: string | undefined, maxLen: number): string {
  if (!value) return '';
  const cleaned = value.replace(/\s+/g, ' ').trim();
  return cleaned.length <= maxLen ? cleaned : `${cleaned.slice(0, maxLen - 1)}…`;
}

function normalizePromptKey(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pruneCache<T extends { createdAt: number }>(
  cache: Map<string, T>,
  nowMs: number,
): void {
  for (const [k, entry] of cache.entries()) {
    if (nowMs - entry.createdAt > STAFF_CACHE_TTL_MS) {
      cache.delete(k);
    }
  }
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) cache.delete(oldestKey);
    else break;
  }
}

/**
 * Returns every real coaching & technical staff professional present in `GameState.owner`.
 * Never invents fictional staff roles that do not exist in the game.
 */
export function getClubStaffMembers(state: GameState): CoachingStaffMemberDescriptor[] {
  const members: CoachingStaffMemberDescriptor[] = [];
  const coach = state.owner?.coach;
  if (coach) {
    members.push({
      staffId: COACH_CONTACT_ID,
      kind: 'coach',
      name: coach.name,
      roleLabel: 'Técnico Principal',
      specialty: `Estilo ${coach.style} · Esquema ${coach.preferredFormation}`,
      rating: coach.rating,
      trust: coach.trust ?? 76,
      weeklyWage: coach.weeklyWage,
      coachStyle: coach.style,
      preferredFormation: coach.preferredFormation,
      isTechnicalCore: true,
    });
  }

  for (const emp of state.owner?.staff || []) {
    const isTechnicalCore =
      emp.role === 'Preparador Físico' ||
      emp.role === 'Médico do Clube' ||
      emp.role === 'Fisioterapeuta' ||
      emp.role === 'Chefe de Olheiros' ||
      emp.role === 'Diretor de Futebol';
    members.push({
      staffId: emp.id,
      kind: 'employee',
      name: emp.name,
      roleLabel: emp.role,
      employeeRole: emp.role,
      specialty: emp.specialty,
      rating: emp.rating,
      trust: emp.trust,
      weeklyWage: emp.weeklyWage,
      isTechnicalCore,
    });
  }

  return members;
}

export function resolveStaffMember(
  state: GameState,
  staffId: string,
): CoachingStaffMemberDescriptor | null {
  return getClubStaffMembers(state).find((m) => m.staffId === staffId) || null;
}

function describeTrustRelation(trust: number): string {
  if (trust >= 82) return 'Sintonia forte e alto grau de confiança mútua no dia a dia';
  if (trust >= 68) return 'Relação profissional estável, direta e colaborativa';
  if (trust >= 52) return 'Relação correta, porém cautelosa e atenta à coerência das decisões';
  return 'Relação desgastada; postura defensiva e cobrança franca por alinhamento';
}

function describeExperienceFromRating(rating: number, roleLabel: string): string {
  if (rating >= 85) {
    return `${roleLabel} de primeira prateleira, rodado em vestiários exigentes e acostumado a pressão por resultados.`;
  }
  if (rating >= 78) {
    return `${roleLabel} consolidado no futebol nacional, com método maduro e leitura segura de competição.`;
  }
  if (rating >= 72) {
    return `${roleLabel} em ascensão, organizado no método e interessado em provar valor no projeto atual.`;
  }
  return `${roleLabel} pragmático de estrutura enxuta, acostumado a extrair rendimento com recursos limitados.`;
}

function describeAmbition(rating: number, clubReputation: number): string {
  if (rating >= 84 || clubReputation >= 82) {
    return 'Alta — exige padrão competitivo elevado e cobrança compatível com protagonismo.';
  }
  if (rating >= 76) {
    return 'Moderada a alta — busca evolução contínua, estabilidade de método e salto competitivo.';
  }
  return 'Pragmática — prioriza consolidação, metas alcançáveis e crescimento sustentável.';
}

/**
 * Derives a coherent, deterministic professional identity for a real staff member.
 * Uses only attributes already present in `owner.coach`, `owner.staff`, and club state.
 */
export function deriveStaffProfessionalIdentity(
  state: GameState,
  staffId: string,
): StaffProfessionalIdentity | null {
  const member = resolveStaffMember(state, staffId);
  if (!member) return null;

  const club = state.clubs[state.userClubId];
  const snapshot = buildStaffContextSnapshot(state, staffId);
  const relationWithManager = describeTrustRelation(member.trust);
  const professionalExperience = describeExperienceFromRating(member.rating, member.roleLabel);
  const ambitionLevel = describeAmbition(member.rating, club?.reputation ?? 70);

  if (member.kind === 'coach') {
    const coach = state.owner.coach;
    const baseProfile = buildCoachPersonalityProfile(coach);

    const styleDetails: Record<
      ClubStaffCoach['style'],
      {
        personalityLabel: string;
        personalityDescription: string;
        workPhilosophy: string;
        preferences: string[];
        leadership: string;
        triggers: string[];
      }
    > = {
      Ofensivo: {
        personalityLabel: 'Propositivo & Exigente',
        personalityDescription:
          'Acredita em impor ritmo, pressionar alto e assumir protagonismo mesmo fora de casa; incomoda-se com recuos excessivos.',
        workPhilosophy:
          'Futebol agressivo com bola, amplitude pelos lados, aproximação no último terço e recuperação rápida pós-perda.',
        preferences: [
          `Esquema de referência ${coach.preferredFormation}`,
          'Linhas adiantadas e mentalidade propositiva',
          'Atacantes móveis e meias que pisem na área',
        ],
        leadership: 'Firme e assertivo; cobra coragem competitiva e clareza na hierarquia tática.',
        triggers: [
          'Esquema ou mentalidade muito retrancados em relação ao seu estilo ofensivo',
          'Jogadores improvisados comprometendo a criação',
          'Interferência excessiva sem coerência tática',
        ],
      },
      Equilibrado: {
        personalityLabel: 'Pragmático & Organizado',
        personalityDescription:
          'Ponderado, racional e focado em equilíbrio entre setores; evita extremos táticos e decisões impulsivas.',
        workPhilosophy:
          'Compactação entre linhas, transições limpas e adaptação controlada conforme a força do adversário.',
        preferences: [
          `Base estrutural em ${coach.preferredFormation}`,
          'Equilíbrio entre posse segura e verticalidade',
          'Gestão coerente de titulares sem queimar etapas',
        ],
        leadership: 'Estável e diplomático; busca consenso operacional no vestiário.',
        triggers: [
          'Exposição defensiva desnecessária em jogos equilibrados',
          'Queda de coesão por trocas bruscas na escalação',
          'Desgaste físico acumulado nos titulares sem rotação',
        ],
      },
      'Posse & Base': {
        personalityLabel: 'Formador & Conceitual',
        personalityDescription:
          'Didático, metódico e defensor de saída apoiada; valoriza talentos da base e desconfia de soluções imediatistas.',
        workPhilosophy:
          'Construção paciente desde a defesa, superioridade no meio-campo e espaço estruturado para jovens promessas.',
        preferences: [
          `Estrutura apoiada em ${coach.preferredFormation}`,
          'Passes curtos, associação por dentro e controle de ritmo',
          'Integração gradual de jogadores formados na base',
        ],
        leadership: 'Pedagógico e paciente com atletas jovens, mas convicto em seus princípios de jogo.',
        triggers: [
          'Jogo excessivamente direto/ligação direta que desperdiça a posse',
          'Falta de espaço ou descaso com a base',
          'Cobrança imediatista que desestrutura o modelo de jogo',
        ],
      },
      'Defesa Sólida': {
        personalityLabel: 'Disciplinado & Competitivo',
        personalityDescription:
          'Direto, rigoroso na marcação e atento a cada detalhe defensivo; prioriza solidez antes de qualquer improviso.',
        workPhilosophy:
          'Bloco compacto, proteção da área, disciplina posicional e transições objetivas em velocidade.',
        preferences: [
          `Proteção estrutural em ${coach.preferredFormation}`,
          'Organização defensiva rígida e bola parada forte',
          'Jogadores comprometidos com recomposição sem bola',
        ],
        leadership: 'Disciplinador, frontal e respeitado pela cobrança clara de funções.',
        triggers: [
          'Linha defensiva exposta ou pressão desorganizada',
          'Escalação com pouco poder de marcação no meio',
          'Atletas sem comprometimento defensivo mantidos por nome',
        ],
      },
    };

    const d = styleDetails[coach.style];
    const formationDiff = club && club.tactics.formation !== coach.preferredFormation;
    const squadAndProjectOpinion = formationDiff
      ? `Entende que o time tem margem para render melhor ajustando o encaixe tático (hoje em ${club.tactics.formation}, enquanto prefere ${coach.preferredFormation}) e cuidando da coesão (${snapshot.tactics.cohesionScore}/100).`
      : `Vê base coerente no esquema ${club?.tactics.formation || coach.preferredFormation} (coesão ${snapshot.tactics.cohesionScore}/100) e quer consolidar regularidade de desempenho.`;

    return {
      staffId: member.staffId,
      name: member.name,
      roleLabel: member.roleLabel,
      personalityLabel: d.personalityLabel,
      personalityDescription: d.personalityDescription,
      formationAndSpecialty: `Técnico Principal · ${coach.style} (${coach.preferredFormation})`,
      workPhilosophy: d.workPhilosophy,
      professionalExperience,
      methodologicalPreferences: d.preferences,
      ambitionLevel,
      leadershipProfile: d.leadership,
      relationWithManager,
      squadAndProjectOpinion,
      communicationStyle: baseProfile.communicationStyle,
      disagreementTriggers: d.triggers,
      baseProfile,
    };
  }

  // Real ClubEmployee roles
  const employee = state.owner.staff.find((e) => e.id === staffId) as ClubEmployee;
  const baseProfile = buildStaffPersonalityProfile(employee);

  const roleDetails: Record<
    ClubEmployeeRole,
    {
      personalityLabel: string;
      personalityDescription: string;
      workPhilosophy: string;
      preferences: string[];
      leadership: string;
      triggers: string[];
      opinion: () => string;
    }
  > = {
    'Preparador Físico': {
      personalityLabel: 'Científico & Preventivo',
      personalityDescription:
        'Rigoroso com indicadores de fadiga, recuperação e prevenção de lesões; não hesita em contrariar decisões que sobrecarreguem o elenco.',
      workPhilosophy:
        'Disponibilidade física sustentada ao longo da temporada: carga progressiva, rotação inteligente e recuperação controlada.',
      preferences: [
        'Controle rigoroso de carga em titulares abaixo de 76% de preparo',
        'Equilíbrio entre intensidade de pressão e calendário semanal',
        'Prevenção de lesões musculares em atletas jovens e veteranos',
      ],
      leadership: 'Técnico e firme quando o assunto é integridade física; respeita o campo mas defende os dados fisiológicos.',
      triggers: [
        'Insistir em titulares visivelmente desgastados ou em pressing extremo sem condição física',
        'Ignorar sinais de fadiga acumulada antes de sequência pesada',
        'Exigir carga alta com infraestrutura de saúde limitada',
      ],
      opinion: () =>
        snapshot.squadSummary.fatiguedStarters.length > 0
          ? `Preocupado com sinais reais de desgaste em ${snapshot.squadSummary.fatiguedStarters.length} titular(es) (média dos titulares em ${snapshot.squadSummary.startersAverageFitness}%).`
          : `Considera o estado físico geral controlado (média dos titulares em ${snapshot.squadSummary.startersAverageFitness}%), recomendando manutenção preventiva da carga.`,
    },
    'Médico do Clube': {
      personalityLabel: 'Clínico & Prudente',
      personalityDescription:
        'Objetivo, baseado em evidências e avesso a atalhos médicos; distingue claramente lesões confirmadas de suspeitas consultivas sem prometer infalibilidade.',
      workPhilosophy:
        'Segurança clínica acima da pressa esportiva: diagnóstico responsável, estimativas transparentes e liberação consciente.',
      preferences: [
        'Respeitar o tempo biológico de recuperação clínica antes de liberar atletas',
        'Acompanhar com rigor atletas com sinais de risco ou histórico recente',
        'Manter alinhamento claro entre departamento médico e comissão técnica',
      ],
      leadership: 'Calmo, técnico e firme quando há risco clínico real ou precipitação.',
      triggers: [
        'Pressionar por retorno antecipado de jogador ainda em recuperação clínica',
        'Tratar alertas consultivos como certezas absolutas ou ignorá-los por completo',
        'Negligenciar estrutura médica compatível com a exigência do calendário',
      ],
      opinion: () => {
        const med = snapshot.squadSummary.medicalIntelligence;
        const confirmed = med.confirmedSeniorInjuries.length;
        const cap = med.medicalCapacitySummary || 'Estrutura médica em acompanhamento.';
        return confirmed > 0
          ? `Acompanha ${confirmed} lesão(ões) confirmada(s) no elenco profissional. ${cap}`
          : `Nenhuma lesão profissional confirmada no momento. ${cap}`;
      },
    },
    'Fisioterapeuta': {
      personalityLabel: 'Metódico & Reabilitador',
      personalityDescription:
        'Atento à transição pós-lesão, controle de recorrência e resposta funcional diária; prioriza progressão sustentável de minutos.',
      workPhilosophy:
        'Curar a lesão é apenas parte do processo: recondicionamento gradual e cuidado com reincidências definem a disponibilidade real.',
      preferences: [
        'Progressão gradual de minutos após alta clínica',
        'Monitoramento redobrado em atletas com histórico de recorrência',
        'Integração entre reabilitação, carga regenerativa e trabalho de campo',
      ],
      leadership: 'Detalhista, colaborativo com o preparador físico e defensor do retorno progressivo.',
      triggers: [
        'Exigir 90 minutos imediatos de atleta recém-saído do departamento médico',
        'Ignorar histórico de recorrência em lesões musculares ou ligamentares',
        'Acelerar recondicionamento sem suporte estrutural adequado',
      ],
      opinion: () => {
        const med = snapshot.squadSummary.medicalIntelligence;
        const reconCount = med.playersInReconditioning?.length ?? 0;
        return reconCount > 0
          ? `Coordena ${reconCount} atleta(s) em recondicionamento pós-lesão, defendendo retorno gradual conforme resposta funcional.`
          : `Sem atletas em transição pós-lesão ativa; foca em prevenção e acompanhamento de recorrências.`;
      },
    },
    'Chefe de Olheiros': {
      personalityLabel: 'Analítico & Criterioso',
      personalityDescription:
        'Observador minucioso de perfil técnico, idade e potencial de evolução; desconfia de contratações por impulso ou falta de critério.',
      workPhilosophy:
        'Recrutamento orientado por lacunas reais do elenco, aderência tática, margem de valorização e aproveitamento da base.',
      preferences: [
        'Mapear setores carentes antes de abrir negociações',
        'Cruzar observação de mercado com promessas da base regional',
        'Avaliar perfil tático e idade, não apenas fama do atleta',
      ],
      leadership: 'Discreto, argumentativo com base em evidências e defensor do planejamento de médio prazo.',
      triggers: [
        'Buscar reforços em posições já saturadas ignorando carências claras',
        'Negociar sem relatórios de observação atualizados',
        'Desperdiçar jovens da base com potencial real de transição',
      ],
      opinion: () =>
        snapshot.squadSummary.thinPositions.length > 0
          ? `Identifica lacunas de profundidade em ${snapshot.squadSummary.thinPositions.join(', ')} e defende observação direcionada para esses setores.`
          : `Vê cobertura numérica equilibrada nas posições principais e foca em elevar o teto técnico ou renovar com jovens de alto potencial.`,
    },
    'Diretor de Futebol': {
      personalityLabel: 'Estratégico & Resolutivo',
      personalityDescription:
        'Visão macro de gestão de elenco, contratos e bastidores; busca alinhar ambição esportiva com viabilidade de mercado.',
      workPhilosophy:
        'Gestão proativa de ciclos de elenco: antecipar renovações, corrigir desequilíbrios de grupo e dar respaldo ao departamento técnico.',
      preferences: [
        'Resolver contratos no último ano antes de perder ativos de graça',
        'Equilibrar atletas experientes, titulares consolidados e jovens',
        'Sincronizar demandas da comissão técnica com a janela de transferências',
      ],
      leadership: 'Executivo articulador entre presidência, técnico, elenco e empresários.',
      triggers: [
        'Deixar contratos importantes entrarem na reta final sem definição',
        'Prometer contratações com janela fechada ou sem margem orçamentária',
        'Desalinhamento entre política de elenco e escolhas de campo',
      ],
      opinion: () =>
        snapshot.squadSummary.expiringContracts.length > 0
          ? `Vê prioridade na gestão de contratos (${snapshot.squadSummary.expiringContracts.length} atleta(s) no último ano) e no alinhamento entre elenco e metas da liga.`
          : `Considera o elenco estruturalmente sob controle, com atenção constante a oportunidades pontuais e ambiente de vestiário.`,
    },
    'Diretor Financeiro': {
      personalityLabel: 'Disciplinado & Cauteloso',
      personalityDescription:
        'Objetivo com números, fluxo de caixa e teto salarial; atua como freio racional quando o departamento esportivo pede gastos sem lastro.',
      workPhilosophy:
        'Sustentabilidade financeira como condição para competitividade duradoura: folha compatível com receitas e caixa protegido.',
      preferences: [
        'Manter folha salarial proporcional à arrecadação da divisão',
        'Evitar compromissos que levem o saldo do clube ao vermelho',
        'Exigir retorno esportivo ou de revenda em investimentos relevantes',
      ],
      leadership: 'Sério, direto e transparente sobre limites reais do caixa.',
      triggers: [
        'Pedidos de contratação acima do orçamento de transferências disponível',
        'Aumento da folha salarial sem previsão de receita ou venda',
        'Subestimar impacto de salários semanais no caixa de médio prazo',
      ],
      opinion: () =>
        snapshot.club.balance < 0
          ? `Em alerta com o saldo atual (${formatMoney(snapshot.club.balance, false)}) e exige contenção rigorosa antes de novos gastos.`
          : `Avalia o caixa em ${formatMoney(snapshot.club.balance, false)} (orçamento de transferências ${formatMoney(snapshot.club.transferBudget, false)}) e defende disciplina na folha semanal (${formatMoney(snapshot.club.weeklyWageBill, false)}/sem).`,
    },
    'Diretor de Base': {
      personalityLabel: 'Formador & Estratégico',
      personalityDescription:
        'Paciente, atento à maturação física e mental dos jovens e focado em transformar a academia em fonte sustentável de talentos para o time principal.',
      workPhilosophy:
        'Desenvolver jogadores prontos para o modelo do clube, evitando queimar etapas e planejando a transição Sub-20 ao profissional.',
      preferences: [
        'Respeitar o tempo de maturação de jovens entre 16 e 20 anos',
        'Integrar os destaques da base gradualmente ao elenco principal',
        'Investir em estrutura de formação e programas especiais quando o caixa permitir',
      ],
      leadership: 'Didático, firme na proteção dos jovens e articulado com a comissão técnica.',
      triggers: [
        'Subaproveitamento de talentos prontos na base',
        'Venda precipitada de promessas sem maturação adequada',
        'Falta de espaço no elenco profissional para a transição juvenil',
      ],
      opinion: () =>
        `Acompanha ${snapshot.squadSummary.youthCount} jovens em formação na base e busca transição coordenada com a comissão técnica.`,
    },
    'Diretor de Marketing': {
      personalityLabel: 'Comunicativo & Institucional',
      personalityDescription:
        'Atento ao termômetro da arquibancada, identidade do clube e apelo comercial; conecta performance em campo com engajamento da torcida.',
      workPhilosophy:
        'Construir vínculo sólido entre time, cidade e torcedores para fortalecer receitas, sócios e imagem institucional.',
      preferences: [
        'Valorizar ídolos e jovens da casa que gerem identificação com a torcida',
        'Alinhar narrativa esportiva com expectativa real da arquibancada',
        'Proteger a aprovação da torcida em momentos de oscilação',
      ],
      leadership: 'Persuasivo, criativo e focado na percepção externa e comercial do clube.',
      triggers: [
        'Queda acentuada na aprovação da torcida sem resposta clara de projeto',
        'Decisões impopulares sem comunicação ou respaldo esportivo',
        'Subaproveitamento do vínculo com a torcida e a cidade',
      ],
      opinion: () =>
        `Acompanha a aprovação da torcida em ${snapshot.club.fanApproval}% e busca transformar bom futebol e identidade do elenco em maior engajamento.`,
    },
  };

  const d = roleDetails[employee.role];
  return {
    staffId: member.staffId,
    name: member.name,
    roleLabel: member.roleLabel,
    personalityLabel: d.personalityLabel,
    personalityDescription: d.personalityDescription,
    formationAndSpecialty: `${employee.role} · ${employee.specialty}`,
    workPhilosophy: d.workPhilosophy,
    professionalExperience,
    methodologicalPreferences: d.preferences,
    ambitionLevel,
    leadershipProfile: d.leadership,
    relationWithManager,
    squadAndProjectOpinion: d.opinion(),
    communicationStyle: baseProfile.communicationStyle,
    disagreementTriggers: d.triggers,
    baseProfile,
  };
}

function getLeagueStandingsRank(state: GameState, clubId: string): {
  leagueName: string;
  position: number | null;
  points: number | null;
  goalDifference: number | null;
  played: number;
  form: string;
} {
  const club = state.clubs[clubId];
  const league = state.leagues.find((l) => l.id === club?.leagueId);
  const tableMap = club ? state.standings[club.leagueId] : undefined;
  if (!club || !tableMap) {
    return {
      leagueName: league?.name || 'Campeonato Nacional',
      position: null,
      points: null,
      goalDifference: null,
      played: 0,
      form: 'Sem jogos disputados',
    };
  }
  const sorted = Object.values(tableMap).sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.won !== a.won) return b.won - a.won;
    const gdA = a.goalsFor - a.goalsAgainst;
    const gdB = b.goalsFor - b.goalsAgainst;
    if (gdB !== gdA) return gdB - gdA;
    return b.goalsFor - a.goalsFor;
  });
  const idx = sorted.findIndex((s) => s.clubId === clubId);
  const row = idx >= 0 ? sorted[idx] : undefined;
  return {
    leagueName: league?.name || 'Campeonato Nacional',
    position: idx >= 0 ? idx + 1 : null,
    points: row ? row.points : null,
    goalDifference: row ? row.goalsFor - row.goalsAgainst : null,
    played: row ? row.played : 0,
    form: row && row.form.length > 0 ? row.form.slice(-5).join('-') : 'Sem jogos disputados',
  };
}

function summarizeFixtureForClub(
  state: GameState,
  fixture: Fixture | null,
  clubId: string,
): string | null {
  if (!fixture || !fixture.played) return null;
  const isHome = fixture.homeClubId === clubId;
  const oppId = isHome ? fixture.awayClubId : fixture.homeClubId;
  const oppName = state.clubs[oppId]?.name || 'Adversário';
  const gf = (isHome ? fixture.homeGoals : fixture.awayGoals) ?? 0;
  const ga = (isHome ? fixture.awayGoals : fixture.homeGoals) ?? 0;
  const outcome = gf > ga ? 'Vitória' : gf < ga ? 'Derrota' : 'Empate';
  const venue = isHome ? 'em casa' : 'fora de casa';
  const teamStats = fixture.report?.teamStats;
  if (teamStats) {
    const ownStats = isHome ? teamStats.home : teamStats.away;
    const oppStats = isHome ? teamStats.away : teamStats.home;
    return `Rodada ${fixture.round}: ${outcome} por ${gf}x${ga} contra ${oppName} (${venue}) | Posse ${ownStats.possessionPct}%, Finalizações ${ownStats.shots}x${oppStats.shots}, xG ${ownStats.xg.toFixed(2)}x${oppStats.xg.toFixed(2)}.`;
  }
  return `Rodada ${fixture.round}: ${outcome} por ${gf}x${ga} contra ${oppName} (${venue}).`;
}

/**
 * Builds a 100% factual snapshot of club, tactics, squad, physical condition,
 * matches, scouting, and finances directly from real `GameState` data.
 * Never fabricates missing statistics; lists absent data in `missingDataNotes`.
 */
export function buildStaffContextSnapshot(
  state: GameState,
  _staffId?: string,
): StaffContextSnapshot {
  const club = state.clubs[state.userClubId];
  const seniorPlayers = Object.values(state.players).filter(
    (p) => p.clubId === state.userClubId && p.squadLevel !== 'youth',
  );
  const youthPlayers = Object.values(state.players).filter(
    (p) => p.clubId === state.userClubId && p.squadLevel === 'youth',
  );

  const standingsInfo = getLeagueStandingsRank(state, state.userClubId);
  const marketRule = canExecuteMarketOperation(state, 'transfer');
  const tactics = club.tactics;
  const metrics = computeTacticalMetrics(tactics, state.players);
  const starterSet = new Set(tactics.starterIds);
  const starters = tactics.starterIds
    .map((id) => state.players[id])
    .filter((p): p is Player => Boolean(p));

  const avgAge =
    seniorPlayers.length > 0
      ? Number(
          (
            seniorPlayers.reduce((sum, p) => sum + p.age, 0) / seniorPlayers.length
          ).toFixed(1),
        )
      : 0;
  const avgOverall =
    seniorPlayers.length > 0
      ? Math.round(
          seniorPlayers.reduce((sum, p) => sum + p.overall, 0) / seniorPlayers.length,
        )
      : 0;
  const startersAvgFitness =
    starters.length > 0
      ? Math.round(starters.reduce((sum, p) => sum + p.fitness, 0) / starters.length)
      : 100;

  const fatiguedStarters = starters
    .filter((p) => p.fitness < 76)
    .sort((a, b) => a.fitness - b.fitness)
    .slice(0, 5)
    .map((p) => `${p.name} (${p.position}, físico ${p.fitness}%)`);

  const fatiguedBenchOrSquad = seniorPlayers
    .filter((p) => !starterSet.has(p.id) && p.fitness < 72)
    .sort((a, b) => a.fitness - b.fitness)
    .slice(0, 4)
    .map((p) => `${p.name} (${p.position}, físico ${p.fitness}%)`);

  const injuredYouthPlayers = youthPlayers
    .filter((p) => (p.activeInjury?.roundsRemaining ?? 0) > 0)
    .slice(0, 4)
    .map(
      (p) =>
        `${p.name} (${p.position}, ${p.activeInjury?.roundsRemaining ?? 0} rod. fora)`,
    );

  const goalkeepers = seniorPlayers
    .filter((p) => p.position === 'GOL')
    .sort((a, b) => b.overall - a.overall)
    .map((p) => `${p.name} (${p.age}a, OVR ${p.overall}, físico ${p.fitness}%)`);

  const posCounts: Record<string, number> = {
    GOL: 0,
    ZAG: 0,
    LE: 0,
    LD: 0,
    VOL: 0,
    MC: 0,
    MEI: 0,
    PE: 0,
    PD: 0,
    ATA: 0,
  };
  for (const p of seniorPlayers) {
    if (p.position in posCounts) posCounts[p.position] += 1;
  }
  const thinPositions = Object.entries(posCounts)
    .filter(([, count]) => count < 2)
    .map(([pos, count]) => `${pos} (${count})`);

  const expiringContracts = seniorPlayers
    .filter((p) => p.contractYears <= 1)
    .sort((a, b) => b.overall - a.overall)
    .slice(0, 5)
    .map((p) => `${p.name} (${p.position}, OVR ${p.overall}, ${p.contractYears}a restante)`);

  const lowMoralePlayers = seniorPlayers
    .filter((p) => p.morale < 54)
    .sort((a, b) => a.morale - b.morale)
    .slice(0, 4)
    .map((p) => `${p.name} (${p.position}, moral ${p.morale}%)`);

  const playedSenior = seniorPlayers.filter((p) => p.seasonStats.matches > 0);
  const playerAvgRating = (p: Player) =>
    p.seasonStats.ratingCount > 0 ? p.seasonStats.ratingSum / p.seasonStats.ratingCount : 6.5;

  const topPerformers = [...playedSenior]
    .sort((a, b) => {
      const scoreA = a.seasonStats.goals * 2 + a.seasonStats.assists + playerAvgRating(a);
      const scoreB = b.seasonStats.goals * 2 + b.seasonStats.assists + playerAvgRating(b);
      return scoreB - scoreA;
    })
    .slice(0, 4)
    .map(
      (p) =>
        `${p.name} (${p.position}: ${p.seasonStats.matches}J, ${p.seasonStats.goals}G, ${p.seasonStats.assists}A, nota ${playerAvgRating(p).toFixed(1)})`,
    );

  const keyStarters = [...starters]
    .sort((a, b) => b.overall - a.overall)
    .slice(0, 5)
    .map((p) => `${p.name} (${p.position}, ${p.age}a, OVR ${p.overall}, fís ${p.fitness}%)`);

  const formationSlots = FORMATION_SLOTS[tactics.formation] || [];
  const outOfPositionDetails: string[] = [];
  formationSlots.forEach((slot, idx) => {
    const pid = tactics.starterIds[idx];
    const pl = pid ? state.players[pid] : undefined;
    if (!pl) return;
    const fit = getPositionFitFactor(pl, slot.position);
    if (fit < 0.85) {
      outOfPositionDetails.push(`${pl.name} (${pl.position} atuando em ${slot.position})`);
    }
  });

  // Last match played by user club
  const lastUserFixture =
    state.lastMatchResult &&
    (state.lastMatchResult.homeClubId === state.userClubId ||
      state.lastMatchResult.awayClubId === state.userClubId)
      ? state.lastMatchResult
      : [...state.fixtures]
          .filter(
            (f) =>
              f.played &&
              (f.homeClubId === state.userClubId || f.awayClubId === state.userClubId),
          )
          .sort((a, b) => b.round - a.round)[0] || null;
  const lastMatchSummary = summarizeFixtureForClub(state, lastUserFixture, state.userClubId);

  // Extract current/previous-round minutes ONLY from the latest MatchReport (never season totals)
  const recentMinutesByPlayer: Record<string, number> = {};
  if (
    lastUserFixture?.played &&
    lastUserFixture.report?.players &&
    lastUserFixture.report.season === state.season &&
    lastUserFixture.report.round >= state.currentRound - 1
  ) {
    for (const [pid, perf] of Object.entries(lastUserFixture.report.players)) {
      if (perf && typeof perf.minutes === 'number' && Number.isFinite(perf.minutes)) {
        recentMinutesByPlayer[pid] = perf.minutes;
      }
    }
  }

  // Build read-only qualitative medical & coach assessments for the senior squad
  const staffList = state.owner?.staff || [];
  const fitnessCoach =
    staffList.find(
      (e) => e.role === 'Preparador Físico' || e.id === 'staff_fitness',
    ) || null;
  const doctor =
    staffList.find(
      (e) => e.role === 'Médico do Clube' || e.id === 'staff_doctor',
    ) || null;
  const physio =
    staffList.find(
      (e) => e.role === 'Fisioterapeuta' || e.id === 'staff_physio',
    ) || null;
  const trainingLevel = club.facilities?.training ?? 2;
  const healthParkLevel = state.town?.projects?.healthPark ?? 0;
  const headCoach = state.owner?.coach ?? null;
  const clubMedicalSupport = resolveClubMedicalSupport(state, state.userClubId);
  const institutionalCapacity = describeInstitutionalMedicalCapacity(clubMedicalSupport);

  const medicalRiskRank: Record<PerceivedRiskLevel, number> = {
    confirmado: 4,
    alto: 3,
    elevado: 2,
    moderado: 1,
    baixo: 0,
  };
  const divergenceRank: Record<MedicalAssessmentDivergence['level'], number> = {
    significativa: 3,
    moderada: 2,
    leve: 1,
    alinhada: 0,
  };

  const recentLoadExtraction = extractRecentLoadExposureFromFixtures(
    state.fixtures,
    state.userClubId,
    state.season,
    state.currentRound,
    { lookbackRounds: 5, includeCurrentRound: false },
  );
  const physicalLoadByPlayerId: Record<string, PlayerPhysicalLoadAssessment> = {};

  const assessedEntries: StaffMedicalPlayerEntry[] = seniorPlayers.map((p) => {
    const report = evaluatePlayerMedicalIntelligence({
      player: p,
      season: state.season,
      round: state.currentRound,
      clubId: state.userClubId,
      trainingLevel,
      healthParkLevel,
      fitnessCoach,
      doctor,
      physio,
      coach: headCoach,
      recentMatchMinutes: recentMinutesByPlayer[p.id] ?? 0,
      worldSeed: state.worldSeed,
    });
    const recentExposure =
      recentLoadExtraction.byPlayerId[p.id] ??
      (recentLoadExtraction.windowFixturesCount > 0
        ? {
            hasRecentHistory: true,
            windowFixturesCount: recentLoadExtraction.windowFixturesCount,
            appearances: 0,
            starts: 0,
            consecutiveAppearances: 0,
            totalMinutes: 0,
            averageMinutesPerAppearance: 0,
            participationRate: 0,
            lastMatchMinutes: 0,
            sourceFixtureIds: [],
          }
        : createEmptyRecentLoadExposure());
    const postClearanceApps =
      Array.isArray(p.injuryHistory) && p.injuryHistory.length > 0
        ? countPostClearanceAppearancesFromFixtures(
            state.fixtures,
            state.userClubId,
            p,
            state.season,
            state.currentRound,
          )
        : 0;
    const rtpAssessment = assessPlayerReturnToPlay({
      player: p,
      season: state.season,
      round: state.currentRound,
      trainingLevel,
      hasFitnessCoach: Boolean(fitnessCoach),
      healthParkLevel,
      fitnessCoachRating: fitnessCoach?.rating ?? null,
      doctorRating: doctor?.rating ?? null,
      physioRating: physio?.rating ?? null,
      recentPostClearanceAppearances: postClearanceApps,
    });
    const loadAssessment = assessPlayerPhysicalLoad({
      player: p,
      season: state.season,
      round: state.currentRound,
      recentExposure,
      medicalReport: report,
      returnToPlay: rtpAssessment,
    });
    physicalLoadByPlayerId[p.id] = loadAssessment;
    const med = report.medicalAssessment;
    const coachEval = report.coachAssessment;
    const fact = med.confirmedInjury;

    return {
      playerId: p.id,
      playerName: p.name,
      position: p.position,
      isStarter: starterSet.has(p.id),
      medicalConditionBand: med.conditionBand,
      medicalRiskLevel: med.riskLevel,
      medicalConfidence: med.confidence,
      medicalSignals: med.suspectedSignals.map((s) => ({
        kind: s.kind,
        family: s.family,
        label: s.label,
        certainty: s.certainty,
      })),
      medicalRecommendation: med.recommendation,
      medicalRationale: med.rationale,
      coachConditionBand: coachEval.conditionBand,
      coachRiskLevel: coachEval.riskLevel,
      coachConfidence: coachEval.confidence,
      coachSignals: coachEval.suspectedSignals.map((s) => ({
        kind: s.kind,
        family: s.family,
        label: s.label,
        certainty: s.certainty,
      })),
      coachRecommendation: coachEval.recommendation,
      coachRationale: coachEval.rationale,
      confirmedInjury: fact
        ? {
            isFact: true,
            family: fact.family,
            severity: fact.severity,
            bodyArea: fact.bodyArea,
            label: fact.label,
            unavailableForMatch: fact.unavailableForMatch,
            estimatedReturnLabel: fact.estimatedReturn?.label ?? null,
          }
        : null,
      divergence: {
        hasDivergence: report.divergence.hasDivergence,
        level: report.divergence.level,
        riskGapSteps: report.divergence.riskGapSteps,
        recommendationDiffers: report.divergence.recommendationDiffers,
        summary: report.divergence.summary,
      },
      physicalLoad: {
        loadLevel: loadAssessment.loadLevel,
        recommendation: loadAssessment.recommendation,
        trainingGuidance: loadAssessment.trainingGuidance,
        dataQuality: loadAssessment.dataQuality,
        summary: loadAssessment.summary,
      },
      ...(rtpAssessment.needsReconditioning && rtpAssessment.isClinicallyCleared
        ? {
            returnToPlay: {
              phase: rtpAssessment.reconditioningPhase,
              sportClearance: rtpAssessment.sportClearance,
              recommendedMaxMinutes: rtpAssessment.recommendedMaxMinutes,
              reconditioningProgress: rtpAssessment.reconditioningProgress,
              summary: rtpAssessment.summary,
            },
          }
        : {}),
      advisoryOnly: true,
    };
  });

  const confirmedSeniorInjuries = assessedEntries
    .filter((e) => e.confirmedInjury !== null)
    .sort((a, b) => {
      const aUnavail = a.confirmedInjury?.unavailableForMatch ? 1 : 0;
      const bUnavail = b.confirmedInjury?.unavailableForMatch ? 1 : 0;
      if (bUnavail !== aUnavail) return bUnavail - aUnavail;
      if (b.isStarter !== a.isStarter) return b.isStarter ? 1 : -1;
      return a.playerName.localeCompare(b.playerName);
    });

  const riskAlerts = assessedEntries
    .filter(
      (e) =>
        e.confirmedInjury === null &&
        (e.medicalRiskLevel === 'alto' ||
          e.medicalRiskLevel === 'elevado' ||
          e.coachRiskLevel === 'alto' ||
          e.coachRiskLevel === 'elevado' ||
          e.medicalSignals.length > 0 ||
          e.coachSignals.length > 0),
    )
    .sort((a, b) => {
      const scoreA = Math.max(
        medicalRiskRank[a.medicalRiskLevel],
        medicalRiskRank[a.coachRiskLevel],
      );
      const scoreB = Math.max(
        medicalRiskRank[b.medicalRiskLevel],
        medicalRiskRank[b.coachRiskLevel],
      );
      if (scoreB !== scoreA) return scoreB - scoreA;
      if (b.isStarter !== a.isStarter) return b.isStarter ? 1 : -1;
      return a.playerName.localeCompare(b.playerName);
    });

  const divergences = assessedEntries
    .filter((e) => e.divergence.hasDivergence && e.confirmedInjury === null)
    .sort((a, b) => {
      const rankDiff =
        divergenceRank[b.divergence.level] - divergenceRank[a.divergence.level];
      if (rankDiff !== 0) return rankDiff;
      if (b.isStarter !== a.isStarter) return b.isStarter ? 1 : -1;
      return a.playerName.localeCompare(b.playerName);
    });

  const medicalIntelligence: StaffMedicalIntelligenceSummary = {
    confirmedSeniorInjuries,
    riskAlerts: riskAlerts.slice(0, 8),
    divergences: divergences.slice(0, 6),
    totalAssessed: assessedEntries.length,
    highOrElevatedRiskCount: riskAlerts.filter(
      (e) =>
        e.medicalRiskLevel === 'alto' ||
        e.medicalRiskLevel === 'elevado' ||
        e.coachRiskLevel === 'alto' ||
        e.coachRiskLevel === 'elevado',
    ).length,
    divergenceCount: divergences.length,
    hasFitnessCoach: Boolean(fitnessCoach),
    hasDoctor: Boolean(doctor),
    hasPhysio: Boolean(physio),
    medicalCapacityLabel: institutionalCapacity.levelLabel,
    medicalCapacitySummary: institutionalCapacity.summary,
    trainingLoadSummary: buildTrainingLoadAdvisorySummary(physicalLoadByPlayerId),
    playersInReconditioning: assessedEntries
      .filter((e) => Boolean(e.returnToPlay))
      .map((e) => ({
        playerId: e.playerId,
        playerName: e.playerName,
        phase: e.returnToPlay!.phase,
        sportClearance: e.returnToPlay!.sportClearance,
        recommendedMaxMinutes: e.returnToPlay!.recommendedMaxMinutes,
        reconditioningProgress: e.returnToPlay!.reconditioningProgress,
        summary: e.returnToPlay!.summary,
      })),
    behavioralHealthAlerts: seniorPlayers
      .map((p) => {
        const view = describePlayerMedicalBehaviorQualitative(p);
        if (!view.hasConcern) return null;
        return {
          playerId: p.id,
          playerName: p.name,
          tag: view.tag,
          summary: view.summary,
          urgency: view.urgency,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .slice(0, 6),
    advisoryOnly: true,
  };

  const injuredSeniorPlayers = confirmedSeniorInjuries.slice(0, 6).map((e) => {
    const f = e.confirmedInjury!;
    const status = f.unavailableForMatch ? 'indisponível' : 'desconforto confirmado';
    const ret = f.estimatedReturnLabel ? `, ${f.estimatedReturnLabel}` : '';
    return `${e.playerName} (${e.position}, fato confirmado: ${f.label} [${f.family}], ${status}${ret}, conf. ${e.medicalConfidence})`;
  });

  // Next scheduled fixture
  const nextFixture =
    [...state.fixtures]
      .filter(
        (f) =>
          !f.played &&
          (f.homeClubId === state.userClubId || f.awayClubId === state.userClubId),
      )
      .sort((a, b) => a.round - b.round)[0] || null;

  let nextMatchSummary: string | null = null;
  if (nextFixture) {
    const isHome = nextFixture.homeClubId === state.userClubId;
    const oppId = isHome ? nextFixture.awayClubId : nextFixture.homeClubId;
    const oppClub = state.clubs[oppId];
    const oppStanding = getLeagueStandingsRank(state, oppId);
    const oppPlayers = Object.values(state.players).filter(
      (p) => p.clubId === oppId && p.squadLevel !== 'youth',
    );
    const oppAvgOvr =
      oppPlayers.length > 0
        ? Math.round(oppPlayers.reduce((s, p) => s + p.overall, 0) / oppPlayers.length)
        : null;
    nextMatchSummary = `Rodada ${nextFixture.round}: vs ${oppClub?.name || oppId} (${isHome ? 'Mandante' : 'Visitante'})${
      oppStanding.position ? `, ${oppStanding.position}º colocado (${oppStanding.points} pts)` : ''
    }${oppAvgOvr ? `, OVR médio ${oppAvgOvr}` : ''}.`;
  }

  // Scouting data
  const activeMissions = (state.scoutingMissions || []).filter(
    (m) => m.status === 'ativa',
  ).length;
  const recentReports = (state.scoutReports || []).slice(-4).map((r) => {
    const pl = state.players[r.playerId];
    return pl
      ? `${pl.name} (${pl.position}, ${pl.age}a, OVR ${pl.overall}) — ${trimText(r.summary || 'observado', 75)}`
      : `Atleta observado (${r.playerId})`;
  });
  const nextOpponentIntel = nextFixture
    ? prepareNextMatchOpponentIntel(state, nextFixture.id)
    : null;
  const opponentIntelSummary = nextOpponentIntel
    ? formatOpponentIntelForStaffPrompt(
        nextOpponentIntel.report,
        nextOpponentIntel.interpretation,
      )
    : null;

  const weeklyWageBill =
    seniorPlayers.reduce((sum, p) => sum + p.wage, 0) +
    computeWeeklyStaffPayroll(state.owner).totalWeeklyStaffPayroll;

  const fanLeaderNpc = state.town?.npcs?.find((n) => n.role === 'Líder da Torcida');
  const fanApproval = fanLeaderNpc?.approval ?? state.town?.happiness ?? 70;

  // Data-grounded alerts (basis for authentic professional disagreements)
  const dataGroundedAlerts: string[] = [];
  if (state.owner.coach && tactics.formation !== state.owner.coach.preferredFormation) {
    dataGroundedAlerts.push(
      `Esquema atual (${tactics.formation}) diverge da formação preferida do técnico (${state.owner.coach.preferredFormation}).`,
    );
  }
  if (
    state.owner.coach?.style === 'Defesa Sólida' &&
    (tactics.mentality === 'ofensiva' || tactics.mentality === 'pressao_total')
  ) {
    dataGroundedAlerts.push(
      `Mentalidade atual (${tactics.mentality}) está mais exposta que o estilo ${state.owner.coach.style} do técnico.`,
    );
  }
  if (
    state.owner.coach?.style === 'Ofensivo' &&
    tactics.mentality === 'defensiva'
  ) {
    dataGroundedAlerts.push(
      `Mentalidade defensiva atual contrasta com a filosofia ofensiva de ${state.owner.coach.name}.`,
    );
  }
  if (outOfPositionDetails.length > 0) {
    dataGroundedAlerts.push(
      `${outOfPositionDetails.length} titular(es) improvisado(s) fora da posição natural: ${outOfPositionDetails.slice(0, 3).join('; ')}.`,
    );
  }
  if (fatiguedStarters.length > 0) {
    dataGroundedAlerts.push(
      `${fatiguedStarters.length} titular(es) abaixo de 76% de preparo físico (${fatiguedStarters.slice(0, 3).join('; ')}).`,
    );
  }
  if (tactics.pressing === 'gegenpress' && startersAvgFitness < 82) {
    dataGroundedAlerts.push(
      `Pressão gegenpress ativa com preparo médio dos titulares em ${startersAvgFitness}% — risco elevado de fadiga e queda no 2º tempo.`,
    );
  }
  if (thinPositions.length > 0) {
    dataGroundedAlerts.push(`Setores com baixa profundidade numérica: ${thinPositions.join(', ')}.`);
  }
  if (club.balance < 0) {
    dataGroundedAlerts.push(
      `Saldo financeiro negativo (${formatMoney(club.balance, false)}) limita contratações e exige disciplina salarial.`,
    );
  }
  if (expiringContracts.length > 0) {
    dataGroundedAlerts.push(
      `${expiringContracts.length} atleta(s) do elenco principal no último ano de contrato.`,
    );
  }
  if (lowMoralePlayers.length > 0) {
    dataGroundedAlerts.push(
      `Sinais de queda de moral em ${lowMoralePlayers.length} jogador(es): ${lowMoralePlayers.slice(0, 2).join(', ')}.`,
    );
  }

  if (confirmedSeniorInjuries.length > 0) {
    const unavailCount = confirmedSeniorInjuries.filter(
      (e) => e.confirmedInjury?.unavailableForMatch,
    ).length;
    dataGroundedAlerts.push(
      `Lesões profissionais confirmadas (${confirmedSeniorInjuries.length}, sendo ${unavailCount} indisponível(is)): ${injuredSeniorPlayers.slice(0, 3).join('; ')}.`,
    );
  }
  if (medicalIntelligence.highOrElevatedRiskCount > 0) {
    const topRiskLabels = medicalIntelligence.riskAlerts
      .slice(0, 3)
      .map((e) => {
        const fam = e.medicalSignals.find((s) => s.family)?.family;
        const famTag = fam ? ` [${fam}]` : '';
        return `${e.playerName} (risco estimado ${e.medicalRiskLevel}${famTag}, conf. ${e.medicalConfidence}, rec. ${e.medicalRecommendation})`;
      });
    dataGroundedAlerts.push(
      `Alertas médicos estimados (não são fatos confirmados): ${topRiskLabels.join('; ')}.`,
    );
  }
  if (medicalIntelligence.divergenceCount > 0) {
    const topDiv = medicalIntelligence.divergences
      .slice(0, 2)
      .map(
        (e) =>
          `${e.playerName} (DM: ${e.medicalRiskLevel}/${e.medicalRecommendation} vs Treinador: ${e.coachRiskLevel}/${e.coachRecommendation})`,
      );
    dataGroundedAlerts.push(
      `Divergências entre avaliação médica e treinador (${medicalIntelligence.divergenceCount}): ${topDiv.join('; ')}.`,
    );
  }

  // Missing data notes (explicit anti-hallucination guardrails)
  const missingDataNotes: string[] = [];
  if (standingsInfo.played === 0) {
    missingDataNotes.push('Nenhuma partida oficial do campeonato foi disputada nesta temporada ainda.');
  }
  if (!lastMatchSummary) {
    missingDataNotes.push('Não há relatório de último jogo oficial disponível.');
  }
  if (!nextMatchSummary) {
    missingDataNotes.push('Não há próxima partida agendada no calendário atual.');
  }
  if (topPerformers.length === 0) {
    missingDataNotes.push('Não existem estatísticas individuais de jogos oficiais nesta temporada ainda.');
  }
  if (injuredSeniorPlayers.length === 0 && injuredYouthPlayers.length === 0) {
    missingDataNotes.push('Não há lesões médicas registradas no momento.');
  }
  if (recentReports.length === 0 && activeMissions === 0) {
    missingDataNotes.push('Não há relatórios de olheiros concluídos ou missões de observação em andamento.');
  }

  return {
    generatedAtSeason: state.season,
    generatedAtRound: state.currentRound,
    club: {
      name: club.name,
      leagueName: standingsInfo.leagueName,
      position: standingsInfo.position,
      points: standingsInfo.points,
      goalDifference: standingsInfo.goalDifference,
      playedMatches: standingsInfo.played,
      recentForm: standingsInfo.form,
      fanApproval,
      balance: club.balance,
      transferBudget: club.transferBudget,
      weeklyWageBill,
      transferWindowOpen: marketRule.allowed,
      transferWindowLabel: marketRule.allowed ? 'Aberta' : 'Fechada',
      facilitiesLevel: club.facilities?.training ?? 2,
      healthParkLevel: state.town?.projects?.healthPark ?? 1,
    },
    tactics: {
      formation: tactics.formation,
      mentality: tactics.mentality,
      defensiveLine: tactics.defensiveLine,
      pressing: tactics.pressing,
      passing: tactics.passingStyle,
      tempo: tactics.tempo,
      width: tactics.width,
      delegateLineupToCoach: Boolean(state.owner?.delegateLineupToCoach),
      attackScore: metrics.attackPower,
      midfieldScore: metrics.midfieldControl,
      defenseScore: metrics.defenseSolidity,
      cohesionScore: metrics.tacticalFit,
      outOfPositionCount: outOfPositionDetails.length,
      outOfPositionDetails,
    },
    squadSummary: {
      seniorCount: seniorPlayers.length,
      youthCount: youthPlayers.length,
      averageAge: avgAge,
      averageOverall: avgOverall,
      startersAverageFitness: startersAvgFitness,
      fatiguedStarters,
      fatiguedBenchOrSquad,
      injuredSeniorPlayers,
      injuredYouthPlayers,
      medicalIntelligence,
      goalkeepers,
      thinPositions,
      expiringContracts,
      lowMoralePlayers,
      topPerformers,
      keyStarters,
    },
    lastMatchSummary,
    nextMatchSummary,
    scoutingSummary: {
      activeMissions,
      completedReports: (state.scoutReports || []).length,
      observedPlayersCount: (state.observedPlayerIds || []).length,
      highlights: recentReports,
      opponentIntelSummary,
    },
    dataGroundedAlerts,
    missingDataNotes,
  };
}

/**
 * Generates contextual quick-topic suggestions tailored strictly to each real staff member's specialty.
 */
export function getStaffContextualQuickTopics(
  state: GameState,
  staffId: string,
): Array<{ id: string; label: string; prompt: string }> {
  const member = resolveStaffMember(state, staffId);
  if (!member) return [];
  const snap = buildStaffContextSnapshot(state, staffId);

  if (member.kind === 'coach') {
    return [
      {
        id: 'tactical_review',
        label: 'Avaliar esquema e tática',
        prompt: `Como você avalia o nosso esquema ${snap.tactics.formation} com mentalidade ${snap.tactics.mentality} neste momento? O que você ajustaria?`,
      },
      {
        id: 'last_or_next_match',
        label: snap.lastMatchSummary ? 'Analisar último jogo' : 'Preparar próxima partida',
        prompt: snap.lastMatchSummary
          ? 'Qual foi sua leitura técnica do nosso último jogo? Onde evoluímos e onde precisamos corrigir?'
          : 'Como devemos preparar o time taticamente para a próxima partida do calendário?',
      },
      {
        id: 'lineup_challenge',
        label: 'Questionar escalação',
        prompt:
          'Você concorda com os 11 titulares atuais ou vê algum jogador fora de posição ou merecendo chance no time?',
      },
      {
        id: 'squad_and_youth',
        label: 'Uso da base e elenco',
        prompt:
          'Como estamos usando o elenco e os garotos da base hoje? Falta alguma peça para seu modelo de jogo?',
      },
    ];
  }

  switch (member.employeeRole) {
    case 'Preparador Físico':
      return [
        {
          id: 'fatigue_check',
          label: 'Diagnóstico físico dos titulares',
          prompt:
            'Qual é a situação física real dos nossos titulares hoje? Algum atleta preocupa por fadiga ou risco de lesão?',
        },
        {
          id: 'pressing_load',
          label: 'Carga de treinos e pressão',
          prompt: `O elenco aguenta manter pressão ${snap.tactics.pressing === 'padrao' ? 'padrão' : snap.tactics.pressing === 'contencao' ? 'de contenção' : 'gegenpress'} e ritmo ${snap.tactics.tempo === 'padrao' ? 'padrão' : snap.tactics.tempo} nos próximos jogos ou precisamos segurar a carga?`,
        },
        {
          id: 'rotation_plan',
          label: 'Sugestão de rotação',
          prompt:
            'Quem você recomendaria poupar ou dosar minutos para chegarmos inteiros na sequência da temporada?',
        },
        {
          id: 'medical_structure',
          label: 'Estrutura e prevenção',
          prompt:
            'Nossa estrutura de saúde e preparação física atende bem o grupo ou temos gargalos de recuperação?',
        },
      ];
    case 'Médico do Clube':
      return [
        {
          id: 'clinical_status',
          label: 'Quadro clínico atual',
          prompt: 'Como está o quadro clínico confirmado do elenco e quais casos exigem mais cautela?',
        },
        {
          id: 'medical_capacity',
          label: 'Capacidade médica do clube',
          prompt: 'Nossa equipe de saúde e infraestrutura oferecem precisão e recuperação suficientes para a temporada?',
        },
        {
          id: 'return_clearance',
          label: 'Critérios de alta clínica',
          prompt: 'Quem está perto da alta médica e quais precauções devemos observar no retorno ao futebol?',
        },
      ];
    case 'Fisioterapeuta':
      return [
        {
          id: 'reconditioning_status',
          label: 'Atletas em recondicionamento',
          prompt: 'Quais atletas estão em transição pós-lesão e qual o limite recomendado de minutos?',
        },
        {
          id: 'recurrence_watch',
          label: 'Risco de recorrência',
          prompt: 'Quais jogadores com histórico recente precisam de cuidado redobrado para evitar recaída?',
        },
        {
          id: 'rehab_structure',
          label: 'Estrutura de reabilitação',
          prompt: 'Nossa estrutura de recuperação está adequada para acelerar a transição segura ao campo?',
        },
      ];

    case 'Chefe de Olheiros':
      return [
        {
          id: 'squad_gaps',
          label: 'Carências do elenco',
          prompt:
            'Pelo mapeamento do nosso elenco atual, quais posições são prioridade real de reforço ou reposição?',
        },
        {
          id: 'scouting_status',
          label: 'Relatórios e observações',
          prompt:
            'Como está o trabalho de observação hoje? Há algum alvo monitorado ou jovem da base que mereça atenção?',
        },
        {
          id: 'profile_fit',
          label: 'Perfil ideal para o esquema',
          prompt: `Que perfil de jogador devemos buscar para encaixar no esquema ${snap.tactics.formation} e no orçamento atual do clube?`,
        },
        {
          id: 'next_opponent_read',
          label: 'Leitura do adversário',
          prompt:
            'O que podemos observar sobre a força do próximo adversário e os cuidados necessários no confronto?',
        },
      ];

    case 'Diretor de Futebol':
      return [
        {
          id: 'squad_balance',
          label: 'Balanço geral do elenco',
          prompt:
            'Qual é seu diagnóstico executivo sobre o equilíbrio do nosso elenco, contratos e ambiente de vestiário?',
        },
        {
          id: 'contracts_priority',
          label: 'Renovações e contratos',
          prompt:
            'Quais situações contratuais precisam de atenção imediata para não perdermos jogadores importantes?',
        },
        {
          id: 'market_strategy',
          label: 'Estratégia de mercado',
          prompt: `Com a janela ${snap.club.transferWindowLabel.toLowerCase()} e nosso orçamento atual, qual deve ser a prioridade no mercado?`,
        },
        {
          id: 'coach_alignment',
          label: 'Alinhamento esportivo',
          prompt:
            'Você enxerga alinhamento entre o projeto do clube, o elenco montado e o trabalho do técnico principal?',
        },
      ];

    case 'Diretor Financeiro':
      return [
        {
          id: 'cash_diagnosis',
          label: 'Saúde financeira e caixa',
          prompt:
            'Qual é o diagnóstico real do caixa e da folha salarial do clube hoje? Temos margem de segurança?',
        },
        {
          id: 'transfer_capacity',
          label: 'Margem para contratações',
          prompt:
            'Quanto podemos investir com responsabilidade na próxima janela sem comprometer o fluxo de caixa?',
        },
        {
          id: 'payroll_risk',
          label: 'Risco na folha salarial',
          prompt:
            'Nossa folha semanal está compatível com a divisão atual ou precisamos enxugar custos antes de renovar contratos?',
        },
        {
          id: 'sustainability_plan',
          label: 'Plano de sustentabilidade',
          prompt:
            'Quais decisões financeiras mais inteligentes devemos priorizar nas próximas rodadas?',
        },
      ];

    case 'Diretor de Base':
      return [
        {
          id: 'youth_readiness',
          label: 'Jovens prontos para subir',
          prompt:
            'Quais atletas das categorias de base estão mais próximos de integrar o elenco principal nesta temporada?',
        },
        {
          id: 'youth_pipeline',
          label: 'Saúde da formação',
          prompt:
            'Como você avalia a qualidade atual da nossa base e quais posições precisamos reforçar na captação juvenil?',
        },
        {
          id: 'youth_transition',
          label: 'Transição ao profissional',
          prompt:
            'Que cuidados devemos ter para integrar jovens sem queimar etapas nem sobrecarregar o elenco?',
        },
      ];

    case 'Diretor de Marketing':
    default:
      return [
        {
          id: 'fan_pulse',
          label: 'Termômetro da torcida',
          prompt:
            'Como está a percepção da arquibancada em relação ao time e à nossa gestão nesta temporada?',
        },
        {
          id: 'club_identity',
          label: 'Identidade e base',
          prompt:
            'Como o uso de jovens da casa e o estilo de jogo podem fortalecer o vínculo com a torcida e patrocinadores?',
        },
        {
          id: 'commercial_growth',
          label: 'Receitas e engajamento',
          prompt:
            'O que mais ajuda hoje a elevar engajamento da torcida e atratividade comercial do clube?',
        },
        {
          id: 'crisis_or_momentum',
          label: 'Gestão de momento',
          prompt:
            'Considerando nossa campanha atual, qual postura institucional melhor protege a imagem do clube?',
        },
      ];
  }
}

export function createEmptyStaffAISystemState(): StaffAISystemState {
  return {
    version: STAFF_AI_VERSION,
    conversations: {},
    recommendations: [],
    meetings: [],
  };
}

export function createInitialStaffConversation(
  state: GameState,
  member: CoachingStaffMemberDescriptor,
): StaffAIConversationState {
  return {
    version: STAFF_AI_VERSION,
    staffId: member.staffId,
    personName: member.name,
    staffRole: member.roleLabel,
    compactedArchiveSummary: '',
    totalCompactedCount: 0,
    memories: [],
    recentTranscript: [],
    lastInteractionSeason: state.season,
    lastInteractionRound: state.currentRound,
  };
}

/**
 * Migrates any legacy or current `GameState` to ensure `staffAI` exists and stays
 * synchronized with the current coach/staff roster without losing saved history.
 * If a new head coach has been hired, isolates the previous coach's personal thread.
 */
export function migrateStaffAIState(state: GameState): GameState {
  const existing = state.staffAI;
  const members = getClubStaffMembers(state);

  if (!existing) {
    return {
      ...state,
      staffAI: createEmptyStaffAISystemState(),
    };
  }

  let changed = false;
  const nextConversations: Record<string, StaffAIConversationState> = {
    ...(existing.conversations || {}),
  };

  // Isolate memory whenever a different person now holds any coaching or executive staff role
  for (const currentMember of members) {
    const existingConv = nextConversations[currentMember.staffId];
    if (existingConv && existingConv.personName !== currentMember.name) {
      const archiveKey = `${currentMember.staffId}__former_${normalizePromptKey(existingConv.personName).replace(/\s+/g, '_')}`;
      nextConversations[archiveKey] = existingConv;
      nextConversations[currentMember.staffId] = createInitialStaffConversation(state, currentMember);
      changed = true;
    }
  }

  // Ensure version & arrays are safe on legacy/partial saves
  const recommendations = Array.isArray(existing.recommendations)
    ? existing.recommendations.slice(-MAX_STORED_RECOMMENDATIONS)
    : [];
  const meetings = Array.isArray(existing.meetings)
    ? existing.meetings.slice(-MAX_STORED_MEETINGS)
    : [];

  if (
    !changed &&
    existing.version === STAFF_AI_VERSION &&
    existing.conversations &&
    Array.isArray(existing.recommendations) &&
    Array.isArray(existing.meetings)
  ) {
    return state;
  }

  return {
    ...state,
    staffAI: {
      version: STAFF_AI_VERSION,
      conversations: nextConversations,
      recommendations,
      meetings,
    },
  };
}

export function getOrCreateStaffConversation(
  state: GameState,
  staffId: string,
): StaffAIConversationState {
  const member = resolveStaffMember(state, staffId);
  const existing = state.staffAI?.conversations?.[staffId];
  if (existing && (!member || existing.personName === member.name)) {
    return existing;
  }
  if (member) {
    return createInitialStaffConversation(state, member);
  }
  return {
    version: STAFF_AI_VERSION,
    staffId,
    personName: 'Integrante da Comissão',
    staffRole: 'Comissão Técnica',
    compactedArchiveSummary: '',
    totalCompactedCount: 0,
    memories: [],
    recentTranscript: [],
    lastInteractionSeason: state.season,
    lastInteractionRound: state.currentRound,
  };
}

/**
 * Compacts older staff memories and transcripts so saved state and prompt tokens stay strictly bounded.
 */
export function summarizeAndCompactStaffMemory(
  conversation: StaffAIConversationState,
): StaffAIConversationState {
  let memories = [...conversation.memories];
  let archive = conversation.compactedArchiveSummary || '';
  let totalCompacted = conversation.totalCompactedCount || 0;

  if (memories.length > MAX_ACTIVE_MEMORIES_PER_STAFF) {
    const sortedByKeepPriority = [...memories].sort((a, b) => {
      if (b.season !== a.season) return b.season - a.season;
      if (b.round !== a.round) return b.round - a.round;
      return b.importance - a.importance;
    });
    const kept = sortedByKeepPriority.slice(0, MAX_ACTIVE_MEMORIES_PER_STAFF);
    const keptIds = new Set(kept.map((m) => m.id));
    const overflow = memories.filter((m) => !keptIds.has(m.id));
    const snippets = overflow
      .map((m) => `T${m.season}R${m.round}: ${trimText(m.summary, 68)}`)
      .join(' | ');
    const merged = archive ? `${archive} | ${snippets}` : snippets;
    archive =
      merged.length > MAX_COMPACTED_ARCHIVE_CHARS
        ? `…${merged.slice(merged.length - (MAX_COMPACTED_ARCHIVE_CHARS - 1))}`
        : merged;
    totalCompacted += overflow.length;
    memories = kept.sort((a, b) => a.season - b.season || a.round - b.round);
  }

  const recentTranscript = conversation.recentTranscript.slice(-MAX_RECENT_TRANSCRIPT);

  return {
    ...conversation,
    memories,
    recentTranscript,
    compactedArchiveSummary: archive,
    totalCompactedCount: totalCompacted,
  };
}

function appendStaffMemory(
  conversation: StaffAIConversationState,
  entry: Omit<StaffAIMemoryEntry, 'id'>,
  idMeta: { nowMs: number; suffix: string },
): StaffAIConversationState {
  const cleaned = trimText(entry.summary, 195);
  if (!cleaned) return conversation;
  const duplicate = conversation.memories.some(
    (m) =>
      m.season === entry.season &&
      m.round === entry.round &&
      normalizePromptKey(m.summary) === normalizePromptKey(cleaned),
  );
  if (duplicate) return conversation;

  const nextEntry: StaffAIMemoryEntry = {
    ...entry,
    id: `smem_${conversation.staffId}_${entry.season}_${entry.round}_${idMeta.nowMs}_${idMeta.suffix}`,
    summary: cleaned,
    importance: clamp(Math.round(entry.importance), 1, 10),
  };

  return summarizeAndCompactStaffMemory({
    ...conversation,
    memories: [...conversation.memories, nextEntry],
  });
}

function applyBoundedStaffTrustDelta(
  state: GameState,
  staffId: string,
  delta: number,
): { nextState: GameState; effectLabel: string | null } {
  const safeDelta = clamp(Math.round(delta), -2, 2);
  if (safeDelta === 0) return { nextState: state, effectLabel: null };

  if (staffId === COACH_CONTACT_ID) {
    const prevTrust = state.owner.coach.trust ?? 76;
    const nextTrust = clamp(prevTrust + safeDelta, 10, 98);
    if (nextTrust === prevTrust) return { nextState: state, effectLabel: null };
    return {
      nextState: {
        ...state,
        owner: {
          ...state.owner,
          coach: {
            ...state.owner.coach,
            trust: nextTrust,
          },
        },
      },
      effectLabel: `Confiança profissional de ${state.owner.coach.name} ${safeDelta > 0 ? `+${nextTrust - prevTrust}` : `${nextTrust - prevTrust}`} (${nextTrust}%).`,
    };
  }

  const empIdx = state.owner.staff.findIndex((e) => e.id === staffId);
  if (empIdx < 0) return { nextState: state, effectLabel: null };
  const emp = state.owner.staff[empIdx];
  const nextTrust = clamp(emp.trust + safeDelta, 10, 98);
  if (nextTrust === emp.trust) return { nextState: state, effectLabel: null };
  const nextStaff = state.owner.staff.map((e, i) =>
    i === empIdx ? { ...e, trust: nextTrust } : e,
  );
  return {
    nextState: {
      ...state,
      owner: {
        ...state.owner,
        staff: nextStaff,
      },
    },
    effectLabel: `Confiança profissional de ${emp.name} ${safeDelta > 0 ? `+${nextTrust - emp.trust}` : `${nextTrust - emp.trust}`} (${nextTrust}%).`,
  };
}

/**
 * Records whether the manager accepted or rejected an advisory recommendation from staff.
 * Updates recommendation status + persistent staff memory + tiny bounded trust feedback.
 * NEVER directly mutates tactics, lineups, training, fitness, finances, or attributes.
 */
export function recordStaffRecommendationDecision(
  state: GameState,
  recommendationId: string,
  decision: Exclude<StaffRecommendationStatus, 'pendente'>,
): GameState {
  const migrated = migrateStaffAIState(state);
  const sys = migrated.staffAI!;
  const rec = sys.recommendations.find((r) => r.id === recommendationId);
  if (!rec || rec.status === decision) return migrated;

  const updatedRecommendations = sys.recommendations.map((r) =>
    r.id === recommendationId
      ? {
          ...r,
          status: decision,
          decidedSeason: state.season,
          decidedRound: state.currentRound,
        }
      : r,
  );

  const conv = getOrCreateStaffConversation(migrated, rec.staffId);
  const updatedConv = appendStaffMemory(
    conv,
    {
      season: state.season,
      round: state.currentRound,
      category: decision === 'aceita' ? 'decisao_aceita' : 'decisao_rejeitada',
      summary:
        decision === 'aceita'
          ? `Gestor acolheu recomendação sobre "${trimText(rec.topic, 50)}": ${trimText(rec.summary, 110)}`
          : `Gestor optou por não seguir recomendação sobre "${trimText(rec.topic, 50)}": ${trimText(rec.summary, 110)}`,
      sentiment: decision === 'aceita' ? 'positivo' : 'neutro',
      importance: decision === 'aceita' ? 7 : 6,
    },
    {
      nowMs: state.season * 1000 + state.currentRound,
      suffix: `${recommendationId}_${decision}`,
    },
  );

  const trustShift = decision === 'aceita' ? 2 : -1;
  const { nextState: withTrust } = applyBoundedStaffTrustDelta(
    migrated,
    rec.staffId,
    trustShift,
  );

  return {
    ...withTrust,
    staffAI: {
      ...sys,
      conversations: {
        ...sys.conversations,
        [rec.staffId]: updatedConv,
      },
      recommendations: updatedRecommendations,
    },
  };
}

function buildRoleSpecificContextLines(
  state: GameState,
  member: CoachingStaffMemberDescriptor,
  snap: StaffContextSnapshot,
): string[] {
  const common = [
    `Clube: ${snap.club.name} (${snap.club.leagueName}) | T${snap.generatedAtSeason} R${snap.generatedAtRound}`,
    `Tabela: ${snap.club.position ? `${snap.club.position}º (${snap.club.points} pts, SG ${snap.club.goalDifference ?? 0}, ${snap.club.playedMatches}J)` : 'Ainda sem classificação'} | Forma: ${snap.club.recentForm}`,
    `Último jogo: ${snap.lastMatchSummary || 'Nenhum disputado ainda'}`,
    `Próximo jogo: ${snap.nextMatchSummary || 'Não agendado'}`,
    `Elenco: ${snap.squadSummary.seniorCount} prof. (idade média ${snap.squadSummary.averageAge}, OVR médio ${snap.squadSummary.averageOverall}) + ${snap.squadSummary.youthCount} base`,
  ];

  const formatSignals = (signals: StaffMedicalSignalSummary[]): string =>
    signals.length > 0
      ? signals
          .slice(0, 2)
          .map((s) => `${s.label}${s.family ? ` [${s.family}]` : ''}`)
          .join(', ')
      : 'nenhum sinal suspeito';

  const medIntel = snap.squadSummary.medicalIntelligence;
  const medRiskLines = medIntel.riskAlerts
    .slice(0, 4)
    .map(
      (e) =>
        `${e.playerName} (${e.position}: cond. ${e.medicalConditionBand}, risco ${e.medicalRiskLevel}, conf. ${e.medicalConfidence}, sinais: ${formatSignals(e.medicalSignals)}, rec. ${e.medicalRecommendation})`,
    );
  const coachRiskLines = medIntel.riskAlerts
    .slice(0, 4)
    .map(
      (e) =>
        `${e.playerName} (${e.position}: cond. ${e.coachConditionBand}, risco ${e.coachRiskLevel}, conf. ${e.coachConfidence}, sinais: ${formatSignals(e.coachSignals)}, rec. ${e.coachRecommendation})`,
    );
  const divergenceLines = medIntel.divergences
    .slice(0, 3)
    .map(
      (e) =>
        `${e.playerName} (${e.divergence.level}: DM ${e.medicalRiskLevel}/${e.medicalRecommendation} vs Treinador ${e.coachRiskLevel}/${e.coachRecommendation})`,
    );

  if (member.kind === 'coach') {
    return [
      ...common,
      `Tática atual: ${snap.tactics.formation} | Mentalidade ${snap.tactics.mentality} | Linha ${snap.tactics.defensiveLine} | Pressão ${snap.tactics.pressing} | Passe ${snap.tactics.passing} | Ritmo ${snap.tactics.tempo} | Largura ${snap.tactics.width}`,
      `Escalação delegada ao técnico: ${snap.tactics.delegateLineupToCoach ? 'Sim' : 'Não (gestor define manualmente)'}`,
      `Notas setoriais: Ataque ${snap.tactics.attackScore}, Meio ${snap.tactics.midfieldScore}, Defesa ${snap.tactics.defenseScore}, Coesão ${snap.tactics.cohesionScore}/100`,
      `Improvisados: ${snap.tactics.outOfPositionDetails.length > 0 ? snap.tactics.outOfPositionDetails.join('; ') : 'Nenhum'}`,
      `Titulares de referência: ${snap.squadSummary.keyStarters.join('; ') || 'Sem dados'}`,
      `Goleiros: ${snap.squadSummary.goalkeepers.join('; ') || 'Sem goleiro listado'}`,
      `Destaques na temporada: ${snap.squadSummary.topPerformers.join('; ') || 'Sem jogos oficiais ainda'}`,
      `Desgaste físico nos titulares: média ${snap.squadSummary.startersAverageFitness}% | Fadigados: ${snap.squadSummary.fatiguedStarters.join('; ') || 'Nenhum'}`,
      `Lesões profissionais ativas (confirmadas): ${snap.squadSummary.injuredSeniorPlayers.join('; ') || 'Nenhuma lesão profissional ativa'}`,
      `Retorno/recondicionamento pós-lesão (consultivo): ${
        medIntel.playersInReconditioning && medIntel.playersInReconditioning.length > 0
          ? medIntel.playersInReconditioning
              .slice(0, 4)
              .map((r) => `${r.playerName} (${r.reconditioningProgress}%, sugestão até ${r.recommendedMaxMinutes} min)`)
              .join('; ')
          : 'Nenhum atleta em transição pós-lesão'
      }`,
      `Percepção física do treinador (estimativas): ${coachRiskLines.join('; ') || 'Sem alertas relevantes'}`,
      `Divergências médico vs treinador: ${divergenceLines.join('; ') || 'Avaliações alinhadas'}`,
      `Sinais comportamentais ligados à saúde: ${
        medIntel.behavioralHealthAlerts && medIntel.behavioralHealthAlerts.length > 0
          ? medIntel.behavioralHealthAlerts
              .slice(0, 4)
              .map((a) => `${a.playerName} (${a.tag})`)
              .join('; ')
          : 'Nenhum alerta comportamental pós-lesão'
      }`,
      `Moral baixa no elenco: ${snap.squadSummary.lowMoralePlayers.join('; ') || 'Nenhum'}`,
    ];
  }

  switch (member.employeeRole) {
    case 'Preparador Físico':
      return [
        ...common,
        `Preparo físico médio dos titulares: ${snap.squadSummary.startersAverageFitness}%`,
        `Titulares fadigados (<76%): ${snap.squadSummary.fatiguedStarters.join('; ') || 'Nenhum'}`,
        `Reservas fadigados (<72%): ${snap.squadSummary.fatiguedBenchOrSquad.join('; ') || 'Nenhum'}`,
        `Lesões profissionais ativas (confirmadas): ${snap.squadSummary.injuredSeniorPlayers.join('; ') || 'Nenhuma lesão profissional ativa'}`,
        `Lesões registradas (base): ${snap.squadSummary.injuredYouthPlayers.join('; ') || 'Nenhuma lesão ativa'}`,
        `Recondicionamento pós-lesão (transição física): ${
          medIntel.playersInReconditioning && medIntel.playersInReconditioning.length > 0
            ? medIntel.playersInReconditioning
                .slice(0, 4)
                .map((r) => `${r.playerName} (${r.reconditioningProgress}%, até ${r.recommendedMaxMinutes} min)`)
                .join('; ')
            : 'Nenhum atleta em recondicionamento'
        }`,
        `Avaliações médicas (estimativas consultivas, não fatos): ${medRiskLines.join('; ') || 'Nenhum alerta relevante'}`,
        `Percepção do treinador (comparativo consultivo): ${coachRiskLines.join('; ') || 'Sem alertas relevantes'}`,
        `Divergências médico vs treinador: ${divergenceLines.join('; ') || 'Avaliações alinhadas'}`,
        `Gestão preventiva de carga (treino, consultivo): ${
          (() => {
            const loadSum = medIntel.trainingLoadSummary;
            if (!loadSum) return 'Sem recomendações adicionais';
            const regen = loadSum.playersNeedingRegenerative.length;
            const red = loadSum.playersNeedingReducedLoad.length;
            if (regen === 0 && red === 0) return 'Elenco liberado para carga normal';
            return `${regen} em orientação regenerativa, ${red} com recomendação de carga reduzida`;
          })()
        }`,
        `Exigência tática atual: Pressão ${snap.tactics.pressing}, Ritmo ${snap.tactics.tempo}, Mentalidade ${snap.tactics.mentality}`,
        `Infraestrutura: CT nível ${snap.club.facilitiesLevel} | Parque de Saúde nível ${snap.club.healthParkLevel}`,
        `Capacidade médica institucional: ${medIntel.medicalCapacitySummary || 'Sem resumo disponível'}`,
        `Titulares-chave: ${snap.squadSummary.keyStarters.join('; ')}`,
      ];

    case 'Médico do Clube':
      return [
        ...common,
        `Capacidade médica institucional: ${medIntel.medicalCapacitySummary || 'Sem resumo disponível'}`,
        `Lesões profissionais ativas (confirmadas): ${snap.squadSummary.injuredSeniorPlayers.join('; ') || 'Nenhuma lesão profissional ativa'}`,
        `Avaliações médicas (estimativas consultivas, não certezas absolutas): ${medRiskLines.join('; ') || 'Nenhum alerta relevante'}`,
        `Sinais comportamentais pós-lesão: ${
          medIntel.behavioralHealthAlerts && medIntel.behavioralHealthAlerts.length > 0
            ? medIntel.behavioralHealthAlerts.slice(0, 4).map((a) => `${a.playerName} (${a.tag})`).join('; ')
            : 'Nenhum alerta relevante'
        }`,
        `Percepção do treinador (comparativo consultivo): ${coachRiskLines.join('; ') || 'Sem alertas relevantes'}`,
        `Divergências médico vs treinador: ${divergenceLines.join('; ') || 'Avaliações alinhadas'}`,
        `Infraestrutura: CT nível ${snap.club.facilitiesLevel} | Parque de Saúde nível ${snap.club.healthParkLevel}`,
      ];

    case 'Fisioterapeuta':
      return [
        ...common,
        `Capacidade médica institucional: ${medIntel.medicalCapacitySummary || 'Sem resumo disponível'}`,
        `Recondicionamento pós-lesão (transição física): ${
          medIntel.playersInReconditioning && medIntel.playersInReconditioning.length > 0
            ? medIntel.playersInReconditioning
                .slice(0, 5)
                .map((r) => `${r.playerName} (${r.reconditioningProgress}%, até ${r.recommendedMaxMinutes} min)`)
                .join('; ')
            : 'Nenhum atleta em recondicionamento'
        }`,
        `Sinais comportamentais pós-lesão: ${
          medIntel.behavioralHealthAlerts && medIntel.behavioralHealthAlerts.length > 0
            ? medIntel.behavioralHealthAlerts.slice(0, 4).map((a) => `${a.playerName} (${a.tag})`).join('; ')
            : 'Nenhum alerta relevante'
        }`,
        `Lesões profissionais ativas (confirmadas): ${snap.squadSummary.injuredSeniorPlayers.join('; ') || 'Nenhuma lesão profissional ativa'}`,
        `Avaliações médicas (estimativas consultivas): ${medRiskLines.join('; ') || 'Nenhum alerta relevante'}`,
        `Infraestrutura: CT nível ${snap.club.facilitiesLevel} | Parque de Saúde nível ${snap.club.healthParkLevel}`,
      ];

    case 'Chefe de Olheiros':
      return [
        ...common,
        `Setores com carência numérica (<2 atletas): ${snap.squadSummary.thinPositions.join(', ') || 'Nenhum setor crítico'}`,
        `Goleiros atuais: ${snap.squadSummary.goalkeepers.join('; ') || 'Nenhum'}`,
        `Improvisações atuais: ${snap.tactics.outOfPositionDetails.join('; ') || 'Nenhuma'}`,
        `Esquema atual: ${snap.tactics.formation} (${snap.tactics.mentality}) | Base disponível: ${snap.squadSummary.youthCount} jovens`,
        `Observação: ${snap.scoutingSummary.activeMissions} missão(ões) ativa(s), ${snap.scoutingSummary.completedReports} relatório(s), ${snap.scoutingSummary.observedPlayersCount} observado(s)`,
        `Destaques observados: ${snap.scoutingSummary.highlights.join(' | ') || 'Nenhum relatório concluído'}`,
        snap.scoutingSummary.opponentIntelSummary
          ? `Observação do próximo adversário (consultivo): ${snap.scoutingSummary.opponentIntelSummary}`
          : 'Observação do próximo adversário: sem jogo agendado ou sem dados observáveis.',
        `Janela de transferências: ${snap.club.transferWindowLabel} | Orçamento de transferências: ${formatMoney(snap.club.transferBudget, false)}`,
      ];

    case 'Diretor de Futebol':
      return [
        ...common,
        `Esquema atual: ${snap.tactics.formation} | Técnico: ${state.owner.coach.name} (${state.owner.coach.style}, pref. ${state.owner.coach.preferredFormation}, confiança ${state.owner.coach.trust ?? 76}%)`,
        `Carências de elenco: ${snap.squadSummary.thinPositions.join(', ') || 'Cobertura equilibrada'}`,
        `Contratos no último ano: ${snap.squadSummary.expiringContracts.join('; ') || 'Nenhum'}`,
        `Atletas com moral baixa: ${snap.squadSummary.lowMoralePlayers.join('; ') || 'Nenhum'}`,
        `Acompanhamento saúde/comportamento (diretoria): ${
          medIntel.behavioralHealthAlerts && medIntel.behavioralHealthAlerts.length > 0
            ? medIntel.behavioralHealthAlerts.slice(0, 4).map((a) => `${a.playerName} (${a.tag})`).join('; ')
            : 'Sem situações médicas críticas no vestiário'
        }`,
        `Janela: ${snap.club.transferWindowLabel} | Saldo ${formatMoney(snap.club.balance, false)} | Orçamento transferências ${formatMoney(snap.club.transferBudget, false)} | Folha ${formatMoney(snap.club.weeklyWageBill, false)}/sem`,
        `Destaques de campo: ${snap.squadSummary.topPerformers.join('; ') || 'Ainda sem jogos oficiais'}`,
      ];

    case 'Diretor Financeiro':
      return [
        ...common,
        `Saldo atual em caixa: ${formatMoney(snap.club.balance, false)}`,
        `Orçamento de transferências: ${formatMoney(snap.club.transferBudget, false)}`,
        `Folha salarial semanal total (elenco + comissão): ${formatMoney(snap.club.weeklyWageBill, false)}/sem`,
        `Janela de transferências: ${snap.club.transferWindowLabel}`,
        `Contratos no último ano: ${snap.squadSummary.expiringContracts.join('; ') || 'Nenhum'}`,
        `Aprovação da torcida: ${snap.club.fanApproval}% | CT nível ${snap.club.facilitiesLevel}`,
      ];

    case 'Diretor de Base':
      return [
        ...common,
        `Jovens na academia: ${snap.squadSummary.youthCount} | Profissionais no elenco: ${snap.squadSummary.seniorCount} (média ${snap.squadSummary.averageAge} anos)`,
        `Setores carentes no time principal: ${snap.squadSummary.thinPositions.join(', ') || 'Nenhum'}`,
        `Lesões registradas na base: ${snap.squadSummary.injuredYouthPlayers.join('; ') || 'Nenhuma'}`,
        `Estrutura de base/CT nível ${snap.club.facilitiesLevel} | Saldo do clube: ${formatMoney(snap.club.balance, false)}`,
      ];

    case 'Diretor de Marketing':
    default:
      return [
        ...common,
        `Aprovação atual da torcida: ${snap.club.fanApproval}%`,
        `Destaques do elenco na temporada: ${snap.squadSummary.topPerformers.join('; ') || 'Temporada em início'}`,
        `Jovens na base: ${snap.squadSummary.youthCount} | Saldo do clube: ${formatMoney(snap.club.balance, false)}`,
        `Técnico atual: ${state.owner.coach.name} (${state.owner.coach.style})`,
      ];
  }
}

export function buildStaffDialoguePromptPayload(
  state: GameState,
  staffId: string,
  userMessage: string,
): {
  systemInstruction: string;
  prompt: string;
  identity: StaffProfessionalIdentity;
  snapshot: StaffContextSnapshot;
  member: CoachingStaffMemberDescriptor;
} | null {
  const member = resolveStaffMember(state, staffId);
  const identity = deriveStaffProfessionalIdentity(state, staffId);
  if (!member || !identity) return null;

  const snap = buildStaffContextSnapshot(state, staffId);
  const conv = getOrCreateStaffConversation(state, staffId);
  const staffRecs = (state.staffAI?.recommendations || [])
    .filter((r) => r.staffId === staffId)
    .slice(-5);

  const ceoName = state.owner.name || 'CEO';
  const ceoTitle = state.owner.roleTitle || 'CEO & Proprietário';

  const systemInstruction = [
    `Você interpreta ${identity.name}, ${identity.roleLabel} do ${snap.club.name} no simulador de gestão de futebol Diretoria, em conversa com ${ceoName} (${ceoTitle} do clube).`,
    `Fale SEMPRE em português do Brasil, em 1ª pessoa, com postura profissional coerente com seu cargo, departamento e especialidade.`,
    `IDENTIDADE PROFISSIONAL:`,
    `- Perfil: ${identity.personalityLabel} — ${identity.personalityDescription}`,
    `- Especialidade: ${identity.formationAndSpecialty}`,
    `- Filosofia: ${identity.workPhilosophy}`,
    `- Experiência: ${identity.professionalExperience}`,
    `- Preferências metodológicas: ${identity.methodologicalPreferences.join('; ')}`,
    `- Liderança: ${identity.leadershipProfile}`,
    `- Relação com o CEO: ${identity.relationWithManager}`,
    `- Comunicação: ${identity.communicationStyle}`,
    `REGRAS INEGOCIÁVEIS:`,
    `1. Responda estritamente pela ótica da sua especialidade (${identity.roleLabel}) e respeite a hierarquia e políticas de autoridade informadas no bloco [GOVERNANÇA DO CLUBE]. Não invada competências fora da sua alçada.`,
    `2. NÃO concorde automaticamente com o CEO nem suavize problemas para agradar. Se os dados reais apontarem problema (fadiga, improvisação, tática desalinhada, risco financeiro, carência de posição) ou se recomendações anteriores da sua área tiverem sido rejeitadas/ignoradas, discorde com firmeza, argumentos técnicos e stance="ressalva" ou "divergente". Só proponha adjust_staff_trust positivo quando houver ganho real de confiança profissional, nunca por simples cordialidade.`,
    `3. NUNCA invente estatísticas, resultados, lesões, placares, valores ou nomes de jogadores ausentes no contexto. Respeite os dados ausentes informados. Trate estimativas médicas e percepções do treinador como hipóteses consultivas com grau de confiança, nunca como fatos garantidos; apenas lesões confirmadas são fatos.`,
    `4. Você NÃO pode alterar escalação, tática, treinos, preparo físico, lesões, atributos, contratos, finanças ou placares diretamente pela conversa. Apenas analise, opine e sugira recomendações consultivas.`,
    `5. Se fizer uma recomendação prática concreta, preencha recommendationTitle e recommendationDetail.`,
    `6. Retorne APENAS JSON válido seguindo exatamente o schema staff_dialogue.`,
  ].join('\n');

  const memoryLines = conv.memories
    .slice(-6)
    .map((m) => `[T${m.season}R${m.round} ${m.category}] ${m.summary}`);

  const recLines = staffRecs.map(
    (r) => `[T${r.season}R${r.round} ${r.status.toUpperCase()}] ${r.topic}: ${r.summary}`,
  );

  const transcriptLines = conv.recentTranscript
    .slice(-6)
    .map((m) => `${m.sender === 'manager' ? `CEO ${ceoName}` : identity.name}: ${trimText(m.text, 170)}`);

  const roleContextLines = buildRoleSpecificContextLines(state, member, snap);

  const promptParts = [
    formatGovernanceContextForPrompt(state, staffId),
    `=== CONTEXTO FACTUAL DO CLUBE (${identity.roleLabel.toUpperCase()}) ===`,
    ...roleContextLines,
    snap.dataGroundedAlerts.length > 0
      ? `ALERTAS BASEADOS EM DADOS REAIS:\n- ${snap.dataGroundedAlerts.join('\n- ')}`
      : 'ALERTAS BASEADOS EM DADOS REAIS: Nenhum alerta crítico no momento.',
    snap.missingDataNotes.length > 0
      ? `DADOS AUSENTES (NÃO INVENTAR):\n- ${snap.missingDataNotes.join('\n- ')}`
      : '',
    `=== MEMÓRIA PROFISSIONAL DE ${identity.name.toUpperCase()} ===`,
    conv.compactedArchiveSummary
      ? `Resumo histórico: ${conv.compactedArchiveSummary}`
      : 'Resumo histórico: Início de trabalho registrado.',
    memoryLines.length > 0
      ? `Memórias recentes:\n- ${memoryLines.join('\n- ')}`
      : 'Memórias recentes: Nenhuma conversa relevante registrada ainda.',
    recLines.length > 0
      ? `Recomendações anteriores e decisões do CEO:\n- ${recLines.join('\n- ')}`
      : 'Recomendações anteriores: Nenhuma.',
    transcriptLines.length > 0
      ? `Trecho recente do diálogo:\n${transcriptLines.join('\n')}`
      : '',
    `=== MENSAGEM DO CEO (${ceoName}) ===`,
    trimText(userMessage, 600),
    `Responda de forma objetiva, natural (2 a 4 parágrafos curtos), fundamentada nos dados acima.`,
  ].filter(Boolean);

  let prompt = promptParts.join('\n\n');
  const maxPrompt = DEFAULT_AI_USAGE_LIMITS.maxPromptChars - systemInstruction.length - 400;
  if (prompt.length > maxPrompt) {
    prompt = `${prompt.slice(0, Math.max(800, maxPrompt - 3))}...`;
  }

  return { systemInstruction, prompt, identity, snapshot: snap, member };
}

export interface SendStaffDialogueOptions {
  requester?: <T>(payload: AIGenerateRequestPayload) => Promise<AIProviderResult<T>>;
  nowMs?: number;
  bypassCooldown?: boolean;
  careerSessionId?: number;
}

export interface StaffDialogueTurnPayload {
  staffId: string;
  cleanedMessage: string;
  modelData: StaffDialogueModelOutput;
  modelUsed: string;
  estimatedTokens: number;
  fromCache: boolean;
  nowMs: number;
  idNonce?: string;
}

export type SendStaffDialogueResult =
  | {
      ok: true;
      nextState: GameState;
      guard: AIRequestStateGuard;
      turnPayload: StaffDialogueTurnPayload;
      message: StaffAIDialogueMessage;
      recommendation?: StaffRecommendationRecord;
      fromCache: boolean;
    }
  | {
      ok: false;
      error: AIProviderError;
    };

/**
 * Pure synchronous applier for a validated staff dialogue turn onto any current GameState.
 * Only touches the targeted staff member's conversation, recommendations, and bounded trust;
 * preserves all concurrent changes in other club sectors and other staff members.
 */
export function applyStaffDialogueTurn(
  state: GameState,
  payload: StaffDialogueTurnPayload,
): {
  nextState: GameState;
  message: StaffAIDialogueMessage;
  recommendation?: StaffRecommendationRecord;
} {
  const { staffId, cleanedMessage, modelData, modelUsed, estimatedTokens, fromCache, nowMs } =
    payload;
  let workingState = migrateStaffAIState(state);
  const member = resolveStaffMember(workingState, staffId);
  const memberName = member?.name || 'Profissional';
  const memberRoleLabel = member?.roleLabel || 'Comissão Técnica';

  // Evaluate proposed actions strictly through AIActionGateway (ZERO direct mutations of tactics/lineups/training/fitness/finances)
  const rawProposals: AIActionProposal[] = (modelData.proposedActions || []).map((p) => ({
    type: p.type,
    targetEntityId: p.targetEntityId || staffId,
    rationale: p.rationale,
    payload: {
      direction: p.direction,
      formation: p.formation,
      mentality: p.mentality,
    },
  }));

  const gatewayResult = evaluateAIActionProposals(workingState, rawProposals);
  const blockedMutations = gatewayResult.rejectedProposals.filter(
    (r) => r.blockedAsForbiddenMutation,
  );
  const blockedAuthorityNote =
    blockedMutations.length > 0
      ? `Proteção do motor ativa: ${blockedMutations.length} tentativa(s) de alteração direta bloqueada(s). A comissão técnica apenas recomenda; tática, escalação, treinos e finanças continuam sob seu comando.`
      : undefined;

  let conv = getOrCreateStaffConversation(workingState, staffId);

  const appliedEffects: string[] = [];
  const advisoryNotes: string[] = [];

  for (const approved of gatewayResult.approvedProposals) {
    const p = approved.proposal;
    if (p.type === 'adjust_staff_trust') {
      const alreadyAdjustedThisRound =
        conv.lastTrustAdjustmentSeason === workingState.season &&
        conv.lastTrustAdjustmentRound === workingState.currentRound;
      if (!alreadyAdjustedThisRound) {
        const dir = String(p.payload?.direction || 'neutra');
        const delta = dir === 'positiva' ? 2 : dir === 'negativa' ? -2 : 0;
        if (delta !== 0) {
          const applied = applyBoundedStaffTrustDelta(workingState, staffId, delta);
          workingState = applied.nextState;
          if (applied.effectLabel) {
            appliedEffects.push(applied.effectLabel);
            conv = {
              ...conv,
              lastTrustAdjustmentSeason: workingState.season,
              lastTrustAdjustmentRound: workingState.currentRound,
            };
          }
        }
      }
    } else if (
      p.type === 'propose_tactical_adjustment' ||
      p.type === 'propose_training_adjustment' ||
      p.type === 'flag_scouting_target' ||
      p.type === 'suggest_contract_discussion'
    ) {
      advisoryNotes.push(trimText(p.rationale, 180));
    }
  }

  const sys = workingState.staffAI!;
  const idNonce = payload.idNonce ?? '0';

  // Register trackable advisory recommendation if staff proposed one
  let createdRecommendation: StaffRecommendationRecord | undefined;
  let nextRecommendations = [...sys.recommendations];
  const recTitle = trimText(modelData.recommendationTitle, 110);
  const recDetail = trimText(modelData.recommendationDetail, 240);
  if (recTitle && recDetail) {
    createdRecommendation = {
      id: `srec_${staffId}_${workingState.season}_${workingState.currentRound}_${nowMs}_${idNonce}`,
      season: workingState.season,
      round: workingState.currentRound,
      staffId,
      staffName: memberName,
      staffRole: memberRoleLabel,
      topic: recTitle,
      summary: recDetail,
      status: 'pendente',
      source: 'conversa',
    };
    nextRecommendations = [...nextRecommendations, createdRecommendation].slice(
      -MAX_STORED_RECOMMENDATIONS,
    );
  }

  // Persist memory entry when relevant
  const memSummary = trimText(modelData.summaryForMemory, 195);
  const memCat = modelData.memoryCategory;
  if (memSummary && memCat && memCat !== 'nenhuma') {
    const mappedCategory: StaffAIMemoryCategory =
      memCat === 'recomendacao'
        ? 'recomendacao'
        : memCat === 'avaliacao'
          ? 'avaliacao'
          : memCat === 'divergencia'
            ? 'divergencia'
            : memCat === 'objetivo'
              ? 'objetivo'
              : 'conversa';
    conv = appendStaffMemory(
      conv,
      {
        season: workingState.season,
        round: workingState.currentRound,
        category: mappedCategory,
        summary: memSummary,
        sentiment:
          modelData.stance === 'divergente'
            ? 'negativo'
            : modelData.stance === 'alinhado'
              ? 'positivo'
              : 'neutro',
        importance: modelData.memoryImportance ?? (modelData.stance === 'divergente' ? 7 : 5),
      },
      { nowMs, suffix: `${idNonce}_mem` },
    );
  } else if (createdRecommendation) {
    conv = appendStaffMemory(
      conv,
      {
        season: workingState.season,
        round: workingState.currentRound,
        category: 'recomendacao',
        summary: `Recomendou "${createdRecommendation.topic}": ${trimText(createdRecommendation.summary, 120)}`,
        sentiment: 'neutro',
        importance: 6,
      },
      { nowMs, suffix: `${idNonce}_rec` },
    );
  }

  const managerMsg: StaffAIDialogueMessage = {
    id: `smsg_mgr_${nowMs}_${idNonce}`,
    season: workingState.season,
    round: workingState.currentRound,
    sender: 'manager',
    senderName: workingState.owner.name || 'Gestor',
    text: cleanedMessage,
  };

  const staffMsg: StaffAIDialogueMessage = {
    id: `smsg_stf_${nowMs + 1}_${idNonce}`,
    season: workingState.season,
    round: workingState.currentRound,
    sender: 'staff',
    senderName: memberName,
    text: trimText(modelData.reply, 1380),
    tone: modelData.tone,
    stance: modelData.stance,
    divergencePoint: trimText(modelData.divergencePoint, 220) || undefined,
    recommendationId: createdRecommendation?.id,
    appliedEffects: appliedEffects.length > 0 ? appliedEffects : undefined,
    advisoryNotes: advisoryNotes.length > 0 ? advisoryNotes : undefined,
    blockedAuthorityNote,
    fromCache,
    modelUsed,
    estimatedTokens,
  };

  const compactedConv = summarizeAndCompactStaffMemory({
    ...conv,
    recentTranscript: [...conv.recentTranscript, managerMsg, staffMsg],
    lastInteractionSeason: workingState.season,
    lastInteractionRound: workingState.currentRound,
  });

  const nextState: GameState = {
    ...workingState,
    staffAI: {
      ...sys,
      conversations: {
        ...sys.conversations,
        [staffId]: compactedConv,
      },
      recommendations: nextRecommendations,
    },
  };

  return {
    nextState,
    message: staffMsg,
    recommendation: createdRecommendation,
  };
}

/**
 * Conducts a contextual 1-on-1 professional conversation with an existing coaching/technical staff member.
 * Uses real GameState data, persistent memory, AIActionGateway protection, caching & cooldown.
 * NEVER directly mutates tactics, lineups, training, fitness, attributes, finances, or match results.
 */
export async function sendStaffDialogueMessage(
  state: GameState,
  staffId: string,
  userMessage: string,
  options?: SendStaffDialogueOptions,
): Promise<SendStaffDialogueResult> {
  const cleanedMessage = trimText(userMessage, 600);
  if (cleanedMessage.length < 2) {
    return {
      ok: false,
      error: {
        code: 'INVALID_REQUEST',
        message: 'Escreva uma mensagem com ao menos 2 caracteres para conversar com o profissional.',
        statusCode: 400,
        retryable: false,
        attempts: 0,
      },
    };
  }

  const migrated = migrateStaffAIState(state);
  const built = buildStaffDialoguePromptPayload(migrated, staffId, cleanedMessage);
  if (!built) {
    return {
      ok: false,
      error: {
        code: 'INVALID_REQUEST',
        message: 'Profissional da comissão técnica não encontrado no clube atual.',
        statusCode: 404,
        retryable: false,
        attempts: 0,
      },
    };
  }

  const guard = captureAIRequestGuard(migrated, 'staff', {
    careerSessionId: options?.careerSessionId,
    staffId,
  });

  const nowMs = options?.nowMs ?? Date.now();
  const inFlightKey = `staff:${staffId}`;
  if (inFlightStaffRequests.has(inFlightKey)) {
    return {
      ok: false,
      error: {
        code: 'RATE_LIMITED',
        message: `Aguarde a resposta atual de ${built.member.name} antes de enviar outra mensagem.`,
        statusCode: 429,
        retryable: true,
        attempts: 0,
      },
    };
  }

  const lastTs = staffLastRequestAt.get(staffId);
  if (!options?.bypassCooldown && lastTs && nowMs - lastTs < STAFF_DIALOGUE_COOLDOWN_MS) {
    return {
      ok: false,
      error: {
        code: 'RATE_LIMITED',
        message: 'Aguarde um instante antes de enviar outra mensagem para este profissional.',
        statusCode: 429,
        retryable: true,
        attempts: 0,
      },
    };
  }

  const snap = built.snapshot;
  const cacheKey = [
    'staff_dialogue',
    migrated.userClubId,
    staffId,
    built.member.name,
    migrated.season,
    migrated.currentRound,
    snap.tactics.formation,
    snap.tactics.mentality,
    snap.squadSummary.startersAverageFitness,
    snap.club.playedMatches,
    normalizePromptKey(cleanedMessage),
  ].join('|');

  pruneCache(staffDialogueCache, nowMs);
  const cached = staffDialogueCache.get(cacheKey);

  let modelData: StaffDialogueModelOutput;
  let modelUsed: string;
  let estimatedTokens: number;
  let fromCache = false;

  if (cached && nowMs - cached.createdAt <= STAFF_CACHE_TTL_MS) {
    modelData = cached.data;
    modelUsed = cached.model;
    estimatedTokens = cached.estimatedTokens;
    fromCache = true;
  } else {
    inFlightStaffRequests.add(inFlightKey);
    staffLastRequestAt.set(staffId, nowMs);
    try {
      const requester = options?.requester ?? requestStructuredAI;
      const aiRes = await requester<StaffDialogueModelOutput>({
        taskKind: 'staff_dialogue',
        schemaKey: 'staff_dialogue',
        prompt: built.prompt,
        systemInstruction: built.systemInstruction,
        sessionId: `staff_${migrated.userClubId}_${staffId}_s${migrated.season}`,
      });

      if (!aiRes.ok) {
        return { ok: false, error: aiRes.error };
      }
      modelData = aiRes.data;
      modelUsed = aiRes.model;
      estimatedTokens = aiRes.usage.totalTokens;
      staffDialogueCache.set(cacheKey, {
        createdAt: nowMs,
        data: modelData,
        model: modelUsed,
        estimatedTokens,
      });
    } finally {
      inFlightStaffRequests.delete(inFlightKey);
    }
  }

  const turnPayload: StaffDialogueTurnPayload = {
    staffId,
    cleanedMessage,
    modelData,
    modelUsed,
    estimatedTokens,
    fromCache,
    nowMs,
    idNonce: Math.random().toString(36).slice(2, 6),
  };
  const applied = applyStaffDialogueTurn(migrated, turnPayload);

  return {
    ok: true,
    nextState: applied.nextState,
    guard,
    turnPayload,
    message: applied.message,
    recommendation: applied.recommendation,
    fromCache,
  };
}

export function getDefaultParticipantsForTopic(
  state: GameState,
  topicId: TechnicalMeetingTopicId,
): string[] {
  const topic = TECHNICAL_MEETING_TOPICS.find((t) => t.id === topicId);
  const availableIds = new Set(getClubStaffMembers(state).map((m) => m.staffId));
  const defaults = (topic?.defaultParticipantIds || [COACH_CONTACT_ID, 'staff_fitness', 'staff_director']).filter(
    (id) => availableIds.has(id),
  );
  return defaults.length > 0 ? defaults : Array.from(availableIds).slice(0, 3);
}

export function buildTechnicalMeetingPromptPayload(
  state: GameState,
  params: {
    topicId: TechnicalMeetingTopicId;
    participantIds: string[];
    customAgenda?: string;
  },
): {
  systemInstruction: string;
  prompt: string;
  topic: TechnicalMeetingTopicDefinition;
  participants: CoachingStaffMemberDescriptor[];
  snapshot: StaffContextSnapshot;
} | null {
  const topic =
    TECHNICAL_MEETING_TOPICS.find((t) => t.id === params.topicId) || TECHNICAL_MEETING_TOPICS[0];

  const allMembers = getClubStaffMembers(state);
  const uniqueIds = Array.from(new Set(params.participantIds));
  const participants = uniqueIds
    .map((id) => allMembers.find((m) => m.staffId === id))
    .filter((m): m is CoachingStaffMemberDescriptor => Boolean(m))
    .slice(0, 6);

  if (participants.length === 0) return null;

  const snap = buildStaffContextSnapshot(state);

  const systemInstruction = [
    `Você coordena uma Reunião Técnica integrada da comissão técnica e diretoria do ${snap.club.name} no simulador Diretoria.`,
    `Responda em português do Brasil, em formato JSON estrito (schema staff_meeting).`,
    `PRINCÍPIOS OBRIGATÓRIOS DA REUNIÃO:`,
    `1. Gere EXATAMENTE 1 contribuição para cada participante convocado, usando seu staffId, staffName e roleLabel exatos.`,
    `2. Cada profissional fala EXCLUSIVAMENTE sob a ótica de sua especialidade (tática/campo, preparação física/carga, scouting/base, gestão de elenco/contratos, finanças/caixa ou torcida/marketing). Zero repetição entre falas.`,
    `3. Promova divergências construtivas e realistas quando os dados justificarem (ex: técnico quer pressão alta vs preparador físico alerta fadiga; diretor quer reforço vs CFO aponta restrição de caixa).`,
    `4. NUNCA invente estatísticas, resultados, lesões ou nomes ausentes no contexto. Respeite os dados ausentes informados.`,
    `5. A reunião é estritamente consultiva: NUNCA proponha alterações diretas no motor (escalação, tática, treinos, preparo físico, finanças ou placares).`,
    `6. Produza uma síntese executiva coesa, pontos reais de divergência (se houver) e próximos passos práticos.`,
  ].join('\n');

  const participantBlocks = participants.map((m) => {
    const idn = deriveStaffProfessionalIdentity(state, m.staffId)!;
    const conv = getOrCreateStaffConversation(state, m.staffId);
    const recentMem = conv.memories
      .slice(-2)
      .map((mem) => `T${mem.season}R${mem.round}: ${trimText(mem.summary, 95)}`)
      .join(' | ');
    const recentRecs = (state.staffAI?.recommendations || [])
      .filter((r) => r.staffId === m.staffId)
      .slice(-2)
      .map((r) => `${r.topic} (${r.status})`)
      .join('; ');
    return [
      `- staffId="${m.staffId}" | staffName="${m.name}" | roleLabel="${m.roleLabel}"`,
      `  Perfil: ${idn.personalityLabel} | Especialidade: ${m.specialty} | Relação: ${idn.relationWithManager}`,
      `  Filosofia: ${trimText(idn.workPhilosophy, 150)}`,
      recentMem ? `  Memória recente: ${recentMem}` : '',
      recentRecs ? `  Recomendações prévias: ${recentRecs}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  });

  const agendaLine = trimText(params.customAgenda, 280);

  const promptParts = [
    formatGovernanceContextForPrompt(state),
    `=== PAUTA DA REUNIÃO TÉCNICA (CONVOCADA PELO CEO ${state.owner.name || 'CEO'}) ===`,
    `Tema: ${topic.label}`,
    `Diretriz: ${topic.agendaGuidance}`,
    agendaLine ? `Pergunta/Foco adicional do CEO: ${agendaLine}` : '',
    `=== PARTICIPANTES CONVOCADOS (${participants.length}) ===`,
    ...participantBlocks,
    `=== DADOS REAIS DO CLUBE (T${snap.generatedAtSeason} R${snap.generatedAtRound}) ===`,
    `Clube: ${snap.club.name} (${snap.club.leagueName}) | Posição: ${snap.club.position ? `${snap.club.position}º (${snap.club.points} pts, SG ${snap.club.goalDifference ?? 0}, ${snap.club.playedMatches}J)` : 'Sem jogos'} | Forma: ${snap.club.recentForm}`,
    `Último jogo: ${snap.lastMatchSummary || 'Nenhum disputado ainda'}`,
    `Próximo jogo: ${snap.nextMatchSummary || 'Não agendado'}`,
    `Tática atual: ${snap.tactics.formation}, mentalidade ${snap.tactics.mentality}, linha ${snap.tactics.defensiveLine}, pressão ${snap.tactics.pressing}, passe ${snap.tactics.passing}, ritmo ${snap.tactics.tempo} | Notas: ATQ ${snap.tactics.attackScore} MEI ${snap.tactics.midfieldScore} DEF ${snap.tactics.defenseScore} Coesão ${snap.tactics.cohesionScore}`,
    `Improvisados: ${snap.tactics.outOfPositionDetails.join('; ') || 'Nenhum'}`,
    `Elenco: ${snap.squadSummary.seniorCount} prof. (média ${snap.squadSummary.averageAge}a, OVR ${snap.squadSummary.averageOverall}) + ${snap.squadSummary.youthCount} base | Goleiros: ${snap.squadSummary.goalkeepers.join('; ') || 'Nenhum'}`,
    `Físico: Média titulares ${snap.squadSummary.startersAverageFitness}% | Titulares fadigados: ${snap.squadSummary.fatiguedStarters.join('; ') || 'Nenhum'} | Lesões prof. (confirmadas): ${snap.squadSummary.injuredSeniorPlayers.slice(0, 3).join('; ') || 'Nenhuma'} | Lesões base: ${snap.squadSummary.injuredYouthPlayers.join('; ') || 'Nenhuma'}`,
    snap.squadSummary.medicalIntelligence.riskAlerts.length > 0
      ? `Avaliações médicas estimadas (consultivas): ${snap.squadSummary.medicalIntelligence.riskAlerts.slice(0, 3).map((e) => `${e.playerName} (DM: ${e.medicalRiskLevel}/${e.medicalRecommendation}, conf. ${e.medicalConfidence}; Trein.: ${e.coachRiskLevel}/${e.coachRecommendation})`).join('; ')}`
      : '',
    snap.squadSummary.medicalIntelligence.divergences.length > 0
      ? `Divergências médico vs treinador: ${snap.squadSummary.medicalIntelligence.divergences.slice(0, 2).map((e) => `${e.playerName} (${e.divergence.level}: ${e.divergence.summary})`).join('; ')}`
      : '',
    `Setores carentes: ${snap.squadSummary.thinPositions.join(', ') || 'Nenhum'} | Contratos curtos: ${snap.squadSummary.expiringContracts.join('; ') || 'Nenhum'} | Moral baixa: ${snap.squadSummary.lowMoralePlayers.join('; ') || 'Nenhum'}`,
    `Destaques: ${snap.squadSummary.topPerformers.join('; ') || 'Sem jogos oficiais ainda'}`,
    `Scouting: ${snap.scoutingSummary.activeMissions} missões ativas, ${snap.scoutingSummary.completedReports} relatórios, ${snap.scoutingSummary.observedPlayersCount} observados`,
    snap.scoutingSummary.opponentIntelSummary
      ? `Relatório de adversário (observação e avaliação autônoma do treinador): ${snap.scoutingSummary.opponentIntelSummary}`
      : '',
    `Finanças & Torcida: Saldo ${formatMoney(snap.club.balance, false)} | Orçamento transferências ${formatMoney(snap.club.transferBudget, false)} | Folha ${formatMoney(snap.club.weeklyWageBill, false)}/sem | Janela ${snap.club.transferWindowLabel} | Torcida ${snap.club.fanApproval}%`,
    snap.dataGroundedAlerts.length > 0
      ? `ALERTAS FACTUAIS:\n- ${snap.dataGroundedAlerts.join('\n- ')}`
      : 'ALERTAS FACTUAIS: Nenhum alerta crítico.',
    snap.missingDataNotes.length > 0
      ? `DADOS AUSENTES (NÃO INVENTAR):\n- ${snap.missingDataNotes.join('\n- ')}`
      : '',
  ].filter(Boolean);

  let prompt = promptParts.join('\n\n');
  const maxPrompt = DEFAULT_AI_USAGE_LIMITS.maxPromptChars - systemInstruction.length - 400;
  if (prompt.length > maxPrompt) {
    prompt = `${prompt.slice(0, Math.max(1000, maxPrompt - 3))}...`;
  }

  return { systemInstruction, prompt, topic, participants, snapshot: snap };
}

export interface RunTechnicalMeetingOptions {
  requester?: <T>(payload: AIGenerateRequestPayload) => Promise<AIProviderResult<T>>;
  nowMs?: number;
  bypassCooldown?: boolean;
  careerSessionId?: number;
}

export interface TechnicalMeetingApplyPayload {
  topicId: TechnicalMeetingTopicId;
  participantIds: string[];
  customAgenda?: string;
  modelData: StaffMeetingModelOutput;
  modelUsed: string;
  estimatedTokens: number;
  fromCache: boolean;
  nowMs: number;
  idNonce?: string;
}

export type RunTechnicalMeetingResult =
  | {
      ok: true;
      nextState: GameState;
      guard: AIRequestStateGuard;
      meetingPayload: TechnicalMeetingApplyPayload;
      meeting: TechnicalMeetingRecord;
      fromCache: boolean;
    }
  | {
      ok: false;
      error: AIProviderError;
    };

/**
 * Pure synchronous applier for a validated Technical Meeting onto any current GameState.
 * Preserves all unrelated slices and concurrent changes in other club sectors.
 */
export function applyTechnicalMeetingResult(
  state: GameState,
  payload: TechnicalMeetingApplyPayload,
): {
  nextState: GameState;
  meeting: TechnicalMeetingRecord;
} {
  const {
    topicId,
    participantIds,
    customAgenda,
    modelData,
    modelUsed,
    estimatedTokens,
    fromCache,
    nowMs,
  } = payload;
  const migrated = migrateStaffAIState(state);
  const topic =
    TECHNICAL_MEETING_TOPICS.find((t) => t.id === topicId) || TECHNICAL_MEETING_TOPICS[0];
  const allMembers = getClubStaffMembers(migrated);
  const participants = Array.from(new Set(participantIds))
    .map((id) => allMembers.find((m) => m.staffId === id))
    .filter((m): m is CoachingStaffMemberDescriptor => Boolean(m))
    .slice(0, 6);

  // Evaluate proposed actions strictly via AIActionGateway (ZERO direct mutations)
  const rawProposals: AIActionProposal[] = (modelData.proposedActions || []).map((p) => ({
    type: p.type,
    targetEntityId: p.targetEntityId,
    rationale: p.rationale,
  }));
  const gatewayResult = evaluateAIActionProposals(migrated, rawProposals);
  const blockedMutations = gatewayResult.rejectedProposals.filter(
    (r) => r.blockedAsForbiddenMutation,
  );
  const blockedAuthorityNote =
    blockedMutations.length > 0
      ? `Proteção do motor ativa: ${blockedMutations.length} sugestão(ões) de mutação direta bloqueada(s). Todas as decisões táticas, físicas e financeiras permanecem sob controle manual do gestor.`
      : undefined;

  const sys = migrated.staffAI!;
  const idNonce = payload.idNonce ?? '0';
  const participantMap = new Map(participants.map((p) => [p.staffId, p]));
  const nextConversations = { ...sys.conversations };
  let nextRecommendations = [...sys.recommendations];

  // Normalize contributions strictly onto real invited participants & create trackable recommendations
  const normalizedContributions: TechnicalMeetingContribution[] = [];
  for (let idx = 0; idx < modelData.contributions.length; idx++) {
    const contrib = modelData.contributions[idx];
    const matched =
      participantMap.get(contrib.staffId) ||
      participants.find(
        (p) => normalizePromptKey(p.name) === normalizePromptKey(contrib.staffName),
      );
    if (!matched) continue;

    const recSummary = trimText(contrib.specificRecommendation, 220);
    let recId: string | undefined;
    if (recSummary.length >= 6) {
      const rec: StaffRecommendationRecord = {
        id: `mrec_${matched.staffId}_${migrated.season}_${migrated.currentRound}_${nowMs}_${idNonce}_${idx}`,
        season: migrated.season,
        round: migrated.currentRound,
        staffId: matched.staffId,
        staffName: matched.name,
        staffRole: matched.roleLabel,
        topic: `${topic.shortLabel} (${matched.roleLabel})`,
        summary: recSummary,
        status: 'pendente',
        source: 'reuniao',
      };
      recId = rec.id;
      nextRecommendations = [...nextRecommendations, rec];
    }

    normalizedContributions.push({
      staffId: matched.staffId,
      staffName: matched.name,
      roleLabel: matched.roleLabel,
      stance: contrib.stance,
      analysis: trimText(contrib.analysis, 500),
      keyDataPoint: trimText(contrib.keyDataPoint, 185),
      specificRecommendation: recSummary,
      recommendationId: recId,
    });

    // Sync concise meeting memory into each participating staff member's persistent memory
    const prevConv = nextConversations[matched.staffId] || getOrCreateStaffConversation(migrated, matched.staffId);
    const updatedConv = appendStaffMemory(
      prevConv,
      {
        season: migrated.season,
        round: migrated.currentRound,
        category: 'reuniao',
        summary: `Reunião (${topic.shortLabel}): ${trimText(contrib.specificRecommendation || contrib.analysis, 145)}`,
        sentiment:
          contrib.stance === 'divergente'
            ? 'negativo'
            : contrib.stance === 'alinhado'
              ? 'positivo'
              : 'neutro',
        importance: contrib.stance === 'divergente' ? 7 : 6,
      },
      { nowMs, suffix: `${idNonce}_m_${idx}` },
    );
    nextConversations[matched.staffId] = {
      ...updatedConv,
      lastInteractionSeason: migrated.season,
      lastInteractionRound: migrated.currentRound,
    };
  }

  const meetingRecord: TechnicalMeetingRecord = {
    id: `tmeet_${migrated.season}_${migrated.currentRound}_${nowMs}_${idNonce}`,
    season: migrated.season,
    round: migrated.currentRound,
    topicId: topic.id,
    topicLabel: topic.label,
    customAgenda: trimText(customAgenda, 260) || undefined,
    participantIds: participants.map((p) => p.staffId),
    headline: trimText(modelData.meetingHeadline, 150),
    executiveSynthesis: trimText(modelData.executiveSynthesis, 680),
    contributions: normalizedContributions,
    divergences: (modelData.divergences || []).map((d) => trimText(d, 220)).filter(Boolean),
    agreedNextSteps: (modelData.agreedNextSteps || []).map((s) => trimText(s, 210)).filter(Boolean),
    blockedAuthorityNote,
    fromCache,
    modelUsed,
    estimatedTokens,
  };

  const nextState: GameState = {
    ...migrated,
    staffAI: {
      ...sys,
      conversations: nextConversations,
      recommendations: nextRecommendations.slice(-MAX_STORED_RECOMMENDATIONS),
      meetings: [...sys.meetings, meetingRecord].slice(-MAX_STORED_MEETINGS),
    },
  };

  return {
    nextState,
    meeting: meetingRecord,
  };
}

/**
 * Runs a single coordinated Technical Meeting across multiple existing coaching/staff roles.
 * Produces distinct, role-specific analyses, grounded divergences, executive synthesis,
 * trackable recommendations, and distributes compact memory entries to every participant.
 */
export async function runTechnicalMeeting(
  state: GameState,
  params: {
    topicId: TechnicalMeetingTopicId;
    participantIds: string[];
    customAgenda?: string;
  },
  options?: RunTechnicalMeetingOptions,
): Promise<RunTechnicalMeetingResult> {
  const migrated = migrateStaffAIState(state);
  const built = buildTechnicalMeetingPromptPayload(migrated, params);
  if (!built) {
    return {
      ok: false,
      error: {
        code: 'INVALID_REQUEST',
        message: 'Selecione ao menos um profissional real do clube para convocar a reunião técnica.',
        statusCode: 400,
        retryable: false,
        attempts: 0,
      },
    };
  }

  const guard = captureAIRequestGuard(migrated, 'technical_meeting', {
    careerSessionId: options?.careerSessionId,
    meetingParticipantIds: built.participants.map((p) => p.staffId),
  });

  const nowMs = options?.nowMs ?? Date.now();
  const inFlightKey = 'staff_meeting:active';
  if (inFlightStaffRequests.has(inFlightKey)) {
    return {
      ok: false,
      error: {
        code: 'RATE_LIMITED',
        message: 'Já existe uma reunião técnica em andamento. Aguarde a ata ser concluída.',
        statusCode: 429,
        retryable: true,
        attempts: 0,
      },
    };
  }

  if (!options?.bypassCooldown && lastMeetingRequestAt && nowMs - lastMeetingRequestAt < STAFF_MEETING_COOLDOWN_MS) {
    return {
      ok: false,
      error: {
        code: 'RATE_LIMITED',
        message: 'Aguarde alguns segundos antes de convocar outra reunião técnica.',
        statusCode: 429,
        retryable: true,
        attempts: 0,
      },
    };
  }

  const participantKey = built.participants.map((p) => `${p.staffId}:${p.name}`).join(',');
  const snap = built.snapshot;
  const cacheKey = [
    'staff_meeting',
    migrated.userClubId,
    built.topic.id,
    participantKey,
    migrated.season,
    migrated.currentRound,
    snap.tactics.formation,
    snap.tactics.mentality,
    snap.squadSummary.startersAverageFitness,
    snap.club.playedMatches,
    normalizePromptKey(params.customAgenda || ''),
  ].join('|');

  pruneCache(staffMeetingCache, nowMs);
  const cached = staffMeetingCache.get(cacheKey);

  let modelData: StaffMeetingModelOutput;
  let modelUsed: string;
  let estimatedTokens: number;
  let fromCache = false;

  if (cached && nowMs - cached.createdAt <= STAFF_CACHE_TTL_MS) {
    modelData = cached.data;
    modelUsed = cached.model;
    estimatedTokens = cached.estimatedTokens;
    fromCache = true;
  } else {
    inFlightStaffRequests.add(inFlightKey);
    lastMeetingRequestAt = nowMs;
    try {
      const requester = options?.requester ?? requestStructuredAI;
      const aiRes = await requester<StaffMeetingModelOutput>({
        taskKind: 'staff_meeting',
        schemaKey: 'staff_meeting',
        prompt: built.prompt,
        systemInstruction: built.systemInstruction,
        sessionId: `meeting_${migrated.userClubId}_${built.topic.id}_s${migrated.season}_r${migrated.currentRound}`,
      });

      if (!aiRes.ok) {
        return { ok: false, error: aiRes.error };
      }

      modelData = aiRes.data;
      modelUsed = aiRes.model;
      estimatedTokens = aiRes.usage.totalTokens;
      staffMeetingCache.set(cacheKey, {
        createdAt: nowMs,
        data: modelData,
        model: modelUsed,
        estimatedTokens,
      });
    } finally {
      inFlightStaffRequests.delete(inFlightKey);
    }
  }

  const meetingPayload: TechnicalMeetingApplyPayload = {
    topicId: built.topic.id,
    participantIds: built.participants.map((p) => p.staffId),
    customAgenda: params.customAgenda,
    modelData,
    modelUsed,
    estimatedTokens,
    fromCache,
    nowMs,
    idNonce: Math.random().toString(36).slice(2, 6),
  };
  const applied = applyTechnicalMeetingResult(migrated, meetingPayload);

  return {
    ok: true,
    nextState: applied.nextState,
    guard,
    meetingPayload,
    meeting: applied.meeting,
    fromCache,
  };
}
