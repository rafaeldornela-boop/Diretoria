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
  injuryRoundsRemaining: number;
  injuryDescription?: string;
  seasonInjuryCount: number;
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
  | 'key_pass';

export interface MatchEvent {
  minute: number;
  team: 'home' | 'away';
  type: MatchEventType;
  playerId: string;
  playerName: string;
  assistPlayerId?: string;
  assistPlayerName?: string;
  xg?: number;
  description: string;
  x?: number; // 0-100 pitch coord
  y?: number; // 0-100 pitch coord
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

export interface ClubStaffCoach {
  name: string;
  style: 'Ofensivo' | 'Equilibrado' | 'Posse & Base' | 'Defesa Sólida';
  rating: number; // 65-95
  preferredFormation: FormationKey;
  weeklyWage: number;
  trust?: number; // 0-100 relationship with President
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
  | 'Preparador Físico'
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

export type ConversationCategory = 'coach' | 'players' | 'staff';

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
  sportingDirector: ClubSportingDirector;
  staff: ClubEmployee[];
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
}

export type GameScreen = 'title' | 'playing' | 'season_end';

export type WorkspaceTab =
  | 'overview'
  | 'squad'
  | 'youth'
  | 'news'
  | 'conversations'
  | 'hometown'
  | 'tactics'
  | 'match3d'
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
}
