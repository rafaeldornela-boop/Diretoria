import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Binoculars,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Home,
  Plane,
  Play,
  SkipForward,
  Trophy,
} from 'lucide-react';
import { GameState, WorkspaceTab } from '../types/game';
import {
  buildSeasonCalendar,
  CalendarWeekSummary,
  getPeriodBlockForRound,
  SEASON_PERIOD_BLOCKS,
} from '../utils/calendarHelper';
import { ClubCrest } from './ClubCrest';

interface CalendarViewProps {
  state: GameState;
  onNavigate: (tab: WorkspaceTab) => void;
  onPlayMatch: () => void;
  onOpenMatchReport: (fixtureId: string) => void;
  onSimulateRound: () => void;
}

type CompetitionFilter = 'all' | 'league' | 'cups';

const OUTCOME_STYLES: Record<'V' | 'E' | 'D', { label: string; cls: string }> = {
  V: { label: 'Vitória', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  E: { label: 'Empate', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  D: { label: 'Derrota', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
};

export const CalendarView: React.FC<CalendarViewProps> = ({
  state,
  onNavigate,
  onPlayMatch,
  onOpenMatchReport,
  onSimulateRound,
}) => {
  const userClub = state.clubs[state.userClubId];
  const userLeague = state.leagues.find((l) => l.id === userClub.leagueId);
  const currentPeriod = getPeriodBlockForRound(state.currentRound);

  const [selectedPeriodId, setSelectedPeriodId] = useState(currentPeriod.id);
  const [selectedRound, setSelectedRound] = useState<number>(
    Math.min(state.currentRound, state.totalRounds),
  );
  const [compFilter, setCompFilter] = useState<CompetitionFilter>('all');

  const allWeeks = useMemo(() => buildSeasonCalendar(state), [state]);

  const activePeriod =
    SEASON_PERIOD_BLOCKS.find((p) => p.id === selectedPeriodId) || SEASON_PERIOD_BLOCKS[0];

  const periodWeeks = useMemo(() => {
    const slice = allWeeks.filter(
      (w) => w.round >= activePeriod.startRound && w.round <= activePeriod.endRound,
    );
    if (compFilter === 'all') return slice;
    return slice.filter((w) => {
      if (compFilter === 'league') {
        return Boolean(w.userFixture && !w.userFixture.cupId);
      }
      return Boolean(w.userFixture?.cupId || w.reservedCupSlots.length > 0);
    });
  }, [allWeeks, activePeriod, compFilter]);

  const selectedWeek: CalendarWeekSummary =
    allWeeks.find((w) => w.round === selectedRound) || allWeeks[0];

  const seasonStats = useMemo(() => {
    let played = 0;
    let wins = 0;
    let draws = 0;
    let losses = 0;
    let remaining = 0;
    for (const w of allWeeks) {
      if (!w.userFixture) continue;
      if (w.userFixture.played) {
        played++;
        if (w.userOutcome === 'V') wins++;
        else if (w.userOutcome === 'E') draws++;
        else if (w.userOutcome === 'D') losses++;
      } else {
        remaining++;
      }
    }
    return { played, wins, draws, losses, remaining };
  }, [allWeeks]);

  const selectedWeekUserLeagueFixtures = useMemo(() => {
    return selectedWeek.allRoundFixtures.filter(
      (f) =>
        f.leagueId === userClub.leagueId ||
        Boolean(f.cupId) ||
        f.homeClubId === userClub.id ||
        f.awayClubId === userClub.id,
    );
  }, [selectedWeek, userClub.id, userClub.leagueId]);

  const periodIdx = SEASON_PERIOD_BLOCKS.findIndex((p) => p.id === activePeriod.id);

  const jumpToCurrentWeek = () => {
    const p = getPeriodBlockForRound(state.currentRound);
    setSelectedPeriodId(p.id);
    setSelectedRound(Math.min(state.currentRound, state.totalRounds));
    setCompFilter('all');
  };

  return (
    <div className="space-y-6">
      {/* Header & Summary */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-slate-500 flex items-center gap-2">
            <span>Temporada {state.season}</span>
            <span aria-hidden="true">·</span>
            <span>{userLeague?.name || 'Liga'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-emerald-700 font-semibold">
              Semana {Math.min(state.currentRound, state.totalRounds)} de {state.totalRounds}
            </span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 mt-1 [text-wrap:balance]">
            Calendário da Temporada
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Acompanhe rodadas da liga, janelas de mata-mata, resultados e compromissos do clube semana a semana.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={jumpToCurrentWeek}
            className="min-h-[44px] md:min-h-[38px] px-3.5 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <CalendarIcon className="w-3.5 h-3.5 text-emerald-700" />
            Semana Atual (S{Math.min(state.currentRound, state.totalRounds)})
          </button>

          {state.currentRound <= state.totalRounds && (
            selectedWeek.round === state.currentRound && selectedWeek.userFixture && !selectedWeek.userFixture.played ? (
              <button
                type="button"
                onClick={onPlayMatch}
                className="min-h-[44px] md:min-h-[38px] px-4 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Jogar Partida
              </button>
            ) : (
              <button
                type="button"
                onClick={onSimulateRound}
                className="min-h-[44px] md:min-h-[38px] px-4 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <SkipForward className="w-3.5 h-3.5" />
                Avançar Semana
              </button>
            )
          )}
        </div>
      </div>

      {/* Season Record Strip */}
      <div className="bg-white border border-[#E2E8E5] rounded-xl px-4 py-3.5 shadow-[var(--shadow-card)] flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
          <div>
            <span className="text-slate-500">Disputados</span>
            <span className="ml-2 font-mono font-bold text-slate-900 tabular-nums">
              {seasonStats.played}
            </span>
          </div>
          <div>
            <span className="text-slate-500">Campanha</span>
            <span className="ml-2 font-mono font-bold text-slate-900 tabular-nums">
              <span className="text-emerald-700">{seasonStats.wins}V</span>
              {' · '}
              <span className="text-slate-600">{seasonStats.draws}E</span>
              {' · '}
              <span className="text-rose-700">{seasonStats.losses}D</span>
            </span>
          </div>
          <div>
            <span className="text-slate-500">Agendados</span>
            <span className="ml-2 font-mono font-bold text-slate-900 tabular-nums">
              {seasonStats.remaining}
            </span>
          </div>
        </div>

        {/* Competition Filter Segmented Control */}
        <div className="flex items-center gap-1 p-1 bg-[#EDF2EF] rounded-lg">
          {(
            [
              { id: 'all', label: 'Tudo' },
              { id: 'league', label: 'Liga' },
              { id: 'cups', label: 'Copas' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setCompFilter(item.id)}
              className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                compFilter === item.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Period Navigation Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5">
          {SEASON_PERIOD_BLOCKS.map((block) => {
            const active = block.id === activePeriod.id;
            const containsCurrent =
              state.currentRound >= block.startRound && state.currentRound <= block.endRound;
            return (
              <button
                key={block.id}
                type="button"
                onClick={() => {
                  setSelectedPeriodId(block.id);
                  if (selectedRound < block.startRound || selectedRound > block.endRound) {
                    setSelectedRound(
                      containsCurrent ? state.currentRound : block.startRound,
                    );
                  }
                }}
                className={`min-h-[44px] md:min-h-[38px] px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer text-left sm:text-center whitespace-nowrap ${
                  active
                    ? 'bg-[#0F764A] border-[#0F764A] text-white'
                    : containsCurrent
                      ? 'bg-[#E9F7F0] border-[#B8E6CF] text-emerald-900 hover:bg-emerald-100/70'
                      : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="hidden md:inline">{block.label}</span>
                <span className="md:hidden">{block.shortLabel}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-2">
          <span className="text-xs text-slate-500 truncate">{activePeriod.subtitle}</span>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={periodIdx <= 0}
              onClick={() => {
                if (periodIdx > 0) {
                  const prev = SEASON_PERIOD_BLOCKS[periodIdx - 1];
                  setSelectedPeriodId(prev.id);
                  setSelectedRound(prev.startRound);
                }
              }}
              aria-label="Período anterior"
              className="min-h-[40px] min-w-[40px] rounded-lg bg-white hover:bg-slate-50 disabled:opacity-40 border border-[#E2E8E5] text-slate-700 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={periodIdx >= SEASON_PERIOD_BLOCKS.length - 1}
              onClick={() => {
                if (periodIdx < SEASON_PERIOD_BLOCKS.length - 1) {
                  const next = SEASON_PERIOD_BLOCKS[periodIdx + 1];
                  setSelectedPeriodId(next.id);
                  setSelectedRound(next.startRound);
                }
              }}
              aria-label="Próximo período"
              className="min-h-[40px] min-w-[40px] rounded-lg bg-white hover:bg-slate-50 disabled:opacity-40 border border-[#E2E8E5] text-slate-700 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Period Grid of Weeks */}
      {periodWeeks.length === 0 ? (
        <div className="bg-white border border-[#E2E8E5] rounded-xl p-8 text-center">
          <p className="text-sm font-semibold text-slate-900">
            Nenhum compromisso neste filtro para {activePeriod.label}.
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Alterne para &ldquo;Tudo&rdquo; ou navegue para outro período da temporada.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {periodWeeks.map((week) => {
            const isSelected = week.round === selectedWeek.round;
            const isCurrent = week.status === 'current';
            const fx = week.userFixture;
            const opp = week.opponent;
            const outcome = week.userOutcome;

            return (
              <button
                key={week.round}
                type="button"
                onClick={() => setSelectedRound(week.round)}
                className={`text-left rounded-xl p-4 border transition-all cursor-pointer flex flex-col justify-between gap-3 min-h-[164px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F764A] ${
                  isSelected
                    ? 'bg-white border-[#0F764A] ring-1 ring-[#0F764A]/25 shadow-sm'
                    : isCurrent
                      ? 'bg-[#E9F7F0]/70 border-[#B8E6CF] hover:bg-[#E9F7F0]'
                      : week.status === 'completed'
                        ? 'bg-white/90 border-[#E2E8E5] hover:border-slate-300'
                        : 'bg-white border-[#E2E8E5] hover:border-slate-300'
                }`}
              >
                {/* Top Meta Row */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-mono font-bold tabular-nums">
                    <span className={isCurrent ? 'text-[#0F764A]' : 'text-slate-900'}>
                      Semana {week.round}
                    </span>
                    {isCurrent && (
                      <span className="font-sans text-[11px] font-semibold text-[#0F764A]">
                        · Atual
                      </span>
                    )}
                  </div>
                  {outcome ? (
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${OUTCOME_STYLES[outcome].cls}`}
                    >
                      {OUTCOME_STYLES[outcome].label}
                    </span>
                  ) : fx?.isKnockout ? (
                    <span className="text-[11px] font-semibold text-amber-800">
                      Mata-mata
                    </span>
                  ) : week.reservedCupSlots.length > 0 ? (
                    <span className="text-[11px] font-semibold text-sky-700">
                      Janela Copa
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-400">
                      {week.status === 'completed' ? 'Encerrada' : 'Agendada'}
                    </span>
                  )}
                </div>

                {/* Middle Match / Reserved Slot / Off-Week */}
                {fx && opp ? (
                  <div className="space-y-2.5">
                    <div className="text-xs text-slate-500 truncate">
                      {fx.competitionName || userLeague?.name}
                      {fx.stageName ? ` · ${fx.stageName}` : ''}
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ClubCrest
                          shortName={opp.shortName}
                          primaryColor={opp.primaryColor}
                          secondaryColor={opp.secondaryColor}
                          size={34}
                        />
                        <div className="min-w-0">
                          <div className="font-display font-bold text-sm text-slate-900 truncate">
                            {opp.name}
                          </div>
                          <div className="text-xs text-slate-500 inline-flex items-center gap-1">
                            {week.isUserHome ? (
                              <>
                                <Home className="w-3 h-3 text-emerald-700" />
                                <span>Em casa</span>
                              </>
                            ) : (
                              <>
                                <Plane className="w-3 h-3 text-slate-500" />
                                <span>Fora</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {fx.played && fx.homeGoals !== null && fx.awayGoals !== null ? (
                        <div className="text-right shrink-0">
                          <div className="font-mono font-bold text-base text-slate-900 tabular-nums">
                            {week.isUserHome
                              ? `${fx.homeGoals}–${fx.awayGoals}`
                              : `${fx.awayGoals}–${fx.homeGoals}`}
                          </div>
                          {fx.penaltiesScore && (
                            <div className="text-[11px] font-mono text-amber-700 tabular-nums">
                              Pên. {fx.penaltiesScore}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="font-mono text-xs font-semibold text-slate-400 shrink-0">
                          vs
                        </span>
                      )}
                    </div>
                  </div>
                ) : week.reservedCupSlots.length > 0 ? (
                  <div className="space-y-1.5">
                    {week.reservedCupSlots.map((slot) => (
                      <div key={`${slot.cupId}_${slot.stageName}`} className="flex items-start gap-2">
                        <Trophy className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {slot.cupShortName}
                          </div>
                          <div className="text-xs text-slate-500 truncate">
                            {slot.stageName} (a definir)
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="py-2">
                    <div className="text-xs font-semibold text-slate-700">
                      Semana sem jogo do {userClub.shortName}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Rodada reservada a copas paralelas.
                    </div>
                  </div>
                )}

                {/* Bottom Milestones (real scouting / loan deadlines) */}
                {week.milestones.length > 0 ? (
                  <div className="pt-2.5 border-t border-[#EDF2EF] space-y-1">
                    {week.milestones.slice(0, 2).map((m) => (
                      <div
                        key={m.id}
                        className="text-xs text-slate-700 flex items-center gap-1.5 truncate"
                      >
                        {m.kind === 'scouting' ? (
                          <Binoculars className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                        ) : m.kind === 'market_window' ? (
                          <ArrowLeftRight className="w-3.5 h-3.5 text-[#0F764A] shrink-0" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        )}
                        <span className="truncate font-medium">{m.title}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="pt-2 border-t border-[#EDF2EF] flex items-center justify-between text-xs text-slate-400">
                    <span>{week.allRoundFixtures.length} jogos na semana</span>
                    <span className="text-slate-500 font-medium">Detalhes</span>
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Selected Week Detail Panel */}
      <section className="bg-white border border-[#E2E8E5] rounded-2xl p-5 sm:p-6 shadow-[var(--shadow-card)] space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#EDF2EF]">
          <div>
            <div className="text-xs font-mono font-semibold text-[#0F764A] tabular-nums">
              Temporada {state.season} · Semana {selectedWeek.round} de {state.totalRounds}
            </div>
            <h2 className="font-display text-lg font-bold text-slate-900 mt-0.5">
              {selectedWeek.userFixture
                ? `${selectedWeek.userFixture.competitionName || userLeague?.name} — ${selectedWeek.userFixture.stageName || `Semana ${selectedWeek.round}`}`
                : selectedWeek.reservedCupSlots.length > 0
                  ? `Janela de Mata-Mata · ${selectedWeek.reservedCupSlots.map((s) => s.cupShortName).join(' & ')}`
                  : 'Agenda Completa da Semana'}
            </h2>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('stats')}
            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#F4F7F5] hover:bg-[#EDF2EF] border border-[#E2E8E5] text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto whitespace-nowrap"
          >
            Ver Classificação e Chaves
            <ArrowRight className="w-3.5 h-3.5 text-[#0F764A]" />
          </button>
        </div>

        {/* Real Club Milestones for Selected Week */}
        {selectedWeek.milestones.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-500">
              Compromissos da Diretoria na Semana {selectedWeek.round}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {selectedWeek.milestones.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onNavigate(m.targetTab)}
                  className="min-h-[48px] text-left p-3.5 rounded-xl bg-[#F8FAF9] hover:bg-[#EDF2EF] border border-[#E2E8E5] flex items-center justify-between gap-3 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">
                      {m.title}
                    </div>
                    <div className="text-xs text-slate-600 truncate">{m.detail}</div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#0F764A] shrink-0" />
                </button>
              ))}
            </div>
          </div>
        )}

        {/* All Relevant Fixtures in Selected Week */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold text-slate-500">
            Partidas da Liga e Copas ({selectedWeekUserLeagueFixtures.length})
          </h3>

          {selectedWeekUserLeagueFixtures.length === 0 ? (
            <p className="text-sm text-slate-500 py-3">
              Confrontos desta semana serão definidos conforme o avanço das fases anteriores.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {selectedWeekUserLeagueFixtures.map((fx) => {
                const home = state.clubs[fx.homeClubId];
                const away = state.clubs[fx.awayClubId];
                if (!home || !away) return null;
                const involvesUser =
                  home.id === userClub.id || away.id === userClub.id;
                return (
                  <div
                    key={fx.id}
                    className={`px-3.5 py-3 rounded-xl border flex items-center justify-between gap-3 ${
                      involvesUser
                        ? 'bg-[#E9F7F0] border-[#B8E6CF]'
                        : 'bg-[#F8FAF9] border-[#E2E8E5]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] text-slate-500 truncate mb-1">
                        {fx.competitionName || userLeague?.name}
                        {fx.stageName ? ` · ${fx.stageName}` : ''}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <ClubCrest
                            shortName={home.shortName}
                            primaryColor={home.primaryColor}
                            secondaryColor={home.secondaryColor}
                            size={22}
                          />
                          <span
                            className={`truncate ${
                              home.id === userClub.id
                                ? 'font-bold text-[#0F764A]'
                                : 'font-medium text-slate-900'
                            }`}
                          >
                            {home.name}
                          </span>
                        </div>

                        <div className="px-2 font-mono font-bold text-slate-900 tabular-nums shrink-0">
                          {fx.played && fx.homeGoals !== null && fx.awayGoals !== null
                            ? `${fx.homeGoals} – ${fx.awayGoals}`
                            : 'vs'}
                        </div>

                        <div className="flex items-center justify-end gap-2 min-w-0 flex-1">
                          <span
                            className={`truncate text-right ${
                              away.id === userClub.id
                                ? 'font-bold text-[#0F764A]'
                                : 'font-medium text-slate-900'
                            }`}
                          >
                            {away.name}
                          </span>
                          <ClubCrest
                            shortName={away.shortName}
                            primaryColor={away.primaryColor}
                            secondaryColor={away.secondaryColor}
                            size={22}
                          />
                        </div>
                      </div>
                      {fx.penaltiesScore && (
                        <div className="text-[11px] font-mono text-amber-800 text-center mt-1 tabular-nums">
                          Pênaltis: {fx.penaltiesScore}
                        </div>
                      )}
                      {involvesUser && fx.played && (
                        <div className="mt-2 pt-2 border-t border-[#CDE8DA] flex justify-end">
                          <button
                            type="button"
                            onClick={() => onOpenMatchReport(fx.id)}
                            className="text-xs font-semibold text-[#0F764A] hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            Abrir Relatório Pós-Jogo
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
