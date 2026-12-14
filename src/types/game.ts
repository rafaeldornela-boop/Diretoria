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

export interface YouthSeasonDevelopmentEntry {
  season: number;
  category: YouthCategoryId;
  clubName: string;
  estimatedMinutes: number;
  trend: YouthDevelopmentTrend;
  attributeHighlights: string[];
  positionChange?: { from: Position; to: Position };
  traitDeveloped?: PlayerSpecialTrait;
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
  youthDevelopmentHistory?: YouthSeasonDevelopmentEntry[];
  promotedSeason?: number;
  ageLimitWarning?: boolean;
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
  observedProfile: PlayingProfile;
  fieldStrengths: string[];
  fieldLimitations: string[];
  behavioralNotes: string;
  reliability: number; // 0-100
  refinedAttributes: Record<keyof PlayerAttributes, AttributeRange>;
  potentialBand: PotentialBand;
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
    | 'Olheiros'
    | 'Infraestrutura'
    | 'Base & Formação'
    | 'Cidade & Obras'
    | 'Premiação'
    | 'Aporte do Dono';
  description: string;
  amount: number; // positive = income, negative = expense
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
}
