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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Ligas, Copas & Memória Histórica (Temporada {season})
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Pirâmide brasileira completa, competições internacionais, estatísticas individuais e memória histórica dos clubes e regiões.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSection('leagues')}
            className={`px-4 py-2 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
              section === 'leagues'
                ? 'bg-[#0F764A] border-emerald-500 text-white'
                : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#EDF2EF]'
            }`}
          >
            Tabelas das Ligas ({leagues.length})
          </button>
          <button
            type="button"
            onClick={() => setSection('cups')}
            className={`px-4 py-2 rounded-lg text-xs font-bold border cursor-pointer transition-colors flex items-center gap-1.5 ${
              section === 'cups'
                ? 'bg-amber-600 border-amber-500 text-white'
                : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#EDF2EF]'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" />
            Copas & Mata-Mata ({cups.length})
          </button>
          <button
            type="button"
            onClick={() => setSection('memory')}
            className={`px-4 py-2 rounded-lg text-xs font-bold border cursor-pointer transition-colors flex items-center gap-1.5 ${
              section === 'memory'
                ? 'bg-sky-600 border-sky-500 text-white'
                : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#EDF2EF]'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Memória & História
          </button>
        </div>
      </div>

      {section === 'leagues' ? (
        <>
          <div className="flex flex-wrap gap-1.5">
            {leagues.map((lg) => (
              <button
                key={lg.id}
                type="button"
                onClick={() => setSelectedLeagueId(lg.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer whitespace-nowrap ${
                  selectedLeagueId === lg.id
                    ? 'bg-[#0F764A] border-emerald-500 text-white'
                    : lg.country === 'Brasil'
                      ? 'bg-[#E9F7F0] border-emerald-200 text-emerald-700 hover:bg-[#D9F0E4]'
                      : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#EDF2EF]'
                }`}
              >
                {lg.name}
              </button>
            ))}
          </div>

          {/* Standings Table */}
          <div className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E2E8E5] flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <Award className="w-4 h-4 text-emerald-700" />
                Classificação — {selectedLeague?.name}
              </h2>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                {selectedLeague?.id === 'br_a' && (
                  <>
                    <span className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" /> G-4 Libertadores
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-sky-500" /> 5º-8º Sul-Americana
                    </span>
                  </>
                )}
                {selectedLeague?.promotionSpots && (
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" /> G-{selectedLeague.promotionSpots} Acesso
                  </span>
                )}
                {selectedLeague?.relegationSpots && (
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-rose-500" /> Z-{selectedLeague.relegationSpots} Rebaixamento
                  </span>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F4F7F5] text-slate-500 border-b border-[#E2E8E5]">
                  <tr>
                    <th className="py-2.5 px-3 sm:px-4 font-semibold w-10">#</th>
                    <th className="py-2.5 px-2.5 sm:px-3 font-semibold">Clube</th>
                    <th className="py-2.5 px-2 font-semibold text-right">J</th>
                    <th className="hidden md:table-cell py-2.5 px-2.5 font-semibold text-right">V</th>
                    <th className="hidden md:table-cell py-2.5 px-2.5 font-semibold text-right">E</th>
                    <th className="hidden md:table-cell py-2.5 px-2.5 font-semibold text-right">D</th>
                    <th className="hidden md:table-cell py-2.5 px-2.5 font-semibold text-right">GP</th>
                    <th className="hidden md:table-cell py-2.5 px-2.5 font-semibold text-right">GC</th>
                    <th className="py-2.5 px-2 font-semibold text-right">SG</th>
                    <th className="py-2.5 px-3 font-semibold text-right">PTS</th>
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
                        <td className="py-2.5 px-3 sm:px-4 font-bold">
                          <span
                            className={`inline-flex items-center justify-center w-6 h-6 rounded-md border text-[11px] ${rankBadgeTone}`}
                          >
                            {rank}
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5 sm:px-3 font-sans">
                          <div className="flex items-center gap-2 min-w-0">
                            <ClubCrest
                              shortName={club.shortName}
                              primaryColor={club.primaryColor}
                              secondaryColor={club.secondaryColor}
                              size={24}
                            />
                            <div className="min-w-0 truncate">
                              <span className={`font-semibold truncate ${isUser ? 'text-[#0F764A]' : 'text-slate-900'}`}>
                                {club.name}
                              </span>
                              {club.stateCode && (
                                <span className="hidden sm:inline ml-1.5 text-[11px] text-slate-500 font-mono">
                                  {club.stateCode}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right">{row.played}</td>
                        <td className="hidden md:table-cell py-2.5 px-2.5 text-right">{row.won}</td>
                        <td className="hidden md:table-cell py-2.5 px-2.5 text-right">{row.drawn}</td>
                        <td className="hidden md:table-cell py-2.5 px-2.5 text-right">{row.lost}</td>
                        <td className="hidden md:table-cell py-2.5 px-2.5 text-right">{row.goalsFor}</td>
                        <td className="hidden md:table-cell py-2.5 px-2.5 text-right">{row.goalsAgainst}</td>
                        <td className="py-2.5 px-2 text-right">{gd >= 0 ? `+${gd}` : gd}</td>
                        <td className="py-2.5 px-3 text-right font-bold text-slate-900">{row.points}</td>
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
          <div className="flex flex-wrap gap-1.5">
            {cups.map((cup) => (
              <button
                key={cup.id}
                type="button"
                onClick={() => setSelectedCupId(cup.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer whitespace-nowrap ${
                  selectedCup?.id === cup.id
                    ? 'bg-amber-600 border-amber-500 text-white'
                    : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#EDF2EF]'
                }`}
              >
                {cup.shortName}
                {cup.championClubId ? ' ✓' : ''}
              </button>
            ))}
          </div>

          {selectedCup && (
            <div className="bg-white border border-[#E2E8E5] rounded-xl p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8E5] pb-4">
                <div>
                  <div className="text-[11px] uppercase tracking-wider font-bold text-amber-700">
                    {selectedCup.category === 'continental'
                      ? 'Torneio Continental · CONMEBOL'
                      : selectedCup.category === 'nacional'
                        ? 'Copa Nacional · CBF'
                        : 'Campeonato Estadual / Regional'}
                  </div>
                  <h2 className="font-display text-xl font-bold text-slate-900 mt-0.5">
                    {selectedCup.name} — Temporada {season}
                  </h2>
                </div>

                <div className="text-right text-xs font-mono tabular-nums space-y-0.5">
                  <div className="text-slate-500 font-sans">
                    Prêmio por vitória: <span className="text-emerald-700 font-mono font-bold">{formatMoney(selectedCup.prizePerWin)}</span>
                  </div>
                  <div className="text-slate-500 font-sans">
                    Prêmio do Campeão: <span className="text-amber-700 font-mono font-bold">{formatMoney(selectedCup.prizeChampion)}</span>
                  </div>
                </div>
              </div>

              {selectedCup.championClubId && clubs[selectedCup.championClubId] && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-center gap-3">
                  <Trophy className="w-6 h-6 text-amber-700 shrink-0" />
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-amber-700 font-bold">
                      Campeão da Temporada {season}
                    </div>
                    <div className="font-display text-lg font-extrabold text-slate-900">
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
                                involvesUser ? 'border-emerald-200' : 'border-[#E2E8E5]'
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
                                <span className="font-mono font-bold text-slate-900 tabular-nums">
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
                                <span className="font-mono font-bold text-slate-900 tabular-nums">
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
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'hof', label: 'Hall da Fama' },
                { id: 'transfers', label: 'Transferências & Base' },
                { id: 'formers', label: 'Clubes Formadores' },
                { id: 'highlights', label: 'Revelações & Marcos' },
                { id: 'regions', label: 'Geografia do Futebol' },
              ] as const
            ).map((sub) => (
              <button
                key={sub.id}
                type="button"
                onClick={() => setMemorySubTab(sub.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer whitespace-nowrap ${
                  memorySubTab === sub.id
                    ? 'bg-sky-600 border-sky-500 text-white'
                    : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#EDF2EF]'
                }`}
              >
                {sub.label}
              </button>
            ))}
          </div>

          {!ecosystem ? (
            <div className="bg-white border border-[#E2E8E5] rounded-xl p-5 text-xs text-slate-500">
              Os registros históricos serão acumulados automaticamente conforme as temporadas avançarem.
            </div>
          ) : memorySubTab === 'hof' ? (
            <div className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E2E8E5] flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                  <Award className="w-4 h-4 text-amber-700" />
                  Jogadores Históricos & Ídolos Aposentados ({ecosystem.history.hallOfFame.length})
                </h2>
                <span className="text-[11px] text-slate-500">
                  Lendas, ídolos e estrelas saídas de projetos pequenos
                </span>
              </div>
              {ecosystem.history.hallOfFame.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">
                  Ainda não há veteranos históricos aposentados nesta linha do tempo. Avance as temporadas para eternizar lendas e ídolos do mundo todo.
                </div>
              ) : (
                <div className="divide-y divide-[#EDF2EF]">
                  {ecosystem.history.hallOfFame.slice(0, 30).map((entry) => {
                    const pObj = players[entry.playerId];
                    return (
                      <div
                        key={entry.playerId}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/[0.02]"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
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
                              className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
                                entry.category === 'lenda'
                                  ? 'bg-amber-50 text-amber-700'
                                  : entry.category === 'origem_modesta'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-sky-50 text-sky-700'
                              }`}
                            >
                              {entry.category === 'lenda'
                                ? 'Lenda Mundial'
                                : entry.category === 'origem_modesta'
                                  ? 'Origem Modesta'
                                  : 'Ídolo de Clube'}
                            </span>
                            {entry.retiredSeason && (
                              <span className="text-[11px] font-mono text-slate-500">
                                Aposentado T{entry.retiredSeason}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-700">{entry.summary}</p>
                          <div className="text-[11px] text-slate-500">
                            Origem: {entry.originCity} ({ORIGIN_TIER_LABELS[entry.originTier]}) · Formadores:{' '}
                            {entry.formativeClubNames.join(', ') || entry.primaryClubName}
                          </div>
                        </div>
                        <div className="flex sm:flex-col items-center sm:items-end gap-3 sm:gap-1 font-mono tabular-nums text-xs shrink-0">
                          <span className="text-slate-900 font-bold">
                            {entry.totalMatches}J · {entry.totalGoals}G · {entry.totalAssists}A
                          </span>
                          <span className="text-amber-700">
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
                <div className="px-4 py-3 border-b border-[#E2E8E5] text-xs font-bold text-slate-900">
                  Recordes Globais de Transferências
                </div>
                {ecosystem.history.transferRecords.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500">Nenhuma grande transferência registrada ainda.</div>
                ) : (
                  <div className="divide-y divide-[#EDF2EF]">
                    {ecosystem.history.transferRecords.slice(0, 15).map((tr, idx) => (
                      <div key={tr.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <div className="font-semibold text-slate-900">
                            #{idx + 1} {tr.playerName}{' '}
                            <span className="text-slate-500 font-normal">({tr.position} · {tr.playerAge}a · T{tr.season})</span>
                          </div>
                          <div className="text-[11px] text-slate-500">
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
                <div className="px-4 py-3 border-b border-[#E2E8E5] text-xs font-bold text-slate-900">
                  Maiores Vendas de Jogadores Formados
                </div>
                {ecosystem.history.topAcademySales.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500">Nenhuma venda de atleta formado registrada ainda.</div>
                ) : (
                  <div className="divide-y divide-[#EDF2EF]">
                    {ecosystem.history.topAcademySales.slice(0, 15).map((tr, idx) => (
                      <div key={tr.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <div className="font-semibold text-slate-900">
                            #{idx + 1} {tr.playerName}{' '}
                            <span className="text-slate-500 font-normal">(T{tr.season})</span>
                          </div>
                          <div className="text-[11px] text-slate-500">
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
              <div className="px-5 py-3.5 border-b border-[#E2E8E5] flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                  <GraduationCap className="w-4 h-4 text-emerald-700" />
                  Ranking de Clubes Formadores
                </h2>
              </div>
              <div className="overflow-x-auto">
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
                          <tr key={st.clubId} className={c.id === userClubId ? 'bg-[#E9F7F0]' : 'hover:bg-white/[0.02]'}>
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
            <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 space-y-2.5">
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
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
                              hl.kind === 'grande_fracasso'
                                ? 'bg-rose-50 text-rose-700'
                                : hl.kind === 'origem_pequena'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-sky-50 text-sky-700'
                            }`}
                          >
                            {hl.kind === 'grande_fracasso'
                              ? 'Promessa Frustrada'
                              : hl.kind === 'origem_pequena'
                                ? 'Raiz Pequena'
                                : 'Grande Revelação'}
                          </span>
                          <span className="font-mono text-slate-500">T{hl.season}</span>
                          {pObj ? (
                            <button
                              type="button"
                              onClick={() => onInspectPlayer(pObj)}
                              className="font-bold text-slate-900 hover:text-emerald-700 cursor-pointer text-left"
                            >
                              {hl.headline}
                            </button>
                          ) : (
                            <span className="font-bold text-slate-900">{hl.headline}</span>
                          )}
                        </div>
                        <p className="text-slate-700">{hl.detail}</p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E2E8E5] flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                  <Globe2 className="w-4 h-4 text-sky-700" />
                  Cidades & Polos Formadores em Destaque
                </h2>
              </div>
              <div className="overflow-x-auto">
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
                        <tr key={reg.key} className="hover:bg-white/[0.02]">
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
        <div className="px-5 py-4 border-b border-[#E2E8E5] flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-emerald-700" />
            Estatísticas Individuais da Temporada
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'squad', label: 'Meu Elenco' },
                { id: 'league', label: 'Líderes da Liga' },
                { id: 'world', label: 'Ranking Mundial' },
              ] as const
            ).map((sc) => (
              <button
                key={sc.id}
                type="button"
                onClick={() => setScope(sc.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  scope === sc.id
                    ? 'bg-[#0F764A] text-white'
                    : 'bg-[#F4F7F5] text-slate-700 hover:bg-[#EDF2EF]'
                }`}
              >
                {sc.label}
              </button>
            ))}

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              aria-label="Ordenar estatísticas por"
              className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3 py-1.5 text-xs text-slate-900"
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

        <div className="overflow-x-auto">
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
