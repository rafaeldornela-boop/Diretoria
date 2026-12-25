import type {
  GameState,
  JournalistInteractionStats,
  JournalistMemoryState,
  NewsArticle,
  NewsOutlet,
  NewsVerificationStatus,
  PlayerMemoryEntry,
  PressAISystemState,
  PressCharacterReactionRecord,
  PressCorrectionRecord,
  PressEditorialLead,
  PressJournalistDisposition,
  PressMemoryEntry,
  PressOutletRelationState,
  PressPendingRepercussion,
  PressPromiseCategory,
  PressPublicStatementRecord,
  PressStatementBaselineSnapshot,
  PresidentMemoryItem,
  StaffAIMemoryEntry,
} from '../types/game';
import { evaluateAIActionProposals } from '../ai/aiActionGateway';
import { canExecuteMarketOperation } from './transferWindowRules';
import { isSeniorSquadPlayer } from './worldPopulationEngine';
import {
  getClubHistoricalSummary,
  getClubRivalrySnapshot,
} from './livingUniverseEngine';
import { formatMoney } from '../utils/format';

const MAX_PENDING_REPERCUSSIONS = 12;
const MAX_CORRECTION_HISTORY = 15;
const MAX_CHARACTER_REACTIONS = 15;
const MAX_PROCESSED_KEYS = 120;
const MAX_PUBLIC_STATEMENTS = 15;
const MAX_JOURNALIST_MEMORIES = 8;

const DEFAULT_OUTLET_CREDIBILITY: Record<NewsOutlet, number> = {
  'Gazeta do Gramado': 89,
  'Diário da Bola BR': 86,
  'Portal Mercado FC': 74,
  'Folha Regional': 82,
  'Arena 360': 78,
};

const OUTLET_LEAD_JOURNALIST: Record<NewsOutlet, { id: string; name: string }> = {
  'Gazeta do Gramado': { id: 'journ_gazeta', name: 'Henrique Bastos' },
  'Diário da Bola BR': { id: 'journ_diario', name: 'Patrícia Nogueira' },
  'Portal Mercado FC': { id: 'journ_mercado', name: 'Rodrigo Vasconcelos' },
  'Folha Regional': { id: 'journ_folha', name: 'Márcia Azevedo' },
  'Arena 360': { id: 'journ_arena', name: 'Eduardo Salles' },
};

const JOURNALIST_OUTLET: Record<string, { name: string; outlet: NewsOutlet; beats: string[] }> = {
  journ_gazeta: {
    name: 'Henrique Bastos',
    outlet: 'Gazeta do Gramado',
    beats: ['tática', 'desempenho coletivo', 'modelo de jogo'],
  },
  journ_diario: {
    name: 'Patrícia Nogueira',
    outlet: 'Diário da Bola BR',
    beats: ['diretoria', 'finanças', 'promessas públicas'],
  },
  journ_mercado: {
    name: 'Rodrigo Vasconcelos',
    outlet: 'Portal Mercado FC',
    beats: ['janela de transferências', 'contratos', 'reforços'],
  },
  journ_folha: {
    name: 'Márcia Azevedo',
    outlet: 'Folha Regional',
    beats: ['torcida local', 'cidade', 'categorias de base'],
  },
  journ_arena: {
    name: 'Eduardo Salles',
    outlet: 'Arena 360',
    beats: ['tabela', 'pressão por resultados', 'jogos grandes'],
  },
};

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function absRound(season: number, round: number): number {
  return season * 100 + round;
}

export function createDefaultInteractionStats(): JournalistInteractionStats {
  return {
    interviewsGranted: 0,
    interviewsDeclined: 0,
    exclusivesGranted: 0,
    verifiableInfoShared: 0,
    promisesFulfilled: 0,
    contradictionsCaught: 0,
    officialStatementsCovered: 0,
    tenseConferences: 0,
  };
}

export function deriveJournalistDisposition(
  relationshipScore: number,
  stats?: JournalistInteractionStats,
): PressJournalistDisposition {
  const s = stats || createDefaultInteractionStats();
  if (
    relationshipScore <= 38 ||
    s.contradictionsCaught >= 2 ||
    s.interviewsDeclined >= 3
  ) {
    return 'reticente';
  }
  if (
    relationshipScore <= 53 ||
    s.contradictionsCaught >= 1 ||
    s.tenseConferences >= 2 ||
    s.interviewsDeclined >= 2
  ) {
    return 'exigente';
  }
  if (
    relationshipScore >= 72 &&
    (s.exclusivesGranted >= 1 || s.promisesFulfilled >= 1 || s.interviewsGranted >= 2)
  ) {
    return 'receptivo';
  }
  return 'profissional';
}

export function getJournalistDispositionLabel(
  disposition?: PressJournalistDisposition,
): string {
  switch (disposition) {
    case 'receptivo':
      return 'Abertura editorial receptiva';
    case 'exigente':
      return 'Postura exigente e fiscalizadora';
    case 'reticente':
      return 'Desconfiança e cobrança dura';
    default:
      return 'Abordagem profissional independente';
  }
}

export function describeJournalistBehavior(mem?: JournalistMemoryState): string {
  if (!mem) {
    return 'Acompanha o clube de forma independente e observa a coerência das primeiras declarações.';
  }
  const s = mem.interactionStats || createDefaultInteractionStats();
  const disp = mem.interviewDisposition || deriveJournalistDisposition(mem.relationshipScore, s);

  if (disp === 'reticente') {
    if (s.contradictionsCaught > 0) {
      return 'Mantém arquivo rígido de declarações anteriores e costuma confrontar contradições já na primeira pergunta.';
    }
    if (s.interviewsDeclined > 0) {
      return 'Demonstra distância após recusas de entrevista; busca fontes paralelas e evita pautas amenas.';
    }
    return 'Adota linha editorial mais dura e exige dados concretos antes de dar crédito ao discurso da gestão.';
  }
  if (disp === 'exigente') {
    if (s.contradictionsCaught > 0) {
      return 'Atento à coerência entre promessas e resultados; retoma declarações passadas quando há cobrança.';
    }
    if (s.tenseConferences > 0) {
      return 'Após coletivas tensas, faz perguntas diretas e evita concessões diplomáticas.';
    }
    return 'Cobra prazos claros, critérios técnicos e transparência nas decisões da diretoria.';
  }
  if (disp === 'receptivo') {
    if (s.exclusivesGranted > 0) {
      return 'Valoriza o acesso em exclusivas e costuma ouvir o lado do clube antes de fechar matérias sensíveis.';
    }
    return 'Reconhece consistência entre discurso e prática, mantendo abertura para conversas aprofundadas.';
  }
  return 'Mantém cobertura equilibrada, pautada pelos acontecimentos reais do campo e da gestão.';
}

export function summarizeObservableInteractionHistory(
  stats?: JournalistInteractionStats,
): string {
  const s = stats || createDefaultInteractionStats();
  const parts: string[] = [];
  if (s.interviewsGranted > 0) {
    parts.push(`${s.interviewsGranted} entrevista${s.interviewsGranted > 1 ? 's' : ''} concedida${s.interviewsGranted > 1 ? 's' : ''}`);
  }
  if (s.exclusivesGranted > 0) {
    parts.push(`${s.exclusivesGranted} exclusiva${s.exclusivesGranted > 1 ? 's' : ''}`);
  }
  if (s.interviewsDeclined > 0) {
    parts.push(`${s.interviewsDeclined} recusa${s.interviewsDeclined > 1 ? 's' : ''}`);
  }
  if (s.promisesFulfilled > 0) {
    parts.push(`${s.promisesFulfilled} compromisso${s.promisesFulfilled > 1 ? 's' : ''} cumprido${s.promisesFulfilled > 1 ? 's' : ''}`);
  }
  if (s.contradictionsCaught > 0) {
    parts.push(`${s.contradictionsCaught} cobrança${s.contradictionsCaught > 1 ? 's' : ''} de coerência`);
  }
  if (s.officialStatementsCovered > 0) {
    parts.push(`${s.officialStatementsCovered} nota${s.officialStatementsCovered > 1 ? 's' : ''} acompanhada${s.officialStatementsCovered > 1 ? 's' : ''}`);
  }
  return parts.length > 0
    ? parts.join(' · ')
    : 'Primeiro ciclo de cobertura com a atual gestão';
}

export function getEffectiveOutletCredibility(
  outlet: NewsOutlet,
  outletRel?: PressOutletRelationState,
): number {
  const base = DEFAULT_OUTLET_CREDIBILITY[outlet] ?? 80;
  const adj = outletRel?.credibilityAdjustment ?? 0;
  return clamp(base + adj, 25, 98);
}

function isUnconfirmedMarketInquiry(article: NewsArticle): boolean {
  if (article.category !== 'mercado' || article.verifiedEventRef) return false;
  const text = `${article.headline} ${article.summary}`
    .toLowerCase()
    .replace(
      /(?:^|[\s,.;:(])(?:sem(?:\s+(?:qualquer|nenhuma|nenhum|uma|um))?|nenhuma|n[aã]o\s+(?:h[aá]|existe|houve|tem)(?:\s+(?:qualquer|nenhuma|nenhum|uma|um))?)\s+(?:proposta\s+(?:oficial|formal)|negocia[cç][aã]o\s+avan[cç]ada|transfer[eê]ncia\s+conclu[ií]da)/g,
      ' ',
    );
  const hasConfirmedDealCue =
    /(proposta oficial|proposta formal|negociação avançada|mercado fechado|venda oficial|anuncia|contrata|assinou|transferência concluída|empréstimo concluído|renova)/.test(
      text,
    );
  if (hasConfirmedDealCue) return false;
  return /(sondagem|sondado|monitora|monitorado|observa|desperta interesse|teria sondado|rumor|especulaç|oportunidade de ouro)/.test(
    text,
  );
}

export function resolveArticleVerificationStatus(
  article: NewsArticle,
): NewsVerificationStatus {
  if (article.verificationStatus) {
    return article.verificationStatus;
  }
  switch (article.editorialKind) {
    case 'especulacao':
      return 'especulacao';
    case 'analise':
      return 'analise';
    case 'opiniao':
      return 'opiniao';
    case 'noticia':
    case 'entrevista':
    case 'coletiva':
      return 'fato_confirmado';
    default:
      return isUnconfirmedMarketInquiry(article) ? 'especulacao' : 'fato_confirmado';
  }
}

export function getVerificationStatusLabel(status: NewsVerificationStatus): string {
  switch (status) {
    case 'fato_confirmado':
      return 'Fato confirmado';
    case 'analise':
      return 'Análise editorial';
    case 'opiniao':
      return 'Coluna de opinião';
    case 'especulacao':
      return 'Especulação não confirmada';
    case 'desmentida':
      return 'Informação desmentida';
    case 'corrigida':
      return 'Errata publicada';
  }
}

/**
 * Ensures speculation NEVER auto-promotes into a confirmed fact.
 */
export function enforceSpeculationBoundary(article: NewsArticle): NewsArticle {
  if (
    article.editorialKind === 'especulacao' &&
    article.verificationStatus !== 'desmentida' &&
    article.verificationStatus !== 'corrigida'
  ) {
    return {
      ...article,
      verificationStatus: 'especulacao',
      isBreaking: false,
    };
  }
  return {
    ...article,
    verificationStatus: resolveArticleVerificationStatus(article),
  };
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

export function captureStatementBaseline(
  state: GameState,
): PressStatementBaselineSnapshot {
  const club = state.clubs[state.userClubId];
  const { rank } = getUserRankAndStanding(state);
  const squad = Object.values(state.players).filter(
    (p) => p.clubId === club.id && isSeniorSquadPlayer(p),
  );
  const youthAppearances = squad
    .filter((p) => p.age <= 21)
    .reduce((acc, p) => acc + (p.seasonStats?.matches || 0), 0);
  const incomingMoves = (state.autonomousMarket?.moves || []).filter(
    (m) => m.toClubId === club.id,
  ).length;

  return {
    formation: club.tactics.formation,
    mentality: club.tactics.mentality,
    squadSize: squad.length,
    rank,
    coachName: state.owner.coach.name,
    moveCount: incomingMoves,
    youthAppearances,
  };
}

function addProcessedKey(keys: string[] | undefined, key: string): string[] {
  const list = Array.isArray(keys) ? keys : [];
  if (list.includes(key)) return list;
  return [key, ...list].slice(0, MAX_PROCESSED_KEYS);
}

function hasProcessedKey(press: PressAISystemState | undefined, key: string): boolean {
  return Boolean(press?.processedRepercussionKeys?.includes(key));
}

function appendJournalistMemoryRaw(
  mem: JournalistMemoryState,
  entry: PressMemoryEntry,
): JournalistMemoryState {
  const nextMemories = [
    entry,
    ...mem.memories.filter((m) => m.id !== entry.id),
  ];
  if (nextMemories.length <= MAX_JOURNALIST_MEMORIES) {
    return {
      ...mem,
      memories: nextMemories,
    };
  }
  const retained = nextMemories.slice(0, MAX_JOURNALIST_MEMORIES);
  const evicted = nextMemories.slice(MAX_JOURNALIST_MEMORIES);
  const extra = evicted
    .map((e) => `T${e.season}R${e.round}: ${e.summary.replace(/\.+$/, '')}`)
    .join(' | ');
  const combined = [mem.compactedArchiveSummary, extra].filter(Boolean).join(' | ');
  return {
    ...mem,
    memories: retained,
    compactedArchiveSummary:
      combined.length > 480 ? combined.slice(combined.length - 480) : combined,
    totalCompactedCount: (mem.totalCompactedCount || 0) + evicted.length,
  };
}

export type JournalistInteractionEventKind =
  | 'interview_granted'
  | 'interview_declined'
  | 'exclusive_granted'
  | 'verifiable_info_shared'
  | 'promise_fulfilled'
  | 'contradiction_caught'
  | 'official_statement'
  | 'tense_conference';

export function recordJournalistInteractionEvent(
  state: GameState,
  journalistId: string,
  eventKind: JournalistInteractionEventKind,
  note?: string,
): GameState {
  const press = state.pressAI;
  if (!press) return state;
  const cur = press.journalistMemories[journalistId];
  if (!cur) return state;

  const stats: JournalistInteractionStats = {
    ...createDefaultInteractionStats(),
    ...(cur.interactionStats || {}),
  };

  let scoreDelta = 0;
  let memCategory: PressMemoryEntry['category'] = 'relacao';
  let sentiment: PressMemoryEntry['sentiment'] = 'neutro';
  let defaultSummary = '';

  switch (eventKind) {
    case 'interview_granted':
      stats.interviewsGranted += 1;
      scoreDelta = 2;
      memCategory = 'entrevista';
      sentiment = 'positivo';
      defaultSummary = 'Atendeu à imprensa em entrevista oficial.';
      break;
    case 'exclusive_granted':
      stats.interviewsGranted += 1;
      stats.exclusivesGranted += 1;
      scoreDelta = 4;
      memCategory = 'entrevista';
      sentiment = 'positivo';
      defaultSummary = 'Concedeu entrevista exclusiva à redação.';
      break;
    case 'interview_declined':
      stats.interviewsDeclined += 1;
      scoreDelta = -3;
      memCategory = 'relacao';
      sentiment = 'negativo';
      defaultSummary = 'Encerrou ou recusou entrevista antes de responder às perguntas.';
      break;
    case 'verifiable_info_shared':
      stats.verifiableInfoShared += 1;
      scoreDelta = 2;
      memCategory = 'declaracao';
      sentiment = 'positivo';
      defaultSummary = 'Apresentou dados verificáveis e esclarecimento objetivo à redação.';
      break;
    case 'promise_fulfilled':
      stats.promisesFulfilled += 1;
      scoreDelta = 3;
      memCategory = 'promessa_publica';
      sentiment = 'positivo';
      defaultSummary = 'Cumpriu compromisso público assumido anteriormente.';
      break;
    case 'contradiction_caught':
      stats.contradictionsCaught += 1;
      scoreDelta = -4;
      memCategory = 'contradicao';
      sentiment = 'negativo';
      defaultSummary = 'Registrou contradição ou promessa pública não cumprida pela gestão.';
      break;
    case 'official_statement':
      stats.officialStatementsCovered += 1;
      scoreDelta = 0;
      memCategory = 'declaracao';
      sentiment = 'neutro';
      defaultSummary = 'Acompanhou nota oficial emitida pela diretoria.';
      break;
    case 'tense_conference':
      stats.tenseConferences += 1;
      scoreDelta = -2;
      memCategory = 'polemica';
      sentiment = 'negativo';
      defaultSummary = 'Clima tenso durante sabatina na sala de imprensa.';
      break;
  }

  const nextScore = clamp(cur.relationshipScore + scoreDelta, 10, 95);
  const nextDisposition = deriveJournalistDisposition(nextScore, stats);
  const updatedBase: JournalistMemoryState = {
    ...cur,
    relationshipScore: nextScore,
    interactionStats: stats,
    interviewDisposition: nextDisposition,
    trackedBeats:
      cur.trackedBeats && cur.trackedBeats.length > 0
        ? cur.trackedBeats
        : JOURNALIST_OUTLET[journalistId]?.beats || [],
    lastInteractionSeason: state.season,
    lastInteractionRound: state.currentRound,
  };
  updatedBase.recentBehaviorNote = describeJournalistBehavior(updatedBase);

  const shouldAddMemory = Boolean(note?.trim()) || eventKind === 'interview_declined';
  const finalMem = shouldAddMemory
    ? appendJournalistMemoryRaw(updatedBase, {
        id: `pmem_evt_${journalistId}_${eventKind}_s${state.season}_r${state.currentRound}_${cur.memories.length}`,
        season: state.season,
        round: state.currentRound,
        category: memCategory,
        summary: (note?.trim() || defaultSummary).slice(0, 195),
        sentiment,
        importance:
          eventKind === 'contradiction_caught' || eventKind === 'promise_fulfilled'
            ? 8
            : 6,
      })
    : updatedBase;

  const outletRel = press.outletRelations[cur.outlet];
  const nextOutletRelations = outletRel
    ? {
        ...press.outletRelations,
        [cur.outlet]: {
          ...outletRel,
          relationshipScore: clamp(
            outletRel.relationshipScore + Math.trunc(scoreDelta / 2),
            10,
            95,
          ),
          lastInteractionSeason: state.season,
          lastInteractionRound: state.currentRound,
        },
      }
    : press.outletRelations;

  return {
    ...state,
    pressAI: {
      ...press,
      outletRelations: nextOutletRelations,
      journalistMemories: {
        ...press.journalistMemories,
        [journalistId]: finalMem,
      },
    },
  };
}

function appendPresidentMemoryIfPresent(
  state: GameState,
  summary: string,
  sentiment: 'positivo' | 'neutro' | 'negativo',
  importance: number,
  trustDelta: number,
): GameState {
  if (!state.clubPresident) return state;
  const pres = state.clubPresident;
  const item: PresidentMemoryItem = {
    id: `pres_press_s${state.season}_r${state.currentRound}_${pres.memory.relevantConversations.length + 1}`,
    season: state.season,
    round: state.currentRound,
    category: 'institucional',
    summary: summary.slice(0, 200),
    sentiment,
    importance,
  };
  const nextTrust = clamp(pres.relationship.trustLevel + trustDelta, 10, 100);
  return {
    ...state,
    clubPresident: {
      ...pres,
      relationship: {
        ...pres.relationship,
        trustLevel: nextTrust,
      },
      memory: {
        ...pres.memory,
        relevantConversations: [
          item,
          ...pres.memory.relevantConversations.filter((m) => m.summary !== item.summary),
        ].slice(0, 10),
      },
    },
  };
}

function appendCoachStaffMemoryIfPresent(
  state: GameState,
  summary: string,
  sentiment: 'positivo' | 'neutro' | 'negativo',
  importance: number,
): GameState {
  if (!state.staffAI?.conversations?.coach_main) return state;
  const conv = state.staffAI.conversations.coach_main;
  const mem: StaffAIMemoryEntry = {
    id: `staff_press_s${state.season}_r${state.currentRound}_${conv.memories.length + 1}`,
    season: state.season,
    round: state.currentRound,
    category: 'avaliacao',
    summary: summary.slice(0, 200),
    sentiment,
    importance,
  };
  return {
    ...state,
    staffAI: {
      ...state.staffAI,
      conversations: {
        ...state.staffAI.conversations,
        coach_main: {
          ...conv,
          memories: [mem, ...conv.memories].slice(0, 10),
        },
      },
    },
  };
}

function pushPendingRepercussion(
  press: PressAISystemState,
  item: PressPendingRepercussion,
): PressAISystemState {
  const existing = press.pendingRepercussions || [];
  if (existing.some((p) => p.dedupeKey === item.dedupeKey)) {
    return press;
  }
  return {
    ...press,
    pendingRepercussions: [item, ...existing].slice(0, MAX_PENDING_REPERCUSSIONS),
  };
}

function pushCharacterReaction(
  press: PressAISystemState,
  reaction: PressCharacterReactionRecord,
): PressAISystemState {
  const existing = press.characterReactions || [];
  if (existing.some((r) => r.dedupeKey === reaction.dedupeKey)) {
    return press;
  }
  return {
    ...press,
    characterReactions: [reaction, ...existing].slice(0, MAX_CHARACTER_REACTIONS),
  };
}

export function inferPromiseCategory(
  topic: string,
  summary: string,
): PressPromiseCategory {
  const text = `${topic} ${summary}`.toLowerCase();
  if (/(reforç|contrat|mercado|janela|atacante|zagueiro|meia|goleiro)/.test(text)) {
    return 'reforco_elenco';
  }
  if (/(tátic|formaç|esquema|postura ofensiva|mudar o jeito|sistema de jogo)/.test(text)) {
    return 'mudanca_tatica';
  }
  if (/(técnico|treinador|comissão|respaldo|prestígio|permanência no cargo)/.test(text)) {
    return 'respaldo_tecnico';
  }
  if (/(não vend|permanência|ficar no clube|inegociável|segurar)/.test(text)) {
    return 'permanencia_jogador';
  }
  if (/(base|garoto|jovens|sub-20|formados|crias)/.test(text)) {
    return 'espaco_base';
  }
  if (/(título|g4|g-4|acesso|libertadores|brigar em cima|meta|classifica)/.test(text)) {
    return 'meta_esportiva';
  }
  return 'geral';
}

function statementsConflict(
  older: PressPublicStatementRecord,
  newerText: string,
  newerTopic: string,
  newerCategory?: PressPromiseCategory,
): string | null {
  if (older.status !== 'ativa') return null;
  const oldLower = `${older.topic} ${older.statementSummary}`.toLowerCase();
  const newLower = `${newerTopic} ${newerText}`.toLowerCase();
  const oldCat = older.promiseCategory || inferPromiseCategory(older.topic, older.statementSummary);
  const newCat = newerCategory || inferPromiseCategory(newerTopic, newerText);

  // 1. Backing coach vs public criticism/questioning coach continuity
  if (
    oldCat === 'respaldo_tecnico' &&
    /(cobrança pública|pression|avaliar o comando|mudança no comando|troca de técnico|insatisfeito com o trabalho|sem paciência|cobrou entrega imediata)/.test(
      newLower,
    )
  ) {
    return `Antes havia dado respaldo total ao técnico (T${older.season}R${older.round}), mas mudou o tom para cobrança aberta.`;
  }

  // 2. Market reinforcement promise vs austerity/no-signings declaration
  if (
    oldCat === 'reforco_elenco' &&
    /(não vamos contratar|sem reforços|elenco fechado|não haverá contratações|frear gastos|nenhum reforço)/.test(
      newLower,
    )
  ) {
    return `Prometeu reforços anteriormente (T${older.season}R${older.round}), mas agora declarou que o elenco está fechado ou sem contratações.`;
  }

  // 3. Player stay promise vs placing player as negotiable/saleable
  if (
    oldCat === 'permanencia_jogador' &&
    /(aberto a propostas|pode ser negociado|vamos vender|negociável|saída possível)/.test(
      newLower,
    )
  ) {
    return `Garantiu a permanência do atleta (T${older.season}R${older.round}), mas passou a admitir negociação.`;
  }

  // 4. High sporting goal vs downplaying ambitions
  if (
    oldCat === 'meta_esportiva' &&
    /(título|g4|g-4|brigar em cima|acesso)/.test(oldLower) &&
    /(apenas permanecer|escapar do rebaixamento|sem brigar por título|baixar a expectativa|ano de transição)/.test(
      newLower,
    )
  ) {
    return `Recuou na meta esportiva anunciada na T${older.season}R${older.round}.`;
  }

  // 5. Same category explicit negation reversal
  if (
    oldCat === newCat &&
    oldCat === 'mudanca_tatica' &&
    /(manter o mesmo esquema|não vamos mudar nada|sem alteração tática)/.test(newLower)
  ) {
    return `Havia sinalizado mudança tática na T${older.season}R${older.round}, mas voltou atrás publicamente.`;
  }

  return null;
}

export interface RegisterPublicStatementParams {
  source: 'coletiva' | 'entrevista' | 'nota_oficial';
  speaker?: string;
  topic: string;
  statementSummary: string;
  isPromise: boolean;
  promiseCategory?: PressPromiseCategory;
  deadlineRoundsFromNow?: number;
  targetEntityId?: string;
  targetEntityName?: string;
  outlet?: NewsOutlet;
  journalistId?: string;
  journalistName?: string;
  explicitContradictionNote?: string;
}

export interface RegisterPublicStatementResult {
  state: GameState;
  statement: PressPublicStatementRecord;
  contradictedStatement?: PressPublicStatementRecord;
  contradictionReason?: string;
}

/**
 * Registers a structured public statement/promise with verifiable baseline and deadline,
 * automatically detecting contradictions with active prior statements.
 */
export function registerPublicStatementWithRepercussion(
  state: GameState,
  params: RegisterPublicStatementParams,
): RegisterPublicStatementResult {
  const press = state.pressAI;
  if (!press) {
    const fallbackStmt: PressPublicStatementRecord = {
      id: `stmt_s${state.season}_r${state.currentRound}`,
      season: state.season,
      round: state.currentRound,
      source: params.source,
      speaker: params.speaker || state.owner.name,
      topic: params.topic,
      statementSummary: params.statementSummary.slice(0, 210),
      isPromise: params.isPromise,
      status: 'ativa',
    };
    return { state, statement: fallbackStmt };
  }

  const category =
    params.promiseCategory ||
    inferPromiseCategory(params.topic, params.statementSummary);
  const deadlineSpan = params.isPromise
    ? Math.max(2, Math.min(12, params.deadlineRoundsFromNow ?? (category === 'mudanca_tatica' ? 2 : 4)))
    : undefined;
  const rawDeadlineRound = deadlineSpan
    ? state.currentRound + deadlineSpan
    : undefined;
  const deadlineSeason =
    rawDeadlineRound !== undefined
      ? rawDeadlineRound > state.totalRounds
        ? state.season + 1
        : state.season
      : undefined;
  const deadlineRound =
    rawDeadlineRound !== undefined
      ? rawDeadlineRound > state.totalRounds
        ? rawDeadlineRound - state.totalRounds
        : rawDeadlineRound
      : undefined;

  const outlet: NewsOutlet = params.outlet || 'Diário da Bola BR';
  const leadJ = OUTLET_LEAD_JOURNALIST[outlet];
  const journalistName = params.journalistName || leadJ.name;

  const newStatement: PressPublicStatementRecord = {
    id: `stmt_${params.source}_s${state.season}_r${state.currentRound}_${press.publicStatements.length + 1}`,
    season: state.season,
    round: state.currentRound,
    source: params.source,
    speaker: params.speaker || state.owner.name,
    topic: params.topic,
    statementSummary: params.statementSummary.slice(0, 210),
    isPromise: params.isPromise,
    status: 'ativa',
    outlet,
    journalistName,
    promiseCategory: category,
    deadlineSeason,
    deadlineRound,
    targetEntityId: params.targetEntityId,
    targetEntityName: params.targetEntityName,
    baselineSnapshot: params.isPromise ? captureStatementBaseline(state) : undefined,
    resurfacedCount: 0,
  };

  let contradictedStatement: PressPublicStatementRecord | undefined;
  let contradictionReason: string | undefined;

  const nextStatements = press.publicStatements.map((old) => {
    if (contradictedStatement) return old;
    const conflict =
      params.explicitContradictionNote?.trim() && old.status === 'ativa'
        ? params.explicitContradictionNote.trim()
        : statementsConflict(old, params.statementSummary, params.topic, category);
    if (conflict) {
      contradictionReason = conflict;
      contradictedStatement = {
        ...old,
        status: 'contradita',
        evaluationNote: conflict,
        evaluatedSeason: state.season,
        evaluatedRound: state.currentRound,
      };
      return contradictedStatement;
    }
    return old;
  });

  let nextPress: PressAISystemState = {
    ...press,
    publicStatements: [newStatement, ...nextStatements].slice(0, MAX_PUBLIC_STATEMENTS),
  };

  let nextState: GameState = {
    ...state,
    pressAI: nextPress,
  };

  // Trigger deduplicated contradiction repercussion if detected
  if (contradictedStatement && contradictionReason) {
    const dedupeKey = `stmt_contradict:${contradictedStatement.id}`;
    if (!hasProcessedKey(nextState.pressAI, dedupeKey)) {
      nextPress = {
        ...nextState.pressAI!,
        processedRepercussionKeys: addProcessedKey(
          nextState.pressAI!.processedRepercussionKeys,
          dedupeKey,
        ),
        publicPressureIndex: clamp(nextState.pressAI!.publicPressureIndex + 4, 10, 95),
      };
      nextPress = pushPendingRepercussion(nextPress, {
        id: `rep_contr_${contradictedStatement.id}`,
        dedupeKey,
        kind: 'contradicao',
        season: state.season,
        round: state.currentRound,
        headline: `Contradição apontada: ${contradictedStatement.topic}`,
        summary: contradictionReason,
        outlet: 'Diário da Bola BR',
        journalistId: 'journ_diario',
        journalistName: 'Patrícia Nogueira',
        relatedStatementId: contradictedStatement.id,
        affectedCharacterType: 'president',
        affectedCharacterId: 'owner',
        affectedCharacterName: state.owner.name,
        status: 'pendente',
        suggestedActionLabel: 'Esclarecer em coletiva',
      });
      nextPress = pushCharacterReaction(nextPress, {
        id: `creact_contr_${contradictedStatement.id}`,
        dedupeKey: `creact:${dedupeKey}`,
        season: state.season,
        round: state.currentRound,
        characterType: 'president',
        characterId: 'owner',
        characterName: state.owner.name,
        sourceStatementId: contradictedStatement.id,
        summary: `A imprensa confrontou a mudança de discurso sobre "${contradictedStatement.topic}".`,
        effectNote: 'Cobrança editorial registrada para futuras coletivas',
      });
      nextState = { ...nextState, pressAI: nextPress };
      nextState = recordJournalistInteractionEvent(
        nextState,
        'journ_diario',
        'contradiction_caught',
        `Anotou contradição pública sobre "${contradictedStatement.topic}": ${contradictionReason}`,
      );
      nextState = appendPresidentMemoryIfPresent(
        nextState,
        `Imprensa apontou contradição em relação à declaração anterior sobre "${contradictedStatement.topic}".`,
        'negativo',
        7,
        -2,
      );
    }
  }

  return {
    state: nextState,
    statement: newStatement,
    contradictedStatement,
    contradictionReason,
  };
}

export interface EvaluatePromisesResult {
  state: GameState;
  fulfilledIds: string[];
  brokenIds: string[];
  conditionChangedIds: string[];
}

/**
 * Deterministically evaluates active public promises against real GameState and deadlines.
 * - NEVER marks a promise broken before its deadline.
 * - Respects justified condition changes (window closed, emergency balance crisis, release clause, coach change).
 * - Deduplicates every consequence via processedRepercussionKeys.
 */
export function evaluatePublicPromisesForRound(
  state: GameState,
): EvaluatePromisesResult {
  const press = state.pressAI;
  if (!press || press.publicStatements.length === 0) {
    return { state, fulfilledIds: [], brokenIds: [], conditionChangedIds: [] };
  }

  const club = state.clubs[state.userClubId];
  const { rank, totalClubs } = getUserRankAndStanding(state);
  const currentAbs = absRound(state.season, state.currentRound);
  const squad = Object.values(state.players).filter(
    (p) => p.clubId === club.id && isSeniorSquadPlayer(p),
  );
  const currentIncomingMoves = (state.autonomousMarket?.moves || []).filter(
    (m) => m.toClubId === club.id,
  ).length;
  const currentYouthApps = squad
    .filter((p) => p.age <= 21)
    .reduce((acc, p) => acc + (p.seasonStats?.matches || 0), 0);

  const fulfilledIds: string[] = [];
  const brokenIds: string[] = [];
  const conditionChangedIds: string[] = [];

  let nextState = state;
  const updatedStatements: PressPublicStatementRecord[] = [];

  for (const stmt of press.publicStatements) {
    if (!stmt.isPromise || stmt.status !== 'ativa') {
      updatedStatements.push(stmt);
      continue;
    }

    const category = stmt.promiseCategory || inferPromiseCategory(stmt.topic, stmt.statementSummary);
    const deadlineSeason = stmt.deadlineSeason ?? stmt.season;
    const deadlineRound = stmt.deadlineRound ?? Math.min(state.totalRounds, stmt.round + 4);
    const deadlineAbs = absRound(deadlineSeason, deadlineRound);
    const isPastOrAtDeadline = currentAbs >= deadlineAbs;
    const baseline = stmt.baselineSnapshot || {};

    let outcome: 'ativa' | 'cumprida' | 'descumprida' | 'condicao_alterada' = 'ativa';
    let note = '';
    let reporterId: string;
    let reporterOutlet: NewsOutlet;

    switch (category) {
      case 'reforco_elenco': {
        reporterId = 'journ_mercado';
        reporterOutlet = 'Portal Mercado FC';
        const baseMoves = baseline.moveCount ?? 0;
        const hasNewSigning =
          currentIncomingMoves > baseMoves ||
          (baseline.squadSize !== undefined && squad.length > baseline.squadSize);
        if (hasNewSigning) {
          outcome = 'cumprida';
          note = 'Reforço concretizado no mercado dentro do prazo anunciado.';
        } else if (isPastOrAtDeadline) {
          const windowCheck = canExecuteMarketOperation(state, 'transfer');
          if (club.balance < 0 || (!windowCheck.allowed && club.transferBudget < 500_000)) {
            outcome = 'condicao_alterada';
            note =
              club.balance < 0
                ? 'Cenário financeiro apertado impediu novos investimentos na janela.'
                : 'Janela de transferências fechada alterou o calendário de reforços.';
          } else {
            outcome = 'descumprida';
            note = 'Prazo encerrado sem a chegada de reforços prometidos à torcida.';
          }
        }
        break;
      }

      case 'mudanca_tatica': {
        reporterId = 'journ_gazeta';
        reporterOutlet = 'Gazeta do Gramado';
        const changedTactics =
          (baseline.formation && club.tactics.formation !== baseline.formation) ||
          (baseline.mentality && club.tactics.mentality !== baseline.mentality);
        if (changedTactics) {
          outcome = 'cumprida';
          note = `Mudança tática observada em campo (${club.tactics.formation} · ${club.tactics.mentality}).`;
        } else if (isPastOrAtDeadline) {
          if (baseline.coachName && state.owner.coach.name !== baseline.coachName) {
            outcome = 'condicao_alterada';
            note = 'Troca no comando técnico redefiniu o planejamento tático.';
          } else {
            outcome = 'descumprida';
            note = 'A equipe manteve o mesmo desenho tático após o prazo prometido.';
          }
        }
        break;
      }

      case 'respaldo_tecnico': {
        reporterId = 'journ_diario';
        reporterOutlet = 'Diário da Bola BR';
        if (baseline.coachName && state.owner.coach.name !== baseline.coachName) {
          outcome = 'descumprida';
          note = `O técnico ${baseline.coachName} deixou o cargo mesmo após respaldo público da diretoria.`;
        } else if (isPastOrAtDeadline) {
          outcome = 'cumprida';
          note = `Diretoria sustentou ${state.owner.coach.name} no comando durante todo o período.`;
        }
        break;
      }

      case 'permanencia_jogador': {
        reporterId = 'journ_mercado';
        reporterOutlet = 'Portal Mercado FC';
        const target = stmt.targetEntityId ? state.players[stmt.targetEntityId] : undefined;
        if (target && target.clubId !== club.id) {
          const exitMove = (state.autonomousMarket?.moves || []).find(
            (m) => m.playerId === target.id && m.fromClubId === club.id,
          );
          const forcedByClause = Boolean(
            exitMove && /(cláusula|rescis|fim de contrato|livre)/i.test(exitMove.rationale),
          );
          if (forcedByClause) {
            outcome = 'condicao_alterada';
            note = `Saída de ${target.name} ocorreu por cláusula ou término de contrato, fora do controle direto da diretoria.`;
          } else {
            outcome = 'descumprida';
            note = `${target.name} foi negociado apesar da garantia pública de permanência.`;
          }
        } else if (isPastOrAtDeadline) {
          outcome = 'cumprida';
          note = target
            ? `${target.name} permaneceu no elenco conforme assegurado à imprensa.`
            : 'Elenco principal preservado dentro do prazo prometido.';
        }
        break;
      }

      case 'espaco_base': {
        reporterId = 'journ_folha';
        reporterOutlet = 'Folha Regional';
        const baseApps = baseline.youthAppearances ?? 0;
        if (currentYouthApps >= baseApps + 2) {
          outcome = 'cumprida';
          note = 'Jovens da base ganharam minutagem real nas partidas recentes.';
        } else if (isPastOrAtDeadline) {
          const healthyYouth = squad.filter(
            (p) => p.age <= 21 && (p.activeInjury?.roundsRemaining ?? 0) === 0,
          );
          if (healthyYouth.length === 0) {
            outcome = 'condicao_alterada';
            note = 'Ausência de jovens disponíveis em condições físicas alterou o plano de base.';
          } else {
            outcome = 'descumprida';
            note = 'Jovens da base seguiram sem espaço efetivo após o prazo anunciado.';
          }
        }
        break;
      }

      case 'meta_esportiva': {
        reporterId = 'journ_arena';
        reporterOutlet = 'Arena 360';
        if (isPastOrAtDeadline) {
          const improvedRank =
            rank !== null &&
            ((baseline.rank != null && rank < baseline.rank) ||
              (totalClubs > 0 && rank <= Math.ceil(totalClubs / 2)));
          if (improvedRank) {
            outcome = 'cumprida';
            note = `Equipe respondeu na tabela (${rank}º lugar), sustentando a meta anunciada.`;
          } else {
            outcome = 'descumprida';
            note = `Desempenho na tabela (${rank ? `${rank}º lugar` : 'abaixo do esperado'}) ficou aquém da meta prometida.`;
          }
        }
        break;
      }

      case 'geral':
      default: {
        reporterId = 'journ_diario';
        reporterOutlet = 'Diário da Bola BR';
        if (isPastOrAtDeadline) {
          outcome = 'condicao_alterada';
          note = 'Prazo editorial encerrado; pauta arquivada pela redação.';
        }
        break;
      }
    }

    if (outcome === 'ativa') {
      updatedStatements.push(stmt);
      continue;
    }

    const updatedStmt: PressPublicStatementRecord = {
      ...stmt,
      status: outcome,
      evaluationNote: note,
      evaluatedSeason: state.season,
      evaluatedRound: state.currentRound,
    };
    updatedStatements.push(updatedStmt);

    const dedupeKey = `promise_eval:${stmt.id}:${outcome}`;
    if (hasProcessedKey(nextState.pressAI, dedupeKey)) {
      continue;
    }

    let curPress: PressAISystemState = {
      ...nextState.pressAI!,
      processedRepercussionKeys: addProcessedKey(
        nextState.pressAI!.processedRepercussionKeys,
        dedupeKey,
      ),
    };

    if (outcome === 'cumprida') {
      fulfilledIds.push(stmt.id);
      curPress.publicPressureIndex = clamp(curPress.publicPressureIndex - 2, 10, 95);
      nextState = { ...nextState, pressAI: curPress };
      nextState = recordJournalistInteractionEvent(
        nextState,
        reporterId,
        'promise_fulfilled',
        `Compromisso público cumprido (${stmt.topic}): ${note}`,
      );
      nextState = appendPresidentMemoryIfPresent(
        nextState,
        `Imprensa reconheceu cumprimento do compromisso sobre "${stmt.topic}".`,
        'positivo',
        6,
        1,
      );
    } else if (outcome === 'descumprida') {
      brokenIds.push(stmt.id);
      curPress.publicPressureIndex = clamp(curPress.publicPressureIndex + 4, 10, 95);
      const journalistName = OUTLET_LEAD_JOURNALIST[reporterOutlet].name;
      curPress = pushPendingRepercussion(curPress, {
        id: `rep_broken_${stmt.id}`,
        dedupeKey,
        kind: 'promessa_descumprida',
        season: state.season,
        round: state.currentRound,
        headline: `Cobrança editorial: ${stmt.topic}`,
        summary: note,
        outlet: reporterOutlet,
        journalistId: reporterId,
        journalistName,
        relatedStatementId: stmt.id,
        affectedCharacterType: 'president',
        affectedCharacterId: 'owner',
        affectedCharacterName: state.owner.name,
        status: 'pendente',
        suggestedActionLabel: 'Responder à imprensa',
      });
      curPress = pushCharacterReaction(curPress, {
        id: `creact_broken_${stmt.id}`,
        dedupeKey: `creact:${dedupeKey}`,
        season: state.season,
        round: state.currentRound,
        characterType: 'president',
        characterId: 'owner',
        characterName: state.owner.name,
        sourceStatementId: stmt.id,
        summary: `${journalistName} (${reporterOutlet}) abriu cobrança sobre o compromisso "${stmt.topic}".`,
        effectNote: 'Pressão editorial elevada; setoristas retomarão o tema em coletivas',
      });
      nextState = { ...nextState, pressAI: curPress };
      nextState = recordJournalistInteractionEvent(
        nextState,
        reporterId,
        'contradiction_caught',
        `Promessa não cumprida após o prazo (${stmt.topic}): ${note}`,
      );
      nextState = appendPresidentMemoryIfPresent(
        nextState,
        `Cobrança na imprensa por compromisso não cumprido (${stmt.topic}): ${note}`,
        'negativo',
        8,
        -2,
      );
    } else {
      conditionChangedIds.push(stmt.id);
      nextState = { ...nextState, pressAI: curPress };
    }
  }

  return {
    state: {
      ...nextState,
      pressAI: {
        ...nextState.pressAI!,
        publicStatements: updatedStatements,
      },
    },
    fulfilledIds,
    brokenIds,
    conditionChangedIds,
  };
}

export interface CharacterNewsRepercussionResult {
  state: GameState;
  reactions: PressCharacterReactionRecord[];
}

/**
 * Generates grounded, bounded, deduplicated character reactions to a real news article.
 * - Only affects characters genuinely linked to the article (never unrelated characters).
 * - Speculation NEVER causes unfair morale/trust penalties or mutates contracts/attributes.
 */
export function applyNewsRepercussionOnCharacters(
  state: GameState,
  article: NewsArticle,
): CharacterNewsRepercussionResult {
  const press = state.pressAI;
  if (!press) return { state, reactions: [] };
  if (article.relatedClubId && article.relatedClubId !== state.userClubId) {
    return { state, reactions: [] };
  }

  const dedupeBase = `news_react:${article.id}`;
  if (hasProcessedKey(press, dedupeBase)) {
    return { state, reactions: [] };
  }

  const verification = resolveArticleVerificationStatus(article);
  const isSpeculation = verification === 'especulacao';
  const textLower = `${article.headline} ${article.summary}`.toLowerCase();
  const isCritical =
    /(crise|pressão|cobrança|question|derrota|tropeço|tensão|desgaste|alerta|baixo|reclama)/.test(
      textLower,
    );
  const isPraise =
    /(brilha|destaque|vitória|embal|lider|elogio|confiança|respaldo|triunfo|festa)/.test(
      textLower,
    );

  let nextState = state;
  let nextPress: PressAISystemState = {
    ...press,
    processedRepercussionKeys: addProcessedKey(press.processedRepercussionKeys, dedupeBase),
  };
  const newReactions: PressCharacterReactionRecord[] = [];
  const actorIds: string[] = [];

  // 1. Player reaction (ONLY if article explicitly references a real player in user's club)
  if (article.relatedPlayerId) {
    const player = nextState.players[article.relatedPlayerId];
    if (player && player.clubId === nextState.userClubId) {
      const moraleDelta = isSpeculation ? 0 : isPraise ? 1 : isCritical ? -1 : 0;
      const summary = isSpeculation
        ? `${player.name} tomou ciência das especulações publicadas pelo ${article.outlet}, mantendo rotina normal de treinos.`
        : isPraise
          ? `${player.name} recebeu com motivação o reconhecimento da imprensa (${article.outlet}) pelo desempenho recente.`
          : isCritical
            ? `${player.name} sentiu o peso das críticas publicadas pelo ${article.outlet} após o momento recente.`
            : `${player.name} acompanhou a repercussão de seu nome na cobertura do ${article.outlet}.`;

      const effectNote = isSpeculation
        ? 'Especulação sem confirmação oficial — sem impacto esportivo direto'
        : moraleDelta > 0
          ? 'Moral +1 e registro na memória do atleta'
          : moraleDelta < 0
            ? 'Moral -1 e registro na memória do atleta'
            : 'Registrado na memória contextual do atleta';

      if (!isSpeculation) {
        const nextPlayer = {
          ...player,
          morale: clamp(player.morale + moraleDelta, 20, 100),
        };

        if (player.behavior) {
          const memEntry: PlayerMemoryEntry = {
            id: `pmem_news_${article.id}_${player.id}`,
            season: nextState.season,
            round: nextState.currentRound,
            kind: 'relacao',
            summary: summary.slice(0, 190),
            sentiment: isPraise ? 'positivo' : isCritical ? 'negativo' : 'neutro',
            impactWeight: 5,
            relatedEntityId: article.id,
            relatedEntityName: article.outlet,
          };
          nextPlayer.behavior = {
            ...player.behavior,
            memories: [
              memEntry,
              ...player.behavior.memories.filter((m) => m.id !== memEntry.id),
            ].slice(0, 12),
          };
        }

        nextState = {
          ...nextState,
          players: {
            ...nextState.players,
            [player.id]: nextPlayer,
          },
        };
      }

      const reaction: PressCharacterReactionRecord = {
        id: `creact_pl_${article.id}_${player.id}`,
        dedupeKey: `${dedupeBase}:player:${player.id}`,
        season: nextState.season,
        round: nextState.currentRound,
        characterType: 'player',
        characterId: player.id,
        characterName: player.name,
        sourceArticleId: article.id,
        summary,
        effectNote,
      };
      nextPress = pushCharacterReaction(nextPress, reaction);
      newReactions.push(reaction);
      actorIds.push(player.id);
    }
  }

  // 2. Coach reaction (ONLY if article genuinely references coach or coaching/tactical pressure)
  const coachName = nextState.owner.coach.name;
  const mentionsCoach =
    textLower.includes(coachName.toLowerCase()) ||
    (article.category !== 'mercado' &&
      /(técnico|treinador|comissão técnica|esquema tático|cobrança ao elenco|respaldo)/.test(
        textLower,
      ));
  if (mentionsCoach && !isSpeculation) {
    const trustDelta = isCritical ? -2 : isPraise ? 1 : 0;
    const summary = isCritical
      ? `O técnico ${coachName} demonstrou incômodo nos bastidores com a pressão pública repercutida pelo ${article.outlet}.`
      : isPraise
        ? `O técnico ${coachName} valorizou o ambiente positivo gerado pela cobertura do ${article.outlet}.`
        : `O técnico ${coachName} acompanhou os comentários táticos publicados pelo ${article.outlet}.`;
    const effectNote =
      trustDelta < 0
        ? `Confiança do técnico ${trustDelta} · memória registrada`
        : trustDelta > 0
          ? `Confiança do técnico +${trustDelta} · memória registrada`
          : 'Registrado no histórico da comissão técnica';

    if (trustDelta !== 0) {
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
    }
    nextState = appendCoachStaffMemoryIfPresent(
      nextState,
      summary,
      isCritical ? 'negativo' : isPraise ? 'positivo' : 'neutro',
      6,
    );

    const reaction: PressCharacterReactionRecord = {
      id: `creact_coach_${article.id}`,
      dedupeKey: `${dedupeBase}:coach`,
      season: nextState.season,
      round: nextState.currentRound,
      characterType: 'coach',
      characterId: 'coach_main',
      characterName: coachName,
      sourceArticleId: article.id,
      summary,
      effectNote,
    };
    nextPress = pushCharacterReaction(nextPress, reaction);
    newReactions.push(reaction);
    actorIds.push('coach_main');
  }

  // 3. Sporting Director reaction (ONLY for market articles naming director or club signings/scrutiny)
  const directorName = nextState.owner.sportingDirector.name;
  const mentionsMarketScrutiny =
    article.category === 'mercado' &&
    !isSpeculation &&
    (textLower.includes(directorName.toLowerCase()) ||
      /(reforç|contrata|venda|negocia|janela|diretor de futebol)/.test(textLower));
  if (mentionsMarketScrutiny) {
    const summary = isCritical
      ? `O diretor ${directorName} passou a sofrer cobrança da mídia sobre o ritmo das contratações.`
      : `A condução de mercado de ${directorName} repercutiu nas redações especializadas (${article.outlet}).`;
    const reaction: PressCharacterReactionRecord = {
      id: `creact_dir_${article.id}`,
      dedupeKey: `${dedupeBase}:director`,
      season: nextState.season,
      round: nextState.currentRound,
      characterType: 'director',
      characterId: 'sporting_director',
      characterName: directorName,
      sourceArticleId: article.id,
      summary,
      effectNote: 'Acompanhamento editorial sobre a janela de mercado',
    };
    nextPress = pushCharacterReaction(nextPress, reaction);
    newReactions.push(reaction);
    actorIds.push('sporting_director');
  }

  // 4. President reaction (ONLY for board/finance/institutional critical coverage)
  const mentionsBoardScrutiny =
    article.category === 'diretoria' &&
    !isSpeculation &&
    isCritical &&
    /(diretoria|presidência|finanças|caixa|cobrança|promessa)/.test(textLower);
  if (mentionsBoardScrutiny) {
    const summary = `A reportagem do ${article.outlet} aumentou a cobrança pública sobre a condução institucional de ${nextState.owner.name}.`;
    nextState = appendPresidentMemoryIfPresent(
      nextState,
      summary,
      'negativo',
      6,
      -1,
    );
    const reaction: PressCharacterReactionRecord = {
      id: `creact_pres_${article.id}`,
      dedupeKey: `${dedupeBase}:president`,
      season: nextState.season,
      round: nextState.currentRound,
      characterType: 'president',
      characterId: 'owner',
      characterName: nextState.owner.name,
      sourceArticleId: article.id,
      summary,
      effectNote: 'Atenção institucional registrada no gabinete',
    };
    nextPress = pushCharacterReaction(nextPress, reaction);
    newReactions.push(reaction);
    actorIds.push('owner');
  }

  // Stamp actorIds onto the article in newsFeed if present
  const updatedFeed =
    actorIds.length > 0
      ? nextState.newsFeed.map((a) =>
          a.id === article.id
            ? {
                ...enforceSpeculationBoundary(a),
                repercussionActorIds: Array.from(
                  new Set([...(a.repercussionActorIds || []), ...actorIds]),
                ),
              }
            : a,
        )
      : nextState.newsFeed;

  return {
    state: {
      ...nextState,
      newsFeed: updatedFeed,
      pressAI: nextPress,
    },
    reactions: newReactions,
  };
}

/**
 * Inspects real GameState to determine whether an article has verifiable contrary evidence
 * allowing an official correction or disproof (e.g., disproving unconfirmed market speculation).
 */
export function findVerifiableCorrectionEvidence(
  state: GameState,
  article: NewsArticle,
): { canCorrect: boolean; evidence: string; defaultNote: string } | null {
  const status = resolveArticleVerificationStatus(article);
  if (status === 'corrigida' || status === 'desmentida') return null;

  const club = state.clubs[state.userClubId];
  const lower = `${article.headline} ${article.summary}`.toLowerCase();

  // Case 1: Speculation about a player still firmly under contract with no outgoing transfer
  if (status === 'especulacao') {
    if (article.relatedPlayerId) {
      const p = state.players[article.relatedPlayerId];
      if (p && p.clubId === club.id) {
        return {
          canCorrect: true,
          evidence: `Registro oficial da CBF/clube confirma ${p.name} vinculado ao ${club.shortName} com ${p.contractYears} ano(s) de contrato e sem proposta oficial aceita.`,
          defaultNote: `O ${club.shortName} apresentou registros oficiais confirmando que ${p.name} segue integrado ao elenco sem negociação concluída.`,
        };
      }
    }
    const windowStatus = canExecuteMarketOperation(state, 'transfer');
    if (!windowStatus.allowed) {
      return {
        canCorrect: true,
        evidence: `Calendário oficial confirma janela de transferências fechada na Sem. ${state.currentRound} (${windowStatus.reason}).`,
        defaultNote: `Redação registrou desmentido: com a janela fechada, a especulação não possui lastro contratual vigente.`,
      };
    }
    return {
      canCorrect: true,
      evidence: `Consulta oficial ao departamento de futebol (${state.owner.sportingDirector.name}) confirma ausência de proposta formal registrada na Sem. ${state.currentRound}.`,
      defaultNote: `A especulação não se confirmou nos registros oficiais do clube e foi marcada como desmentida.`,
    };
  }

  // Case 2: Claim of negative finances when club balance is actually positive
  if (/(caixa negativo|crise financeira|falência|salários atrasados)/.test(lower) && club.balance > 0) {
    return {
      canCorrect: true,
      evidence: `Balancete oficial da T${state.season}R${state.currentRound} registra saldo positivo de ${formatMoney(club.balance)} em caixa.`,
      defaultNote: `Errata publicada após apresentação do balancete oficial confirmando caixa positivo (${formatMoney(club.balance)}).`,
    };
  }

  // Case 3: Claim of coach dismissal when same coach is still in charge
  if (/(demitido|demissão confirmada|deixou o cargo)/.test(lower) && state.owner.coach.name) {
    return {
      canCorrect: true,
      evidence: `Registro técnico do clube confirma ${state.owner.coach.name} no comando oficial da equipe na Sem. ${state.currentRound}.`,
      defaultNote: `Errata publicada: ${state.owner.coach.name} permanece regularmente no comando técnico do ${club.shortName}.`,
    };
  }

  return null;
}

export interface EditorialCorrectionResult {
  ok: boolean;
  state: GameState;
  correction?: PressCorrectionRecord;
  error?: string;
}

/**
 * Corrects or disproves an article ONLY when verifiable evidence is supplied and passes AIActionGateway.
 * Preserves complete publication & correction history and adjusts outlet credibility moderately.
 */
export function applyEditorialCorrection(
  state: GameState,
  params: {
    articleId: string;
    correctionNote: string;
    verifiableEvidence: string;
  },
): EditorialCorrectionResult {
  const press = state.pressAI;
  if (!press) {
    return { ok: false, state, error: 'Sistema de imprensa não inicializado.' };
  }

  const targetArticle = (state.newsFeed || []).find((a) => a.id === params.articleId);
  if (!targetArticle) {
    return { ok: false, state, error: 'Matéria não encontrada no arquivo do jornal.' };
  }

  const currentStatus = resolveArticleVerificationStatus(targetArticle);
  if (currentStatus === 'corrigida' || currentStatus === 'desmentida') {
    return {
      ok: false,
      state,
      error: 'Esta matéria já possui registro oficial de correção/desmentido.',
    };
  }

  const evidence = params.verifiableEvidence.trim();
  const note = params.correctionNote.trim();
  if (evidence.length < 8 || note.length < 8) {
    return {
      ok: false,
      state,
      error: 'Correção rejeitada: é obrigatório informar evidência verificável e nota de esclarecimento.',
    };
  }

  // Route through AIActionGateway to enforce architectural validation boundary
  const gateway = evaluateAIActionProposals(state, [
    {
      type: 'register_editorial_correction',
      targetEntityId: targetArticle.id,
      rationale: note,
      payload: {
        articleId: targetArticle.id,
        verifiableEvidence: evidence,
      },
    },
  ]);

  if (gateway.approvedProposals.length === 0) {
    return {
      ok: false,
      state,
      error:
        gateway.rejectedProposals[0]?.reason ||
        'Correção editorial rejeitada pelas regras de verificação.',
    };
  }

  const resultingStatus: 'corrigida' | 'desmentida' =
    currentStatus === 'especulacao' ? 'desmentida' : 'corrigida';
  const credibilityImpact = resultingStatus === 'corrigida' ? -3 : -1;

  const correctionRecord: PressCorrectionRecord = {
    id: `corr_${targetArticle.id}_s${state.season}_r${state.currentRound}`,
    articleId: targetArticle.id,
    outlet: targetArticle.outlet,
    journalistName:
      targetArticle.journalistName || OUTLET_LEAD_JOURNALIST[targetArticle.outlet].name,
    season: state.season,
    round: state.currentRound,
    originalClaim: targetArticle.headline,
    correctionNote: note.slice(0, 220),
    verifiableEvidence: evidence.slice(0, 220),
    resultingStatus,
    credibilityImpact,
  };

  const nextFeed = state.newsFeed.map((a) =>
    a.id === targetArticle.id
      ? {
          ...a,
          verificationStatus: resultingStatus,
          correctionNote: note.slice(0, 220),
          correctedSeason: state.season,
          correctedRound: state.currentRound,
          correctionEvidenceRef: evidence.slice(0, 220),
        }
      : a,
  );

  const curOutletRel = press.outletRelations[targetArticle.outlet];
  const nextOutletRelations = curOutletRel
    ? {
        ...press.outletRelations,
        [targetArticle.outlet]: {
          ...curOutletRel,
          credibilityAdjustment: clamp(
            (curOutletRel.credibilityAdjustment ?? 0) + credibilityImpact,
            -15,
            10,
          ),
          editorialCorrectionsCount: (curOutletRel.editorialCorrectionsCount ?? 0) + 1,
          lastInteractionSeason: state.season,
          lastInteractionRound: state.currentRound,
        },
      }
    : press.outletRelations;

  const journalistId =
    targetArticle.journalistId || OUTLET_LEAD_JOURNALIST[targetArticle.outlet].id;

  let nextState: GameState = {
    ...state,
    newsFeed: nextFeed,
    pressAI: {
      ...press,
      outletRelations: nextOutletRelations,
      correctionHistory: [
        correctionRecord,
        ...(press.correctionHistory || []).filter((c) => c.articleId !== targetArticle.id),
      ].slice(0, MAX_CORRECTION_HISTORY),
      publicPressureIndex: clamp(press.publicPressureIndex - 2, 10, 95),
    },
  };

  nextState = recordJournalistInteractionEvent(
    nextState,
    journalistId,
    'verifiable_info_shared',
    `Publicou ${resultingStatus === 'desmentida' ? 'desmentido' : 'errata'} após evidência verificável sobre "${targetArticle.headline.slice(0, 80)}".`,
  );

  return {
    ok: true,
    state: nextState,
    correction: correctionRecord,
  };
}

/**
 * Deterministic, offline-capable contextual editorial cycle:
 * identifies up to 5 outlet-specific leads from real club events WITHOUT calling Gemini.
 */
export function computeContextualEditorialLeads(state: GameState): PressEditorialLead[] {
  const club = state.clubs[state.userClubId];
  if (!club) return [];
  const { rank, totalClubs, standing } = getUserRankAndStanding(state);
  const squad = Object.values(state.players).filter(
    (p) => p.clubId === club.id && isSeniorSquadPlayer(p),
  );
  const leads: PressEditorialLead[] = [];

  // 1. Arena 360: bad streak or big win / competitive pressure
  if (standing && standing.form.length >= 2) {
    const recent = standing.form.slice(-3);
    const losses = recent.filter((r) => r === 'D').length;
    const wins = recent.filter((r) => r === 'V').length;
    if (losses >= 2) {
      leads.push({
        id: `lead_arena_streak_r${state.currentRound}`,
        outlet: 'Arena 360',
        journalistId: 'journ_arena',
        journalistName: 'Eduardo Salles',
        category: 'desempenho',
        reasonKind: 'sequencia_ruim',
        headlineHint: `Sequência de tropeços aumenta cobrança sobre ${club.shortName}`,
        contextNote: `${losses} derrota(s) nos últimos ${recent.length} jogos (${rank ? `${rank}º/${totalClubs}` : 'tabela'}).`,
        eventId: `evt_form_r${state.currentRound}`,
        round: state.currentRound,
      });
    } else if (wins >= 2) {
      leads.push({
        id: `lead_arena_win_r${state.currentRound}`,
        outlet: 'Arena 360',
        journalistId: 'journ_arena',
        journalistName: 'Eduardo Salles',
        category: 'desempenho',
        reasonKind: 'vitoria_grande',
        headlineHint: `${club.shortName} embala na tabela e eleva sarrafo da temporada`,
        contextNote: `${wins} vitória(s) recente(s), somando ${standing.points} pts.`,
        eventId: `evt_form_r${state.currentRound}`,
        round: state.currentRound,
      });
    }
  }

  // 2. Diário da Bola BR: financial alert or active broken promise
  const pendingAccountability = (state.pressAI?.pendingRepercussions || []).find(
    (p) => p.status === 'pendente' && (p.kind === 'promessa_descumprida' || p.kind === 'contradicao'),
  );
  if (club.balance < 0 || pendingAccountability) {
    leads.push({
      id: `lead_diario_gov_r${state.currentRound}`,
      outlet: 'Diário da Bola BR',
      journalistId: 'journ_diario',
      journalistName: 'Patrícia Nogueira',
      category: 'diretoria',
      reasonKind: 'crise_financeira',
      headlineHint: pendingAccountability
        ? pendingAccountability.headline
        : `Alerta no caixa (${formatMoney(club.balance)}) entra na pauta dos bastidores`,
      contextNote: pendingAccountability
        ? pendingAccountability.summary
        : `Saldo negativo exige transparência financeira da diretoria.`,
      eventId: `evt_finances_r${state.currentRound}`,
      round: state.currentRound,
    });
  }

  // 3. Portal Mercado FC: recent user signing or short-contract watch
  const recentMove = (state.autonomousMarket?.moves || []).find(
    (m) =>
      (m.toClubId === club.id || m.fromClubId === club.id) &&
      m.season === state.season &&
      state.currentRound - m.round <= 2,
  );
  const expiringStar = squad
    .filter((p) => p.contractYears <= 1)
    .sort((a, b) => b.overall - a.overall)[0];
  if (recentMove || expiringStar) {
    leads.push({
      id: `lead_mercado_r${state.currentRound}`,
      outlet: 'Portal Mercado FC',
      journalistId: 'journ_mercado',
      journalistName: 'Rodrigo Vasconcelos',
      category: 'mercado',
      reasonKind: 'contratacao',
      headlineHint: recentMove
        ? `Bastidores da movimentação envolvendo ${recentMove.playerName}`
        : `Situação contratual de ${expiringStar!.name} chama atenção no mercado`,
      contextNote: recentMove
        ? `${recentMove.kind} registrada na Sem. ${recentMove.round}.`
        : `${expiringStar!.name} (${expiringStar!.position}) entra no último ano de vínculo.`,
      eventId: recentMove
        ? `evt_move_${recentMove.id}`
        : `evt_market_budget_r${state.currentRound}`,
      round: state.currentRound,
    });
  }

  // 4. Folha Regional: youth standout
  const youthStandout = squad
    .filter((p) => p.age <= 21)
    .sort((a, b) => b.overall + b.seasonStats.goals * 2 - (a.overall + a.seasonStats.goals * 2))[0];
  if (youthStandout) {
    leads.push({
      id: `lead_folha_base_r${state.currentRound}`,
      outlet: 'Folha Regional',
      journalistId: 'journ_folha',
      journalistName: 'Márcia Azevedo',
      category: 'diretoria',
      reasonKind: 'destaque_base',
      headlineHint: `Arquibancada acompanha evolução do jovem ${youthStandout.name} (${youthStandout.age}a)`,
      contextNote: `${youthStandout.position} com ${youthStandout.seasonStats.matches} jogo(s) na temporada em ${state.town.cityName}.`,
      eventId: `evt_squad_coach_r${state.currentRound}`,
      round: state.currentRound,
    });
  }

  // 5. Gazeta do Gramado: tactical / positional competition or rivalry preview
  const nextUserFixture = (state.fixtures || []).find(
    (f) =>
      !f.played &&
      f.round >= state.currentRound &&
      (f.homeClubId === club.id || f.awayClubId === club.id),
  );
  const nextOppId = nextUserFixture
    ? nextUserFixture.homeClubId === club.id
      ? nextUserFixture.awayClubId
      : nextUserFixture.homeClubId
    : null;
  const nextRiv = nextOppId ? getClubRivalrySnapshot(state, club.id, nextOppId) : null;
  const userHistNote = getClubHistoricalSummary(state, club.id);
  const nextOppClub = nextOppId ? state.clubs[nextOppId] : null;

  if (nextRiv && nextRiv.isDerby && nextOppClub) {
    leads.push({
      id: `lead_arena_rivalry_r${state.currentRound}_${nextOppClub.id}`,
      outlet: 'Arena 360',
      journalistId: 'journ_arena',
      journalistName: 'Eduardo Salles',
      category: 'desempenho',
      reasonKind: 'vitoria_grande',
      headlineHint: `Clássico à vista: ${club.shortName} x ${nextOppClub.shortName} mobiliza bastidores`,
      contextNote:
        nextRiv.recordSummary ||
        nextRiv.reasons[0] ||
        `Confronto de peso na Sem. ${nextUserFixture!.round}.`,
      eventId: `evt_rivalry_${nextOppClub.id}_r${state.currentRound}`,
      round: state.currentRound,
    });
  } else if (userHistNote) {
    leads.push({
      id: `lead_diario_history_s${state.season}_r${state.currentRound}`,
      outlet: 'Diário da Bola BR',
      journalistId: 'journ_diario',
      journalistName: 'Patrícia Nogueira',
      category: 'diretoria',
      reasonKind: 'crise_financeira',
      headlineHint: `Peso da história recente no ${club.shortName}`,
      contextNote: userHistNote,
      eventId: `evt_history_s${state.season}_r${state.currentRound}`,
      round: state.currentRound,
    });
  }

  const byPos = new Map<string, number>();
  for (const p of squad) {
    byPos.set(p.position, (byPos.get(p.position) || 0) + 1);
  }
  const deepestPos = Array.from(byPos.entries()).sort((a, b) => b[1] - a[1])[0];
  if (deepestPos) {
    leads.push({
      id: `lead_gazeta_tactic_r${state.currentRound}`,
      outlet: 'Gazeta do Gramado',
      journalistId: 'journ_gazeta',
      journalistName: 'Henrique Bastos',
      category: 'desempenho',
      reasonKind: 'disputa_posicao',
      headlineHint: `Leitura tática: ${club.tactics.formation} de ${state.owner.coach.name} e disputa por vaga`,
      contextNote: `Setor de ${deepestPos[0]} reúne ${deepestPos[1]} opções no elenco profissional.`,
      eventId: `evt_squad_coach_r${state.currentRound}`,
      round: state.currentRound,
    });
  }

  return leads.slice(0, 5);
}

/**
 * Marks pending press repercussions related to addressed topics/statements as 'abordada'
 * after an interview/press conference concludes.
 */
export function resolveAddressedRepercussionsAfterInterview(
  state: GameState,
  referencedTexts: string[],
  journalistIds: string[],
): GameState {
  const press = state.pressAI;
  if (!press?.pendingRepercussions || press.pendingRepercussions.length === 0) {
    return state;
  }
  const jSet = new Set(journalistIds);
  const joinedRef = referencedTexts.join(' ').toLowerCase();

  let changed = false;
  const nextPending = press.pendingRepercussions.map((item) => {
    if (item.status !== 'pendente') return item;
    const matchesJournalist = item.journalistId && jSet.has(item.journalistId);
    const matchesTopic =
      joinedRef.length > 0 &&
      item.headline
        .toLowerCase()
        .split(/\s+/)
        .some((w) => w.length >= 5 && joinedRef.includes(w));
    if (matchesJournalist || matchesTopic) {
      changed = true;
      return { ...item, status: 'abordada' as const };
    }
    return item;
  });

  if (!changed) return state;

  // Increment resurfacedCount on related statements
  const addressedStmtIds = new Set(
    nextPending
      .filter((p) => p.status === 'abordada' && p.relatedStatementId)
      .map((p) => p.relatedStatementId!),
  );
  const nextStatements = press.publicStatements.map((s) =>
    addressedStmtIds.has(s.id)
      ? {
          ...s,
          resurfacedCount: (s.resurfacedCount || 0) + 1,
          lastResurfacedRound: state.currentRound,
        }
      : s,
  );

  return {
    ...state,
    pressAI: {
      ...press,
      pendingRepercussions: nextPending,
      publicStatements: nextStatements,
    },
  };
}

/**
 * Main deterministic round hook called from seasonEngine.advanceRoundAndSimulateOthers.
 * Works 100% offline with ZERO Gemini API calls.
 */
export function advancePressRepercussionsRound(
  state: GameState,
  completedRound: number,
): GameState {
  if (!state.pressAI) return state;

  // Guard against double-running the exact same editorial cycle tick
  if (
    state.pressAI.lastEditorialCycleSeason === state.season &&
    state.pressAI.lastEditorialCycleRound === state.currentRound
  ) {
    return state;
  }

  // 1. Evaluate active public promises against current state & deadlines
  let nextState = evaluatePublicPromisesForRound(state).state;

  // 2. Apply grounded, deduplicated character reactions to newly published round articles (max 3 per round)
  const freshRoundArticles = (nextState.newsFeed || [])
    .filter(
      (a) =>
        a.season === nextState.season &&
        (a.round === completedRound || a.round === nextState.currentRound) &&
        (!a.relatedClubId || a.relatedClubId === nextState.userClubId),
    )
    .slice(0, 3);

  for (const article of freshRoundArticles) {
    nextState = applyNewsRepercussionOnCharacters(nextState, article).state;
  }

  // 3. Recompute contextual editorial leads (offline, zero AI calls)
  const leads = computeContextualEditorialLeads(nextState);

  // 4. Compact & mark editorial cycle processed
  const press = nextState.pressAI!;
  const pendingRepercussions = (press.pendingRepercussions || []).slice(
    0,
    MAX_PENDING_REPERCUSSIONS,
  );
  const characterReactions = (press.characterReactions || []).slice(
    0,
    MAX_CHARACTER_REACTIONS,
  );
  const correctionHistory = (press.correctionHistory || []).slice(
    0,
    MAX_CORRECTION_HISTORY,
  );
  const processedRepercussionKeys = (press.processedRepercussionKeys || []).slice(
    0,
    MAX_PROCESSED_KEYS,
  );

  return {
    ...nextState,
    pressAI: {
      ...press,
      editorialLeads: leads,
      pendingRepercussions,
      characterReactions,
      correctionHistory,
      processedRepercussionKeys,
      lastEditorialCycleSeason: nextState.season,
      lastEditorialCycleRound: nextState.currentRound,
    },
  };
}
