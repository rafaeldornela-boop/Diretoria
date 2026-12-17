import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  ArrowUpRight,
  CheckCheck,
  Megaphone,
  Newspaper,
  Quote,
  Search,
  User,
} from 'lucide-react';
import {
  BoardStatementType,
  GameState,
  NewsArticle,
  NewsCategory,
  Player,
  WorkspaceTab,
} from '../types/game';
import {
  BOARD_STATEMENTS_META,
  hasPublishedStatementThisRound,
} from '../engine/newsEngine';
import { sortLeagueStandings } from '../engine/seasonEngine';
import { formatMoney } from '../utils/format';

interface NewsViewProps {
  state: GameState;
  onPublishStatement: (statementType: BoardStatementType) => void;
  onMarkArticleRead: (articleId: string) => void;
  onMarkAllRead: () => void;
  onInspectPlayer: (player: Player) => void;
  onOpenTab: (tab: WorkspaceTab) => void;
}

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

export const NewsView: React.FC<NewsViewProps> = ({
  state,
  onPublishStatement,
  onMarkArticleRead,
  onMarkAllRead,
  onInspectPlayer,
  onOpenTab,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<'all' | NewsCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [freshArticleIds, setFreshArticleIds] = useState<Set<string>>(() => new Set());

  const club = state.clubs[state.userClubId];
  const league = state.leagues.find((l) => l.id === club.leagueId);
  const feed = useMemo(() => state.newsFeed || [], [state.newsFeed]);
  const statementUsed = hasPublishedStatementThisRound(state);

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
        (item.quote?.speaker.toLowerCase().includes(q) ?? false)
      );
    });
  }, [feed, selectedCategory, searchQuery]);

  const leadArticle = filteredFeed[0] || null;
  const secondaryArticles = filteredFeed.slice(1);

  const standings = useMemo(
    () => sortLeagueStandings(state.standings[club.leagueId] || {}),
    [state.standings, club.leagueId],
  );
  const userRank = standings.findIndex((s) => s.clubId === club.id) + 1;
  const fanApproval =
    state.town.npcs.find((n) => n.id === 'npc_fans')?.approval ?? 70;
  const coachTrust = state.owner.coach.trust ?? 76;

  const renderArticleActions = (article: NewsArticle) => {
    const relatedPlayer = article.relatedPlayerId
      ? state.players[article.relatedPlayerId]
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
      </div>
    );
  };

  const EDITORIAL_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

  return (
    <MotionConfig reducedMotion="user">
    <div className="space-y-5">
      {/* Masthead & Edition Header */}
      <div className="relative overflow-hidden bg-white border border-[#E2E8E5] rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <img
          src="/assets/images/sports_press.jpg"
          alt="Sala de Imprensa"
          className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-15"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-white/95 via-white/90 to-[#F4F7F5]/85" />
        <div className="relative z-10 space-y-1">
          <div className="flex items-center gap-2 text-emerald-700 text-xs font-bold uppercase tracking-wider">
            <Newspaper className="w-4 h-4" />
            <span>Imprensa & Notícias Esportivas</span>
          </div>
          <h1 className="font-display text-xl font-bold text-slate-900">
            Edição Diária — {club.name}
          </h1>
          <p className="text-xs text-slate-600 font-mono tabular-nums">
            Temporada {state.season} · Semana {Math.min(state.currentRound, state.totalRounds)}/{state.totalRounds} · {feed.length} reportagens publicadas · {unreadCount} não lida(s)
          </p>
        </div>

        <div className="relative z-10 flex flex-wrap items-center gap-2.5">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="px-3.5 py-2 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <CheckCheck className="w-4 h-4 text-emerald-700" />
              Marcar todas como lidas
            </button>
          )}
        </div>
      </div>

      {/* Category Filter Tabs + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filtrar notícias por editoria">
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
            placeholder="Buscar manchete, atleta ou jornal..."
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
                  onClick={() => !leadArticle.read && onMarkArticleRead(leadArticle.id)}
                  className={`rounded-xl p-6 cursor-pointer transition-colors duration-700 border ${
                    isNewlyArrived(leadArticle.id)
                      ? 'bg-[#E9F7F0] border-[#0F764A]'
                      : 'bg-white border-[#CBD5D0] hover:border-emerald-200'
                  }`}
                >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-3">
                  <div className="flex flex-wrap items-center gap-2 font-semibold">
                    <span className={CATEGORY_TEXT_COLOR[leadArticle.category]}>
                      {CATEGORY_LABELS[leadArticle.category]}
                    </span>
                    <span className="text-slate-600">·</span>
                    <span className="text-slate-700">{leadArticle.outlet}</span>
                    {leadArticle.isBreaking && (
                      <>
                        <span className="text-slate-600">·</span>
                        <span className="text-amber-700 uppercase tracking-wide text-[11px]">
                          Destaque de Capa
                        </span>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[11px] text-slate-500 tabular-nums">
                    {!leadArticle.read && (
                      <span className="text-emerald-700 font-sans font-bold">Nova</span>
                    )}
                    <span>{leadArticle.dayLabel}</span>
                  </div>
                </div>

                <h2 className="font-display text-2xl font-bold text-slate-900 leading-snug mb-3">
                  {leadArticle.headline}
                </h2>

                <p className="text-sm text-slate-700 leading-relaxed">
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
                      <strong className="text-slate-800">{leadArticle.quote.speaker}</strong> · {leadArticle.quote.role}
                    </footer>
                  </blockquote>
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
                        onClick={() => !article.read && onMarkArticleRead(article.id)}
                        className={`border rounded-xl p-4 sm:p-5 transition-colors duration-500 cursor-pointer ${
                          isFresh
                            ? 'bg-[#E9F7F0] border-[#0F764A]'
                            : article.read
                              ? 'bg-white border-[#E2E8E5] hover:border-[#CBD5D0]'
                              : 'bg-white border-emerald-200 hover:border-emerald-500/45'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] mb-2">
                          <div className="flex flex-wrap items-center gap-2 font-semibold">
                            <span className={CATEGORY_TEXT_COLOR[article.category]}>
                              {CATEGORY_LABELS[article.category]}
                            </span>
                            <span className="text-slate-600">·</span>
                            <span className="text-slate-500">{article.outlet}</span>
                            {article.isBreaking && (
                              <>
                                <span className="text-slate-600">·</span>
                                <span className="text-amber-700 uppercase">Urgente</span>
                              </>
                            )}
                          </div>
                          <div className="flex items-center gap-2 font-mono text-slate-500 tabular-nums">
                            {!article.read && (
                              <span className="text-emerald-700 font-sans font-bold">Nova</span>
                            )}
                            <span>{article.dayLabel}</span>
                          </div>
                        </div>

                        <h4 className="font-display text-base font-bold text-slate-900 leading-snug mb-1.5">
                          {article.headline}
                        </h4>

                        <p className="text-xs text-slate-700 leading-relaxed">
                          {article.summary}
                        </p>

                        {article.quote && (
                          <div className="mt-3 bg-[#F8FAF9] border border-[#E2E8E5] rounded-lg px-3.5 py-2.5 text-xs text-slate-700">
                            <span className="italic">“{article.quote.text}”</span>
                            <div className="text-[11px] text-slate-500 mt-1">
                              — <strong className="text-slate-800">{article.quote.speaker}</strong> ({article.quote.role})
                            </div>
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
                <span>Sala de Imprensa</span>
              </div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Declarações da Diretoria
              </h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                Publique uma nota oficial na capa dos jornais esportivos. Cada posicionamento repercute no vestiário, na torcida e no mercado (1 por semana).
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
                <span className="text-slate-500 font-sans">Aprovação da Torcida</span>
                <span className="text-emerald-700 font-bold">{fanApproval}%</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">Confiança do Técnico</span>
                <span className="text-sky-700 font-bold">{coachTrust}%</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">Reputação Nacional</span>
                <span className="text-amber-700 font-bold">{club.reputation}/100</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-[#E2E8E5]">
                <span className="text-slate-500 font-sans">Verba de Compras</span>
                <span className="text-slate-900 font-bold">{formatMoney(club.transferBudget)}</span>
              </div>
            </div>
          </section>
        </aside>
      </div>
    </div>
    </MotionConfig>
  );
};
