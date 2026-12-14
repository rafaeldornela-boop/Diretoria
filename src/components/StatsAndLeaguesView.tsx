import React, { useMemo, useState } from 'react';
import { Club, CupTournament, Fixture, League, LeagueStanding, Player } from '../types/game';
import { sortLeagueStandings } from '../engine/seasonEngine';
import { isSeniorSquadPlayer } from '../engine/worldPopulationEngine';
import { ClubCrest } from './ClubCrest';
import { formatMoney } from '../utils/format';
import { Award, BarChart3, Trophy } from 'lucide-react';

interface StatsAndLeaguesViewProps {
  season: number;
  leagues: League[];
  cups: CupTournament[];
  fixtures: Fixture[];
  clubs: Record<string, Club>;
  players: Record<string, Player>;
  standings: Record<string, Record<string, LeagueStanding>>;
  userClubId: string;
  onInspectPlayer: (player: Player) => void;
}

type SortKey = 'goals' | 'assists' | 'xg' | 'rating' | 'passes' | 'tackles' | 'minutes';

export const StatsAndLeaguesView: React.FC<StatsAndLeaguesViewProps> = ({
  season,
  leagues,
  cups,
  fixtures,
  clubs,
  players,
  standings,
  userClubId,
  onInspectPlayer,
}) => {
  const userClub = clubs[userClubId];
  const [section, setSection] = useState<'leagues' | 'cups'>('leagues');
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
          <h1 className="font-display text-2xl font-bold text-white">
            Ligas, Copas do Brasil & Estatísticas (Temporada {season})
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Pirâmide brasileira completa (Série A, B, C e D com acesso e rebaixamento), Estaduais, Copa do Brasil, Libertadores e Ligas Europeias.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSection('leagues')}
            className={`px-4 py-2 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
              section === 'leagues'
                ? 'bg-emerald-600 border-emerald-500 text-white'
                : 'bg-[#121A22] border-white/10 text-slate-300 hover:bg-[#19232E]'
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
                : 'bg-[#121A22] border-white/10 text-slate-300 hover:bg-[#19232E]'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" />
            Copas & Mata-Mata ({cups.length})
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
                    ? 'bg-emerald-600 border-emerald-500 text-white'
                    : lg.country === 'Brasil'
                      ? 'bg-[#13202B] border-emerald-500/25 text-emerald-200 hover:bg-[#192A38]'
                      : 'bg-[#121A22] border-white/10 text-slate-300 hover:bg-[#19232E]'
                }`}
              >
                {lg.name}
              </button>
            ))}
          </div>

          {/* Standings Table */}
          <div className="bg-[#121A22] border border-white/10 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-white flex items-center gap-2">
                <Award className="w-4 h-4 text-emerald-400" />
                Classificação — {selectedLeague?.name}
              </h2>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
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
                <thead className="bg-[#0B1117] text-slate-400 border-b border-white/10">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold w-12">#</th>
                    <th className="py-2.5 px-3 font-semibold">Clube</th>
                    <th className="py-2.5 px-2.5 font-semibold text-right">J</th>
                    <th className="py-2.5 px-2.5 font-semibold text-right">V</th>
                    <th className="py-2.5 px-2.5 font-semibold text-right">E</th>
                    <th className="py-2.5 px-2.5 font-semibold text-right">D</th>
                    <th className="py-2.5 px-2.5 font-semibold text-right">GP</th>
                    <th className="py-2.5 px-2.5 font-semibold text-right">GC</th>
                    <th className="py-2.5 px-2.5 font-semibold text-right">SG</th>
                    <th className="py-2.5 px-3 font-semibold text-right">PTS</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Forma</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/6 font-mono tabular-nums">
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

                    const zoneBorder = isPromo
                      ? 'border-l-4 border-l-emerald-500'
                      : isSula
                        ? 'border-l-4 border-l-sky-500'
                        : isRel
                          ? 'border-l-4 border-l-rose-500'
                          : 'border-l-4 border-l-transparent';

                    return (
                      <tr
                        key={row.clubId}
                        className={`${zoneBorder} ${isUser ? 'bg-emerald-950/35' : 'hover:bg-white/[0.03]'}`}
                      >
                        <td className="py-2.5 px-4 font-bold text-slate-300">{rank}</td>
                        <td className="py-2.5 px-3 font-sans">
                          <div className="flex items-center gap-2.5">
                            <ClubCrest
                              shortName={club.shortName}
                              primaryColor={club.primaryColor}
                              secondaryColor={club.secondaryColor}
                              size={24}
                            />
                            <div>
                              <span className={`font-semibold whitespace-nowrap ${isUser ? 'text-emerald-300' : 'text-white'}`}>
                                {club.name}
                              </span>
                              {club.stateCode && (
                                <span className="ml-1.5 text-[10px] text-slate-500 font-mono">
                                  {club.stateCode}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 text-right">{row.played}</td>
                        <td className="py-2.5 px-2.5 text-right">{row.won}</td>
                        <td className="py-2.5 px-2.5 text-right">{row.drawn}</td>
                        <td className="py-2.5 px-2.5 text-right">{row.lost}</td>
                        <td className="py-2.5 px-2.5 text-right">{row.goalsFor}</td>
                        <td className="py-2.5 px-2.5 text-right">{row.goalsAgainst}</td>
                        <td className="py-2.5 px-2.5 text-right">{gd >= 0 ? `+${gd}` : gd}</td>
                        <td className="py-2.5 px-3 text-right font-bold text-white">{row.points}</td>
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex gap-1">
                            {row.form.map((f, fi) => (
                              <span
                                key={fi}
                                className={`w-4 h-4 rounded text-[10px] font-bold inline-flex items-center justify-center ${
                                  f === 'V'
                                    ? 'bg-emerald-600 text-white'
                                    : f === 'E'
                                      ? 'bg-slate-600 text-white'
                                      : 'bg-red-600 text-white'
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
      ) : (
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
                    : 'bg-[#121A22] border-white/10 text-slate-300 hover:bg-[#19232E]'
                }`}
              >
                {cup.shortName}
                {cup.championClubId ? ' ✓' : ''}
              </button>
            ))}
          </div>

          {selectedCup && (
            <div className="bg-[#121A22] border border-white/10 rounded-xl p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
                <div>
                  <div className="text-[11px] uppercase tracking-wider font-bold text-amber-400">
                    {selectedCup.category === 'continental'
                      ? 'Torneio Continental · CONMEBOL'
                      : selectedCup.category === 'nacional'
                        ? 'Copa Nacional · CBF'
                        : 'Campeonato Estadual / Regional'}
                  </div>
                  <h2 className="font-display text-xl font-bold text-white mt-0.5">
                    {selectedCup.name} — Temporada {season}
                  </h2>
                </div>

                <div className="text-right text-xs font-mono tabular-nums space-y-0.5">
                  <div className="text-slate-400 font-sans">
                    Prêmio por vitória: <span className="text-emerald-400 font-mono font-bold">{formatMoney(selectedCup.prizePerWin)}</span>
                  </div>
                  <div className="text-slate-400 font-sans">
                    Prêmio do Campeão: <span className="text-amber-300 font-mono font-bold">{formatMoney(selectedCup.prizeChampion)}</span>
                  </div>
                </div>
              </div>

              {selectedCup.championClubId && clubs[selectedCup.championClubId] && (
                <div className="bg-amber-500/10 border border-amber-500/40 rounded-xl p-4 flex items-center gap-3">
                  <Trophy className="w-6 h-6 text-amber-400 shrink-0" />
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-amber-300 font-bold">
                      Campeão da Temporada {season}
                    </div>
                    <div className="font-display text-lg font-extrabold text-white">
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
                      <div className="flex items-center justify-between text-xs font-bold text-slate-300 border-b border-white/10 pb-1.5">
                        <span>{stage.stageName}</span>
                        <span className="text-[11px] text-slate-500 font-mono">Sem. {stage.calendarRound}</span>
                      </div>

                      {stageFixtures.length === 0 ? (
                        <div className="bg-[#0B1117] border border-white/6 rounded-lg p-3 text-xs text-slate-500">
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
                              className={`bg-[#0B1117] border rounded-lg p-3 space-y-1.5 text-xs ${
                                involvesUser ? 'border-emerald-500/50' : 'border-white/8'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`truncate ${
                                    fx.winnerClubId === fx.homeClubId
                                      ? 'text-emerald-300 font-bold'
                                      : 'text-slate-200'
                                  }`}
                                >
                                  {h?.name || fx.homeClubId}
                                </span>
                                <span className="font-mono font-bold text-white tabular-nums">
                                  {fx.played ? fx.homeGoals : '-'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`truncate ${
                                    fx.winnerClubId === fx.awayClubId
                                      ? 'text-emerald-300 font-bold'
                                      : 'text-slate-200'
                                  }`}
                                >
                                  {a?.name || fx.awayClubId}
                                </span>
                                <span className="font-mono font-bold text-white tabular-nums">
                                  {fx.played ? fx.awayGoals : '-'}
                                </span>
                              </div>
                              {fx.penaltiesScore && (
                                <div className="text-[10px] font-mono text-amber-300 pt-1 border-t border-white/6">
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
      )}

      {/* Detailed Player Season Stats */}
      <div className="bg-[#121A22] border border-white/10 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-bold text-white flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-emerald-400" />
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
                    ? 'bg-emerald-600 text-white'
                    : 'bg-[#0B1117] text-slate-300 hover:bg-[#19232E]'
                }`}
              >
                {sc.label}
              </button>
            ))}

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              aria-label="Ordenar estatísticas por"
              className="bg-[#0B1117] border border-white/12 rounded-lg px-3 py-1.5 text-xs text-white"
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
            <thead className="bg-[#0B1117] text-slate-400 border-b border-white/10">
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
            <tbody className="divide-y divide-white/6 font-mono tabular-nums">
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
                  <tr key={p.id} className="hover:bg-white/[0.03]">
                    <td className="py-2.5 px-4 font-sans">
                      <button
                        type="button"
                        onClick={() => onInspectPlayer(p)}
                        className="font-semibold text-white hover:text-emerald-400 cursor-pointer text-left"
                      >
                        {p.name}
                      </button>
                    </td>
                    <td className="py-2.5 px-2.5 text-slate-400">{p.position}</td>
                    <td className="py-2.5 px-2.5 font-sans text-slate-300">
                      {club?.shortName || '—'}
                    </td>
                    <td className="py-2.5 px-2.5 text-right">{s.matches}</td>
                    <td className="py-2.5 px-2.5 text-right text-slate-400">{s.minutes}</td>
                    <td className="py-2.5 px-2.5 text-right font-bold text-emerald-400">{s.goals}</td>
                    <td className="py-2.5 px-2.5 text-right font-bold text-sky-400">{s.assists}</td>
                    <td className="py-2.5 px-2.5 text-right">{s.xg.toFixed(1)}</td>
                    <td className="py-2.5 px-2.5 text-right">{s.xa.toFixed(1)}</td>
                    <td className="py-2.5 px-2.5 text-right">{passPct}</td>
                    <td className="py-2.5 px-2.5 text-right">{s.tackles}</td>
                    <td className="py-2.5 px-2.5 text-right">{s.saves}</td>
                    <td className="py-2.5 px-4 text-right font-bold text-amber-400">{avg}</td>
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
