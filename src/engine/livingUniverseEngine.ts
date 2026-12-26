import type {
  AutonomousMarketMove,
  Club,
  ClubFinancialSnapshot,
  ClubStaffCoach,
  Fixture,
  GameState,
  League,
  NewsArticle,
  NewsCategory,
  NewsEditorialKind,
  NewsOutlet,
  NewsVerificationStatus,
} from '../types/game';
import { formatMoney } from '../utils/format';
import { createMatchRng, deriveMatchSeed } from './matchSeed';
import { getClubRivalryLevel } from './negotiationEngine';
import { prependNewsArticles } from './newsEngine';
import { computeAllClubsFinancialSnapshots } from './seasonRoundFinances';

export const LIVING_UNIVERSE_VERSION = 1;

const MAX_ACTIVE_EVENTS = 160;
const MAX_ARCHIVED_SEASONS = 12;
const MAX_PROCESSED_EVENT_IDS = 320;
const MAX_PUBLISHED_EVENT_IDS = 220;
const MAX_ARTICLES_PER_ROUND = 3;
const MAX_CLUB_MILESTONES = 12;
const MAX_RIVALRIES = 180;
const MAX_RIVALRY_REASONS = 6;

const WEEKDAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

export type LivingUniverseEventKind =
  | 'contratacao_relevante'
  | 'venda_relevante'
  | 'revelacao_base'
  | 'demissao_tecnico'
  | 'contratacao_tecnico'
  | 'crise_esportiva'
  | 'recuperacao_esportiva'
  | 'alerta_financeiro'
  | 'ajuste_orcamento'
  | 'campanha_destaque'
  | 'campanha_decepcionante'
  | 'rebaixamento'
  | 'acesso'
  | 'titulo_conquistado'
  | 'mudanca_planejamento'
  | 'especulacao_mercado'
  | 'confronto_rivalidade';

export type ClubFinancialStatus = 'saudavel' | 'atencao' | 'crise';

export type ClubSeasonObjective =
  | 'titulo'
  | 'topo'
  | 'meio_tabela'
  | 'permanencia'
  | 'reestruturacao';

export interface LivingUniverseConsequence {
  target:
    | 'reputacao'
    | 'pressao_tecnico'
    | 'confianca_diretoria'
    | 'humor_torcida'
    | 'orcamento_transferencia'
    | 'aprovacao_torcida_usuario'
    | 'interesse_mercado'
    | 'troca_tecnico'
    | 'intensidade_rivalidade';
  delta: number | string;
  reason: string;
}

export interface LivingUniverseEvent {
  id: string;
  season: number;
  round: number;
  clubId: string;
  clubName: string;
  leagueId: string;
  leagueName: string;
  kind: LivingUniverseEventKind;
  severity: 1 | 2 | 3 | 4 | 5;
  isRumor: boolean;
  verified: boolean;
  relatedPlayerId?: string;
  relatedPlayerName?: string;
  relatedCoachName?: string;
  secondaryClubId?: string;
  secondaryClubName?: string;
  headlineFact: string;
  details: string;
  metrics?: Record<string, number | string>;
  /** Tag feeding Stage 5.2 historical memory & rivalry chronicles. */
  historicalTag: string;
  consequences: LivingUniverseConsequence[];
}

export interface ClubLivingState {
  clubId: string;
  fanMood: number; // 0..100
  boardConfidence: number; // 0..100
  coachPressure: number; // 0..100
  financialStatus: ClubFinancialStatus;
  objective: ClubSeasonObjective;
  formStreak: number; // positive = consecutive wins/unbeaten boost, negative = losing streak
  lastEventRound: number;
  lastEventSeason: number;
  lastCoachChangeSeason: number;
  lastCoachChangeRound: number;
  lastFinanceAlertSeason: number;
  lastFinanceAlertRound: number;
  lastCrisisSeason: number;
  lastCrisisRound: number;
}

export interface ClubHistoryMilestone {
  id: string;
  season: number;
  round: number;
  kind: LivingUniverseEventKind;
  label: string;
  historicalTag: string;
  opponentClubId?: string;
}

export interface ClubHistoricalMemory {
  clubId: string;
  titles: number;
  promotions: number;
  relegations: number;
  coachChanges: number;
  crises: number;
  notableCampaigns: number;
  majorTransfers: number;
  lastTitleSeason?: number;
  lastPromotionSeason?: number;
  lastRelegationSeason?: number;
  lastCoachChangeSeason?: number;
  lastCrisisSeason?: number;
  lastCoachReplaced?: string;
  milestones: ClubHistoryMilestone[];
}

export type ClubRivalryOrigin =
  | 'regional_tradicional'
  | 'esportiva_emergente'
  | 'mercado';

export interface ClubRivalryRecord {
  key: string;
  clubAId: string;
  clubBId: string;
  baseLevel: 0 | 1 | 2;
  intensity: number; // 0..100
  level: 0 | 1 | 2 | 3; // 0 none, 1 regional/emerging, 2 classic derby, 3 fierce historic rivalry
  origin: ClubRivalryOrigin;
  matchesPlayed: number;
  clubAWins: number;
  clubBWins: number;
  draws: number;
  knockoutMeetings: number;
  finalsPlayed: number;
  heatedMatches: number;
  lastMatchSeason: number;
  lastMatchRound: number;
  lastScoreSummary?: string;
  reasons: string[];
}

export interface ClubRivalrySnapshot {
  key: string;
  level: 0 | 1 | 2 | 3;
  intensity: number;
  isDerby: boolean;
  isEmerging: boolean;
  matchesPlayed: number;
  recordSummary: string | null;
  reasons: string[];
}

export interface LivingUniverseSeasonArchive {
  season: number;
  totalEvents: number;
  byKind: Record<string, number>;
  topHighlights: string[];
  topRivalryHeadline?: string;
  coachChangesCount?: number;
}

export interface LivingUniverseState {
  version: 1;
  clubStates: Record<string, ClubLivingState>;
  events: LivingUniverseEvent[];
  archivedSeasons: LivingUniverseSeasonArchive[];
  processedEventIds: string[];
  publishedArticleEventIds: string[];
  lastProcessedSeason: number;
  lastProcessedRound: number;
  /** Tracks last round whose rivalries were synchronized (prevents double-processing across post-match & round end). */
  lastRivalryProcessedSeason?: number;
  lastRivalryProcessedRound?: number;
  /** Tracks seasons already finalized by rollover (guarantees rollover idempotency). */
  finalizedSeasons?: number[];
  /** Stage 5.2 continuous historical memory per club (optional for legacy save compatibility). */
  clubHistories?: Record<string, ClubHistoricalMemory>;
  /** Stage 5.2 dynamic club-to-club rivalries (strictly separate from personal player relations). */
  rivalries?: Record<string, ClubRivalryRecord>;
}

export interface SeasonRolloverSummary {
  championClubIds?: string[];
  promotedClubIds?: Array<{ clubId: string; fromLeagueId: string; toLeagueId: string }>;
  relegatedClubIds?: Array<{ clubId: string; fromLeagueId: string; toLeagueId: string }>;
}

interface OutletEditorialVoice {
  outlet: NewsOutlet;
  journalistId: string;
  journalistName: string;
  journalistRole: string;
  credibility: number;
  stanceBias: 'analitico' | 'institucional' | 'mercado' | 'regional' | 'pressao';
}

const OUTLET_VOICES: Record<NewsOutlet, OutletEditorialVoice> = {
  'Gazeta do Gramado': {
    outlet: 'Gazeta do Gramado',
    journalistId: 'journ_gazeta',
    journalistName: 'Henrique Bastos',
    journalistRole: 'Colunista Tático',
    credibility: 89,
    stanceBias: 'analitico',
  },
  'Diário da Bola BR': {
    outlet: 'Diário da Bola BR',
    journalistId: 'journ_diario',
    journalistName: 'Patrícia Nogueira',
    journalistRole: 'Repórter Institucional',
    credibility: 86,
    stanceBias: 'institucional',
  },
  'Portal Mercado FC': {
    outlet: 'Portal Mercado FC',
    journalistId: 'journ_mercado',
    journalistName: 'Rodrigo Vasconcelos',
    journalistRole: 'Especialista de Mercado',
    credibility: 74,
    stanceBias: 'mercado',
  },
  'Folha Regional': {
    outlet: 'Folha Regional',
    journalistId: 'journ_folha',
    journalistName: 'Márcia Azevedo',
    journalistRole: 'Correspondente Regional',
    credibility: 82,
    stanceBias: 'regional',
  },
  'Arena 360': {
    outlet: 'Arena 360',
    journalistId: 'journ_arena',
    journalistName: 'Eduardo Salles',
    journalistRole: 'Comentarista de Tabela',
    credibility: 78,
    stanceBias: 'pressao',
  },
};

const COACH_FIRST_NAMES = [
  'Roberto', 'Cláudio', 'Marcos', 'Paulo', 'Eduardo', 'Sergio', 'Fernando',
  'Rafael', 'Gustavo', 'Ricardo', 'Leandro', 'Henrique', 'César', 'Maurício',
  'André', 'Daniel', 'Fábio', 'Thiago', 'Lucas', 'Marcelo', 'Renato', 'Rogério',
];

const COACH_LAST_NAMES = [
  'Mendes', 'Carvalho', 'Ferreira', 'Ribeiro', 'Almeida', 'Teixeira', 'Costa',
  'Nunes', 'Oliveira', 'Araújo', 'Barbosa', 'Batista', 'Cardoso', 'Duarte',
  'Machado', 'Monteiro', 'Moreira', 'Pacheco', 'Pereira', 'Rocha', 'Santos', 'Vieira',
];

const COACH_STYLES: ClubStaffCoach['style'][] = [
  'Equilibrado',
  'Ofensivo',
  'Defesa Sólida',
  'Posse & Base',
];

const COACH_FORMATIONS: ClubStaffCoach['preferredFormation'][] = [
  '4-2-3-1',
  '4-3-3',
  '4-4-2',
  '3-5-2',
  '4-1-4-1',
  '5-3-2',
];

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function makeDayLabel(season: number, round: number, dayOffset = 0): string {
  const day = WEEKDAYS[(round * 2 + dayOffset) % WEEKDAYS.length];
  return `T${season} · Sem. ${round} · ${day}`;
}

function shortHash(input: string): string {
  return deriveMatchSeed(input, 1, 2026).toString(16).padStart(8, '0');
}

function dedupeCap(list: string[], cap: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = list.length - 1; i >= 0; i--) {
    const id = list[i];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= cap) break;
  }
  return out.reverse();
}

function inferClubObjective(club: Club, leagueTier: number): ClubSeasonObjective {
  if (club.balance < 0) return 'reestruturacao';
  if (club.reputation >= 80 || (leagueTier >= 2 && club.reputation >= 74)) return 'titulo';
  if (club.reputation >= 70) return 'topo';
  if (club.reputation >= 60) return 'meio_tabela';
  return 'permanencia';
}

function inferFinancialStatus(
  club: Club,
  snapshot?: ClubFinancialSnapshot | null,
): ClubFinancialStatus {
  if (snapshot) {
    if (snapshot.financialHealth === 'critica') return 'crise';
    if (snapshot.financialHealth === 'pressionada') return 'atencao';
    return 'saudavel';
  }
  const wageBuffer = Math.max(200_000, club.wageBudget * 4);
  if (club.balance < 0) return 'crise';
  if (club.balance < wageBuffer) return 'atencao';
  return 'saudavel';
}

function createInitialClubLivingState(
  club: Club,
  leagueTier: number,
): ClubLivingState {
  const finStatus = inferFinancialStatus(club);
  return {
    clubId: club.id,
    fanMood: clamp(58 + (club.reputation - 65) * 0.25, 35, 85),
    boardConfidence: finStatus === 'crise' ? 46 : clamp(64 + (club.reputation - 65) * 0.2, 42, 84),
    coachPressure: finStatus === 'crise' ? 42 : 22,
    financialStatus: finStatus,
    objective: inferClubObjective(club, leagueTier),
    formStreak: 0,
    lastEventRound: 0,
    lastEventSeason: 0,
    lastCoachChangeSeason: 0,
    lastCoachChangeRound: -99,
    lastFinanceAlertSeason: 0,
    lastFinanceAlertRound: -99,
    lastCrisisSeason: 0,
    lastCrisisRound: -99,
  };
}

function buildLeagueRankMap(
  state: GameState,
): {
  ranksByClub: Map<string, { rank: number; size: number; league: League; played: number; points: number }>;
  leagueById: Map<string, League>;
} {
  const ranksByClub = new Map<
    string,
    { rank: number; size: number; league: League; played: number; points: number }
  >();
  const leagueById = new Map<string, League>();

  for (const lg of state.leagues || []) {
    leagueById.set(lg.id, lg);
    const table = Object.values(state.standings?.[lg.id] || {}).sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.won !== a.won) return b.won - a.won;
      const gdDiff = b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst);
      if (gdDiff !== 0) return gdDiff;
      return a.clubId.localeCompare(b.clubId);
    });
    for (let i = 0; i < table.length; i++) {
      const row = table[i];
      ranksByClub.set(row.clubId, {
        rank: i + 1,
        size: table.length,
        league: lg,
        played: row.played,
        points: row.points,
      });
    }
  }

  return { ranksByClub, leagueById };
}

function generateDeterministicReplacementCoach(
  club: Club,
  season: number,
  round: number,
  worldSeed: number,
  previousCoachName?: string,
): ClubStaffCoach {
  const seed = deriveMatchSeed(`new_coach:${club.id}:${season}:${round}`, season, worldSeed);
  const rng = createMatchRng(seed);
  let name = '';
  for (let tries = 0; tries < 5; tries++) {
    const first = COACH_FIRST_NAMES[Math.floor(rng() * COACH_FIRST_NAMES.length)];
    const last = COACH_LAST_NAMES[Math.floor(rng() * COACH_LAST_NAMES.length)];
    name = `${first} ${last}`;
    if (name !== previousCoachName) break;
  }
  const style = COACH_STYLES[Math.floor(rng() * COACH_STYLES.length)];
  const preferredFormation = COACH_FORMATIONS[Math.floor(rng() * COACH_FORMATIONS.length)];
  const rating = clamp(club.reputation - 4 + Math.round((rng() - 0.35) * 14), 52, 88);
  const weeklyWage = Math.max(8_000, Math.round((club.wageBudget * 0.06) / 1_000) * 1_000);
  const baseComp = clamp(rating - 2 + Math.round((rng() - 0.5) * 10), 42, 92);

  return {
    id: `coach_ai_${shortHash(`${club.id}:${season}:${round}:${name}`)}`,
    name,
    style,
    rating,
    preferredFormation,
    weeklyWage,
    competencies: {
      perception: clamp(baseComp + Math.round((rng() - 0.5) * 12), 40, 94),
      judgment: clamp(baseComp + Math.round((rng() - 0.5) * 12), 40, 94),
      execution: clamp(baseComp + Math.round((rng() - 0.5) * 12), 40, 94),
    },
    personalityTraits: {
      riskAppetite: clamp(35 + Math.round(rng() * 45), 20, 85),
      patience: clamp(35 + Math.round(rng() * 45), 20, 85),
      adaptability: clamp(35 + Math.round(rng() * 45), 20, 85),
      demandingness: clamp(40 + Math.round(rng() * 40), 25, 88),
    },
  };
}

function choosePrimaryOutletForEvent(event: LivingUniverseEvent): NewsOutlet {
  switch (event.kind) {
    case 'contratacao_relevante':
    case 'venda_relevante':
    case 'especulacao_mercado':
      return 'Portal Mercado FC';
    case 'alerta_financeiro':
    case 'ajuste_orcamento':
    case 'demissao_tecnico':
    case 'contratacao_tecnico':
    case 'mudanca_planejamento':
      return 'Diário da Bola BR';
    case 'crise_esportiva':
    case 'campanha_decepcionante':
    case 'rebaixamento':
      return event.severity >= 4 ? 'Arena 360' : 'Gazeta do Gramado';
    case 'recuperacao_esportiva':
    case 'campanha_destaque':
    case 'titulo_conquistado':
    case 'acesso':
      return 'Gazeta do Gramado';
    case 'revelacao_base':
      return 'Folha Regional';
    case 'confronto_rivalidade':
      return event.severity >= 4 ? 'Arena 360' : 'Folha Regional';
  }
}

function chooseSecondaryDivergentOutlet(
  primary: NewsOutlet,
  event: LivingUniverseEvent,
): NewsOutlet | null {
  if (event.severity < 4 || event.isRumor) return null;
  if (primary === 'Arena 360') return 'Gazeta do Gramado';
  if (primary === 'Gazeta do Gramado') return 'Arena 360';
  if (primary === 'Diário da Bola BR') return 'Folha Regional';
  if (primary === 'Portal Mercado FC') return 'Diário da Bola BR';
  return 'Gazeta do Gramado';
}

function categoryForEvent(event: LivingUniverseEvent): NewsCategory {
  switch (event.kind) {
    case 'contratacao_relevante':
    case 'venda_relevante':
    case 'especulacao_mercado':
      return 'mercado';
    case 'alerta_financeiro':
    case 'ajuste_orcamento':
    case 'demissao_tecnico':
    case 'contratacao_tecnico':
    case 'mudanca_planejamento':
      return 'diretoria';
    default:
      return 'desempenho';
  }
}

function composeArticleByOutlet(
  event: LivingUniverseEvent,
  outlet: NewsOutlet,
  isSecondaryView: boolean,
  dayOffset: number,
): NewsArticle {
  const voice = OUTLET_VOICES[outlet];
  const category = categoryForEvent(event);

  let editorialKind: NewsEditorialKind = 'noticia';
  let verificationStatus: NewsVerificationStatus = 'fato_confirmado';
  if (event.isRumor || !event.verified) {
    editorialKind = 'especulacao';
    verificationStatus = 'especulacao';
  } else if (isSecondaryView) {
    editorialKind = voice.stanceBias === 'pressao' ? 'opiniao' : 'analise';
    verificationStatus = editorialKind;
  }

  let headline = event.headlineFact;
  let summary = event.details;

  if (event.isRumor) {
    headline = `Especulação: ${event.headlineFact}`;
    summary = `${event.details} Informação ainda não confirmada oficialmente pelos envolvidos; apuração segue em andamento.`;
  } else if (isSecondaryView) {
    switch (voice.stanceBias) {
      case 'analitico':
        headline =
          event.kind === 'crise_esportiva' || event.kind === 'campanha_decepcionante'
            ? `Análise: o que os números mostram por trás da turbulência no ${event.clubName}`
            : `Leitura tática: como ${event.clubName} chegou a este momento na ${event.leagueName}`;
        summary = `Enquanto parte da crítica pede medidas drásticas, a avaliação técnica aponta causas estruturais. ${event.details}`;
        break;
      case 'pressao':
        headline =
          event.kind === 'crise_esportiva' || event.kind === 'campanha_decepcionante' || event.kind === 'rebaixamento'
            ? `Cobrança máxima: paciência se esgota com o ${event.clubName}`
            : `Termômetro da tabela: impacto imediato no ${event.clubName}`;
        summary = `O ambiente externo endureceu após o episódio. ${event.details}`;
        break;
      case 'regional':
        headline = `Voz da arquibancada: reação da torcida do ${event.clubName} repercute na cidade`;
        summary = `Nas ruas e nas redes locais, o assunto domina o debate entre torcedores. ${event.details}`;
        break;
      case 'institucional':
        headline = `Bastidores: impacto administrativo e financeiro no ${event.clubName}`;
        summary = `Dirigentes e conselheiros acompanham os desdobramentos institucionais. ${event.details}`;
        break;
      case 'mercado':
        headline = `Reflexo no mercado: cenário movimenta bastidores de ${event.clubName}`;
        summary = `Empresários e clubes observadores reavaliam alvos e valores após a notícia. ${event.details}`;
        break;
    }
  } else {
    // Primary voice tailored by outlet editorial identity
    switch (voice.stanceBias) {
      case 'mercado':
        headline = `${event.headlineFact} | impacto na janela`;
        summary = `${event.details} Movimento altera o equilíbrio de opções e pode aquecer negociações na ${event.leagueName}.`;
        break;
      case 'institucional':
        headline = `Bastidores da gestão: ${event.headlineFact}`;
        summary = `${event.details} A diretoria acompanha os reflexos sobre orçamento, governança e confiança interna.`;
        break;
      case 'regional':
        headline = `Na torcida: ${event.headlineFact}`;
        summary = `${event.details} O clima local reflete diretamente o peso do episódio para a comunidade do clube.`;
        break;
      case 'pressao':
        headline = `Pressão em alta: ${event.headlineFact}`;
        summary = `${event.details} A margem de erro diminui e o próximo compromisso ganha clima decisivo.`;
        break;
      case 'analitico':
        headline = event.headlineFact;
        summary = `${event.details} Tendência consolidada nas rodadas recentes exige acompanhamento de desempenho.`;
        break;
    }
  }

  const consequenceNote =
    event.consequences.length > 0
      ? event.consequences.map((c) => c.reason).slice(0, 2).join(' · ')
      : undefined;

  const outletSlug = outlet.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const articleId = `lu_art_${event.id}_${outletSlug}`;

  return {
    id: articleId,
    season: event.season,
    round: event.round,
    dayLabel: makeDayLabel(event.season, event.round, dayOffset),
    category,
    outlet,
    headline,
    summary,
    relatedClubId: event.clubId,
    relatedPlayerId: event.relatedPlayerId,
    isBreaking: event.severity >= 4 && !event.isRumor,
    read: false,
    editorialKind,
    journalistId: voice.journalistId,
    journalistName: voice.journalistName,
    journalistRole: voice.journalistRole,
    verifiedEventRef: event.verified
      ? typeof event.metrics?.moveId === 'string'
        ? event.metrics.moveId
        : event.id
      : undefined,
    verificationStatus,
    repercussionNote: consequenceNote,
  };
}

function scoreEventEditorialValue(
  event: LivingUniverseEvent,
  club: Club | undefined,
  userClubId: string,
  userLeagueId: string,
): number {
  let score = event.severity * 22;
  if (event.clubId === userClubId || event.secondaryClubId === userClubId) score += 35;
  if (event.leagueId === userLeagueId) score += 18;
  score += (club?.reputation ?? 55) * 0.35;
  if (
    event.kind === 'demissao_tecnico' ||
    event.kind === 'titulo_conquistado' ||
    event.kind === 'rebaixamento' ||
    event.kind === 'confronto_rivalidade'
  ) {
    score += 20;
  }
  if (event.isRumor) score -= 18;
  return score;
}

/** Canonical symmetric key for club-to-club rivalries (strictly independent of player personal relations). */
export function makeRivalryKey(clubAId: string, clubBId: string): string {
  return clubAId < clubBId ? `${clubAId}::${clubBId}` : `${clubBId}::${clubAId}`;
}

function rivalryLevelFromIntensity(
  intensity: number,
  baseLevel: 0 | 1 | 2,
): 0 | 1 | 2 | 3 {
  let level: 0 | 1 | 2 | 3 = 0;
  if (intensity >= 78) level = 3;
  else if (intensity >= 50) level = 2;
  else if (intensity >= 26) level = 1;
  return Math.max(level, baseLevel) as 0 | 1 | 2 | 3;
}

function appendUniqueReason(existing: string[], reason: string): string[] {
  if (!reason || existing.includes(reason)) return existing;
  return [reason, ...existing].slice(0, MAX_RIVALRY_REASONS);
}

function createEmptyClubHistory(clubId: string): ClubHistoricalMemory {
  return {
    clubId,
    titles: 0,
    promotions: 0,
    relegations: 0,
    coachChanges: 0,
    crises: 0,
    notableCampaigns: 0,
    majorTransfers: 0,
    milestones: [],
  };
}

/**
 * Records a verified LivingUniverseEvent into per-club historical memory (idempotent & bounded).
 * Never records unverified rumors as historical facts.
 */
export function recordEventInClubHistory(
  histories: Record<string, ClubHistoricalMemory>,
  event: LivingUniverseEvent,
): void {
  if (event.isRumor || !event.verified) return;
  const mem = histories[event.clubId] || createEmptyClubHistory(event.clubId);
  histories[event.clubId] = mem;

  const milestoneId = `hist_${event.id}`;
  if (mem.milestones.some((m) => m.id === milestoneId)) return;

  switch (event.kind) {
    case 'titulo_conquistado':
      mem.titles += 1;
      mem.lastTitleSeason = event.season;
      break;
    case 'acesso':
      mem.promotions += 1;
      mem.lastPromotionSeason = event.season;
      break;
    case 'rebaixamento':
      mem.relegations += 1;
      mem.lastRelegationSeason = event.season;
      break;
    case 'demissao_tecnico':
    case 'contratacao_tecnico':
      mem.coachChanges += 1;
      mem.lastCoachChangeSeason = event.season;
      if (event.relatedCoachName) mem.lastCoachReplaced = event.relatedCoachName;
      break;
    case 'crise_esportiva':
    case 'alerta_financeiro':
      mem.crises += 1;
      mem.lastCrisisSeason = event.season;
      break;
    case 'campanha_destaque':
    case 'campanha_decepcionante':
    case 'recuperacao_esportiva':
      mem.notableCampaigns += 1;
      break;
    case 'contratacao_relevante':
    case 'venda_relevante':
      mem.majorTransfers += 1;
      break;
    default:
      break;
  }

  // Keep only meaningful milestones (severity >= 3 or structural events)
  if (
    event.severity >= 3 ||
    event.kind === 'titulo_conquistado' ||
    event.kind === 'acesso' ||
    event.kind === 'rebaixamento' ||
    event.kind === 'demissao_tecnico'
  ) {
    const milestone: ClubHistoryMilestone = {
      id: milestoneId,
      season: event.season,
      round: event.round,
      kind: event.kind,
      label: event.headlineFact,
      historicalTag: event.historicalTag,
      ...(event.secondaryClubId ? { opponentClubId: event.secondaryClubId } : {}),
    };
    mem.milestones = [milestone, ...mem.milestones].slice(0, MAX_CLUB_MILESTONES);
  }
}

function getOrCreateRivalryRecord(
  rivalries: Record<string, ClubRivalryRecord>,
  clubA: Club,
  clubB: Club,
  originFallback: ClubRivalryOrigin,
): ClubRivalryRecord {
  const key = makeRivalryKey(clubA.id, clubB.id);
  const existing = rivalries[key];
  if (existing) return existing;

  const first = clubA.id < clubB.id ? clubA : clubB;
  const second = clubA.id < clubB.id ? clubB : clubA;
  const rawBase = Math.min(2, Math.max(0, getClubRivalryLevel(first, second))) as 0 | 1 | 2;
  const baseIntensity = rawBase === 2 ? 58 : rawBase === 1 ? 30 : 0;
  const origin: ClubRivalryOrigin = rawBase > 0 ? 'regional_tradicional' : originFallback;
  const reasons: string[] = [];
  if (rawBase === 2) reasons.push('Clássico tradicional ou local');
  else if (rawBase === 1) reasons.push('Rivalidade estadual na mesma divisão');

  const rec: ClubRivalryRecord = {
    key,
    clubAId: first.id,
    clubBId: second.id,
    baseLevel: rawBase,
    intensity: baseIntensity,
    level: rivalryLevelFromIntensity(baseIntensity, rawBase),
    origin,
    matchesPlayed: 0,
    clubAWins: 0,
    clubBWins: 0,
    draws: 0,
    knockoutMeetings: 0,
    finalsPlayed: 0,
    heatedMatches: 0,
    lastMatchSeason: 0,
    lastMatchRound: 0,
    reasons,
  };
  rivalries[key] = rec;
  return rec;
}

function pruneRivalries(rivalries: Record<string, ClubRivalryRecord>): Record<string, ClubRivalryRecord> {
  const entries = Object.values(rivalries);
  if (entries.length <= MAX_RIVALRIES) return rivalries;
  const keep = entries
    .sort(
      (a, b) =>
        b.baseLevel - a.baseLevel ||
        b.intensity - a.intensity ||
        b.matchesPlayed - a.matchesPlayed ||
        a.key.localeCompare(b.key),
    )
    .slice(0, MAX_RIVALRIES);
  const out: Record<string, ClubRivalryRecord> = {};
  for (const r of keep) out[r.key] = r;
  return out;
}

/**
 * Queries the real rivalry snapshot between two clubs without mutating state.
 * Falls back safely to static regional/classic rivalry when livingUniverse is absent.
 */
export function getClubRivalrySnapshot(
  state: GameState,
  clubAId: string,
  clubBId: string,
): ClubRivalrySnapshot {
  const key = makeRivalryKey(clubAId, clubBId);
  const rec = state.livingUniverse?.rivalries?.[key];
  if (rec) {
    const aWins = rec.clubAId === clubAId ? rec.clubAWins : rec.clubBWins;
    const bWins = rec.clubAId === clubAId ? rec.clubBWins : rec.clubAWins;
    const nameA = state.clubs?.[clubAId]?.shortName || clubAId;
    const nameB = state.clubs?.[clubBId]?.shortName || clubBId;
    const recordSummary =
      rec.matchesPlayed > 0
        ? `Histórico recente (${rec.matchesPlayed}j): ${nameA} ${aWins}V · ${rec.draws}E · ${bWins}V ${nameB}`
        : null;
    return {
      key,
      level: rec.level,
      intensity: rec.intensity,
      isDerby: rec.level >= 2,
      isEmerging: rec.origin === 'esportiva_emergente' && rec.level >= 1,
      matchesPlayed: rec.matchesPlayed,
      recordSummary,
      reasons: rec.reasons,
    };
  }
  const cA = state.clubs?.[clubAId];
  const cB = state.clubs?.[clubBId];
  const base = Math.min(2, Math.max(0, getClubRivalryLevel(cA, cB))) as 0 | 1 | 2;
  return {
    key,
    level: base,
    intensity: base === 2 ? 58 : base === 1 ? 30 : 0,
    isDerby: base >= 2,
    isEmerging: false,
    matchesPlayed: 0,
    recordSummary: null,
    reasons: base === 2 ? ['Clássico tradicional ou local'] : base === 1 ? ['Rivalidade estadual'] : [],
  };
}

/**
 * Returns a concise, strictly factual historical context phrase for a club (or null if none).
 * Never invents titles, crises, or coaching changes.
 */
export function getClubHistoricalSummary(
  state: GameState,
  clubId: string,
): string | null {
  const mem = state.livingUniverse?.clubHistories?.[clubId];
  if (!mem) return null;
  const parts: string[] = [];
  const curSeason = state.season ?? 1;
  if (mem.lastTitleSeason && curSeason - mem.lastTitleSeason <= 2) {
    parts.push(`título na T${mem.lastTitleSeason}`);
  }
  if (mem.lastRelegationSeason && curSeason - mem.lastRelegationSeason <= 2) {
    parts.push(`rebaixado na T${mem.lastRelegationSeason}`);
  } else if (mem.lastPromotionSeason && curSeason - mem.lastPromotionSeason <= 2) {
    parts.push(`acesso na T${mem.lastPromotionSeason}`);
  }
  if (mem.lastCoachChangeSeason && curSeason - mem.lastCoachChangeSeason <= 1) {
    parts.push(
      mem.lastCoachReplaced
        ? `troca de comando após saída de ${mem.lastCoachReplaced} (T${mem.lastCoachChangeSeason})`
        : `mudança recente de comando (T${mem.lastCoachChangeSeason})`,
    );
  }
  if (mem.crises >= 2 && mem.lastCrisisSeason === curSeason) {
    parts.push(`${mem.crises} episódios de crise registrados`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

function ensureLivingState(state: GameState): LivingUniverseState {
  const existing = state.livingUniverse;
  const leagueTierById = new Map((state.leagues || []).map((l) => [l.id, l.tier]));
  const clubStates: Record<string, ClubLivingState> = {};
  if (existing?.clubStates) {
    for (const [cid, cs] of Object.entries(existing.clubStates)) {
      clubStates[cid] = { ...cs };
    }
  }
  const clubHistories: Record<string, ClubHistoricalMemory> = {};
  if (existing?.clubHistories) {
    for (const [cid, h] of Object.entries(existing.clubHistories)) {
      clubHistories[cid] = { ...h, milestones: [...(h.milestones || [])] };
    }
  }
  const rivalries: Record<string, ClubRivalryRecord> = {};
  if (existing?.rivalries) {
    for (const [k, r] of Object.entries(existing.rivalries)) {
      rivalries[k] = { ...r, reasons: [...(r.reasons || [])] };
    }
  }
  const archivedSeasons: LivingUniverseSeasonArchive[] = existing?.archivedSeasons
    ? existing.archivedSeasons.map((a) => ({
        ...a,
        byKind: { ...(a.byKind || {}) },
        topHighlights: [...(a.topHighlights || [])],
      }))
    : [];

  for (const club of Object.values(state.clubs || {})) {
    if (!clubStates[club.id]) {
      clubStates[club.id] = createInitialClubLivingState(
        club,
        leagueTierById.get(club.leagueId) ?? 1,
      );
    }
  }

  return {
    version: LIVING_UNIVERSE_VERSION,
    clubStates,
    events: existing?.events ? [...existing.events] : [],
    archivedSeasons,
    processedEventIds: existing?.processedEventIds ? [...existing.processedEventIds] : [],
    publishedArticleEventIds: existing?.publishedArticleEventIds
      ? [...existing.publishedArticleEventIds]
      : [],
    lastProcessedSeason: existing?.lastProcessedSeason ?? 0,
    lastProcessedRound: existing?.lastProcessedRound ?? 0,
    lastRivalryProcessedSeason: existing?.lastRivalryProcessedSeason,
    lastRivalryProcessedRound: existing?.lastRivalryProcessedRound,
    finalizedSeasons: existing?.finalizedSeasons ? [...existing.finalizedSeasons] : [],
    clubHistories,
    rivalries,
  };
}

/**
 * Synchronizes dynamic club-to-club rivalries from played fixtures in `completedRound`.
 * Idempotent per (season, completedRound) so calling it before post-match reactions
 * and again inside `advanceLivingUniverseRound` never double-counts matches or events.
 */
export function syncLivingUniverseRivalriesForRound(
  state: GameState,
  completedRound: number,
): GameState {
  const season = state.season ?? 1;
  const prev = state.livingUniverse;
  if (
    prev &&
    prev.lastRivalryProcessedSeason === season &&
    prev.lastRivalryProcessedRound === completedRound
  ) {
    return state;
  }

  const living = ensureLivingState(state);
  const processedSet = new Set(living.processedEventIds);
  const leagueById = new Map((state.leagues || []).map((l) => [l.id, l]));
  const clubHistories = living.clubHistories!;
  const rivalries = living.rivalries!;
  let negotiationsToSync = state.negotiations;
  const rivalryEvents: LivingUniverseEvent[] = [];

  for (const fx of state.fixtures || []) {
    if (!fx.played || fx.round !== completedRound || fx.homeGoals === null || fx.awayGoals === null) {
      continue;
    }
    const homeClub = state.clubs?.[fx.homeClubId];
    const awayClub = state.clubs?.[fx.awayClubId];
    if (!homeClub || !awayClub || homeClub.id === awayClub.id) continue;

    const baseRivalry = getClubRivalryLevel(homeClub, awayClub);
    const stageLower = (fx.stageName || '').toLowerCase();
    const isFinal =
      Boolean(fx.isKnockout) &&
      stageLower.includes('final') &&
      !stageLower.includes('semi') &&
      !stageLower.includes('quart') &&
      !stageLower.includes('oitav');
    const isSemifinal = Boolean(fx.isKnockout) && stageLower.includes('semi');
    const hasRedCard = Boolean(fx.events?.some((e) => e.type === 'red_card'));
    const hasControversy = Boolean(fx.report?.controversies?.length);
    const hg = fx.homeGoals;
    const ag = fx.awayGoals;
    const goalMargin = Math.abs(hg - ag);
    const isTight = goalMargin <= 1;
    const isHeated = hasRedCard || hasControversy || Boolean(fx.penaltiesScore) || (hg + ag >= 5 && isTight);

    const key = makeRivalryKey(homeClub.id, awayClub.id);
    const alreadyTracked = Boolean(rivalries[key]);
    // Do NOT distribute artificial rivalries: only track pairs that are already rivals, traditional/regional, knockout, or genuinely heated.
    if (!alreadyTracked && baseRivalry === 0 && !fx.isKnockout && !isHeated) {
      continue;
    }

    const rec = getOrCreateRivalryRecord(rivalries, homeClub, awayClub, 'esportiva_emergente');
    const prevLevel = rec.level;
    const isAHome = rec.clubAId === homeClub.id;
    rec.matchesPlayed += 1;
    if (hg > ag) {
      if (isAHome) rec.clubAWins += 1;
      else rec.clubBWins += 1;
    } else if (ag > hg) {
      if (isAHome) rec.clubBWins += 1;
      else rec.clubAWins += 1;
    } else {
      rec.draws += 1;
    }
    rec.lastMatchSeason = season;
    rec.lastMatchRound = completedRound;
    rec.lastScoreSummary = `${homeClub.shortName} ${hg}x${ag} ${awayClub.shortName}`;

    let heatDelta = 0;
    if (isFinal) {
      rec.finalsPlayed += 1;
      rec.knockoutMeetings += 1;
      heatDelta += 22;
      rec.reasons = appendUniqueReason(rec.reasons, `Final disputada na T${season}`);
    } else if (isSemifinal) {
      rec.knockoutMeetings += 1;
      heatDelta += 14;
      rec.reasons = appendUniqueReason(rec.reasons, `Semifinal eliminatória na T${season}`);
    } else if (fx.isKnockout) {
      rec.knockoutMeetings += 1;
      heatDelta += 8;
      rec.reasons = appendUniqueReason(rec.reasons, `Confronto de mata-mata na T${season}`);
    } else if (isTight && (rec.baseLevel > 0 || rec.matchesPlayed >= 2)) {
      heatDelta += 4;
    }

    if (hasControversy) {
      rec.heatedMatches += 1;
      heatDelta += 10;
      rec.reasons = appendUniqueReason(rec.reasons, `Polêmica de arbitragem na T${season}`);
    } else if (hasRedCard) {
      rec.heatedMatches += 1;
      heatDelta += 6;
      rec.reasons = appendUniqueReason(rec.reasons, `Duelo tenso com expulsão na T${season}`);
    } else if (fx.penaltiesScore) {
      rec.heatedMatches += 1;
      heatDelta += 9;
      rec.reasons = appendUniqueReason(rec.reasons, `Decisão nos pênaltis (${fx.penaltiesScore}) na T${season}`);
    } else if (goalMargin >= 4 && (rec.baseLevel > 0 || rec.level >= 1)) {
      heatDelta += 7;
      rec.reasons = appendUniqueReason(rec.reasons, `Goleada marcante (${rec.lastScoreSummary}) na T${season}`);
    }

    rec.intensity = clamp(rec.intensity + heatDelta, 0, 100);
    rec.level = rivalryLevelFromIntensity(rec.intensity, rec.baseLevel);

    // Sync upgraded club rivalry into negotiations.clubRelations (strictly club-to-club, capped at 2)
    const isUserInvolved = homeClub.id === state.userClubId || awayClub.id === state.userClubId;
    if (isUserInvolved && rec.level >= 1 && negotiationsToSync?.clubRelations) {
      const oppId = homeClub.id === state.userClubId ? awayClub.id : homeClub.id;
      const existingRel = negotiationsToSync.clubRelations[oppId];
      const mappedLevel = Math.min(2, rec.level);
      if (existingRel && mappedLevel > existingRel.rivalryLevel) {
        negotiationsToSync = {
          ...negotiationsToSync,
          clubRelations: {
            ...negotiationsToSync.clubRelations,
            [oppId]: {
              ...existingRel,
              rivalryLevel: mappedLevel,
            },
          },
        };
      }
    }

    // Emit selective event only for major rivalry clashes or threshold escalations (no spam)
    const escalated = rec.level > prevLevel && rec.level >= 2;
    const notableClash = (rec.level >= 2 && (isHeated || fx.isKnockout)) || isFinal || escalated;
    if (notableClash) {
      const aWins = rec.clubAId === homeClub.id ? rec.clubAWins : rec.clubBWins;
      const bWins = rec.clubAId === homeClub.id ? rec.clubBWins : rec.clubAWins;
      const compName = fx.competitionName || leagueById.get(homeClub.leagueId)?.name || 'Competição';
      const sev: 1 | 2 | 3 | 4 | 5 = isFinal || rec.level === 3 ? 5 : escalated || fx.isKnockout ? 4 : 3;
      const evId = `lu_riv_${key}_s${season}_r${completedRound}`;
      if (!processedSet.has(evId)) {
        processedSet.add(evId);
        const ev: LivingUniverseEvent = {
          id: evId,
          season,
          round: completedRound,
          clubId: homeClub.id,
          clubName: homeClub.name,
          leagueId: homeClub.leagueId,
          leagueName: compName,
          kind: 'confronto_rivalidade',
          severity: sev,
          isRumor: false,
          verified: true,
          secondaryClubId: awayClub.id,
          secondaryClubName: awayClub.name,
          headlineFact: isFinal
            ? `Decisão histórica: ${homeClub.shortName} ${hg}x${ag} ${awayClub.shortName} eleva rivalidade`
            : escalated
              ? `Rivalidade em ebulição: ${homeClub.shortName} x ${awayClub.shortName} ganha peso de clássico`
              : `Clássico tenso: ${homeClub.shortName} ${hg}x${ag} ${awayClub.shortName} marca a rodada`,
          details: `No retrospecto recente (${rec.matchesPlayed}j: ${homeClub.shortName} ${aWins}V · ${rec.draws}E · ${bWins}V ${awayClub.shortName}), o encontro pela ${compName} (${rec.lastScoreSummary}) ampliou a tensão entre os clubes.`,
          metrics: { intensity: rec.intensity, level: rec.level, matchesPlayed: rec.matchesPlayed },
          historicalTag: isFinal ? 'historic_final_rivalry' : 'rivalry_clash',
          consequences: [
            {
              target: 'intensidade_rivalidade',
              delta: heatDelta,
              reason: rec.reasons[0] || 'Confronto decisivo entre os clubes',
            },
          ],
        };
        rivalryEvents.push(ev);
        recordEventInClubHistory(clubHistories, ev);
      }
    }
  }

  return {
    ...state,
    ...(negotiationsToSync !== state.negotiations ? { negotiations: negotiationsToSync } : {}),
    livingUniverse: {
      ...living,
      events: [...rivalryEvents, ...living.events].slice(0, MAX_ACTIVE_EVENTS),
      processedEventIds: dedupeCap([...processedSet], MAX_PROCESSED_EVENT_IDS),
      lastRivalryProcessedSeason: season,
      lastRivalryProcessedRound: completedRound,
      clubHistories,
      rivalries: pruneRivalries(rivalries),
    },
  };
}

/**
 * Generates proportional, deterministic living-universe events across all 92 clubs,
 * converts only the most relevant events into differentiated dynamic press articles,
 * and applies grounded consequences without touching user CEO/coach autonomy.
 */
export function advanceLivingUniverseRound(
  state: GameState,
  completedRound: number,
): GameState {
  const season = state.season ?? 1;
  const worldSeed = state.worldSeed ?? 2026;
  const prev = state.livingUniverse;

  // Idempotency guard against double-processing the same round
  if (
    prev &&
    prev.lastProcessedSeason === season &&
    prev.lastProcessedRound === completedRound
  ) {
    return state;
  }

  // 0. Ensure dynamic rivalries are synchronized exactly once for completedRound
  const syncedState = syncLivingUniverseRivalriesForRound(state, completedRound);
  const living = ensureLivingState(syncedState);
  const processedSet = new Set(living.processedEventIds);
  const publishedSet = new Set(living.publishedArticleEventIds);
  const { ranksByClub, leagueById } = buildLeagueRankMap(syncedState);

  const nextClubs: Record<string, Club> = { ...syncedState.clubs };
  let clubsMutated = false;
  let nextTown = syncedState.town;
  const newEvents: LivingUniverseEvent[] = [];

  // Map latest fixture result per club in completedRound in a single O(fixtures) pass
  const roundResultByClub = new Map<
    string,
    { outcome: 'W' | 'D' | 'L'; goalsFor: number; goalsAgainst: number; fixture: Fixture }
  >();
  for (const fx of syncedState.fixtures || []) {
    if (!fx.played || fx.round !== completedRound || fx.homeGoals === null || fx.awayGoals === null) {
      continue;
    }
    const hg = fx.homeGoals;
    const ag = fx.awayGoals;
    roundResultByClub.set(fx.homeClubId, {
      outcome: hg > ag ? 'W' : hg === ag ? 'D' : 'L',
      goalsFor: hg,
      goalsAgainst: ag,
      fixture: fx,
    });
    roundResultByClub.set(fx.awayClubId, {
      outcome: ag > hg ? 'W' : ag === hg ? 'D' : 'L',
      goalsFor: ag,
      goalsAgainst: hg,
      fixture: fx,
    });
  }

  const clubHistories = living.clubHistories!;
  const rivalries = living.rivalries!;
  const negotiationsToSync = syncedState.negotiations;

  const pushEvent = (ev: LivingUniverseEvent) => {
    if (processedSet.has(ev.id)) return;
    processedSet.add(ev.id);
    newEvents.push(ev);
    recordEventInClubHistory(clubHistories, ev);
  };

  // 1. Ingest notable autonomous market moves across all 92 clubs, explicitly by move.kind
  const moves: AutonomousMarketMove[] = state.autonomousMarket?.moves || [];
  for (const move of moves) {
    if (move.season !== season || move.round !== completedRound) continue;

    const toClub = move.toClubId ? nextClubs[move.toClubId] : undefined;
    const fromClub = move.fromClubId ? nextClubs[move.fromClubId] : undefined;
    const fee = move.agreedFee || move.estimatedValue || 0;
    const repRef = Math.max(toClub?.reputation ?? 0, fromClub?.reputation ?? 0);
    const feeThreshold = repRef >= 80 ? 3_500_000 : repRef >= 68 ? 1_200_000 : 450_000;

    if (move.kind === 'compra') {
      if (fee < feeThreshold && !move.involvesUser) continue;
      if (!toClub && !fromClub) continue;

      const severity: 1 | 2 | 3 | 4 | 5 =
        fee >= 12_000_000 ? 5 : fee >= 5_000_000 ? 4 : fee >= 1_500_000 ? 3 : 2;
      const isClubToClub = Boolean(fromClub && toClub && fromClub.id !== toClub.id);

      // Buyer side event (contratacao_relevante)
      if (toClub) {
        const buyEvId = `lu_mkt_${move.id}`;
        if (!processedSet.has(buyEvId)) {
          const buyerLeague = leagueById.get(toClub.leagueId)?.name || 'Liga';
          const buyerCs = living.clubStates[toClub.id];
          const buyerConsequences: LivingUniverseConsequence[] = [];
          if (buyerCs && severity >= 3) {
            buyerCs.fanMood = clamp(buyerCs.fanMood + 4, 10, 100);
            buyerConsequences.push({
              target: 'humor_torcida',
              delta: 4,
              reason: `Chegada de ${move.playerName} animou a torcida`,
            });
          }
          if (toClub.id === state.userClubId && severity >= 4) {
            nextTown = {
              ...nextTown,
              happiness: clamp(nextTown.happiness + 1, 5, 100),
            };
            buyerConsequences.push({
              target: 'aprovacao_torcida_usuario',
              delta: 1,
              reason: `Repercussão nacional da chegada de ${move.playerName}`,
            });
          }

          pushEvent({
            id: buyEvId,
            season,
            round: completedRound,
            clubId: toClub.id,
            clubName: toClub.name,
            leagueId: toClub.leagueId,
            leagueName: buyerLeague,
            kind: 'contratacao_relevante',
            severity,
            isRumor: false,
            verified: true,
            relatedPlayerId: move.playerId,
            relatedPlayerName: move.playerName,
            ...(fromClub ? { secondaryClubId: fromClub.id } : {}),
            secondaryClubName: move.fromClubName,
            headlineFact: `${toClub.name} acerta chegada de ${move.playerName} (${formatMoney(fee)})`,
            details: `${move.playerName} (${move.playerPosition}, ${move.playerAge}a) deixou o ${move.fromClubName} rumo ao ${toClub.name} em operação avaliada em ${formatMoney(fee)}.`,
            metrics: { fee, playerAge: move.playerAge, moveId: move.id, moveKind: move.kind },
            historicalTag: 'transfer_signing',
            consequences: buyerConsequences,
          });
        }
      }

      // Seller side event (venda_relevante) for club-to-club transfers or seller-only records
      if (fromClub && (!toClub || isClubToClub)) {
        const sellEvId = isClubToClub ? `lu_mkt_sell_${move.id}` : `lu_mkt_${move.id}`;
        if (!processedSet.has(sellEvId)) {
          const sellerLeague = leagueById.get(fromClub.leagueId)?.name || 'Liga';
          const sellerCs = living.clubStates[fromClub.id];
          const sellerConsequences: LivingUniverseConsequence[] = [];
          if (sellerCs && severity >= 3) {
            sellerCs.fanMood = clamp(sellerCs.fanMood - 3, 10, 100);
            sellerConsequences.push({
              target: 'humor_torcida',
              delta: -3,
              reason: `Saída de ${move.playerName} reduziu otimismo da torcida`,
            });
          }
          if (fromClub.id === state.userClubId && severity >= 4) {
            nextTown = {
              ...nextTown,
              happiness: clamp(nextTown.happiness - 1, 5, 100),
            };
            sellerConsequences.push({
              target: 'aprovacao_torcida_usuario',
              delta: -1,
              reason: `Repercussão nacional da venda de ${move.playerName}`,
            });
          }

          const saleEvent: LivingUniverseEvent = {
            id: sellEvId,
            season,
            round: completedRound,
            clubId: fromClub.id,
            clubName: fromClub.name,
            leagueId: fromClub.leagueId,
            leagueName: sellerLeague,
            kind: 'venda_relevante',
            severity: isClubToClub && fromClub.id !== state.userClubId ? Math.max(1, severity - 1) as 1 | 2 | 3 | 4 | 5 : severity,
            isRumor: false,
            verified: true,
            relatedPlayerId: move.playerId,
            relatedPlayerName: move.playerName,
            ...(toClub ? { secondaryClubId: toClub.id } : {}),
            secondaryClubName: move.toClubName,
            headlineFact: `${fromClub.name} confirma venda de ${move.playerName} por ${formatMoney(fee)}`,
            details: `${move.playerName} (${move.playerPosition}, ${move.playerAge}a) deixou o ${fromClub.name} rumo ao ${move.toClubName} em operação avaliada em ${formatMoney(fee)}.`,
            metrics: { fee, playerAge: move.playerAge, moveId: move.id, moveKind: move.kind },
            historicalTag: 'transfer_sale',
            consequences: sellerConsequences,
          };
          pushEvent(saleEvent);
        }
      }
      continue;
    }

    const evId = `lu_mkt_${move.id}`;
    if (processedSet.has(evId)) continue;

    if (move.kind === 'livre') {
      if (!toClub) continue;
      if (fee < feeThreshold && !move.involvesUser) continue;
      const severity: 1 | 2 | 3 | 4 | 5 =
        fee >= 10_000_000 ? 4 : fee >= 4_000_000 ? 3 : 2;
      const leagueName = leagueById.get(toClub.leagueId)?.name || 'Liga';
      const cs = living.clubStates[toClub.id];
      const consequences: LivingUniverseConsequence[] = [];
      if (cs && severity >= 3) {
        cs.fanMood = clamp(cs.fanMood + 3, 10, 100);
        consequences.push({
          target: 'humor_torcida',
          delta: 3,
          reason: `Chegada sem custos de ${move.playerName} reforça o elenco`,
        });
      }
      pushEvent({
        id: evId,
        season,
        round: completedRound,
        clubId: toClub.id,
        clubName: toClub.name,
        leagueId: toClub.leagueId,
        leagueName,
        kind: 'contratacao_relevante',
        severity,
        isRumor: false,
        verified: true,
        relatedPlayerId: move.playerId,
        relatedPlayerName: move.playerName,
        secondaryClubName: move.fromClubName,
        headlineFact: `${toClub.name} contrata ${move.playerName} sem custos`,
        details: `Agente livre, ${move.playerName} (${move.playerPosition}, ${move.playerAge}a) acertou vínculo de ${move.contractYears} temporada(s) com o ${toClub.name}.`,
        metrics: { fee, playerAge: move.playerAge, moveId: move.id, moveKind: move.kind },
        historicalTag: 'free_signing',
        consequences,
      });
      continue;
    }

    if (move.kind === 'emprestimo') {
      const targetClub = toClub || fromClub;
      if (!targetClub) continue;
      if (!move.involvesUser && fee < feeThreshold * 0.6) continue;
      const leagueName = leagueById.get(targetClub.leagueId)?.name || 'Liga';
      pushEvent({
        id: evId,
        season,
        round: completedRound,
        clubId: targetClub.id,
        clubName: targetClub.name,
        leagueId: targetClub.leagueId,
        leagueName,
        kind: 'mudanca_planejamento',
        severity: move.involvesUser ? 3 : 2,
        isRumor: false,
        verified: true,
        relatedPlayerId: move.playerId,
        relatedPlayerName: move.playerName,
        ...(fromClub && toClub && fromClub.id !== toClub.id
          ? { secondaryClubId: fromClub.id }
          : {}),
        secondaryClubName: move.fromClubName,
        headlineFact: `${targetClub.name} fecha empréstimo de ${move.playerName}`,
        details: `${move.playerName} (${move.playerPosition}, ${move.playerAge}a) foi cedido por empréstimo do ${move.fromClubName} ao ${move.toClubName}.`,
        metrics: { playerAge: move.playerAge, moveId: move.id, moveKind: move.kind },
        historicalTag: 'loan_move',
        consequences: [],
      });
      // Record departure milestone for lender club without duplicating press articles
      if (fromClub && toClub && fromClub.id !== toClub.id) {
        recordEventInClubHistory(clubHistories, {
          id: `lu_mkt_loanout_${move.id}`,
          season,
          round: completedRound,
          clubId: fromClub.id,
          clubName: fromClub.name,
          leagueId: fromClub.leagueId,
          leagueName: leagueById.get(fromClub.leagueId)?.name || 'Liga',
          kind: 'mudanca_planejamento',
          severity: move.involvesUser ? 3 : 2,
          isRumor: false,
          verified: true,
          relatedPlayerId: move.playerId,
          relatedPlayerName: move.playerName,
          secondaryClubId: toClub.id,
          secondaryClubName: toClub.name,
          headlineFact: `${fromClub.name} empresta ${move.playerName} ao ${toClub.name}`,
          details: `Empréstimo de ${move.playerName} (${move.playerPosition}, ${move.playerAge}a) para ganho de rodagem.`,
          historicalTag: 'loan_out',
          consequences: [],
        });
      }
      continue;
    }

    if (move.kind === 'renovacao') {
      const club = toClub || fromClub;
      if (!club) continue;
      if (!move.involvesUser && fee < feeThreshold) continue;
      const leagueName = leagueById.get(club.leagueId)?.name || 'Liga';
      pushEvent({
        id: evId,
        season,
        round: completedRound,
        clubId: club.id,
        clubName: club.name,
        leagueId: club.leagueId,
        leagueName,
        kind: 'mudanca_planejamento',
        severity: move.involvesUser ? 3 : 2,
        isRumor: false,
        verified: true,
        relatedPlayerId: move.playerId,
        relatedPlayerName: move.playerName,
        headlineFact: `${club.name} renova contrato de ${move.playerName}`,
        details: `${move.playerName} (${move.playerPosition}, ${move.playerAge}a) estendeu vínculo por ${move.contractYears} temporada(s) no ${club.name}.`,
        metrics: { contractYears: move.contractYears, moveId: move.id, moveKind: move.kind },
        historicalTag: 'contract_renewal',
        consequences: [],
      });
      continue;
    }

    if (move.kind === 'liberacao') {
      const club = fromClub || toClub;
      if (!club) continue;
      if (!move.involvesUser && fee < feeThreshold * 0.5) continue;
      const leagueName = leagueById.get(club.leagueId)?.name || 'Liga';
      pushEvent({
        id: evId,
        season,
        round: completedRound,
        clubId: club.id,
        clubName: club.name,
        leagueId: club.leagueId,
        leagueName,
        kind: 'mudanca_planejamento',
        severity: move.involvesUser ? 3 : 2,
        isRumor: false,
        verified: true,
        relatedPlayerId: move.playerId,
        relatedPlayerName: move.playerName,
        headlineFact: `${club.name} libera ${move.playerName} do elenco`,
        details: `${move.playerName} (${move.playerPosition}, ${move.playerAge}a) encerrou ciclo contratual e ficou livre no mercado.`,
        metrics: { playerAge: move.playerAge, moveId: move.id, moveKind: move.kind },
        historicalTag: 'player_release',
        consequences: [],
      });
      continue;
    }

    if (move.kind === 'promocao_base') {
      const club = toClub || fromClub;
      if (!club) continue;
      const leagueName = leagueById.get(club.leagueId)?.name || 'Liga';
      const cs = living.clubStates[club.id];
      const consequences: LivingUniverseConsequence[] = [];
      if (cs) {
        cs.fanMood = clamp(cs.fanMood + 2, 10, 100);
        consequences.push({
          target: 'humor_torcida',
          delta: 2,
          reason: `Promoção de ${move.playerName} valoriza a base do clube`,
        });
      }
      pushEvent({
        id: evId,
        season,
        round: completedRound,
        clubId: club.id,
        clubName: club.name,
        leagueId: club.leagueId,
        leagueName,
        kind: 'revelacao_base',
        severity: move.involvesUser ? 3 : 2,
        isRumor: false,
        verified: true,
        relatedPlayerId: move.playerId,
        relatedPlayerName: move.playerName,
        headlineFact: `${club.name} promove ${move.playerName} da base ao profissional`,
        details: `Jovem ${move.playerName} (${move.playerPosition}, ${move.playerAge}a) passa a integrar o grupo principal do ${club.name}.`,
        metrics: { playerAge: move.playerAge, moveId: move.id, moveKind: move.kind },
        historicalTag: 'youth_promotion',
        consequences,
      });
    }
  }

  // 2. Evaluate all 92 clubs in O(92) for sporting, financial, and managerial events
  const clubIds = Object.keys(nextClubs).sort();
  const financialSnapshots = computeAllClubsFinancialSnapshots(state);

  for (const clubId of clubIds) {
    const club = nextClubs[clubId];
    const isUserClub = clubId === state.userClubId;
    const cs = living.clubStates[clubId];
    const league = leagueById.get(club.leagueId);
    const leagueName = league?.name || 'Campeonato';
    const rankInfo = ranksByClub.get(clubId);
    const roundRes = roundResultByClub.get(clubId);

    // Update form streak and emotional indicators proportionally
    if (roundRes) {
      if (roundRes.outcome === 'W') {
        cs.formStreak = cs.formStreak >= 0 ? cs.formStreak + 1 : 1;
        cs.fanMood = clamp(cs.fanMood + 3, 10, 100);
        cs.boardConfidence = clamp(cs.boardConfidence + 2, 10, 100);
        cs.coachPressure = clamp(cs.coachPressure - 4, 0, 100);
      } else if (roundRes.outcome === 'D') {
        cs.formStreak = cs.formStreak > 0 ? cs.formStreak - 1 : cs.formStreak < 0 ? cs.formStreak + 1 : 0;
        const expectationsHigh = club.reputation >= 78;
        cs.coachPressure = clamp(cs.coachPressure + (expectationsHigh ? 1 : 0), 0, 100);
      } else {
        cs.formStreak = cs.formStreak <= 0 ? cs.formStreak - 1 : -1;
        cs.fanMood = clamp(cs.fanMood - 4, 10, 100);
        cs.boardConfidence = clamp(cs.boardConfidence - 3, 10, 100);
        cs.coachPressure = clamp(cs.coachPressure + (club.reputation >= 76 ? 7 : 5), 0, 100);
      }
    }

    // Financial state refresh grounded in real club financial snapshot
    const finSnap = financialSnapshots[clubId];
    const nextFinStatus = inferFinancialStatus(club, finSnap);
    const finStatusWorsened =
      (cs.financialStatus === 'saudavel' && nextFinStatus !== 'saudavel') ||
      (cs.financialStatus === 'atencao' && nextFinStatus === 'crise');
    cs.financialStatus = nextFinStatus;

    // A. Financial Alert (cooldown 6 rounds)
    if (
      nextFinStatus === 'crise' &&
      (finStatusWorsened ||
        completedRound - cs.lastFinanceAlertRound >= 6 ||
        season > cs.lastFinanceAlertSeason)
    ) {
      cs.lastFinanceAlertSeason = season;
      cs.lastFinanceAlertRound = completedRound;
      cs.boardConfidence = clamp(cs.boardConfidence - 5, 10, 100);
      const alertReason =
        club.balance < 0
          ? `Caixa negativo (${formatMoney(club.balance)}) pressiona gestão financeira`
          : `Despesas/compromissos críticos frente ao caixa (${formatMoney(club.balance)}) pressionam gestão financeira`;
      const consequences: LivingUniverseConsequence[] = [
        {
          target: 'confianca_diretoria',
          delta: -5,
          reason: alertReason,
        },
      ];

      // Only AI clubs auto-adjust budgets; user retains full CEO financial authority
      if (!isUserClub && club.transferBudget > 0) {
        const cut = Math.round(club.transferBudget * 0.2);
        nextClubs[clubId] = {
          ...club,
          transferBudget: Math.max(0, club.transferBudget - cut),
        };
        clubsMutated = true;
        consequences.push({
          target: 'orcamento_transferencia',
          delta: -cut,
          reason: 'Contingência automática de orçamento para conter déficit',
        });
      }

      pushEvent({
        id: `lu_fin_${clubId}_s${season}_r${completedRound}`,
        season,
        round: completedRound,
        clubId,
        clubName: club.name,
        leagueId: club.leagueId,
        leagueName,
        kind: 'alerta_financeiro',
        severity: club.reputation >= 76 ? 4 : 3,
        isRumor: false,
        verified: true,
        headlineFact: `Alerta financeiro: ${club.name} opera no vermelho (${formatMoney(club.balance)})`,
        details: `O balanço de ${club.name} caiu para ${formatMoney(club.balance)}, exigindo contenção e revisão de prioridades na ${leagueName}.`,
        metrics: { balance: club.balance },
        historicalTag: 'financial_crisis',
        consequences,
      });
    }

    // B. Sporting Crisis & Autonomous AI Coach Change
    const inCrisisCooldown =
      cs.lastCrisisSeason === season && completedRound - cs.lastCrisisRound < 5;
    const hasSevereSlump =
      cs.formStreak <= -4 ||
      (rankInfo &&
        rankInfo.played >= 6 &&
        club.reputation >= 76 &&
        rankInfo.rank >= Math.ceil(rankInfo.size * 0.78));

    if (hasSevereSlump && !inCrisisCooldown) {
      cs.lastCrisisSeason = season;
      cs.lastCrisisRound = completedRound;
      cs.coachPressure = clamp(cs.coachPressure + 10, 0, 100);
      cs.fanMood = clamp(cs.fanMood - 6, 10, 100);
      const sev: 1 | 2 | 3 | 4 | 5 =
        club.reputation >= 80 || cs.formStreak <= -5 ? 4 : 3;

      const consequences: LivingUniverseConsequence[] = [
        {
          target: 'pressao_tecnico',
          delta: 10,
          reason: `Sequência negativa (${Math.abs(cs.formStreak)} derrota(s) seguida(s)) eleva pressão sobre o comando`,
        },
        {
          target: 'humor_torcida',
          delta: -6,
          reason: 'Torcida cobra reação imediata após tropeços acumulados',
        },
      ];

      if (isUserClub && sev >= 4) {
        nextTown = {
          ...nextTown,
          happiness: clamp(nextTown.happiness - 2, 5, 100),
        };
        consequences.push({
          target: 'aprovacao_torcida_usuario',
          delta: -2,
          reason: 'Crise esportiva amplia cobrança pública sobre a gestão',
        });
      }

      pushEvent({
        id: `lu_crisis_${clubId}_s${season}_r${completedRound}`,
        season,
        round: completedRound,
        clubId,
        clubName: club.name,
        leagueId: club.leagueId,
        leagueName,
        kind: 'crise_esportiva',
        severity: sev,
        isRumor: false,
        verified: true,
        ...(club.coach?.name ? { relatedCoachName: club.coach.name } : {}),
        headlineFact: `Crise no ${club.name}: pressão dispara na ${leagueName}`,
        details: rankInfo
          ? `Com ${rankInfo.rank}º lugar (${rankInfo.points} pts em ${rankInfo.played} jogos) e sequência adversa, o ambiente interno do ${club.name} entrou em alerta.`
          : `Sequência adversa de resultados aumenta a cobrança interna e externa sobre o ${club.name}.`,
        metrics: {
          rank: rankInfo?.rank ?? 0,
          points: rankInfo?.points ?? 0,
          formStreak: cs.formStreak,
          coachPressure: cs.coachPressure,
        },
        historicalTag: 'sporting_crisis',
        consequences,
      });

      // Autonomous coach dismissal + replacement strictly for AI clubs (CEO retains full control of user club)
      const coachCooldownOk =
        cs.lastCoachChangeSeason !== season ||
        completedRound - cs.lastCoachChangeRound >= 10;
      if (!isUserClub && cs.coachPressure >= 78 && coachCooldownOk) {
        const oldCoachName = club.coach?.name || 'Comissão técnica anterior';
        const newCoach = generateDeterministicReplacementCoach(
          club,
          season,
          completedRound,
          worldSeed,
          club.coach?.name,
        );
        nextClubs[clubId] = {
          ...nextClubs[clubId],
          coach: newCoach,
        };
        clubsMutated = true;
        cs.lastCoachChangeSeason = season;
        cs.lastCoachChangeRound = completedRound;
        cs.coachPressure = 28;
        cs.boardConfidence = clamp(cs.boardConfidence + 6, 10, 100);
        cs.fanMood = clamp(cs.fanMood + 4, 10, 100);
        cs.formStreak = 0;

        pushEvent({
          id: `lu_sack_${clubId}_s${season}_r${completedRound}`,
          season,
          round: completedRound,
          clubId,
          clubName: club.name,
          leagueId: club.leagueId,
          leagueName,
          kind: 'demissao_tecnico',
          severity: club.reputation >= 78 ? 5 : 4,
          isRumor: false,
          verified: true,
          relatedCoachName: oldCoachName,
          headlineFact: `${club.name} demite ${oldCoachName} e anuncia ${newCoach.name}`,
          details: `Diante da forte pressão esportiva na ${leagueName}, a diretoria do ${club.name} encerrou o ciclo de ${oldCoachName} e acertou com ${newCoach.name} (estilo ${newCoach.style}, esquema ${newCoach.preferredFormation}).`,
          metrics: { newCoachRating: newCoach.rating },
          historicalTag: 'coach_change',
          consequences: [
            {
              target: 'troca_tecnico',
              delta: `${oldCoachName} → ${newCoach.name}`,
              reason: 'Substituição de comando para estancar crise esportiva',
            },
            {
              target: 'pressao_tecnico',
              delta: -50,
              reason: 'Novo ciclo técnico reinicia margem de paciência inicial',
            },
          ],
        });
      }
    }

    // C. Sporting Recovery
    if (
      cs.formStreak >= 4 &&
      cs.lastEventRound < completedRound - 4 &&
      (cs.fanMood <= 62 || cs.coachPressure >= 35)
    ) {
      cs.coachPressure = clamp(cs.coachPressure - 12, 0, 100);
      cs.fanMood = clamp(cs.fanMood + 6, 10, 100);
      cs.lastEventSeason = season;
      cs.lastEventRound = completedRound;
      const hadRecentCoachChange =
        cs.lastCoachChangeSeason > 0 &&
        (cs.lastCoachChangeSeason === season || cs.lastCoachChangeSeason === season - 1);
      const currentCoach = nextClubs[clubId]?.coach?.name;
      const coachArcNote =
        hadRecentCoachChange && currentCoach
          ? ` Sob o comando de ${currentCoach} após a troca de técnico (T${cs.lastCoachChangeSeason}), o grupo recuperou competitividade.`
          : '';
      const baseDetail = rankInfo
        ? `A boa sequência levou o ${club.name} ao ${rankInfo.rank}º lugar da ${leagueName} (${rankInfo.points} pts), aliviando a cobrança sobre o elenco.`
        : `O ${club.name} emendou sequência positiva e reconquistou confiança na temporada.`;
      pushEvent({
        id: `lu_rec_${clubId}_s${season}_r${completedRound}`,
        season,
        round: completedRound,
        clubId,
        clubName: club.name,
        leagueId: club.leagueId,
        leagueName,
        kind: 'recuperacao_esportiva',
        severity: hadRecentCoachChange || club.reputation >= 76 ? 3 : 2,
        isRumor: false,
        verified: true,
        ...(currentCoach ? { relatedCoachName: currentCoach } : {}),
        headlineFact: hadRecentCoachChange && currentCoach
          ? `Efeito ${currentCoach}: ${club.name} reage com ${cs.formStreak} vitórias seguidas`
          : `Reação do ${club.name}: ${cs.formStreak} vitórias seguidas mudam o clima`,
        details: `${baseDetail}${coachArcNote}`,
        metrics: { formStreak: cs.formStreak, rank: rankInfo?.rank ?? 0 },
        historicalTag: hadRecentCoachChange ? 'post_coach_change_recovery' : 'sporting_recovery',
        consequences: [
          {
            target: 'pressao_tecnico',
            delta: -12,
            reason: 'Sequência positiva reduz cobrança sobre o treinador',
          },
          {
            target: 'humor_torcida',
            delta: 6,
            reason: 'Retomada de bons resultados reaproxima arquibancada',
          },
        ],
      });
    }

    // D. Standout / Disappointing Campaign milestones (once per window)
    if (
      rankInfo &&
      rankInfo.played >= 6 &&
      completedRound % 6 === 0 &&
      rankInfo.rank <= 2 &&
      club.reputation <= 72
    ) {
      cs.fanMood = clamp(cs.fanMood + 5, 10, 100);
      pushEvent({
        id: `lu_surp_${clubId}_s${season}_r${completedRound}`,
        season,
        round: completedRound,
        clubId,
        clubName: club.name,
        leagueId: club.leagueId,
        leagueName,
        kind: 'campanha_destaque',
        severity: 3,
        isRumor: false,
        verified: true,
        headlineFact: `Surpresa da ${leagueName}: ${club.name} briga no topo (${rankInfo.rank}º lugar)`,
        details: `Superando as projeções iniciais, o ${club.name} soma ${rankInfo.points} pontos em ${rankInfo.played} jogos e chama atenção nacional.`,
        metrics: { rank: rankInfo.rank, points: rankInfo.points },
        historicalTag: 'overperformance',
        consequences: [
          {
            target: 'humor_torcida',
            delta: 5,
            reason: 'Campanha acima das expectativas empolga torcedores',
          },
        ],
      });
    }
  }

  // 3. Occasional grounded market speculation (explicitly marked as RUMOR, never confirmed fact!)
  if (completedRound % 3 === 0 && clubIds.length > 0) {
    const rumRng = createMatchRng(deriveMatchSeed(`lu_rumor:${season}:${completedRound}`, season, worldSeed));
    const candidateClubId = clubIds[Math.floor(rumRng() * clubIds.length)];
    const candidateClub = nextClubs[candidateClubId];
    if (candidateClub) {
      const targetPlayer = Object.values(state.players || {})
        .filter((p) => p.clubId && p.clubId !== candidateClubId && p.age <= 25 && p.overall >= 68)
        .sort((a, b) => b.overall - a.overall || a.id.localeCompare(b.id))[0];
      if (targetPlayer) {
        const leagueName = leagueById.get(candidateClub.leagueId)?.name || 'Liga';
        pushEvent({
          id: `lu_rumor_${candidateClubId}_${targetPlayer.id}_s${season}_r${completedRound}`,
          season,
          round: completedRound,
          clubId: candidateClub.id,
          clubName: candidateClub.name,
          leagueId: candidateClub.leagueId,
          leagueName,
          kind: 'especulacao_mercado',
          severity: 2,
          isRumor: true,
          verified: false,
          relatedPlayerId: targetPlayer.id,
          relatedPlayerName: targetPlayer.name,
          headlineFact: `${candidateClub.name} teria sondado ${targetPlayer.name} (${targetPlayer.position})`,
          details: `Fontes ligadas ao mercado indicam possível monitoramento do ${candidateClub.name} por ${targetPlayer.name}, mas não há proposta oficial registrada.`,
          historicalTag: 'market_rumor',
          consequences: [
            {
              target: 'interesse_mercado',
              delta: 1,
              reason: 'Monitoramento especulativo amplia visibilidade do atleta',
            },
          ],
        });
      }
    }
  }

  // 4. Dynamic editorial selection: publish ONLY top-value events (avoid spam & cross-engine duplicates)
  const existingRoundFeed = (syncedState.newsFeed || []).filter(
    (a) => a.season === season && a.round === completedRound,
  );
  const isSpeculativeOrDenied = (a: NewsArticle): boolean =>
    a.editorialKind === 'especulacao' ||
    a.verificationStatus === 'especulacao' ||
    a.verificationStatus === 'desmentida';

  const hasExistingPrimaryMarketArticle = (
    ev: LivingUniverseEvent,
    extraArticles: NewsArticle[],
  ): boolean => {
    if (ev.kind !== 'contratacao_relevante' && ev.kind !== 'venda_relevante') return false;
    const moveId = typeof ev.metrics?.moveId === 'string' ? ev.metrics.moveId : undefined;
    const pool = [...existingRoundFeed, ...extraArticles];
    return pool.some((a) => {
      if (a.category !== 'mercado') return false;
      if (isSpeculativeOrDenied(a)) return false;
      // Only treat as duplicate when explicitly linked to the verified move/event
      const matchesMove = moveId
        ? a.verifiedEventRef === moveId || a.id === `news_mkt_${moveId}`
        : a.verifiedEventRef === ev.id;
      if (!matchesMove) return false;
      // Preserve distinct buyer vs seller club coverage when the existing article targets the other club
      if (a.relatedClubId && a.relatedClubId !== ev.clubId) {
        return false;
      }
      return true;
    });
  };

  const userClub = nextClubs[syncedState.userClubId];
  const userLeagueId = userClub?.leagueId || '';
  const candidateEventsMap = new Map<string, LivingUniverseEvent>();
  for (const ev of newEvents) {
    candidateEventsMap.set(ev.id, ev);
  }
  for (const ev of living.events) {
    if (ev.season === season && ev.round === completedRound && !candidateEventsMap.has(ev.id)) {
      candidateEventsMap.set(ev.id, ev);
    }
  }
  const rankedEvents = [...candidateEventsMap.values()]
    .filter((ev) => !publishedSet.has(ev.id) && ev.severity >= 2)
    .sort(
      (a, b) =>
        scoreEventEditorialValue(b, nextClubs[b.clubId], syncedState.userClubId, userLeagueId) -
          scoreEventEditorialValue(a, nextClubs[a.clubId], syncedState.userClubId, userLeagueId) ||
        a.id.localeCompare(b.id),
    );

  const generatedArticles: NewsArticle[] = [];
  let articlesBudget = MAX_ARTICLES_PER_ROUND;
  let dayOffset = 1;

  for (const ev of rankedEvents) {
    if (articlesBudget <= 0) break;
    let primaryOutlet = choosePrimaryOutletForEvent(ev);
    const alreadyCoveredByPrimary = hasExistingPrimaryMarketArticle(ev, generatedArticles);

    if (!alreadyCoveredByPrimary) {
      const moveId = typeof ev.metrics?.moveId === 'string' ? ev.metrics.moveId : undefined;
      if (
        ev.kind === 'venda_relevante' &&
        moveId &&
        [...existingRoundFeed, ...generatedArticles].some(
          (a) =>
            a.category === 'mercado' &&
            !isSpeculativeOrDenied(a) &&
            (a.verifiedEventRef === moveId || a.id === `news_mkt_${moveId}`) &&
            a.outlet === primaryOutlet &&
            a.relatedClubId !== ev.clubId,
        )
      ) {
        primaryOutlet = 'Folha Regional';
      }
      generatedArticles.push(composeArticleByOutlet(ev, primaryOutlet, false, dayOffset++));
      articlesBudget -= 1;
    }
    publishedSet.add(ev.id);

    // For major breaking facts, allow a second outlet with a distinct/divergent editorial angle
    // (preserving complementary coverage even when autonomousMarketEngine already published the primary note).
    if (articlesBudget > 0 && ev.severity >= 4 && !ev.isRumor) {
      const secondaryOutlet = chooseSecondaryDivergentOutlet(primaryOutlet, ev);
      if (secondaryOutlet) {
        generatedArticles.push(composeArticleByOutlet(ev, secondaryOutlet, true, dayOffset++));
        articlesBudget -= 1;
      }
    }
  }

  const combinedEvents = [...newEvents, ...living.events].slice(0, MAX_ACTIVE_EVENTS);
  const nextLiving: LivingUniverseState = {
    version: LIVING_UNIVERSE_VERSION,
    clubStates: living.clubStates,
    events: combinedEvents,
    archivedSeasons: living.archivedSeasons,
    processedEventIds: dedupeCap([...processedSet], MAX_PROCESSED_EVENT_IDS),
    publishedArticleEventIds: dedupeCap([...publishedSet], MAX_PUBLISHED_EVENT_IDS),
    lastProcessedSeason: season,
    lastProcessedRound: completedRound,
    lastRivalryProcessedSeason: living.lastRivalryProcessedSeason ?? season,
    lastRivalryProcessedRound: living.lastRivalryProcessedRound ?? completedRound,
    finalizedSeasons: living.finalizedSeasons,
    clubHistories,
    rivalries: pruneRivalries(rivalries),
  };

  return {
    ...syncedState,
    ...(clubsMutated ? { clubs: nextClubs } : {}),
    ...(nextTown !== syncedState.town ? { town: nextTown } : {}),
    ...(negotiationsToSync !== syncedState.negotiations ? { negotiations: negotiationsToSync } : {}),
    newsFeed:
      generatedArticles.length > 0
        ? prependNewsArticles(syncedState.newsFeed, generatedArticles)
        : syncedState.newsFeed,
    livingUniverse: nextLiving,
  };
}

/**
 * Records season-end confirmed milestones (titles, promotions, relegations),
 * archives the finished season summary cleanly (bounded retention), and adjusts
 * club reputation/objectives proportionally for the new season.
 */
export function finalizeLivingUniverseSeasonRollover(
  state: GameState,
  finishedSeason: number,
  summary: SeasonRolloverSummary,
): GameState {
  const prev = state.livingUniverse;
  if (
    prev &&
    (prev.finalizedSeasons?.includes(finishedSeason) ||
      prev.archivedSeasons?.some((a) => a.season === finishedSeason))
  ) {
    return state;
  }

  const living = ensureLivingState(state);
  const processedSet = new Set(living.processedEventIds);
  const publishedSet = new Set(living.publishedArticleEventIds);
  const nextClubs: Record<string, Club> = { ...state.clubs };
  const leagueById = new Map((state.leagues || []).map((l) => [l.id, l]));
  const seasonEvents: LivingUniverseEvent[] = [];

  const clubHistories = living.clubHistories!;
  const rivalries = living.rivalries!;

  const pushRolloverEvent = (ev: LivingUniverseEvent) => {
    if (processedSet.has(ev.id)) return;
    processedSet.add(ev.id);
    seasonEvents.push(ev);
    recordEventInClubHistory(clubHistories, ev);
  };

  for (const clubId of summary.championClubIds || []) {
    const club = nextClubs[clubId];
    if (!club) continue;
    const cs = living.clubStates[clubId];
    if (cs) {
      cs.fanMood = clamp(cs.fanMood + 12, 10, 100);
      cs.boardConfidence = clamp(cs.boardConfidence + 12, 10, 100);
      cs.coachPressure = clamp(cs.coachPressure - 20, 0, 100);
    }
    pushRolloverEvent({
      id: `lu_title_${clubId}_s${finishedSeason}`,
      season: finishedSeason,
      round: state.totalRounds || 32,
      clubId,
      clubName: club.name,
      leagueId: club.leagueId,
      leagueName: leagueById.get(club.leagueId)?.name || 'Competição',
      kind: 'titulo_conquistado',
      severity: 5,
      isRumor: false,
      verified: true,
      headlineFact: `${club.name} conquista título na Temporada ${finishedSeason}`,
      details: `Campanha coroada com troféu eleva o prestígio e o nível de exigência do ${club.name} para o próximo ciclo.`,
      historicalTag: 'title_won',
      consequences: [
        {
          target: 'humor_torcida',
          delta: 12,
          reason: 'Conquista oficial eleva o entusiasmo da torcida',
        },
        {
          target: 'confianca_diretoria',
          delta: 12,
          reason: 'Título consolida respaldo institucional do projeto',
        },
      ],
    });
  }

  for (const prom of summary.promotedClubIds || []) {
    const club = nextClubs[prom.clubId];
    if (!club) continue;
    const toLeagueName = leagueById.get(prom.toLeagueId)?.name || 'Divisão superior';
    const cs = living.clubStates[prom.clubId];
    if (cs) {
      cs.fanMood = clamp(cs.fanMood + 10, 10, 100);
      cs.boardConfidence = clamp(cs.boardConfidence + 10, 10, 100);
      cs.coachPressure = clamp(cs.coachPressure - 15, 0, 100);
    }
    pushRolloverEvent({
      id: `lu_prom_${prom.clubId}_s${finishedSeason}`,
      season: finishedSeason,
      round: state.totalRounds || 32,
      clubId: prom.clubId,
      clubName: club.name,
      leagueId: prom.toLeagueId,
      leagueName: toLeagueName,
      kind: 'acesso',
      severity: 4,
      isRumor: false,
      verified: true,
      headlineFact: `${club.name} garante acesso para a ${toLeagueName}`,
      details: `Promoção confirmada ao término da Temporada ${finishedSeason} reposiciona o projeto esportivo e comercial do clube.`,
      historicalTag: 'promotion',
      consequences: [
        {
          target: 'reputacao',
          delta: 4,
          reason: 'Acesso de divisão fortalece relevância nacional (aplicado na virada de temporada)',
        },
      ],
    });
  }

  for (const rel of summary.relegatedClubIds || []) {
    const club = nextClubs[rel.clubId];
    if (!club) continue;
    const toLeagueName = leagueById.get(rel.toLeagueId)?.name || 'Divisão inferior';
    const cs = living.clubStates[rel.clubId];
    if (cs) {
      cs.fanMood = clamp(cs.fanMood - 15, 10, 100);
      cs.boardConfidence = clamp(cs.boardConfidence - 14, 10, 100);
      cs.coachPressure = clamp(cs.coachPressure + 18, 0, 100);
    }
    pushRolloverEvent({
      id: `lu_rel_${rel.clubId}_s${finishedSeason}`,
      season: finishedSeason,
      round: state.totalRounds || 32,
      clubId: rel.clubId,
      clubName: club.name,
      leagueId: rel.toLeagueId,
      leagueName: toLeagueName,
      kind: 'rebaixamento',
      severity: 5,
      isRumor: false,
      verified: true,
      headlineFact: `${club.name} é rebaixado para a ${toLeagueName}`,
      details: `Queda de divisão ao fim da Temporada ${finishedSeason} força reestruturação financeira e de elenco.`,
      historicalTag: 'relegation',
      consequences: [
        {
          target: 'reputacao',
          delta: -3,
          reason: 'Rebaixamento reduz peso esportivo e comercial (aplicado na virada de temporada)',
        },
      ],
    });
  }

  // Cool down rivalries that did not meet in finishedSeason without erasing classic/regional floors
  for (const rec of Object.values(rivalries)) {
    if (rec.lastMatchSeason < finishedSeason) {
      const floor = rec.baseLevel === 2 ? 50 : rec.baseLevel === 1 ? 26 : 0;
      rec.intensity = clamp(Math.max(floor, rec.intensity - 6), 0, 100);
      rec.level = rivalryLevelFromIntensity(rec.intensity, rec.baseLevel);
    }
  }
  const prunedRivalries = pruneRivalries(rivalries);

  // Archive finished season summary compactly
  const allFinishedEvents = [...seasonEvents, ...living.events.filter((e) => e.season === finishedSeason)];
  const byKind: Record<string, number> = {};
  for (const ev of allFinishedEvents) {
    byKind[ev.kind] = (byKind[ev.kind] || 0) + 1;
  }
  const topHighlights = allFinishedEvents
    .filter((e) => e.severity >= 4 && !e.isRumor)
    .slice(0, 8)
    .map((e) => e.headlineFact);
  const topRivalryEvent = allFinishedEvents
    .filter((e) => e.kind === 'confronto_rivalidade' && !e.isRumor)
    .sort((a, b) => b.severity - a.severity || a.id.localeCompare(b.id))[0];
  const topRivalryHeadline = topRivalryEvent?.headlineFact;
  const majorClubCrisisHeadline = allFinishedEvents
    .filter((e) => e.kind === 'crise_esportiva' && e.severity >= 4 && !e.isRumor)
    .sort((a, b) => b.severity - a.severity || a.id.localeCompare(b.id))[0]?.headlineFact;
  const coachChangesCount = byKind.demissao_tecnico || 0;

  const existingArchives = living.archivedSeasons.filter((a) => a.season !== finishedSeason);
  const nextArchives: LivingUniverseSeasonArchive[] = [
    {
      season: finishedSeason,
      totalEvents: allFinishedEvents.length,
      byKind,
      topHighlights,
      ...(topRivalryHeadline ? { topRivalryHeadline } : {}),
      coachChangesCount,
    },
    ...existingArchives,
  ].slice(0, MAX_ARCHIVED_SEASONS);

  // Enrich the matching ecosystem SeasonEcosystemChronicle in place (reusing existing structure, no duplicate store)
  let nextEcosystem = state.ecosystem;
  if (nextEcosystem?.history?.seasonChronicles?.length) {
    const idx = nextEcosystem.history.seasonChronicles.findIndex((c) => c.season === finishedSeason);
    if (idx >= 0) {
      const updatedChronicles = [...nextEcosystem.history.seasonChronicles];
      updatedChronicles[idx] = {
        ...updatedChronicles[idx],
        topRivalryHeadline: topRivalryHeadline ?? updatedChronicles[idx].topRivalryHeadline,
        majorClubCrisisHeadline: majorClubCrisisHeadline ?? updatedChronicles[idx].majorClubCrisisHeadline,
        coachChangesCount: coachChangesCount || updatedChronicles[idx].coachChangesCount,
      };
      nextEcosystem = {
        ...nextEcosystem,
        history: {
          ...nextEcosystem.history,
          seasonChronicles: updatedChronicles,
        },
      };
    }
  }

  // Reset per-season streaks & recompute objectives for the new season
  for (const club of Object.values(nextClubs)) {
    const cs = living.clubStates[club.id];
    if (cs) {
      cs.formStreak = 0;
      cs.objective = inferClubObjective(club, leagueById.get(club.leagueId)?.tier ?? 1);
      cs.coachPressure = clamp(cs.coachPressure * 0.65, 10, 80);
    }
  }

  // Publish up to 3 top rollover articles (titles / relegations / promotions)
  const rolloverArticles: NewsArticle[] = [];
  let offset = 0;
  for (const ev of seasonEvents.sort((a, b) => b.severity - a.severity || a.id.localeCompare(b.id)).slice(0, 3)) {
    if (publishedSet.has(ev.id)) continue;
    rolloverArticles.push(composeArticleByOutlet(ev, choosePrimaryOutletForEvent(ev), false, offset++));
    publishedSet.add(ev.id);
  }

  const nextFinalizedSeasons = [
    finishedSeason,
    ...(living.finalizedSeasons || []).filter((s) => s !== finishedSeason),
  ].slice(0, MAX_ARCHIVED_SEASONS);

  return {
    ...state,
    clubs: nextClubs,
    ...(nextEcosystem !== state.ecosystem ? { ecosystem: nextEcosystem } : {}),
    newsFeed:
      rolloverArticles.length > 0
        ? prependNewsArticles(state.newsFeed, rolloverArticles)
        : state.newsFeed,
    livingUniverse: {
      version: LIVING_UNIVERSE_VERSION,
      clubStates: living.clubStates,
      events: [...seasonEvents, ...living.events].slice(0, MAX_ACTIVE_EVENTS),
      archivedSeasons: nextArchives,
      processedEventIds: dedupeCap([...processedSet], MAX_PROCESSED_EVENT_IDS),
      publishedArticleEventIds: dedupeCap([...publishedSet], MAX_PUBLISHED_EVENT_IDS),
      lastProcessedSeason: finishedSeason,
      lastProcessedRound: 0,
      lastRivalryProcessedSeason: living.lastRivalryProcessedSeason,
      lastRivalryProcessedRound: living.lastRivalryProcessedRound,
      finalizedSeasons: nextFinalizedSeasons,
      clubHistories,
      rivalries: prunedRivalries,
    },
  };
}

/**
 * Idempotent migration helper for legacy saves lacking `livingUniverse`.
 * Preserves undefined shape on untouched legacy saves until activated.
 */
export function migrateLivingUniverseState(state: GameState): GameState {
  const existing = state.livingUniverse;
  if (existing === undefined || existing === null) {
    return state;
  }
  const hasValidHistories =
    existing.clubHistories !== undefined &&
    existing.clubHistories !== null &&
    typeof existing.clubHistories === 'object';
  const hasValidRivalries =
    existing.rivalries !== undefined &&
    existing.rivalries !== null &&
    typeof existing.rivalries === 'object';
  if (
    existing.version === LIVING_UNIVERSE_VERSION &&
    existing.clubStates &&
    typeof existing.clubStates === 'object' &&
    Array.isArray(existing.events) &&
    Array.isArray(existing.archivedSeasons) &&
    Array.isArray(existing.processedEventIds) &&
    Array.isArray(existing.publishedArticleEventIds) &&
    hasValidHistories &&
    hasValidRivalries
  ) {
    return state;
  }

  const normalizedClubStates: Record<string, ClubLivingState> = {};
  if (existing.clubStates && typeof existing.clubStates === 'object') {
    for (const [cid, cs] of Object.entries(existing.clubStates)) {
      normalizedClubStates[cid] = { ...cs };
    }
  }
  const normalizedRivalries: Record<string, ClubRivalryRecord> =
    existing.rivalries && typeof existing.rivalries === 'object'
      ? pruneRivalries({ ...existing.rivalries })
      : {};
  const normalizedHistories: Record<string, ClubHistoricalMemory> =
    existing.clubHistories && typeof existing.clubHistories === 'object'
      ? { ...existing.clubHistories }
      : {};
  const normalizedArchives = Array.isArray(existing.archivedSeasons)
    ? existing.archivedSeasons.slice(0, MAX_ARCHIVED_SEASONS)
    : [];
  const normalizedFinalized = Array.isArray(existing.finalizedSeasons)
    ? [...new Set(existing.finalizedSeasons.filter((n) => typeof n === 'number'))].slice(
        0,
        MAX_ARCHIVED_SEASONS,
      )
    : normalizedArchives.map((a) => a.season);

  return {
    ...state,
    livingUniverse: {
      version: LIVING_UNIVERSE_VERSION,
      clubStates: normalizedClubStates,
      events: Array.isArray(existing.events) ? existing.events.slice(0, MAX_ACTIVE_EVENTS) : [],
      archivedSeasons: normalizedArchives,
      processedEventIds: Array.isArray(existing.processedEventIds)
        ? dedupeCap(existing.processedEventIds.filter((x) => typeof x === 'string'), MAX_PROCESSED_EVENT_IDS)
        : [],
      publishedArticleEventIds: Array.isArray(existing.publishedArticleEventIds)
        ? dedupeCap(existing.publishedArticleEventIds.filter((x) => typeof x === 'string'), MAX_PUBLISHED_EVENT_IDS)
        : [],
      lastProcessedSeason:
        typeof existing.lastProcessedSeason === 'number' ? existing.lastProcessedSeason : 0,
      lastProcessedRound:
        typeof existing.lastProcessedRound === 'number' ? existing.lastProcessedRound : 0,
      ...(typeof existing.lastRivalryProcessedSeason === 'number'
        ? { lastRivalryProcessedSeason: existing.lastRivalryProcessedSeason }
        : {}),
      ...(typeof existing.lastRivalryProcessedRound === 'number'
        ? { lastRivalryProcessedRound: existing.lastRivalryProcessedRound }
        : {}),
      finalizedSeasons: normalizedFinalized,
      clubHistories: normalizedHistories,
      rivalries: normalizedRivalries,
    },
  };
}

export {
  composeArticleByOutlet,
  choosePrimaryOutletForEvent,
  chooseSecondaryDivergentOutlet,
  scoreEventEditorialValue,
  OUTLET_VOICES,
};
