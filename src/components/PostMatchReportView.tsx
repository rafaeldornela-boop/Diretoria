import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Award,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Clock,
  Crosshair,
  Flame,
  MapPin,
  MessageSquare,
  Shield,
  Sliders,
  Target,
  TrendingUp,
  Users,
  XCircle,
} from 'lucide-react';
import {
  Club,
  Fixture,
  GameState,
  MatchEvent,
  MatchPlayerPerformance,
  MatchReactionComment,
  MatchReactionSource,
  MatchReport,
} from '../types/game';
import { extractPresentedCoachDecisions } from '../engine/matchPresentationHelper';

interface PostMatchReportViewProps {
  state: GameState;
  fixture: Fixture | null;
  onSelectFixture: (fixtureId: string) => void;
  onBackToHub: () => void;
  onInspectPlayer: (playerId: string) => void;
  onOpenCalendar?: () => void;
}

type ReportTab = 'resumo' | 'estatisticas' | 'atuacoes' | 'espacial' | 'treinadores';
type SpatialMode = 'individual' | 'posicoes' | 'coletivo';

const SOURCE_LABELS: Record<MatchReactionSource, string> = {
  imprensa: 'Imprensa',
  torcida: 'Torcida',
  treinador: 'Treinador',
  auxiliar: 'Auxiliar Técnico',
  diretoria: 'Diretoria',
  jogador: 'Vestiário',
};

const SENTIMENT_META: Record<
  MatchReactionComment['sentiment'],
  { label: string; dotClass: string; textClass: string }
> = {
  positivo: { label: 'Positivo', dotClass: 'bg-emerald-600', textClass: 'text-emerald-700' },
  neutro: { label: 'Analítico', dotClass: 'bg-slate-400', textClass: 'text-slate-600' },
  critico: { label: 'Crítico', dotClass: 'bg-amber-500', textClass: 'text-amber-700' },
  tenso: { label: 'Tenso', dotClass: 'bg-rose-600', textClass: 'text-rose-700' },
};

function formatSigned(val: number): string {
  if (val > 0) return `+${val.toFixed(2)}`;
  if (val < 0) return val.toFixed(2);
  return '0.00';
}

function getRatingStyle(rating: number): string {
  if (rating >= 8.0) return 'bg-emerald-700 text-white';
  if (rating >= 7.2) return 'bg-emerald-100 text-emerald-900 border border-emerald-200';
  if (rating >= 6.4) return 'bg-slate-100 text-slate-800 border border-slate-200';
  if (rating >= 5.8) return 'bg-amber-100 text-amber-900 border border-amber-200';
  return 'bg-rose-100 text-rose-900 border border-rose-200';
}

function isKeyEvent(ev: MatchEvent): boolean {
  return (
    ev.type === 'goal' ||
    ev.type === 'goal_disallowed' ||
    ev.type === 'penalty_awarded' ||
    ev.type === 'penalty_missed' ||
    ev.type === 'red_card' ||
    ev.type === 'yellow_card' ||
    ev.type === 'substitution' ||
    ev.type === 'injury' ||
    ev.type === 'big_chance_missed' ||
    ev.type === 'controversy'
  );
}

function getEventIconLabel(type: MatchEvent['type']): { badge: string; tone: string } {
  switch (type) {
    case 'goal':
      return { badge: 'GOL', tone: 'bg-emerald-700 text-white' };
    case 'goal_disallowed':
      return { badge: 'ANULADO', tone: 'bg-rose-700 text-white' };
    case 'penalty_awarded':
      return { badge: 'PÊNALTI', tone: 'bg-amber-600 text-white' };
    case 'penalty_missed':
      return { badge: 'PÊN. PERDIDO', tone: 'bg-rose-100 text-rose-800 border border-rose-200' };
    case 'red_card':
      return { badge: 'VERMELHO', tone: 'bg-rose-600 text-white' };
    case 'yellow_card':
      return { badge: 'AMARELO', tone: 'bg-amber-100 text-amber-900 border border-amber-300' };
    case 'substitution':
      return { badge: 'TROCA', tone: 'bg-sky-100 text-sky-900 border border-sky-200' };
    case 'injury':
      return { badge: 'LESÃO', tone: 'bg-rose-100 text-rose-900 border border-rose-200' };
    case 'controversy':
      return { badge: 'POLÊMICA', tone: 'bg-amber-600 text-white' };
    case 'big_chance_missed':
      return { badge: 'CHANCE CLARA', tone: 'bg-slate-200 text-slate-800' };
    case 'shot_saved':
      return { badge: 'DEFESA', tone: 'bg-slate-100 text-slate-700 border border-slate-200' };
    default:
      return { badge: 'LANCE', tone: 'bg-slate-100 text-slate-600' };
  }
}

function PitchSvgBase({
  homeShortName,
  awayShortName,
  underlay,
  children,
}: {
  homeShortName: string;
  awayShortName: string;
  underlay?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="w-full overflow-hidden rounded-xl border border-[#D4DFD9] bg-[#1D6A42]">
      <svg
        viewBox="0 0 600 380"
        className="block w-full h-auto select-none"
        role="img"
        aria-label={`Campo tático ${homeShortName} vs ${awayShortName}`}
      >
        <defs>
          <clipPath id="pitch-field-clip">
            <rect x="18" y="18" width="564" height="344" rx="2" />
          </clipPath>
          <filter id="heatmap-blur-lg" x="-25%" y="-25%" width="150%" height="150%">
            <feGaussianBlur stdDeviation="22" />
          </filter>
          <filter id="heatmap-blur-md" x="-25%" y="-25%" width="150%" height="150%">
            <feGaussianBlur stdDeviation="16" />
          </filter>
        </defs>

        {/* Subtle grass stripes */}
        {Array.from({ length: 10 }).map((_, idx) => (
          <rect
            key={idx}
            x={idx * 60}
            y={0}
            width={60}
            height={380}
            fill={idx % 2 === 0 ? '#1E6F45' : '#1B663F'}
          />
        ))}

        {/* Clipped smooth thermal heatmap underlay */}
        {underlay && <g clipPath="url(#pitch-field-clip)">{underlay}</g>}

        {/* Field markings rendered crisply above heatmap */}
        <g stroke="rgba(255,255,255,0.52)" strokeWidth="1.5" fill="none">
          <rect x="18" y="18" width="564" height="344" rx="2" />
          <line x1="300" y1="18" x2="300" y2="362" />
          <circle cx="300" cy="190" r="46" />
          <circle cx="300" cy="190" r="2.5" fill="rgba(255,255,255,0.72)" />

          {/* Left penalty box (Home goal) */}
          <rect x="18" y="94" width="90" height="192" />
          <rect x="18" y="138" width="32" height="104" />
          <circle cx="80" cy="190" r="2" fill="rgba(255,255,255,0.72)" />
          <path d="M 108 156 A 42 42 0 0 1 108 224" />

          {/* Right penalty box (Away goal) */}
          <rect x="492" y="94" width="90" height="192" />
          <rect x="550" y="138" width="32" height="104" />
          <circle cx="520" cy="190" r="2" fill="rgba(255,255,255,0.72)" />
          <path d="M 492 156 A 42 42 0 0 0 492 224" />
        </g>

        {/* Subtle third dividers */}
        <g stroke="rgba(255,255,255,0.16)" strokeWidth="1" strokeDasharray="4 4">
          <line x1="206" y1="18" x2="206" y2="362" />
          <line x1="394" y1="18" x2="394" y2="362" />
        </g>

        {children}

        {/* Attack direction labels */}
        <text
          x="26"
          y="374"
          fill="rgba(255,255,255,0.82)"
          fontSize="10"
          fontWeight="600"
          letterSpacing="0.04em"
        >
          {homeShortName} ATACA →
        </text>
        <text
          x="574"
          y="374"
          textAnchor="end"
          fill="rgba(255,255,255,0.82)"
          fontSize="10"
          fontWeight="600"
          letterSpacing="0.04em"
        >
          ← ATACA {awayShortName}
        </text>
      </svg>
    </div>
  );
}

function toPitchX(x: number): number {
  return 18 + (Math.max(0, Math.min(100, x)) / 100) * 564;
}

function toPitchY(y: number): number {
  return 18 + (Math.max(0, Math.min(100, y)) / 100) * 344;
}

function StatComparisonRow({
  label,
  homeVal,
  awayVal,
  homeText,
  awayText,
  homeColor,
  awayColor,
}: {
  label: string;
  homeVal: number;
  awayVal: number;
  homeText?: string;
  awayText?: string;
  homeColor: string;
  awayColor: string;
}) {
  const total = Math.max(0.001, homeVal + awayVal);
  const homePct = Math.round((homeVal / total) * 100);
  const awayPct = 100 - homePct;

  return (
    <div className="py-2.5 border-b border-[#EEF2F0] last:border-b-0">
      <div className="flex items-center justify-between text-xs sm:text-sm mb-1.5">
        <span className="font-mono tabular-nums font-semibold text-[#102018] min-w-[68px]">
          {homeText ?? homeVal}
        </span>
        <span className="text-[#4A5D54] font-medium text-center px-2">{label}</span>
        <span className="font-mono tabular-nums font-semibold text-[#102018] min-w-[68px] text-right">
          {awayText ?? awayVal}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-1.5 h-2">
        <div className="flex justify-end bg-[#EDF2EF] rounded-l-full overflow-hidden">
          <div
            className="h-full rounded-l-full transition-all"
            style={{ width: `${homePct}%`, backgroundColor: homeColor }}
          />
        </div>
        <div className="flex justify-start bg-[#EDF2EF] rounded-r-full overflow-hidden">
          <div
            className="h-full rounded-r-full transition-all"
            style={{ width: `${awayPct}%`, backgroundColor: awayColor }}
          />
        </div>
      </div>
    </div>
  );
}

export const PostMatchReportView: React.FC<PostMatchReportViewProps> = ({
  state,
  fixture,
  onSelectFixture,
  onBackToHub,
  onInspectPlayer,
  onOpenCalendar,
}) => {
  const [activeTab, setActiveTab] = useState<ReportTab>('resumo');
  const [showAllEvents, setShowAllEvents] = useState(false);
  const [ratingsTeamFilter, setRatingsTeamFilter] = useState<'user' | 'opponent' | 'all'>('user');
  const [ratingsSort, setRatingsSort] = useState<'rating' | 'goals' | 'passes' | 'defense'>('rating');
  const [selectedBreakdownPlayerId, setSelectedBreakdownPlayerId] = useState<string | null>(null);
  const [spatialMode, setSpatialMode] = useState<SpatialMode>('individual');
  const [selectedHeatmapPlayerId, setSelectedHeatmapPlayerId] = useState<string | null>(null);
  const [positionsTeamView, setPositionsTeamView] = useState<'user' | 'opponent' | 'both'>('user');
  const [collectiveTeamView, setCollectiveTeamView] = useState<'home' | 'away'>('home');
  const [showShotsLayer, setShowShotsLayer] = useState(true);
  const [showRecoveriesLayer, setShowRecoveriesLayer] = useState(true);
  const [showCreationLayer, setShowCreationLayer] = useState(false);
  const [coachFilter, setCoachFilter] = useState<'all' | 'home' | 'away'>('all');
  const [showNoActionDecisions, setShowNoActionDecisions] = useState(false);

  const userPlayedFixtures = useMemo(
    () =>
      state.fixtures
        .filter(
          (f) =>
            f.played &&
            (f.homeClubId === state.userClubId || f.awayClubId === state.userClubId),
        )
        .sort((a, b) => b.round - a.round),
    [state.fixtures, state.userClubId],
  );

  const resolvedFixture = fixture ?? state.lastMatchResult ?? userPlayedFixtures[0] ?? null;

  if (!resolvedFixture) {
    return (
      <div className="bg-white rounded-xl border border-[#E2E8E5] p-8 text-center">
        <Activity className="w-8 h-8 text-[#0F764A] mx-auto mb-3" />
        <h2 className="text-lg font-semibold text-[#102018] mb-1">
          Nenhuma partida concluída nesta temporada
        </h2>
        <p className="text-sm text-[#4A5D54] mb-5">
          Dispute sua próxima partida para gerar o relatório tático, notas transparentes e mapas de calor.
        </p>
        <button
          onClick={onBackToHub}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F764A] text-white text-sm font-medium hover:bg-[#0B5D3A] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Voltar ao Hub
        </button>
      </div>
    );
  }

  const homeClub: Club | undefined = state.clubs[resolvedFixture.homeClubId];
  const awayClub: Club | undefined = state.clubs[resolvedFixture.awayClubId];
  const homeColor = homeClub?.primaryColor || '#0F764A';
  const awayColor =
    awayClub?.primaryColor && awayClub.primaryColor !== homeColor
      ? awayClub.primaryColor
      : '#2563EB';
  const userSide: 'home' | 'away' =
    resolvedFixture.awayClubId === state.userClubId ? 'away' : 'home';

  const report: MatchReport | undefined = resolvedFixture.report;

  // Legacy fixture fallback (played before MatchReport existed)
  if (!report) {
    const legacyEvents = resolvedFixture.events || [];
    return (
      <div className="space-y-5">
        <div className="bg-white rounded-xl border border-[#E2E8E5] p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <button
              onClick={onBackToHub}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[#4A5D54] hover:text-[#102018]"
            >
              <ArrowLeft className="w-4 h-4" />
              Voltar ao Hub
            </button>
            <span className="text-xs font-medium text-[#5A6E64]">
              {resolvedFixture.competitionName || 'Campeonato'} ·{' '}
              {resolvedFixture.stageName || `Rodada ${resolvedFixture.round}`}
            </span>
          </div>
          <div className="flex items-center justify-center gap-6 py-4">
            <div className="text-right flex-1">
              <div className="text-lg sm:text-xl font-bold text-[#102018]">
                {homeClub?.name || resolvedFixture.homeClubId}
              </div>
              <div className="text-xs font-mono text-[#5A6E64]">
                xG {resolvedFixture.homeXg.toFixed(2)}
              </div>
            </div>
            <div className="px-5 py-2.5 rounded-xl bg-[#F4F7F5] border border-[#E2E8E5] text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#102018]">
              {resolvedFixture.homeGoals ?? 0} – {resolvedFixture.awayGoals ?? 0}
            </div>
            <div className="text-left flex-1">
              <div className="text-lg sm:text-xl font-bold text-[#102018]">
                {awayClub?.name || resolvedFixture.awayClubId}
              </div>
              <div className="text-xs font-mono text-[#5A6E64]">
                xG {resolvedFixture.awayXg.toFixed(2)}
              </div>
            </div>
          </div>
          <p className="mt-4 text-xs text-center text-[#5A6E64]">
            Partida registrada em versão anterior do motor. Novas partidas contam com relatório espacial, notas detalhadas e repercussão completa.
          </p>
        </div>

        {legacyEvents.length > 0 && (
          <div className="bg-white rounded-xl border border-[#E2E8E5] p-5">
            <h3 className="text-sm font-semibold text-[#102018] mb-3">Eventos registrados</h3>
            <div className="divide-y divide-[#EEF2F0]">
              {legacyEvents.map((ev, idx) => (
                <div key={idx} className="py-2 flex items-start gap-3 text-sm">
                  <span className="font-mono tabular-nums text-xs font-semibold text-[#0F764A] w-8">
                    {ev.minute}&apos;
                  </span>
                  <span className="text-[#23332C]">{ev.description}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  const allPerformances = Object.values(report.players);
  const mvp = report.players[report.highlights.mvpPlayerId];
  const standouts = report.highlights.standoutPlayerIds
    .map((id) => report.players[id])
    .filter((p): p is MatchPlayerPerformance => Boolean(p));
  const disappointments = report.highlights.disappointmentPlayerIds
    .map((id) => report.players[id])
    .filter((p): p is MatchPlayerPerformance => Boolean(p));

  const filteredPerformances = allPerformances
    .filter((p) => {
      if (ratingsTeamFilter === 'user') return p.team === userSide;
      if (ratingsTeamFilter === 'opponent') return p.team !== userSide;
      return true;
    })
    .sort((a, b) => {
      if (ratingsSort === 'goals') return b.goals - a.goals || b.assists - a.assists || b.rating - a.rating;
      if (ratingsSort === 'passes') return b.passesCompleted - a.passesCompleted || b.rating - a.rating;
      if (ratingsSort === 'defense') return b.tackles + b.interceptions - (a.tackles + a.interceptions) || b.rating - a.rating;
      return b.rating - a.rating;
    });

  const activeBreakdownPlayer =
    (selectedBreakdownPlayerId ? report.players[selectedBreakdownPlayerId] : undefined) ||
    filteredPerformances[0] ||
    mvp;

  const activeHeatmapPlayer =
    (selectedHeatmapPlayerId ? report.players[selectedHeatmapPlayerId] : undefined) ||
    allPerformances.find((p) => p.team === userSide && p.playerId === mvp?.playerId) ||
    allPerformances
      .filter((p) => p.team === userSide)
      .sort((a, b) => b.rating - a.rating)[0] ||
    mvp;

  const displayedEvents = showAllEvents
    ? report.events
    : report.events.filter((ev) => isKeyEvent(ev));

  const handleJumpToPlayerHeatmap = (playerId: string) => {
    setSelectedHeatmapPlayerId(playerId);
    setSpatialMode('individual');
    setActiveTab('espacial');
  };

  const homeTeamStats = report.teamStats.home;
  const awayTeamStats = report.teamStats.away;
  const maxPlayerHeat = activeHeatmapPlayer
    ? Math.max(1, ...activeHeatmapPlayer.heatmap)
    : 1;
  const activeCollectiveHeatmap = report.spatial.teamHeatmaps[collectiveTeamView];
  const maxTeamHeat = Math.max(1, ...activeCollectiveHeatmap);

  return (
    <div className="space-y-5 pb-6">
      {/* Top Action & Fixture Selector Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            onClick={onBackToHub}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#DCE4DF] text-sm font-medium text-[#1E3128] hover:bg-[#F1F6F3] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Hub do Clube
          </button>
          {onOpenCalendar && (
            <button
              onClick={onOpenCalendar}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#DCE4DF] text-sm font-medium text-[#4A5D54] hover:text-[#102018] hover:bg-[#F1F6F3] transition-colors"
            >
              Calendário
            </button>
          )}
        </div>

        {userPlayedFixtures.length > 1 && (
          <div className="flex items-center gap-2">
            <label htmlFor="match-history-select" className="text-xs font-medium text-[#5A6E64]">
              Partida:
            </label>
            <select
              id="match-history-select"
              value={resolvedFixture.id}
              onChange={(e) => {
                onSelectFixture(e.target.value);
                setSelectedBreakdownPlayerId(null);
                setSelectedHeatmapPlayerId(null);
              }}
              className="text-xs sm:text-sm bg-white border border-[#DCE4DF] rounded-lg px-2.5 py-1.5 text-[#102018] font-medium focus:outline-none focus:border-[#0F764A]"
            >
              {userPlayedFixtures.slice(0, 12).map((fx) => {
                const h = state.clubs[fx.homeClubId]?.shortName || fx.homeClubId;
                const a = state.clubs[fx.awayClubId]?.shortName || fx.awayClubId;
                return (
                  <option key={fx.id} value={fx.id}>
                    R{fx.round} · {h} {fx.homeGoals}x{fx.awayGoals} {a} ({fx.competitionName || 'Liga'})
                  </option>
                );
              })}
            </select>
          </div>
        )}
      </div>

      {/* Editorial Scoreboard Header */}
      <section className="bg-white rounded-2xl border border-[#E2E8E5] shadow-[0_1px_2px_rgba(16,32,24,0.04)] overflow-hidden">
        <div className="px-5 py-3 bg-[#F8FAF9] border-b border-[#E9EFEA] flex flex-wrap items-center justify-between gap-2 text-xs text-[#4A5D54]">
          <div className="flex items-center gap-2 font-medium">
            <span className="text-[#0F764A] font-semibold">{report.competitionName}</span>
            <span>·</span>
            <span>{report.stageName}</span>
            <span className="hidden sm:inline">·</span>
            <span className="hidden sm:inline">{report.stadiumName}</span>
          </div>
          <div className="font-mono tabular-nums text-[11px] text-[#5A6E64]">
            {report.homeShortName} {report.homeFormation} vs {report.awayFormation} {report.awayShortName}
          </div>
        </div>

        <div className="p-5 sm:p-7">
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-6">
            {/* Home Club */}
            <div className="flex flex-col items-end text-right min-w-0">
              <div className="flex items-center gap-2.5 max-w-full">
                <span className="text-base sm:text-xl font-bold text-[#102018] truncate">
                  {report.homeClubName}
                </span>
                <span
                  className="w-4 h-4 sm:w-5 sm:h-5 rounded-full shrink-0 border border-black/10"
                  style={{ backgroundColor: homeColor }}
                />
              </div>
              <div className="mt-1 text-xs text-[#5A6E64] font-mono tabular-nums">
                xG {homeTeamStats.xg.toFixed(2)} · {homeTeamStats.possessionPct}% posse
              </div>
            </div>

            {/* Score Box */}
            <div className="flex flex-col items-center">
              <div className="px-4 sm:px-6 py-2 sm:py-3 rounded-xl bg-[#F4F7F5] border border-[#DCE4DF] text-2xl sm:text-4xl font-extrabold font-mono tabular-nums tracking-tight text-[#102018]">
                {report.homeGoals} – {report.awayGoals}
              </div>
              {report.penaltiesScore && (
                <span className="mt-1.5 text-xs font-semibold text-[#0F764A] font-mono">
                  {report.penaltiesScore}
                </span>
              )}
              <span className="mt-1 text-[11px] uppercase tracking-wider text-[#64786E] font-medium">
                Fim de Jogo
              </span>
            </div>

            {/* Away Club */}
            <div className="flex flex-col items-start text-left min-w-0">
              <div className="flex items-center gap-2.5 max-w-full">
                <span
                  className="w-4 h-4 sm:w-5 sm:h-5 rounded-full shrink-0 border border-black/10"
                  style={{ backgroundColor: awayColor }}
                />
                <span className="text-base sm:text-xl font-bold text-[#102018] truncate">
                  {report.awayClubName}
                </span>
              </div>
              <div className="mt-1 text-xs text-[#5A6E64] font-mono tabular-nums">
                xG {awayTeamStats.xg.toFixed(2)} · {awayTeamStats.possessionPct}% posse
              </div>
            </div>
          </div>

          {/* Goal Scorers Strip */}
          {report.events.some((e) => e.type === 'goal' && !e.description.startsWith('Decisão nos pênaltis')) && (
            <div className="mt-5 pt-4 border-t border-[#EEF2F0] grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-[#3C4F46]">
              <div className="sm:text-right space-y-0.5">
                {report.events
                  .filter(
                    (e) =>
                      e.type === 'goal' &&
                      e.team === 'home' &&
                      !e.description.startsWith('Decisão nos pênaltis'),
                  )
                  .map((e, i) => (
                    <div key={e.id || i}>
                      <span className="font-semibold text-[#102018]">{e.playerName}</span>{' '}
                      <span className="font-mono tabular-nums text-[#0F764A]">{e.minute}&apos;</span>
                      {e.assistPlayerName && (
                        <span className="text-[#64786E]"> (ass. {e.assistPlayerName})</span>
                      )}
                    </div>
                  ))}
              </div>
              <div className="sm:text-left space-y-0.5">
                {report.events
                  .filter(
                    (e) =>
                      e.type === 'goal' &&
                      e.team === 'away' &&
                      !e.description.startsWith('Decisão nos pênaltis'),
                  )
                  .map((e, i) => (
                    <div key={e.id || i}>
                      <span className="font-semibold text-[#102018]">{e.playerName}</span>{' '}
                      <span className="font-mono tabular-nums text-[#0F764A]">{e.minute}&apos;</span>
                      {e.assistPlayerName && (
                        <span className="text-[#64786E]"> (ass. {e.assistPlayerName})</span>
                      )}
                    </div>
                  ))}
              </div>
            </div>
          )}

          {/* Editorial Headline & Highlights */}
          <div className="mt-5 pt-4 border-t border-[#EEF2F0]">
            <h1 className="text-base sm:text-lg font-bold text-[#102018]">
              {report.highlights.summaryHeadline}
            </h1>
            <p className="mt-1 text-sm text-[#43564D] leading-relaxed">
              {report.highlights.narrativeSummary}
            </p>

            <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-3">
              {mvp && (
                <button
                  onClick={() => onInspectPlayer(mvp.playerId)}
                  className="text-left p-3 rounded-xl bg-[#F4FAF6] border border-[#CFE7DA] hover:border-[#0F764A] transition-colors flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#0F764A]">
                      <Award className="w-3.5 h-3.5" />
                      Melhor em Campo
                    </div>
                    <div className="text-sm font-bold text-[#102018] truncate mt-0.5">
                      {mvp.playerName}
                    </div>
                    <div className="text-xs text-[#4A5D54]">
                      {mvp.position} · {mvp.team === 'home' ? report.homeShortName : report.awayShortName}
                      {mvp.goals > 0 ? ` · ${mvp.goals} gol(s)` : ''}
                      {mvp.assists > 0 ? ` · ${mvp.assists} ass.` : ''}
                      {mvp.saves >= 3 ? ` · ${mvp.saves} defesas` : ''}
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-[#0F764A] text-white font-mono tabular-nums text-sm font-bold shrink-0">
                    {mvp.rating.toFixed(1)}
                  </span>
                </button>
              )}

              <div className="p-3 rounded-xl bg-[#F8FAF9] border border-[#E5ECE8]">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#4A5D54] mb-1.5">
                  Destaques da Partida
                </div>
                <div className="space-y-1">
                  {standouts.slice(0, 3).map((p) => (
                    <button
                      key={p.playerId}
                      onClick={() => onInspectPlayer(p.playerId)}
                      className="w-full flex items-center justify-between text-xs hover:text-[#0F764A] transition-colors"
                    >
                      <span className="truncate font-medium text-[#102018]">
                        {p.playerName}{' '}
                        <span className="text-[#64786E]">
                          ({p.team === 'home' ? report.homeShortName : report.awayShortName})
                        </span>
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-emerald-700 ml-2">
                        {p.rating.toFixed(1)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[#F8FAF9] border border-[#E5ECE8]">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#4A5D54] mb-1.5">
                  Pontos de Atenção
                </div>
                {disappointments.length > 0 ? (
                  <div className="space-y-1">
                    {disappointments.slice(0, 3).map((p) => (
                      <button
                        key={p.playerId}
                        onClick={() => onInspectPlayer(p.playerId)}
                        className="w-full flex items-center justify-between text-xs hover:text-[#0F764A] transition-colors"
                      >
                        <span className="truncate font-medium text-[#102018]">
                          {p.playerName}{' '}
                          <span className="text-[#64786E]">
                            ({p.team === 'home' ? report.homeShortName : report.awayShortName})
                          </span>
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-amber-700 ml-2">
                          {p.rating.toFixed(1)}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#5A6E64]">
                    Nenhuma atuação crítica abaixo do padrão coletivo nesta partida.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Rare Controversy Alert Banner */}
          {report.controversies.length > 0 && (
            <div className="mt-4 p-4 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-bold uppercase tracking-wide text-amber-800">
                  Lance Polêmico · {report.controversies[0].minute}&apos;
                </div>
                <div className="text-sm font-semibold text-[#102018] mt-0.5">
                  {report.controversies[0].headline}
                </div>
                <p className="text-xs sm:text-sm text-[#4A4128] mt-0.5">
                  {report.controversies[0].description}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 sm:px-6 border-t border-[#E9EFEA] bg-[#FAFCFB] flex overflow-x-auto gap-1">
          {(
            [
              { id: 'resumo', label: 'Resumo & Repercussão', icon: MessageSquare },
              { id: 'estatisticas', label: 'Estatísticas', icon: BarChart3 },
              { id: 'atuacoes', label: 'Atuações', icon: Users },
              { id: 'espacial', label: 'Análise Espacial', icon: MapPin },
              { id: 'treinadores', label: 'Decisões dos Treinadores', icon: Sliders },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-3 text-xs sm:text-sm font-semibold whitespace-nowrap border-b-2 transition-colors ${
                  active
                    ? 'border-[#0F764A] text-[#0F764A]'
                    : 'border-transparent text-[#5A6E64] hover:text-[#102018]'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* TAB 1: RESUMO & REPERCUSSÃO */}
      {activeTab === 'resumo' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Reactions (6 voices) */}
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-white rounded-2xl border border-[#E2E8E5] p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-base font-bold text-[#102018]">Repercussão Pós-Jogo</h2>
                  <p className="text-xs text-[#5A6E64]">
                    Leituras distintas de imprensa, torcida, comissão técnica, diretoria e vestiário
                  </p>
                </div>
              </div>

              {report.reactions.length > 0 ? (
                <div className="space-y-3">
                  {report.reactions.map((item) => {
                    const sent = SENTIMENT_META[item.sentiment];
                    return (
                      <article
                        key={item.id}
                        className="p-4 rounded-xl bg-[#FAFCFB] border border-[#E6ECE9]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-[#0F764A]">
                              {SOURCE_LABELS[item.source]}
                            </span>
                            <span className="text-[#B6C4BC]">·</span>
                            {item.relatedPlayerId ? (
                              <button
                                onClick={() => onInspectPlayer(item.relatedPlayerId!)}
                                className="text-xs font-semibold text-[#102018] hover:text-[#0F764A] truncate"
                              >
                                {item.authorName}
                              </button>
                            ) : (
                              <span className="text-xs font-semibold text-[#102018] truncate">
                                {item.authorName}
                              </span>
                            )}
                            <span className="text-xs text-[#64786E] hidden sm:inline">
                              ({item.authorRole})
                            </span>
                          </div>
                          <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${sent.textClass}`}>
                            <span className={`w-2 h-2 rounded-full ${sent.dotClass}`} />
                            {sent.label}
                          </span>
                        </div>
                        {item.headline && (
                          <h3 className="text-sm font-bold text-[#102018] mb-1">{item.headline}</h3>
                        )}
                        <p className="text-sm text-[#2E3F37] leading-relaxed">{item.text}</p>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <p className="text-sm text-[#5A6E64]">
                  Repercussão disponível para as partidas oficiais do seu clube.
                </p>
              )}
            </div>
          </div>

          {/* Match Chronology */}
          <div className="lg:col-span-5">
            <div className="bg-white rounded-2xl border border-[#E2E8E5] p-5">
              <div className="flex items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-base font-bold text-[#102018]">Cronologia da Partida</h2>
                  <p className="text-xs text-[#5A6E64]">
                    {displayedEvents.length} lance(s) exibido(s)
                  </p>
                </div>
                <button
                  onClick={() => setShowAllEvents((v) => !v)}
                  className="text-xs font-semibold text-[#0F764A] hover:underline"
                >
                  {showAllEvents ? 'Apenas lances-chave' : `Ver todos (${report.events.length})`}
                </button>
              </div>

              <div className="divide-y divide-[#EEF2F0] max-h-[620px] overflow-y-auto pr-1">
                {displayedEvents.map((ev, idx) => {
                  const meta = getEventIconLabel(ev.type);
                  const teamShort = ev.team === 'home' ? report.homeShortName : report.awayShortName;
                  return (
                    <div key={ev.id || idx} className="py-2.5 flex items-start gap-3">
                      <span className="font-mono tabular-nums text-xs font-bold text-[#102018] w-8 pt-0.5 shrink-0">
                        {ev.minute}&apos;
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold tracking-wide ${meta.tone}`}
                          >
                            {meta.badge}
                          </span>
                          <span className="text-[11px] font-semibold text-[#5A6E64]">
                            {teamShort}
                          </span>
                          {typeof ev.xg === 'number' && ev.xg > 0 && (
                            <span className="text-[11px] font-mono tabular-nums text-[#64786E]">
                              xG {ev.xg.toFixed(2)}
                            </span>
                          )}
                        </div>
                        <p className="text-xs sm:text-sm text-[#23332C] leading-snug">
                          {ev.description}
                        </p>
                      </div>
                    </div>
                  );
                })}
                {displayedEvents.length === 0 && (
                  <p className="py-4 text-sm text-[#5A6E64]">
                    Sem lances decisivos registrados neste filtro.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ESTATÍSTICAS */}
      {activeTab === 'estatisticas' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-[#E9EFEA]">
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-full" style={{ backgroundColor: homeColor }} />
                <span className="text-sm font-bold text-[#102018]">{report.homeClubName}</span>
              </div>
              <span className="text-xs uppercase tracking-wider font-semibold text-[#5A6E64]">
                Comparativo
              </span>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-[#102018]">{report.awayClubName}</span>
                <span className="w-3 h-3 rounded-full" style={{ backgroundColor: awayColor }} />
              </div>
            </div>

            <StatComparisonRow
              label="Posse de Bola"
              homeVal={homeTeamStats.possessionPct}
              awayVal={awayTeamStats.possessionPct}
              homeText={`${homeTeamStats.possessionPct}%`}
              awayText={`${awayTeamStats.possessionPct}%`}
              homeColor={homeColor}
              awayColor={awayColor}
            />
            <StatComparisonRow
              label="Gols Esperados (xG)"
              homeVal={homeTeamStats.xg}
              awayVal={awayTeamStats.xg}
              homeText={homeTeamStats.xg.toFixed(2)}
              awayText={awayTeamStats.xg.toFixed(2)}
              homeColor={homeColor}
              awayColor={awayColor}
            />
            <StatComparisonRow
              label="Finalizações"
              homeVal={homeTeamStats.shots}
              awayVal={awayTeamStats.shots}
              homeColor={homeColor}
              awayColor={awayColor}
            />
            <StatComparisonRow
              label="No Alvo"
              homeVal={homeTeamStats.shotsOnTarget}
              awayVal={awayTeamStats.shotsOnTarget}
              homeColor={homeColor}
              awayColor={awayColor}
            />
            <StatComparisonRow
              label="Grandes Chances"
              homeVal={homeTeamStats.bigChances}
              awayVal={awayTeamStats.bigChances}
              homeColor={homeColor}
              awayColor={awayColor}
            />
            <StatComparisonRow
              label="Passes Certos (Precisão)"
              homeVal={homeTeamStats.passesCompleted}
              awayVal={awayTeamStats.passesCompleted}
              homeText={`${homeTeamStats.passesCompleted} (${homeTeamStats.passAccuracyPct}%)`}
              awayText={`${awayTeamStats.passesCompleted} (${awayTeamStats.passAccuracyPct}%)`}
              homeColor={homeColor}
              awayColor={awayColor}
            />
            <StatComparisonRow
              label="Desarmes"
              homeVal={homeTeamStats.tackles}
              awayVal={awayTeamStats.tackles}
              homeColor={homeColor}
              awayColor={awayColor}
            />
            <StatComparisonRow
              label="Interceptações"
              homeVal={homeTeamStats.interceptions}
              awayVal={awayTeamStats.interceptions}
              homeColor={homeColor}
              awayColor={awayColor}
            />
            <StatComparisonRow
              label="Defesas do Goleiro"
              homeVal={homeTeamStats.saves}
              awayVal={awayTeamStats.saves}
              homeColor={homeColor}
              awayColor={awayColor}
            />
            <StatComparisonRow
              label="Escanteios"
              homeVal={homeTeamStats.corners}
              awayVal={awayTeamStats.corners}
              homeColor={homeColor}
              awayColor={awayColor}
            />
            <StatComparisonRow
              label="Contra-Ataques"
              homeVal={homeTeamStats.counterAttacks}
              awayVal={awayTeamStats.counterAttacks}
              homeColor={homeColor}
              awayColor={awayColor}
            />
            <StatComparisonRow
              label="Faltas Cometidas"
              homeVal={homeTeamStats.fouls}
              awayVal={awayTeamStats.fouls}
              homeColor={homeColor}
              awayColor={awayColor}
            />
            <StatComparisonRow
              label="Cartões (Amarelo / Vermelho)"
              homeVal={homeTeamStats.yellowCards + homeTeamStats.redCards * 3}
              awayVal={awayTeamStats.yellowCards + awayTeamStats.redCards * 3}
              homeText={`${homeTeamStats.yellowCards}A / ${homeTeamStats.redCards}V`}
              awayText={`${awayTeamStats.yellowCards}A / ${awayTeamStats.redCards}V`}
              homeColor={homeColor}
              awayColor={awayColor}
            />
          </div>

          <div className="lg:col-span-5 space-y-5">
            {/* Momentum Timeline */}
            <div className="bg-white rounded-2xl border border-[#E2E8E5] p-5">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-bold text-[#102018] flex items-center gap-1.5">
                    <TrendingUp className="w-4 h-4 text-[#0F764A]" />
                    Fluxo de Domínio (90&apos;)
                  </h3>
                  <p className="text-xs text-[#5A6E64]">
                    Acima: {report.homeShortName} · Abaixo: {report.awayShortName}
                  </p>
                </div>
              </div>
              <svg viewBox="0 0 360 120" className="w-full h-auto">
                <line x1="0" y1="60" x2="360" y2="60" stroke="#CBD5D0" strokeWidth="1" />
                <line x1="180" y1="6" x2="180" y2="114" stroke="#E2E8E5" strokeDasharray="3 3" />
                {report.spatial.momentum.map((val, idx) => {
                  const barH = Math.max(2, (Math.abs(val) / 100) * 50);
                  const x = idx * 20 + 3;
                  const y = val >= 0 ? 60 - barH : 60;
                  return (
                    <rect
                      key={idx}
                      x={x}
                      y={y}
                      width={14}
                      height={barH}
                      rx={2}
                      fill={val >= 0 ? homeColor : awayColor}
                      opacity={0.85}
                    />
                  );
                })}
                <text x="4" y="116" fontSize="9" fill="#64786E">0&apos;</text>
                <text x="172" y="116" fontSize="9" fill="#64786E">45&apos;</text>
                <text x="342" y="116" fontSize="9" fill="#64786E">90&apos;</text>
              </svg>
            </div>

            {/* Territorial Thirds */}
            <div className="bg-white rounded-2xl border border-[#E2E8E5] p-5">
              <h3 className="text-sm font-bold text-[#102018] mb-3">
                Tempo por Zona de Campo
              </h3>
              <div className="flex h-7 rounded-lg overflow-hidden border border-[#DCE4DF] text-[11px] font-mono font-bold text-white">
                <div
                  className="flex items-center justify-center bg-[#334E42]"
                  style={{ width: `${report.spatial.zoneTime.homeDef}%` }}
                >
                  {report.spatial.zoneTime.homeDef}%
                </div>
                <div
                  className="flex items-center justify-center bg-[#5A7569]"
                  style={{ width: `${report.spatial.zoneTime.midfield}%` }}
                >
                  {report.spatial.zoneTime.midfield}%
                </div>
                <div
                  className="flex items-center justify-center bg-[#0F764A]"
                  style={{ width: `${report.spatial.zoneTime.homeAtk}%` }}
                >
                  {report.spatial.zoneTime.homeAtk}%
                </div>
              </div>
              <div className="mt-2 flex justify-between text-[11px] text-[#5A6E64]">
                <span>Defesa {report.homeShortName}</span>
                <span>Meio-Campo</span>
                <span>Ataque {report.homeShortName}</span>
              </div>
            </div>

            {/* Corridor Usage */}
            <div className="bg-white rounded-2xl border border-[#E2E8E5] p-5 space-y-4">
              <h3 className="text-sm font-bold text-[#102018]">Uso dos Corredores Ofensivos</h3>
              {(
                [
                  { label: report.homeClubName, data: report.spatial.corridorUsage.home, color: homeColor },
                  { label: report.awayClubName, data: report.spatial.corridorUsage.away, color: awayColor },
                ] as const
              ).map((row) => (
                <div key={row.label}>
                  <div className="text-xs font-semibold text-[#102018] mb-1.5">{row.label}</div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="p-2 rounded-lg bg-[#F4F7F5] border border-[#E5ECE8]">
                      <div className="text-[11px] text-[#5A6E64]">Esquerdo</div>
                      <div className="font-mono tabular-nums font-bold text-sm text-[#102018]">
                        {row.data.left}%
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-[#F4F7F5] border border-[#E5ECE8]">
                      <div className="text-[11px] text-[#5A6E64]">Central</div>
                      <div className="font-mono tabular-nums font-bold text-sm text-[#102018]">
                        {row.data.center}%
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-[#F4F7F5] border border-[#E5ECE8]">
                      <div className="text-[11px] text-[#5A6E64]">Direito</div>
                      <div className="font-mono tabular-nums font-bold text-sm text-[#102018]">
                        {row.data.right}%
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: ATUAÇÕES & NOTAS TRANSPARENTES */}
      {activeTab === 'atuacoes' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 bg-white rounded-2xl border border-[#E2E8E5] overflow-hidden">
            <div className="p-4 border-b border-[#E9EFEA] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                {(
                  [
                    { id: 'user', label: userSide === 'home' ? report.homeShortName : report.awayShortName },
                    { id: 'opponent', label: userSide === 'home' ? report.awayShortName : report.homeShortName },
                    { id: 'all', label: 'Todos' },
                  ] as const
                ).map((btn) => (
                  <button
                    key={btn.id}
                    onClick={() => setRatingsTeamFilter(btn.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      ratingsTeamFilter === btn.id
                        ? 'bg-[#0F764A] text-white'
                        : 'bg-[#F4F7F5] text-[#4A5D54] hover:text-[#102018]'
                    }`}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-[#5A6E64]">Ordenar:</span>
                <select
                  value={ratingsSort}
                  onChange={(e) => setRatingsSort(e.target.value as typeof ratingsSort)}
                  className="bg-[#F8FAF9] border border-[#DCE4DF] rounded-lg px-2 py-1 text-xs font-medium text-[#102018]"
                >
                  <option value="rating">Nota</option>
                  <option value="goals">Gols / Assist.</option>
                  <option value="passes">Passes</option>
                  <option value="defense">Ações Defensivas</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F8FAF9] border-b border-[#E9EFEA] text-[11px] uppercase tracking-wider text-[#5A6E64]">
                    <th className="py-2.5 px-3">Jogador</th>
                    <th className="py-2.5 px-2 text-right">Min</th>
                    <th className="py-2.5 px-2 text-right">G/A</th>
                    <th className="py-2.5 px-2 text-right hidden sm:table-cell">Chutes</th>
                    <th className="py-2.5 px-2 text-right">Passes</th>
                    <th className="py-2.5 px-2 text-right hidden md:table-cell">Def.</th>
                    <th className="py-2.5 px-2 text-right hidden sm:table-cell">Físico</th>
                    <th className="py-2.5 px-3 text-right">Nota</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF2F0] text-xs sm:text-sm">
                  {filteredPerformances.map((p) => {
                    const selected = activeBreakdownPlayer?.playerId === p.playerId;
                    const passPct =
                      p.passesAttempted > 0
                        ? Math.round((p.passesCompleted / p.passesAttempted) * 100)
                        : 0;
                    return (
                      <tr
                        key={p.playerId}
                        onClick={() => setSelectedBreakdownPlayerId(p.playerId)}
                        className={`cursor-pointer transition-colors ${
                          selected ? 'bg-[#F0F8F4]' : 'hover:bg-[#FAFDFB]'
                        }`}
                      >
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-mono font-bold text-[#0F764A] w-8 shrink-0">
                              {p.position}
                            </span>
                            <div className="min-w-0">
                              <div className="font-semibold text-[#102018] truncate max-w-[140px] sm:max-w-[190px]">
                                {p.playerName}
                              </div>
                              <div className="text-[11px] text-[#64786E] flex items-center gap-1.5">
                                <span>{p.team === 'home' ? report.homeShortName : report.awayShortName}</span>
                                {!p.started && <span>· Entrou {p.subbedInMinute}&apos;</span>}
                                {p.subbedOutMinute && <span>· Saiu {p.subbedOutMinute}&apos;</span>}
                                {p.yellowCards > 0 && <span className="text-amber-700 font-bold">CA</span>}
                                {p.redCards > 0 && <span className="text-rose-700 font-bold">CV</span>}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#4A5D54]">
                          {p.minutes}&apos;
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-[#102018]">
                          {p.goals}/{p.assists}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#4A5D54] hidden sm:table-cell">
                          {p.shots} ({p.shotsOnTarget})
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#4A5D54]">
                          {p.passesCompleted}/{p.passesAttempted}{' '}
                          <span className="text-[11px] text-[#64786E]">({passPct}%)</span>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#4A5D54] hidden md:table-cell">
                          {p.position === 'GOL' ? `${p.saves} def` : `${p.tackles + p.interceptions}`}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#4A5D54] hidden sm:table-cell">
                          {p.endFitness}%
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md font-mono tabular-nums text-xs font-bold ${getRatingStyle(
                              p.rating,
                            )}`}
                          >
                            {p.rating.toFixed(1)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Explainable Rating Breakdown Card */}
          <div className="lg:col-span-4">
            {activeBreakdownPlayer && (
              <div className="bg-white rounded-2xl border border-[#E2E8E5] p-5 sticky top-4 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0F764A]">
                      Composição da Nota
                    </div>
                    <h3 className="text-base font-bold text-[#102018] mt-0.5">
                      {activeBreakdownPlayer.playerName}
                    </h3>
                    <p className="text-xs text-[#5A6E64]">
                      {activeBreakdownPlayer.position} · {activeBreakdownPlayer.minutes} min ·{' '}
                      {activeBreakdownPlayer.team === 'home' ? report.homeClubName : report.awayClubName}
                    </p>
                  </div>
                  <span
                    className={`px-3 py-1.5 rounded-xl font-mono tabular-nums text-lg font-extrabold ${getRatingStyle(
                      activeBreakdownPlayer.rating,
                    )}`}
                  >
                    {activeBreakdownPlayer.rating.toFixed(1)}
                  </span>
                </div>

                <div className="divide-y divide-[#EEF2F0] text-sm">
                  {(
                    [
                      { label: 'Nota Base', value: activeBreakdownPlayer.ratingBreakdown.base, raw: true },
                      { label: 'Impacto Ofensivo', value: activeBreakdownPlayer.ratingBreakdown.offensive },
                      { label: 'Criação & Passe', value: activeBreakdownPlayer.ratingBreakdown.playmaking },
                      { label: 'Ações Defensivas', value: activeBreakdownPlayer.ratingBreakdown.defensive },
                      { label: 'Disciplina', value: activeBreakdownPlayer.ratingBreakdown.discipline },
                      { label: 'Resultado Coletivo', value: activeBreakdownPlayer.ratingBreakdown.resultImpact },
                    ] as Array<{ label: string; value: number; raw?: boolean }>
                  ).map((row) => (
                    <div key={row.label} className="py-2 flex items-center justify-between">
                      <span className="text-[#4A5D54]">{row.label}</span>
                      <span
                        className={`font-mono tabular-nums font-semibold ${
                          row.raw
                            ? 'text-[#102018]'
                            : row.value > 0
                              ? 'text-emerald-700'
                              : row.value < 0
                                ? 'text-rose-700'
                                : 'text-[#5A6E64]'
                        }`}
                      >
                        {row.raw ? row.value.toFixed(2) : formatSigned(row.value)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#E9EFEA] text-center">
                  <div className="p-2 rounded-lg bg-[#F8FAF9]">
                    <div className="text-[11px] text-[#5A6E64]">xG / xA</div>
                    <div className="font-mono tabular-nums text-xs font-bold text-[#102018]">
                      {activeBreakdownPlayer.xg.toFixed(2)} / {activeBreakdownPlayer.xa.toFixed(2)}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-[#F8FAF9]">
                    <div className="text-[11px] text-[#5A6E64]">Duelos</div>
                    <div className="font-mono tabular-nums text-xs font-bold text-[#102018]">
                      {activeBreakdownPlayer.duelsWon}V / {activeBreakdownPlayer.duelsLost}D
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-[#F8FAF9]">
                    <div className="text-[11px] text-[#5A6E64]">P. Decisivos</div>
                    <div className="font-mono tabular-nums text-xs font-bold text-[#102018]">
                      {activeBreakdownPlayer.keyPasses}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-2 pt-1">
                  <button
                    onClick={() => handleJumpToPlayerHeatmap(activeBreakdownPlayer.playerId)}
                    className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#0F764A] text-white text-xs font-semibold hover:bg-[#0B5D3A] transition-colors"
                  >
                    <Flame className="w-4 h-4" />
                    Ver Mapa de Calor do Jogador
                  </button>
                  <button
                    onClick={() => onInspectPlayer(activeBreakdownPlayer.playerId)}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#F4F7F5] border border-[#DCE4DF] text-xs font-semibold text-[#102018] hover:bg-[#EBF2EE] transition-colors"
                  >
                    Abrir Ficha do Jogador
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: ANÁLISE ESPACIAL & MAPAS DE CALOR */}
      {activeTab === 'espacial' && (
        <div className="space-y-5">
          {/* Mode Switcher */}
          <div className="bg-white rounded-2xl border border-[#E2E8E5] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'individual', label: 'Mapa de Calor Individual', icon: Flame },
                    { id: 'posicoes', label: 'Posição Média (XI)', icon: Crosshair },
                    { id: 'coletivo', label: 'Mapa Coletivo & Eventos', icon: Target },
                  ] as const
                ).map((mode) => {
                  const Icon = mode.icon;
                  const active = spatialMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      onClick={() => setSpatialMode(mode.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors ${
                        active
                          ? 'bg-[#0F764A] text-white'
                          : 'bg-[#F4F7F5] text-[#4A5D54] hover:text-[#102018]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      {mode.label}
                    </button>
                  );
                })}
              </div>

              {spatialMode === 'individual' && activeHeatmapPlayer && (
                <select
                  aria-label="Selecionar jogador para mapa de calor"
                  value={activeHeatmapPlayer.playerId}
                  onChange={(e) => setSelectedHeatmapPlayerId(e.target.value)}
                  className="text-xs sm:text-sm bg-[#F8FAF9] border border-[#DCE4DF] rounded-lg px-3 py-1.5 font-medium text-[#102018]"
                >
                  <optgroup label={report.homeClubName}>
                    {allPerformances
                      .filter((p) => p.team === 'home')
                      .sort((a, b) => a.slotIndex - b.slotIndex)
                      .map((p) => (
                        <option key={p.playerId} value={p.playerId}>
                          [{p.position}] {p.playerName} ({p.rating.toFixed(1)})
                        </option>
                      ))}
                  </optgroup>
                  <optgroup label={report.awayClubName}>
                    {allPerformances
                      .filter((p) => p.team === 'away')
                      .sort((a, b) => a.slotIndex - b.slotIndex)
                      .map((p) => (
                        <option key={p.playerId} value={p.playerId}>
                          [{p.position}] {p.playerName} ({p.rating.toFixed(1)})
                        </option>
                      ))}
                  </optgroup>
                </select>
              )}

              {spatialMode === 'posicoes' && (
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: 'both', label: 'Ambos' },
                      { id: 'user', label: userSide === 'home' ? report.homeShortName : report.awayShortName },
                      { id: 'opponent', label: userSide === 'home' ? report.awayShortName : report.homeShortName },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      onClick={() => setPositionsTeamView(opt.id)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
                        positionsTeamView === opt.id
                          ? 'bg-[#102018] text-white'
                          : 'bg-[#F4F7F5] text-[#4A5D54]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}

              {spatialMode === 'coletivo' && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setCollectiveTeamView('home')}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
                        collectiveTeamView === 'home'
                          ? 'bg-[#102018] text-white'
                          : 'bg-[#F4F7F5] text-[#4A5D54]'
                      }`}
                    >
                      Calor {report.homeShortName}
                    </button>
                    <button
                      onClick={() => setCollectiveTeamView('away')}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
                        collectiveTeamView === 'away'
                          ? 'bg-[#102018] text-white'
                          : 'bg-[#F4F7F5] text-[#4A5D54]'
                      }`}
                    >
                      Calor {report.awayShortName}
                    </button>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs text-[#2E3F37] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showShotsLayer}
                      onChange={(e) => setShowShotsLayer(e.target.checked)}
                      className="accent-[#0F764A]"
                    />
                    Finalizações
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs text-[#2E3F37] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showRecoveriesLayer}
                      onChange={(e) => setShowRecoveriesLayer(e.target.checked)}
                      className="accent-[#0F764A]"
                    />
                    Recuperações
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs text-[#2E3F37] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showCreationLayer}
                      onChange={(e) => setShowCreationLayer(e.target.checked)}
                      className="accent-[#0F764A]"
                    />
                    Criação
                  </label>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Pitch Canvas */}
              <div className="lg:col-span-8">
                <PitchSvgBase
                  homeShortName={report.homeShortName}
                  awayShortName={report.awayShortName}
                  underlay={
                    spatialMode === 'individual' && activeHeatmapPlayer ? (
                      <g filter="url(#heatmap-blur-lg)">
                        {activeHeatmapPlayer.heatmap.map((val, idx) => {
                          if (val <= 0) return null;
                          const col = idx % 6;
                          const row = Math.floor(idx / 6);
                          const intensity = Math.min(1, val / maxPlayerHeat);
                          const cellW = 564 / 6;
                          const cellH = 344 / 4;
                          const cx = 18 + col * cellW + cellW / 2;
                          const cy = 18 + row * cellH + cellH / 2;
                          return (
                            <g key={idx}>
                              <ellipse
                                cx={cx}
                                cy={cy}
                                rx={cellW * (0.62 + intensity * 0.28)}
                                ry={cellH * (0.62 + intensity * 0.28)}
                                fill={intensity > 0.45 ? '#F59E0B' : '#BEF264'}
                                opacity={0.28 + intensity * 0.42}
                              />
                              {intensity > 0.55 && (
                                <ellipse
                                  cx={cx}
                                  cy={cy}
                                  rx={cellW * 0.4}
                                  ry={cellH * 0.4}
                                  fill={intensity > 0.8 ? '#EF4444' : '#F97316'}
                                  opacity={0.35 + intensity * 0.45}
                                />
                              )}
                            </g>
                          );
                        })}
                      </g>
                    ) : spatialMode === 'coletivo' ? (
                      <g filter="url(#heatmap-blur-md)">
                        {activeCollectiveHeatmap.map((val, idx) => {
                          if (val <= 0) return null;
                          const col = idx % 10;
                          const row = Math.floor(idx / 10);
                          const intensity = Math.min(1, val / maxTeamHeat);
                          const cellW = 564 / 10;
                          const cellH = 344 / 6;
                          const cx = 18 + col * cellW + cellW / 2;
                          const cy = 18 + row * cellH + cellH / 2;
                          const baseFill =
                            collectiveTeamView === 'home'
                              ? intensity > 0.72
                                ? '#EF4444'
                                : intensity > 0.4
                                  ? '#F59E0B'
                                  : '#FDE047'
                              : intensity > 0.72
                                ? '#0EA5E9'
                                : intensity > 0.4
                                  ? '#38BDF8'
                                  : '#BAE6FD';
                          return (
                            <ellipse
                              key={idx}
                              cx={cx}
                              cy={cy}
                              rx={cellW * (0.72 + intensity * 0.28)}
                              ry={cellH * (0.72 + intensity * 0.28)}
                              fill={baseFill}
                              opacity={0.18 + intensity * 0.55}
                            />
                          );
                        })}
                      </g>
                    ) : null
                  }
                >
                  {/* MODE 1: INDIVIDUAL SHOTS & AVERAGE ANCHOR */}
                  {spatialMode === 'individual' && activeHeatmapPlayer && (
                    <g>
                      {/* Player Shots */}
                      {report.spatial.shots
                        .filter((s) => s.playerId === activeHeatmapPlayer.playerId)
                        .map((s) => (
                          <circle
                            key={s.id}
                            cx={toPitchX(s.x)}
                            cy={toPitchY(s.y)}
                            r={s.isGoal ? 7 : 5}
                            fill={s.isGoal ? '#10B981' : '#FFFFFF'}
                            stroke="#102018"
                            strokeWidth="2"
                          />
                        ))}

                      {/* Average Position Anchor */}
                      <g>
                        <circle
                          cx={toPitchX(activeHeatmapPlayer.avgX)}
                          cy={toPitchY(activeHeatmapPlayer.avgY)}
                          r="13"
                          fill={activeHeatmapPlayer.team === 'home' ? homeColor : awayColor}
                          stroke="#FFFFFF"
                          strokeWidth="2.5"
                        />
                        <text
                          x={toPitchX(activeHeatmapPlayer.avgX)}
                          y={toPitchY(activeHeatmapPlayer.avgY) + 3.5}
                          textAnchor="middle"
                          fill="#FFFFFF"
                          fontSize="9"
                          fontWeight="700"
                        >
                          {activeHeatmapPlayer.position}
                        </text>
                      </g>
                    </g>
                  )}

                  {/* MODE 2: AVERAGE POSITIONS XI */}
                  {spatialMode === 'posicoes' && (() => {
                    const visibleStarters = allPerformances
                      .filter((p) => p.started)
                      .filter((p) => {
                        if (positionsTeamView === 'both') return true;
                        if (positionsTeamView === 'user') return p.team === userSide;
                        return p.team !== userSide;
                      });

                    // Subtle tactical block lines for single-team view
                    const defLine = visibleStarters
                      .filter((p) => p.position === 'LE' || p.position === 'ZAG' || p.position === 'LD')
                      .sort((a, b) => a.avgY - b.avgY);
                    const midLine = visibleStarters
                      .filter((p) => p.position === 'VOL' || p.position === 'MC' || p.position === 'MEI')
                      .sort((a, b) => a.avgY - b.avgY);
                    const atkLine = visibleStarters
                      .filter((p) => p.position === 'PE' || p.position === 'ATA' || p.position === 'PD')
                      .sort((a, b) => a.avgY - b.avgY);

                    const toPolyline = (arr: MatchPlayerPerformance[]) =>
                      arr.map((p) => `${toPitchX(p.avgX)},${toPitchY(p.avgY)}`).join(' ');

                    return (
                      <g>
                        {positionsTeamView !== 'both' && (
                          <g stroke="rgba(255,255,255,0.34)" strokeWidth="1.5" strokeDasharray="4 4" fill="none">
                            {defLine.length >= 2 && <polyline points={toPolyline(defLine)} />}
                            {midLine.length >= 2 && <polyline points={toPolyline(midLine)} />}
                            {atkLine.length >= 2 && <polyline points={toPolyline(atkLine)} />}
                          </g>
                        )}
                        {visibleStarters.map((p) => {
                          const px = toPitchX(p.avgX);
                          const py = toPitchY(p.avgY);
                          const fill = p.team === 'home' ? homeColor : awayColor;
                          return (
                            <g
                              key={p.playerId}
                              className="cursor-pointer"
                              onClick={() => handleJumpToPlayerHeatmap(p.playerId)}
                            >
                              <circle
                                cx={px}
                                cy={py}
                                r={positionsTeamView === 'both' ? 11 : 12.5}
                                fill={fill}
                                stroke="#FFFFFF"
                                strokeWidth="2"
                              />
                              <text
                                x={px}
                                y={py + 3}
                                textAnchor="middle"
                                fill="#FFFFFF"
                                fontSize={positionsTeamView === 'both' ? '7.5' : '8.5'}
                                fontWeight="700"
                              >
                                {p.position}
                              </text>
                              <text
                                x={px}
                                y={py + 22}
                                textAnchor="middle"
                                fill="#FFFFFF"
                                fontSize={positionsTeamView === 'both' ? '8' : '9'}
                                fontWeight="600"
                                paintOrder="stroke"
                                stroke="rgba(16,32,24,0.88)"
                                strokeWidth="2.8"
                              >
                                {p.playerName.split(' ').slice(-1)[0]}
                              </text>
                            </g>
                          );
                        })}
                      </g>
                    );
                  })()}

                  {/* MODE 3: COLLECTIVE EVENT LAYERS (SHOTS + RECOVERIES + CREATION) */}
                  {spatialMode === 'coletivo' && (
                    <g>
                      {showRecoveriesLayer &&
                        report.spatial.recoveries.slice(0, 60).map((pt, idx) => (
                          <rect
                            key={`rec_${idx}`}
                            x={toPitchX(pt.x) - 3}
                            y={toPitchY(pt.y) - 3}
                            width={6}
                            height={6}
                            rx={1}
                            fill={pt.team === 'home' ? '#34D399' : '#93C5FD'}
                            stroke="#0F172A"
                            strokeWidth="0.9"
                            opacity="0.88"
                          />
                        ))}

                      {showCreationLayer &&
                        report.spatial.creationZones.slice(0, 40).map((pt, idx) => (
                          <polygon
                            key={`cre_${idx}`}
                            points={`${toPitchX(pt.x)},${toPitchY(pt.y) - 4.5} ${toPitchX(pt.x) + 4.5},${toPitchY(pt.y)} ${toPitchX(pt.x)},${toPitchY(pt.y) + 4.5} ${toPitchX(pt.x) - 4.5},${toPitchY(pt.y)}`}
                            fill={pt.team === 'home' ? '#FDE047' : '#F472B6'}
                            stroke="#0F172A"
                            strokeWidth="0.9"
                          />
                        ))}

                      {showShotsLayer &&
                        report.spatial.shots.map((sh) => {
                          const r = 4 + Math.min(7, sh.xg * 14);
                          return (
                            <circle
                              key={sh.id}
                              cx={toPitchX(sh.x)}
                              cy={toPitchY(sh.y)}
                              r={r}
                              fill={
                                sh.isGoal
                                  ? '#10B981'
                                  : sh.disallowed
                                    ? '#EF4444'
                                    : sh.team === 'home'
                                      ? '#FFFFFF'
                                      : '#E2E8F0'
                              }
                              stroke={sh.isGoal ? '#FFFFFF' : '#102018'}
                              strokeWidth={sh.isGoal ? '2.5' : '1.4'}
                              opacity={sh.isGoal ? 1 : 0.85}
                            />
                          );
                        })}
                    </g>
                  )}
                </PitchSvgBase>
              </div>

              {/* Contextual Side Legend & Summary */}
              <div className="lg:col-span-4 space-y-4">
                {spatialMode === 'individual' && activeHeatmapPlayer && (
                  <div className="p-4 rounded-xl bg-[#F8FAF9] border border-[#E5ECE8] space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-sm font-bold text-[#102018]">
                          {activeHeatmapPlayer.playerName}
                        </div>
                        <div className="text-xs text-[#5A6E64]">
                          {activeHeatmapPlayer.position} · Posição média ({activeHeatmapPlayer.avgX.toFixed(0)}, {activeHeatmapPlayer.avgY.toFixed(0)})
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-lg font-mono tabular-nums text-xs font-bold ${getRatingStyle(
                          activeHeatmapPlayer.rating,
                        )}`}
                      >
                        {activeHeatmapPlayer.rating.toFixed(1)}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="p-2.5 rounded-lg bg-white border border-[#E6ECE9]">
                        <div className="text-[#5A6E64]">Ações Ofensivas</div>
                        <div className="font-mono tabular-nums font-bold text-sm text-[#102018]">
                          {activeHeatmapPlayer.offensiveActions}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-white border border-[#E6ECE9]">
                        <div className="text-[#5A6E64]">Ações Defensivas</div>
                        <div className="font-mono tabular-nums font-bold text-sm text-[#102018]">
                          {activeHeatmapPlayer.defensiveActions}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-white border border-[#E6ECE9]">
                        <div className="text-[#5A6E64]">Passes</div>
                        <div className="font-mono tabular-nums font-bold text-sm text-[#102018]">
                          {activeHeatmapPlayer.passesCompleted}/{activeHeatmapPlayer.passesAttempted}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-white border border-[#E6ECE9]">
                        <div className="text-[#5A6E64]">Finalizações</div>
                        <div className="font-mono tabular-nums font-bold text-sm text-[#102018]">
                          {activeHeatmapPlayer.shots} ({activeHeatmapPlayer.goals}G)
                        </div>
                      </div>
                    </div>
                    <p className="text-xs text-[#5A6E64] leading-relaxed">
                      Intensidade do mapa reflete as zonas reais de participação do atleta durante os {activeHeatmapPlayer.minutes} minutos em campo.
                    </p>
                  </div>
                )}

                {spatialMode === 'posicoes' && (
                  <div className="p-4 rounded-xl bg-[#F8FAF9] border border-[#E5ECE8] space-y-3">
                    <div className="text-sm font-bold text-[#102018] flex items-center gap-1.5">
                      <Shield className="w-4 h-4 text-[#0F764A]" />
                      Estrutura Média dos Titulares
                    </div>
                    <p className="text-xs text-[#4A5D54] leading-relaxed">
                      Cada marcador indica a coordenada média real de cada titular ao longo da partida, influenciada por formação ({report.homeFormation} vs {report.awayFormation}), altura da linha, amplitude e função tática.
                    </p>
                    <p className="text-xs text-[#0F764A] font-medium">
                      Clique em qualquer jogador no campo para abrir o mapa de calor individual.
                    </p>
                  </div>
                )}

                {spatialMode === 'coletivo' && (
                  <div className="p-4 rounded-xl bg-[#F8FAF9] border border-[#E5ECE8] space-y-3">
                    <div className="text-sm font-bold text-[#102018]">Legenda Espacial</div>
                    <ul className="space-y-2 text-xs text-[#3C4F46]">
                      <li className="flex items-center gap-2">
                        <span className="w-3 h-3 rounded-full bg-emerald-500 border border-[#102018] shrink-0" />
                        Gol marcado (raio proporcional ao xG)
                      </li>
                      <li className="flex items-center gap-2">
                        <span className="w-3 h-3 rounded-full bg-white border border-[#102018] shrink-0" />
                        Finalização sem gol ({report.spatial.shots.length} no total)
                      </li>
                      <li className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400 border border-[#102018] shrink-0" />
                        Recuperação de bola ({report.spatial.recoveries.length} registradas)
                      </li>
                      <li className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rotate-45 bg-yellow-300 border border-[#102018] shrink-0" />
                        Zona de criação ({report.spatial.creationZones.length} registradas)
                      </li>
                    </ul>
                  </div>
                )}

                {/* Quick territorial recap */}
                <div className="p-4 rounded-xl bg-white border border-[#E5ECE8] text-xs space-y-2">
                  <div className="font-bold text-[#102018]">Resumo Territorial</div>
                  <div className="flex justify-between text-[#4A5D54]">
                    <span>Terço defensivo ({report.homeShortName})</span>
                    <span className="font-mono tabular-nums font-semibold text-[#102018]">
                      {report.spatial.zoneTime.homeDef}%
                    </span>
                  </div>
                  <div className="flex justify-between text-[#4A5D54]">
                    <span>Meio-campo</span>
                    <span className="font-mono tabular-nums font-semibold text-[#102018]">
                      {report.spatial.zoneTime.midfield}%
                    </span>
                  </div>
                  <div className="flex justify-between text-[#4A5D54]">
                    <span>Terço ofensivo ({report.homeShortName})</span>
                    <span className="font-mono tabular-nums font-semibold text-[#102018]">
                      {report.spatial.zoneTime.homeAtk}%
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: DECISÕES DOS TREINADORES */}
      {activeTab === 'treinadores' && (() => {
        const hasCoachMemory = Boolean(report.coachMemory);
        const allCoachDecisions = hasCoachMemory
          ? extractPresentedCoachDecisions(report, { includeNoAction: showNoActionDecisions })
          : [];
        const filteredDecisions = allCoachDecisions.filter((d) =>
          coachFilter === 'all' ? true : d.side === coachFilter,
        );

        return (
          <div className="bg-white rounded-xl border border-[#E2E8E5] p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base sm:text-lg font-bold text-[#102018]">
                  Decisões dos Treinadores durante a Partida
                </h2>
                <p className="text-xs text-[#5A6E64] mt-0.5">
                  Substituições, mudanças de formação, ajustes táticos e alterações individuais registradas pelo motor oficial.
                </p>
              </div>

              {hasCoachMemory && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-lg border border-[#E2E8E5] bg-[#F8FAF9] p-0.5 text-xs">
                    {(
                      [
                        { id: 'all', label: 'Ambos' },
                        { id: 'home', label: report.homeShortName },
                        { id: 'away', label: report.awayShortName },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setCoachFilter(opt.id)}
                        className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                          coachFilter === opt.id
                            ? 'bg-white text-[#0F764A] shadow-xs'
                            : 'text-[#5A6E64] hover:text-[#102018]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowNoActionDecisions((v) => !v)}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                      showNoActionDecisions
                        ? 'border-[#0F764A] bg-[#E9F7F0] text-[#0F764A]'
                        : 'border-[#E2E8E5] bg-white text-[#5A6E64] hover:text-[#102018]'
                    }`}
                  >
                    {showNoActionDecisions ? 'Ocultar manutenções' : 'Mostrar manutenções'}
                  </button>
                </div>
              )}
            </div>

            {!hasCoachMemory ? (
              <div className="rounded-xl border border-[#E2E8E5] bg-[#F8FAF9] p-6 text-center text-xs text-[#5A6E64]">
                Esta partida foi disputada antes do registro detalhado de decisões dos treinadores. Novas partidas exibem todo o histórico tático, validações e consequências observadas.
              </div>
            ) : filteredDecisions.length === 0 ? (
              <div className="rounded-xl border border-[#E2E8E5] bg-[#F8FAF9] p-6 text-center text-xs text-[#5A6E64]">
                Nenhuma intervenção tática ou substituição registrada para este filtro.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredDecisions.map((dec) => (
                  <div
                    key={dec.id}
                    className="rounded-xl border border-[#E2E8E5] bg-[#F8FAF9] p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-[#E2E8E5] font-mono text-xs font-bold text-[#0F764A]">
                          <Clock className="w-3 h-3" />
                          {dec.minute}&apos;
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-800 text-white text-[11px] font-bold">
                          {dec.clubShortName}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-[#E9F7F0] text-[#0F764A] text-[11px] font-semibold">
                          {dec.typeLabel}
                        </span>
                        <span className="text-xs text-[#5A6E64]">
                          {dec.coachName}
                        </span>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                          dec.status === 'executada'
                            ? 'bg-emerald-100 text-emerald-800'
                            : dec.status === 'rejeitada'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {dec.status === 'executada' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : dec.status === 'rejeitada' ? (
                          <XCircle className="w-3.5 h-3.5" />
                        ) : (
                          <Activity className="w-3.5 h-3.5" />
                        )}
                        {dec.statusLabel}
                      </span>
                    </div>

                    <div className="text-sm font-bold text-[#102018]">{dec.title}</div>
                    <p className="text-xs text-[#3D4F46] leading-relaxed">{dec.reason}</p>

                    {dec.analysisSummary && (
                      <p className="text-[11px] text-[#5A6E64]">
                        <strong className="text-[#102018]">Leitura do jogo:</strong> {dec.analysisSummary}
                      </p>
                    )}

                    {dec.status === 'rejeitada' && dec.rejectionReason && (
                      <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                        <strong>Motivo da não aplicação:</strong> {dec.rejectionReason}
                      </div>
                    )}

                    {dec.consequencesSummary && (
                      <div className="pt-2 border-t border-[#E2E8E5] text-xs text-[#23332C]">
                        <strong className="text-[#0F764A]">Consequência observada:</strong>{' '}
                        {dec.consequencesSummary}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
};
