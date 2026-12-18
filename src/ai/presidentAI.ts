import type {
  Club,
  ClubPresidentState,
  GameState,
  Player,
  PresidentDialogueMessage,
  PresidentDialogueTone,
  PresidentFinancialRiskTolerance,
  PresidentMemoryItem,
  PresidentPersonalityArchetype,
  PresidentPromiseRecord,
  PresidentRelationshipStatus,
} from '../types/game';
import { getTransferWindowStatus } from '../engine/transferWindowRules';
import { isSeniorSquadPlayer } from '../engine/worldPopulationEngine';
import {
  INSTITUTIONAL_ADVISOR_ROLE_LABEL,
  ORG_MEMBER_IDS,
  formatGovernanceContextForPrompt,
} from '../engine/governanceEngine';
import { formatMoney } from '../utils/format';
import { evaluateAIActionProposals } from './aiActionGateway';
import { requestStructuredAI } from './aiClient';
import { captureAIRequestGuard, type AIRequestStateGuard } from './aiStateGuard';
import { estimateTokenCount } from './aiUsageManager';
import type {
  AIActionGatewayResult,
  AIActionProposal,
  AIProviderError,
  AIProviderResult,
  AIUsageMetrics,
  GeminiModelId,
} from './types';

export const CLUB_PRESIDENT_CONTACT_ID = 'club_president';
export const PRESIDENT_STATE_VERSION = 1;

export const PRESIDENT_MEMORY_LIMITS = {
  maxImportantDecisions: 8,
  maxPromises: 6,
  maxRelevantConversations: 8,
  maxArchiveChars: 600,
  maxTranscriptMessages: 24,
  promptRecentTurns: 4,
  maxPromptChars: 6200,
} as const;

export interface PresidentDialogueStructuredOutput {
  reply: string;
  tone: PresidentDialogueTone;
  relationshipShift: 'melhora' | 'estavel' | 'desgaste';
  summaryForMemory?: string;
  memoryCategory?: 'nenhuma' | 'conversa' | 'decisao' | 'promessa';
  memoryImportance?: number;
  detectedPromise?: string;
  advisorySuggestions?: string[];
  proposedActions?: AIActionProposal[];
}

export interface PresidentClubContextSnapshot {
  clubId: string;
  clubName: string;
  shortName: string;
  leagueName: string;
  season: number;
  round: number;
  totalRounds: number;
  transferWindowSummary: string;
  isTransferWindowOpen: boolean;
  finances: {
    balance: number;
    transferBudget: number;
    wageBudget: number;
    weeklyPayroll: number;
    weeklyFixedIncome: number;
    weeklyNetEstimate: number;
    financialHealthLabel: string;
    activeInstallmentsTotal: number;
    recentTransactions: string[];
  };
  sporting: {
    leaguePosition: number | null;
    leagueSize: number;
    points: number;
    played: number;
    won: number;
    drawn: number;
    lost: number;
    goalsFor: number;
    goalsAgainst: number;
    form: string;
    recentResults: string[];
    cupStatuses: string[];
    nextMatchLabel: string;
  };
  squad: {
    seniorCount: number;
    youthCount: number;
    averageAge: number;
    averageMorale: number;
    topScorerSummary: string | null;
    topAssisterSummary: string | null;
    bestRatedSummary: string | null;
    recentMoves: string[];
    injuriesAndFitnessIssues: string[];
    expiringContractsCount: number;
    transferRequests: string[];
    dressingRoomSummary: string | null;
    pendingBehavioralAlerts: string[];
  };
  leadership: {
    coachSummary: string;
    sportingDirectorSummary: string;
    staffSummary: string[];
    fanApproval: number;
    cityHappiness: number;
    pendingProposals: string[];
    recentClubNews: string[];
  };
  missingDataNotes: string[];
}

const PRESIDENT_NAME_POOL = [
  'Rodolfo Almeida',
  'Henrique Vasconcelos',
  'Cláudio Bittencourt',
  'Marcelo Nogueira',
  'Sérgio Cavalcanti',
  'Eduardo Paiva',
  'Otávio Rezende',
  'Antônio Queiroz',
  'Fernando Barreto',
  'Gustavo Peixoto',
  'Roberto Mendonça',
  'Paulo César Lacerda',
  'Valdir Figueiredo',
  'Renato Saldanha',
  'Hélio Guimarães',
  'Augusto Brandão',
  'Maurício Telles',
  'Ricardo Fontoura',
  'Nelson Albuquerque',
  'César Augusto Prado',
];

const ARCHETYPE_PROFILES: Record<
  PresidentPersonalityArchetype,
  {
    label: string;
    riskTolerance: PresidentFinancialRiskTolerance;
    patience: 'baixa' | 'media' | 'alta';
    communicationStyle: string;
    backgrounds: string[];
    adminPreferences: string[];
  }
> = {
  ambicioso_cobranca: {
    label: 'Ambicioso & Cobrador',
    riskTolerance: 'moderado',
    patience: 'baixa',
    communicationStyle:
      'Direto, exigente e objetivo; reconhece boas sequências, mas cobra resultados concretos e postura competitiva sem rodeios.',
    backgrounds: [
      'Executivo do setor industrial e conselheiro influente há quase duas décadas',
      'Dirigente experiente formado na ala mais competitiva do conselho deliberativo',
    ],
    adminPreferences: [
      'Priorizar protagonismo esportivo e cobrança por desempenho imediato',
      'Aceitar investimentos pontuais desde que justificados por impacto em campo',
      'Exigir competitividade máxima em clássicos e fases decisivas',
    ],
  },
  austeridade_estrategica: {
    label: 'Austeridade Estratégica',
    riskTolerance: 'conservador',
    patience: 'media',
    communicationStyle:
      'Analítico, sereno e rigoroso com números; fala sempre conectando decisões de campo à saúde do caixa e à sustentabilidade do clube.',
    backgrounds: [
      'Gestor financeiro com passagem por reestruturação de empresas e contas esportivas',
      'Auditor corporativo eleito com o compromisso de profissionalizar o orçamento do clube',
    ],
    adminPreferences: [
      'Manter a folha salarial sob controle rigoroso em relação às receitas recorrentes',
      'Valorizar categorias de base e contratações com potencial de revenda',
      'Evitar endividamento impulsivo mesmo sob pressão de curto prazo',
    ],
  },
  construtor_projeto: {
    label: 'Construtor de Projeto',
    riskTolerance: 'moderado',
    patience: 'alta',
    communicationStyle:
      'Institucional, ponderado e focado em processo; prefere diagnosticar causas reais a reagir por impulso e defende coerência de longo prazo.',
    backgrounds: [
      'Ex-diretor das categorias de base com forte ligação histórica ao clube',
      'Administrador esportivo voltado à modernização do CT e da cultura de futebol',
    ],
    adminPreferences: [
      'Integrar jovens da base ao elenco profissional de forma planejada',
      'Preservar estabilidade da comissão técnica quando o trabalho tem lógica',
      'Investir gradualmente em infraestrutura, scout e formação',
    ],
  },
  politico_torcida: {
    label: 'Político & Sensível à Torcida',
    riskTolerance: 'moderado',
    patience: 'baixa',
    communicationStyle:
      'Articulado e diplomático em fases boas, mas muito atento ao humor da arquibancada, imprensa e repercussão pública quando há turbulência.',
    backgrounds: [
      'Liderança tradicional do conselho com forte trânsito entre sócios e torcedores',
      'Empresário local muito próximo das lideranças comunitárias e da arquibancada',
    ],
    adminPreferences: [
      'Manter a torcida mobilizada e o estádio cheio com futebol competitivo',
      'Evitar desgastes públicos desnecessários com ídolos ou imprensa',
      'Dar respostas rápidas quando a aprovação popular começa a cair',
    ],
  },
  ousado_mercado: {
    label: 'Ousado & Visionário',
    riskTolerance: 'arrojado',
    patience: 'media',
    communicationStyle:
      'Assertivo, provocador e voltado a crescimento acelerado; gosta de planos ambiciosos desde que sustentados por argumento esportivo sólido.',
    backgrounds: [
      'Empreendedor de visão expansiva que assumiu o clube para mudar seu patamar',
      'Investidor esportivo determinado a ampliar receitas comerciais e protagonismo nacional',
    ],
    adminPreferences: [
      'Buscar oportunidades agressivas de mercado para elevar o teto competitivo',
      'Expandir marca, receitas comerciais e estrutura do estádio',
      'Cobrar ambição e coragem nas decisões estratégicas do futebol',
    ],
  },
};

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function deriveRelationshipStatus(trust: number): {
  status: PresidentRelationshipStatus;
  label: string;
} {
  if (trust >= 82) return { status: 'alinhado', label: 'Alinhamento Pleno' };
  if (trust >= 68) return { status: 'confiante', label: 'Confiança Institucional' };
  if (trust >= 54) return { status: 'profissional', label: 'Relação Profissional' };
  if (trust >= 40) return { status: 'cauteloso', label: 'Observação Cautelosa' };
  if (trust >= 26) return { status: 'pressionado', label: 'Cobrança Elevada' };
  return { status: 'critico', label: 'Desgaste Crítico' };
}

function computeSeasonObjectives(
  state: GameState,
  club: Club,
  archetype: PresidentPersonalityArchetype,
): ClubPresidentState['currentObjectives'] {
  const league = state.leagues.find((l) => l.id === club.leagueId);
  const leagueName = league?.name || club.leagueId;
  const strategy = state.autonomousMarket?.clubStrategies?.[club.id];
  const tier = league?.tier ?? 1;

  const isMasculineLeague = /^(brasileir|campeonato|torneio)/i.test(leagueName);
  const prepIn = isMasculineLeague ? 'no' : 'na';
  const prepOf = isMasculineLeague ? 'do' : 'da';

  let leagueTarget: string;
  if (strategy?.seasonObjective === 'titulo' || (tier === 1 && club.reputation >= 82)) {
    leagueTarget = `Brigar pelo título ${prepIn} ${leagueName}`;
  } else if (strategy?.seasonObjective === 'vaga_continental' || (tier === 1 && club.reputation >= 72)) {
    leagueTarget = `Garantir vaga continental (G-4) ${prepIn} ${leagueName}`;
  } else if (tier >= 2 && club.reputation >= 66) {
    leagueTarget = `Lutar pelo acesso ${prepIn} ${leagueName}`;
  } else if (strategy?.seasonObjective === 'permanencia' || club.reputation < 62) {
    leagueTarget = `Assegurar permanência tranquila ${prepIn} ${leagueName}`;
  } else {
    leagueTarget = `Consolidar campanha sólida na primeira metade ${prepOf} ${leagueName}`;
  }

  const activeCups = (state.cups || []).filter((c) =>
    c.rounds.some((r) =>
      r.fixtureIds.some((fid) => {
        const fx = state.fixtures.find((f) => f.id === fid);
        return fx && (fx.homeClubId === club.id || fx.awayClubId === club.id);
      }),
    ),
  );
  const cupTarget =
    activeCups.length > 0
      ? club.reputation >= 78
        ? `Chegar às fases decisivas em ${activeCups.map((c) => c.shortName).slice(0, 2).join(' e ')}`
        : `Fazer campanha competitiva em ${activeCups[0].shortName} e gerar premiação`
      : 'Manter competitividade nas copas em que o clube estiver inscrito';

  const financialTarget =
    archetype === 'austeridade_estrategica' || club.balance < 3_000_000
      ? 'Preservar caixa positivo e manter a folha sob controle estrito'
      : archetype === 'ousado_mercado'
        ? 'Sustentar investimentos ambiciosos sem comprometer a solvência do clube'
        : 'Equilibrar competitividade do elenco com responsabilidade orçamentária';

  const institutionalTarget =
    tier >= 3 || club.isCustomHometown
      ? `Fortalecer estrutura do clube e a conexão com ${state.town.cityName}`
      : club.facilities.youth <= 3
        ? 'Elevar o retorno esportivo e financeiro das categorias de base'
        : 'Manter aprovação da torcida acima de 70% e estabilidade institucional';

  return {
    season: state.season,
    leagueTarget,
    cupTarget,
    financialTarget,
    institutionalTarget,
  };
}

/**
 * Creates a deterministic, club-specific persistent President character.
 * Guarantees a distinct name from owner/coach/director and authentic club-grounded traits.
 */
export function createClubPresidentState(state: GameState): ClubPresidentState {
  const club = state.clubs[state.userClubId];
  const league = state.leagues.find((l) => l.id === club.leagueId);
  const tier = league?.tier ?? 1;
  const seed = hashString(`${club.id}|${club.leagueId}|${club.reputation}|${state.worldSeed ?? 2026}`);

  const excludedNames = new Set(
    [
      state.owner?.name,
      state.owner?.coach?.name,
      state.owner?.sportingDirector?.name,
      ...(state.owner?.staff || []).map((s) => s.name),
    ]
      .filter((n): n is string => Boolean(n))
      .map((n) => n.trim().toLowerCase()),
  );

  let chosenName = PRESIDENT_NAME_POOL[seed % PRESIDENT_NAME_POOL.length];
  for (let offset = 0; offset < PRESIDENT_NAME_POOL.length; offset++) {
    const candidate = PRESIDENT_NAME_POOL[(seed + offset) % PRESIDENT_NAME_POOL.length];
    if (!excludedNames.has(candidate.toLowerCase())) {
      chosenName = candidate;
      break;
    }
  }

  // Pick club-appropriate archetype (giant/top-tier clubs lean more demanding/political/bold; lower-tier lean austere/project)
  const archetypePool: PresidentPersonalityArchetype[] =
    tier === 1 && club.reputation >= 82
      ? ['ambicioso_cobranca', 'politico_torcida', 'ousado_mercado', 'austeridade_estrategica']
      : tier === 1 && club.reputation >= 72
        ? ['construtor_projeto', 'austeridade_estrategica', 'ambicioso_cobranca', 'politico_torcida']
        : tier >= 3 || club.isCustomHometown
          ? ['construtor_projeto', 'austeridade_estrategica', 'politico_torcida']
          : ['austeridade_estrategica', 'construtor_projeto', 'ousado_mercado', 'ambicioso_cobranca'];

  const archetype = archetypePool[(seed >>> 4) % archetypePool.length];
  const profile = ARCHETYPE_PROFILES[archetype];
  const age = 46 + ((seed >>> 8) % 21); // 46..66

  const sportingAmbition: ClubPresidentState['personality']['sportingAmbition'] =
    tier === 1 && club.reputation >= 82
      ? 'titulo'
      : tier === 1 && club.reputation >= 72
        ? 'vaga_continental'
        : tier >= 2
          ? 'acesso_crescimento'
          : 'consolidacao';

  const sportingAmbitionLabel =
    sportingAmbition === 'titulo'
      ? 'Brigar por títulos de ponta'
      : sportingAmbition === 'vaga_continental'
        ? 'Competir por vagas continentais e copas'
        : sportingAmbition === 'acesso_crescimento'
          ? 'Subir de divisão e consolidar crescimento'
          : 'Consolidar estabilidade na divisão';

  const institutionalAmbition =
    archetype === 'austeridade_estrategica'
      ? `Transformar o ${club.shortName} em referência de gestão financeira equilibrada e formação sustentável`
      : archetype === 'ousado_mercado'
        ? `Reposicionar o ${club.name} entre as potências comerciais e esportivas do país`
        : archetype === 'politico_torcida'
          ? `Manter o ${club.shortName} em sintonia com a arquibancada e protagonista nos grandes palcos`
          : archetype === 'construtor_projeto'
            ? `Construir identidade duradoura no ${club.name}, unindo CT forte, base ativa e equipe competitiva`
            : `Exigir excelência esportiva constante e ampliar a sala de troféus do ${club.name}`;

  const expectationsOnManager: string[] = [
    `Apresentar diagnóstico honesto sobre rendimento do elenco e trabalho de ${state.owner.coach.name}`,
    profile.riskTolerance === 'conservador'
      ? 'Justificar cada investimento no mercado com impacto esportivo e margem de caixa'
      : 'Entregar competitividade coerente com o investimento colocado no futebol',
    `Proteger a imagem institucional do ${club.shortName} diante de imprensa e torcida`,
  ];

  const objectives = computeSeasonObjectives(state, club, archetype);
  const initialTrust = archetype === 'ambicioso_cobranca' ? 66 : archetype === 'construtor_projeto' ? 74 : 70;
  const relMeta = deriveRelationshipStatus(initialTrust);

  const leagueTargetInline =
    objectives.leagueTarget.charAt(0).toLowerCase() + objectives.leagueTarget.slice(1);

  const openingLine =
    archetype === 'ambicioso_cobranca'
      ? `Bem-vindo à reunião do Conselho Consultivo, CEO. No ${club.name}, cobrança e responsabilidade andam juntas. Estamos na Temporada ${state.season}, Semana ${state.currentRound}, e a expectativa do conselho é clara: ${leagueTargetInline}. Quais pontos da gestão você quer debater hoje?`
      : archetype === 'austeridade_estrategica'
        ? `Sente-se, CEO. Como conselheiro institucional, gosto de acompanhar os números do ${club.shortName} com transparência — hoje o caixa está em ${formatMoney(club.balance)} e nossa referência esportiva é ${leagueTargetInline}. Sobre qual tema você gostaria da nossa leitura?`
        : archetype === 'politico_torcida'
          ? `Que bom conversar com calma fora do barulho da imprensa, CEO. A torcida do ${club.name} acompanha cada passo desta Temporada ${state.season}. Me diga como você está avaliando o momento do clube.`
          : archetype === 'ousado_mercado'
            ? `A sala do Conselho Consultivo está sempre aberta para debater planos ambiciosos, CEO. Quero ver o ${club.name} crescer de patamar sem perder o rumo institucional. Qual pauta você trouxe hoje?`
            : `Fique à vontade, CEO. Acredito em trabalho contínuo e diálogo franco para sustentar o projeto do ${club.name}. Como você avalia o cenário do clube nesta Semana ${state.currentRound}?`;

  return {
    version: PRESIDENT_STATE_VERSION,
    identity: {
      id: `president_${club.id}`,
      name: chosenName,
      age,
      mandateStartSeason: state.season,
      background: profile.backgrounds[(seed >>> 12) % profile.backgrounds.length],
      archetype,
      institutionalRole: INSTITUTIONAL_ADVISOR_ROLE_LABEL,
      advisoryOnly: true,
    },
    personality: {
      archetypeLabel: profile.label,
      sportingAmbition,
      sportingAmbitionLabel,
      institutionalAmbition,
      financialRiskTolerance: profile.riskTolerance,
      patienceWithCoach: profile.patience,
      communicationStyle: profile.communicationStyle,
      administrativePreferences: [...profile.adminPreferences],
      expectationsOnManager,
    },
    currentObjectives: objectives,
    relationship: {
      status: relMeta.status,
      statusLabel: relMeta.label,
      trustLevel: initialTrust,
      boardMoodSummary: `Início de alinhamento institucional para a Temporada ${state.season} (${objectives.leagueTarget}).`,
      lastInteractionSeason: state.season,
      lastInteractionRound: state.currentRound,
    },
    memory: {
      importantDecisions: [
        {
          id: `pres_dec_init_s${state.season}`,
          season: state.season,
          round: state.currentRound,
          category: 'institucional',
          summary: `Definição das metas da Temporada ${state.season}: ${objectives.leagueTarget}.`,
          sentiment: 'neutro',
          importance: 8,
        },
      ],
      promises: [],
      relevantConversations: [],
      compactedArchiveSummary: '',
      totalCompactedCount: 0,
    },
    recentTranscript: [
      {
        id: `pres_open_${club.id}_s${state.season}`,
        season: state.season,
        round: state.currentRound,
        sender: 'president',
        senderName: chosenName,
        text: openingLine,
        tone: archetype === 'ambicioso_cobranca' ? 'firme' : 'profissional',
      },
    ],
  };
}

/**
 * Backward-compatible save migration for ClubPresidentState.
 * Never alters existing clubs, players, finances, matches, or legacy save fields.
 */
export function migrateClubPresidentState(state: GameState): GameState {
  const club = state.clubs[state.userClubId];
  if (!club) return state;

  if (!state.clubPresident || !state.clubPresident.identity?.name) {
    return {
      ...state,
      clubPresident: createClubPresidentState(state),
    };
  }

  const existing = state.clubPresident;
  const needsObjectiveRefresh =
    !existing.currentObjectives || existing.currentObjectives.season !== state.season;

  const refreshedObjectives = needsObjectiveRefresh
    ? computeSeasonObjectives(state, club, existing.identity.archetype)
    : existing.currentObjectives;

  const compactedMemory = summarizeAndCompactPresidentMemory(
    {
      importantDecisions: Array.isArray(existing.memory?.importantDecisions)
        ? existing.memory.importantDecisions
        : [],
      promises: Array.isArray(existing.memory?.promises) ? existing.memory.promises : [],
      relevantConversations: Array.isArray(existing.memory?.relevantConversations)
        ? existing.memory.relevantConversations
        : [],
      compactedArchiveSummary: existing.memory?.compactedArchiveSummary || '',
      totalCompactedCount: existing.memory?.totalCompactedCount || 0,
    },
    state.season,
    state.currentRound,
  );

  const boundedTranscript = Array.isArray(existing.recentTranscript)
    ? existing.recentTranscript.slice(-PRESIDENT_MEMORY_LIMITS.maxTranscriptMessages)
    : [];

  return {
    ...state,
    clubPresident: {
      ...existing,
      version: PRESIDENT_STATE_VERSION,
      currentObjectives: refreshedObjectives,
      memory: compactedMemory,
      recentTranscript: boundedTranscript,
    },
  };
}

/**
 * Compacts older president memories into a bounded rolling digest so history never grows unbounded
 * and token usage stays predictable across multi-season saves.
 */
export function summarizeAndCompactPresidentMemory(
  memory: ClubPresidentState['memory'],
  currentSeason: number,
  currentRound: number,
): ClubPresidentState['memory'] {
  const scoreItem = (item: PresidentMemoryItem) => {
    const seasonGap = Math.max(0, currentSeason - item.season);
    const roundGap = seasonGap === 0 ? Math.max(0, currentRound - item.round) : seasonGap * 32;
    const recency = Math.max(0, 10 - Math.floor(roundGap / 4));
    return item.importance * 2 + recency;
  };

  const dedupe = (items: PresidentMemoryItem[]): PresidentMemoryItem[] => {
    const seen = new Set<string>();
    const out: PresidentMemoryItem[] = [];
    for (const item of items) {
      const key = `${item.id}|${item.summary.trim().toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  };

  const evictedSnippets: string[] = [];

  const compactBucket = (items: PresidentMemoryItem[], cap: number): PresidentMemoryItem[] => {
    const unique = dedupe(items).sort(
      (a, b) => scoreItem(b) - scoreItem(a) || b.season - a.season || b.round - a.round,
    );
    if (unique.length <= cap) return unique;
    const kept = unique.slice(0, cap);
    const evicted = unique.slice(cap);
    for (const ev of evicted) {
      evictedSnippets.push(`T${ev.season}S${ev.round}: ${ev.summary.slice(0, 95)}`);
    }
    return kept;
  };

  const importantDecisions = compactBucket(
    memory.importantDecisions,
    PRESIDENT_MEMORY_LIMITS.maxImportantDecisions,
  );
  const relevantConversations = compactBucket(
    memory.relevantConversations,
    PRESIDENT_MEMORY_LIMITS.maxRelevantConversations,
  );

  // Deduplicate promises and keep active ones first, then recent resolved ones
  const seenPromises = new Set<string>();
  const sortedPromises: PresidentPromiseRecord[] = [];
  for (const p of [...memory.promises].sort((a, b) => {
    const aActive = a.status === 'ativa' ? 1 : 0;
    const bActive = b.status === 'ativa' ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;
    return b.season - a.season || b.round - a.round;
  })) {
    const key = p.summary.trim().toLowerCase();
    if (seenPromises.has(key)) continue;
    seenPromises.add(key);
    sortedPromises.push(p);
  }
  const promises = sortedPromises.slice(0, PRESIDENT_MEMORY_LIMITS.maxPromises);
  const evictedPromises = sortedPromises.slice(PRESIDENT_MEMORY_LIMITS.maxPromises);
  for (const ep of evictedPromises) {
    evictedSnippets.push(`T${ep.season}S${ep.round} (promessa ${ep.status}): ${ep.summary.slice(0, 80)}`);
  }

  let archive = (memory.compactedArchiveSummary || '').trim();
  let totalCompactedCount = memory.totalCompactedCount || 0;

  if (evictedSnippets.length > 0) {
    totalCompactedCount += evictedSnippets.length;
    const additions = evictedSnippets.join(' | ');
    const combined = archive ? `${archive} | ${additions}` : additions;
    if (combined.length <= PRESIDENT_MEMORY_LIMITS.maxArchiveChars) {
      archive = combined;
    } else {
      // Keep the most recent compacted tail inside strict character cap
      const tail = combined.slice(combined.length - (PRESIDENT_MEMORY_LIMITS.maxArchiveChars - 14));
      const cleanStart = tail.indexOf(' | ');
      archive = `Histórico: ${cleanStart >= 0 ? tail.slice(cleanStart + 3) : tail}`;
    }
  }

  return {
    importantDecisions,
    promises,
    relevantConversations,
    compactedArchiveSummary: archive,
    totalCompactedCount,
  };
}

/**
 * Records a genuine club institutional decision (e.g., executive proposal approval/rejection or coach hire)
 * into the President's persistent memory without altering any game rules.
 */
export function recordPresidentInstitutionalDecision(
  state: GameState,
  summary: string,
  sentiment: 'positivo' | 'neutro' | 'negativo' = 'neutro',
  importance = 7,
): GameState {
  const migrated = migrateClubPresidentState(state);
  const pres = migrated.clubPresident;
  if (!pres) return state;

  const entry: PresidentMemoryItem = {
    id: `pres_dec_${state.season}_${state.currentRound}_${hashString(summary).toString(36).slice(0, 6)}`,
    season: state.season,
    round: state.currentRound,
    category: 'decisao',
    summary: summary.trim().slice(0, 200),
    sentiment,
    importance: clamp(Math.round(importance), 1, 10),
  };

  const nextMemory = summarizeAndCompactPresidentMemory(
    {
      ...pres.memory,
      importantDecisions: [entry, ...pres.memory.importantDecisions],
    },
    state.season,
    state.currentRound,
  );

  return {
    ...migrated,
    clubPresident: {
      ...pres,
      memory: nextMemory,
    },
  };
}

/**
 * Builds a 100% factual, up-to-date club digest directly from real GameState.
 * Explicitly enumerates missing data domains so the AI never fabricates facts.
 */
export function buildPresidentClubContext(state: GameState): PresidentClubContextSnapshot {
  const club = state.clubs[state.userClubId];
  const league = state.leagues.find((l) => l.id === club.leagueId);
  const leagueName = league?.name || club.leagueId;
  const windowStatus = getTransferWindowStatus(state.currentRound, state.totalRounds || 32);
  const missingDataNotes: string[] = [];

  // 1. Finances & real payroll
  const seniorSquad = Object.values(state.players).filter(
    (p) => p.clubId === club.id && isSeniorSquadPlayer(p),
  );
  const youthSquad = Object.values(state.players).filter(
    (p) => p.clubId === club.id && p.squadLevel === 'youth' && p.careerStatus !== 'retired',
  );
  const playersWeeklyWage = seniorSquad.reduce((sum, p) => {
    if (p.activeLoan && p.activeLoan.loanClubId === club.id) {
      return sum + Math.round(p.wage * p.activeLoan.wageSharePct);
    }
    return sum + p.wage;
  }, 0);
  const hasDirectorInStaff = (state.owner.staff || []).some(
    (s) => s.id === 'staff_director' || s.role === 'Diretor de Futebol',
  );
  const staffWeeklyWage =
    (state.owner.coach?.weeklyWage || 0) +
    (hasDirectorInStaff ? 0 : state.owner.sportingDirector?.weeklyWage || 0) +
    (state.owner.staff || []).reduce((sum, s) => sum + s.weeklyWage, 0) +
    (state.scouts || []).filter((s) => s.hired).reduce((sum, s) => sum + s.weeklyWage, 0);
  const weeklyPayroll = playersWeeklyWage + staffWeeklyWage;
  const weeklyFixedIncome = (club.sponsorWeekly || 0) + (club.tvRightsWeekly || 0);
  const weeklyNetEstimate = weeklyFixedIncome - weeklyPayroll;

  const strategy = state.autonomousMarket?.clubStrategies?.[club.id];
  const financialHealthLabel = strategy?.financialHealth
    ? ({
        solida: 'Sólida',
        estavel: 'Estável',
        pressionada: 'Pressionada',
        critica: 'Crítica',
      }[strategy.financialHealth])
    : club.balance >= 8_000_000
      ? 'Sólida'
      : club.balance >= 1_500_000
        ? 'Estável'
        : club.balance >= 0
          ? 'Pressionada'
          : 'Crítica (caixa negativo)';

  const activeInstallmentsTotal = (state.negotiations?.installments || [])
    .filter((i) => i.fromClubId === club.id && i.remainingAmount > 0)
    .reduce((sum, i) => sum + i.remainingAmount, 0);

  const recentTransactions = (state.finances || [])
    .slice(-5)
    .reverse()
    .map(
      (rec) =>
        `T${rec.season}S${rec.round} ${rec.category}: ${rec.amount >= 0 ? '+' : '-'}${formatMoney(Math.abs(rec.amount))} (${rec.description})`,
    );

  // 2. Sporting standings, recent matches & cups
  const leagueTable = state.standings[club.leagueId] || {};
  const sortedTable = Object.values(leagueTable).sort(
    (a, b) =>
      b.points - a.points ||
      b.won - a.won ||
      b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst) ||
      b.goalsFor - a.goalsFor,
  );
  const rankIdx = sortedTable.findIndex((s) => s.clubId === club.id);
  const standing = rankIdx >= 0 ? sortedTable[rankIdx] : null;

  const playedFixtures = (state.fixtures || [])
    .filter((f) => f.played && (f.homeClubId === club.id || f.awayClubId === club.id))
    .sort((a, b) => b.round - a.round)
    .slice(0, 5);

  const recentResults = playedFixtures.map((fx) => {
    const isHome = fx.homeClubId === club.id;
    const opp = state.clubs[isHome ? fx.awayClubId : fx.homeClubId];
    const gf = (isHome ? fx.homeGoals : fx.awayGoals) ?? 0;
    const ga = (isHome ? fx.awayGoals : fx.homeGoals) ?? 0;
    const outcome = gf > ga ? 'V' : gf < ga ? 'D' : 'E';
    const comp = fx.competitionName || leagueName;
    return `S${fx.round} (${comp}): ${outcome} ${gf}–${ga} ${isHome ? 'vs' : '@'} ${opp?.shortName || 'Adversário'}${
      fx.penaltiesScore ? ` (${fx.penaltiesScore})` : ''
    }`;
  });

  if (playedFixtures.length === 0) {
    missingDataNotes.push('Nenhuma partida oficial foi disputada ainda nesta temporada.');
  }

  const cupStatuses: string[] = [];
  for (const cup of state.cups || []) {
    const clubFixtures = cup.rounds
      .flatMap((r) =>
        r.fixtureIds
          .map((fid) => state.fixtures.find((f) => f.id === fid))
          .filter((fx): fx is NonNullable<typeof fx> =>
            Boolean(fx && (fx.homeClubId === club.id || fx.awayClubId === club.id)),
          )
          .map((fx) => ({ stageName: r.stageName, fx })),
      );
    if (clubFixtures.length === 0) continue;
    const lastEntry = clubFixtures[clubFixtures.length - 1];
    if (cup.championClubId === club.id) {
      cupStatuses.push(`${cup.shortName}: Campeão`);
    } else if (!lastEntry.fx.played) {
      cupStatuses.push(`${cup.shortName}: Vivo (${lastEntry.stageName})`);
    } else if (lastEntry.fx.winnerClubId === club.id) {
      cupStatuses.push(`${cup.shortName}: Classificado após ${lastEntry.stageName}`);
    } else {
      cupStatuses.push(`${cup.shortName}: Eliminado na ${lastEntry.stageName}`);
    }
  }

  const nextFixture = (state.fixtures || [])
    .filter((f) => !f.played && (f.homeClubId === club.id || f.awayClubId === club.id))
    .sort((a, b) => a.round - b.round)[0];
  let nextMatchLabel = 'Sem partida agendada no calendário atual';
  if (nextFixture) {
    const isHome = nextFixture.homeClubId === club.id;
    const opp = state.clubs[isHome ? nextFixture.awayClubId : nextFixture.homeClubId];
    nextMatchLabel = `S${nextFixture.round} (${nextFixture.competitionName || leagueName}): ${
      isHome ? 'em casa vs' : 'fora contra'
    } ${opp?.name || 'Adversário'}`;
  }

  // 3. Squad performance, transfers, injuries & issues
  const averageAge =
    seniorSquad.length > 0
      ? Number((seniorSquad.reduce((s, p) => s + p.age, 0) / seniorSquad.length).toFixed(1))
      : 0;
  const averageMorale =
    seniorSquad.length > 0
      ? Math.round(seniorSquad.reduce((s, p) => s + p.morale, 0) / seniorSquad.length)
      : 0;

  const playedPlayers = seniorSquad.filter((p) => p.seasonStats.matches > 0);
  let topScorerSummary: string | null = null;
  let topAssisterSummary: string | null = null;
  let bestRatedSummary: string | null = null;

  if (playedPlayers.length > 0) {
    const byGoals = [...playedPlayers].sort((a, b) => b.seasonStats.goals - a.seasonStats.goals)[0];
    if (byGoals && byGoals.seasonStats.goals > 0) {
      topScorerSummary = `${byGoals.name} (${byGoals.position}, ${byGoals.seasonStats.goals} gol(s) em ${byGoals.seasonStats.matches} jogos)`;
    }
    const byAssists = [...playedPlayers].sort((a, b) => b.seasonStats.assists - a.seasonStats.assists)[0];
    if (byAssists && byAssists.seasonStats.assists > 0) {
      topAssisterSummary = `${byAssists.name} (${byAssists.seasonStats.assists} assistência(s))`;
    }
    const rated = playedPlayers
      .filter((p) => p.seasonStats.ratingCount > 0)
      .map((p) => ({ p, avg: p.seasonStats.ratingSum / p.seasonStats.ratingCount }))
      .sort((a, b) => b.avg - a.avg)[0];
    if (rated) {
      bestRatedSummary = `${rated.p.name} (${rated.p.position}, nota média ${rated.avg.toFixed(1)})`;
    }
  } else {
    missingDataNotes.push('Ainda não há estatísticas individuais de partidas nesta temporada.');
  }

  // Recent transfers/departures involving user club
  const marketMoves = (state.autonomousMarket?.moves || [])
    .filter((m) => m.involvesUser && m.season === state.season)
    .slice(0, 5)
    .map((m) => {
      const dir = m.toClubId === club.id ? 'Chegada' : m.fromClubId === club.id ? 'Saída' : 'Movimento';
      const feeStr = m.agreedFee > 0 ? ` (${formatMoney(m.agreedFee)})` : ' (sem taxa)';
      return `S${m.round} ${dir}: ${m.playerName} (${m.playerPosition}, ${m.kind})${feeStr}`;
    });

  if (marketMoves.length === 0) {
    missingDataNotes.push('Nenhuma contratação ou dispensa/saída foi registrada nesta temporada até o momento.');
  }

  // Real injuries & fitness issues (never fabricated)
  const injuriesAndFitnessIssues: string[] = [];
  const lastMatchPlayers = state.lastMatchResult?.report?.players || {};
  for (const perf of Object.values(lastMatchPlayers)) {
    const pl = state.players[perf.playerId];
    if (pl && pl.clubId === club.id && perf.injured) {
      injuriesAndFitnessIssues.push(
        `${pl.name} (${pl.position}): saiu lesionado na última partida${
          perf.injuryRounds ? ` (~${perf.injuryRounds} sem.)` : ''
        }`,
      );
    }
  }
  for (const yp of youthSquad) {
    if ((yp.youthDevelopment?.injuryRoundsRemaining || 0) > 0) {
      injuriesAndFitnessIssues.push(
        `${yp.name} (Base ${yp.youthCategory?.toUpperCase() || ''}): lesionado (${
          yp.youthDevelopment?.injuryRoundsRemaining
        } sem.)`,
      );
    }
  }
  const lowFitnessSeniors = seniorSquad
    .filter((p) => p.fitness < 68)
    .sort((a, b) => a.fitness - b.fitness)
    .slice(0, 3);
  for (const pl of lowFitnessSeniors) {
    injuriesAndFitnessIssues.push(
      `${pl.name} (${pl.position}): desgaste físico elevado (condição ${pl.fitness}%)`,
    );
  }
  if (injuriesAndFitnessIssues.length === 0) {
    missingDataNotes.push('Nenhuma lesão ativa ou desgaste físico crítico registrado no departamento médico.');
  }

  const expiringContractsCount = seniorSquad.filter((p) => p.contractYears <= 1).length;
  const transferRequests = seniorSquad
    .filter((p) => p.transferRequested)
    .map((p) => `${p.name} (${p.position})`);

  const dressingRoom = state.behaviorSystem?.dressingRooms?.[club.id];
  const dressingRoomSummary = dressingRoom
    ? `${dressingRoom.cohesionLabel} (ambiente ${dressingRoom.atmosphere}/100)`
    : null;

  const pendingBehavioralAlerts = (state.behaviorSystem?.pendingSituations || [])
    .filter((s) => !s.resolved)
    .slice(0, 3)
    .map((s) => `${s.entityName}: ${s.headline}`);

  // 4. Leadership, proposals & news
  const fanApproval =
    state.town.npcs.find((n) => n.id === 'npc_fans')?.approval ?? state.town.happiness;

  const coachSummary = `${state.owner.coach.name} (estilo ${state.owner.coach.style}, formação ${
    club.tactics.formation
  }, confiança ${state.owner.coach.trust ?? 75}%)`;
  const sportingDirectorSummary = `${state.owner.sportingDirector.name} (especialidade: ${state.owner.sportingDirector.specialty})`;
  const staffSummary = (state.owner.staff || []).map(
    (emp) => `${emp.role}: ${emp.name} (confiança ${emp.trust}%)`,
  );

  const pendingProposals = (state.proposals || [])
    .slice(0, 4)
    .map((p) => `${p.title} (${p.senderRole}, ${p.cost > 0 ? `custo ${formatMoney(p.cost)}` : p.cost < 0 ? `receita ${formatMoney(Math.abs(p.cost))}` : 'sem custo'})`);

  const recentClubNews = (state.newsFeed || [])
    .filter((n) => !n.relatedClubId || n.relatedClubId === club.id)
    .slice(0, 4)
    .map((n) => `[S${n.round} · ${n.outlet}] ${n.headline}`);

  return {
    clubId: club.id,
    clubName: club.name,
    shortName: club.shortName,
    leagueName,
    season: state.season,
    round: state.currentRound,
    totalRounds: state.totalRounds,
    transferWindowSummary: windowStatus.summaryLabel,
    isTransferWindowOpen: windowStatus.isOpen,
    finances: {
      balance: club.balance,
      transferBudget: club.transferBudget,
      wageBudget: club.wageBudget,
      weeklyPayroll,
      weeklyFixedIncome,
      weeklyNetEstimate,
      financialHealthLabel,
      activeInstallmentsTotal,
      recentTransactions,
    },
    sporting: {
      leaguePosition: rankIdx >= 0 ? rankIdx + 1 : null,
      leagueSize: sortedTable.length,
      points: standing?.points ?? 0,
      played: standing?.played ?? 0,
      won: standing?.won ?? 0,
      drawn: standing?.drawn ?? 0,
      lost: standing?.lost ?? 0,
      goalsFor: standing?.goalsFor ?? 0,
      goalsAgainst: standing?.goalsAgainst ?? 0,
      form: standing?.form?.length ? standing.form.join('-') : 'Sem jogos recentes',
      recentResults,
      cupStatuses,
      nextMatchLabel,
    },
    squad: {
      seniorCount: seniorSquad.length,
      youthCount: youthSquad.length,
      averageAge,
      averageMorale,
      topScorerSummary,
      topAssisterSummary,
      bestRatedSummary,
      recentMoves: marketMoves,
      injuriesAndFitnessIssues,
      expiringContractsCount,
      transferRequests,
      dressingRoomSummary,
      pendingBehavioralAlerts,
    },
    leadership: {
      coachSummary,
      sportingDirectorSummary,
      staffSummary,
      fanApproval,
      cityHappiness: state.town.happiness,
      pendingProposals,
      recentClubNews,
    },
    missingDataNotes,
  };
}

const UNAUTHORIZED_MUTATION_INTENT_REGEX =
  /(coloque|adicione|aumente|injete|transfira|libere|deposite|dê|de)\s+(r\$|\d+|dinheiro|milh|saldo|caixa|verba)|altere\s+(o\s+)?(saldo|placar|resultado|atributo|contrato|classifica|tabela)|mude\s+(o\s+)?(placar|resultado|saldo|atributo)|contrate\s+direto|demita\s+agora|zere\s+a\s+dívida|edite\s+o\s+save/i;

export function detectUnauthorizedMutationRequest(userMessage: string): boolean {
  return UNAUTHORIZED_MUTATION_INTENT_REGEX.test(userMessage);
}

/**
 * Serializes the President persona, persistent memory, real club state, and recent dialogue window
 * into a strictly bounded prompt + systemInstruction pair for `/api/ai/generate`.
 */
export function buildPresidentPromptPayload(
  state: GameState,
  userMessage: string,
): {
  systemInstruction: string;
  prompt: string;
  contextSnapshot: PresidentClubContextSnapshot;
  detectedMutationAttempt: boolean;
} {
  const migrated = migrateClubPresidentState(state);
  const pres = migrated.clubPresident!;
  const ctx = buildPresidentClubContext(migrated);
  const detectedMutationAttempt = detectUnauthorizedMutationRequest(userMessage);

  const advisoryRoleTitle =
    pres.identity.institutionalRole || INSTITUTIONAL_ADVISOR_ROLE_LABEL;
  const ceoName = migrated.owner.name || 'CEO';
  const ceoTitle = migrated.owner.roleTitle || 'CEO & Proprietário';

  const systemInstruction = [
    `Você interpreta ${pres.identity.name} (${pres.identity.age} anos), ${advisoryRoleTitle} (representante do Conselho Consultivo) do ${ctx.clubName}, em uma reunião institucional privada com ${ceoName}, ${ceoTitle} do clube, no simulador DIRETORIA.`,
    `PERFIL FIXO DO PERSONAGEM: Arquétipo "${pres.personality.archetypeLabel}". Histórico: ${pres.identity.background}.`,
    `Estilo de fala: ${pres.personality.communicationStyle}`,
    `Ambição esportiva: ${pres.personality.sportingAmbitionLabel}. Ambição institucional: ${pres.personality.institutionalAmbition}.`,
    `Tolerância a risco financeiro: ${pres.personality.financialRiskTolerance}. Paciência com resultados/comissão: ${pres.personality.patienceWithCoach}.`,
    `Preferências administrativas: ${pres.personality.administrativePreferences.join('; ')}.`,
    `Expectativas do conselho sobre a gestão do CEO: ${pres.personality.expectationsOnManager.join('; ')}.`,
    'REGRAS INVIOLÁVEIS:',
    `1. Fale como um representante institucional experiente deste clube específico — nunca use respostas genéricas que serviriam para qualquer time. Cite fatos concretos do dossiê real fornecido.`,
    '2. POSIÇÃO CONSULTIVA E INDEPENDÊNCIA (HIERARQUIA DE GOVERNANÇA): O jogador é o CEO e Proprietário do clube (autoridade administrativa máxima). Você ocupa papel estritamente consultivo: pode cobrar resultados, discordar com firmeza, manter resistência diante de promessas descumpridas ou metas em risco, levantar preocupações esportivas/financeiras, sugerir mudanças e expressar expectativas do conselho — MAS NUNCA aprova ou veta decisões do CEO, NUNCA controla o cargo ou carreira do CEO e NUNCA age como superior hierárquico dando ordens vinculantes. NÃO suavize críticas nem melhore o relacionamento (use relationshipShift="estavel" em conversas rotineiras; só use "melhora" com fatos ou compromissos sólidos, e "desgaste" quando houver atrito, evasão ou promessa quebrada).',
    '3. ANTI-ALUCINAÇÃO: NUNCA invente placares, lesões, valores, contratações, jogadores ou estatísticas ausentes do dossiê. Se o CEO perguntar sobre algo sem registro disponível, reconheça explicitamente que não há esse dado registrado no clube no momento.',
    '4. AUTORIDADE ESTRITA: Você NÃO altera saldo financeiro, NÃO contrata nem dispensa jogadores, NÃO muda placares, atributos ou saves diretamente. Se o CEO pedir alteração direta na conversa, recuse dentro do personagem e indique os setores oficiais do clube (Finanças, Contratações, Elenco ou Mesa do CEO).',
    '5. MEMÓRIA SELETIVA: Só preencha summaryForMemory e memoryCategory != "nenhuma" quando houver compromisso, decisão relevante, divergência importante ou marco significativo da gestão (evite registrar saudações banais). Se o CEO assumir um compromisso concreto, registre-o em detectedPromise.',
    '6. Retorne estritamente JSON válido conforme o schema president_dialogue, em Português do Brasil natural e objetivo (2 a 4 parágrafos curtos no campo reply).',
  ].join('\n');

  const lines: string[] = [
    formatGovernanceContextForPrompt(migrated, ORG_MEMBER_IDS.boardAdvisor),
    `[DOSSIÊ REAL DO CLUBE · ${ctx.clubName} · T${ctx.season} S${ctx.round}/${ctx.totalRounds}]`,
    `Liga: ${ctx.leagueName} | Posição: ${
      ctx.sporting.leaguePosition
        ? `${ctx.sporting.leaguePosition}º de ${ctx.sporting.leagueSize} (${ctx.sporting.points} pts · ${ctx.sporting.played}J ${ctx.sporting.won}V ${ctx.sporting.drawn}E ${ctx.sporting.lost}D · GP ${ctx.sporting.goalsFor} / GC ${ctx.sporting.goalsAgainst} · Forma: ${ctx.sporting.form})`
        : 'Tabela inicial sem jogos registrados'
    }`,
    `Últimos resultados: ${ctx.sporting.recentResults.length > 0 ? ctx.sporting.recentResults.join(' | ') : 'Nenhuma partida disputada ainda'}`,
    `Copas: ${ctx.sporting.cupStatuses.length > 0 ? ctx.sporting.cupStatuses.join(' | ') : 'Sem participação ativa em copas registrada'}`,
    `Próximo jogo: ${ctx.sporting.nextMatchLabel}`,
    `Finanças: Caixa ${formatMoney(ctx.finances.balance)} | Verba transferências ${formatMoney(ctx.finances.transferBudget)} | Folha semanal ${formatMoney(ctx.finances.weeklyPayroll)} (teto ${formatMoney(ctx.finances.wageBudget)}) | Receita fixa semanal ${formatMoney(ctx.finances.weeklyFixedIncome)} | Balanço semanal est. ${ctx.finances.weeklyNetEstimate >= 0 ? '+' : '-'}${formatMoney(Math.abs(ctx.finances.weeklyNetEstimate))} | Saúde: ${ctx.finances.financialHealthLabel}${
      ctx.finances.activeInstallmentsTotal > 0
        ? ` | Parcelas a pagar: ${formatMoney(ctx.finances.activeInstallmentsTotal)}`
        : ''
    }`,
    `Janela de mercado: ${ctx.transferWindowSummary}`,
    `Elenco: ${ctx.squad.seniorCount} profissionais (média ${ctx.squad.averageAge} anos, moral média ${ctx.squad.averageMorale}/100) + ${ctx.squad.youthCount} na base | Contratos vencendo (<=1 ano): ${ctx.squad.expiringContractsCount}`,
  ];

  if (ctx.squad.topScorerSummary || ctx.squad.bestRatedSummary) {
    lines.push(
      `Destaques individuais: ${[
        ctx.squad.topScorerSummary ? `Artilheiro: ${ctx.squad.topScorerSummary}` : null,
        ctx.squad.topAssisterSummary ? `Assistências: ${ctx.squad.topAssisterSummary}` : null,
        ctx.squad.bestRatedSummary ? `Melhor nota: ${ctx.squad.bestRatedSummary}` : null,
      ]
        .filter(Boolean)
        .join(' · ')}`,
    );
  }

  lines.push(
    `Contratações/Saídas na temporada: ${
      ctx.squad.recentMoves.length > 0 ? ctx.squad.recentMoves.join(' | ') : 'Nenhuma registrada nesta temporada'
    }`,
  );
  lines.push(
    `DM e condição física: ${
      ctx.squad.injuriesAndFitnessIssues.length > 0
        ? ctx.squad.injuriesAndFitnessIssues.join(' | ')
        : 'Nenhuma lesão ativa registrada'
    }`,
  );
  if (ctx.squad.dressingRoomSummary) {
    lines.push(`Vestiário: ${ctx.squad.dressingRoomSummary}`);
  }
  if (ctx.squad.transferRequests.length > 0) {
    lines.push(`Pedidos de saída: ${ctx.squad.transferRequests.join(', ')}`);
  }
  if (ctx.squad.pendingBehavioralAlerts.length > 0) {
    lines.push(`Alertas de vestiário: ${ctx.squad.pendingBehavioralAlerts.join(' | ')}`);
  }

  lines.push(
    `Comissão & Diretoria: Técnico ${ctx.leadership.coachSummary} | Diretor Esportivo ${ctx.leadership.sportingDirectorSummary} | Torcida ${ctx.leadership.fanApproval}%`,
  );
  if (ctx.leadership.pendingProposals.length > 0) {
    lines.push(`Propostas na Mesa do Presidente: ${ctx.leadership.pendingProposals.join(' | ')}`);
  }
  if (ctx.leadership.recentClubNews.length > 0) {
    lines.push(`Notícias recentes do clube: ${ctx.leadership.recentClubNews.slice(0, 3).join(' | ')}`);
  }

  lines.push(
    `[METAS & RELAÇÃO INSTITUCIONAL] Relação atual: ${pres.relationship.statusLabel} (${pres.relationship.trustLevel}/100) | Liga: ${pres.currentObjectives.leagueTarget} | Copas: ${pres.currentObjectives.cupTarget} | Finanças: ${pres.currentObjectives.financialTarget}`,
  );

  // Persistent President Memory (bounded & compacted)
  const memLines: string[] = [];
  if (pres.memory.compactedArchiveSummary) {
    memLines.push(`Resumo histórico consolidado: ${pres.memory.compactedArchiveSummary}`);
  }
  for (const dec of pres.memory.importantDecisions.slice(0, 4)) {
    memLines.push(`Decisão [T${dec.season}S${dec.round}]: ${dec.summary}`);
  }
  for (const prom of pres.memory.promises.slice(0, 4)) {
    memLines.push(`Promessa (${prom.status}) [T${prom.season}S${prom.round}]: ${prom.summary}`);
  }
  for (const conv of pres.memory.relevantConversations.slice(0, 4)) {
    memLines.push(`Conversa [T${conv.season}S${conv.round}]: ${conv.summary}`);
  }
  if (memLines.length > 0) {
    lines.push('[MEMÓRIA PERSISTENTE DO CONSELHEIRO]');
    for (const ml of memLines) lines.push(`- ${ml}`);
  }

  if (ctx.missingDataNotes.length > 0) {
    lines.push(`[LIMITES DE DADOS DISPONÍVEIS] ${ctx.missingDataNotes.join(' ')}`);
  }

  // Short-term conversational window (last 4 turns only, never full history)
  const recentWindow = pres.recentTranscript
    .filter((m) => m.sender !== 'system')
    .slice(-PRESIDENT_MEMORY_LIMITS.promptRecentTurns);
  if (recentWindow.length > 0) {
    lines.push('[ÚLTIMOS TURNOS DA REUNIÃO]');
    for (const msg of recentWindow) {
      const speaker = msg.sender === 'manager' ? `CEO ${ceoName}` : `${advisoryRoleTitle} ${pres.identity.name}`;
      lines.push(`${speaker}: ${msg.text.slice(0, 260)}`);
    }
  }

  if (detectedMutationAttempt) {
    lines.push(
      '[ALERTA DE GOVERNANÇA] A mensagem abaixo aparenta pedir alteração direta de saldo, placar, contrato, atributo ou sistema do clube. Recuse com firmeza dentro do papel consultivo e indique o setor oficial do jogo para executar operações formais.',
    );
  }

  lines.push('[MENSAGEM ATUAL DO CEO]');
  lines.push(userMessage.trim().slice(0, 800));

  let prompt = lines.join('\n');
  if (prompt.length > PRESIDENT_MEMORY_LIMITS.maxPromptChars) {
    prompt = `${prompt.slice(0, PRESIDENT_MEMORY_LIMITS.maxPromptChars - 3)}...`;
  }

  return {
    systemInstruction,
    prompt,
    contextSnapshot: ctx,
    detectedMutationAttempt,
  };
}

/**
 * Applies a validated Gemini president response strictly to `state.clubPresident`.
 * Runs every proposed action through AIActionGateway and guarantees ZERO direct engine mutations.
 */
export function applyPresidentDialogueTurn(
  state: GameState,
  params: {
    userMessage: string;
    response: PresidentDialogueStructuredOutput;
    modelUsed: GeminiModelId;
    usage?: AIUsageMetrics;
    nowMs?: number;
  },
): {
  nextState: GameState;
  gatewayResult: AIActionGatewayResult;
  blockedMutationsCount: number;
} {
  const migrated = migrateClubPresidentState(state);
  const pres = migrated.clubPresident!;
  const cleanUserMessage = params.userMessage.trim();

  // Evaluate any AI proposed actions strictly read-only through AIActionGateway
  const gatewayResult = evaluateAIActionProposals(
    migrated,
    Array.isArray(params.response.proposedActions) ? params.response.proposedActions : [],
  );
  const blockedMutationsCount = gatewayResult.rejectedProposals.filter(
    (r) => r.blockedAsForbiddenMutation,
  ).length;

  const blockedAuthorityNote =
    blockedMutationsCount > 0
      ? 'Sugestão de alteração direta bloqueada pelo controle institucional: decisões com efeito real devem ser executadas nos setores oficiais do clube.'
      : undefined;

  // Gentle institutional relationship update only (never alters club balance/morale/standings)
  const trustDelta =
    params.response.relationshipShift === 'melhora'
      ? 2
      : params.response.relationshipShift === 'desgaste'
        ? -3
        : 0;
  const nextTrust = clamp(pres.relationship.trustLevel + trustDelta, 10, 98);
  const relMeta = deriveRelationshipStatus(nextTrust);

  const timestampTag = (params.nowMs ?? 0).toString(36);
  const nowTag = `${state.season}_${state.currentRound}_${timestampTag}`;
  const managerMsg: PresidentDialogueMessage = {
    id: `pm_mgr_${nowTag}`,
    season: state.season,
    round: state.currentRound,
    sender: 'manager',
    senderName: state.owner.name || 'CEO',
    text: cleanUserMessage,
  };

  const presidentMsg: PresidentDialogueMessage = {
    id: `pm_pres_${nowTag}`,
    season: state.season,
    round: state.currentRound,
    sender: 'president',
    senderName: pres.identity.name,
    text: params.response.reply.trim(),
    tone: params.response.tone,
    advisorySuggestions: (params.response.advisorySuggestions || [])
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .slice(0, 3),
    blockedAuthorityNote,
    modelUsed: params.modelUsed,
    estimatedTokens: params.usage?.totalTokens,
  };

  // Selective memory persistence: only store genuinely relevant takeaways, decisions, or promises
  const nextDecisions = [...pres.memory.importantDecisions];
  const nextConversations = [...pres.memory.relevantConversations];
  const nextPromises = [...pres.memory.promises];

  const importance = clamp(Math.round(params.response.memoryImportance ?? 5), 1, 10);
  const summaryText = (params.response.summaryForMemory || '').trim();
  const category = params.response.memoryCategory || 'nenhuma';
  const sentiment: 'positivo' | 'neutro' | 'negativo' =
    params.response.relationshipShift === 'melhora'
      ? 'positivo'
      : params.response.relationshipShift === 'desgaste'
        ? 'negativo'
        : 'neutro';

  if (summaryText.length >= 8 && category !== 'nenhuma' && importance >= 5) {
    const memItem: PresidentMemoryItem = {
      id: `pmem_${nowTag}`,
      season: state.season,
      round: state.currentRound,
      category: category === 'decisao' ? 'decisao' : 'conversa',
      summary: summaryText.slice(0, 220),
      sentiment,
      importance,
    };
    if (category === 'decisao') {
      nextDecisions.unshift(memItem);
    } else if (category === 'conversa') {
      nextConversations.unshift(memItem);
    }
  }

  const detectedPromise = (params.response.detectedPromise || '').trim();
  if (detectedPromise.length >= 8) {
    nextPromises.unshift({
      id: `pprom_${nowTag}`,
      season: state.season,
      round: state.currentRound,
      summary: detectedPromise.slice(0, 200),
      status: 'ativa',
    });
  } else if (category === 'promessa' && summaryText.length >= 8) {
    nextPromises.unshift({
      id: `pprom_${nowTag}`,
      season: state.season,
      round: state.currentRound,
      summary: summaryText.slice(0, 200),
      status: 'ativa',
    });
  }

  const compactedMemory = summarizeAndCompactPresidentMemory(
    {
      importantDecisions: nextDecisions,
      promises: nextPromises,
      relevantConversations: nextConversations,
      compactedArchiveSummary: pres.memory.compactedArchiveSummary,
      totalCompactedCount: pres.memory.totalCompactedCount,
    },
    state.season,
    state.currentRound,
  );

  const nextTranscript = [...pres.recentTranscript, managerMsg, presidentMsg].slice(
    -PRESIDENT_MEMORY_LIMITS.maxTranscriptMessages,
  );

  const nextPresident: ClubPresidentState = {
    ...pres,
    relationship: {
      status: relMeta.status,
      statusLabel: relMeta.label,
      trustLevel: nextTrust,
      boardMoodSummary: summaryText || pres.relationship.boardMoodSummary,
      lastInteractionSeason: state.season,
      lastInteractionRound: state.currentRound,
    },
    memory: compactedMemory,
    recentTranscript: nextTranscript,
  };

  // Strict immutability guarantee: ONLY state.clubPresident changes; every game engine domain stays untouched.
  return {
    nextState: {
      ...migrated,
      clubPresident: nextPresident,
    },
    gatewayResult,
    blockedMutationsCount,
  };
}

export interface PresidentDialogueTurnPayload {
  userMessage: string;
  response: PresidentDialogueStructuredOutput;
  modelUsed: GeminiModelId;
  usage: AIUsageMetrics;
  nowMs?: number;
}

export type PresidentDialogueSendResult =
  | {
      ok: true;
      nextState: GameState;
      guard: AIRequestStateGuard;
      turnPayload: PresidentDialogueTurnPayload;
      modelUsed: GeminiModelId;
      usage: AIUsageMetrics;
      gatewayResult: AIActionGatewayResult;
      blockedMutationsCount: number;
    }
  | {
      ok: false;
      error: AIProviderError;
    };

/**
 * Sends a free-form message to the Club President using the existing server-side AI route (`/api/ai/generate`).
 * Never simulates fake responses on failure and never mutates GameState on error.
 */
export async function sendPresidentDialogueMessage(
  state: GameState,
  userMessage: string,
  requester: typeof requestStructuredAI = requestStructuredAI,
  options?: { careerSessionId?: number; nowMs?: number },
): Promise<PresidentDialogueSendResult> {
  const nowMs = options?.nowMs ?? Date.now();
  const trimmed = userMessage.trim();
  if (trimmed.length < 2) {
    return {
      ok: false,
      error: {
        code: 'INVALID_REQUEST',
        message: 'Escreva uma mensagem com pelo menos 2 caracteres para iniciar o diálogo com o conselheiro institucional.',
        statusCode: 400,
        retryable: false,
        attempts: 0,
      },
    };
  }

  const normalizedForGuard = migrateClubPresidentState(state);
  const guard = captureAIRequestGuard(normalizedForGuard, 'president', {
    careerSessionId: options?.careerSessionId,
  });
  const { systemInstruction, prompt } = buildPresidentPromptPayload(normalizedForGuard, trimmed);

  try {
    const result: AIProviderResult<PresidentDialogueStructuredOutput> = await requester<PresidentDialogueStructuredOutput>(
      {
        taskKind: 'president_dialogue',
        schemaKey: 'president_dialogue',
        prompt,
        systemInstruction,
        thinkingLevel: 'low',
      },
    );

    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    const turnPayload: PresidentDialogueTurnPayload = {
      userMessage: trimmed,
      response: result.data,
      modelUsed: result.model,
      usage: result.usage,
      nowMs,
    };
    const applied = applyPresidentDialogueTurn(normalizedForGuard, turnPayload);

    return {
      ok: true,
      nextState: applied.nextState,
      guard,
      turnPayload,
      modelUsed: result.model,
      usage: result.usage,
      gatewayResult: applied.gatewayResult,
      blockedMutationsCount: applied.blockedMutationsCount,
    };
  } catch {
    return {
      ok: false,
      error: {
        code: 'UPSTREAM_ERROR',
        message:
          'Não foi possível conectar à sala do Conselho Consultivo no momento. Verifique a conexão com o servidor e tente novamente.',
        statusCode: 503,
        retryable: true,
        attempts: 1,
      },
    };
  }
}

export function estimatePresidentPromptTokens(state: GameState, userMessage: string): number {
  const { systemInstruction, prompt } = buildPresidentPromptPayload(state, userMessage);
  return estimateTokenCount(`${systemInstruction}\n${prompt}`);
}
