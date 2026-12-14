import React from 'react';
import { Club, Player, SeasonAward } from '../types/game';
import { Trophy, Award, Star, ArrowRight, TrendingUp, TrendingDown } from 'lucide-react';

interface SeasonEndModalProps {
  season: number;
  award: SeasonAward;
  userClub: Club;
  userRank: number;
  squad: Player[];
  onStartNextSeason: () => void;
}

export const SeasonEndModal: React.FC<SeasonEndModalProps> = ({
  season,
  award,
  userClub,
  userRank,
  squad,
  onStartNextSeason,
}) => {
  const sortedSquad = [...squad].sort((a, b) => {
    const rA = a.seasonStats.ratingCount ? a.seasonStats.ratingSum / a.seasonStats.ratingCount : 0;
    const rB = b.seasonStats.ratingCount ? b.seasonStats.ratingSum / b.seasonStats.ratingCount : 0;
    return rB - rA;
  });

  const userPromo = award.promotions?.find((p) => p.clubId === userClub.id);
  const userReleg = award.relegations?.find((r) => r.clubId === userClub.id);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Resumo da Temporada ${season}`}
    >
      <div className="w-full max-w-5xl bg-[#121A22] border border-white/15 rounded-xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-5 border-b border-white/10 bg-[#0F161E] flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-emerald-400 mb-1">
              Fim da Temporada {season}
            </div>
            <h2 className="font-display text-2xl font-bold text-white">
              Relatório Oficial, Acesso/Rebaixamento & Estatísticas Finais
            </h2>
          </div>

          <div className="text-right font-mono tabular-nums">
            <div className="text-xs text-slate-400 font-sans">Posição Final do {userClub.shortName}</div>
            <div className="text-2xl font-bold text-emerald-400">{userRank}º Lugar</div>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-6">
          {/* Promotion / Relegation Highlight Banner */}
          {userPromo && (
            <div className="bg-emerald-950/60 border border-emerald-500/50 rounded-xl p-4 flex items-center gap-3">
              <TrendingUp className="w-6 h-6 text-emerald-400 shrink-0" />
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                  ACESSO HISTÓRICO CONQUISTADO!
                </div>
                <div className="text-base font-bold text-white">
                  {userClub.name} sobe da {userPromo.fromLeague} para a {userPromo.toLeague} na Temporada {season + 1}!
                </div>
              </div>
            </div>
          )}
          {userReleg && (
            <div className="bg-rose-950/60 border border-rose-500/50 rounded-xl p-4 flex items-center gap-3">
              <TrendingDown className="w-6 h-6 text-rose-400 shrink-0" />
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-rose-300">
                  REBAIXAMENTO CONFIRMADO
                </div>
                <div className="text-base font-bold text-white">
                  {userClub.name} disputará a {userReleg.toLeague} na Temporada {season + 1}. Hora de reconstruir!
                </div>
              </div>
            </div>
          )}

          {/* Season Awards Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-[#0B1117] border border-emerald-500/30 rounded-xl p-4">
              <div className="text-xs text-slate-400 mb-1 flex items-center gap-1.5">
                <Trophy className="w-3.5 h-3.5 text-emerald-400" />
                Campeão da Liga
              </div>
              <div className="font-display font-bold text-base text-white">
                {award.championName}
              </div>
            </div>

            <div className="bg-[#0B1117] border border-white/10 rounded-xl p-4">
              <div className="text-xs text-slate-400 mb-1 flex items-center gap-1.5">
                <Award className="w-3.5 h-3.5 text-amber-400" />
                Artilheiro
              </div>
              <div className="font-bold text-sm text-white">{award.topScorer.name}</div>
              <div className="text-xs font-mono text-emerald-400 tabular-nums mt-0.5">
                {award.topScorer.goals} gols ({award.topScorer.clubName})
              </div>
            </div>

            <div className="bg-[#0B1117] border border-white/10 rounded-xl p-4">
              <div className="text-xs text-slate-400 mb-1 flex items-center gap-1.5">
                <Star className="w-3.5 h-3.5 text-sky-400" />
                Craque da Temporada
              </div>
              <div className="font-bold text-sm text-white">{award.mvp.name}</div>
              <div className="text-xs font-mono text-amber-400 tabular-nums mt-0.5">
                Nota Média {award.mvp.avgRating}
              </div>
            </div>

            <div className="bg-[#0B1117] border border-white/10 rounded-xl p-4">
              <div className="text-xs text-slate-400 mb-1">Revelação Sub-22</div>
              <div className="font-bold text-sm text-white">{award.youngPlayer.name}</div>
              <div className="text-xs font-mono text-emerald-400 tabular-nums mt-0.5">
                {award.youngPlayer.age} anos · Nota {award.youngPlayer.avgRating}
              </div>
            </div>
          </div>

          {/* Cup Champions & Brazilian Pyramid Movements */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {award.cupChampions && award.cupChampions.length > 0 && (
              <div className="bg-[#0B1117] border border-white/10 rounded-xl p-4 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                  <Trophy className="w-3.5 h-3.5" />
                  Campeões das Copas (Temporada {season})
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {award.cupChampions.map((cc) => (
                    <div
                      key={cc.cupName}
                      className="flex items-center justify-between bg-[#121A22] px-3 py-2 rounded-lg border border-white/6"
                    >
                      <span className="text-slate-400">{cc.cupName}</span>
                      <span className="font-bold text-white truncate ml-2">{cc.championName}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {award.promotions && award.promotions.length > 0 && (
              <div className="bg-[#0B1117] border border-white/10 rounded-xl p-4 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5" />
                  Acessos Confirmados no Brasileirão
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  {award.promotions.map((pr) => (
                    <div
                      key={pr.clubId}
                      className={`px-2.5 py-1.5 rounded-lg border ${
                        pr.clubId === userClub.id
                          ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300 font-bold'
                          : 'bg-[#121A22] border-white/6 text-slate-200'
                      }`}
                    >
                      <div className="truncate font-semibold">{pr.clubName}</div>
                      <div className="text-[10px] text-emerald-400">
                        {pr.fromLeague} → {pr.toLeague}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Complete Squad End-of-Season Stats */}
          <div>
            <h3 className="font-display text-base font-bold text-white mb-3">
              Desempenho Completo por Jogador — {userClub.name}
            </h3>
            <div className="border border-white/10 rounded-xl overflow-hidden">
              <div className="overflow-x-auto max-h-[300px]">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#0B1117] text-slate-400 border-b border-white/10 sticky top-0">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">Atleta</th>
                      <th className="py-2.5 px-2.5 font-semibold">Pos</th>
                      <th className="py-2.5 px-2.5 font-semibold">Perfil</th>
                      <th className="py-2.5 px-2.5 font-semibold text-right">PJ</th>
                      <th className="py-2.5 px-2.5 font-semibold text-right">MIN</th>
                      <th className="py-2.5 px-2.5 font-semibold text-right">GOL</th>
                      <th className="py-2.5 px-2.5 font-semibold text-right">AST</th>
                      <th className="py-2.5 px-2.5 font-semibold text-right">xG</th>
                      <th className="py-2.5 px-2.5 font-semibold text-right">xA</th>
                      <th className="py-2.5 px-2.5 font-semibold text-right">%PAS</th>
                      <th className="py-2.5 px-2.5 font-semibold text-right">DES</th>
                      <th className="py-2.5 px-4 font-semibold text-right">NOTA</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/6 font-mono tabular-nums">
                    {sortedSquad.map((p) => {
                      const s = p.seasonStats;
                      const passPct =
                        s.passesAttempted > 0
                          ? `${Math.round((s.passesCompleted / s.passesAttempted) * 100)}%`
                          : '—';
                      const avg =
                        s.ratingCount > 0 ? (s.ratingSum / s.ratingCount).toFixed(2) : '—';
                      return (
                        <tr key={p.id} className="hover:bg-white/[0.03]">
                          <td className="py-2 px-4 font-sans font-semibold text-white">
                            {p.name}
                          </td>
                          <td className="py-2 px-2.5 text-slate-400">{p.position}</td>
                          <td className="py-2 px-2.5 font-sans text-slate-300">{p.playingProfile}</td>
                          <td className="py-2 px-2.5 text-right">{s.matches}</td>
                          <td className="py-2 px-2.5 text-right text-slate-400">{s.minutes}</td>
                          <td className="py-2 px-2.5 text-right font-bold text-emerald-400">
                            {s.goals}
                          </td>
                          <td className="py-2 px-2.5 text-right font-bold text-sky-400">
                            {s.assists}
                          </td>
                          <td className="py-2 px-2.5 text-right">{s.xg.toFixed(1)}</td>
                          <td className="py-2 px-2.5 text-right">{s.xa.toFixed(1)}</td>
                          <td className="py-2 px-2.5 text-right">{passPct}</td>
                          <td className="py-2 px-2.5 text-right">{s.tackles}</td>
                          <td className="py-2 px-4 text-right font-bold text-amber-400">{avg}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-white/10 bg-[#0F161E] flex items-center justify-between gap-4">
          <div className="text-xs text-slate-400">
            Acessos e rebaixamentos serão aplicados automaticamente ao iniciar a Temporada {season + 1}.
          </div>
          <button
            type="button"
            onClick={onStartNextSeason}
            className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            Iniciar Temporada {season + 1}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
