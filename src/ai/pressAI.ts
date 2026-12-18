import type {
  BoardStatementType,
  Fixture,
  GameState,
  JournalistMemoryState,
  NewsArticle,
  NewsCategory,
  NewsEditorialKind,
  NewsOutlet,
  PressAISystemState,
  PressInterviewKind,
  PressInterviewQuestion,
  PressInterviewSession,
  PressMemoryCategory,
  PressMemoryEntry,
  PressOutletRelationState,
  PressOutletScope,
  PressPublicStatementRecord,
} from '../types/game';
import { prependNewsArticles } from '../engine/newsEngine';
import {
  applyNewsRepercussionOnCharacters,
  computeContextualEditorialLeads,
  createDefaultInteractionStats,
  deriveJournalistDisposition,
  describeJournalistBehavior,
  enforceSpeculationBoundary,
  getJournalistDispositionLabel,
  recordJournalistInteractionEvent,
  registerPublicStatementWithRepercussion,
  resolveAddressedRepercussionsAfterInterview,
  summarizeObservableInteractionHistory,
} from '../engine/pressRepercussionEngine';
import { isSeniorSquadPlayer } from '../engine/worldPopulationEngine';
import { formatGovernanceContextForPrompt } from '../engine/governanceEngine';
import { formatMoney } from '../utils/format';
import { evaluateAIActionProposals } from './aiActionGateway';
import { requestStructuredAI } from './aiClient';
import { captureAIRequestGuard, type AIRequestStateGuard } from './aiStateGuard';
import { DEFAULT_AI_USAGE_LIMITS } from './aiUsageManager';
import type {
  AIActionProposal,
  AIGenerateRequestPayload,
  AIProviderError,
  AIProviderResult,
} from './types';

export const PRESS_AI_VERSION = 2;

const MAX_ACTIVE_MEMORIES_PER_JOURNALIST = 8;
const MAX_COMPACTED_ARCHIVE_CHARS = 480;
const MAX_PUBLIC_STATEMENTS = 15;
const MAX_COMPLETED_INTERVIEWS = 10;
export const MAX_AI_ARTICLES_PER_ROUND = 4;
const PRESS_ARTICLE_COOLDOWN_MS = 1_500;
const PRESS_INTERVIEW_COOLDOWN_MS = 1_500;
const PRESS_CACHE_TTL_MS = 5 * 60_000;
const MAX_PRESS_CACHE_ENTRIES = 50;

export interface PressOutletProfile {
  outlet: NewsOutlet;
  scope: PressOutletScope;
  scopeLabel: string;
  credibility: number; // 1..100
  editorialProfile: string;
  coverageTendency: string;
  specialization: string;
  defaultRelation: number; // 10..95
  primaryCategory: NewsCategory;
  leadJournalistId: string;
}

export interface PressJournalistProfile {
  id: string;
  name: string;
  outlet: NewsOutlet;
  roleTitle: string;
  personalityLabel: string;
  personalityDescription: string;
  writingStyle: string;
  specialty: string;
  credibility: number; // 1..100
  rigorLevel: 'alto' | 'medio-alto' | 'medio';
  rigorDescription: string;
  editorialApproach: string;
  defaultRelation: number;
}

export interface VerifiablePressEvent {
  id: string;
  kind:
    | 'partida_recente'
    | 'sequencia'
    | 'proximo_jogo'
    | 'mercado'
    | 'lesao'
    | 'financas'
    | 'declaracao'
    | 'comissao'
    | 'elenco'
    | 'titulo';
  category: NewsCategory;
  title: string;
  facts: string;
  round: number;
  relatedPlayerId?: string;
}

export interface VerifiablePressContext {
  season: number;
  round: number;
  clubSummary: string;
  events: VerifiablePressEvent[];
  missingDataNotes: string[];
  recentPublicStatements: PressPublicStatementRecord[];
}

export const PRESS_OUTLETS: Record<NewsOutlet, PressOutletProfile> = {
  'Gazeta do Gramado': {
    outlet: 'Gazeta do Gramado',
    scope: 'nacional',
    scopeLabel: 'Nacional',
    credibility: 89,
    editorialProfile: 'Jornalismo tático e analítico de profundidade',
    coverageTendency:
      'Prioriza desempenho em campo, modelos de jogo, números verificáveis e coerência coletiva; evita histeria após resultados isolados.',
    specialization: 'Tática, desempenho esportivo e leitura de campo',
    defaultRelation: 62,
    primaryCategory: 'desempenho',
    leadJournalistId: 'journ_gazeta',
  },
  'Diário da Bola BR': {
    outlet: 'Diário da Bola BR',
    scope: 'nacional',
    scopeLabel: 'Nacional',
    credibility: 86,
    editorialProfile: 'Jornalismo institucional e investigativo de bastidores',
    coverageTendency:
      'Acompanha gestão, finanças, decisões de diretoria e coerência entre discursos públicos e atos concretos do clube.',
    specialization: 'Bastidores, diretoria, governança e responsabilidade financeira',
    defaultRelation: 58,
    primaryCategory: 'diretoria',
    leadJournalistId: 'journ_diario',
  },
  'Portal Mercado FC': {
    outlet: 'Portal Mercado FC',
    scope: 'nacional',
    scopeLabel: 'Nacional',
    credibility: 74,
    editorialProfile: 'Cobertura ágil de mercado, contratos e movimentações de janela',
    coverageTendency:
      'Explora carências de elenco, valorização de atletas, contratos curtos e tendências de janela, separando negócios oficiais de especulação.',
    specialization: 'Mercado de transferências, empréstimos, contratos e empresários',
    defaultRelation: 60,
    primaryCategory: 'mercado',
    leadJournalistId: 'journ_mercado',
  },
  'Folha Regional': {
    outlet: 'Folha Regional',
    scope: 'regional',
    scopeLabel: 'Regional / Local',
    credibility: 82,
    editorialProfile: 'Imprensa local conectada à cidade, arquibancada e categorias de base',
    coverageTendency:
      'Dá voz ao clima da cidade, ao sentimento do torcedor no estádio e ao aproveitamento de jovens formados no clube.',
    specialization: 'Cidade, torcida local, estádio e categorias de base',
    defaultRelation: 68,
    primaryCategory: 'diretoria',
    leadJournalistId: 'journ_folha',
  },
  'Arena 360': {
    outlet: 'Arena 360',
    scope: 'nacional',
    scopeLabel: 'Nacional',
    credibility: 78,
    editorialProfile: 'Cobertura opinativa, debates de campeonato e pressão competitiva',
    coverageTendency:
      'Foca na tabela, peso de jogos grandes, cobrança por resultados e repercussão imediata no ambiente do futebol brasileiro.',
    specialization: 'Debates de campeonato, pressão por resultados e repercussão',
    defaultRelation: 55,
    primaryCategory: 'desempenho',
    leadJournalistId: 'journ_arena',
  },
};

export const ALL_PRESS_OUTLETS: NewsOutlet[] = [
  'Gazeta do Gramado',
  'Diário da Bola BR',
  'Portal Mercado FC',
  'Folha Regional',
  'Arena 360',
];

export const PRESS_JOURNALISTS: Record<string, PressJournalistProfile> = {
  journ_gazeta: {
    id: 'journ_gazeta',
    name: 'Henrique Bastos',
    outlet: 'Gazeta do Gramado',
    roleTitle: 'Analista Tático & Colunista',
    personalityLabel: 'Metódico e analítico',
    personalityDescription:
      'Sério, observador e refratário a exageros. Reconhece evolução tática mesmo em tropeços e aponta vulnerabilidades mesmo após vitórias.',
    writingStyle:
      'Texto limpo, objetivo e embasado em fatos reais de campo, posicionamento, produção ofensiva e consistência coletiva.',
    specialty: 'Sistemas táticos, desempenho coletivo e leitura de jogo',
    credibility: 89,
    rigorLevel: 'alto',
    rigorDescription: 'Alto rigor: só trata como fato o que ocorreu em campo ou em estatística oficial.',
    editorialApproach:
      'Faz perguntas precisas sobre escolhas táticas, equilíbrio entre setores e resposta da equipe.',
    defaultRelation: 62,
  },
  journ_diario: {
    id: 'journ_diario',
    name: 'Patrícia Nogueira',
    outlet: 'Diário da Bola BR',
    roleTitle: 'Repórter de Bastidores & Gestão',
    personalityLabel: 'Incisiva e institucional',
    personalityDescription:
      'Pragmática, atenta a detalhes e com boa memória para declarações passadas. Respeita transparência administrativa, mas cobra quando o discurso contradiz os números.',
    writingStyle:
      'Prosa direta, firme e jornalística, cruzando declarações da diretoria com finanças, contratos e decisões recentes.',
    specialty: 'Gestão esportiva, finanças, bastidores e declarações oficiais',
    credibility: 86,
    rigorLevel: 'alto',
    rigorDescription: 'Alto rigor documental: confronta promessas anteriores com o cenário real do clube.',
    editorialApproach:
      'Questiona planejamento financeiro, confiança na comissão técnica e coerência de promessas públicas.',
    defaultRelation: 58,
  },
  journ_mercado: {
    id: 'journ_mercado',
    name: 'Rodrigo Vasconcelos',
    outlet: 'Portal Mercado FC',
    roleTitle: 'Setorista de Mercado & Contratos',
    personalityLabel: 'Estrategista de janela',
    personalityDescription:
      'Curioso, dinâmico e atento ao ciclo de contratos e orçamento de compras. Não inventa propostas fechadas, mas lê lacunas de elenco com faro de mercado.',
    writingStyle:
      'Ágil, informativo e focado em cenários de mercado, separando explicitamente movimentação oficial de leitura especulativa.',
    specialty: 'Transferências, renovações, empréstimos e avaliação de elenco',
    credibility: 74,
    rigorLevel: 'medio',
    rigorDescription: 'Rigor moderado: explora cenários e especulações apenas quando claramente rotulados.',
    editorialApproach:
      'Pergunta sobre prioridades de reforços, renovações de contratos curtos e gestão da folha salarial.',
    defaultRelation: 60,
  },
  journ_folha: {
    id: 'journ_folha',
    name: 'Márcia Azevedo',
    outlet: 'Folha Regional',
    roleTitle: 'Cronista Local & Base',
    personalityLabel: 'Próxima da cidade, mas independente',
    personalityDescription:
      'Valoriza a identidade do clube com a cidade, a arquibancada e os garotos da base. Acolhe avanços comunitários, mas critica distanciamento da diretoria.',
    writingStyle:
      'Narrativo, humano e enraizado na realidade local, dando atenção ao torcedor e ao processo de formação.',
    specialty: 'Arquibancada, cidade, estádio e categorias de base',
    credibility: 82,
    rigorLevel: 'medio-alto',
    rigorDescription: 'Rigor consistente com o clima real da cidade e os nomes reais do elenco e da base.',
    editorialApproach:
      'Traz a voz da arquibancada, pergunta sobre espaço para jovens e impacto das decisões na cidade.',
    defaultRelation: 68,
  },
  journ_arena: {
    id: 'journ_arena',
    name: 'Eduardo Salles',
    outlet: 'Arena 360',
    roleTitle: 'Comentarista & Debatedor',
    personalityLabel: 'Contundente e provocador na medida',
    personalityDescription:
      'Não é inimigo gratuito do clube, mas mede tudo pelo sarrafo da competitividade e da ambição. Elogia coragem em jogos grandes e cobra firmeza em sequências ruins.',
    writingStyle:
      'Opinativo, direto e ritmado, típico de colunas de repercussão nacional e debates pós-rodada.',
    specialty: 'Pressão competitiva, briga na tabela e protagonismo em decisões',
    credibility: 78,
    rigorLevel: 'medio',
    rigorDescription: 'Rigor editorial: opina forte sobre resultados reais, sem jamais inventar placares ou lesões.',
    editorialApproach:
      'Testa a convicção do dirigente/treinador sob pressão e confronta expectativas da temporada.',
    defaultRelation: 55,
  },
};

export const ALL_PRESS_JOURNALISTS: PressJournalistProfile[] = [
  PRESS_JOURNALISTS.journ_gazeta,
  PRESS_JOURNALISTS.journ_diario,
  PRESS_JOURNALISTS.journ_mercado,
  PRESS_JOURNALISTS.journ_folha,
  PRESS_JOURNALISTS.journ_arena,
];

export function getPressOutletProfile(outlet: NewsOutlet): PressOutletProfile {
  return PRESS_OUTLETS[outlet];
}

export function getPressJournalistProfile(journalistId: string): PressJournalistProfile {
  return PRESS_JOURNALISTS[journalistId] || PRESS_JOURNALISTS.journ_gazeta;
}

export function getLeadJournalistForOutlet(outlet: NewsOutlet): PressJournalistProfile {
  return getPressJournalistProfile(PRESS_OUTLETS[outlet].leadJournalistId);
}

export function getPressRelationLabel(score: number): string {
  if (score >= 76) return 'Respeito institucional';
  if (score >= 60) return 'Profissional equilibrada';
  if (score >= 45) return 'Cobrança atenta';
  if (score >= 30) return 'Relação desgastada';
  return 'Tensão aberta';
}

export function getEditorialKindLabel(kind?: NewsEditorialKind): string {
  switch (kind) {
    case 'noticia':
      return 'Reportagem';
    case 'analise':
      return 'Análise';
    case 'opiniao':
      return 'Opinião';
    case 'especulacao':
      return 'Especulação';
    case 'entrevista':
      return 'Entrevista Exclusiva';
    case 'coletiva':
      return 'Coletiva de Imprensa';
    default:
      return 'Notícia';
  }
}

export function getInterviewKindLabel(kind: PressInterviewKind): string {
  switch (kind) {
    case 'pre_jogo':
      return 'Pré-Jogo';
    case 'pos_jogo':
      return 'Pós-Jogo';
    case 'coletiva':
      return 'Coletiva de Imprensa';
    case 'individual':
      return 'Entrevista Exclusiva';
  }
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function makeDayLabel(season: number, round: number): string {
  const weekdays = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  return `T${season} · Sem. ${round} · ${weekdays[(round * 2) % weekdays.length]}`;
}

function getUserRankAndStanding(state: GameState) {
  const club = state.clubs[state.userClubId];
  const leagueStandings = state.standings[club.leagueId] || {};
  const sorted = Object.values(leagueStandings).sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.won !== a.won) return b.won - a.won;
    return b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst);
  });
  const rankIdx = sorted.findIndex((s) => s.clubId === club.id);
  const standing = leagueStandings[club.id] || null;
  return {
    rank: rankIdx >= 0 ? rankIdx + 1 : null,
    totalClubs: sorted.length,
    standing,
  };
}

export function computePublicPressureIndex(state: GameState): number {
  const club = state.clubs[state.userClubId];
  if (!club) return 45;
  const { rank, totalClubs, standing } = getUserRankAndStanding(state);
  const fanApproval = state.town.npcs.find((n) => n.id === 'npc_fans')?.approval ?? 70;
  const coachTrust = state.owner.coach.trust ?? 76;

  let pressure = 42;
  if (standing && standing.played > 0) {
    const recent = standing.form.slice(-5);
    const losses = recent.filter((r) => r === 'D').length;
    const wins = recent.filter((r) => r === 'V').length;
    pressure += losses * 8 - wins * 4;
    if (rank !== null && totalClubs > 0) {
      const relativeRank = rank / totalClubs;
      if (relativeRank >= 0.72) pressure += 16;
      else if (relativeRank <= 0.25) pressure -= 6;
    }
  }
  if (fanApproval < 55) pressure += Math.round((55 - fanApproval) * 0.45);
  if (coachTrust < 55) pressure += Math.round((55 - coachTrust) * 0.35);
  if (club.balance < 0) pressure += 12;

  return clamp(pressure, 12, 95);
}

export function summarizeAndCompactJournalistMemory(
  mem: JournalistMemoryState,
): JournalistMemoryState {
  if (mem.memories.length <= MAX_ACTIVE_MEMORIES_PER_JOURNALIST) {
    return mem;
  }

  // Keep most recent & highest-importance items; compact oldest lower-priority entries
  const indexed = mem.memories.map((entry, idx) => ({ entry, idx }));
  const sortedForRetention = [...indexed].sort((a, b) => {
    const scoreA = a.entry.season * 100 + a.entry.round + a.entry.importance * 2;
    const scoreB = b.entry.season * 100 + b.entry.round + b.entry.importance * 2;
    return scoreB - scoreA;
  });

  const keepSet = new Set(
    sortedForRetention.slice(0, MAX_ACTIVE_MEMORIES_PER_JOURNALIST).map((x) => x.entry.id),
  );
  const retained: PressMemoryEntry[] = [];
  const evicted: PressMemoryEntry[] = [];

  for (const entry of mem.memories) {
    if (keepSet.has(entry.id)) retained.push(entry);
    else evicted.push(entry);
  }

  const snippets = evicted.map(
    (e) => `T${e.season}R${e.round}: ${e.summary.replace(/\.+$/, '')}`,
  );
  const combinedArchive = [mem.compactedArchiveSummary, ...snippets]
    .filter((s) => s && s.trim().length > 0)
    .join(' | ');

  const trimmedArchive =
    combinedArchive.length > MAX_COMPACTED_ARCHIVE_CHARS
      ? combinedArchive.slice(combinedArchive.length - MAX_COMPACTED_ARCHIVE_CHARS).replace(/^[^|]*\|\s*/, '')
      : combinedArchive;

  return {
    ...mem,
    memories: retained,
    compactedArchiveSummary: trimmedArchive,
    totalCompactedCount: mem.totalCompactedCount + evicted.length,
  };
}

export function createInitialPressAIState(state: GameState): PressAISystemState {
  const outletRelations = {} as Record<NewsOutlet, PressOutletRelationState>;
  for (const outlet of ALL_PRESS_OUTLETS) {
    const profile = PRESS_OUTLETS[outlet];
    const existingCount = (state.newsFeed || []).filter((a) => a.outlet === outlet).length;
    outletRelations[outlet] = {
      outlet,
      relationshipScore: profile.defaultRelation,
      articlesPublished: existingCount,
      lastInteractionSeason: state.season,
      lastInteractionRound: state.currentRound,
      credibilityAdjustment: 0,
      editorialCorrectionsCount: 0,
    };
  }

  const journalistMemories: Record<string, JournalistMemoryState> = {};
  for (const j of ALL_PRESS_JOURNALISTS) {
    const stats = createDefaultInteractionStats();
    const disposition = deriveJournalistDisposition(j.defaultRelation, stats);
    const baseMem: JournalistMemoryState = {
      journalistId: j.id,
      journalistName: j.name,
      outlet: j.outlet,
      relationshipScore: j.defaultRelation,
      memories: [],
      compactedArchiveSummary: '',
      totalCompactedCount: 0,
      lastInteractionSeason: state.season,
      lastInteractionRound: state.currentRound,
      interviewDisposition: disposition,
      trackedBeats: j.specialty.split(',').map((s) => s.trim()).filter(Boolean),
      interactionStats: stats,
    };
    baseMem.recentBehaviorNote = describeJournalistBehavior(baseMem);
    journalistMemories[j.id] = baseMem;
  }

  const provisional: PressAISystemState = {
    version: PRESS_AI_VERSION,
    outletRelations,
    journalistMemories,
    publicStatements: [],
    activeInterview: null,
    completedInterviews: [],
    publicPressureIndex: computePublicPressureIndex(state),
    pendingRepercussions: [],
    editorialLeads: [],
    correctionHistory: [],
    characterReactions: [],
    processedRepercussionKeys: [],
  };

  provisional.editorialLeads = computeContextualEditorialLeads({
    ...state,
    pressAI: provisional,
  });

  return provisional;
}

export function migratePressAIState(state: GameState): GameState {
  const existing = state.pressAI;
  const baseline = createInitialPressAIState(state);
  if (!existing) {
    return {
      ...state,
      pressAI: baseline,
    };
  }

  const mergedOutlets = { ...baseline.outletRelations };
  for (const outlet of ALL_PRESS_OUTLETS) {
    if (existing.outletRelations?.[outlet]) {
      mergedOutlets[outlet] = {
        ...mergedOutlets[outlet],
        ...existing.outletRelations[outlet],
        outlet,
        relationshipScore: clamp(
          existing.outletRelations[outlet].relationshipScore ??
            PRESS_OUTLETS[outlet].defaultRelation,
          10,
          95,
        ),
        credibilityAdjustment: clamp(
          existing.outletRelations[outlet].credibilityAdjustment ?? 0,
          -15,
          10,
        ),
        editorialCorrectionsCount:
          existing.outletRelations[outlet].editorialCorrectionsCount ?? 0,
      };
    }
  }

  const mergedJournalists: Record<string, JournalistMemoryState> = {
    ...baseline.journalistMemories,
  };
  for (const j of ALL_PRESS_JOURNALISTS) {
    const prev = existing.journalistMemories?.[j.id];
    if (prev) {
      const mergedStats = {
        ...createDefaultInteractionStats(),
        ...(prev.interactionStats || {}),
      };
      const score = clamp(prev.relationshipScore ?? j.defaultRelation, 10, 95);
      const disposition =
        prev.interviewDisposition || deriveJournalistDisposition(score, mergedStats);
      const mergedMem: JournalistMemoryState = summarizeAndCompactJournalistMemory({
        ...mergedJournalists[j.id],
        ...prev,
        journalistId: j.id,
        journalistName: j.name,
        outlet: j.outlet,
        relationshipScore: score,
        memories: Array.isArray(prev.memories) ? prev.memories : [],
        compactedArchiveSummary: prev.compactedArchiveSummary || '',
        totalCompactedCount: prev.totalCompactedCount || 0,
        interactionStats: mergedStats,
        interviewDisposition: disposition,
        trackedBeats:
          Array.isArray(prev.trackedBeats) && prev.trackedBeats.length > 0
            ? prev.trackedBeats
            : mergedJournalists[j.id].trackedBeats,
      });
      mergedMem.recentBehaviorNote =
        prev.recentBehaviorNote || describeJournalistBehavior(mergedMem);
      mergedJournalists[j.id] = mergedMem;
    }
  }

  const nextPressAI: PressAISystemState = {
    version: PRESS_AI_VERSION,
    outletRelations: mergedOutlets,
    journalistMemories: mergedJournalists,
    publicStatements: Array.isArray(existing.publicStatements)
      ? existing.publicStatements.slice(0, MAX_PUBLIC_STATEMENTS)
      : [],
    activeInterview: existing.activeInterview || null,
    completedInterviews: Array.isArray(existing.completedInterviews)
      ? existing.completedInterviews.slice(0, MAX_COMPLETED_INTERVIEWS)
      : [],
    publicPressureIndex:
      typeof existing.publicPressureIndex === 'number'
        ? clamp(existing.publicPressureIndex, 10, 95)
        : baseline.publicPressureIndex,
    lastRepercussionSeason: existing.lastRepercussionSeason,
    lastRepercussionRound: existing.lastRepercussionRound,
    articlesGeneratedThisRound: existing.articlesGeneratedThisRound,
    pendingRepercussions: Array.isArray(existing.pendingRepercussions)
      ? existing.pendingRepercussions.slice(0, 12)
      : [],
    editorialLeads:
      Array.isArray(existing.editorialLeads) && existing.editorialLeads.length > 0
        ? existing.editorialLeads.slice(0, 5)
        : baseline.editorialLeads,
    correctionHistory: Array.isArray(existing.correctionHistory)
      ? existing.correctionHistory.slice(0, 15)
      : [],
    characterReactions: Array.isArray(existing.characterReactions)
      ? existing.characterReactions.slice(0, 15)
      : [],
    processedRepercussionKeys: Array.isArray(existing.processedRepercussionKeys)
      ? existing.processedRepercussionKeys.slice(0, 120)
      : [],
    lastEditorialCycleSeason: existing.lastEditorialCycleSeason,
    lastEditorialCycleRound: existing.lastEditorialCycleRound,
  };

  return {
    ...state,
    pressAI: nextPressAI,
  };
}

/**
 * Hooks existing official board statements (`publishBoardStatement`) into persistent press memory
 * and Etapa 5 structured promise/contradiction/repercussion tracking.
 */
export function recordOfficialBoardStatementInPressMemory(
  state: GameState,
  statementType: BoardStatementType,
): GameState {
  const migrated = migratePressAIState(state);
  const club = migrated.clubs[migrated.userClubId];

  const metaByType: Record<
    BoardStatementType,
    {
      topic: string;
      summary: string;
      isPromise: boolean;
      promiseCategory: 'respaldo_tecnico' | 'reforco_elenco' | 'geral';
      deadlineRounds: number;
      journalists: string[];
      outlet: NewsOutlet;
      sentiment: 'positivo' | 'neutro' | 'negativo';
      pressureDelta: number;
    }
  > = {
    back_squad: {
      topic: 'Respaldo ao técnico e elenco',
      summary: `Em nota oficial, ${migrated.owner.name} declarou respaldo total ao técnico ${migrated.owner.coach.name} e descartou instabilidade no elenco do ${club.shortName}.`,
      isPromise: true,
      promiseCategory: 'respaldo_tecnico',
      deadlineRounds: 6,
      journalists: ['journ_diario', 'journ_arena', 'journ_gazeta'],
      outlet: 'Diário da Bola BR',
      sentiment: 'positivo',
      pressureDelta: -2,
    },
    rally_fans: {
      topic: 'Mobilização da torcida',
      summary: `A diretoria convocou oficialmente a torcida de ${migrated.town.cityName} para lotar o ${club.stadiumName}.`,
      isPromise: false,
      promiseCategory: 'geral',
      deadlineRounds: 4,
      journalists: ['journ_folha', 'journ_arena'],
      outlet: 'Folha Regional',
      sentiment: 'positivo',
      pressureDelta: -2,
    },
    market_ambition: {
      topic: 'Ambição na janela de mercado',
      summary: `${migrated.owner.name} prometeu postura firme do ${club.shortName} no mercado em busca de reforços pontuais.`,
      isPromise: true,
      promiseCategory: 'reforco_elenco',
      deadlineRounds: 4,
      journalists: ['journ_mercado', 'journ_diario'],
      outlet: 'Portal Mercado FC',
      sentiment: 'positivo',
      pressureDelta: 2,
    },
    demand_response: {
      topic: 'Cobrança pública ao elenco',
      summary: `${migrated.owner.name} subiu o tom em pronunciamento oficial cobrando entrega imediata e reação em campo.`,
      isPromise: false,
      promiseCategory: 'geral',
      deadlineRounds: 3,
      journalists: ['journ_diario', 'journ_arena', 'journ_gazeta'],
      outlet: 'Arena 360',
      sentiment: 'negativo',
      pressureDelta: 4,
    },
  };

  const info = metaByType[statementType];

  // Register structured statement/promise with automatic contradiction detection
  const registered = registerPublicStatementWithRepercussion(migrated, {
    source: 'nota_oficial',
    speaker: migrated.owner.name,
    topic: info.topic,
    statementSummary: info.summary,
    isPromise: info.isPromise,
    promiseCategory: info.promiseCategory,
    deadlineRoundsFromNow: info.deadlineRounds,
    outlet: info.outlet,
    journalistName: getLeadJournalistForOutlet(info.outlet).name,
  });

  let workingState = registered.state;

  // Update each covering journalist's observable interaction history & memory
  for (const jId of info.journalists) {
    workingState = recordJournalistInteractionEvent(
      workingState,
      jId,
      'official_statement',
      info.summary,
    );
  }

  // Trigger character reaction if an official board article was just added to newsFeed
  const latestBoardArticle = (workingState.newsFeed || []).find(
    (a) =>
      a.season === workingState.season &&
      a.round === workingState.currentRound &&
      a.relatedClubId === workingState.userClubId,
  );
  if (latestBoardArticle) {
    workingState = applyNewsRepercussionOnCharacters(workingState, latestBoardArticle).state;
  }

  return {
    ...workingState,
    pressAI: {
      ...workingState.pressAI!,
      publicPressureIndex: clamp(
        workingState.pressAI!.publicPressureIndex + info.pressureDelta,
        10,
        95,
      ),
    },
  };
}

function describeFixtureForPress(state: GameState, fixture: Fixture, clubId: string): string {
  const club = state.clubs[clubId];
  const isHome = fixture.homeClubId === clubId;
  const opp = state.clubs[isHome ? fixture.awayClubId : fixture.homeClubId];
  const myGoals = (isHome ? fixture.homeGoals : fixture.awayGoals) ?? 0;
  const oppGoals = (isHome ? fixture.awayGoals : fixture.homeGoals) ?? 0;
  const venue = isHome ? `em casa (${club.stadiumName})` : `fora de casa`;
  const outcome =
    myGoals > oppGoals ? 'Vitória' : myGoals < oppGoals ? 'Derrota' : 'Empate';

  const stats = fixture.report?.teamStats[isHome ? 'home' : 'away'];
  const statsSnippet = stats
    ? ` | posse ${stats.possessionPct}%, ${stats.shots} finalizações, xG ${stats.xg.toFixed(2)}`
    : ` | xG ${(isHome ? fixture.homeXg : fixture.awayXg).toFixed(2)}`;

  const scorers = (fixture.events || [])
    .filter((e) => e.type === 'goal' && e.team === (isHome ? 'home' : 'away'))
    .map((e) => e.playerName)
    .filter(Boolean);
  const scorerText =
    scorers.length > 0 ? ` | gols: ${Array.from(new Set(scorers)).join(', ')}` : '';

  const mvpId = fixture.report?.highlights.mvpPlayerId;
  const mvp = mvpId ? fixture.report?.players[mvpId] : undefined;
  const mvpText = mvp ? ` | destaque: ${mvp.playerName} (nota ${mvp.rating.toFixed(1)})` : '';

  return `${outcome} do ${club.shortName} por ${myGoals}x${oppGoals} contra ${opp?.name || 'adversário'} ${venue} (${fixture.competitionName || 'Liga'}, Rodada ${fixture.round})${statsSnippet}${scorerText}${mvpText}.`;
}

/**
 * Extracts strictly verifiable real events from GameState and explicitly lists missing facts
 * so Gemini NEVER hallucinates scores, transfers, injuries, trophies, or conflicts.
 */
export function extractVerifiableClubEvents(state: GameState): VerifiablePressContext {
  const migrated = migratePressAIState(state);
  const club = migrated.clubs[migrated.userClubId];
  const league = migrated.leagues.find((l) => l.id === club.leagueId);
  const { rank, totalClubs, standing } = getUserRankAndStanding(migrated);
  const squad = Object.values(migrated.players)
    .filter((p) => p.clubId === club.id && isSeniorSquadPlayer(p))
    .sort((a, b) => b.overall - a.overall);
  const weeklyWageBill = squad.reduce((acc, p) => acc + (p.wage || 0), 0);
  const fanApproval =
    migrated.town.npcs.find((n) => n.id === 'npc_fans')?.approval ?? 70;
  const coachTrust = migrated.owner.coach.trust ?? 76;

  const events: VerifiablePressEvent[] = [];
  const missingDataNotes: string[] = [];

  // 1. Last played user match
  const playedUserFixtures = migrated.fixtures
    .filter((f) => f.played && (f.homeClubId === club.id || f.awayClubId === club.id))
    .sort((a, b) => b.round - a.round);
  const lastFixture = playedUserFixtures[0] || null;
  if (lastFixture) {
    const isHome = lastFixture.homeClubId === club.id;
    const opp = migrated.clubs[isHome ? lastFixture.awayClubId : lastFixture.homeClubId];
    const myGoals = (isHome ? lastFixture.homeGoals : lastFixture.awayGoals) ?? 0;
    const oppGoals = (isHome ? lastFixture.awayGoals : lastFixture.homeGoals) ?? 0;
    events.push({
      id: `evt_match_r${lastFixture.round}`,
      kind: 'partida_recente',
      category: 'desempenho',
      title: `Último jogo: ${club.shortName} ${myGoals}x${oppGoals} ${opp?.shortName || 'Adversário'} (R${lastFixture.round})`,
      facts: describeFixtureForPress(migrated, lastFixture, club.id),
      round: lastFixture.round,
      relatedPlayerId: lastFixture.report?.highlights.mvpPlayerId,
    });
  } else {
    missingDataNotes.push(
      'Nenhuma partida oficial foi disputada ainda nesta temporada — NÃO invente placares, gols ou jogos passados.',
    );
  }

  // 2. Real form streak (only when >= 2 played games)
  if (standing && standing.played >= 2 && standing.form.length >= 2) {
    const recentForm = standing.form.slice(-5);
    const tail = recentForm[recentForm.length - 1];
    let streakLen = 0;
    for (let i = recentForm.length - 1; i >= 0; i--) {
      if (recentForm[i] === tail) streakLen++;
      else break;
    }
    const streakLabel =
      tail === 'V'
        ? `${streakLen} vitória(s) seguida(s)`
        : tail === 'D'
          ? `${streakLen} derrota(s) seguida(s)`
          : `${streakLen} empate(s) seguido(s)`;
    const gd = standing.goalsFor - standing.goalsAgainst;
    events.push({
      id: `evt_form_r${migrated.currentRound}`,
      kind: 'sequencia',
      category: 'desempenho',
      title: `Momento na tabela: ${rank || '?'}º lugar (${standing.points} pts · ${streakLabel})`,
      facts: `${club.name} soma ${standing.points} pontos em ${standing.played} jogos (${standing.won}V ${standing.drawn}E ${standing.lost}D, SG ${gd >= 0 ? '+' : ''}${gd}), ocupando ${rank || '?'}º de ${totalClubs} na ${league?.name || 'liga'}. Forma recente: ${recentForm.join('-')}.`,
      round: migrated.currentRound,
    });
  }

  // 3. Upcoming match
  const nextFixture = migrated.fixtures
    .filter((f) => !f.played && (f.homeClubId === club.id || f.awayClubId === club.id))
    .sort((a, b) => a.round - b.round)[0];
  if (nextFixture) {
    const isHome = nextFixture.homeClubId === club.id;
    const opp = migrated.clubs[isHome ? nextFixture.awayClubId : nextFixture.homeClubId];
    const oppStanding = opp ? migrated.standings[opp.leagueId]?.[opp.id] : null;
    events.push({
      id: `evt_next_r${nextFixture.round}`,
      kind: 'proximo_jogo',
      category: 'desempenho',
      title: `Próximo compromisso: ${club.shortName} x ${opp?.shortName || 'Adversário'} (R${nextFixture.round})`,
      facts: `Na Rodada ${nextFixture.round} da ${nextFixture.competitionName || league?.name || 'competição'}, ${club.name} enfrenta ${opp?.name || 'adversário'} ${isHome ? `no ${club.stadiumName}` : 'fora de casa'}.${oppStanding ? ` O rival soma ${oppStanding.points} pts (${oppStanding.won}V ${oppStanding.drawn}E ${oppStanding.lost}D).` : ''}`,
      round: nextFixture.round,
    });
  }

  // 4. Real recent user transfers / loans
  const recentMoves = (migrated.autonomousMarket?.moves || [])
    .filter((m) => m.fromClubId === club.id || m.toClubId === club.id)
    .slice(0, 3);
  if (recentMoves.length > 0) {
    const topMove = recentMoves[0];
    events.push({
      id: `evt_move_${topMove.id}`,
      kind: 'mercado',
      category: 'mercado',
      title: `Movimentação oficial: ${topMove.playerName} (${topMove.kind})`,
      facts: `${topMove.playerName} (${topMove.playerPosition}, ${topMove.playerAge}a): ${topMove.kind} de ${topMove.fromClubName} para ${topMove.toClubName} na T${topMove.season}R${topMove.round}${topMove.agreedFee > 0 ? ` por ${formatMoney(topMove.agreedFee)}` : ''}. Motivo: ${topMove.rationale}.`,
      round: topMove.round,
      relatedPlayerId: topMove.playerId,
    });
  } else {
    const shortContractPlayers = squad
      .filter((p) => p.contractYears <= 1)
      .slice(0, 3)
      .map((p) => `${p.name} (${p.position}, ${p.contractYears}a)`);
    events.push({
      id: `evt_market_budget_r${migrated.currentRound}`,
      kind: 'mercado',
      category: 'mercado',
      title: `Cenário de mercado e orçamento (${formatMoney(club.transferBudget)})`,
      facts: `Orçamento de transferências disponível: ${formatMoney(club.transferBudget)}. Diretor de futebol: ${migrated.owner.sportingDirector.name}.${shortContractPlayers.length > 0 ? ` Atletas em último ano de contrato: ${shortContractPlayers.join(', ')}.` : ' Nenhuma transferência concluída pelo clube nesta janela até o momento.'}`,
      round: migrated.currentRound,
    });
    missingDataNotes.push(
      'Nenhuma contratação ou venda recente foi concluída pelo clube — NÃO invente transferências fechadas nem propostas fictícias.',
    );
  }

  // 5. Real injuries
  const injuredPlayers = squad.filter(
    (p) => (p.youthDevelopment?.injuryRoundsRemaining ?? 0) > 0,
  );
  if (injuredPlayers.length > 0) {
    const primary = injuredPlayers[0];
    events.push({
      id: `evt_injury_${primary.id}_r${migrated.currentRound}`,
      kind: 'lesao',
      category: 'desempenho',
      title: `Departamento médico: ${primary.name} (${primary.youthDevelopment?.injuryRoundsRemaining} sem.)`,
      facts: `Atletas no departamento médico: ${injuredPlayers
        .slice(0, 3)
        .map(
          (p) =>
            `${p.name} (${p.position}, ${p.youthDevelopment?.injuryDescription || 'lesão'}, ${p.youthDevelopment?.injuryRoundsRemaining} sem.)`,
        )
        .join('; ')}.`,
      round: migrated.currentRound,
      relatedPlayerId: primary.id,
    });
  } else {
    missingDataNotes.push(
      'Nenhum jogador está lesionado no departamento médico — NÃO invente lesões ou desfalques médicos.',
    );
  }

  // 6. Real finances
  const financialTone =
    club.balance < 0
      ? 'caixa negativo e sob forte alerta financeiro'
      : club.balance < weeklyWageBill * 8
        ? 'margem de caixa apertada frente à folha'
        : 'saúde financeira equilibrada';
  events.push({
    id: `evt_finances_r${migrated.currentRound}`,
    kind: 'financas',
    category: 'diretoria',
    title: `Balanço financeiro: caixa em ${formatMoney(club.balance)}`,
    facts: `Caixa atual do ${club.shortName}: ${formatMoney(club.balance)} (${financialTone}); verba de compras: ${formatMoney(club.transferBudget)}; folha semanal do elenco: ${formatMoney(weeklyWageBill)} para ${squad.length} atletas profissionais.`,
    round: migrated.currentRound,
  });

  // 7. Coaching staff & dressing room / squad context
  const topScorer = [...squad].sort(
    (a, b) =>
      b.seasonStats.goals * 2 +
      b.seasonStats.assists -
      (a.seasonStats.goals * 2 + a.seasonStats.assists),
  )[0];
  const youthCount = squad.filter((p) => p.age <= 21).length;
  const room = migrated.behaviorSystem?.dressingRooms?.[club.id];
  events.push({
    id: `evt_squad_coach_r${migrated.currentRound}`,
    kind: 'comissao',
    category: 'diretoria',
    title: `Comando e vestiário: técnico ${migrated.owner.coach.name} (${club.tactics.formation})`,
    facts: `Técnico ${migrated.owner.coach.name} (estilo ${migrated.owner.coach.style}, confiança ${coachTrust}/100) utiliza formação ${club.tactics.formation} com mentalidade ${club.tactics.mentality}. Elenco conta com ${youthCount} atleta(s) até 21 anos${topScorer ? `; referência técnica: ${topScorer.name} (${topScorer.position}, ${topScorer.seasonStats.goals}G/${topScorer.seasonStats.assists}A)` : ''}.${room ? ` Clima de vestiário: ${room.cohesionLabel} (${room.atmosphere}/100).` : ''} Aprovação da torcida em ${migrated.town.cityName}: ${fanApproval}%.`,
    round: migrated.currentRound,
    relatedPlayerId: topScorer?.id,
  });

  // 8. Recent public statements
  const recentStatements = migrated.pressAI?.publicStatements.slice(0, 4) || [];
  if (recentStatements.length > 0) {
    const latest = recentStatements[0];
    events.push({
      id: `evt_stmt_${latest.id}`,
      kind: 'declaracao',
      category: 'diretoria',
      title: `Repercussão de declaração: ${latest.topic}`,
      facts: `Declaração recente (T${latest.season}R${latest.round}, ${latest.source}): ${latest.statementSummary} [Status: ${latest.status}].`,
      round: latest.round,
    });
  }

  // 9. Trophies
  const clubTrophies = (migrated.trophyCabinet || []).filter(
    (t) => t.clubName === club.name,
  );
  if (clubTrophies.length > 0) {
    const latestTrophy = clubTrophies[clubTrophies.length - 1];
    events.push({
      id: `evt_trophy_s${latestTrophy.season}`,
      kind: 'titulo',
      category: 'diretoria',
      title: `Conquista histórica: ${latestTrophy.title} (T${latestTrophy.season})`,
      facts: `${club.name} conquistou ${clubTrophies.length} taça(s) nesta gestão, sendo a mais recente ${latestTrophy.title} na Temporada ${latestTrophy.season}.`,
      round: migrated.currentRound,
    });
  } else {
    missingDataNotes.push(
      'O clube ainda não conquistou títulos nesta carreira — NÃO invente taças recentes.',
    );
  }

  const clubSummary = `${club.name} (${league?.name || 'Liga'}, ${rank ? `${rank}º/${totalClubs}` : 'início de campeonato'}, ${standing ? `${standing.points} pts` : '0 jogos'}) | Cidade: ${migrated.town.cityName} (torcida ${fanApproval}%) | CEO & Proprietário: ${migrated.owner.name} | Técnico: ${migrated.owner.coach.name} (confiança ${coachTrust}/100) | Caixa: ${formatMoney(club.balance)} | Termômetro de pressão na mídia: ${migrated.pressAI?.publicPressureIndex ?? 45}/100.`;

  return {
    season: migrated.season,
    round: migrated.currentRound,
    clubSummary,
    events,
    missingDataNotes,
    recentPublicStatements: recentStatements,
  };
}

// ------------------------------------------------------------
// Consumption control: cooldowns & short TTL cache (on-demand only)
// ------------------------------------------------------------
const lastPressCallAt = new Map<string, number>();

interface CachedPressArticle {
  expiresAt: number;
  data: PressArticleAIResponse;
  modelUsed?: string;
  estimatedTokens?: number;
}

const pressArticleCache = new Map<string, CachedPressArticle>();

export function clearPressAIRuntimeCaches(): void {
  lastPressCallAt.clear();
  pressArticleCache.clear();
}

function getArticlesGeneratedThisRoundCount(state: GameState): number {
  const tracker = state.pressAI?.articlesGeneratedThisRound;
  if (!tracker) return 0;
  if (tracker.season !== state.season || tracker.round !== state.currentRound) return 0;
  return tracker.count;
}

export function getRemainingAIArticlesThisRound(state: GameState): number {
  return Math.max(0, MAX_AI_ARTICLES_PER_ROUND - getArticlesGeneratedThisRoundCount(state));
}

// ------------------------------------------------------------
// Structured AI response types
// ------------------------------------------------------------
export interface PressArticleAIResponse {
  headline: string;
  subheadline?: string;
  body: string;
  editorialKind: 'noticia' | 'analise' | 'opiniao' | 'especulacao';
  category: NewsCategory;
  sentiment: 'positivo' | 'neutro' | 'critico' | 'tenso';
  verifiedEventNote: string;
  repercussionNote?: string;
  summaryForMemory?: string;
  proposedActions?: Array<{
    type: string;
    targetEntityId?: string;
    rationale: string;
    direction?: 'positiva' | 'neutra' | 'negativa';
    repercussionChannel?: 'torcida' | 'vestiario' | 'tecnico' | 'pressao_midia';
  }>;
}

export interface PressInterviewStartAIResponse {
  sessionTitle: string;
  contextSummary: string;
  questions: Array<{
    journalistId: string;
    topic: string;
    question: string;
    referencesPastStatement?: string;
    suggestedAngles: string[];
  }>;
}

export interface PressInterviewPublishAIResponse {
  headline: string;
  articleSummary: string;
  highlightedQuote: string;
  category: NewsCategory;
  sentiment: 'positivo' | 'neutro' | 'critico' | 'tenso';
  repercussionSummary: string;
  detectedStatementSummary?: string;
  isPublicPromise?: boolean;
  contradictionDetected?: string;
  journalistReactions: Array<{
    journalistId: string;
    memorySummary: string;
    relationShift: 'melhora' | 'estavel' | 'desgaste';
  }>;
  proposedActions?: Array<{
    type: string;
    targetEntityId?: string;
    rationale: string;
    direction?: 'positiva' | 'neutra' | 'negativa';
    repercussionChannel?: 'torcida' | 'vestiario' | 'tecnico' | 'pressao_midia';
  }>;
}

export type PressAIRequester = <T = unknown>(
  payload: AIGenerateRequestPayload,
) => Promise<AIProviderResult<T>>;

export interface PressAIRequestOptions {
  requester?: PressAIRequester;
  bypassCooldown?: boolean;
  bypassCache?: boolean;
  nowMs?: number;
  careerSessionId?: number;
}

function formatJournalistMemorySnippet(mem?: JournalistMemoryState): string {
  if (!mem) return 'Sem histórico prévio relevante com o clube.';
  const dispLabel = getJournalistDispositionLabel(mem.interviewDisposition);
  const obsHistory = summarizeObservableInteractionHistory(mem.interactionStats);
  const recent = mem.memories
    .slice(0, 4)
    .map((m) => `T${m.season}R${m.round} [${m.category}]: ${m.summary}`)
    .join('\n- ');
  const archive = mem.compactedArchiveSummary
    ? `Arquivo compacto: ${mem.compactedArchiveSummary}`
    : '';
  const header = `Postura atual: ${dispLabel}. Histórico observável: ${obsHistory}.`;
  if (!recent && !archive) {
    return `${header} Sem ocorrências prévias.`;
  }
  return `${header}\n${recent ? `- ${recent}` : ''}${archive ? `\n${archive}` : ''}`.trim();
}

function trimToMaxPromptChars(text: string): string {
  const limit = DEFAULT_AI_USAGE_LIMITS.maxPromptChars - 220;
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n[Contexto compactado dentro do limite de tokens]`;
}

export interface GeneratePressArticleParams {
  outlet?: NewsOutlet;
  journalistId?: string;
  editorialKind: 'noticia' | 'analise' | 'opiniao' | 'especulacao';
  eventId?: string;
  customAngle?: string;
}

export interface PressArticleApplyPayload {
  outlet: NewsOutlet;
  journalistId: string;
  editorialKind: 'noticia' | 'analise' | 'opiniao' | 'especulacao';
  targetEvent: {
    id: string;
    title: string;
    category: NewsCategory;
    relatedPlayerId?: string;
  };
  data: PressArticleAIResponse;
  nowMs: number;
}

export interface GeneratePressArticleResult {
  ok: boolean;
  state: GameState;
  guard?: AIRequestStateGuard;
  articlePayload?: PressArticleApplyPayload;
  article?: NewsArticle;
  appliedEffects: string[];
  blockedAuthorityNote?: string;
  fromCache?: boolean;
  modelUsed?: string;
  estimatedTokens?: number;
  error?: AIProviderError;
}

export function buildPressArticlePromptPayload(
  state: GameState,
  params: GeneratePressArticleParams,
): {
  payload: AIGenerateRequestPayload;
  outletProfile: PressOutletProfile;
  journalistProfile: PressJournalistProfile;
  targetEvent: VerifiablePressEvent;
  context: VerifiablePressContext;
} | { error: AIProviderError } {
  const migrated = migratePressAIState(state);
  const context = extractVerifiableClubEvents(migrated);

  const journalistProfile = params.journalistId
    ? getPressJournalistProfile(params.journalistId)
    : params.outlet
      ? getLeadJournalistForOutlet(params.outlet)
      : PRESS_JOURNALISTS.journ_gazeta;
  const outletProfile = PRESS_OUTLETS[params.outlet || journalistProfile.outlet];
  const pressState = migrated.pressAI!;
  const jMem = pressState.journalistMemories[journalistProfile.id];
  const oRel = pressState.outletRelations[outletProfile.outlet];

  let targetEvent: VerifiablePressEvent | undefined;
  if (params.eventId) {
    targetEvent = context.events.find((e) => e.id === params.eventId);
    if (!targetEvent && params.editorialKind === 'noticia') {
      return {
        error: {
          code: 'INVALID_REQUEST',
          message:
            'Notícias factuais exigem um evento real verificável do jogo. Evento informado não foi encontrado.',
          statusCode: 400,
          retryable: false,
          attempts: 0,
        },
      };
    }
  }
  if (!targetEvent) {
    targetEvent =
      context.events.find((e) => e.category === outletProfile.primaryCategory) ||
      context.events[0];
  }

  const otherEvents = context.events
    .filter((e) => e.id !== targetEvent!.id)
    .slice(0, 4)
    .map((e) => `- [${e.id}] ${e.title}: ${e.facts}`)
    .join('\n');

  const pastStatements = context.recentPublicStatements
    .slice(0, 3)
    .map((s) => `- T${s.season}R${s.round} (${s.source}): "${s.statementSummary}" [${s.status}]`)
    .join('\n');

  const systemInstruction = [
    `Você escreve como ${journalistProfile.name} (${journalistProfile.roleTitle}) do veículo ${outletProfile.outlet} no simulador de futebol Diretoria.`,
    `VEÍCULO: ${outletProfile.outlet} | Abrangência: ${outletProfile.scopeLabel} | Credibilidade: ${outletProfile.credibility}/100 | Perfil: ${outletProfile.editorialProfile}. Tendência: ${outletProfile.coverageTendency}`,
    `JORNALISTA: ${journalistProfile.name} | Personalidade: ${journalistProfile.personalityLabel} — ${journalistProfile.personalityDescription} | Estilo: ${journalistProfile.writingStyle} | Rigor: ${journalistProfile.rigorDescription}`,
    'REGRAS ANTI-ALUCINAÇÃO INEGOCIÁVEIS:',
    '1. NUNCA invente placares, autores de gols, transferências concluídas, propostas oficiais, lesões, títulos, falas entre aspas ou conflitos que não estejam nos fatos verificáveis abaixo.',
    '2. Se o formato for "noticia", atenha-se estritamente aos fatos reais fornecidos; não invente declarações.',
    '3. Se o formato for "analise", "opiniao" ou "especulacao", deixe claro no texto que se trata de leitura editorial, avaliação opinativa ou cenário de mercado baseado apenas nos dados reais.',
    '4. INDEPENDÊNCIA EDITORIAL: Você NÃO é assessoria de imprensa do clube. Questione decisões, aponte contradições com declarações anteriores e publique críticas ou especulações fundamentadas nos fatos reais quando o contexto esportivo ou financeiro justificar.',
    '5. NÃO proponha mutações diretas de finanças, contratos, atributos, reputação, transferências, lesões ou resultados. Use proposedActions apenas para adjust_press_relationship ou propose_press_repercussion (ou omita).',
    '6. Escreva em português do Brasil natural, jornalístico e convincente. Retorne APENAS JSON válido conforme o schema.',
  ].join('\n');

  const rawPrompt = [
    `CLUBE E MOMENTO: ${context.clubSummary}`,
    `RELAÇÃO DO VEÍCULO (${outletProfile.outlet}): ${getPressRelationLabel(oRel.relationshipScore)} (${oRel.relationshipScore}/100).`,
    `MEMÓRIA DO JORNALISTA:\n${formatJournalistMemorySnippet(jMem)}`,
    `PAUTA PRINCIPAL VERIFICÁVEL [${targetEvent.id}]:\n${targetEvent.title}\n${targetEvent.facts}`,
    otherEvents ? `OUTROS FATOS REAIS DO CLUBE:\n${otherEvents}` : '',
    pastStatements ? `DECLARAÇÕES PÚBLICAS ANTERIORES DA GESTÃO:\n${pastStatements}` : '',
    context.missingDataNotes.length > 0
      ? `AUSÊNCIAS CONFIRMADAS (PROIBIDO INVENTAR):\n- ${context.missingDataNotes.join('\n- ')}`
      : '',
    `FORMATO SOLICITADO: ${params.editorialKind} (${getEditorialKindLabel(params.editorialKind)}).`,
    params.customAngle?.trim()
      ? `ENFOQUE EDITORIAL PEDIDO: ${params.customAngle.trim().slice(0, 180)}`
      : '',
    `Produza uma matéria fiel ao estilo de ${journalistProfile.name} no veículo ${outletProfile.outlet}, preenchendo editorialKind="${params.editorialKind}" e verifiedEventNote citando o fato real principal.`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const payload: AIGenerateRequestPayload = {
    taskKind: 'press_article',
    schemaKey: 'press_article',
    systemInstruction,
    prompt: trimToMaxPromptChars(rawPrompt),
    thinkingLevel: 'low',
    sessionId: `press_art_${migrated.userClubId}_${journalistProfile.id}`,
  };

  return {
    payload,
    outletProfile,
    journalistProfile,
    targetEvent,
    context,
  };
}

function applyBoundedPressRepercussions(
  state: GameState,
  proposals: AIActionProposal[],
  journalistIds: string[],
  outlets: NewsOutlet[],
  sentiment: 'positivo' | 'neutro' | 'critico' | 'tenso',
): {
  state: GameState;
  appliedEffects: string[];
  blockedAuthorityNote?: string;
} {
  const gateway = evaluateAIActionProposals(state, proposals);
  const blockedNotes = gateway.rejectedProposals
    .filter((r) => r.blockedAsForbiddenMutation)
    .map((r) => r.reason);
  const blockedAuthorityNote =
    blockedNotes.length > 0 ? blockedNotes.join(' ') : undefined;

  let nextState = migratePressAIState(state);
  const press = { ...nextState.pressAI! };
  const appliedEffects: string[] = [];

  const nextOutletRelations = { ...press.outletRelations };
  const nextJournalistMemories = { ...press.journalistMemories };
  let nextPressure = press.publicPressureIndex;

  const alreadyAppliedRoundRepercussion =
    press.lastRepercussionSeason === nextState.season &&
    press.lastRepercussionRound === nextState.currentRound;

  let appliedClubMicroEffect = false;

  for (const evalItem of gateway.approvedProposals) {
    const prop = evalItem.proposal;
    const dir = String(prop.payload?.direction || 'neutra');
    const sign = dir === 'positiva' ? 1 : dir === 'negativa' ? -1 : 0;

    if (prop.type === 'adjust_press_relationship' && sign !== 0) {
      const delta = sign * 2;
      for (const outlet of outlets) {
        const cur = nextOutletRelations[outlet];
        if (cur) {
          nextOutletRelations[outlet] = {
            ...cur,
            relationshipScore: clamp(cur.relationshipScore + delta, 10, 95),
          };
        }
      }
      for (const jId of journalistIds) {
        const cur = nextJournalistMemories[jId];
        if (cur) {
          nextJournalistMemories[jId] = {
            ...cur,
            relationshipScore: clamp(cur.relationshipScore + delta, 10, 95),
          };
        }
      }
      appliedEffects.push(
        `Relação com a imprensa ${delta > 0 ? `+${delta}` : delta}`,
      );
    }

    if (prop.type === 'propose_press_repercussion' && sign !== 0) {
      const channel = String(prop.payload?.repercussionChannel || 'pressao_midia');
      if (channel === 'pressao_midia') {
        const pDelta = sign < 0 ? 3 : -2;
        nextPressure = clamp(nextPressure + pDelta, 10, 95);
        appliedEffects.push(
          `Pressão editorial na mídia ${pDelta > 0 ? `+${pDelta}` : pDelta}`,
        );
      } else if (!alreadyAppliedRoundRepercussion && !appliedClubMicroEffect) {
        if (channel === 'torcida') {
          const fanDelta = sign > 0 ? 2 : -2;
          nextState = {
            ...nextState,
            town: {
              ...nextState.town,
              npcs: nextState.town.npcs.map((n) =>
                n.id === 'npc_fans'
                  ? { ...n, approval: clamp(n.approval + fanDelta, 10, 100) }
                  : n,
              ),
            },
          };
          appliedClubMicroEffect = true;
          appliedEffects.push(
            `Repercussão na arquibancada: torcida ${fanDelta > 0 ? `+${fanDelta}%` : `${fanDelta}%`}`,
          );
        } else if (channel === 'tecnico') {
          const trustDelta = sign > 0 ? 2 : -2;
          nextState = {
            ...nextState,
            owner: {
              ...nextState.owner,
              coach: {
                ...nextState.owner.coach,
                trust: clamp((nextState.owner.coach.trust ?? 76) + trustDelta, 10, 100),
              },
            },
          };
          appliedClubMicroEffect = true;
          appliedEffects.push(
            `Repercussão na comissão técnica: confiança ${trustDelta > 0 ? `+${trustDelta}` : trustDelta}`,
          );
        } else if (channel === 'vestiario') {
          const moraleDelta = sign > 0 ? 1 : -1;
          const nextPlayers = { ...nextState.players };
          for (const p of Object.values(nextPlayers)) {
            if (p.clubId === nextState.userClubId && isSeniorSquadPlayer(p)) {
              nextPlayers[p.id] = {
                ...p,
                morale: clamp(p.morale + moraleDelta, 25, 100),
              };
            }
          }
          nextState = {
            ...nextState,
            players: nextPlayers,
          };
          appliedClubMicroEffect = true;
          appliedEffects.push(
            `Repercussão no vestiário: moral do elenco ${moraleDelta > 0 ? `+${moraleDelta}` : moraleDelta}`,
          );
        }
      }
    }
  }

  // Subtle sentiment-driven pressure adjustment even if no explicit action proposed
  if (sentiment === 'tenso') nextPressure = clamp(nextPressure + 2, 10, 95);
  else if (sentiment === 'positivo') nextPressure = clamp(nextPressure - 1, 10, 95);

  press.outletRelations = nextOutletRelations;
  press.journalistMemories = nextJournalistMemories;
  press.publicPressureIndex = nextPressure;
  if (appliedClubMicroEffect) {
    press.lastRepercussionSeason = nextState.season;
    press.lastRepercussionRound = nextState.currentRound;
  }

  return {
    state: {
      ...nextState,
      pressAI: press,
    },
    appliedEffects,
    blockedAuthorityNote,
  };
}

/**
 * Pure synchronous applier for a validated press article onto any current GameState.
 * Re-validates the per-round quota on the latest state and preserves all concurrent club mutations.
 */
export function applyGeneratedPressArticle(
  state: GameState,
  payload: PressArticleApplyPayload,
): {
  ok: boolean;
  state: GameState;
  article?: NewsArticle;
  appliedEffects: string[];
  blockedAuthorityNote?: string;
  error?: AIProviderError;
} {
  const migrated = migratePressAIState(state);
  const usedThisRound = getArticlesGeneratedThisRoundCount(migrated);
  if (usedThisRound >= MAX_AI_ARTICLES_PER_ROUND) {
    return {
      ok: false,
      state: migrated,
      appliedEffects: [],
      error: {
        code: 'RATE_LIMITED',
        message: `Limite de ${MAX_AI_ARTICLES_PER_ROUND} matérias sob demanda nesta semana atingido. Avance a semana para novas pautas.`,
        statusCode: 429,
        retryable: false,
        attempts: 0,
      },
    };
  }

  const outletProfile = PRESS_OUTLETS[payload.outlet];
  const journalistProfile = getPressJournalistProfile(payload.journalistId);
  const { data, targetEvent, nowMs: now } = payload;

  // Enforce requested editorialKind so speculation/opinion cannot pose as factual news
  const safeEditorialKind: NewsEditorialKind = payload.editorialKind;

  const articleId = `news_ai_${journalistProfile.id}_s${migrated.season}_r${migrated.currentRound}_${now}`;
  const bodySummary = data.subheadline?.trim()
    ? `${data.subheadline.trim()} — ${data.body.trim()}`
    : data.body.trim();

  const newArticle: NewsArticle = enforceSpeculationBoundary({
    id: articleId,
    season: migrated.season,
    round: migrated.currentRound,
    dayLabel: makeDayLabel(migrated.season, migrated.currentRound),
    category: data.category || targetEvent.category,
    outlet: outletProfile.outlet,
    headline: data.headline.trim(),
    summary: bodySummary,
    relatedClubId: migrated.userClubId,
    relatedPlayerId: targetEvent.relatedPlayerId,
    isBreaking: safeEditorialKind === 'noticia' && data.sentiment === 'tenso',
    read: false,
    editorialKind: safeEditorialKind,
    verificationStatus:
      safeEditorialKind === 'noticia'
        ? 'fato_confirmado'
        : safeEditorialKind === 'analise'
          ? 'analise'
          : safeEditorialKind === 'opiniao'
            ? 'opiniao'
            : 'especulacao',
    journalistId: journalistProfile.id,
    journalistName: journalistProfile.name,
    journalistRole: journalistProfile.roleTitle,
    verifiedEventRef: data.verifiedEventNote?.trim() || targetEvent.title,
    repercussionNote: data.repercussionNote?.trim() || undefined,
    aiGenerated: true,
  });

  const proposals: AIActionProposal[] = (data.proposedActions || []).map((a) => ({
    type: a.type,
    targetEntityId: a.targetEntityId,
    rationale: a.rationale,
    payload: {
      direction: a.direction || 'neutra',
      repercussionChannel: a.repercussionChannel || 'pressao_midia',
    },
  }));

  const repercussionResult = applyBoundedPressRepercussions(
    migrated,
    proposals,
    [journalistProfile.id],
    [outletProfile.outlet],
    data.sentiment,
  );

  let nextState = repercussionResult.state;
  const press = { ...nextState.pressAI! };
  const currentOutletRel = press.outletRelations[outletProfile.outlet];
  const currentJournalistMem = press.journalistMemories[journalistProfile.id];

  const memorySummary =
    data.summaryForMemory?.trim() ||
    `Publicou ${getEditorialKindLabel(safeEditorialKind).toLowerCase()} sobre "${targetEvent.title}": ${data.headline.trim().slice(0, 110)}.`;

  const newMemory: PressMemoryEntry = {
    id: `pmem_art_${journalistProfile.id}_${now}`,
    season: nextState.season,
    round: nextState.currentRound,
    category: data.sentiment === 'tenso' ? 'polemica' : 'resultado',
    summary: memorySummary.slice(0, 195),
    sentiment:
      data.sentiment === 'positivo'
        ? 'positivo'
        : data.sentiment === 'neutro'
          ? 'neutro'
          : 'negativo',
    importance: safeEditorialKind === 'noticia' ? 6 : 5,
  };

  press.outletRelations = {
    ...press.outletRelations,
    [outletProfile.outlet]: {
      ...currentOutletRel,
      articlesPublished: (currentOutletRel?.articlesPublished || 0) + 1,
      lastInteractionSeason: nextState.season,
      lastInteractionRound: nextState.currentRound,
    },
  };

  press.journalistMemories = {
    ...press.journalistMemories,
    [journalistProfile.id]: summarizeAndCompactJournalistMemory({
      ...currentJournalistMem,
      memories: [newMemory, ...currentJournalistMem.memories],
      lastInteractionSeason: nextState.season,
      lastInteractionRound: nextState.currentRound,
    }),
  };

  press.articlesGeneratedThisRound = {
    season: nextState.season,
    round: nextState.currentRound,
    count: usedThisRound + 1,
  };

  nextState = {
    ...nextState,
    newsFeed: prependNewsArticles(nextState.newsFeed, [newArticle]),
    pressAI: press,
  };

  // Trigger grounded, deduplicated character reactions to the published article
  const charReactionRes = applyNewsRepercussionOnCharacters(nextState, newArticle);
  nextState = charReactionRes.state;
  const appliedEffects = [
    ...repercussionResult.appliedEffects,
    ...charReactionRes.reactions.map((r) => `${r.characterName}: ${r.effectNote}`),
  ];

  return {
    ok: true,
    state: nextState,
    article: newArticle,
    appliedEffects,
    blockedAuthorityNote: repercussionResult.blockedAuthorityNote,
  };
}

export async function generatePressArticle(
  state: GameState,
  params: GeneratePressArticleParams,
  options: PressAIRequestOptions = {},
): Promise<GeneratePressArticleResult> {
  const migrated = migratePressAIState(state);
  const now = options.nowMs ?? Date.now();
  const requester = options.requester ?? requestStructuredAI;

  const built = buildPressArticlePromptPayload(migrated, params);
  if ('error' in built) {
    return {
      ok: false,
      state: migrated,
      appliedEffects: [],
      error: built.error,
    };
  }

  const { payload, outletProfile, journalistProfile, targetEvent } = built;

  // Per-round consumption cap
  const usedThisRound = getArticlesGeneratedThisRoundCount(migrated);
  if (usedThisRound >= MAX_AI_ARTICLES_PER_ROUND) {
    return {
      ok: false,
      state: migrated,
      appliedEffects: [],
      error: {
        code: 'RATE_LIMITED',
        message: `Limite de ${MAX_AI_ARTICLES_PER_ROUND} matérias sob demanda nesta semana atingido. Avance a semana para novas pautas.`,
        statusCode: 429,
        retryable: false,
        attempts: 0,
      },
    };
  }

  // Cooldown check
  const cooldownKey = `article:${migrated.userClubId}:${journalistProfile.id}`;
  const lastAt = lastPressCallAt.get(cooldownKey) ?? 0;
  if (!options.bypassCooldown && lastAt > 0 && now - lastAt < PRESS_ARTICLE_COOLDOWN_MS) {
    return {
      ok: false,
      state: migrated,
      appliedEffects: [],
      error: {
        code: 'RATE_LIMITED',
        message: 'Aguarde um instante antes de solicitar outra matéria ao mesmo jornalista.',
        statusCode: 429,
        retryable: true,
        attempts: 0,
      },
    };
  }

  const guard = captureAIRequestGuard(migrated, 'press_article', {
    careerSessionId: options.careerSessionId,
  });

  // Short cache check
  const cacheKey = `${migrated.season}:${migrated.currentRound}:${migrated.userClubId}:${outletProfile.outlet}:${journalistProfile.id}:${params.editorialKind}:${targetEvent.id}:${(params.customAngle || '').trim().toLowerCase()}`;
  const cached = !options.bypassCache ? pressArticleCache.get(cacheKey) : undefined;

  let data: PressArticleAIResponse;
  let fromCache = false;
  let modelUsed: string | undefined;
  let estimatedTokens: number | undefined;

  if (cached && cached.expiresAt > now) {
    data = cached.data;
    fromCache = true;
    modelUsed = cached.modelUsed;
    estimatedTokens = 0;
  } else {
    lastPressCallAt.set(cooldownKey, now);
    const res = await requester<PressArticleAIResponse>(payload);
    if (!res.ok) {
      return {
        ok: false,
        state: migrated,
        appliedEffects: [],
        error: res.error,
      };
    }
    data = res.data;
    modelUsed = res.model;
    estimatedTokens = res.usage.totalTokens;

    if (pressArticleCache.size >= MAX_PRESS_CACHE_ENTRIES) {
      const oldestKey = pressArticleCache.keys().next().value;
      if (oldestKey) pressArticleCache.delete(oldestKey);
    }
    pressArticleCache.set(cacheKey, {
      expiresAt: now + PRESS_CACHE_TTL_MS,
      data,
      modelUsed,
      estimatedTokens,
    });
  }

  const articlePayload: PressArticleApplyPayload = {
    outlet: outletProfile.outlet,
    journalistId: journalistProfile.id,
    editorialKind: params.editorialKind,
    targetEvent: {
      id: targetEvent.id,
      title: targetEvent.title,
      category: targetEvent.category,
      relatedPlayerId: targetEvent.relatedPlayerId,
    },
    data,
    nowMs: now,
  };
  const applied = applyGeneratedPressArticle(migrated, articlePayload);
  if (!applied.ok) {
    return {
      ok: false,
      state: migrated,
      appliedEffects: [],
      error: applied.error,
    };
  }

  return {
    ok: true,
    state: applied.state,
    guard,
    articlePayload,
    article: applied.article,
    appliedEffects: applied.appliedEffects,
    blockedAuthorityNote: applied.blockedAuthorityNote,
    fromCache,
    modelUsed,
    estimatedTokens,
  };
}

// ------------------------------------------------------------
// Interactive Interviews & Press Conferences
// ------------------------------------------------------------
export interface StartPressInterviewParams {
  kind: PressInterviewKind;
  journalistIds?: string[];
  focusTopic?: string;
}

export interface PressInterviewStartApplyPayload {
  kind: PressInterviewKind;
  participantIds: string[];
  data: PressInterviewStartAIResponse;
  modelUsed: string;
  estimatedTokens: number;
  nowMs: number;
}

export interface StartPressInterviewResult {
  ok: boolean;
  state: GameState;
  guard?: AIRequestStateGuard;
  interviewStartPayload?: PressInterviewStartApplyPayload;
  session?: PressInterviewSession;
  modelUsed?: string;
  estimatedTokens?: number;
  error?: AIProviderError;
}

function selectInterviewJournalists(
  kind: PressInterviewKind,
  requestedIds?: string[],
): PressJournalistProfile[] {
  const validRequested = (requestedIds || [])
    .map((id) => PRESS_JOURNALISTS[id])
    .filter((j): j is PressJournalistProfile => Boolean(j));

  if (kind === 'individual') {
    return [validRequested[0] || PRESS_JOURNALISTS.journ_diario];
  }
  if (validRequested.length >= 2) {
    return validRequested.slice(0, 3);
  }
  if (kind === 'pre_jogo') {
    return [PRESS_JOURNALISTS.journ_gazeta, PRESS_JOURNALISTS.journ_folha];
  }
  if (kind === 'pos_jogo') {
    return [PRESS_JOURNALISTS.journ_gazeta, PRESS_JOURNALISTS.journ_arena];
  }
  // coletiva
  return [
    PRESS_JOURNALISTS.journ_diario,
    PRESS_JOURNALISTS.journ_gazeta,
    PRESS_JOURNALISTS.journ_arena,
  ];
}

export function buildStartInterviewPromptPayload(
  state: GameState,
  params: StartPressInterviewParams,
): {
  payload: AIGenerateRequestPayload;
  participants: PressJournalistProfile[];
  context: VerifiablePressContext;
} {
  const migrated = migratePressAIState(state);
  const context = extractVerifiableClubEvents(migrated);
  const participants = selectInterviewJournalists(params.kind, params.journalistIds);
  const press = migrated.pressAI!;

  const participantDescriptions = participants
    .map((j) => {
      const mem = press.journalistMemories[j.id];
      const outlet = PRESS_OUTLETS[j.outlet];
      return [
        `- ID="${j.id}" | ${j.name} (${j.roleTitle}, ${j.outlet} — ${outlet.scopeLabel}, cred. ${j.credibility})`,
        `  Personalidade: ${j.personalityLabel}. Abordagem: ${j.editorialApproach}`,
        `  Memória com o clube: ${formatJournalistMemorySnippet(mem).replace(/\n/g, ' ')}`,
      ].join('\n');
    })
    .join('\n');

  const eventsBlock = context.events
    .slice(0, 6)
    .map((e) => `- [${e.kind}] ${e.title}: ${e.facts}`)
    .join('\n');

  const statementsBlock = context.recentPublicStatements
    .slice(0, 5)
    .map(
      (s) =>
        `- T${s.season}R${s.round} (${s.source}${s.isPromise ? ', PROMESSA PÚBLICA' : ''}${s.deadlineRound ? `, prazo T${s.deadlineSeason ?? s.season}R${s.deadlineRound}` : ''}): ${s.statementSummary} [status: ${s.status}${s.evaluationNote ? ` — ${s.evaluationNote}` : ''}]`,
    )
    .join('\n');

  const pendingFollowupsBlock = (press.pendingRepercussions || [])
    .filter((p) => p.status === 'pendente')
    .slice(0, 3)
    .map(
      (p) =>
        `- [${p.kind}] ${p.headline} (${p.outlet}): ${p.summary}`,
    )
    .join('\n');

  const expectedCount = params.kind === 'individual' ? 2 : participants.length;

  const club = migrated.clubs[migrated.userClubId];
  const systemInstruction = [
    'Você coordena uma entrevista/coletiva de imprensa realista no simulador de futebol Diretoria.',
    `O entrevistado é ${migrated.owner.name}, ${migrated.owner.roleTitle || 'CEO & Proprietário'} do ${club.name}. Dirija TODAS as perguntas a ${migrated.owner.name} (nunca chame o entrevistado pelo nome do técnico ${migrated.owner.coach.name}).`,
    'Cada jornalista deve perguntar de acordo com sua própria personalidade, especialidade, estilo, postura editorial (receptivo, profissional, exigente ou reticente) e histórico real com o clube. A imprensa NÃO é assessoria do clube: deve questionar contradições, cobrar promessas não cumpridas e pressionar em temas sensíveis.',
    'REGRAS ANTI-ALUCINAÇÃO:',
    '1. NUNCA mencione jogos, placares, contratações, vendas, lesões ou títulos que não estejam nos fatos verificáveis abaixo.',
    '2. Se houver declarações, promessas públicas anteriores ou cobranças pendentes, ao menos um jornalista DEVE retomá-las de forma contextualizada no campo referencesPastStatement.',
    `3. Gere exatamente ${expectedCount} pergunta(s), utilizando SOMENTE os journalistId fornecidos (${participants.map((p) => p.id).join(', ')}).`,
    '4. Cada pergunta deve trazer 2 ou 3 suggestedAngles curtos representando possíveis linhas de resposta do CEO (ex.: diplomática, firme, transparente).',
    '5. Responda em português do Brasil natural e retorne APENAS JSON válido conforme o schema.',
  ].join('\n');

  const rawPrompt = [
    formatGovernanceContextForPrompt(migrated),
    `FORMATO DA SESSÃO: ${getInterviewKindLabel(params.kind)} (${params.kind})`,
    params.focusTopic?.trim()
      ? `PAUTA PRINCIPAL PEDIDA: ${params.focusTopic.trim().slice(0, 160)}`
      : '',
    `CLUBE E MOMENTO: ${context.clubSummary}`,
    `JORNALISTAS PARTICIPANTES:\n${participantDescriptions}`,
    `FATOS REAIS VERIFICÁVEIS:\n${eventsBlock}`,
    pendingFollowupsBlock
      ? `COBRANÇAS PENDENTES DA IMPRENSA (PRIORIDADE DE RETOMADA):\n${pendingFollowupsBlock}`
      : '',
    statementsBlock
      ? `DECLARAÇÕES PÚBLICAS ANTERIORES (PODEM SER COBRADAS):\n${statementsBlock}`
      : 'DECLARAÇÕES PÚBLICAS ANTERIORES: Nenhuma registrada ainda.',
    context.missingDataNotes.length > 0
      ? `AUSÊNCIAS CONFIRMADAS (PROIBIDO INVENTAR):\n- ${context.missingDataNotes.join('\n- ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const payload: AIGenerateRequestPayload = {
    taskKind: 'press_interview_start',
    schemaKey: 'press_interview_start',
    systemInstruction,
    prompt: trimToMaxPromptChars(rawPrompt),
    thinkingLevel: 'low',
    sessionId: `press_int_${migrated.userClubId}_${params.kind}`,
  };

  return { payload, participants, context };
}

/**
 * Pure synchronous applier for a newly started press interview session onto any current GameState.
 */
export function applyStartedPressInterview(
  state: GameState,
  payload: PressInterviewStartApplyPayload,
): {
  state: GameState;
  session: PressInterviewSession;
} {
  const migrated = migratePressAIState(state);
  const participants = selectInterviewJournalists(payload.kind, payload.participantIds);
  const participantMap = new Map(participants.map((p) => [p.id, p]));
  const now = payload.nowMs;

  const questions: PressInterviewQuestion[] = payload.data.questions.slice(0, 3).map((q, idx) => {
    const matched =
      participantMap.get(q.journalistId) || participants[idx % participants.length];
    return {
      id: `pq_${now}_${idx + 1}`,
      journalistId: matched.id,
      journalistName: matched.name,
      outlet: matched.outlet,
      topic: q.topic.trim(),
      question: q.question.trim(),
      referencesPastStatement: q.referencesPastStatement?.trim() || undefined,
      suggestedAngles: q.suggestedAngles.map((s) => s.trim()).filter(Boolean).slice(0, 3),
    };
  });

  const session: PressInterviewSession = {
    id: `interview_${payload.kind}_s${migrated.season}_r${migrated.currentRound}_${now}`,
    season: migrated.season,
    round: migrated.currentRound,
    kind: payload.kind,
    title: payload.data.sessionTitle.trim(),
    contextSummary: payload.data.contextSummary.trim(),
    status: 'aberta',
    questions,
    modelUsed: payload.modelUsed,
    estimatedTokens: payload.estimatedTokens,
  };

  const nextState: GameState = {
    ...migrated,
    pressAI: {
      ...migrated.pressAI!,
      activeInterview: session,
    },
  };

  return { state: nextState, session };
}

export async function startPressInterview(
  state: GameState,
  params: StartPressInterviewParams,
  options: PressAIRequestOptions = {},
): Promise<StartPressInterviewResult> {
  const migrated = migratePressAIState(state);
  const now = options.nowMs ?? Date.now();
  const requester = options.requester ?? requestStructuredAI;

  const cooldownKey = `interview_start:${migrated.userClubId}`;
  const lastAt = lastPressCallAt.get(cooldownKey) ?? 0;
  if (!options.bypassCooldown && lastAt > 0 && now - lastAt < PRESS_INTERVIEW_COOLDOWN_MS) {
    return {
      ok: false,
      state: migrated,
      error: {
        code: 'RATE_LIMITED',
        message: 'Aguarde um instante antes de abrir outra entrevista na sala de imprensa.',
        statusCode: 429,
        retryable: true,
        attempts: 0,
      },
    };
  }

  const guard = captureAIRequestGuard(migrated, 'press_interview_start', {
    careerSessionId: options.careerSessionId,
  });

  const { payload, participants } = buildStartInterviewPromptPayload(migrated, params);
  lastPressCallAt.set(cooldownKey, now);

  const res = await requester<PressInterviewStartAIResponse>(payload);
  if (!res.ok) {
    return {
      ok: false,
      state: migrated,
      error: res.error,
    };
  }

  const interviewStartPayload: PressInterviewStartApplyPayload = {
    kind: params.kind,
    participantIds: participants.map((p) => p.id),
    data: res.data,
    modelUsed: res.model,
    estimatedTokens: res.usage.totalTokens,
    nowMs: now,
  };
  const applied = applyStartedPressInterview(migrated, interviewStartPayload);

  return {
    ok: true,
    state: applied.state,
    guard,
    interviewStartPayload,
    session: applied.session,
    modelUsed: res.model,
    estimatedTokens: res.usage.totalTokens,
  };
}

export function dismissActivePressInterview(state: GameState): GameState {
  const migrated = migratePressAIState(state);
  const active = migrated.pressAI?.activeInterview;
  if (!active) return migrated;

  const participantIds = Array.from(
    new Set(active.questions.map((q) => q.journalistId).filter(Boolean)),
  );
  let nextState: GameState = {
    ...migrated,
    pressAI: {
      ...migrated.pressAI!,
      activeInterview: null,
    },
  };

  // Declining an opened interview affects each journalist's observable history & disposition
  for (const jId of participantIds) {
    nextState = recordJournalistInteractionEvent(
      nextState,
      jId,
      'interview_declined',
      `Dirigente encerrou ${getInterviewKindLabel(active.kind).toLowerCase()} sem responder às perguntas.`,
    );
  }

  return nextState;
}

export interface PressInterviewPublishApplyPayload {
  interviewSessionId: string;
  answersByQuestionId: Record<string, string>;
  data: PressInterviewPublishAIResponse;
  modelUsed: string;
  estimatedTokens: number;
  nowMs: number;
}

export interface SubmitPressInterviewResult {
  ok: boolean;
  state: GameState;
  guard?: AIRequestStateGuard;
  interviewPublishPayload?: PressInterviewPublishApplyPayload;
  session?: PressInterviewSession;
  publishedArticle?: NewsArticle;
  appliedEffects: string[];
  blockedAuthorityNote?: string;
  modelUsed?: string;
  estimatedTokens?: number;
  error?: AIProviderError;
}

export function buildPublishInterviewPromptPayload(
  state: GameState,
  session: PressInterviewSession,
  answersByQuestionId: Record<string, string>,
): {
  payload: AIGenerateRequestPayload;
  answeredQuestions: PressInterviewQuestion[];
  participants: PressJournalistProfile[];
} {
  const migrated = migratePressAIState(state);
  const context = extractVerifiableClubEvents(migrated);

  const answeredQuestions = session.questions.map((q) => ({
    ...q,
    answer: (answersByQuestionId[q.id] || '').trim(),
  }));

  const uniqueJournalistIds = Array.from(new Set(answeredQuestions.map((q) => q.journalistId)));
  const participants = uniqueJournalistIds.map((id) => getPressJournalistProfile(id));

  const qaTranscript = answeredQuestions
    .map(
      (q, i) =>
        `P${i + 1} [${q.journalistId} — ${q.journalistName} / ${q.outlet}] (${q.topic}): "${q.question}"${q.referencesPastStatement ? ` [Citou fala anterior: ${q.referencesPastStatement}]` : ''}\nRESPOSTA DE ${migrated.owner.name}: "${q.answer}"`,
    )
    .join('\n\n');

  const priorStatements = context.recentPublicStatements
    .slice(0, 4)
    .map((s) => `- T${s.season}R${s.round}: ${s.statementSummary} [status: ${s.status}]`)
    .join('\n');

  const systemInstruction = [
    'Você é a redação esportiva do simulador Diretoria cobrindo uma entrevista/coletiva que acabou de acontecer.',
    'Produza a matéria de capa, escolha uma aspas real da resposta do entrevistado (highlightedQuote fiel ao que foi dito), avalie a repercussão e registre como cada jornalista reagiu.',
    'REGRAS INEGOCIÁVEIS:',
    '1. NUNCA distorça ou invente resultados, contratações, lesões ou declarações que o entrevistado não deu.',
    '2. Compare as respostas com declarações anteriores (se houver): preencha contradictionDetected apenas se houver mudança real de discurso; caso contrário deixe vazio.',
    '3. Se o entrevistado assumiu compromisso claro (ex.: brigar por título, reforçar posição, bancar técnico), marque isPublicPromise=true e resuma em detectedStatementSummary.',
    `4. Retorne journalistReactions usando SOMENTE os journalistId participantes: ${uniqueJournalistIds.join(', ')}.`,
    '5. proposedActions só pode propor adjust_press_relationship ou propose_press_repercussion (nunca mutação direta de finanças, reputação, contratos, elenco ou resultados).',
    '6. Escreva em português do Brasil jornalístico e retorne APENAS JSON válido.',
  ].join('\n');

  const rawPrompt = [
    `SESSÃO: ${session.title} (${getInterviewKindLabel(session.kind)})`,
    `CLUBE: ${context.clubSummary}`,
    `TRANSCRIÇÃO DA ENTREVISTA:\n${qaTranscript}`,
    priorStatements
      ? `DECLARAÇÕES PÚBLICAS ANTERIORES:\n${priorStatements}`
      : 'DECLARAÇÕES PÚBLICAS ANTERIORES: Nenhuma.',
    context.missingDataNotes.length > 0
      ? `AUSÊNCIAS CONFIRMADAS (PROIBIDO INVENTAR):\n- ${context.missingDataNotes.join('\n- ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const payload: AIGenerateRequestPayload = {
    taskKind: 'press_interview_publish',
    schemaKey: 'press_interview_publish',
    systemInstruction,
    prompt: trimToMaxPromptChars(rawPrompt),
    thinkingLevel: 'low',
    sessionId: session.id,
  };

  return { payload, answeredQuestions, participants };
}

/**
 * Pure synchronous applier for a validated press interview publication onto any current GameState.
 * Applies all bounded repercussions, statements, character reactions, and archival strictly
 * onto the latest state while preserving unrelated club changes.
 */
export function applyPublishedPressInterview(
  state: GameState,
  payload: PressInterviewPublishApplyPayload,
): {
  ok: boolean;
  state: GameState;
  session?: PressInterviewSession;
  publishedArticle?: NewsArticle;
  appliedEffects: string[];
  blockedAuthorityNote?: string;
  error?: AIProviderError;
} {
  const migrated = migratePressAIState(state);
  const active = migrated.pressAI?.activeInterview;
  if (!active || active.status !== 'aberta' || active.id !== payload.interviewSessionId) {
    return {
      ok: false,
      state: migrated,
      appliedEffects: [],
      error: {
        code: 'INVALID_REQUEST',
        message: 'Esta entrevista já foi encerrada ou substituída antes da publicação.',
        statusCode: 409,
        retryable: false,
        attempts: 0,
      },
    };
  }

  const { data, answersByQuestionId, modelUsed, estimatedTokens, nowMs: now } = payload;
  const answeredQuestions = active.questions.map((q) => ({
    ...q,
    answer: (answersByQuestionId[q.id] || '').trim(),
  }));
  const uniqueJournalistIds = Array.from(new Set(answeredQuestions.map((q) => q.journalistId)));
  const participants = uniqueJournalistIds.map((id) => getPressJournalistProfile(id));
  const leadJournalist = participants[0];
  const club = migrated.clubs[migrated.userClubId];
  const editorialKind: NewsEditorialKind =
    active.kind === 'coletiva' ? 'coletiva' : 'entrevista';

  const publishedArticle: NewsArticle = enforceSpeculationBoundary({
    id: `news_int_${active.kind}_s${migrated.season}_r${migrated.currentRound}_${now}`,
    season: migrated.season,
    round: migrated.currentRound,
    dayLabel: makeDayLabel(migrated.season, migrated.currentRound),
    category: data.category || 'diretoria',
    outlet: leadJournalist.outlet,
    headline: data.headline.trim(),
    summary: data.articleSummary.trim(),
    quote: {
      speaker: migrated.owner.name,
      role: `CEO do ${club.shortName}`,
      text: data.highlightedQuote.trim(),
    },
    relatedClubId: club.id,
    isBreaking: active.kind === 'coletiva' || data.sentiment === 'tenso',
    read: false,
    editorialKind,
    verificationStatus: 'fato_confirmado',
    journalistId: leadJournalist.id,
    journalistName:
      participants.length > 1
        ? `${leadJournalist.name} e setoristas`
        : leadJournalist.name,
    journalistRole:
      participants.length > 1
        ? `Cobertura de ${getInterviewKindLabel(active.kind)}`
        : leadJournalist.roleTitle,
    verifiedEventRef: active.title,
    repercussionNote: data.repercussionSummary.trim(),
    aiGenerated: true,
  });

  const proposals: AIActionProposal[] = (data.proposedActions || []).map((a) => ({
    type: a.type,
    targetEntityId: a.targetEntityId,
    rationale: a.rationale,
    payload: {
      direction: a.direction || 'neutra',
      repercussionChannel: a.repercussionChannel || 'pressao_midia',
    },
  }));

  const involvedOutlets = Array.from(new Set(participants.map((p) => p.outlet)));
  const involvedIds = participants.map((p) => p.id);
  const repercussion = applyBoundedPressRepercussions(
    migrated,
    proposals,
    involvedIds,
    involvedOutlets,
    data.sentiment,
  );

  let nextState = repercussion.state;
  const appliedEffects = [...repercussion.appliedEffects];

  // Record observable interview/exclusive/tense conference events per participating journalist
  for (const participant of participants) {
    nextState = recordJournalistInteractionEvent(
      nextState,
      participant.id,
      active.kind === 'individual' ? 'exclusive_granted' : 'interview_granted',
    );
    if (data.sentiment === 'tenso') {
      nextState = recordJournalistInteractionEvent(
        nextState,
        participant.id,
        'tense_conference',
      );
    }
  }

  // Apply journalist-specific memories and bounded relationship shifts
  const press = { ...nextState.pressAI! };
  const nextOutletRelations = { ...press.outletRelations };
  const nextJournalistMemories = { ...press.journalistMemories };

  for (const reaction of data.journalistReactions) {
    const jProfile = PRESS_JOURNALISTS[reaction.journalistId];
    if (!jProfile) continue;
    const curMem = nextJournalistMemories[jProfile.id];
    if (!curMem) continue;

    const shiftDelta =
      reaction.relationShift === 'melhora'
        ? 3
        : reaction.relationShift === 'desgaste'
          ? -3
          : 0;
    const memCategory: PressMemoryCategory = data.contradictionDetected?.trim()
      ? 'contradicao'
      : data.isPublicPromise
        ? 'promessa_publica'
        : 'entrevista';

    const newMem: PressMemoryEntry = {
      id: `pmem_int_${jProfile.id}_${now}`,
      season: nextState.season,
      round: nextState.currentRound,
      category: memCategory,
      summary: reaction.memorySummary.trim().slice(0, 195),
      sentiment:
        reaction.relationShift === 'melhora'
          ? 'positivo'
          : reaction.relationShift === 'desgaste'
            ? 'negativo'
            : 'neutro',
      importance: data.isPublicPromise || data.contradictionDetected?.trim() ? 9 : 7,
    };

    const nextScore = clamp(curMem.relationshipScore + shiftDelta, 10, 95);
    const updatedJMem: JournalistMemoryState = summarizeAndCompactJournalistMemory({
      ...curMem,
      relationshipScore: nextScore,
      interviewDisposition: deriveJournalistDisposition(nextScore, curMem.interactionStats),
      memories: [newMem, ...curMem.memories],
      lastInteractionSeason: nextState.season,
      lastInteractionRound: nextState.currentRound,
    });
    updatedJMem.recentBehaviorNote = describeJournalistBehavior(updatedJMem);
    nextJournalistMemories[jProfile.id] = updatedJMem;

    const oRel = nextOutletRelations[jProfile.outlet];
    if (oRel) {
      nextOutletRelations[jProfile.outlet] = {
        ...oRel,
        relationshipScore: clamp(
          oRel.relationshipScore + Math.trunc(shiftDelta / 2),
          10,
          95,
        ),
        articlesPublished:
          jProfile.id === leadJournalist.id
            ? oRel.articlesPublished + 1
            : oRel.articlesPublished,
        lastInteractionSeason: nextState.season,
        lastInteractionRound: nextState.currentRound,
      };
    }

    if (shiftDelta !== 0) {
      appliedEffects.push(
        `${jProfile.name} (${jProfile.outlet}): postura ${shiftDelta > 0 ? 'mais receptiva' : 'mais exigente'}`,
      );
    }
  }

  press.outletRelations = nextOutletRelations;
  press.journalistMemories = nextJournalistMemories;
  press.activeInterview = null;

  nextState = {
    ...nextState,
    newsFeed: prependNewsArticles(nextState.newsFeed, [publishedArticle]),
    pressAI: press,
  };

  // Register detected public statement/promise with Etapa 5 deadline & contradiction lifecycle
  const archivedStatementText =
    data.detectedStatementSummary?.trim() ||
    `Em ${getInterviewKindLabel(active.kind).toLowerCase()}, declarou: "${data.highlightedQuote.trim()}"`;

  if (archivedStatementText) {
    const reg = registerPublicStatementWithRepercussion(nextState, {
      source: active.kind === 'coletiva' ? 'coletiva' : 'entrevista',
      speaker: nextState.owner.name,
      topic: answeredQuestions[0]?.topic || getInterviewKindLabel(active.kind),
      statementSummary: archivedStatementText.slice(0, 195),
      isPromise: Boolean(data.detectedStatementSummary?.trim() && data.isPublicPromise),
      outlet: leadJournalist.outlet,
      journalistName: leadJournalist.name,
      explicitContradictionNote: data.contradictionDetected?.trim() || undefined,
    });
    nextState = reg.state;
    if (reg.contradictionReason) {
      appliedEffects.push(`Contradição registrada pela imprensa: ${reg.contradictionReason}`);
    }
  }

  // Mark addressed pending press repercussions & resurface counts
  const referencedTexts = answeredQuestions
    .map((q) => `${q.topic} ${q.referencesPastStatement || ''} ${q.answer || ''}`)
    .filter(Boolean);
  nextState = resolveAddressedRepercussionsAfterInterview(
    nextState,
    referencedTexts,
    involvedIds,
  );

  // Trigger grounded character reactions on the published interview article
  const charRes = applyNewsRepercussionOnCharacters(nextState, publishedArticle);
  nextState = charRes.state;
  for (const r of charRes.reactions) {
    appliedEffects.push(`${r.characterName}: ${r.effectNote}`);
  }

  const completedSession: PressInterviewSession = {
    ...active,
    status: 'concluida',
    questions: answeredQuestions,
    publishedArticleId: publishedArticle.id,
    publishedHeadline: publishedArticle.headline,
    repercussionSummary: data.repercussionSummary.trim(),
    appliedEffects,
    blockedAuthorityNote: repercussion.blockedAuthorityNote,
    modelUsed: modelUsed || active.modelUsed,
    estimatedTokens: (active.estimatedTokens || 0) + estimatedTokens,
  };

  nextState = {
    ...nextState,
    pressAI: {
      ...nextState.pressAI!,
      activeInterview: null,
      completedInterviews: [
        completedSession,
        ...nextState.pressAI!.completedInterviews,
      ].slice(0, MAX_COMPLETED_INTERVIEWS),
    },
  };

  return {
    ok: true,
    state: nextState,
    session: completedSession,
    publishedArticle,
    appliedEffects,
    blockedAuthorityNote: repercussion.blockedAuthorityNote,
  };
}

export async function submitPressInterviewAnswers(
  state: GameState,
  answersByQuestionId: Record<string, string>,
  options: PressAIRequestOptions = {},
): Promise<SubmitPressInterviewResult> {
  const migrated = migratePressAIState(state);
  const active = migrated.pressAI?.activeInterview;
  if (!active || active.status !== 'aberta') {
    return {
      ok: false,
      state: migrated,
      appliedEffects: [],
      error: {
        code: 'INVALID_REQUEST',
        message: 'Não há entrevista ou coletiva aberta para enviar respostas.',
        statusCode: 400,
        retryable: false,
        attempts: 0,
      },
    };
  }

  const missingAnswer = active.questions.some(
    (q) => !(answersByQuestionId[q.id] || '').trim(),
  );
  if (missingAnswer) {
    return {
      ok: false,
      state: migrated,
      appliedEffects: [],
      error: {
        code: 'INVALID_REQUEST',
        message: 'Responda todas as perguntas dos jornalistas antes de encerrar a entrevista.',
        statusCode: 400,
        retryable: false,
        attempts: 0,
      },
    };
  }

  const guard = captureAIRequestGuard(migrated, 'press_interview_publish', {
    careerSessionId: options.careerSessionId,
    interviewSessionId: active.id,
  });

  const now = options.nowMs ?? Date.now();
  const requester = options.requester ?? requestStructuredAI;
  const { payload } = buildPublishInterviewPromptPayload(
    migrated,
    active,
    answersByQuestionId,
  );

  const res = await requester<PressInterviewPublishAIResponse>(payload);
  if (!res.ok) {
    return {
      ok: false,
      state: migrated,
      appliedEffects: [],
      error: res.error,
    };
  }

  const interviewPublishPayload: PressInterviewPublishApplyPayload = {
    interviewSessionId: active.id,
    answersByQuestionId: { ...answersByQuestionId },
    data: res.data,
    modelUsed: res.model,
    estimatedTokens: res.usage.totalTokens,
    nowMs: now,
  };
  const applied = applyPublishedPressInterview(migrated, interviewPublishPayload);
  if (!applied.ok) {
    return {
      ok: false,
      state: migrated,
      appliedEffects: [],
      error: applied.error,
    };
  }

  return {
    ok: true,
    state: applied.state,
    guard,
    interviewPublishPayload,
    session: applied.session,
    publishedArticle: applied.publishedArticle,
    appliedEffects: applied.appliedEffects,
    blockedAuthorityNote: applied.blockedAuthorityNote,
    modelUsed: res.model,
    estimatedTokens: res.usage.totalTokens,
  };
}
