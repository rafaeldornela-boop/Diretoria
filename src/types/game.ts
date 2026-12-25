export type Position =
  | 'GOL'
  | 'ZAG'
  | 'LD'
  | 'LE'
  | 'VOL'
  | 'MC'
  | 'MEI'
  | 'PD'
  | 'PE'
  | 'ATA';

export type FormationKey =
  | '4-3-3'
  | '4-2-3-1'
  | '3-5-2'
  | '4-4-2'
  | '5-3-2'
  | '4-1-4-1';

export type Mentality = 'defensiva' | 'equilibrada' | 'ofensiva' | 'pressao_total';
export type DefensiveLine = 'baixa' | 'media' | 'alta';
export type PressingStyle = 'contencao' | 'padrao' | 'gegenpress';
export type PassingStyle = 'curto' | 'misto' | 'direto';
export type TempoStyle = 'lento' | 'padrao' | 'veloz';
export type WidthStyle = 'estreita' | 'equilibrada' | 'larga';

export type PlayerRole =
  | 'Goleiro Líbero'
  | 'Zagueiro Construtor'
  | 'Zagueiro Rebatedor'
  | 'Lateral Ofensivo'
  | 'Ala Invertido'
  | 'Volante Primeiro'
  | 'Box-to-Box'
  | 'Armador Avançado'
  | 'Ponta Invertido'
  | 'Extremo Clássico'
  | 'Falso 9'
  | 'Centroavante Fixo';

export type PlayingProfile =
  | 'Goleiro Líbero'
  | 'Goleiro Clássico'
  | 'Zagueiro Destruidor'
  | 'Zagueiro Construtor'
  | 'Zagueiro de Antecipação'
  | 'Lateral Ofensivo'
  | 'Lateral Defensivo'
  | 'Volante Marcador'
  | 'Volante Construtor'
  | 'Box-to-Box'
  | 'Armador'
  | 'Ponta Driblador'
  | 'Ponta Velocista'
  | 'Centroavante de Referência'
  | 'Atacante Móvel'
  | 'Finalizador';

export type PlayerSpecialTrait =
  | 'Líder nato'
  | 'Profissional exemplar'
  | 'Temperamental'
  | 'Inconsistente'
  | 'Decisivo'
  | 'Treme em grandes jogos'
  | 'Bom em jogos decisivos'
  | 'Forte mentalmente'
  | 'Individualista'
  | 'Ambicioso'
  | 'Leal ao clube'
  | 'Propenso a perder a concentração';

export type PlayerAmbition =
  | 'Quer ser titular'
  | 'Quer ser a estrela do time'
  | 'Aceita ser reserva'
  | 'Quer jogar em um clube maior'
  | 'Deseja aumentar seu salário'
  | 'Busca oportunidades na seleção';

export type PersonalityArchetype =
  | 'Líder de Vestiário'
  | 'Profissional Exemplar'
  | 'Competitivo & Ambicioso'
  | 'Frio & Equilibrado'
  | 'Leal ao Clube'
  | 'Temperamental'
  | 'Irregular';

export interface PlayerPersonality {
  archetype: PersonalityArchetype;
  professionalism: number; // 0-100
  ambition: number; // 0-100
  temperament: number; // 0-100 (higher = calmer)
  composure: number; // 0-100
  loyalty: number; // 0-100
  consistency: number; // 0-100
  leadership?: number; // 0-100 (dressing room & on-pitch authority)
  vanity?: number; // 0-100 (sensitivity to spotlight/status)
  resilience?: number; // 0-100 (bouncing back from slumps/setbacks)
  sociability?: number; // 0-100 (bonding, friendships, adapting to group)
  discipline?: number; // 0-100 (tactical adherence, training, card restraint)
  competitiveness?: number; // 0-100 (drive to start, win duels, hunger)
}

export interface AttributeRange {
  min: number; // 0-100 internal scale
  max: number;
}

export type PotentialBand =
  | 'Limitado'
  | 'Comum'
  | 'Promissor'
  | 'Alto Potencial'
  | 'Diferenciado'
  | 'Talento Raro';

export type StateCupId =
  | 'est_sp'
  | 'est_rj'
  | 'est_mg'
  | 'est_sul'
  | 'est_ne'
  | 'est_nco';

export type CupCompetitionId =
  | StateCupId
  | 'copa_brasil'
  | 'libertadores'
  | 'sul_americana';

export interface PlayerAttributes {
  finishing: number;
  passing: number;
  vision: number;
  dribbling: number;
  tackling: number;
  marking: number;
  pace: number;
  stamina: number;
  strength: number;
  goalkeeping: number;
}

export interface PlayerSeasonStats {
  matches: number;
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
  ratingSum: number;
  ratingCount: number;
  ovrDelta: number;
}

export interface SeasonHistoryEntry {
  season: number;
  clubName: string;
  leagueName: string;
  matches: number;
  goals: number;
  assists: number;
  avgRating: number;
  xg: number;
}

export type ScoutingRegion =
  | 'América do Sul'
  | 'Europa Ocidental'
  | 'Europa Oriental'
  | 'África'
  | 'Ásia & Oceania'
  | 'América do Norte';

export type PlayerCareerStatus = 'active' | 'retired';

export type PlayerOriginType =
  | 'initial_world'
  | 'club_youth_intake'
  | 'regional_emergence'
  | 'free_agent_pool'
  | 'scout_discovery';

export type SquadLevel = 'senior' | 'youth';

export type YouthCategoryId = 'sub15' | 'sub17' | 'sub18' | 'sub20';

export type YouthContractType = 'formacao' | 'profissional';

export type YouthOriginSource =
  | 'club_academy'
  | 'community_project'
  | 'regional_capture'
  | 'open_trial'
  | 'scout_network';

export type YouthDevelopmentTrend =
  | 'acelerada'
  | 'constante'
  | 'lenta'
  | 'estagnada'
  | 'surpresa';

export type YouthStaffTier = 'basica' | 'qualificada' | 'especialista';

// Etapa 4: Individual Youth Development Engine
export type YouthTrainingPlanId =
  | 'equilibrado'
  | 'desenvolvimento_fisico'
  | 'refinamento_tecnico'
  | 'evolucao_defensiva'
  | 'construcao_jogo'
  | 'finalizacao'
  | 'inteligencia_tatica'
  | 'funcao_especifica';

export type YouthTrainingIntensity = 'leve' | 'padrao' | 'intensa';

export type YouthMaturationCurve = 'precoce' | 'equilibrada' | 'tardia';

export type YouthGrowthAsymmetry = 'tecnico' | 'fisico' | 'equilibrado' | 'tatico';

export type YouthOverloadState = 'ideal' | 'atencao' | 'sobrecarga' | 'esgotado';

export type YouthSpecialProgramType =
  | 'especialista_individual'
  | 'preparacao_fisica'
  | 'aperfeicoamento_tecnico'
  | 'treino_posicional'
  | 'recuperacao_prevencao';

export type YouthSpecialProgramOutcome = 'excelente' | 'positivo' | 'neutro' | 'desgaste';

export interface ActiveYouthSpecialProgram {
  id: string;
  type: YouthSpecialProgramType;
  startedSeason: number;
  startedRound: number;
  totalRounds: number;
  roundsRemaining: number;
  cost: number;
  focusLabel: string;
}

export interface YouthSpecialProgramRecord {
  id: string;
  type: YouthSpecialProgramType;
  season: number;
  completedRound: number;
  cost: number;
  outcome: YouthSpecialProgramOutcome;
  summary: string;
}

export interface YouthDevelopmentEvent {
  season: number;
  round: number;
  kind:
    | 'progresso'
    | 'plano'
    | 'especial'
    | 'sobrecarga'
    | 'lesao'
    | 'recuperacao'
    | 'estagnacao'
    | 'identidade';
  title: string;
  detail: string;
}

export interface YouthCompetitiveSeasonLog {
  season: number;
  matches: number;
  minutes: number;
  ratingSum: number;
  ratingCount: number;
  avgOpponentLevel: number; // 40-90 internal reference
  pressureMatches: number;
  naturalRoleShare: number; // 0-1
}

export interface YouthIndividualDevelopment {
  maturationCurve: YouthMaturationCurve; // hidden internal rhythm
  growthAsymmetry: YouthGrowthAsymmetry; // hidden technical/physical balance
  currentPlan: YouthTrainingPlanId;
  targetProfile?: PlayingProfile; // used when currentPlan === 'funcao_especifica'
  targetPosition?: Position; // optional positional adaptation target
  intensity: YouthTrainingIntensity;
  planAssignedSeason: number;
  planAssignedRound: number;
  continuityRounds: number; // consecutive uninterrupted rounds on current plan
  trainingLoad: number; // 0-100
  fatigue: number; // 0-100
  overloadState: YouthOverloadState;
  confidence: number; // 0-100
  stagnationRounds: number;
  seasonAttributeGainPoints: number; // tracks in-season gains to prevent double-counting at season end
  seasonOvrGainAccum: number; // tracks net in-season OVR shift
  specialProgramCooldownRounds: number;
  seasonSpecialProgramsCount: number;
  activeSpecialProgram?: ActiveYouthSpecialProgram | null;
  completedSpecialPrograms: YouthSpecialProgramRecord[];
  competitiveLog: YouthCompetitiveSeasonLog;
  recentEvents: YouthDevelopmentEvent[];
}

export interface YouthSeasonDevelopmentEntry {
  season: number;
  category: YouthCategoryId;
  clubName: string;
  estimatedMinutes: number;
  trend: YouthDevelopmentTrend;
  attributeHighlights: string[];
  positionChange?: { from: Position; to: Position };
  profileChange?: { from: PlayingProfile; to: PlayingProfile };
  traitDeveloped?: PlayerSpecialTrait;
  planUsed?: YouthTrainingPlanId;
  injuriesInSeason?: number;
  specialProgramsCompleted?: number;
  summary: string;
}

export interface YouthCategoryStaff {
  headName: string;
  tier: YouthStaffTier;
  technicalQuality: number; // 1-100
  physicalPrep: number; // 1-100
  individualDevelopment: number; // 1-100
  workingWithYouth: number; // 1-100
  weeklyCost: number;
}

export interface YouthCategoryState {
  id: YouthCategoryId;
  active: boolean;
  maxCapacity: number;
  trainingLevel: number; // 1-100
  weeklyOperationalCost: number;
  staff: YouthCategoryStaff;
  lastSeasonPromotions: number;
  lastSeasonReleases: number;
  lastSeasonIntakes: number;
}

export interface ClubYouthAcademy {
  categories: Record<YouthCategoryId, YouthCategoryState>;
  lastSeasonSummary?: {
    season: number;
    intakes: number;
    promotions: number;
    releases: number;
    breakthroughs: number;
    stalled: number;
  };
}

// Etapa 3: Regional Youth Capture Network
export type CaptureScopeLevel = 'local' | 'regional' | 'nacional' | 'internacional';

export type GrassrootsPartnerType =
  | 'escolinha_municipal'
  | 'escolinha_privada'
  | 'projeto_social'
  | 'escola_esportiva'
  | 'clube_parceiro';

export type CaptureScoutRole =
  | 'Olheiro de Base'
  | 'Coordenador Regional'
  | 'Observador de Peneiras';

export type CaptureOfferTier = 'bolsa_padrao' | 'bolsa_reforcada' | 'contrato_profissional';

export interface CaptureLocation {
  id: string;
  name: string;
  stateOrCountry: string;
  region: ScoutingRegion;
  scope: CaptureScopeLevel;
  population: number;
  youthAgeShare: number; // fraction of population aged 13-19 (e.g. 0.12 - 0.18)
  footballTradition: number; // 1-100
  distanceKm: number;
  unlocked: boolean;
  unlockRequirement?: string;
}

export interface GrassrootsPartnership {
  id: string;
  name: string;
  type: GrassrootsPartnerType;
  locationId: string;
  locationName: string;
  scope: CaptureScopeLevel;
  ageRange: [number, number];
  observationCapacity: number;
  weeklyCost: number;
  structureQuality: number; // 1-100
  estimatedYouthTracked: number;
  relationship: number; // 0-100
  active: boolean;
  isMunicipalHometown?: boolean;
  establishedSeason?: number;
}

export interface CaptureScout {
  id: string;
  name: string;
  role: CaptureScoutRole;
  judgingAbility: number; // 1-20
  judgingPotential: number; // 1-20
  networkReach: CaptureScopeLevel;
  weeklyWage: number;
  hired: boolean;
  assignedLocationId: string | null;
  assignedPartnerId: string | null;
  missionProgress: number; // 0-100
}

export interface YouthOpenTrial {
  id: string;
  season: number;
  round: number;
  locationId: string;
  locationName: string;
  scope: CaptureScopeLevel;
  targetCategory: YouthCategoryId;
  cost: number;
  participantsCount: number;
  discoveredProspectIds: string[];
  status: 'ativa' | 'concluida';
}

export interface YouthCaptureObservationEntry {
  season: number;
  round: number;
  clubId: string;
  clubName: string;
  source: YouthOriginSource;
  sourceName: string;
  summary: string;
  knowledge: number;
}

export interface YouthCaptureReport {
  prospectId: string;
  clubId: string;
  source: YouthOriginSource;
  sourceName: string;
  locationId: string;
  locationName: string;
  scope: CaptureScopeLevel;
  knowledge: number; // 0-100
  uncertaintyTenScale: number;
  estimatedAttributes: Record<keyof PlayerAttributes, AttributeRange>;
  estimatedPotentialBand: PotentialBand;
  observedProfile: PlayingProfile;
  discoveredTraits: PlayerSpecialTrait[];
  strengths: string[];
  weaknesses: string[];
  recommendedCategory: YouthCategoryId;
  trackingActive: boolean;
  trialStatus: 'nenhum' | 'em_avaliacao' | 'concluida';
  trialRoundsLeft: number;
  offerStatus: 'nenhuma' | 'aceita' | 'recusada' | 'perdida_concorrencia';
  offerFeedback?: string;
  discoveredSeason: number;
  discoveredRound: number;
  lastUpdatedRound: number;
  interestedClubIds: string[];
}

export interface ClubCaptureNetwork {
  maxScope: CaptureScopeLevel;
  accessibleLocations: CaptureLocation[];
  partnerships: GrassrootsPartnership[];
  scouts: CaptureScout[];
  reports: YouthCaptureReport[];
  trials: YouthOpenTrial[];
  lastTrialRound?: number;
  lastTrialSeason?: number;
  seasonCaptureBudgetUsed: number;
  seasonSigningsCount: number;
  seasonLostToRivalsCount: number;
}

export type FormativeOriginTier =
  | 'projeto_local'
  | 'clube_pequeno'
  | 'clube_medio'
  | 'clube_grande';

export interface FormativeClubStint {
  clubId: string;
  clubName: string;
  categories: YouthCategoryId[];
  startSeason: number;
  endSeason: number;
  startAge: number;
  endAge: number;
  seasonsCount: number;
  ovrGain: number;
  trainingQuality: number; // 1-100
  contributionWeight: number; // normalized 0..1 across all stints
}

export type PlayerTransferEventType =
  | 'promocao'
  | 'transferencia'
  | 'emprestimo'
  | 'retorno_emprestimo'
  | 'livre';

export interface PlayerTransferEvent {
  id: string;
  season: number;
  round: number;
  type: PlayerTransferEventType;
  fromClubId: string | null;
  fromClubName: string;
  toClubId: string | null;
  toClubName: string;
  fee: number;
  isInternational: boolean;
  solidarityDistributed: number;
}

export type LoanType = 'simples' | 'opcao_compra' | 'obrigacao_compra';

export type LoanObligationConditionType =
  | 'jogos'
  | 'participacao_pct'
  | 'permanencia_divisao'
  | 'sem_condicao';

export interface LoanObligationCondition {
  type: LoanObligationConditionType;
  targetValue: number; // matches count for 'jogos', percentage (10..90) for 'participacao_pct', 1 for 'permanencia_divisao' / 'sem_condicao'
  label: string;
  met: boolean;
  metSeason?: number;
  metRound?: number;
}

export type LoanStatus =
  | 'ativo'
  | 'opcao_pendente'
  | 'obrigacao_ativada'
  | 'convertido'
  | 'encerrado';

export type LoanOptionDecision = 'pendente' | 'exercida' | 'recusada' | 'expirada';

export interface LoanOfferTerms {
  type: LoanType;
  durationSeasons: 1 | 2;
  loanFee: number; // upfront BRL paid by destination club to origin club
  wageSharePct: number; // 0.3..1.0 paid by destination club (origin pays 1 - wageSharePct)
  buyFee?: number; // agreed purchase price for opcao_compra or obrigacao_compra
  buyInstallmentSeasons?: 1 | 2 | 3; // optional installment plan on purchase conversion
  sellOnPct?: number; // 0..30 future sale % if converted to permanent
  optionDeadlineRound?: number; // round in endSeason by which option can be exercised (default totalRounds)
  obligationConditionType?: LoanObligationConditionType;
  obligationTargetValue?: number;
}

export interface LoanHistoryEntry {
  id: string;
  loanId: string;
  originClubId: string;
  originClubName: string;
  loanClubId: string;
  loanClubName: string;
  type: LoanType;
  startSeason: number;
  startRound: number;
  endSeason: number;
  endRound: number;
  wageSharePct: number;
  loanFee: number;
  buyFee: number;
  sellOnPct: number;
  outcome: 'retornou' | 'comprado_opcao' | 'comprado_obrigacao' | 'encerrado';
  matchesPlayed: number;
  goals: number;
  assists: number;
  finalFeePaid: number;
  conditionSummary?: string;
}

export interface PlayerLoanState {
  id?: string;
  type?: LoanType; // defaults to 'simples' for backward compatibility
  originClubId: string;
  originClubName: string;
  loanClubId: string;
  loanClubName: string;
  startSeason: number;
  startRound?: number;
  endSeason: number;
  endRound?: number;
  wageSharePct: number; // 0.3..1.0 (fraction paid by destination club)
  loanFee?: number; // upfront fee paid at start of loan
  buyFee?: number; // agreed transfer fee for option/obligation (never billed until exercised/triggered)
  buyInstallmentSeasons?: 1 | 2 | 3;
  sellOnPct?: number; // 0..30
  optionDeadlineSeason?: number;
  optionDeadlineRound?: number;
  optionDecision?: LoanOptionDecision;
  obligationCondition?: LoanObligationCondition | null;
  status?: LoanStatus;
  matchesPlayed?: number;
  startsPlayed?: number;
  teamMatchesSinceStart?: number;
  goalsDuringLoan?: number;
  assistsDuringLoan?: number;
  lastTrackedSeason?: number;
  lastTrackedRound?: number;
  lastSeasonMatchesSnapshot?: number;
  lastSeasonGoalsSnapshot?: number;
  lastSeasonAssistsSnapshot?: number;
  originLeagueIdAtStart?: string;
  loanLeagueIdAtStart?: string;
  settledEventId?: string;
}

export type CareerMilestoneKind =
  | 'captacao'
  | 'promocao'
  | 'estreia_pro'
  | 'revelacao'
  | 'titulo'
  | 'premio'
  | 'grande_transferencia'
  | 'emprestimo'
  | 'mudanca_funcao'
  | 'oscilacao'
  | 'recuperacao'
  | 'idolo'
  | 'aposentadoria';

export interface PlayerCareerMilestone {
  id: string;
  season: number;
  round?: number;
  kind: CareerMilestoneKind;
  title: string;
  detail: string;
  clubId?: string;
  clubName?: string;
}

export type CareerTrajectoryState =
  | 'base'
  | 'ascensao'
  | 'consolidado'
  | 'auge'
  | 'oscilacao'
  | 'recuperacao'
  | 'declinio'
  | 'aposentado';

export interface PlayerFormationRecord {
  originCity: string;
  originRegion: ScoutingRegion;
  originProjectOrClub: string;
  originSource: YouthOriginSource | PlayerOriginType;
  originTier: FormativeOriginTier;
  formativeStints: FormativeClubStint[];
  promotedFromClubId?: string;
  promotedFromClubName?: string;
}

export type InjuryFamily = 'muscular' | 'contusion' | 'ligament_joint';
export type InjurySeverity = 'discomfort' | 'monitoring' | 'incapacitating' | 'long_term';

export interface PlayerPhysicalProfile {
  injuryProneness: number; // 0-100 (higher = higher injury susceptibility)
  muscleRecovery: number; // 0-100 (between-match fitness recovery, distinct from stamina)
  impactResistance: number; // 0-100 (resistance to impacts and trauma; higher = better)
  jointStability: number; // 0-100 (joint/ligament stability; higher = better)
}

export type InjuryOrigin = 'match' | 'training';

export interface ActivePlayerInjury {
  id: string;
  family: InjuryFamily;
  severity: InjurySeverity;
  bodyArea: string;
  label: string;
  origin?: InjuryOrigin;
  startedSeason: number;
  startedRound: number;
  initialRounds: number;
  roundsRemaining: number; // 0 for discomfort; >=1 for match absence
  recoveryProgress?: number; // Fractional clinical recovery progress accumulated across rounds
  unavailableForMatch: boolean;
  aggravationRisk: number; // 0-1
  recurrenceOfInjuryId?: string;
}

export interface InjuryHistoryEntry {
  id: string;
  family: InjuryFamily;
  severity: InjurySeverity;
  bodyArea: string;
  label: string;
  origin?: InjuryOrigin;
  season: number;
  round: number;
  roundsMissed: number;
  isRecurrence?: boolean;
  clearedSeason?: number;
  clearedRound?: number;
}

export interface MatchPlayerInjuryDetail {
  family: InjuryFamily;
  severity: InjurySeverity;
  bodyArea: string;
  label: string;
  rounds: number;
  forcedExit: boolean;
  isRecurrence?: boolean;
  recurrenceOfInjuryId?: string;
}

export interface Player {
  id: string;
  name: string;
  nationality: string;
  region: ScoutingRegion;
  age: number;
  position: Position;
  secondaryPositions: Position[];
  positionFamiliarity: Partial<Record<Position, number>>;
  playingProfile: PlayingProfile;
  overall: number; // hidden internal reference (0-99)
  potential: number; // hidden internal ceiling (0-99)
  marketValue: number; // in BRL (Reais)
  wage: number; // weekly BRL
  contractYears: number;
  morale: number; // 0-100
  fitness: number; // 0-100
  form: number[]; // last 5 match ratings
  attributes: PlayerAttributes;
  role: PlayerRole;
  trait: string;
  specialTraits: PlayerSpecialTrait[];
  personality: PlayerPersonality;
  ambition: PlayerAmbition;
  clubId: string | null; // null = free agent / wonderkid prospect pool / retired
  isTransferListed: boolean;
  transferRequested?: boolean;
  isHomegrown?: boolean;
  careerStatus?: PlayerCareerStatus; // defaults to 'active' for backward compatibility
  retiredSeason?: number;
  originType?: PlayerOriginType;
  generatedSeason?: number;
  squadLevel?: SquadLevel; // defaults to 'senior' for backward compatibility
  youthCategory?: YouthCategoryId;
  youthContractType?: YouthContractType;
  youthOriginSource?: YouthOriginSource;
  originCity?: string;
  originClubOrProject?: string;
  captureObservationHistory?: YouthCaptureObservationEntry[];
  youthDevelopmentHistory?: YouthSeasonDevelopmentEntry[];
  youthDevelopment?: YouthIndividualDevelopment;
  promotedSeason?: number;
  ageLimitWarning?: boolean;
  formationRecord?: PlayerFormationRecord;
  transferHistory?: PlayerTransferEvent[];
  activeLoan?: PlayerLoanState | null;
  loanHistory?: LoanHistoryEntry[];
  careerMilestones?: PlayerCareerMilestone[];
  proDebutSeason?: number;
  proDebutClubId?: string;
  proDebutClubName?: string;
  peakOverall?: number;
  peakSeason?: number;
  titlesWon?: number;
  careerTrajectoryState?: CareerTrajectoryState;
  marketInterestClubIds?: string[];
  agentId?: string;
  contract?: PlayerContractDetails;
  behavior?: PlayerBehavioralProfile;
  physicalProfile?: PlayerPhysicalProfile;
  activeInjury?: ActivePlayerInjury | null;
  injuryHistory?: InjuryHistoryEntry[];
  seasonStats: PlayerSeasonStats;
  careerHistory: SeasonHistoryEntry[];
}

export interface TacticsConfig {
  formation: FormationKey;
  mentality: Mentality;
  defensiveLine: DefensiveLine;
  pressing: PressingStyle;
  passingStyle: PassingStyle;
  tempo: TempoStyle;
  width: WidthStyle;
  starterIds: string[]; // 11 player IDs matching formation slots
  benchIds: string[]; // up to 7 bench player IDs
  slotRoles: Record<number, PlayerRole>;
}

export interface LeagueStanding {
  clubId: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  points: number;
  form: ('V' | 'E' | 'D')[];
}

export interface ClubFacilities {
  training: number; // 1-5
  youth: number; // 1-5
  analytics: number; // 1-5
}

export interface Club {
  id: string;
  name: string;
  shortName: string;
  leagueId: string;
  country: string;
  city: string;
  stateCode?: string;
  stateCupId?: StateCupId;
  primaryColor: string;
  secondaryColor: string;
  stadiumName: string;
  stadiumCapacity: number;
  reputation: number; // 1-100
  transferBudget: number;
  wageBudget: number;
  balance: number;
  sponsorWeekly: number;
  tvRightsWeekly: number;
  facilities: ClubFacilities;
  youthAcademy?: ClubYouthAcademy;
  captureNetwork?: ClubCaptureNetwork;
  tactics: TacticsConfig;
  coach?: ClubStaffCoach;
  isCustomHometown?: boolean;
}

export interface League {
  id: string;
  name: string;
  country: string;
  tier: number;
  reputation: number;
  prizePoolFirst: number;
  promotionSpots?: number;
  relegationSpots?: number;
  promotesToLeagueId?: string;
  relegatesToLeagueId?: string;
}

export interface Fixture {
  id: string;
  leagueId: string; // leagueId or CupCompetitionId
  cupId?: CupCompetitionId;
  competitionName?: string;
  stageName?: string;
  isKnockout?: boolean;
  round: number;
  homeClubId: string;
  awayClubId: string;
  played: boolean;
  homeGoals: number | null;
  awayGoals: number | null;
  homeXg: number;
  awayXg: number;
  winnerClubId?: string;
  penaltiesScore?: string;
  events?: MatchEvent[];
  report?: MatchReport;
}

export interface CupRoundBracket {
  calendarRound: number;
  stageName: string;
  fixtureIds: string[];
}

export interface CupTournament {
  id: CupCompetitionId;
  name: string;
  shortName: string;
  category: 'estadual' | 'nacional' | 'continental';
  season: number;
  prizeChampion: number;
  prizePerWin: number;
  rounds: CupRoundBracket[];
  championClubId: string | null;
}

export type MatchEventType =
  | 'goal'
  | 'shot_saved'
  | 'shot_off'
  | 'tackle'
  | 'yellow_card'
  | 'red_card'
  | 'substitution'
  | 'key_pass'
  | 'foul'
  | 'corner'
  | 'injury'
  | 'big_chance_missed'
  | 'penalty_awarded'
  | 'penalty_missed'
  | 'goal_disallowed'
  | 'controversy';

export type MatchPlayPhase =
  | 'construcao'
  | 'progressao'
  | 'criacao'
  | 'finalizacao'
  | 'contra_ataque'
  | 'bola_parada'
  | 'transicao'
  | 'disputa';

export type PitchThird = 'def' | 'mid' | 'atk';
export type PitchCorridor = 'esquerdo' | 'central' | 'direito';

export type MatchControversyType =
  | 'penalti_contestado'
  | 'gol_anulado'
  | 'expulsao_controversa'
  | 'falta_decisiva'
  | 'erro_arbitragem';

export interface MatchEvent {
  id?: string;
  minute: number;
  team: 'home' | 'away';
  type: MatchEventType;
  playerId: string;
  playerName: string;
  assistPlayerId?: string;
  assistPlayerName?: string;
  secondaryPlayerId?: string;
  secondaryPlayerName?: string;
  xg?: number;
  description: string;
  x?: number; // 0-100 pitch coord (home attacks 0 -> 100)
  y?: number; // 0-100 pitch coord (0 left touchline -> 100 right touchline)
  phase?: MatchPlayPhase;
  zone?: PitchThird;
  corridor?: PitchCorridor;
  isControversial?: boolean;
  controversyType?: MatchControversyType;
  injuryFamily?: InjuryFamily;
  injurySeverity?: InjurySeverity;
  forcedExit?: boolean;
}

export interface MatchTeamStats {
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
  substitutionsUsed: number;
  counterAttacks: number;
  setPieces: number;
}

export interface MatchPlayerRatingBreakdown {
  base: number;
  offensive: number;
  playmaking: number;
  defensive: number;
  discipline: number;
  resultImpact: number;
}

export interface MatchPlayerPerformance {
  playerId: string;
  playerName: string;
  team: 'home' | 'away';
  position: Position;
  slotIndex: number;
  started: boolean;
  minutes: number;
  subbedInMinute?: number;
  subbedOutMinute?: number;
  subbedEarlyFriction?: boolean;
  injured?: boolean;
  injuryRounds?: number;
  injuryDetail?: MatchPlayerInjuryDetail;
  goals: number;
  assists: number;
  xg: number;
  xa: number;
  shots: number;
  shotsOnTarget: number;
  keyPasses: number;
  passesAttempted: number;
  passesCompleted: number;
  dribblesWon: number;
  duelsWon: number;
  duelsLost: number;
  tackles: number;
  interceptions: number;
  foulsCommitted: number;
  saves: number;
  goalsConceded: number;
  cleanSheet: boolean;
  yellowCards: number;
  redCards: number;
  endFitness: number;
  avgX: number; // 0-100 pitch length (home attacks left->right, away attacks right->left)
  avgY: number; // 0-100 pitch width
  heatmap: number[]; // 6 cols x 4 rows = 24 bins
  offensiveActions: number;
  defensiveActions: number;
  rating: number;
  ratingBreakdown: MatchPlayerRatingBreakdown;
}

export interface MatchShotTelemetry {
  id: string;
  minute: number;
  team: 'home' | 'away';
  playerId: string;
  playerName: string;
  x: number; // 0-100
  y: number; // 0-100
  xg: number;
  isGoal: boolean;
  onTarget: boolean;
  isBigChance: boolean;
  isPenalty?: boolean;
  disallowed?: boolean;
  phase: MatchPlayPhase;
}

export interface MatchSpatialPoint {
  x: number; // 0-100
  y: number; // 0-100
  team: 'home' | 'away';
  playerId: string;
  minute: number;
}

export interface MatchSpatialData {
  teamHeatmaps: {
    home: number[]; // 10x6 = 60 bins
    away: number[]; // 10x6 = 60 bins
  };
  zoneTime: {
    homeDef: number; // % in x < 33.3
    midfield: number; // % in 33.3..66.6
    homeAtk: number; // % in x > 66.6
  };
  corridorUsage: {
    home: { left: number; center: number; right: number };
    away: { left: number; center: number; right: number };
  };
  recoveries: MatchSpatialPoint[];
  creationZones: MatchSpatialPoint[];
  shots: MatchShotTelemetry[];
  momentum: number[]; // 18 intervals (5 min each), -100 away to +100 home
}

export interface MatchControversy {
  id: string;
  minute: number;
  type: MatchControversyType;
  benefitedTeam: 'home' | 'away';
  affectedTeam: 'home' | 'away';
  playerId?: string;
  playerName?: string;
  headline: string;
  description: string;
  impactOnScore: boolean;
}

export type MatchReactionSource =
  | 'imprensa'
  | 'torcida'
  | 'treinador'
  | 'auxiliar'
  | 'diretoria'
  | 'jogador';

export type MatchReactionSentiment = 'positivo' | 'neutro' | 'critico' | 'tenso';

export interface MatchReactionComment {
  id: string;
  source: MatchReactionSource;
  authorName: string;
  authorRole: string;
  sentiment: MatchReactionSentiment;
  headline?: string;
  text: string;
  relatedPlayerId?: string;
}

export interface MatchReport {
  version: number;
  fixtureId: string;
  season: number;
  round: number;
  seed: number;
  competitionName: string;
  stageName: string;
  isKnockout: boolean;
  stadiumName: string;
  homeClubId: string;
  awayClubId: string;
  homeClubName: string;
  awayClubName: string;
  homeShortName: string;
  awayShortName: string;
  homeFormation: FormationKey;
  awayFormation: FormationKey;
  homeGoals: number;
  awayGoals: number;
  winnerClubId?: string;
  penaltiesScore?: string;
  teamStats: {
    home: MatchTeamStats;
    away: MatchTeamStats;
  };
  players: Record<string, MatchPlayerPerformance>;
  highlights: {
    mvpPlayerId: string;
    standoutPlayerIds: string[];
    disappointmentPlayerIds: string[];
    summaryHeadline: string;
    narrativeSummary: string;
  };
  events: MatchEvent[];
  spatial: MatchSpatialData;
  controversies: MatchControversy[];
  reactions: MatchReactionComment[];
  coachMemory?: {
    home: import('./coachDecision').CoachMatchMemory;
    away: import('./coachDecision').CoachMatchMemory;
  };
}

export interface Scout {
  id: string;
  name: string;
  nationality: string;
  specialtyRegion: ScoutingRegion;
  judgingAbility: number; // 1-20
  judgingPotential: number; // 1-20
  adaptability: number; // 1-20
  weeklyWage: number;
  hired: boolean;
  assignedRegion: ScoutingRegion | null;
  missionFocus: 'wonderkids' | 'first_team' | 'bargains';
  missionProgress: number; // 0-100
}

export interface ScoutReport {
  id: string;
  playerId: string;
  scoutId: string;
  scoutName?: string;
  scoutAccuracy?: number; // 1-20
  region: ScoutingRegion;
  knowledge: number; // 0-100
  grade: 'A+' | 'A' | 'B+' | 'B' | 'C';
  estimatedMinOvr: number;
  estimatedMaxOvr: number;
  estimatedMinPot: number;
  estimatedMaxPot: number;
  estimatedAttributes?: Record<keyof PlayerAttributes, AttributeRange>;
  potentialBand?: PotentialBand;
  observedProfile?: PlayingProfile;
  discoveredTraits?: PlayerSpecialTrait[];
  strengths?: string[];
  weaknesses?: string[];
  uncertainty?: number; // error half-width in 0-10 scale
  summary: string;
  recommendedFee: number;
  shortlisted: boolean;
  discoveredRound: number;
}

export type ObserverStage = 'inicial' | 'acompanhamento' | 'completo';

export type ScoutingCharacteristicCategory = 'tecnica' | 'fisica';

export interface ObservedCharacteristicEstimate {
  id: string;
  label: string;
  category: ScoutingCharacteristicCategory;
  min: number; // 0-100 internal estimated range
  max: number;
  bandLabel: 'Fraco' | 'Regular' | 'Bom' | 'Forte' | 'Elite';
}

export interface ObserverReport {
  playerId: string;
  observerName: string;
  stage: ObserverStage;
  roundsWatched: number;
  startedRound: number;
  lastUpdatedRound: number;
  discoveredTraits: PlayerSpecialTrait[];
  discoveredAmbition?: PlayerAmbition;
  discoveredPersonality?: PersonalityArchetype;
  observedProfile?: PlayingProfile;
  fieldStrengths: string[];
  fieldLimitations: string[];
  behavioralNotes: string;
  reliability: number; // 0-100
  uncertaintyTenScale?: number; // 0-10 scale half-width
  refinedAttributes: Partial<Record<keyof PlayerAttributes, AttributeRange>>;
  observedCharacteristics?: ObservedCharacteristicEstimate[];
  potentialBand?: PotentialBand;
  observerQuality?: number; // 1-20
  sourceMissionId?: string;
}

export type ScoutingMissionDepth = 'superficial' | 'padrao' | 'aprofundada';

export type ScoutingMissionStatus = 'ativa' | 'concluida' | 'cancelada';

export type ScoutingMissionRegionFilter = ScoutingRegion | 'TODAS';

export interface ScoutingMissionCriteria {
  position: Position;
  technicalCharacteristics: string[];
  physicalCharacteristics: string[];
  tacticalProfile: PlayingProfile | null;
  minAge: number;
  maxAge: number;
  region: ScoutingMissionRegionFilter;
  depth: ScoutingMissionDepth;
}

export type ScoutingMissionDiscoveryOutcome =
  | 'nenhum'
  | 'poucos'
  | 'varios'
  | 'talento_excepcional';

export interface ScoutingMissionCandidate {
  playerId: string;
  discoveredStep: number;
  discoveredRound: number;
  discoveredSeason: number;
  stage: ObserverStage;
  reliability: number; // 0-100
  uncertaintyTenScale: number;
  perceivedFitMin: number; // 0-100 estimated compatibility range
  perceivedFitMax: number;
  fitLabel: 'Observação Inicial' | 'Compatível' | 'Alto Encaixe' | 'Alvo Prioritário';
  isExceptionalFind: boolean;
  estimatedAttributes: Partial<Record<keyof PlayerAttributes, AttributeRange>>;
  observedCharacteristics: ObservedCharacteristicEstimate[];
  observedProfile?: PlayingProfile;
  potentialBand?: PotentialBand;
  discoveredTraits: PlayerSpecialTrait[];
  discoveredPersonality?: PersonalityArchetype;
  discoveredAmbition?: PlayerAmbition;
  scoutNote: string;
  originTag: 'clube' | 'livre' | 'promessa';
}

export interface ScoutingMissionPartialReport {
  step: number;
  season: number;
  round: number;
  stage: ObserverStage;
  reliability: number;
  playersEvaluatedSoFar: number;
  newCandidateIds: string[];
  summary: string;
}

export interface ScoutingMission {
  id: string;
  scoutId: string;
  scoutName: string;
  scoutQuality: number; // effective 1-20 rating snapshot
  objective: string;
  criteria: ScoutingMissionCriteria;
  status: ScoutingMissionStatus;
  startSeason: number;
  startRound: number;
  estimatedTotalRounds: number;
  roundsElapsed: number;
  expectedCompletionSeason: number;
  expectedCompletionRound: number;
  progress: number; // 0-100
  totalSteps: number;
  completedSteps: number;
  evaluatedPlayersCount: number;
  outcomeType?: ScoutingMissionDiscoveryOutcome;
  partialReports: ScoutingMissionPartialReport[];
  results: ScoutingMissionCandidate[];
  summaryNote: string;
  lastUpdatedSeason: number;
  lastUpdatedRound: number;
  version: number;
}

export type DirectorVerdict =
  | 'Recomenda Forte'
  | 'Recomenda com Ressalvas'
  | 'Monitorar'
  | 'Desaconselha';

export interface SportingDirectorAssessment {
  playerId: string;
  directorName: string;
  verdict: DirectorVerdict;
  tacticalFitScore: number; // 0-100
  tacticalFitLabel: 'Encaixe Ideal' | 'Compatível' | 'Adaptação Necessária' | 'Fora do Modelo';
  squadNeedLevel: 'Prioridade Alta' | 'Carência Moderada' | 'Elenco Coberto';
  financialVerdict: string;
  personalityNote: string;
  agreesWithScouts: boolean;
  disagreementReason?: string;
  summary: string;
  recommendedMaxFee: number;
}

export interface FinancialRecord {
  id: string;
  round: number;
  season: number;
  category:
    | 'Bilheteria'
    | 'Direitos de TV'
    | 'Patrocínio'
    | 'Salários'
    | 'Transferência'
    | 'Taxa de Empréstimo'
    | 'Luvas & Comissões'
    | 'Parcelas de Transferência'
    | 'Bônus Contratuais'
    | 'Olheiros'
    | 'Infraestrutura'
    | 'Base & Formação'
    | 'Compensação de Formação'
    | 'Cidade & Obras'
    | 'Premiação'
    | 'Aporte do Dono';
  description: string;
  amount: number; // positive = income, negative = expense
}

// ============================================================================
// Etapa 2: Professional Negotiation Engine (Relationships, Contracts, Promises)
// ============================================================================

export type RelationshipQualityLabel =
  | 'Excelente'
  | 'Boa'
  | 'Neutra'
  | 'Desgastada'
  | 'Ruim';

export interface RelationshipRecord {
  entityId: string;
  entityType: 'agent' | 'player' | 'club';
  /** Internal hidden affinity score (0-100); never display raw number to user. */
  score: number;
  completedDeals: number;
  failedNegotiations: number;
  rejectedOffers: number;
  promisesKept: number;
  promisesBroken: number;
  rivalryLevel: number; // 0 = none, 1 = regional, 2 = classic derby
  lastInteractionSeason: number;
  lastInteractionRound: number;
  recentNote?: string;
}

export interface PlayerAgent {
  id: string;
  name: string;
  agencyName: string;
  /** Internal negotiation personality traits (hidden from UI). */
  feeAppetite: number; // 0.05..0.14 typical commission sensitivity
  patience: number; // 2..5 negotiation rounds tolerance
  loyaltyBias: number; // 0..100 preference for long-term trusted clubs
  careerFocus: number; // 0..100 weight given to sporting step vs pure cash
  /** Optional extended traits (derived deterministically when absent for legacy saves). */
  credibility?: number; // 0..100 reliability of market rumors/info
  preferredMarkets?: string[]; // e.g., ['Brasil', 'Europa']
}

export type PromisedSquadRole =
  | 'titular_importante'
  | 'titular_regular'
  | 'rotacao'
  | 'reserva'
  | 'jovem_desenvolvimento';

export type SquadImportanceLevel =
  | 'Pilar do Elenco'
  | 'Peça Central'
  | 'Opção Frequente'
  | 'Composição de Elenco'
  | 'Projeto de Base';

export type PromiseFulfillmentStatus =
  | 'em_avaliacao'
  | 'cumprida'
  | 'em_risco'
  | 'descumprida';

export interface PlayerRolePromiseTracker {
  promisedRole: PromisedSquadRole;
  squadImportance: SquadImportanceLevel;
  assignedSeason: number;
  assignedRound: number;
  status: PromiseFulfillmentStatus;
  eligibleTeamMatches: number;
  matchesStarted: number;
  matchesPlayed: number;
  consecutiveSnubs: number;
  breachCount: number;
  transferRequested: boolean;
  lastEvaluatedRound: number;
  lastEvaluatedSeason: number;
  note: string;
}

export interface PlayerContractDetails {
  signedSeason: number;
  signedRound: number;
  weeklyWage: number;
  contractYears: number;
  signingBonus: number; // luvas (upfront, never recurring weekly wage)
  agentCommission: number; // upfront commission
  appearanceBonus: number; // triggered at 15 matches in a season
  goalAssistBonus: number; // triggered at goal/assist target in a season
  titleBonus: number; // triggered on league/cup title
  performanceBonus: number; // triggered on avg rating >= 7.2 with >= 10 matches
  promisedRole: PromisedSquadRole;
  squadImportance: SquadImportanceLevel;
  releaseClause: number; // 0 = none
  promotionWageRisePct: number; // 0, 10, 15
  sellOnClubId?: string | null;
  sellOnPct?: number; // 0..30
  promiseTracker: PlayerRolePromiseTracker;
}

export type NegotiationStage = 'clube' | 'pessoal' | 'concluida' | 'encerrada';

export type NegotiationProximitySignal =
  | 'muito_distante'
  | 'pouco_interessante'
  | 'considerando'
  | 'proximo_acordo'
  | 'ultima_oportunidade'
  | 'encerrada'
  | 'acordo_fechado';

export interface ClubTransferOffer {
  upfrontFee: number;
  installmentsTotal: number;
  installmentSeasons: 1 | 2 | 3;
  performanceAddOns: number; // club-to-club conditional bonus (e.g. 20 matches or title)
  sellOnPct: number; // 0..30
  includedPlayerId: string | null;
}

export interface PersonalContractOffer {
  weeklyWage: number;
  contractYears: number; // 1..5
  signingBonus: number; // luvas
  agentCommission: number;
  appearanceBonus: number;
  goalAssistBonus: number;
  titleBonus: number;
  performanceBonus: number;
  promisedRole: PromisedSquadRole;
  squadImportance: SquadImportanceLevel;
  releaseClause: number;
  promotionWageRisePct: number; // 0, 10, 15
}

export interface NegotiationTurnEntry {
  id: string;
  round: number;
  season: number;
  phase: 'clube' | 'pessoal';
  actor: 'clube_usuario' | 'clube_vendedor' | 'jogador' | 'agente' | 'sistema';
  signal: NegotiationProximitySignal;
  message: string;
  summary?: string;
}

/** Internal hidden bounds for a negotiation session; NEVER expose raw values in UI. */
export interface NegotiationHiddenLimits {
  sellerMinNetValue: number;
  sellerTargetValue: number;
  sellerMaxInstallmentShare: number; // 0..0.65
  sellerPrefersCash: boolean;
  sellerPatienceLeft: number;
  sellerMaxPatience: number;
  playerMinWage: number;
  playerTargetWage: number;
  playerMinSigningBonus: number;
  playerMinRoleRank: number; // 1 (jovem) .. 5 (titular_importante)
  playerSportingInterest: number; // 0..100
  playerPatienceLeft: number;
  playerMaxPatience: number;
  agentMinCommission: number;
  agentTargetCommission: number;
  agentMinPackageValue: number;
  agentPatienceLeft: number;
}

export interface NegotiationSession {
  id: string;
  playerId: string;
  sellingClubId: string | null;
  agentId: string;
  isFreeAgent: boolean;
  stage: NegotiationStage;
  startedSeason: number;
  startedRound: number;
  lastUpdatedSeason: number;
  lastUpdatedRound: number;
  clubAttempts: number;
  personalAttempts: number;
  clubSignal: NegotiationProximitySignal;
  personalSignal: NegotiationProximitySignal;
  clubReaction: string;
  playerReaction: string;
  agentReaction: string;
  lastClubOffer: ClubTransferOffer | null;
  clubCounterOffer: ClubTransferOffer | null;
  agreedClubOffer: ClubTransferOffer | null;
  lastPersonalOffer: PersonalContractOffer | null;
  personalCounterOffer: PersonalContractOffer | null;
  agreedPersonalOffer: PersonalContractOffer | null;
  closedReason?: string;
  cooldownUntilSeason?: number;
  cooldownUntilRound?: number;
  history: NegotiationTurnEntry[];
  hiddenLimits: NegotiationHiddenLimits;
}

export interface TransferInstallmentSchedule {
  id: string;
  playerId: string;
  playerName: string;
  fromClubId: string; // buyer paying
  toClubId: string; // seller receiving
  totalAmount: number;
  remainingAmount: number;
  perSeasonAmount: number;
  seasonsRemaining: number;
  nextDueSeason: number;
  createdSeason: number;
  createdRound: number;
}

export type ConditionalBonusKind =
  | 'club_appearances'
  | 'player_appearances'
  | 'player_goal_assist'
  | 'player_title'
  | 'player_performance';

export interface ConditionalBonusObligation {
  id: string;
  kind: ConditionalBonusKind;
  playerId: string;
  playerName: string;
  payerClubId: string;
  recipientClubId?: string | null; // set for club-to-club add-on; null for player bonus
  amount: number;
  threshold: number;
  description: string;
  recurringAnnual: boolean;
  paidSeasons: number[];
  settled: boolean;
  createdSeason: number;
}

export interface SellOnClauseRecord {
  id: string;
  playerId: string;
  playerName: string;
  holdingClubId: string;
  beneficiaryClubId: string;
  beneficiaryClubName: string;
  percentage: number; // 5..30
  createdSeason: number;
  active: boolean;
}

export interface NegotiationSystemState {
  version: number;
  agents: Record<string, PlayerAgent>;
  playerAgentMap: Record<string, string>;
  agentRelations: Record<string, RelationshipRecord>;
  playerRelations: Record<string, RelationshipRecord>;
  clubRelations: Record<string, RelationshipRecord>;
  sessions: Record<string, NegotiationSession>; // keyed by playerId
  installments: TransferInstallmentSchedule[];
  activeBonuses: ConditionalBonusObligation[];
  sellOnClauses: SellOnClauseRecord[];
  processedLoanEventIds?: string[];
}

export interface SeasonAward {
  season: number;
  leagueId: string;
  championClubId: string;
  championName: string;
  topScorer: { playerId: string; name: string; clubName: string; goals: number };
  topAssister: { playerId: string; name: string; clubName: string; assists: number };
  mvp: { playerId: string; name: string; clubName: string; avgRating: number };
  youngPlayer: { playerId: string; name: string; clubName: string; avgRating: number; age: number };
  cupChampions?: Array<{ cupName: string; championName: string; isUser: boolean }>;
  promotions?: Array<{ clubId: string; clubName: string; fromLeague: string; toLeague: string; isUser: boolean }>;
  relegations?: Array<{ clubId: string; clubName: string; fromLeague: string; toLeague: string; isUser: boolean }>;
}

export interface TacticalMetrics {
  attackPower: number;
  midfieldControl: number;
  defenseSolidity: number;
  pressingIntensity: number;
  compactness: number;
  widthSpread: number;
  tacticalFit: number;
  expectedPossession: number;
  zoneControl: {
    defensiveThird: number;
    middleThird: number;
    attackingThird: number;
  };
  passingLinks: Array<{ fromSlot: number; toSlot: number; strength: number }>;
}

// Hometown FC: Town Building, Owner Dynasty & Executive Desk
export interface TownProjects {
  stadium: number; // 1-5
  commerce: number; // 1-5
  transport: number; // 1-5
  communityYouth: number; // 1-5
  healthPark: number; // 1-5
}

export interface TownNpc {
  id: string;
  name: string;
  role: 'Prefeito(a)' | 'Líder da Torcida' | 'Diretor de Futebol' | 'Empresário Local';
  approval: number; // 0-100
  perkSummary: string;
}

export interface TownState {
  cityName: string;
  stateCode: string;
  tier: 1 | 2 | 3 | 4 | 5;
  population: number;
  happiness: number; // 0-100
  projects: TownProjects;
  npcs: TownNpc[];
}

export interface OwnerAsset {
  id: string;
  name: string;
  category: 'Imóvel' | 'Veículo' | 'Negócio';
  cost: number;
  weeklyPassiveIncome: number;
  prestigeBonus: number;
  owned: boolean;
}

export interface OwnerHeir {
  id: string;
  name: string;
  age: number;
  ambition: 'Gestor do Clube' | 'Promessa da Base';
  talent: number; // 65-92
  promotedToSquad?: boolean;
}

export interface CoachCompetencies {
  perception: number; // 1-100
  judgment: number; // 1-100
  execution: number; // 1-100
}

export interface CoachPersonalityTraits {
  riskAppetite: number; // 1-100 (low = conservative, high = bold)
  patience: number; // 1-100 (low = reactive/impulsive, high = patient)
  adaptability: number; // 1-100 (low = dogmatic, high = pragmatic)
  demandingness: number; // 1-100 (low = tolerant, high = demanding)
}

export interface ClubStaffCoach {
  id?: string;
  name: string;
  style: 'Ofensivo' | 'Equilibrado' | 'Posse & Base' | 'Defesa Sólida';
  rating: number; // 65-95
  preferredFormation: FormationKey;
  weeklyWage: number;
  trust?: number; // 0-100 relationship with President
  isInterim?: boolean;
  competencies?: CoachCompetencies;
  personalityTraits?: CoachPersonalityTraits;
}

export interface ClubSportingDirector {
  name: string;
  rating: number; // 65-95
  specialty: string;
  weeklyWage: number;
}

export type ClubEmployeeRole =
  | 'Diretor de Futebol'
  | 'Diretor Financeiro'
  | 'Diretor de Base'
  | 'Preparador Físico'
  | 'Médico do Clube'
  | 'Fisioterapeuta'
  | 'Chefe de Olheiros'
  | 'Diretor de Marketing';

export interface ClubEmployee {
  id: string;
  name: string;
  role: ClubEmployeeRole;
  rating: number; // 60-95
  trust: number; // 0-100
  weeklyWage: number;
  specialty: string;
}

export interface StaffCandidate {
  id: string;
  name: string;
  age: number;
  nationality: string;
  role: ClubEmployeeRole;
  rating: number; // 60-95
  weeklyWage: number;
  signingFee: number;
  specialty: string;
  experienceLabel: string;
}

export interface CoachCandidate extends ClubStaffCoach {
  id: string;
  age: number;
  nationality: string;
  signingFee: number;
  experienceLabel: string;
}

export interface StaffMarketState {
  coaches: CoachCandidate[];
  employees: StaffCandidate[];
  lastRefreshedSeason: number;
  lastRefreshedRound: number;
  refreshCount: number;
}

export type ConversationCategory = 'president' | 'coach' | 'players' | 'staff' | 'agents';

export type ConversationTone = 'apoio' | 'estrategia' | 'cobranca' | 'beneficio';

export interface ConversationMessage {
  id: string;
  round: number;
  season: number;
  sender: 'president' | 'contact' | 'system';
  senderName: string;
  text: string;
  impactSummary?: string;
}

export interface ConversationThread {
  contactId: string;
  category: ConversationCategory;
  messages: ConversationMessage[];
  lastTalkedRound: number;
  lastTalkedSeason: number;
}

export interface ConversationTopic {
  id: string;
  label: string;
  tone: ConversationTone;
  description: string;
  cost?: number;
}

export interface OwnerProfile {
  name: string;
  roleTitle?: string; // Default: 'CEO & Proprietário'
  age: number;
  generation: number;
  personalWealth: number;
  weeklyDividend: number;
  married: boolean;
  spouseName: string | null;
  heirs: OwnerHeir[];
  assets: OwnerAsset[];
  delegateLineupToCoach: boolean;
  coach: ClubStaffCoach;
  /** Legacy compatibility projection synchronized from canonical Diretor de Futebol in orgChart/staff */
  sportingDirector: ClubSportingDirector;
  staff: ClubEmployee[];
  /** Roles explicitly left vacant after CEO dismissal until a replacement is hired */
  vacantStaffRoles?: ClubEmployeeRole[];
}

export type ExecutiveProposalType =
  | 'transfer_recommendation'
  | 'sponsor_deal'
  | 'city_event'
  | 'youth_promotion'
  | 'coach_request';

export interface ExecutiveProposal {
  id: string;
  round: number;
  type: ExecutiveProposalType;
  senderName: string;
  senderRole: string;
  title: string;
  description: string;
  cost: number; // positive = club pays, negative = club receives
  playerId?: string;
  youthCandidate?: {
    name: string;
    nationality?: string;
    position: Position;
    age: number;
    overall: number;
    potential: number;
    playingProfile?: PlayingProfile;
    potentialBand?: PotentialBand;
    specialTraits?: PlayerSpecialTrait[];
    ambition?: PlayerAmbition;
    personality?: PlayerPersonality;
    attributes?: PlayerAttributes;
    secondaryPositions?: Position[];
  };
  npcId?: string;
  npcApprovalDelta?: number;
  fanApprovalDelta?: number;
  populationDelta?: number;
  sponsorWeeklyBonus?: number;
  // Governance Etapa 1: Unified approval request metadata (optional for legacy save compatibility)
  season?: number;
  decisionCategory?: GovernanceDecisionCategory;
  department?: GovernanceDepartment;
  requesterMemberId?: string;
  requesterRoleId?: OrganizationalRoleId;
  proposedAction?: string;
  rationale?: string;
  financialImpact?: number;
  createdSeason?: number;
  createdRound?: number;
  expiresRound?: number;
  status?: ApprovalRequestStatus;
  decisionHistory?: ApprovalDecisionHistoryEntry[];
  executionResult?: ApprovalExecutionResult;
}

export interface CustomClubOptions {
  clubName: string;
  shortName: string;
  cityName: string;
  stateCode: string;
  stateCupId: StateCupId;
  ownerName: string;
  primaryColor: string;
  secondaryColor: string;
  stadiumName: string;
}

export type NewsCategory = 'desempenho' | 'mercado' | 'diretoria';

export type NewsOutlet =
  | 'Gazeta do Gramado'
  | 'Diário da Bola BR'
  | 'Portal Mercado FC'
  | 'Folha Regional'
  | 'Arena 360';

export type BoardStatementType =
  | 'back_squad'
  | 'market_ambition'
  | 'rally_fans'
  | 'demand_response';

export type NewsEditorialKind =
  | 'noticia'
  | 'analise'
  | 'opiniao'
  | 'especulacao'
  | 'entrevista'
  | 'coletiva';

export type NewsVerificationStatus =
  | 'fato_confirmado'
  | 'analise'
  | 'opiniao'
  | 'especulacao'
  | 'desmentida'
  | 'corrigida';

export interface NewsArticle {
  id: string;
  season: number;
  round: number;
  dayLabel: string;
  category: NewsCategory;
  outlet: NewsOutlet;
  headline: string;
  summary: string;
  quote?: {
    speaker: string;
    role: string;
    text: string;
  };
  relatedClubId?: string;
  relatedPlayerId?: string;
  isBreaking?: boolean;
  read?: boolean;
  /** Optional Etapa 4 editorial metadata (100% compatible with existing articles & legacy saves). */
  editorialKind?: NewsEditorialKind;
  journalistId?: string;
  journalistName?: string;
  journalistRole?: string;
  verifiedEventRef?: string;
  repercussionNote?: string;
  aiGenerated?: boolean;
  /** Optional Etapa 5 epistemic verification, correction & character repercussion metadata. */
  verificationStatus?: NewsVerificationStatus;
  correctionNote?: string;
  correctedSeason?: number;
  correctedRound?: number;
  correctionEvidenceRef?: string;
  repercussionActorIds?: string[];
  /** Optional privacy level distinguishing internal/private information from press/public news. */
  privacy?: PersonalEventPrivacyLevel;
}

export type GameScreen = 'title' | 'playing' | 'season_end';

export type WorkspaceTab =
  | 'overview'
  | 'calendar'
  | 'live_match'
  | 'match_report'
  | 'squad'
  | 'youth'
  | 'news'
  | 'conversations'
  | 'hometown'
  | 'board_staff'
  | 'owner'
  | 'infrastructure'
  | 'tactics'
  | 'transfers'
  | 'scouting'
  | 'finances'
  | 'stats';

export interface EcosystemCompensationRules {
  solidarityPoolPct: number; // default 0.05 (5%)
  domesticSolidarityMultiplier: number; // default 0.85
  internationalSolidarityMultiplier: number; // default 1.15
  maxSolidarityPct: number; // default 0.065
  minFeeForSolidarity: number; // default 250_000
  trainingCompEnabled: boolean;
  trainingCompMaxAge: number; // default 23
}

export interface FormationCompensationRecord {
  id: string;
  season: number;
  round: number;
  mechanism: 'solidariedade' | 'formacao';
  playerId: string;
  playerName: string;
  fromClubId: string | null;
  fromClubName: string;
  toClubId: string;
  toClubName: string;
  recipientClubId: string;
  recipientClubName: string;
  transferFee: number;
  contributionWeight: number;
  amount: number;
  isInternational: boolean;
}

export interface ClubFormationStats {
  clubId: string;
  formativeReputation: number; // 0-100
  reputationHistory: Array<{ season: number; reputation: number }>;
  totalSolidarityEarned: number;
  totalTrainingCompEarned: number;
  totalAcademySalesRevenue: number;
  totalTransferSalesRevenue: number;
  graduatesPromoted: number;
  graduatesSold: number;
  topRevealedPlayerIds: string[];
  recentSales: Array<{
    season: number;
    playerId: string;
    playerName: string;
    toClubName: string;
    fee: number;
    isHomegrown: boolean;
  }>;
}

export interface HistoricalPlayerEntry {
  playerId: string;
  playerName: string;
  position: Position;
  nationality: string;
  originCity: string;
  originProjectOrClub: string;
  originTier: FormativeOriginTier;
  primaryClubId: string;
  primaryClubName: string;
  formativeClubNames: string[];
  category: 'lenda' | 'idolo' | 'origem_modesta';
  peakOverall: number;
  totalMatches: number;
  totalGoals: number;
  totalAssists: number;
  titlesWon: number;
  retiredSeason?: number;
  summary: string;
}

export interface HistoricalTransferRecord {
  id: string;
  season: number;
  round: number;
  playerId: string;
  playerName: string;
  playerAge: number;
  position: Position;
  fromClubId: string | null;
  fromClubName: string;
  toClubId: string;
  toClubName: string;
  fee: number;
  isInternational: boolean;
  isAcademyGraduate: boolean;
  solidarityTotal: number;
  formativeClubNames: string[];
}

export interface HistoricalHighlightEntry {
  id: string;
  season: number;
  kind: 'grande_revelacao' | 'origem_pequena' | 'grande_fracasso' | 'clube_formador';
  playerId?: string;
  playerName?: string;
  clubId?: string;
  clubName?: string;
  originCity?: string;
  headline: string;
  detail: string;
}

export interface RegionalTalentMemory {
  key: string; // normalized city|country key
  cityName: string;
  country: string;
  region: ScoutingRegion;
  reputationScore: number; // 15-100
  revealedProCount: number;
  topTierProCount: number;
  totalSolidarityGenerated: number;
  projectsReputation: Record<string, number>;
  notablePlayers: Array<{
    playerId: string;
    playerName: string;
    clubName: string;
    peakOverall: number;
    season: number;
  }>;
}

export interface SeasonEcosystemChronicle {
  season: number;
  transfersCount: number;
  loansCount: number;
  totalTransferVolume: number;
  totalSolidarityPaid: number;
  retirementsCount: number;
  avgSeniorMarketValue: number;
  topTransferHeadline?: string;
  topRevelationHeadline?: string;
  /** Optional Stage 5.2 historical integration fields from livingUniverseEngine. */
  topRivalryHeadline?: string;
  majorClubCrisisHeadline?: string;
  coachChangesCount?: number;
}

export interface WorldFootballHistory {
  hallOfFame: HistoricalPlayerEntry[];
  transferRecords: HistoricalTransferRecord[];
  topAcademySales: HistoricalTransferRecord[];
  notableHighlights: HistoricalHighlightEntry[];
  seasonChronicles: SeasonEcosystemChronicle[];
}

export interface FootballEcosystemState {
  version: number;
  rules: EcosystemCompensationRules;
  compensationLedger: FormationCompensationRecord[];
  clubFormationStats: Record<string, ClubFormationStats>;
  regionalMemory: Record<string, RegionalTalentMemory>;
  history: WorldFootballHistory;
  sequence: number;
}

export type CoachRelationshipStatus =
  | 'aliado'
  | 'confiante'
  | 'profissional'
  | 'inquieto'
  | 'frustrado'
  | 'rompido';

export interface CoachRelationshipState {
  trust: number; // 0-100
  respect: number; // 0-100
  projectIdentification: number; // 0-100
  opportunitySatisfaction: number; // 0-100
  fairnessPerception: number; // 0-100
  status: CoachRelationshipStatus;
  statusLabel: string;
  consecutiveBenchRounds: number;
  subbedEarlyFriction: number; // recent substitution resentment count
  lastUpdatedSeason: number;
  lastUpdatedRound: number;
}

export type MaritalStatus =
  | 'solteiro'
  | 'relacionamento'
  | 'casado'
  | 'separado'
  | 'divorciado';

export type PersonalEventPrivacyLevel =
  | 'privado'   // conhecido apenas pelo jogador
  | 'clube'     // compartilhado com o clube (sem imprensa)
  | 'imprensa'  // chegou à imprensa (apuração / bastidores)
  | 'publico';  // efetivamente público

export type PersonalEventCategory =
  | 'familia'
  | 'moradia'
  | 'financeiro'
  | 'pessoal'
  | 'carreira'
  | 'disciplinar';

export type LegalStatus =
  | 'nenhum'
  | 'suspeita'
  | 'investigacao'
  | 'acusacao'
  | 'condenacao'
  | 'arquivado';

export type PersonalLifeEventKind =
  | 'casamento'
  | 'nascimento_filho'
  | 'separacao'
  | 'divorcio'
  | 'mudanca_residencia'
  | 'compra_imovel'
  | 'problema_familiar'
  | 'conquista_pessoal'
  | 'dificuldade_financeira'
  | 'falecimento_familiar'
  | 'troca_empresario'
  | 'adaptacao_cidade'
  // Ocorrências disciplinares e comportamentais raras
  | 'flagra_festa'
  | 'problema_alcool_indisciplina'
  | 'infracao_transito'
  | 'ocorrencia_criminal'
  | 'agressao_violencia'
  | 'conflito_publico';

export interface PersonalLifeEventRecord {
  id: string;
  kind: PersonalLifeEventKind;
  category: PersonalEventCategory;
  season: number;
  round: number;
  summary: string;
  privacy: PersonalEventPrivacyLevel;
  legalStatus?: LegalStatus;
}

export interface ActivePersonalLifeEffect {
  kind: PersonalLifeEventKind;
  label: string;
  summary: string;
  sentiment: 'positivo' | 'neutro' | 'negativo';
  focusModifier: number; // subtle -0.05 to +0.03 match concentration factor
  moraleModifier: number; // weekly morale drift -4 to +4
  roundsRemaining: number;
  startedSeason: number;
  startedRound: number;
  category?: PersonalEventCategory;
  privacy?: PersonalEventPrivacyLevel;
  legalStatus?: LegalStatus;
  familyStabilityImpact?: number;
  behaviorImpact?: number; // subtle impact on trust/discipline/conduct
  publicImageImpact?: number;
  unavailableRoundsRemaining?: number; // optional sporting unavailability for serious cases
}

export interface PlayerPersonalLife {
  maritalStatus: MaritalStatus;
  hasChildren: boolean;
  childrenCount: number;
  cityAdaptation: number; // 0-100
  familyStability: number; // 0-100
  activeEffect?: ActivePersonalLifeEffect | null;
  lastEventSeason?: number;
  lastEventRound?: number;
  recentEventSummary?: string;
  /** Persistent property ownership state (safe defaults for legacy saves). */
  ownsProperty?: boolean;
  propertyCount?: number;
  /** Tracks marriage/separation history to avoid contradictory or repeated events. */
  marriageCount?: number;
  lastSeparationSeason?: number;
  lastMarriageSeason?: number;
  lastBirthSeason?: number;
  /** Optional public image (0-100) affected by serious public/press occurrences. */
  publicImage?: number;
  /** Bounded personal & disciplinary event history for anti-repetition and fairness. */
  eventHistory?: PersonalLifeEventRecord[];
  /** Number of disciplinary incidents on record (used for coherence/escalation). */
  disciplinaryIncidentsCount?: number;
  /** Optional legal status when a rare legal occurrence is active. */
  activeLegalStatus?: LegalStatus;
  /** Optional approved personal leave (distinct from injury, suspension, or indiscipline). */
  activeLeave?: ActivePersonalLeave | null;
}

export type PersonalLeaveReason =
  | 'casamento'
  | 'nascimento_adocao'
  | 'saude_familiar'
  | 'falecimento_familiar'
  | 'mudanca_emergencia'
  | 'motivo_pessoal_sigiloso';

export type PersonalLeaveUrgency = 'baixa' | 'media' | 'alta' | 'critica';

export type PersonalLeaveStatus =
  | 'pendente'
  | 'aprovada'
  | 'negociada'
  | 'recusada'
  | 'concluida'
  | 'cancelada';

export type PersonalLeaveRecipient =
  | 'ceo'
  | 'treinador'
  | 'diretor_futebol'
  | 'diretor_base';

export interface ActivePersonalLeave {
  requestId: string;
  reason: PersonalLeaveReason;
  label: string;
  privacy: PersonalEventPrivacyLevel;
  startedSeason: number;
  startedRound: number;
  matchesRemaining: number;
  trainingDaysRemaining: number;
  totalMatchesApproved: number;
}

export interface PersonalLeaveRequest {
  id: string;
  playerId: string;
  playerName: string;
  clubId: string;
  reason: PersonalLeaveReason;
  disclosedReason: boolean;
  urgency: PersonalLeaveUrgency;
  requestedMatches: number;
  requestedTrainingDays: number;
  approvedMatches?: number;
  approvedTrainingDays?: number;
  requestedSeason: number;
  requestedRound: number;
  startRound: number;
  endRound?: number;
  recipient: PersonalLeaveRecipient;
  resolvedBy?: PersonalLeaveRecipient;
  requiresCEODecision: boolean;
  privacy: PersonalEventPrivacyLevel;
  status: PersonalLeaveStatus;
  playerMessage: string;
  decisionNote?: string;
  resolvedSeason?: number;
  resolvedRound?: number;
}

export type PlayerMemoryKind =
  | 'promessa_feita'
  | 'promessa_cumprida'
  | 'promessa_quebrada'
  | 'conversa'
  | 'conflito'
  | 'reconciliacao'
  | 'relacao'
  | 'vida_pessoal'
  | 'decisao'
  | 'substituicao'
  | 'saude';

export interface PlayerMemoryEntry {
  id: string;
  season: number;
  round: number;
  kind: PlayerMemoryKind;
  summary: string;
  sentiment: 'positivo' | 'neutro' | 'negativo';
  impactWeight: number; // 1-10
  relatedEntityId?: string;
  relatedEntityName?: string;
}

export type BehavioralPromiseKind =
  | 'mais_minutos'
  | 'titularidade'
  | 'renovacao'
  | 'transferencia'
  | 'espaco_base'
  | 'resolucao_conflito';

export interface PlayerBehavioralPromise {
  id: string;
  kind: BehavioralPromiseKind;
  description: string;
  madeSeason: number;
  madeRound: number;
  deadlineSeason: number;
  deadlineRound: number;
  status: 'ativa' | 'cumprida' | 'quebrada';
  targetMatches?: number;
  progressMatches?: number;
}

export type ReturnManagementPerception =
  | 'respaldado'
  | 'equilibrado'
  | 'pressionado'
  | 'esquecido';

export interface PlayerMedicalPsychologyState {
  physicalConfidence: number; // 0-100: confidence in own physical condition
  reinjuryFear: number; // 0-100: fear of suffering another injury
  absenceFrustration: number; // 0-100: frustration from prolonged absence / missed decisive matches
  returnAnxiety: number; // 0-100: eagerness/anxiety to rush back after important injury
  returnManagementPerception: ReturnManagementPerception;
  statusTag: string; // concise PT-BR tag (empty when at baseline)
  lastProcessedSeason: number;
  lastProcessedRound: number;
  lastInjuryEventId?: string;
  lastClearedEventId?: string;
  lastReliefEventId?: string;
  missedDecisiveMatchIds?: string[];
  postClearanceCleanAppearances: number;
  reliefRoundsRemaining: number;
  lastSituationSeason?: number;
  lastSituationRound?: number;
}

export interface PlayerBehavioralProfile {
  coachRelation: CoachRelationshipState;
  personalLife: PlayerPersonalLife;
  memories: PlayerMemoryEntry[]; // compact bounded history (max 12)
  activePromises: PlayerBehavioralPromise[];
  currentSituationTag: string; // concise human-readable status e.g. 'Integrado ao grupo', 'Busca mais minutos'
  squadStandingLabel: string; // e.g. 'Referência do vestiário', 'Titular consolidado', 'Em adaptação'
  medicalPsychology?: PlayerMedicalPsychologyState;
}

export type PeerRelationType =
  | 'amizade'
  | 'mentoria'
  | 'respeito'
  | 'disputa_posicao'
  | 'rivalidade'
  | 'conflito';

export interface PlayerPeerRelation {
  id: string;
  clubId: string;
  playerAId: string;
  playerBId: string;
  type: PeerRelationType;
  strength: number; // -100 to 100
  startedSeason: number;
  startedRound: number;
  lastUpdatedRound: number;
  note: string;
}

export interface DressingRoomAffinityGroup {
  id: string;
  name: string;
  description: string;
  memberIds: string[];
}

export interface DressingRoomState {
  clubId: string;
  atmosphere: number; // 0-100
  cohesionLabel: string;
  captainId?: string;
  leaderIds: string[];
  affinityGroups: DressingRoomAffinityGroup[];
  relations: PlayerPeerRelation[];
  recentSummary: string;
}

export type DialogueSituationKind =
  | 'reserva_insatisfeito'
  | 'promessa_quebrada'
  | 'conflito_vestiario'
  | 'vida_pessoal'
  | 'ocorrencia_disciplinar'
  | 'oportunidade_base'
  | 'substituicao_tensa'
  | 'retorno_lesao'
  | 'preocupacao_saude'
  | 'apoio_lideranca'
  | 'renovacao_lealdade'
  | 'iniciativa_treinador'
  | 'pedido_emprestimo'
  | 'pedido_transferencia'
  | 'pedido_renovacao'
  | 'sugestao_funcao_tatica'
  | 'apoio_relacao_comissao'
  | 'abordagem_empresario'
  | 'convite_empresario';

export type DialogueChoiceIntent =
  | 'compreensao'
  | 'profissionalismo'
  | 'prometer_oportunidades'
  | 'explicar_decisao'
  | 'negociar_solucao'
  | 'pedir_tempo'
  | 'contraproposta'
  | 'recusar_justificativa'
  | 'solicitar_informacoes'
  | 'estabelecer_limites'
  | 'encaminhar_negociacao'
  | 'elogiar'
  | 'mediar'
  | 'aceitar_convite'
  | 'recusar_convite'
  | 'encerrar';

export interface DialogueChoiceOption {
  id: string;
  intent: DialogueChoiceIntent;
  label: string;
  previewHint: string;
}

export interface DialogueTurnMessage {
  id: string;
  turn: number;
  sender: 'manager' | 'character' | 'system';
  senderName: string;
  text: string;
  toneTag?: string;
}

export interface ChainedDialogueSession {
  id: string;
  targetType: 'player' | 'agent';
  entityId: string; // playerId or agentId
  entityName: string;
  entitySubtitle: string;
  relatedPlayerId?: string; // e.g., rival teammate in conflict or agent's client
  situationKind: DialogueSituationKind;
  situationId?: string; // links back to pendingSituation or agentOutreach
  initiatedBy: 'character' | 'manager';
  title: string;
  season: number;
  round: number;
  turn: number;
  maxTurns: number;
  status: 'ativa' | 'concluida';
  messages: DialogueTurnMessage[];
  availableChoices: DialogueChoiceOption[];
  outcomeSummary?: string;
  chosenIntents: DialogueChoiceIntent[];
  /** Optional expiration round preventing stale multi-turn conversations from applying late effects. */
  expiresRound?: number;
  /** Optional player ID eligible to be routed into the official negotiation modal. */
  suggestedNegotiationPlayerId?: string;
  /** Optional suggested negotiation mode for UI handoff (never auto-executes). */
  suggestedNegotiationMode?: 'transfer' | 'loan' | 'renewal';
  /** Optional flag indicating the conversation revealed extra context mid-thread. */
  infoRevealed?: boolean;
}

export interface PendingBehavioralSituation {
  id: string;
  targetType: 'player' | 'agent';
  entityId: string;
  entityName: string;
  entitySubtitle: string;
  relatedPlayerId?: string;
  kind: DialogueSituationKind;
  urgency: 'alta' | 'media';
  headline: string;
  summary: string;
  createdSeason: number;
  createdRound: number;
  expiresRound: number;
  resolved: boolean;
  /** Optional plain-language details describing what the player seeks (no hidden stats). */
  desiredOutcome?: string;
  /** Optional factual context that triggered the initiative. */
  contextNote?: string;
  /** Optional qualitative preview of possible consequences (attend, refuse, ignore). */
  consequencesPreview?: string;
  /** True when the demand requires an administrative/contractual CEO decision. */
  requiresCEODecision?: boolean;
  /** Deterministic key used for deduplication and cooldown tracking. */
  cooldownKey?: string;
}

export type AgentOutreachKind =
  | 'apresentar_jogador'
  | 'questionar_situacao'
  | 'sugerir_transferencia'
  | 'sondar_renovacao'
  | 'interesse_mercado'
  | 'alerta_insatisfacao'
  | 'reacao_negociacao'
  | 'convite_social';

export interface AgentOutreachItem {
  id: string;
  agentId: string;
  agentName: string;
  agencyName: string;
  kind: AgentOutreachKind;
  playerId?: string;
  playerName?: string;
  headline: string;
  summary: string;
  season: number;
  round: number;
  expiresRound: number;
  status: 'pendente' | 'respondida' | 'expirada';
  /** Optional factual context explaining why the agent reached out. */
  contextNote?: string;
  /** Optional plain-language description of what the agent seeks. */
  desiredOutcome?: string;
  /** Optional qualitative reliability hint (derived from agent credibility). */
  credibilityHint?: string;
  /** Optional club name mentioned in external interest approaches. */
  interestedClubName?: string;
  /** Deterministic cooldown key for deduplication and cadence control. */
  cooldownKey?: string;
}

export type InitiativeReferralKind =
  | 'loan_evaluation'
  | 'transfer_evaluation'
  | 'renewal_negotiation'
  | 'coach_tactical_suggestion'
  | 'coach_relationship_followup';

export type InitiativeReferralStatus =
  | 'pendente'
  | 'avaliada'
  | 'aceita'
  | 'rejeitada'
  | 'encerrada';

export interface PlayerInitiativeReferral {
  id: string;
  sourceSituationId?: string;
  sourceDialogueId?: string;
  playerId: string;
  playerName: string;
  kind: InitiativeReferralKind;
  originInitiative: DialogueSituationKind;
  status: InitiativeReferralStatus;
  createdSeason: number;
  createdRound: number;
  updatedRound: number;
  summary: string;
  /** Official engine/staff channel that owns evaluation (never auto-executes deals or lineups). */
  officialChannel:
    | 'loan_engine'
    | 'transfer_negotiation'
    | 'contract_renewal'
    | 'coach_staff';
  /** Number of eligible loan destinations returned by getEligibleLoanDestinations. */
  eligibleDestinationsCount?: number;
  /** Read-only snapshot of top eligible loan destination club IDs. */
  suggestedDestinationClubIds?: string[];
  /** Whether official renewal gates currently block extending the contract. */
  renewalBlocked?: boolean;
  /** Plain-language note grounded in official evaluator checks (no invented offers). */
  evaluationNote?: string;
  /** Final coach assessment for tactical or relationship follow-up referrals. */
  coachDecision?: {
    coachName: string;
    verdict: 'considerar' | 'rejeitar' | 'acompanhar';
    reason: string;
    decidedSeason: number;
    decidedRound: number;
  };
}

export interface ClubBehavioralSystemState {
  version: number;
  dressingRooms: Record<string, DressingRoomState>;
  pendingSituations: PendingBehavioralSituation[];
  agentOutreaches: AgentOutreachItem[];
  activeDialogues: Record<string, ChainedDialogueSession>; // keyed by entityId
  recentDialogueSummaries: Array<{
    id: string;
    entityId: string;
    entityName: string;
    season: number;
    round: number;
    outcomeSummary: string;
  }>;
  lastPersonalEventRound: number;
  lastAgentOutreachRound: number;
  processedEventIds: string[];
  /** Optional pending/active personal leave requests (safe default [] for legacy saves). */
  leaveRequests?: PersonalLeaveRequest[];
  /** Optional bounded history of resolved personal leave requests. */
  leaveHistory?: PersonalLeaveRequest[];
  /** Optional deterministic cooldown map keyed by `${entityId}:${kind}` (bounded). */
  initiativeCooldowns?: Record<string, { season: number; round: number }>;
  /** Optional guard preventing reprocessing initiatives for the same season/round. */
  initiativeLastEvaluatedKey?: string;
  /** Optional bounded list of expired situation IDs whose ignored consequence was already applied. */
  ignoredSituationIds?: string[];
  /** Optional bounded list of real referrals routed from player initiatives to official flows/coach. */
  initiativeReferrals?: PlayerInitiativeReferral[];
  /** Optional deterministic cooldown map for proactive agent outreaches (bounded). */
  agentOutreachCooldowns?: Record<string, { season: number; round: number }>;
  /** Optional guard preventing reprocessing agent outreaches for the same season/round. */
  agentOutreachLastEvaluatedKey?: string;
  /** Optional bounded list of expired outreach IDs whose ignored consequence was already applied. */
  ignoredOutreachIds?: string[];
}

// ============================================================
// AUTONOMOUS TRANSFER MARKET SYSTEM
// ============================================================

export type TransferWindowId = 'janela_1' | 'janela_2';

export interface TransferWindowSpec {
  id: TransferWindowId;
  name: string;
  shortName: string;
  startRound: number;
  endRound: number;
  description: string;
}

export interface TransferWindowStatus {
  isOpen: boolean;
  activeWindow: TransferWindowSpec | null;
  nextWindow: TransferWindowSpec | null;
  roundsRemaining: number;
  roundsUntilNext: number;
  allowFreeAgents: boolean;
  allowRenewals: boolean;
  summaryLabel: string;
}

export type ClubRecruitmentPolicy =
  | 'estrelas_prontas'
  | 'equilibrada'
  | 'jovens_revenda'
  | 'oportunidades_mercado'
  | 'base_e_livres';

export type MarketSector = 'GOL' | 'ZAG' | 'LAT' | 'MEIO' | 'ATA';

export interface ClubMarketNeed {
  sector: MarketSector;
  positions: Position[];
  priority: 'alta' | 'media' | 'baixa';
  reason: string;
  targetProfile?: PlayingProfile;
  maxFee: number;
}

export interface ClubReplacementTarget {
  id: string;
  clubId: string;
  departedPlayerId: string;
  departedPlayerName: string;
  position: Position;
  targetProfile?: PlayingProfile;
  priority: 'alta' | 'media';
  maxFee: number;
  createdSeason: number;
  createdRound: number;
  expiresRound: number;
  resolved: boolean;
}

export interface ClubMarketStrategy {
  clubId: string;
  policy: ClubRecruitmentPolicy;
  financialHealth: 'solida' | 'estavel' | 'pressionada' | 'critica';
  seasonObjective: 'titulo' | 'vaga_continental' | 'meio_tabela' | 'permanencia';
  maxSingleFee: number;
  maxWeeklyWage: number;
  payrollRatio: number;
  needs: ClubMarketNeed[];
  surplusPlayerIds: string[];
  preferYouthPromotion: boolean;
  updatedSeason: number;
  updatedRound: number;
}

export interface MarketValuationBreakdown {
  estimatedValue: number;
  askingPrice: number;
  distressDiscountPct: number;
  contractFactor: number;
  demandPremiumPct: number;
  reasonTag: string;
}

export type IncomingOfferStatus =
  | 'pendente'
  | 'contraproposta'
  | 'concluida'
  | 'recusada_clube'
  | 'recusada_jogador'
  | 'expirada';

export interface IncomingTransferOffer {
  id: string;
  kind: 'transferencia' | 'emprestimo';
  playerId: string;
  playerName: string;
  playerPosition: Position;
  buyingClubId: string;
  buyingClubName: string;
  buyingClubShortName: string;
  season: number;
  round: number;
  expiresRound: number;
  status: IncomingOfferStatus;
  rationale: string;
  upfrontFee: number;
  installmentsTotal: number;
  installmentSeasons: 1 | 2 | 3;
  performanceAddOns: number;
  sellOnPct: number;
  offeredWage: number;
  contractYears: number;
  swapPlayerId?: string | null;
  swapPlayerName?: string | null;
  loanTerms?: LoanOfferTerms;
  counterCount: number;
  maxTotalValue: number;
  lastCounterNote?: string;
  playerDecisionNote?: string;
}

export type MarketAgentPitchKind =
  | 'apresentar_atleta'
  | 'sugerir_renovacao'
  | 'reajuste_salarial'
  | 'interesse_externo'
  | 'pressionar_saida';

export interface MarketAgentPitch {
  id: string;
  agentId: string;
  agentName: string;
  agencyName: string;
  kind: MarketAgentPitchKind;
  playerId: string;
  playerName: string;
  playerPosition: Position;
  playerAge: number;
  currentClubName: string;
  estimatedValue: number;
  askingPrice: number;
  headline: string;
  summary: string;
  suggestedActionLabel: string;
  season: number;
  round: number;
  expiresRound: number;
  status: 'pendente' | 'aceita' | 'recusada' | 'expirada';
}

export type AutonomousMarketMoveKind =
  | 'compra'
  | 'livre'
  | 'emprestimo'
  | 'renovacao'
  | 'liberacao'
  | 'promocao_base';

export interface AutonomousMarketMove {
  id: string;
  season: number;
  round: number;
  windowId: TransferWindowId | 'fora_janela';
  kind: AutonomousMarketMoveKind;
  playerId: string;
  playerName: string;
  playerPosition: Position;
  playerAge: number;
  fromClubId: string | null;
  fromClubName: string;
  toClubId: string | null;
  toClubName: string;
  estimatedValue: number;
  askingPrice: number;
  agreedFee: number;
  installmentsTotal?: number;
  sellOnPct?: number;
  wageWeekly: number;
  contractYears: number;
  loanType?: LoanType;
  rationale: string;
  involvesUser: boolean;
}

export interface AutonomousMarketState {
  version: number;
  incomingOffers: IncomingTransferOffer[];
  agentPitches: MarketAgentPitch[];
  moves: AutonomousMarketMove[];
  clubStrategies: Record<string, ClubMarketStrategy>;
  pendingReplacements: ClubReplacementTarget[];
  transferRequestedPlayerIds: string[];
  clubOfferCooldowns: Record<string, number>;
  processedMarketEventIds: string[];
  lastProcessedSeason: number;
  lastProcessedRound: number;
}

export type PresidentPersonalityArchetype =
  | 'ambicioso_cobranca'
  | 'austeridade_estrategica'
  | 'construtor_projeto'
  | 'politico_torcida'
  | 'ousado_mercado';

export type PresidentFinancialRiskTolerance = 'conservador' | 'moderado' | 'arrojado';

export type PresidentRelationshipStatus =
  | 'alinhado'
  | 'confiante'
  | 'profissional'
  | 'cauteloso'
  | 'pressionado'
  | 'critico';

export type PresidentDialogueTone =
  | 'alinhado'
  | 'profissional'
  | 'cobrador'
  | 'preocupado'
  | 'cauteloso'
  | 'entusiasmado'
  | 'firme';

export interface PresidentMemoryItem {
  id: string;
  season: number;
  round: number;
  category: 'decisao' | 'conversa' | 'institucional';
  summary: string;
  sentiment: 'positivo' | 'neutro' | 'negativo';
  importance: number; // 1..10
}

export interface PresidentPromiseRecord {
  id: string;
  season: number;
  round: number;
  summary: string;
  status: 'ativa' | 'cumprida' | 'descumprida';
}

export interface PresidentDialogueMessage {
  id: string;
  season: number;
  round: number;
  sender: 'manager' | 'president' | 'system';
  senderName: string;
  text: string;
  tone?: PresidentDialogueTone;
  advisorySuggestions?: string[];
  blockedAuthorityNote?: string;
  modelUsed?: string;
  estimatedTokens?: number;
}

export interface ClubPresidentState {
  version: number;
  identity: {
    id: string;
    name: string;
    age: number;
    mandateStartSeason: number;
    background: string;
    archetype: PresidentPersonalityArchetype;
    /** Governança Etapa 1: Reinterpreted advisory title (e.g. 'Conselheiro Institucional') */
    institutionalRole?: string;
    /** Governança Etapa 1: Strictly consultative figure; never approves/vetoes CEO decisions */
    advisoryOnly?: boolean;
  };
  personality: {
    archetypeLabel: string;
    sportingAmbition: 'titulo' | 'vaga_continental' | 'consolidacao' | 'acesso_crescimento';
    sportingAmbitionLabel: string;
    institutionalAmbition: string;
    financialRiskTolerance: PresidentFinancialRiskTolerance;
    patienceWithCoach: 'baixa' | 'media' | 'alta';
    communicationStyle: string;
    administrativePreferences: string[];
    expectationsOnManager: string[];
  };
  currentObjectives: {
    season: number;
    leagueTarget: string;
    cupTarget: string;
    financialTarget: string;
    institutionalTarget: string;
  };
  relationship: {
    status: PresidentRelationshipStatus;
    statusLabel: string;
    trustLevel: number; // 0..100
    boardMoodSummary: string;
    lastInteractionSeason: number;
    lastInteractionRound: number;
  };
  memory: {
    importantDecisions: PresidentMemoryItem[];
    promises: PresidentPromiseRecord[];
    relevantConversations: PresidentMemoryItem[];
    compactedArchiveSummary: string;
    totalCompactedCount: number;
  };
  recentTranscript: PresidentDialogueMessage[];
}

export type PlayerAIDialogueTone =
  | 'confiante'
  | 'profissional'
  | 'entusiasmado'
  | 'inseguro'
  | 'incomodado'
  | 'frustrado'
  | 'conciliador'
  | 'ambicioso';

export type PlayerAIMemoryCategory =
  | 'conversa'
  | 'elogio'
  | 'critica'
  | 'promessa'
  | 'conflito'
  | 'expectativa'
  | 'relacao';

export interface PlayerAIMemoryEntry {
  id: string;
  season: number;
  round: number;
  category: PlayerAIMemoryCategory;
  summary: string;
  sentiment: 'positivo' | 'neutro' | 'negativo';
  importance: number; // 1..10
}

export interface PlayerAIDialogueMessage {
  id: string;
  season: number;
  round: number;
  sender: 'manager' | 'player';
  senderName: string;
  text: string;
  tone?: PlayerAIDialogueTone;
  appliedEffects?: string[];
  advisoryNotes?: string[];
  blockedAuthorityNote?: string;
  fromCache?: boolean;
  modelUsed?: string;
  estimatedTokens?: number;
}

export interface PlayerAIConversationState {
  version: number;
  playerId: string;
  careerExpectationNote?: string;
  compactedArchiveSummary: string;
  totalCompactedCount: number;
  memories: PlayerAIMemoryEntry[];
  recentTranscript: PlayerAIDialogueMessage[];
  lastInteractionSeason: number;
  lastInteractionRound: number;
  lastRelationshipAdjustmentSeason?: number;
  lastRelationshipAdjustmentRound?: number;
}

export type StaffAIDialogueTone =
  | 'analitico'
  | 'propositivo'
  | 'cauteloso'
  | 'firme'
  | 'divergente'
  | 'colaborativo'
  | 'preocupado';

export type StaffAIStance = 'alinhado' | 'ressalva' | 'divergente';

export type StaffAIMemoryCategory =
  | 'conversa'
  | 'recomendacao'
  | 'decisao_aceita'
  | 'decisao_rejeitada'
  | 'avaliacao'
  | 'divergencia'
  | 'reuniao'
  | 'objetivo';

export interface StaffAIMemoryEntry {
  id: string;
  season: number;
  round: number;
  category: StaffAIMemoryCategory;
  summary: string;
  sentiment: 'positivo' | 'neutro' | 'negativo';
  importance: number; // 1..10
}

export type StaffRecommendationStatus = 'pendente' | 'aceita' | 'rejeitada';

export interface StaffRecommendationRecord {
  id: string;
  season: number;
  round: number;
  staffId: string;
  staffName: string;
  staffRole: string;
  topic: string;
  summary: string;
  status: StaffRecommendationStatus;
  decidedSeason?: number;
  decidedRound?: number;
  source: 'conversa' | 'reuniao';
}

export interface StaffAIDialogueMessage {
  id: string;
  season: number;
  round: number;
  sender: 'manager' | 'staff';
  senderName: string;
  text: string;
  tone?: StaffAIDialogueTone;
  stance?: StaffAIStance;
  divergencePoint?: string;
  recommendationId?: string;
  appliedEffects?: string[];
  advisoryNotes?: string[];
  blockedAuthorityNote?: string;
  fromCache?: boolean;
  modelUsed?: string;
  estimatedTokens?: number;
}

export interface StaffAIConversationState {
  version: number;
  staffId: string;
  /** Snapshot of the person's name when memory was built (used to isolate memories when a new coach is hired). */
  personName: string;
  staffRole: string;
  compactedArchiveSummary: string;
  totalCompactedCount: number;
  memories: StaffAIMemoryEntry[];
  recentTranscript: StaffAIDialogueMessage[];
  lastInteractionSeason: number;
  lastInteractionRound: number;
  lastTrustAdjustmentSeason?: number;
  lastTrustAdjustmentRound?: number;
}

export type TechnicalMeetingTopicId =
  | 'desempenho_recente'
  | 'situacao_elenco'
  | 'preparacao_partida'
  | 'planejamento_treinos'
  | 'problemas_fisicos'
  | 'necessidades_clube';

export interface TechnicalMeetingContribution {
  staffId: string;
  staffName: string;
  roleLabel: string;
  stance: StaffAIStance;
  analysis: string;
  keyDataPoint: string;
  specificRecommendation: string;
  recommendationId?: string;
}

export interface TechnicalMeetingRecord {
  id: string;
  season: number;
  round: number;
  topicId: TechnicalMeetingTopicId;
  topicLabel: string;
  customAgenda?: string;
  participantIds: string[];
  headline: string;
  executiveSynthesis: string;
  contributions: TechnicalMeetingContribution[];
  divergences: string[];
  agreedNextSteps: string[];
  blockedAuthorityNote?: string;
  fromCache?: boolean;
  modelUsed?: string;
  estimatedTokens?: number;
}

export interface StaffAISystemState {
  version: number;
  conversations: Record<string, StaffAIConversationState>;
  recommendations: StaffRecommendationRecord[];
  meetings: TechnicalMeetingRecord[];
}

export type PressOutletScope = 'local' | 'regional' | 'nacional';

export type PressInterviewKind = 'pre_jogo' | 'pos_jogo' | 'coletiva' | 'individual';

export type PressMemoryCategory =
  | 'declaracao'
  | 'promessa_publica'
  | 'resultado'
  | 'polemica'
  | 'contradicao'
  | 'entrevista'
  | 'relacao';

export interface PressMemoryEntry {
  id: string;
  season: number;
  round: number;
  category: PressMemoryCategory;
  summary: string;
  sentiment: 'positivo' | 'neutro' | 'negativo';
  importance: number; // 1..10
}

export type PressJournalistDisposition =
  | 'receptivo'
  | 'profissional'
  | 'exigente'
  | 'reticente';

export type PressPromiseCategory =
  | 'reforco_elenco'
  | 'mudanca_tatica'
  | 'meta_esportiva'
  | 'permanencia_jogador'
  | 'respaldo_tecnico'
  | 'espaco_base'
  | 'geral';

export interface JournalistInteractionStats {
  interviewsGranted: number;
  interviewsDeclined: number;
  exclusivesGranted: number;
  verifiableInfoShared: number;
  promisesFulfilled: number;
  contradictionsCaught: number;
  officialStatementsCovered: number;
  tenseConferences: number;
}

export interface PressOutletRelationState {
  outlet: NewsOutlet;
  relationshipScore: number; // 10..95 (internal model; never exposed as a friendship bar)
  articlesPublished: number;
  lastInteractionSeason: number;
  lastInteractionRound: number;
  credibilityAdjustment?: number; // -15..+10 based on corrections & editorial accuracy
  editorialCorrectionsCount?: number;
}

export interface JournalistMemoryState {
  journalistId: string;
  journalistName: string;
  outlet: NewsOutlet;
  relationshipScore: number; // 10..95 (internal model; surfaced via disposition & behavior)
  memories: PressMemoryEntry[];
  compactedArchiveSummary: string;
  totalCompactedCount: number;
  lastInteractionSeason: number;
  lastInteractionRound: number;
  interviewDisposition?: PressJournalistDisposition;
  trackedBeats?: string[];
  interactionStats?: JournalistInteractionStats;
  recentBehaviorNote?: string;
}

export interface PressStatementBaselineSnapshot {
  formation?: FormationKey;
  mentality?: Mentality;
  squadSize?: number;
  rank?: number | null;
  coachName?: string;
  moveCount?: number;
  youthAppearances?: number;
}

export interface PressPublicStatementRecord {
  id: string;
  season: number;
  round: number;
  source: 'coletiva' | 'entrevista' | 'nota_oficial';
  speaker: string;
  topic: string;
  statementSummary: string;
  isPromise: boolean;
  status:
    | 'ativa'
    | 'cumprida'
    | 'descumprida'
    | 'condicao_alterada'
    | 'confirmada'
    | 'contradita'
    | 'arquivada';
  outlet?: NewsOutlet;
  journalistName?: string;
  promiseCategory?: PressPromiseCategory;
  deadlineSeason?: number;
  deadlineRound?: number;
  targetEntityId?: string;
  targetEntityName?: string;
  baselineSnapshot?: PressStatementBaselineSnapshot;
  evaluationNote?: string;
  evaluatedSeason?: number;
  evaluatedRound?: number;
  resurfacedCount?: number;
  lastResurfacedRound?: number;
}

export interface PressPendingRepercussion {
  id: string;
  dedupeKey: string;
  kind:
    | 'promessa_descumprida'
    | 'contradicao'
    | 'reacao_personagem'
    | 'cobranca_editorial'
    | 'correcao_editorial';
  season: number;
  round: number;
  headline: string;
  summary: string;
  outlet: NewsOutlet;
  journalistId?: string;
  journalistName?: string;
  relatedStatementId?: string;
  relatedArticleId?: string;
  affectedCharacterType?: 'player' | 'coach' | 'president' | 'director';
  affectedCharacterId?: string;
  affectedCharacterName?: string;
  status: 'pendente' | 'abordada' | 'arquivada';
  suggestedActionLabel?: string;
}

export interface PressEditorialLead {
  id: string;
  outlet: NewsOutlet;
  journalistId: string;
  journalistName: string;
  category: NewsCategory;
  reasonKind:
    | 'sequencia_ruim'
    | 'vitoria_grande'
    | 'contratacao'
    | 'crise_financeira'
    | 'disputa_posicao'
    | 'destaque_base';
  headlineHint: string;
  contextNote: string;
  eventId?: string;
  round: number;
}

export interface PressCorrectionRecord {
  id: string;
  articleId: string;
  outlet: NewsOutlet;
  journalistName?: string;
  season: number;
  round: number;
  originalClaim: string;
  correctionNote: string;
  verifiableEvidence: string;
  resultingStatus: 'corrigida' | 'desmentida';
  credibilityImpact: number;
}

export interface PressCharacterReactionRecord {
  id: string;
  dedupeKey: string;
  season: number;
  round: number;
  characterType: 'player' | 'coach' | 'president' | 'director';
  characterId: string;
  characterName: string;
  sourceArticleId?: string;
  sourceStatementId?: string;
  summary: string;
  effectNote: string;
}

export interface PressInterviewQuestion {
  id: string;
  journalistId: string;
  journalistName: string;
  outlet: NewsOutlet;
  topic: string;
  question: string;
  referencesPastStatement?: string;
  suggestedAngles: string[];
  answer?: string;
}

export interface PressInterviewSession {
  id: string;
  season: number;
  round: number;
  kind: PressInterviewKind;
  title: string;
  contextSummary: string;
  status: 'aberta' | 'concluida';
  questions: PressInterviewQuestion[];
  publishedArticleId?: string;
  publishedHeadline?: string;
  repercussionSummary?: string;
  appliedEffects?: string[];
  blockedAuthorityNote?: string;
  modelUsed?: string;
  estimatedTokens?: number;
}

export interface PressAISystemState {
  version: number;
  outletRelations: Record<NewsOutlet, PressOutletRelationState>;
  journalistMemories: Record<string, JournalistMemoryState>;
  publicStatements: PressPublicStatementRecord[];
  activeInterview: PressInterviewSession | null;
  completedInterviews: PressInterviewSession[];
  publicPressureIndex: number; // 0..100 editorial pressure thermometer
  lastRepercussionSeason?: number;
  lastRepercussionRound?: number;
  articlesGeneratedThisRound?: {
    season: number;
    round: number;
    count: number;
  };
  /** Etapa 5: persistent editorial repercussions, leads, corrections, character reactions & deduplication keys */
  pendingRepercussions?: PressPendingRepercussion[];
  editorialLeads?: PressEditorialLead[];
  correctionHistory?: PressCorrectionRecord[];
  characterReactions?: PressCharacterReactionRecord[];
  processedRepercussionKeys?: string[];
  lastEditorialCycleSeason?: number;
  lastEditorialCycleRound?: number;
}

// ============================================================================
// GOVERNANCE & AUTHORITY ENGINE (GOVERNANÇA | ETAPA 1)
// ============================================================================

export type GovernanceDepartment =
  | 'presidencia_ceo'
  | 'futebol'
  | 'comissao_tecnica'
  | 'financas'
  | 'base'
  | 'preparacao_fisica'
  | 'departamento_medico'
  | 'scouting'
  | 'marketing'
  | 'conselho_consultivo';

export type OrganizationalRoleId =
  | 'ceo_owner'
  | 'sporting_director'
  | 'head_coach'
  | 'cfo'
  | 'youth_director'
  | 'fitness_coach'
  | 'club_doctor'
  | 'physio'
  | 'chief_scout'
  | 'marketing_director'
  | 'board_advisor';

export type AuthorityMode =
  | 'ceo_direct'
  | 'delegated_autonomous'
  | 'approval_required'
  | 'coach_exclusive';

export type GovernanceDecisionCategory =
  | 'player_signing'
  | 'player_sale'
  | 'contract_renewal'
  | 'coach_hiring_firing'
  | 'budget_definition'
  | 'infrastructure_investment'
  | 'special_training_programs'
  | 'lineup_and_tactics'
  | 'institutional_recommendations';

export interface AuthorityLimits {
  maxFinancialValue?: number;
  maxWeeklyWage?: number;
  maxContractYears?: number;
  notes?: string;
}

export interface AuthorityPolicy {
  category: GovernanceDecisionCategory;
  label: string;
  department: GovernanceDepartment;
  mode: AuthorityMode;
  configurableModes: AuthorityMode[];
  assignedRole: OrganizationalRoleId;
  allowedRequesterRoles: OrganizationalRoleId[];
  ceoCanOverride: boolean;
  ceoExclusive: boolean;
  coachExclusive: boolean;
  limits: AuthorityLimits;
  description: string;
  updatedSeason?: number;
  updatedRound?: number;
}

export interface OrganizationalMember {
  id: string;
  roleId: OrganizationalRoleId;
  roleLabel: string;
  department: GovernanceDepartment;
  clubId: string;
  name: string;
  isPlayer: boolean;
  advisoryOnly: boolean;
  active: boolean;
  rating?: number;
  trust?: number;
  weeklyWage?: number;
  specialty?: string;
  legacyStaffId?: string;
  legacyNpcId?: string;
  legacyPresidentId?: string;
  hiredSeason?: number;
}

export type ApprovalRequestStatus =
  | 'pendente'
  | 'aprovada'
  | 'rejeitada'
  | 'expirada'
  | 'cancelada'
  | 'executada';

export interface ApprovalDecisionHistoryEntry {
  season: number;
  round: number;
  status: ApprovalRequestStatus;
  decidedByMemberId: string;
  decidedByName: string;
  note: string;
}

export interface ApprovalExecutionResult {
  executed: boolean;
  executedSeason: number;
  executedRound: number;
  summary: string;
  financialDelta?: number;
}

export interface ExecutiveActionRequest {
  actionCategory: GovernanceDecisionCategory;
  requesterMemberId: string;
  requesterRoleId?: OrganizationalRoleId;
  requesterName?: string;
  description: string;
  financialValue?: number;
  weeklyWage?: number;
  contractYears?: number;
  targetEntityId?: string;
  source?: 'ui' | 'domain' | 'ai' | 'event';
}

export type AuthorizationDecision = 'allow_execute' | 'require_approval' | 'reject';

export interface AuthorizationResult {
  decision: AuthorizationDecision;
  allowed: boolean;
  requiresApproval: boolean;
  category: GovernanceDecisionCategory;
  policyMode: AuthorityMode;
  requesterMemberId: string;
  requesterRoleId: OrganizationalRoleId | null;
  reasonCode:
    | 'CEO_DIRECT_AUTHORITY'
    | 'DELEGATED_WITHIN_LIMITS'
    | 'DELEGATED_EXCEEDS_LIMITS'
    | 'APPROVAL_REQUIRED_BY_POLICY'
    | 'COACH_SPORTING_AUTHORITY'
    | 'COACH_NO_ADMIN_AUTHORITY'
    | 'COACH_EXCLUSIVE_DOMAIN'
    | 'CEO_EXCLUSIVE_DOMAIN'
    | 'BOARD_ADVISOR_CONSULTATIVE_ONLY'
    | 'CFO_CANNOT_OVERRIDE_CEO_STRATEGY'
    | 'DIRECTOR_FINANCIAL_CAP_REQUIRED'
    | 'UNAUTHORIZED_ROLE'
    | 'UNKNOWN_REQUESTER';
  message: string;
  exceededLimit?: {
    field: 'maxFinancialValue' | 'maxWeeklyWage' | 'maxContractYears';
    requested: number;
    limit: number;
  };
}

export interface AuthorizationAuditEntry {
  id: string;
  season: number;
  round: number;
  category: GovernanceDecisionCategory;
  requesterMemberId: string;
  requesterName: string;
  requesterRoleId: OrganizationalRoleId | null;
  decision: AuthorizationDecision;
  reasonCode: AuthorizationResult['reasonCode'];
  financialValue?: number;
  description: string;
  message: string;
  source: 'ui' | 'domain' | 'ai' | 'event';
}

export interface GovernanceCEODecisionRecord {
  id: string;
  season: number;
  round: number;
  category: GovernanceDecisionCategory;
  summary: string;
  outcome: 'aprovada' | 'rejeitada' | 'executada' | 'politica_atualizada';
  financialImpact?: number;
}

export interface FinancialPolicy {
  transferBudgetLimit: number;
  wageCapLimit: number;
  minCashReserve: number;
  infrastructureBudgetCap: number;
  youthBudgetCap: number;
  lastUpdatedSeason: number;
  lastUpdatedRound: number;
}

export type StrategicProjectStatus =
  | 'proposto'
  | 'aguardando_aprovacao'
  | 'aprovado'
  | 'em_execucao'
  | 'concluido'
  | 'cancelado';

export type StrategicProjectArea = 'infraestrutura' | 'base' | 'cidade' | 'comercial';

export type StrategicProjectEffect =
  | { kind: 'facility_upgrade'; facilityKey: keyof ClubFacilities }
  | { kind: 'youth_infrastructure_upgrade' }
  | { kind: 'town_project_upgrade'; projectKey: keyof TownProjects }
  | { kind: 'commercial_boost'; sponsorWeeklyDelta: number }
  | { kind: 'routine_maintenance' };

export interface StrategicProject {
  id: string;
  name: string;
  description: string;
  proposerName: string;
  proposerRole: string;
  area: StrategicProjectArea;
  status: StrategicProjectStatus;
  estimatedCost: number;
  durationRounds: number;
  startSeason?: number;
  startRound?: number;
  expectedCompletionSeason?: number;
  expectedCompletionRound?: number;
  completedSeason?: number;
  completedRound?: number;
  expectedBenefits: string;
  isRoutineMaintenance: boolean;
  cfoViabilityStatus: 'viavel' | 'atencao' | 'inviavel';
  cfoViabilityNote: string;
  chargedCost: number;
  targetEffect: StrategicProjectEffect;
}

export type InstitutionalObjectiveCategory =
  | 'esportivo'
  | 'financeiro'
  | 'base'
  | 'infraestrutura'
  | 'crescimento_institucional';

export type InstitutionalObjectiveStatus =
  | 'em_andamento'
  | 'atingido'
  | 'em_risco'
  | 'nao_atingido';

export type InstitutionalObjectiveMetricKey =
  | 'league_position'
  | 'club_balance'
  | 'youth_promotions'
  | 'youth_facility_level'
  | 'avg_facility_level'
  | 'club_reputation'
  | 'fan_approval';

export interface InstitutionalObjective {
  id: string;
  season: number;
  category: InstitutionalObjectiveCategory;
  title: string;
  description: string;
  metricKey: InstitutionalObjectiveMetricKey;
  targetValue: number;
  currentValue: number;
  unit: 'posicao' | 'dinheiro' | 'nivel' | 'quantidade' | 'pontos';
  lowerIsBetter?: boolean;
  status: InstitutionalObjectiveStatus;
  setBy: 'ceo';
  counselorNote?: string;
}

export interface GovernanceState {
  version: number;
  ceoIdentity: {
    memberId: string;
    name: string;
    title: string;
    ownershipSharePct: number;
    clubId: string;
  };
  orgChart: OrganizationalMember[];
  policies: Record<GovernanceDecisionCategory, AuthorityPolicy>;
  approvalHistory: ExecutiveProposal[];
  executedProposalIds: string[];
  authorizationLog: AuthorizationAuditEntry[];
  recentCEODecisions: GovernanceCEODecisionRecord[];
  financialPolicy?: FinancialPolicy;
  projects?: StrategicProject[];
  objectives?: InstitutionalObjective[];
  infrastructureBudgetSpentSeason?: number;
  youthBudgetSpentSeason?: number;
  lastFinancialEvalSeason?: number;
  seasonPlanCompletedSeason?: number;
}

// ============================================================
// National Teams Foundation (Etapa B1)
// ============================================================

export type NationalTeamSector = 'GOL' | 'DEF' | 'MEI' | 'ATA';

export type NationalTeamCoachStyle =
  | 'equilibrado'
  | 'ofensivo'
  | 'defensivo'
  | 'posicional'
  | 'renovador'
  | 'pragmatico';

export type NationalTeamCallUpWindow =
  | 'pre_season'
  | 'mid_season'
  | 'end_season'
  | 'custom';

export type NationalTeamCallUpCriterionTag =
  | 'desempenho_clube'
  | 'forma_recente'
  | 'aptidao_tecnica'
  | 'equilibrio_posicional'
  | 'condicao_fisica'
  | 'experiencia_internacional'
  | 'potencial_renovacao'
  | 'polivalencia'
  | 'escassez_setor';

export interface NationalTeamCoach {
  id: string;
  name: string;
  nationality: string;
  preferredStyle: NationalTeamCoachStyle;
  trustInSquad: number; // 0..100
  youthBias: number; // 0..1
  formBias: number; // 0..1
  experienceBias: number; // 0..1
}

export interface NationalTeamPoolSummary {
  totalEligible: number;
  availableForCallUp: number;
  excludedInjured: number;
  excludedUnavailable: number;
  excludedYouth: number;
  excludedRetired: number;
  byPosition: Record<Position, number>;
  bySector: Record<NationalTeamSector, number>;
}

export interface NationalTeamCallUpEntry {
  playerId: string;
  playerName: string;
  nationality: string;
  clubId: string | null; // read-only snapshot; never alters Player.clubId
  primaryPosition: Position;
  assignedPosition: Position;
  assignedSector: NationalTeamSector;
  age: number;
  confidence: number; // 0..100
  criteriaTags: NationalTeamCallUpCriterionTag[];
  publicRationale: string;
}

export interface NationalTeamCallUpRecord {
  id: string;
  teamId: string;
  nationality: string;
  season: number;
  round: number;
  window: NationalTeamCallUpWindow;
  coachId: string;
  coachName: string;
  seed: number;
  targetSquadSize: number;
  entries: NationalTeamCallUpEntry[];
  playerIds: string[];
  isComplete: boolean;
  confidence: number; // 0..100
  criteriaSummary: string[];
  omittedReasons: string[];
  shortageBySector: Record<NationalTeamSector, number>;
  poolSummary: NationalTeamPoolSummary;
  createdAtSeason: number;
  createdAtRound: number;
}

export interface PlayerInternationalSeasonStats {
  season: number;
  nationality: string;
  callUps: number;
  caps: number;
  goals: number;
  assists: number;
  yellowCards: number;
  redCards: number;
}

export interface PlayerInternationalCareerStats {
  playerId: string;
  nationality: string;
  callUps: number;
  caps: number;
  goals: number;
  assists: number;
  yellowCards: number;
  redCards: number;
  firstCalledUpSeason: number;
  lastCalledUpSeason: number;
  lastCalledUpWindow: NationalTeamCallUpWindow;
  lastTeamId: string;
  bySeason: Record<number, PlayerInternationalSeasonStats>;
}

export interface NationalTeam {
  id: string;
  nationality: string;
  code: string;
  name: string;
  shortName: string;
  region: ScoutingRegion;
  reputation: number; // 1..100
  coach: NationalTeamCoach;
  currentCallUpId: string | null;
  lastUpdatedSeason: number;
  lastUpdatedRound: number;
  poolSummary: NationalTeamPoolSummary;
}

export interface NationalTeamsState {
  version: number;
  teams: Record<string, NationalTeam>;
  callUpHistory: NationalTeamCallUpRecord[];
  playerInternationalStats: Record<string, PlayerInternationalCareerStats>;
  lastUpdatedSeason: number;
  lastUpdatedRound: number;
}

export interface GameState {
  season: number;
  currentRound: number;
  totalRounds: number;
  userClubId: string;
  leagues: League[];
  clubs: Record<string, Club>;
  players: Record<string, Player>;
  standings: Record<string, Record<string, LeagueStanding>>;
  fixtures: Fixture[];
  cups: CupTournament[];
  scouts: Scout[];
  scoutReports: ScoutReport[];
  scoutingMissions?: ScoutingMission[];
  observerReports: Record<string, ObserverReport>;
  observedPlayerIds: string[];
  finances: FinancialRecord[];
  awardsHistory: SeasonAward[];
  lastMatchResult: Fixture | null;
  town: TownState;
  owner: OwnerProfile;
  proposals: ExecutiveProposal[];
  trophyCabinet: Array<{ season: number; title: string; clubName: string }>;
  conversations: Record<string, ConversationThread>;
  playerTrust: Record<string, number>;
  newsFeed: NewsArticle[];
  lastBoardStatementRound?: number;
  lastBoardStatementSeason?: number;
  worldSeed?: number;
  populationSequence?: number;
  ecosystem?: FootballEcosystemState;
  negotiations?: NegotiationSystemState;
  behaviorSystem?: ClubBehavioralSystemState;
  autonomousMarket?: AutonomousMarketState;
  clubPresident?: ClubPresidentState;
  playerAIDialogues?: Record<string, PlayerAIConversationState>;
  staffAI?: StaffAISystemState;
  pressAI?: PressAISystemState;
  agentAI?: import('../ai/agentAI').AgentAIState;
  opponentScouting?: import('../engine/opponentScoutingEngine').OpponentScoutingState;
  livingUniverse?: import('../engine/livingUniverseEngine').LivingUniverseState;
  governance?: GovernanceState;
  staffMarket?: StaffMarketState;
  nationalTeams?: NationalTeamsState;
  lastProTrainingInjurySeason?: number;
  lastProTrainingInjuryRound?: number;
}
