import React, { useMemo, useState } from 'react';
import {
  Club,
  CupTournament,
  Fixture,
  FootballEcosystemState,
  League,
  LeagueStanding,
  Player,
} from '../types/game';
import { ORIGIN_TIER_LABELS } from '../engine/footballEcosystemEngine';
import { sortLeagueStandings } from '../engine/seasonEngine';
import { isSeniorSquadPlayer } from '../engine/worldPopulationEngine';
import { ClubCrest } from './ClubCrest';
import { formatMoney } from '../utils/format';
import { Award, BarChart3, BookOpen, Globe2, GraduationCap, Trophy } from 'lucide-react';

interface StatsAndLeaguesViewProps {
  season: number;
  leagues: League[];
  cups: CupTournament[];
  fixtures: Fixture[];
  clubs: Record<string, Club>;
  players: Record<string, Player>;
  standings: Record<string, Record<string, LeagueStanding>>;
  userClubId: string;
  ecosystem?: FootballEcosystemState;
  onInspectPlayer: (player: Player) => void;
}

type SortKey = 'goals' | 'assists' | 'xg' | 'rating' | 'passes' | 'tackles' | 'minutes';
type MemorySubTab = 'hof' | 'transfers' | 'formers' | 'highlights' | 'regions';

export const StatsAndLeaguesView: React.FC<StatsAndLeaguesViewProps> = ({
  season,
  leagues,
  cups,
  fixtures,
  clubs,
  players,
  standings,
  userClubId,
  ecosystem,
  onInspectPlayer,
}) => {
  const userClub = clubs[userClubId];
  const [section, setSection] = useState<'leagues' | 'cups' | 'memory'>('leagues');
  const [memorySubTab, setMemorySubTab] = useState<MemorySubTab>('hof');
  const [selectedLeagueId, setSelectedLeagueId] = useState<string>(userClub.leagueId);
  const [selectedCupId, setSelectedCupId] = useState<string>(
    cups.find((c) => c.id === 'copa_brasil')?.id || cups[0]?.id || '',
  );
  const [scope, setScope] = useState<'squad' | 'league' | 'world'>('squad');
  const [sortBy, setSortBy] = useState<SortKey>('goals');

  const selectedLeague = leagues.find((l) => l.id === selectedLeagueId);
  const selectedCup = cups.find((c) => c.id === selectedCupId) || cups[0];

  const fixtureById = useMemo(() => {
    const map: Record<string, Fixture> = {};
    for (const f of fixtures) map[f.id] = f;
    return map;
  }, [fixtures]);

  const leagueTable = useMemo(
    () => sortLeagueStandings(standings[selectedLeagueId] || {}),
    [standings, selectedLeagueId],
  );

  const playerStatsList = useMemo(() => {
    const leagueClubIds = new Set(
      Object.values(clubs)
        .filter((c) => c.leagueId === selectedLeagueId)
        .map((c) => c.id),
    );

    const list = Object.values(players).filter((p) => {
      if (!isSeniorSquadPlayer(p)) return false;
      if (scope === 'squad') return p.clubId === userClubId;
      if (scope === 'league') return p.clubId && leagueClubIds.has(p.clubId);
      return p.clubId !== null;
    });

    const getAvg = (p: Player) =>
      p.seasonStats.ratingCount > 0 ? p.seasonStats.ratingSum / p.seasonStats.ratingCount : 0;
    const getPassPct = (p: Player) =>
      p.seasonStats.passesAttempted > 0
        ? p.seasonStats.passesCompleted / p.seasonStats.passesAttempted
        : 0;

    return list
      .sort((a, b) => {
        if (sortBy === 'goals') return b.seasonStats.goals - a.seasonStats.goals || b.seasonStats.assists - a.seasonStats.assists;
        if (sortBy === 'assists') return b.seasonStats.assists - a.seasonStats.assists;
        if (sortBy === 'xg') return b.seasonStats.xg - a.seasonStats.xg;
        if (sortBy === 'rating') return getAvg(b) - getAvg(a);
        if (sortBy === 'passes') return getPassPct(b) - getPassPct(a);
        if (sortBy === 'tackles') return b.seasonStats.tackles - a.seasonStats.tackles;
        return b.seasonStats.minutes - a.seasonStats.minutes;
      })
      .slice(0, 40);
  }, [players, clubs, selectedLeagueId, scope, sortBy, userClubId]);

  const getMobileLeagueLabel = (lg: League): string => {
    if (lg.id === 'br_a') return 'BR Série A';
    if (lg.id === 'br_b') return 'BR Série B';
    if (lg.id === 'br_c') return 'BR Série C';
    if (lg.id === 'br_d') return 'BR Série D';
    if (lg.id === 'eng_pl') return 'Premier';
    if (lg.id === 'ita_sa') return 'Serie A IT';
    return lg.name;
  };

  const getHighlightedPlayerMetric = (p: Player) => {
    const s = p.seasonStats;
    const passPct =
      s.passesAttempted > 0
        ? `${Math.round((s.passesCompleted / s.passesAttempted) * 100)}%`
        : '—';
    const avg = s.ratingCount > 0 ? (s.ratingSum / s.ratingCount).toFixed(2) : '—';
    switch (sortBy) {
      case 'assists':
        return { value: String(s.assists), label: 'assist.', tone: 'text-sky-700' };
      case 'xg':
        return { value: s.xg.toFixed(1), label: 'xG', tone: 'text-emerald-700' };
      case 'rating':
        return { value: avg, label: 'nota', tone: 'text-amber-700' };
      case 'passes':
        return { value: passPct, label: 'passes', tone: 'text-slate-900' };
      case 'tackles':
        return { value: String(s.tackles), label: 'desarm.', tone: 'text-slate-900' };
      case 'minutes':
        return { value: `${s.minutes}'`, label: 'min', tone: 'text-slate-900' };
      case 'goals':
      default:
        return { value: String(s.goals), label: 'gols', tone: 'text-emerald-700' };
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 leading-tight text-balance">
            Ligas, Copas & Memória Histórica
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            Pirâmide brasileira completa, competições internacionais, estatísticas individuais e memória histórica.
          </p>
        </div>

        <div className="grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 bg-[#E9EFEA] rounded-xl border border-[#DCE5DF] w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={() => setSection('leagues')}
            className={`min-h-[44px] sm:min-h-[38px] px-2 sm:px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
              section === 'leagues'
                ? 'bg-[#0F764A] text-white shadow-xs'
                : 'text-slate-700 hover:bg-white/70'
            }`}
          >
            <Award className="w-3.5 h-3.5 shrink-0" />
            <span className="sm:hidden">Ligas ({leagues.length})</span>
            <span className="hidden sm:inline">Tabelas das Ligas ({leagues.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSection('cups')}
            className={`min-h-[44px] sm:min-h-[38px] px-2 sm:px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
              section === 'cups'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'text-slate-700 hover:bg-white/70'
            }`}
          >
            <Trophy className="w-3.5 h-3.5 shrink-0" />
            <span className="sm:hidden">Copas ({cups.length})</span>
            <span className="hidden sm:inline">Copas & Mata-Mata ({cups.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSection('memory')}
            className={`min-h-[44px] sm:min-h-[38px] px-2 sm:px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
              section === 'memory'
                ? 'bg-sky-600 text-white shadow-xs'
                : 'text-slate-700 hover:bg-white/70'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
            <span className="sm:hidden">Memória</span>
            <span className="hidden sm:inline">Memória & História</span>
          </button>
        </div>
      </div>

      {section === 'leagues' ? (
        <>
          <div className="grid grid-cols-3 sm:flex sm:flex-wrap gap-1.5">
            {leagues.map((lg) => (
              <button
                key={lg.id}
                type="button"
                onClick={() => setSelectedLeagueId(lg.id)}
                className={`min-h-[42px] sm:min-h-[34px] px-2 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold border cursor-pointer whitespace-nowrap truncate transition-colors flex items-center justify-center ${
                  selectedLeagueId === lg.id
                    ? 'bg-[#0F764A] border-[#0F764A] text-white shadow-xs'
                    : lg.country === 'Brasil'
                      ? 'bg-[#E9F7F0] border-emerald-200 text-emerald-800 hover:bg-[#D9F0E4]'
                      : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#EDF2EF]'
                }`}
              >
                <span className="sm:hidden truncate">{getMobileLeagueLabel(lg)}</span>
                <span className="hidden sm:inline">{lg.name}</span>
              </button>
            ))}
          </div>

          {/* Standings Table */}
          <div className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
            <div className="px-3.5 sm:px-5 py-3 sm:py-3.5 border-b border-[#E2E8E5] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                <Award className="w-4 h-4 text-emerald-700 shrink-0" />
                <span className="truncate">Classificação — {selectedLeague?.name}</span>
              </h2>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                {selectedLeague?.id === 'br_a' && (
                  <>
                    <span className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-xs bg-emerald-500 shrink-0" /> G-4 Libertadores
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-xs bg-sky-500 shrink-0" /> 5º-8º Sul-Americana
                    </span>
                  </>
                )}
                {selectedLeague?.promotionSpots && (
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-xs bg-emerald-500 shrink-0" /> G-{selectedLeague.promotionSpots} Acesso
                  </span>
                )}
                {selectedLeague?.relegationSpots && (
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-xs bg-rose-500 shrink-0" /> Z-{selectedLeague.relegationSpots} Rebaixamento
                  </span>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F4F7F5] text-slate-500 border-b border-[#E2E8E5]">
                  <tr>
                    <th className="py-2.5 pl-3 pr-1.5 sm:px-4 font-semibold w-9 sm:w-10">#</th>
                    <th className="py-2.5 px-2 sm:px-3 font-semibold">Clube</th>
                    <th className="py-2.5 px-1.5 sm:px-2 font-semibold text-right">J</th>
                    <th className="hidden md:table-cell py-2.5 px-2.5 font-semibold text-right">V</th>
                    <th className="hidden md:table-cell py-2.5 px-2.5 font-semibold text-right">E</th>
                    <th className="hidden md:table-cell py-2.5 px-2.5 font-semibold text-right">D</th>
                    <th className="hidden md:table-cell py-2.5 px-2.5 font-semibold text-right">GP</th>
                    <th className="hidden md:table-cell py-2.5 px-2.5 font-semibold text-right">GC</th>
                    <th className="py-2.5 px-1.5 sm:px-2 font-semibold text-right">SG</th>
                    <th className="py-2.5 pl-1.5 pr-3 sm:px-3 font-semibold text-right">PTS</th>
                    <th className="hidden lg:table-cell py-2.5 px-4 font-semibold text-right">Forma</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF2EF] font-mono tabular-nums">
                  {leagueTable.map((row, idx) => {
                    const club = clubs[row.clubId];
                    if (!club) return null;
                    const isUser = club.id === userClubId;
                    const gd = row.goalsFor - row.goalsAgainst;
                    const rank = idx + 1;
                    const isPromo =
                      (selectedLeague?.promotionSpots && rank <= selectedLeague.promotionSpots) ||
                      (selectedLeague?.id === 'br_a' && rank <= 4);
                    const isSula = selectedLeague?.id === 'br_a' && rank >= 5 && rank <= 8;
                    const isRel =
                      selectedLeague?.relegationSpots &&
                      rank > leagueTable.length - selectedLeague.relegationSpots;

                    const rankBadgeTone = isPromo
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : isSula
                        ? 'bg-sky-50 text-sky-800 border-sky-200'
                        : isRel
                          ? 'bg-rose-50 text-rose-800 border-rose-200'
                          : 'bg-transparent text-slate-600 border-transparent';

                    return (
                      <tr
                        key={row.clubId}
                        className={isUser ? 'bg-[#E9F7F0]' : 'hover:bg-[#F8FAF9]'}
                      >
                        <td className="py-2.5 pl-3 pr-1.5 sm:px-4 font-bold">
                          <span
                            className={`inline-flex items-center justify-center w-6 h-6 rounded-md border text-[11px] ${rankBadgeTone}`}
                          >
                            {rank}
                          </span>
                        </td>
                        <td className="py-2.5 px-2 sm:px-3 font-sans">
                          <div className="flex items-center gap-2 min-w-0">
                            <ClubCrest
                              shortName={club.shortName}
                              primaryColor={club.primaryColor}
                              secondaryColor={club.secondaryColor}
                              size={24}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className={`font-semibold truncate ${
                                    isUser ? 'text-[#0F764A]' : 'text-slate-900'
                                  }`}
                                >
                                  {club.name}
                                </span>
                                {club.stateCode && (
                                  <span className="hidden sm:inline text-[11px] text-slate-500 font-mono shrink-0">
                                    {club.stateCode}
                                  </span>
                                )}
                              </div>
                              <div className="md:hidden text-[10px] text-slate-500 font-mono tabular-nums mt-0.5">
                                {row.won}V · {row.drawn}E · {row.lost}D
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-1.5 sm:px-2 text-right">{row.played}</td>
                        <td className="hidden md:table-cell py-2.5 px-2.5 text-right">{row.won}</td>
                        <td className="hidden md:table-cell py-2.5 px-2.5 text-right">{row.drawn}</td>
                        <td className="hidden md:table-cell py-2.5 px-2.5 text-right">{row.lost}</td>
                        <td className="hidden md:table-cell py-2.5 px-2.5 text-right">{row.goalsFor}</td>
                        <td className="hidden md:table-cell py-2.5 px-2.5 text-right">{row.goalsAgainst}</td>
                        <td className="py-2.5 px-1.5 sm:px-2 text-right">{gd >= 0 ? `+${gd}` : gd}</td>
                        <td className="py-2.5 pl-1.5 pr-3 sm:px-3 text-right font-bold text-slate-900">
                          {row.points}
                        </td>
                        <td className="hidden lg:table-cell py-2.5 px-4 text-right">
                          <div className="inline-flex gap-1">
                            {row.form.map((f, fi) => (
                              <span
                                key={fi}
                                className={`w-4 h-4 rounded text-[10px] font-bold inline-flex items-center justify-center ${
                                  f === 'V'
                                    ? 'bg-[#0F764A] text-white'
                                    : f === 'E'
                                      ? 'bg-slate-500 text-white'
                                      : 'bg-rose-600 text-white'
                                }`}
                              >
                                {f}
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : section === 'cups' ? (
        /* CUPS & KNOCKOUT BRACKETS */
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-1.5">
            {cups.map((cup) => (
              <button
                key={cup.id}
                type="button"
                onClick={() => setSelectedCupId(cup.id)}
                className={`min-h-[42px] sm:min-h-[34px] px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer whitespace-nowrap truncate transition-colors flex items-center justify-center ${
                  selectedCup?.id === cup.id
                    ? 'bg-amber-600 border-amber-600 text-white shadow-xs'
                    : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#EDF2EF]'
                }`}
              >
                <span className="truncate">
                  {cup.shortName}
                  {cup.championClubId ? ' ✓' : ''}
                </span>
              </button>
            ))}
          </div>

          {selectedCup && (
            <div className="bg-white border border-[#E2E8E5] rounded-xl p-3.5 sm:p-5 space-y-4 sm:space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-[#E2E8E5] pb-3.5 sm:pb-4">
                <div>
                  <div className="text-[11px] font-semibold text-amber-700">
                    {selectedCup.category === 'continental'
                      ? 'Torneio Continental · CONMEBOL'
                      : selectedCup.category === 'nacional'
                        ? 'Copa Nacional · CBF'
                        : 'Campeonato Estadual / Regional'}
                  </div>
                  <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 mt-0.5">
                    {selectedCup.name}
                  </h2>
                </div>

                <div className="flex flex-wrap sm:flex-col items-start sm:items-end gap-x-4 gap-y-0.5 text-xs font-mono tabular-nums">
                  <div className="text-slate-500 font-sans">
                    Vitória:{' '}
                    <span className="text-emerald-700 font-mono font-bold">
                      {formatMoney(selectedCup.prizePerWin)}
                    </span>
                  </div>
                  <div className="text-slate-500 font-sans">
                    Campeão:{' '}
                    <span className="text-amber-700 font-mono font-bold">
                      {formatMoney(selectedCup.prizeChampion)}
                    </span>
                  </div>
                </div>
              </div>

              {selectedCup.championClubId && clubs[selectedCup.championClubId] && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 sm:p-4 flex items-center gap-3">
                  <Trophy className="w-6 h-6 text-amber-700 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[11px] text-amber-700 font-bold">
                      Campeão da Temporada {season}
                    </div>
                    <div className="font-display text-base sm:text-lg font-extrabold text-slate-900 truncate">
                      {clubs[selectedCup.championClubId].name}
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
                {selectedCup.rounds.map((stage) => {
                  const stageFixtures = stage.fixtureIds
                    .map((id) => fixtureById[id])
                    .filter(Boolean);
                  return (
                    <div key={stage.stageName} className="space-y-2.5">
                      <div className="flex items-center justify-between text-xs font-bold text-slate-700 border-b border-[#E2E8E5] pb-1.5">
                        <span>{stage.stageName}</span>
                        <span className="text-[11px] text-slate-500 font-mono">Sem. {stage.calendarRound}</span>
                      </div>

                      {stageFixtures.length === 0 ? (
                        <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 text-xs text-slate-500">
                          Aguardando definição da fase anterior.
                        </div>
                      ) : (
                        stageFixtures.map((fx) => {
                          const h = clubs[fx.homeClubId];
                          const a = clubs[fx.awayClubId];
                          const involvesUser =
                            fx.homeClubId === userClubId || fx.awayClubId === userClubId;
                          return (
                            <div
                              key={fx.id}
                              className={`bg-[#F4F7F5] border rounded-lg p-3 space-y-1.5 text-xs ${
                                involvesUser ? 'border-emerald-300 bg-[#E9F7F0]/50' : 'border-[#E2E8E5]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`truncate ${
                                    fx.winnerClubId === fx.homeClubId
                                      ? 'text-emerald-700 font-bold'
                                      : 'text-slate-800'
                                  }`}
                                >
                                  {h?.name || fx.homeClubId}
                                </span>
                                <span className="font-mono font-bold text-slate-900 tabular-nums shrink-0">
                                  {fx.played ? fx.homeGoals : '-'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`truncate ${
                                    fx.winnerClubId === fx.awayClubId
                                      ? 'text-emerald-700 font-bold'
                                      : 'text-slate-800'
                                  }`}
                                >
                                  {a?.name || fx.awayClubId}
                                </span>
                                <span className="font-mono font-bold text-slate-900 tabular-nums shrink-0">
                                  {fx.played ? fx.awayGoals : '-'}
                                </span>
                              </div>
                              {fx.penaltiesScore && (
                                <div className="text-[10px] font-mono text-amber-700 pt-1 border-t border-[#E2E8E5]">
                                  Pênaltis: {fx.penaltiesScore}
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* WORLD FOOTBALL HISTORICAL MEMORY */
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-1.5">
            {(
              [
                { id: 'hof', label: 'Hall da Fama', mobileLabel: 'Hall da Fama' },
                { id: 'transfers', label: 'Transferências & Base', mobileLabel: 'Transferências' },
                { id: 'formers', label: 'Clubes Formadores', mobileLabel: 'Formadores' },
                { id: 'highlights', label: 'Revelações & Marcos', mobileLabel: 'Revelações' },
                { id: 'regions', label: 'Geografia do Futebol', mobileLabel: 'Geografia do Futebol' },
              ] as const
            ).map((sub, idx) => (
              <button
                key={sub.id}
                type="button"
                onClick={() => setMemorySubTab(sub.id)}
                className={`min-h-[42px] sm:min-h-[34px] px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer whitespace-nowrap truncate transition-colors flex items-center justify-center ${
                  idx === 4 ? 'col-span-2 sm:col-span-1' : ''
                } ${
                  memorySubTab === sub.id
                    ? 'bg-sky-600 border-sky-600 text-white shadow-xs'
                    : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#EDF2EF]'
                }`}
              >
                <span className="sm:hidden truncate">{sub.mobileLabel}</span>
                <span className="hidden sm:inline">{sub.label}</span>
              </button>
            ))}
          </div>

          {!ecosystem ? (
            <div className="bg-white border border-[#E2E8E5] rounded-xl p-5 text-xs text-slate-500">
              Os registros históricos serão acumulados automaticamente conforme as temporadas avançarem.
            </div>
          ) : memorySubTab === 'hof' ? (
            <div className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
              <div className="px-3.5 sm:px-5 py-3.5 border-b border-[#E2E8E5] flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                  <Award className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>Jogadores Históricos & Ídolos ({ecosystem.history.hallOfFame.length})</span>
                </h2>
                <span className="text-[11px] text-slate-500">
                  Lendas, ídolos e estrelas saídas de projetos pequenos
                </span>
              </div>
              {ecosystem.history.hallOfFame.length === 0 ? (
                <div className="p-4 sm:p-5 text-xs text-slate-500">
                  Ainda não há veteranos históricos aposentados nesta linha do tempo. Avance as temporadas para eternizar lendas e ídolos do mundo todo.
                </div>
              ) : (
                <div className="divide-y divide-[#EDF2EF]">
                  {ecosystem.history.hallOfFame.slice(0, 30).map((entry) => {
                    const pObj = players[entry.playerId];
                    return (
                      <div
                        key={entry.playerId}
                        className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-[#F8FAF9]"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-mono text-xs text-emerald-700 font-bold">
                              {entry.position}
                            </span>
                            {pObj ? (
                              <button
                                type="button"
                                onClick={() => onInspectPlayer(pObj)}
                                className="text-sm font-bold text-slate-900 hover:text-emerald-700 cursor-pointer text-left"
                              >
                                {entry.playerName}
                              </button>
                            ) : (
                              <span className="text-sm font-bold text-slate-900">{entry.playerName}</span>
                            )}
                            <span
                              className={`text-[11px] font-semibold ${
                                entry.category === 'lenda'
                                  ? 'text-amber-700'
                                  : entry.category === 'origem_modesta'
                                    ? 'text-emerald-700'
                                    : 'text-sky-700'
                              }`}
                            >
                              ·{' '}
                              {entry.category === 'lenda'
                                ? 'Lenda Mundial'
                                : entry.category === 'origem_modesta'
                                  ? 'Origem Modesta'
                                  : 'Ídolo de Clube'}
                            </span>
                            {entry.retiredSeason && (
                              <span className="text-[11px] font-mono text-slate-500">
                                · Aposentado T{entry.retiredSeason}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-700 leading-relaxed">{entry.summary}</p>
                          <div className="text-[11px] text-slate-500">
                            Origem: {entry.originCity} ({ORIGIN_TIER_LABELS[entry.originTier]}) · Formadores:{' '}
                            {entry.formativeClubNames.join(', ') || entry.primaryClubName}
                          </div>
                        </div>
                        <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center gap-2 sm:gap-1 font-mono tabular-nums text-xs shrink-0 pt-1 sm:pt-0 border-t sm:border-t-0 border-[#EDF2EF]">
                          <span className="text-slate-900 font-bold">
                            {entry.totalMatches}J · {entry.totalGoals}G · {entry.totalAssists}A
                          </span>
                          <span className="text-amber-700 font-semibold">
                            {entry.titlesWon} título(s)
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : memorySubTab === 'transfers' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
                <div className="px-3.5 sm:px-4 py-3 border-b border-[#E2E8E5] text-xs font-bold text-slate-900">
                  Recordes Globais de Transferências
                </div>
                {ecosystem.history.transferRecords.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500">Nenhuma grande transferência registrada ainda.</div>
                ) : (
                  <div className="divide-y divide-[#EDF2EF]">
                    {ecosystem.history.transferRecords.slice(0, 15).map((tr, idx) => (
                      <div key={tr.id} className="px-3.5 sm:px-4 py-3 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">
                            #{idx + 1} {tr.playerName}{' '}
                            <span className="text-slate-500 font-normal">
                              ({tr.position} · {tr.playerAge}a · T{tr.season})
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {tr.fromClubName} → {tr.toClubName}
                            {tr.solidarityTotal > 0 && (
                              <span className="text-emerald-700 ml-1">
                                · {formatMoney(tr.solidarityTotal)} form.
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="font-mono font-bold text-amber-700 tabular-nums shrink-0">
                          {formatMoney(tr.fee)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
                <div className="px-3.5 sm:px-4 py-3 border-b border-[#E2E8E5] text-xs font-bold text-slate-900">
                  Maiores Vendas de Jogadores Formados
                </div>
                {ecosystem.history.topAcademySales.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500">Nenhuma venda de atleta formado registrada ainda.</div>
                ) : (
                  <div className="divide-y divide-[#EDF2EF]">
                    {ecosystem.history.topAcademySales.slice(0, 15).map((tr, idx) => (
                      <div key={tr.id} className="px-3.5 sm:px-4 py-3 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">
                            #{idx + 1} {tr.playerName}{' '}
                            <span className="text-slate-500 font-normal">(T{tr.season})</span>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {tr.fromClubName} → {tr.toClubName}
                            {tr.formativeClubNames.length > 0 && ` · Base: ${tr.formativeClubNames[0]}`}
                          </div>
                        </div>
                        <span className="font-mono font-bold text-emerald-700 tabular-nums shrink-0">
                          {formatMoney(tr.fee)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : memorySubTab === 'formers' ? (
            <div className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
              <div className="px-3.5 sm:px-5 py-3.5 border-b border-[#E2E8E5] flex items-center justify-between">
                <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                  <GraduationCap className="w-4 h-4 text-emerald-700 shrink-0" />
                  Ranking de Clubes Formadores
                </h2>
              </div>

              {/* Mobile card list */}
              <div className="sm:hidden divide-y divide-[#EDF2EF]">
                {Object.values(ecosystem.clubFormationStats)
                  .sort(
                    (a, b) =>
                      b.formativeReputation - a.formativeReputation ||
                      b.totalAcademySalesRevenue +
                        b.totalSolidarityEarned -
                        (a.totalAcademySalesRevenue + a.totalSolidarityEarned),
                  )
                  .slice(0, 25)
                  .map((st, idx) => {
                    const c = clubs[st.clubId];
                    if (!c) return null;
                    const totalEarned =
                      st.totalAcademySalesRevenue +
                      st.totalSolidarityEarned +
                      st.totalTrainingCompEarned;
                    return (
                      <div
                        key={st.clubId}
                        className={`px-3.5 py-3 flex items-center justify-between gap-2.5 ${
                          c.id === userClubId ? 'bg-[#E9F7F0]' : ''
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            <span className="font-mono text-slate-500 mr-1.5">#{idx + 1}</span>
                            {c.name}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                            Prom. {st.graduatesPromoted} · Vend. {st.graduatesSold} ·{' '}
                            <span className="text-amber-700 font-semibold">{formatMoney(totalEarned)}</span>
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <div className="text-xs font-bold text-emerald-700">{st.formativeReputation}/100</div>
                          <div className="text-[10px] text-slate-500 font-sans">reputação</div>
                        </div>
                      </div>
                    );
                  })}
              </div>

              {/* Desktop table */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-xs text-left font-mono tabular-nums">
                  <thead className="bg-[#F4F7F5] text-slate-500 border-b border-[#E2E8E5] font-sans">
                    <tr>
                      <th className="py-2.5 px-4">#</th>
                      <th className="py-2.5 px-3">Clube</th>
                      <th className="py-2.5 px-3 text-right">Rep. Formadora</th>
                      <th className="py-2.5 px-3 text-right">Promovidos</th>
                      <th className="py-2.5 px-3 text-right">Vendidos</th>
                      <th className="py-2.5 px-4 text-right">Receita Base + Sol.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDF2EF]">
                    {Object.values(ecosystem.clubFormationStats)
                      .sort(
                        (a, b) =>
                          b.formativeReputation - a.formativeReputation ||
                          b.totalAcademySalesRevenue +
                            b.totalSolidarityEarned -
                            (a.totalAcademySalesRevenue + a.totalSolidarityEarned),
                      )
                      .slice(0, 25)
                      .map((st, idx) => {
                        const c = clubs[st.clubId];
                        if (!c) return null;
                        const totalEarned =
                          st.totalAcademySalesRevenue +
                          st.totalSolidarityEarned +
                          st.totalTrainingCompEarned;
                        return (
                          <tr
                            key={st.clubId}
                            className={c.id === userClubId ? 'bg-[#E9F7F0]' : 'hover:bg-[#F8FAF9]'}
                          >
                            <td className="py-2 px-4 text-slate-500">{idx + 1}</td>
                            <td className="py-2 px-3 font-sans font-semibold text-slate-900">
                              {c.name}
                            </td>
                            <td className="py-2 px-3 text-right font-bold text-emerald-700">
                              {st.formativeReputation}/100
                            </td>
                            <td className="py-2 px-3 text-right">{st.graduatesPromoted}</td>
                            <td className="py-2 px-3 text-right">{st.graduatesSold}</td>
                            <td className="py-2 px-4 text-right font-bold text-amber-700">
                              {formatMoney(totalEarned)}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : memorySubTab === 'highlights' ? (
            <div className="bg-white border border-[#E2E8E5] rounded-xl p-3.5 sm:p-4 space-y-2.5">
              {ecosystem.history.notableHighlights.length === 0 ? (
                <div className="text-xs text-slate-500">
                  Marcos marcantes (grandes revelações, origens pequenas e promessas estagnadas) surgem ao longo das temporadas.
                </div>
              ) : (
                ecosystem.history.notableHighlights.slice(0, 30).map((hl) => {
                  const pObj = hl.playerId ? players[hl.playerId] : undefined;
                  return (
                    <div
                      key={hl.id}
                      className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 flex flex-wrap items-start justify-between gap-2 text-xs"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span
                            className={`text-[11px] font-semibold ${
                              hl.kind === 'grande_fracasso'
                                ? 'text-rose-700'
                                : hl.kind === 'origem_pequena'
                                  ? 'text-emerald-700'
                                  : 'text-sky-700'
                            }`}
                          >
                            {hl.kind === 'grande_fracasso'
                              ? 'Promessa Frustrada'
                              : hl.kind === 'origem_pequena'
                                ? 'Raiz Pequena'
                                : 'Grande Revelação'}
                          </span>
                          <span className="font-mono text-slate-500">· T{hl.season}</span>
                        </div>
                        {pObj ? (
                          <button
                            type="button"
                            onClick={() => onInspectPlayer(pObj)}
                            className="font-bold text-slate-900 hover:text-emerald-700 cursor-pointer text-left block"
                          >
                            {hl.headline}
                          </button>
                        ) : (
                          <div className="font-bold text-slate-900">{hl.headline}</div>
                        )}
                        <p className="text-slate-700 leading-relaxed">{hl.detail}</p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
              <div className="px-3.5 sm:px-5 py-3.5 border-b border-[#E2E8E5] flex items-center justify-between">
                <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                  <Globe2 className="w-4 h-4 text-sky-700 shrink-0" />
                  Cidades & Polos Formadores
                </h2>
              </div>

              {/* Mobile card list */}
              <div className="sm:hidden divide-y divide-[#EDF2EF]">
                {Object.values(ecosystem.regionalMemory)
                  .sort(
                    (a, b) =>
                      b.reputationScore - a.reputationScore ||
                      b.revealedProCount - a.revealedProCount,
                  )
                  .slice(0, 30)
                  .map((reg) => (
                    <div key={reg.key} className="px-3.5 py-3 flex items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {reg.cityName}{' '}
                          <span className="text-[11px] font-normal text-slate-500">({reg.country})</span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                          {reg.region} ·{' '}
                          <span className="font-mono tabular-nums">
                            {reg.revealedProCount} pros ({reg.topTierProCount} elite)
                          </span>
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div className="text-xs font-bold text-emerald-700">{reg.reputationScore}/100</div>
                        <div className="text-[10px] text-amber-700 font-semibold">
                          {formatMoney(reg.totalSolidarityGenerated)}
                        </div>
                      </div>
                    </div>
                  ))}
              </div>

              {/* Desktop table */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-xs text-left font-mono tabular-nums">
                  <thead className="bg-[#F4F7F5] text-slate-500 border-b border-[#E2E8E5] font-sans">
                    <tr>
                      <th className="py-2.5 px-4">Cidade / País</th>
                      <th className="py-2.5 px-3">Região</th>
                      <th className="py-2.5 px-3 text-right">Prestígio</th>
                      <th className="py-2.5 px-3 text-right">Pros Revelados</th>
                      <th className="py-2.5 px-3 text-right">Nível Elite</th>
                      <th className="py-2.5 px-4 text-right">Solidariedade Gerada</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDF2EF]">
                    {Object.values(ecosystem.regionalMemory)
                      .sort(
                        (a, b) =>
                          b.reputationScore - a.reputationScore ||
                          b.revealedProCount - a.revealedProCount,
                      )
                      .slice(0, 30)
                      .map((reg) => (
                        <tr key={reg.key} className="hover:bg-[#F8FAF9]">
                          <td className="py-2 px-4 font-sans font-semibold text-slate-900">
                            {reg.cityName}{' '}
                            <span className="text-[10px] font-normal text-slate-500">({reg.country})</span>
                          </td>
                          <td className="py-2 px-3 font-sans text-slate-700">{reg.region}</td>
                          <td className="py-2 px-3 text-right font-bold text-emerald-700">
                            {reg.reputationScore}/100
                          </td>
                          <td className="py-2 px-3 text-right">{reg.revealedProCount}</td>
                          <td className="py-2 px-3 text-right text-sky-700">{reg.topTierProCount}</td>
                          <td className="py-2 px-4 text-right font-bold text-amber-700">
                            {formatMoney(reg.totalSolidarityGenerated)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Detailed Player Season Stats */}
      <div className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
        <div className="px-3.5 sm:px-5 py-3.5 sm:py-4 border-b border-[#E2E8E5] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-emerald-700 shrink-0" />
            Estatísticas Individuais da Temporada
          </h2>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 bg-[#F4F7F5] rounded-lg border border-[#E2E8E5]">
              {(
                [
                  { id: 'squad', label: 'Meu Elenco', mobileLabel: 'Elenco' },
                  { id: 'league', label: 'Líderes da Liga', mobileLabel: 'Liga' },
                  { id: 'world', label: 'Ranking Mundial', mobileLabel: 'Mundial' },
                ] as const
              ).map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => setScope(sc.id)}
                  className={`min-h-[38px] sm:min-h-[32px] px-2.5 sm:px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                    scope === sc.id
                      ? 'bg-[#0F764A] text-white shadow-xs'
                      : 'text-slate-700 hover:bg-white/80'
                  }`}
                >
                  <span className="sm:hidden">{sc.mobileLabel}</span>
                  <span className="hidden sm:inline">{sc.label}</span>
                </button>
              ))}
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              aria-label="Ordenar estatísticas por"
              className="w-full sm:w-auto min-h-[42px] sm:min-h-[34px] bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3 py-1.5 text-xs font-medium text-slate-900"
            >
              <option value="goals">Ordenar: Gols</option>
              <option value="assists">Ordenar: Assistências</option>
              <option value="xg">Ordenar: xG (Gols Esperados)</option>
              <option value="rating">Ordenar: Nota Média</option>
              <option value="passes">Ordenar: % Passes Certos</option>
              <option value="tackles">Ordenar: Desarmes</option>
              <option value="minutes">Ordenar: Minutos Jogados</option>
            </select>
          </div>
        </div>

        {/* Mobile tap-friendly leaderboard */}
        <div className="md:hidden divide-y divide-[#EDF2EF]">
          {playerStatsList.map((p, idx) => {
            const s = p.seasonStats;
            const club = p.clubId ? clubs[p.clubId] : null;
            const avg = s.ratingCount > 0 ? (s.ratingSum / s.ratingCount).toFixed(2) : '—';
            const highlight = getHighlightedPlayerMetric(p);

            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onInspectPlayer(p)}
                className="w-full px-3.5 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAF9] active:bg-[#EDF2EF] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-mono tabular-nums text-[11px] font-bold text-slate-400 w-5 shrink-0">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-bold text-slate-900 truncate">{p.name}</span>
                      <span className="text-[10px] font-mono text-slate-500 shrink-0">
                        {p.position}
                        {club?.shortName ? ` · ${club.shortName}` : ''}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                      {s.matches}J · {s.goals}G · {s.assists}A · Nota {avg}
                    </div>
                  </div>
                </div>

                <div className="text-right shrink-0 font-mono tabular-nums">
                  <div className={`text-sm font-bold leading-tight ${highlight.tone}`}>
                    {highlight.value}
                  </div>
                  <div className="text-[10px] font-sans text-slate-500">{highlight.label}</div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Desktop full statistical table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F4F7F5] text-slate-500 border-b border-[#E2E8E5]">
              <tr>
                <th className="py-2.5 px-4 font-semibold">Jogador</th>
                <th className="py-2.5 px-2.5 font-semibold">Pos</th>
                <th className="py-2.5 px-2.5 font-semibold">Clube</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">PJ</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">MIN</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">GOL</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">AST</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">xG</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">xA</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">%PAS</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">DES</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">DEF</th>
                <th className="py-2.5 px-4 font-semibold text-right">NOTA</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDF2EF] font-mono tabular-nums">
              {playerStatsList.map((p) => {
                const s = p.seasonStats;
                const club = p.clubId ? clubs[p.clubId] : null;
                const passPct =
                  s.passesAttempted > 0
                    ? `${Math.round((s.passesCompleted / s.passesAttempted) * 100)}%`
                    : '—';
                const avg =
                  s.ratingCount > 0 ? (s.ratingSum / s.ratingCount).toFixed(2) : '—';

                return (
                  <tr key={p.id} className="hover:bg-[#F8FAF9]">
                    <td className="py-2.5 px-4 font-sans">
                      <button
                        type="button"
                        onClick={() => onInspectPlayer(p)}
                        className="font-semibold text-slate-900 hover:text-emerald-700 cursor-pointer text-left"
                      >
                        {p.name}
                      </button>
                    </td>
                    <td className="py-2.5 px-2.5 text-slate-500">{p.position}</td>
                    <td className="py-2.5 px-2.5 font-sans text-slate-700">
                      {club?.shortName || '—'}
                    </td>
                    <td className="py-2.5 px-2.5 text-right">{s.matches}</td>
                    <td className="py-2.5 px-2.5 text-right text-slate-500">{s.minutes}</td>
                    <td className="py-2.5 px-2.5 text-right font-bold text-emerald-700">{s.goals}</td>
                    <td className="py-2.5 px-2.5 text-right font-bold text-sky-700">{s.assists}</td>
                    <td className="py-2.5 px-2.5 text-right">{s.xg.toFixed(1)}</td>
                    <td className="py-2.5 px-2.5 text-right">{s.xa.toFixed(1)}</td>
                    <td className="py-2.5 px-2.5 text-right">{passPct}</td>
                    <td className="py-2.5 px-2.5 text-right">{s.tackles}</td>
                    <td className="py-2.5 px-2.5 text-right">{s.saves}</td>
                    <td className="py-2.5 px-4 text-right font-bold text-amber-700">{avg}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
