import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowUpRight,
  BookOpen,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Loader2,
  Megaphone,
  Mic,
  Newspaper,
  PenTool,
  Quote,
  Search,
  ShieldAlert,
  User,
} from 'lucide-react';
import {
  BoardStatementType,
  GameState,
  NewsArticle,
  NewsCategory,
  NewsEditorialKind,
  NewsOutlet,
  Player,
  PressInterviewKind,
  WorkspaceTab,
} from '../types/game';
import {
  BOARD_STATEMENTS_META,
  hasPublishedStatementThisRound,
} from '../engine/newsEngine';
import { sortLeagueStandings } from '../engine/seasonEngine';
import { formatMoney } from '../utils/format';
import {
  ALL_PRESS_OUTLETS,
  MAX_AI_ARTICLES_PER_ROUND,
  extractVerifiableClubEvents,
  generatePressArticle,
  getEditorialKindLabel,
  getLeadJournalistForOutlet,
  getRemainingAIArticlesThisRound,
  migratePressAIState,
} from '../ai/pressAI';
import {
  findVerifiableCorrectionEvidence,
  getVerificationStatusLabel,
  resolveArticleVerificationStatus,
} from '../engine/pressRepercussionEngine';
import type { DispatchAIOperationFn } from '../ai/aiStateTransaction';
import { PressInterviewRoom } from './PressInterviewRoom';
import { PressOutletsDirectory } from './PressOutletsDirectory';

interface NewsViewProps {
  state: GameState;
  onPublishStatement: (statementType: BoardStatementType) => void;
  onMarkArticleRead: (articleId: string) => void;
  onMarkAllRead: () => void;
  onInspectPlayer: (player: Player) => void;
  onOpenTab: (tab: WorkspaceTab) => void;
  onDispatchAIOperation?: DispatchAIOperationFn;
  getCareerSessionId?: () => number;
}

type PressSectionTab = 'edicao' | 'coletiva' | 'redacoes';

const CATEGORY_LABELS: Record<NewsCategory, string> = {
  desempenho: 'Desempenho',
  mercado: 'Mercado',
  diretoria: 'Diretoria',
};

const CATEGORY_TEXT_COLOR: Record<NewsCategory, string> = {
  desempenho: 'text-emerald-700',
  mercado: 'text-sky-700',
  diretoria: 'text-amber-700',
};

const EDITORIAL_KIND_COLOR: Record<NewsEditorialKind, string> = {
  noticia: 'text-emerald-800',
  analise: 'text-sky-800',
  opiniao: 'text-amber-800',
  especulacao: 'text-violet-800',
  entrevista: 'text-teal-800',
  coletiva: 'text-[#0F764A]',
};

const COMMISSION_FORMATS: Array<{
  kind: 'noticia' | 'analise' | 'opiniao' | 'especulacao';
  label: string;
  hint: string;
}> = [
  { kind: 'noticia', label: 'Reportagem', hint: 'Estritamente factual' },
  { kind: 'analise', label: 'Análise', hint: 'Leitura tática ou de gestão' },
  { kind: 'opiniao', label: 'Opinião', hint: 'Coluna assinada' },
  { kind: 'especulacao', label: 'Especulação', hint: 'Cenário de mercado rotulado' },
];

export const NewsView: React.FC<NewsViewProps> = ({
  state,
  onPublishStatement,
  onMarkArticleRead,
  onMarkAllRead,
  onInspectPlayer,
  onOpenTab,
  onDispatchAIOperation,
  getCareerSessionId,
}) => {
  const migratedState = useMemo(() => migratePressAIState(state), [state]);
  const latestStateRef = useRef<GameState>(migratedState);
  latestStateRef.current = migratedState;
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const pressAI = migratedState.pressAI!;

  const [activeSection, setActiveSection] = useState<PressSectionTab>('edicao');
  const [selectedCategory, setSelectedCategory] = useState<'all' | NewsCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [freshArticleIds, setFreshArticleIds] = useState<Set<string>>(() => new Set());

  // On-demand press coverage composer (collapsed by default — never auto-calls Gemini)
  const [composerOpen, setComposerOpen] = useState(false);
  const [commissionOutlet, setCommissionOutlet] = useState<NewsOutlet>('Gazeta do Gramado');
  const [commissionFormat, setCommissionFormat] = useState<
    'noticia' | 'analise' | 'opiniao' | 'especulacao'
  >('analise');
  const [commissionEventId, setCommissionEventId] = useState<string>('');
  const [commissionAngle, setCommissionAngle] = useState<string>('');
  const [generatingArticle, setGeneratingArticle] = useState(false);
  const [articleError, setArticleError] = useState<string | null>(null);
  const [articleFeedback, setArticleFeedback] = useState<{
    effects: string[];
    blockedNote?: string;
    fromCache?: boolean;
  } | null>(null);

  // Deep-link presets when navigating from Redações -> Entrevista
  const [interviewPresetKind, setInterviewPresetKind] = useState<
    PressInterviewKind | undefined
  >(undefined);
  const [interviewPresetJournalist, setInterviewPresetJournalist] = useState<
    string | undefined
  >(undefined);

  const club = migratedState.clubs[migratedState.userClubId];
  const league = migratedState.leagues.find((l) => l.id === club.leagueId);
  const feed = useMemo(() => migratedState.newsFeed || [], [migratedState.newsFeed]);
  const statementUsed = hasPublishedStatementThisRound(migratedState);

  const verifiableContext = useMemo(
    () => extractVerifiableClubEvents(migratedState),
    [migratedState],
  );
  const remainingQuota = getRemainingAIArticlesThisRound(migratedState);

  useEffect(() => {
    if (
      verifiableContext.events.length > 0 &&
      !verifiableContext.events.some((e) => e.id === commissionEventId)
    ) {
      setCommissionEventId(verifiableContext.events[0].id);
    }
  }, [verifiableContext.events, commissionEventId]);

  const seenIdsRef = useRef<Set<string>>(new Set(feed.map((item) => item.id)));

  useEffect(() => {
    const incomingIds: string[] = [];
    for (const item of feed) {
      if (!seenIdsRef.current.has(item.id)) {
        seenIdsRef.current.add(item.id);
        incomingIds.push(item.id);
      }
    }
    if (incomingIds.length === 0) return;

    setFreshArticleIds((prev) => {
      const next = new Set(prev);
      for (const id of incomingIds) next.add(id);
      return next;
    });

    const timer = window.setTimeout(() => {
      setFreshArticleIds((prev) => {
        const next = new Set(prev);
        for (const id of incomingIds) next.delete(id);
        return next;
      });
    }, 1800);

    return () => window.clearTimeout(timer);
  }, [feed]);

  const isNewlyArrived = (id: string) =>
    freshArticleIds.has(id) || !seenIdsRef.current.has(id);

  const unreadCount = useMemo(
    () => feed.filter((item) => !item.read).length,
    [feed],
  );

  const categoryCounts = useMemo(() => {
    const counts = { all: feed.length, desempenho: 0, mercado: 0, diretoria: 0 };
    for (const item of feed) {
      counts[item.category]++;
    }
    return counts;
  }, [feed]);

  const filteredFeed = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return feed.filter((item) => {
      if (selectedCategory !== 'all' && item.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        item.headline.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.outlet.toLowerCase().includes(q) ||
        (item.journalistName?.toLowerCase().includes(q) ?? false) ||
        (item.quote?.speaker.toLowerCase().includes(q) ?? false)
      );
    });
  }, [feed, selectedCategory, searchQuery]);

  const leadArticle = filteredFeed[0] || null;
  const secondaryArticles = filteredFeed.slice(1);

  const standings = useMemo(
    () => sortLeagueStandings(migratedState.standings[club.leagueId] || {}),
    [migratedState.standings, club.leagueId],
  );
  const userRank = standings.findIndex((s) => s.clubId === club.id) + 1;
  const fanApproval =
    migratedState.town.npcs.find((n) => n.id === 'npc_fans')?.approval ?? 70;
  const coachTrust = migratedState.owner.coach.trust ?? 76;
  const mediaPressure = pressAI.publicPressureIndex;

  const handleCommissionArticle = async () => {
    if (!onDispatchAIOperation) return;
    setArticleError(null);
    setArticleFeedback(null);
    setGeneratingArticle(true);
    try {
      const journalist = getLeadJournalistForOutlet(commissionOutlet);
      const res = await generatePressArticle(
        latestStateRef.current,
        {
          outlet: commissionOutlet,
          journalistId: journalist.id,
          editorialKind: commissionFormat,
          eventId: commissionEventId || undefined,
          customAngle: commissionAngle.trim() || undefined,
        },
        {
          careerSessionId: getCareerSessionId?.(),
        },
      );
      if (!res.ok || !res.guard || !res.articlePayload) {
        if (isMountedRef.current) {
          setArticleError(
            res.error?.message ||
              'Não foi possível gerar esta cobertura agora. Tente novamente.',
          );
        }
        return;
      }
      const outcome = await onDispatchAIOperation({
        type: 'press_article_generated',
        guard: res.guard,
        payload: res.articlePayload,
      });
      if (!isMountedRef.current) return;
      if (!outcome.applied) {
        setArticleError(outcome.errorMessage);
        return;
      }
      setSelectedCategory('all');
      setCommissionAngle('');
      setArticleFeedback({
        effects: outcome.appliedEffects ?? res.appliedEffects,
        blockedNote: outcome.blockedAuthorityNote ?? res.blockedAuthorityNote,
        fromCache: res.fromCache,
      });
    } catch {
      if (isMountedRef.current) {
        setArticleError('Erro de comunicação com a redação. Tente novamente em instantes.');
      }
    } finally {
      if (isMountedRef.current) {
        setGeneratingArticle(false);
      }
    }
  };

  const handleRequestColumnFromDirectory = (outlet: NewsOutlet) => {
    setCommissionOutlet(outlet);
    setCommissionFormat('opiniao');
    setComposerOpen(true);
    setActiveSection('edicao');
  };

  const handleRequestExclusiveFromDirectory = (journalistId: string) => {
    setInterviewPresetKind('individual');
    setInterviewPresetJournalist(journalistId);
    setActiveSection('coletiva');
  };

  const handleApplyVerifiableCorrection = (article: NewsArticle) => {
    if (!onDispatchAIOperation) return;
    const candidate = findVerifiableCorrectionEvidence(latestStateRef.current, article);
    if (!candidate) return;
    void onDispatchAIOperation({
      type: 'press_editorial_correction',
      articleId: article.id,
      correctionNote: candidate.defaultNote,
      verifiableEvidence: candidate.evidence,
    });
  };

  const pendingRepercussions = useMemo(
    () => (pressAI.pendingRepercussions || []).filter((p) => p.status === 'pendente'),
    [pressAI.pendingRepercussions],
  );
  const editorialLeads = useMemo(
    () => (pressAI.editorialLeads || []).slice(0, 3),
    [pressAI.editorialLeads],
  );
  const recentReactions = useMemo(
    () => (pressAI.characterReactions || []).slice(0, 4),
    [pressAI.characterReactions],
  );

  const renderArticleMetaLine = (article: NewsArticle, isLead: boolean) => {
    const verStatus = resolveArticleVerificationStatus(article);
    const showVerificationCue =
      verStatus === 'especulacao' ||
      verStatus === 'desmentida' ||
      verStatus === 'corrigida';
    return (
      <div
        className={`flex flex-wrap items-center justify-between gap-2 ${
          isLead ? 'text-xs mb-3' : 'text-[11px] mb-2'
        }`}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
          {article.editorialKind && (
            <>
              <span
                className={`uppercase tracking-wider text-[10px] font-bold ${
                  EDITORIAL_KIND_COLOR[article.editorialKind]
                }`}
              >
                {getEditorialKindLabel(article.editorialKind)}
              </span>
              <span className="text-slate-400">·</span>
            </>
          )}
          <span className={CATEGORY_TEXT_COLOR[article.category]}>
            {CATEGORY_LABELS[article.category]}
          </span>
          <span className="text-slate-400">·</span>
          <span className={isLead ? 'text-slate-800' : 'text-slate-600'}>
            {article.outlet}
          </span>
          {showVerificationCue && (
            <>
              <span className="text-slate-400">·</span>
              <span
                className={`uppercase tracking-wide text-[10px] font-bold ${
                  verStatus === 'especulacao'
                    ? 'text-violet-700'
                    : 'text-rose-700'
                }`}
              >
                {getVerificationStatusLabel(verStatus)}
              </span>
            </>
          )}
          {article.isBreaking && (
            <>
              <span className="text-slate-400">·</span>
              <span className="text-amber-700 uppercase tracking-wide text-[10px] font-bold">
                {isLead ? 'Destaque de Capa' : 'Urgente'}
              </span>
            </>
          )}
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px] text-slate-500 tabular-nums">
          {!article.read && (
            <span className="text-emerald-700 font-sans font-bold">Nova</span>
          )}
          <span>{article.dayLabel}</span>
        </div>
      </div>
    );
  };

  const renderArticleActions = (article: NewsArticle) => {
    const relatedPlayer = article.relatedPlayerId
      ? migratedState.players[article.relatedPlayerId]
      : null;
    const correctionCandidate = onDispatchAIOperation
      ? findVerifiableCorrectionEvidence(migratedState, article)
      : null;

    return (
      <div className="flex flex-wrap items-center gap-2 pt-3 mt-3 border-t border-[#E2E8E5]">
        {relatedPlayer && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onMarkArticleRead(article.id);
              onInspectPlayer(relatedPlayer);
            }}
            className="px-2.5 py-1.5 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-slate-800 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <User className="w-3.5 h-3.5 text-sky-700" />
            Ver {relatedPlayer.name}
          </button>
        )}
        {article.category === 'mercado' && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onMarkArticleRead(article.id);
              onOpenTab('transfers');
            }}
            className="px-2.5 py-1.5 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-slate-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            Ir para Contratações
            <ArrowUpRight className="w-3.5 h-3.5 text-sky-700" />
          </button>
        )}
        {article.category === 'diretoria' && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onMarkArticleRead(article.id);
              onOpenTab('conversations');
            }}
            className="px-2.5 py-1.5 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-slate-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            Abrir Gabinete
            <ArrowUpRight className="w-3.5 h-3.5 text-amber-700" />
          </button>
        )}
        {article.category === 'desempenho' && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onMarkArticleRead(article.id);
              onOpenTab('stats');
            }}
            className="px-2.5 py-1.5 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-slate-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            Ver Ligas & Copas
            <ArrowUpRight className="w-3.5 h-3.5 text-emerald-700" />
          </button>
        )}
        {correctionCandidate && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleApplyVerifiableCorrection(article);
            }}
            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            {resolveArticleVerificationStatus(article) === 'especulacao'
              ? 'Enviar Desmentido Oficial'
              : 'Solicitar Errata com Evidência'}
          </button>
        )}
      </div>
    );
  };

  const EDITORIAL_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];
  const selectedLeadJournalist = getLeadJournalistForOutlet(commissionOutlet);

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-5">
        {/* Masthead & Edition Header */}
        <div className="relative overflow-hidden bg-white border border-[#E2E8E5] rounded-xl px-5 py-4 space-y-4">
          <img
            src={`${import.meta.env.BASE_URL}assets/images/sports_press.jpg`}
            alt="Sala de Imprensa"
            className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-15"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-white/95 via-white/90 to-[#F4F7F5]/85" />

          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-emerald-700 text-xs font-bold uppercase tracking-wider">
                <Newspaper className="w-4 h-4" />
                <span>Imprensa & Jornalismo Esportivo</span>
              </div>
              <h1 className="font-display text-xl font-bold text-slate-900">
                Edição Diária — {club.name}
              </h1>
              <p className="text-xs text-slate-600 font-mono tabular-nums">
                Temporada {migratedState.season} · Semana{' '}
                {Math.min(migratedState.currentRound, migratedState.totalRounds)}/
                {migratedState.totalRounds} · {feed.length} reportagens · {unreadCount} não
                lida(s)
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {unreadCount > 0 && activeSection === 'edicao' && (
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  className="px-3.5 py-2 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <CheckCheck className="w-4 h-4 text-emerald-700" />
                  Marcar todas como lidas
                </button>
              )}
              {activeSection !== 'coletiva' && (
                <button
                  type="button"
                  onClick={() => setActiveSection('coletiva')}
                  className="px-3.5 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5D3A] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Mic className="w-4 h-4" />
                  {pressAI.activeInterview
                    ? 'Retomar Coletiva Aberta'
                    : 'Conceder Coletiva'}
                </button>
              )}
            </div>
          </div>

          {/* Editorial Section Tabs */}
          <div
            className="relative z-10 flex flex-wrap items-center gap-1 pt-3 border-t border-[#E2E8E5]"
            role="tablist"
            aria-label="Seções da imprensa"
          >
            {(
              [
                { id: 'edicao', label: 'Edição do Dia', icon: Newspaper },
                {
                  id: 'coletiva',
                  label: pressAI.activeInterview
                    ? 'Sala de Coletiva (Aberta)'
                    : 'Sala de Coletiva & Entrevistas',
                  icon: Mic,
                },
                { id: 'redacoes', label: 'Redações & Arquivo', icon: BookOpen },
              ] as const
            ).map((sec) => {
              const Icon = sec.icon;
              const active = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveSection(sec.id)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#0F764A] text-white'
                      : 'text-slate-700 hover:bg-[#EDF2EF] hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{sec.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* SECTION 2: INTERVIEW & PRESS CONFERENCE ROOM */}
        {activeSection === 'coletiva' && onDispatchAIOperation && (
          <PressInterviewRoom
            state={migratedState}
            preselectedKind={interviewPresetKind}
            preselectedJournalistId={interviewPresetJournalist}
            onDispatchAIOperation={onDispatchAIOperation}
            getCareerSessionId={getCareerSessionId}
            onJumpToFrontPage={() => setActiveSection('edicao')}
          />
        )}

        {/* SECTION 3: OUTLETS, JOURNALISTS & STATEMENT ARCHIVE */}
        {activeSection === 'redacoes' && (
          <PressOutletsDirectory
            state={migratedState}
            onRequestColumn={handleRequestColumnFromDirectory}
            onRequestExclusive={handleRequestExclusiveFromDirectory}
          />
        )}

        {/* SECTION 1: FRONT PAGE & DAILY EDITION */}
        {activeSection === 'edicao' && (
          <>
            {/* On-Demand Editorial Coverage Bar (collapsible, never auto-calls Gemini) */}
            {onDispatchAIOperation && (
              <section className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setComposerOpen((prev) => !prev)}
                  className="w-full px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-[#F8FAF9] transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <PenTool className="w-4 h-4 text-[#0F764A]" />
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        Pautar Cobertura Especial das Redações
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Solicite sob demanda uma reportagem factual, análise, coluna ou especulação sobre fatos reais do clube
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                      {remainingQuota}/{MAX_AI_ARTICLES_PER_ROUND} pauta(s) nesta semana
                    </span>
                    {composerOpen ? (
                      <ChevronUp className="w-4 h-4 text-slate-500" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-500" />
                    )}
                  </div>
                </button>

                {composerOpen && (
                  <div className="px-5 pb-5 pt-3 border-t border-[#E2E8E5] bg-[#F8FAF9] space-y-4">
                    {articleError && (
                      <div
                        role="alert"
                        className="bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2.5 text-xs text-rose-800 flex items-start gap-2"
                      >
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
                        <span>{articleError}</span>
                      </div>
                    )}

                    {articleFeedback && (
                      <div className="bg-[#E9F7F0] border border-[#0F764A]/35 rounded-lg px-3.5 py-2.5 text-xs text-slate-800 space-y-1">
                        <div className="font-semibold text-[#0F764A]">
                          Matéria publicada na capa da Edição do Dia
                          {articleFeedback.fromCache ? ' (cache recente)' : ''}.
                        </div>
                        {articleFeedback.effects.length > 0 && (
                          <div>{articleFeedback.effects.join(' · ')}</div>
                        )}
                        {articleFeedback.blockedNote && (
                          <div className="text-amber-800 flex items-start gap-1.5 pt-1">
                            <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>{articleFeedback.blockedNote}</span>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
                      <div className="md:col-span-5 space-y-1.5">
                        <label
                          htmlFor="press-event-select"
                          className="block text-xs font-semibold text-slate-700"
                        >
                          Fato real verificável (pauta)
                        </label>
                        <select
                          id="press-event-select"
                          value={commissionEventId}
                          onChange={(e) => setCommissionEventId(e.target.value)}
                          className="w-full rounded-lg bg-white border border-[#CBD5D0] px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-[#0F764A]"
                        >
                          {verifiableContext.events.map((ev) => (
                            <option key={ev.id} value={ev.id}>
                              {ev.title}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="md:col-span-4 space-y-1.5">
                        <label
                          htmlFor="press-outlet-select"
                          className="block text-xs font-semibold text-slate-700"
                        >
                          Veículo e colunista
                        </label>
                        <select
                          id="press-outlet-select"
                          value={commissionOutlet}
                          onChange={(e) =>
                            setCommissionOutlet(e.target.value as NewsOutlet)
                          }
                          className="w-full rounded-lg bg-white border border-[#CBD5D0] px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-[#0F764A]"
                        >
                          {ALL_PRESS_OUTLETS.map((o) => {
                            const j = getLeadJournalistForOutlet(o);
                            return (
                              <option key={o} value={o}>
                                {o} — {j.name}
                              </option>
                            );
                          })}
                        </select>
                      </div>

                      <div className="md:col-span-3 space-y-1.5">
                        <label
                          htmlFor="press-format-select"
                          className="block text-xs font-semibold text-slate-700"
                        >
                          Formato editorial
                        </label>
                        <select
                          id="press-format-select"
                          value={commissionFormat}
                          onChange={(e) =>
                            setCommissionFormat(
                              e.target.value as
                                | 'noticia'
                                | 'analise'
                                | 'opiniao'
                                | 'especulacao',
                            )
                          }
                          className="w-full rounded-lg bg-white border border-[#CBD5D0] px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-[#0F764A]"
                        >
                          {COMMISSION_FORMATS.map((f) => (
                            <option key={f.kind} value={f.kind}>
                              {f.label} ({f.hint})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-end justify-between gap-3">
                      <div className="flex-1 space-y-1">
                        <label
                          htmlFor="press-angle-input"
                          className="block text-xs font-semibold text-slate-700"
                        >
                          Enfoque opcional para {selectedLeadJournalist.name}
                        </label>
                        <input
                          id="press-angle-input"
                          type="text"
                          value={commissionAngle}
                          onChange={(e) => setCommissionAngle(e.target.value)}
                          maxLength={140}
                          placeholder="Ex.: impacto tático, pressão da torcida, orçamento para reforços..."
                          className="w-full rounded-lg bg-white border border-[#CBD5D0] px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0F764A]"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={handleCommissionArticle}
                        disabled={generatingArticle || remainingQuota <= 0}
                        className="px-4 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5D3A] disabled:opacity-55 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors shrink-0"
                      >
                        {generatingArticle ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Redigindo matéria...
                          </>
                        ) : (
                          <>
                            <Newspaper className="w-3.5 h-3.5" />
                            Publicar na Edição
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* Discreet Editorial Repercussions & Active Leads Strip (offline-native) */}
            {(pendingRepercussions.length > 0 || editorialLeads.length > 0) && (
              <section className="bg-white border border-[#E2E8E5] rounded-xl px-5 py-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    {pendingRepercussions.length > 0
                      ? 'Cobranças & Pautas Acompanhadas pelas Redações'
                      : 'Radar das Redações nesta Semana'}
                  </div>
                  {pendingRepercussions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveSection('coletiva')}
                      className="text-xs font-semibold text-[#0F764A] hover:underline cursor-pointer"
                    >
                      Responder em coletiva
                    </button>
                  )}
                </div>

                <div className="divide-y divide-[#EDF2EF]">
                  {pendingRepercussions.slice(0, 2).map((rep) => (
                    <div
                      key={rep.id}
                      className="py-2 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold text-amber-800">{rep.outlet}</span>
                        <span className="text-slate-400"> · </span>
                        <span className="font-semibold text-slate-900">{rep.headline}</span>
                        <span className="text-slate-600"> — {rep.summary}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (rep.journalistId) {
                            setInterviewPresetKind('individual');
                            setInterviewPresetJournalist(rep.journalistId);
                          }
                          setActiveSection('coletiva');
                        }}
                        className="text-[11px] font-semibold text-[#0F764A] hover:underline shrink-0 cursor-pointer"
                      >
                        {rep.suggestedActionLabel || 'Esclarecer'}
                      </button>
                    </div>
                  ))}
                  {pendingRepercussions.length === 0 &&
                    editorialLeads.map((lead) => (
                      <div
                        key={lead.id}
                        className="py-2 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <span className="font-semibold text-slate-800">{lead.outlet}</span>
                          <span className="text-slate-400"> · </span>
                          <span className="text-slate-900">{lead.headlineHint}</span>
                          <span className="text-slate-500"> ({lead.contextNote})</span>
                        </div>
                        {onDispatchAIOperation && (
                          <button
                            type="button"
                            onClick={() => {
                              setCommissionOutlet(lead.outlet);
                              if (lead.eventId) setCommissionEventId(lead.eventId);
                              setCommissionFormat('analise');
                              setComposerOpen(true);
                            }}
                            className="text-[11px] font-semibold text-[#0F764A] hover:underline shrink-0 cursor-pointer"
                          >
                            Pautar
                          </button>
                        )}
                      </div>
                    ))}
                </div>
              </section>
            )}

            {/* Category Filter Tabs + Search */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                className="flex flex-wrap items-center gap-1.5"
                role="tablist"
                aria-label="Filtrar notícias por editoria"
              >
                {(
                  [
                    { id: 'all', label: 'Todas' },
                    { id: 'desempenho', label: 'Desempenho' },
                    { id: 'mercado', label: 'Mercado' },
                    { id: 'diretoria', label: 'Diretoria' },
                  ] as const
                ).map((tab) => {
                  const active = selectedCategory === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSelectedCategory(tab.id)}
                      className={`relative px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-2 ${
                        active
                          ? 'text-white'
                          : 'bg-white border border-[#E2E8E5] text-slate-700 hover:bg-[#EDF2EF] hover:text-slate-900'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="newsCategoryActiveTab"
                          transition={{ duration: 0.24, ease: EDITORIAL_EASE }}
                          className="absolute inset-0 rounded-lg bg-[#0F764A]"
                        />
                      )}
                      <span className="relative z-10">{tab.label}</span>
                      <span className="relative z-10 font-mono text-[11px] tabular-nums opacity-85">
                        {categoryCounts[tab.id]}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full sm:w-72">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar manchete, jornalista ou jornal..."
                  aria-label="Buscar notícias"
                  className="w-full pl-8 pr-3 py-2 rounded-lg bg-white border border-[#E2E8E5] text-xs text-slate-900 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500/60"
                />
              </div>
            </div>

            {/* Two-Column Editorial Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left: Front-Page Lead + News Feed */}
              <div className="lg:col-span-8 space-y-4">
                <div className="relative">
                  <AnimatePresence mode="popLayout" initial={false}>
                    {leadArticle ? (
                      <motion.article
                        key={leadArticle.id}
                        layout="position"
                        initial={
                          isNewlyArrived(leadArticle.id)
                            ? { opacity: 0, y: -18, scale: 0.985 }
                            : { opacity: 0, y: 10 }
                        }
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 12, scale: 0.985 }}
                        transition={{ duration: 0.34, ease: EDITORIAL_EASE }}
                        onClick={() =>
                          !leadArticle.read && onMarkArticleRead(leadArticle.id)
                        }
                        className={`rounded-xl p-6 cursor-pointer transition-colors duration-700 border ${
                          isNewlyArrived(leadArticle.id)
                            ? 'bg-[#E9F7F0] border-[#0F764A]'
                            : 'bg-white border-[#CBD5D0] hover:border-emerald-200'
                        }`}
                      >
                        {renderArticleMetaLine(leadArticle, true)}

                        <h2 className="font-display text-2xl font-bold text-slate-900 leading-snug mb-2">
                          {leadArticle.headline}
                        </h2>

                        {leadArticle.journalistName && (
                          <div className="text-xs text-slate-600 mb-3">
                            Por{' '}
                            <strong className="text-slate-900">
                              {leadArticle.journalistName}
                            </strong>
                            {leadArticle.journalistRole
                              ? ` · ${leadArticle.journalistRole}`
                              : ''}
                          </div>
                        )}

                        <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                          {leadArticle.summary}
                        </p>

                        {leadArticle.quote && (
                          <blockquote className="mt-4 bg-[#F8FAF9] border border-[#E2E8E5] rounded-lg p-4 space-y-2">
                            <div className="flex items-start gap-2.5">
                              <Quote className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                              <p className="text-xs sm:text-sm text-slate-800 italic leading-relaxed">
                                “{leadArticle.quote.text}”
                              </p>
                            </div>
                            <footer className="text-[11px] text-slate-500 pl-6">
                              <strong className="text-slate-800">
                                {leadArticle.quote.speaker}
                              </strong>{' '}
                              · {leadArticle.quote.role}
                            </footer>
                          </blockquote>
                        )}

                        {(leadArticle.verifiedEventRef ||
                          leadArticle.repercussionNote ||
                          leadArticle.correctionNote) && (
                          <div className="mt-4 pt-3 border-t border-[#EDF2EF] space-y-1 text-xs text-slate-600">
                            {leadArticle.verifiedEventRef && (
                              <div>
                                <span className="font-semibold text-slate-800">
                                  Base factual:
                                </span>{' '}
                                {leadArticle.verifiedEventRef}
                              </div>
                            )}
                            {leadArticle.repercussionNote && (
                              <div>
                                <span className="font-semibold text-[#0F764A]">
                                  Repercussão:
                                </span>{' '}
                                {leadArticle.repercussionNote}
                              </div>
                            )}
                            {leadArticle.correctionNote && (
                              <div className="pt-1 text-rose-800">
                                <span className="font-semibold">
                                  {leadArticle.verificationStatus === 'desmentida'
                                    ? 'Desmentido oficial:'
                                    : 'Errata registrada:'}
                                </span>{' '}
                                {leadArticle.correctionNote}
                              </div>
                            )}
                          </div>
                        )}

                        {renderArticleActions(leadArticle)}
                      </motion.article>
                    ) : (
                      <motion.div
                        key="news-empty-state"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.22, ease: EDITORIAL_EASE }}
                        className="bg-white border border-[#E2E8E5] rounded-xl p-8 text-center space-y-2"
                      >
                        <div className="text-sm font-semibold text-slate-900">
                          Nenhuma notícia encontrada com este filtro
                        </div>
                        <p className="text-xs text-slate-500">
                          Limpe a busca ou selecione outra editoria para ler as manchetes da semana.
                        </p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Remaining Headlines Feed */}
                {secondaryArticles.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between px-1">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Outras Manchetes da Edição
                      </h3>
                      <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {secondaryArticles.length} matéria(s)
                      </span>
                    </div>

                    <div className="space-y-3 relative">
                      <AnimatePresence mode="popLayout">
                        {secondaryArticles.map((article, idx) => {
                          const isFresh = isNewlyArrived(article.id);
                          return (
                            <motion.article
                              key={article.id}
                              layout="position"
                              initial={
                                isFresh
                                  ? { opacity: 0, y: -14, scale: 0.99 }
                                  : { opacity: 0, y: 10 }
                              }
                              animate={{ opacity: 1, y: 0, scale: 1 }}
                              exit={{ opacity: 0, y: 8, scale: 0.99 }}
                              transition={{
                                duration: 0.26,
                                delay: isFresh ? 0 : Math.min(idx, 5) * 0.03,
                                ease: EDITORIAL_EASE,
                                layout: { duration: 0.28, ease: EDITORIAL_EASE },
                              }}
                              onClick={() =>
                                !article.read && onMarkArticleRead(article.id)
                              }
                              className={`border rounded-xl p-4 sm:p-5 transition-colors duration-500 cursor-pointer ${
                                isFresh
                                  ? 'bg-[#E9F7F0] border-[#0F764A]'
                                  : article.read
                                    ? 'bg-white border-[#E2E8E5] hover:border-[#CBD5D0]'
                                    : 'bg-white border-emerald-200 hover:border-emerald-500/45'
                              }`}
                            >
                              {renderArticleMetaLine(article, false)}

                              <h4 className="font-display text-base font-bold text-slate-900 leading-snug mb-1.5">
                                {article.headline}
                              </h4>

                              {article.journalistName && (
                                <div className="text-[11px] text-slate-600 mb-1.5">
                                  Por{' '}
                                  <strong className="text-slate-800">
                                    {article.journalistName}
                                  </strong>
                                  {article.journalistRole
                                    ? ` · ${article.journalistRole}`
                                    : ''}
                                </div>
                              )}

                              <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line">
                                {article.summary}
                              </p>

                              {article.quote && (
                                <div className="mt-3 bg-[#F8FAF9] border border-[#E2E8E5] rounded-lg px-3.5 py-2.5 text-xs text-slate-700">
                                  <span className="italic">
                                    “{article.quote.text}”
                                  </span>
                                  <div className="text-[11px] text-slate-500 mt-1">
                                    —{' '}
                                    <strong className="text-slate-800">
                                      {article.quote.speaker}
                                    </strong>{' '}
                                    ({article.quote.role})
                                  </div>
                                </div>
                              )}

                              {(article.verifiedEventRef ||
                                article.repercussionNote ||
                                article.correctionNote) && (
                                <div className="mt-3 pt-2.5 border-t border-[#EDF2EF] space-y-1 text-[11px] text-slate-600">
                                  {article.verifiedEventRef && (
                                    <div>
                                      <span className="font-semibold text-slate-700">
                                        Base factual:
                                      </span>{' '}
                                      {article.verifiedEventRef}
                                    </div>
                                  )}
                                  {article.repercussionNote && (
                                    <div>
                                      <span className="font-semibold text-[#0F764A]">
                                        Repercussão:
                                      </span>{' '}
                                      {article.repercussionNote}
                                    </div>
                                  )}
                                  {article.correctionNote && (
                                    <div className="text-rose-800">
                                      <span className="font-semibold">
                                        {article.verificationStatus === 'desmentida'
                                          ? 'Desmentido:'
                                          : 'Errata:'}
                                      </span>{' '}
                                      {article.correctionNote}
                                    </div>
                                  )}
                                </div>
                              )}

                              {renderArticleActions(article)}
                            </motion.article>
                          );
                        })}
                      </AnimatePresence>
                    </div>
                  </div>
                )}
              </div>

              {/* Right: Presidential Press Room & Club Thermometer */}
              <aside className="lg:col-span-4 space-y-5">
                {/* Official Board Statement Console */}
                <section className="bg-white border border-[#E2E8E5] rounded-xl p-5 space-y-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-amber-700 text-xs font-bold uppercase tracking-wider">
                      <Megaphone className="w-4 h-4" />
                      <span>Notas Oficiais</span>
                    </div>
                    <h2 className="font-display text-base font-bold text-slate-900">
                      Declarações da Diretoria
                    </h2>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      Publique uma nota oficial na capa dos jornais. Cada posicionamento entra na memória dos jornalistas e repercute no clube (1 por semana).
                    </p>
                  </div>

                  {statementUsed && (
                    <div className="bg-[#F8FAF9] border border-amber-200 rounded-lg px-3.5 py-2.5 text-xs text-amber-700">
                      Nota oficial desta semana já publicada. Avance a rodada para novo pronunciamento da presidência.
                    </div>
                  )}

                  <div className="space-y-2.5">
                    {BOARD_STATEMENTS_META.map((stmt) => (
                      <button
                        key={stmt.type}
                        type="button"
                        disabled={statementUsed}
                        onClick={() => onPublishStatement(stmt.type)}
                        className={`w-full text-left p-3.5 rounded-lg border transition-colors ${
                          statementUsed
                            ? 'bg-[#F8FAF9] border-[#E2E8E5] opacity-55 cursor-not-allowed'
                            : 'bg-[#F8FAF9] hover:bg-[#EDF2EF] border-[#E2E8E5] hover:border-emerald-200 cursor-pointer'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-xs font-bold text-slate-900">
                            {stmt.label}
                          </span>
                          <span className="text-[11px] font-semibold text-amber-700 shrink-0">
                            {stmt.toneLabel}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 leading-relaxed mb-2">
                          {stmt.description}
                        </p>
                        <div className="text-[11px] font-mono text-emerald-700 tabular-nums">
                          {stmt.effectHint}
                        </div>
                      </button>
                    ))}
                  </div>
                </section>

                {/* Club Press Thermometer */}
                <section className="bg-white border border-[#E2E8E5] rounded-xl p-5 space-y-3">
                  <h3 className="font-display text-sm font-bold text-slate-900">
                    Termômetro do Clube na Mídia
                  </h3>
                  <div className="space-y-2.5 text-xs font-mono tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-slate-500 font-sans">Competição</span>
                      <span className="text-slate-900 font-semibold font-sans truncate max-w-[160px]">
                        {league?.name.replace('Brasileirão ', '')} ({userRank}º)
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 font-sans">Pressão Editorial</span>
                      <span
                        className={`font-bold ${
                          mediaPressure >= 70
                            ? 'text-rose-700'
                            : mediaPressure >= 50
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                        }`}
                      >
                        {mediaPressure}/100
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 font-sans">Aprovação da Torcida</span>
                      <span className="text-emerald-700 font-bold">{fanApproval}%</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 font-sans">Confiança do Técnico</span>
                      <span className="text-sky-700 font-bold">{coachTrust}%</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 font-sans">Reputação Nacional</span>
                      <span className="text-amber-700 font-bold">
                        {club.reputation}/100
                      </span>
                    </div>
                    <div className="flex justify-between pt-2 border-t border-[#E2E8E5]">
                      <span className="text-slate-500 font-sans">Verba de Compras</span>
                      <span className="text-slate-900 font-bold">
                        {formatMoney(club.transferBudget)}
                      </span>
                    </div>
                  </div>
                </section>

                {/* Recent Grounded Character Reactions inside the Club */}
                {recentReactions.length > 0 && (
                  <section className="bg-white border border-[#E2E8E5] rounded-xl p-5 space-y-3">
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      Repercussões nos Bastidores
                    </h3>
                    <div className="divide-y divide-[#EDF2EF]">
                      {recentReactions.map((rx) => (
                        <div key={rx.id} className="py-2.5 first:pt-0 last:pb-0 space-y-0.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">
                              {rx.characterName}
                            </span>
                            <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                              T{rx.season} · Sem. {rx.round}
                            </span>
                          </div>
                          <p className="text-slate-600 leading-snug">{rx.summary}</p>
                          <div className="text-[11px] text-[#0F764A]">{rx.effectNote}</div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </aside>
            </div>
          </>
        )}
      </div>
    </MotionConfig>
  );
};
