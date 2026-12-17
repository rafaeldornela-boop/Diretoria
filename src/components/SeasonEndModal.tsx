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
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Resumo da Temporada ${season}`}
    >
      <div className="w-full max-w-5xl bg-white border border-[#CBD5D0] rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden max-h-[94dvh] sm:max-h-[92vh] pb-safe flex flex-col">
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 sm:py-5 border-b border-[#E2E8E5] bg-[#F8FAF9] flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div>
            <div className="text-xs font-semibold text-emerald-700 mb-1">
              Fim da Temporada {season}
            </div>
            <h2 className="font-display text-2xl font-bold text-slate-900">
              Relatório Oficial, Acesso/Rebaixamento & Estatísticas Finais
            </h2>
          </div>

          <div className="text-right font-mono tabular-nums">
            <div className="text-xs text-slate-500 font-sans">Posição Final do {userClub.shortName}</div>
            <div className="text-2xl font-bold text-emerald-700">{userRank}º Lugar</div>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-6">
          {/* Promotion / Relegation Highlight Banner */}
          {userPromo && (
            <div className="bg-[#E9F7F0] border border-emerald-200 rounded-xl p-4 flex items-center gap-3">
              <TrendingUp className="w-6 h-6 text-emerald-700 shrink-0" />
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                  ACESSO HISTÓRICO CONQUISTADO!
                </div>
                <div className="text-base font-bold text-slate-900">
                  {userClub.name} sobe da {userPromo.fromLeague} para a {userPromo.toLeague} na Temporada {season + 1}!
                </div>
              </div>
            </div>
          )}
          {userReleg && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 flex items-center gap-3">
              <TrendingDown className="w-6 h-6 text-rose-700 shrink-0" />
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-rose-700">
                  REBAIXAMENTO CONFIRMADO
                </div>
                <div className="text-base font-bold text-slate-900">
                  {userClub.name} disputará a {userReleg.toLeague} na Temporada {season + 1}. Hora de reconstruir!
                </div>
              </div>
            </div>
          )}

          {/* Season Awards Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-[#F4F7F5] border border-emerald-200 rounded-xl p-4">
              <div className="text-xs text-slate-500 mb-1 flex items-center gap-1.5">
                <Trophy className="w-3.5 h-3.5 text-emerald-700" />
                Campeão da Liga
              </div>
              <div className="font-display font-bold text-base text-slate-900">
                {award.championName}
              </div>
            </div>

            <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-4">
              <div className="text-xs text-slate-500 mb-1 flex items-center gap-1.5">
                <Award className="w-3.5 h-3.5 text-amber-700" />
                Artilheiro
              </div>
              <div className="font-bold text-sm text-slate-900">{award.topScorer.name}</div>
              <div className="text-xs font-mono text-emerald-700 tabular-nums mt-0.5">
                {award.topScorer.goals} gols ({award.topScorer.clubName})
              </div>
            </div>

            <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-4">
              <div className="text-xs text-slate-500 mb-1 flex items-center gap-1.5">
                <Star className="w-3.5 h-3.5 text-sky-700" />
                Craque da Temporada
              </div>
              <div className="font-bold text-sm text-slate-900">{award.mvp.name}</div>
              <div className="text-xs font-mono text-amber-700 tabular-nums mt-0.5">
                Nota Média {award.mvp.avgRating}
              </div>
            </div>

            <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-4">
              <div className="text-xs text-slate-500 mb-1">Revelação Sub-22</div>
              <div className="font-bold text-sm text-slate-900">{award.youngPlayer.name}</div>
              <div className="text-xs font-mono text-emerald-700 tabular-nums mt-0.5">
                {award.youngPlayer.age} anos · Nota {award.youngPlayer.avgRating}
              </div>
            </div>
          </div>

          {/* Cup Champions & Brazilian Pyramid Movements */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {award.cupChampions && award.cupChampions.length > 0 && (
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-4 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-amber-700 flex items-center gap-1.5">
                  <Trophy className="w-3.5 h-3.5" />
                  Campeões das Copas (Temporada {season})
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {award.cupChampions.map((cc) => (
                    <div
                      key={cc.cupName}
                      className="flex items-center justify-between bg-white px-3 py-2 rounded-lg border border-[#E2E8E5]"
                    >
                      <span className="text-slate-500">{cc.cupName}</span>
                      <span className="font-bold text-slate-900 truncate ml-2">{cc.championName}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {award.promotions && award.promotions.length > 0 && (
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-4 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5" />
                  Acessos Confirmados no Brasileirão
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  {award.promotions.map((pr) => (
                    <div
                      key={pr.clubId}
                      className={`px-2.5 py-1.5 rounded-lg border ${
                        pr.clubId === userClub.id
                          ? 'bg-[#E9F7F0] border-emerald-200 text-emerald-700 font-bold'
                          : 'bg-white border-[#E2E8E5] text-slate-800'
                      }`}
                    >
                      <div className="truncate font-semibold">{pr.clubName}</div>
                      <div className="text-[10px] text-emerald-700">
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
            <h3 className="font-display text-base font-bold text-slate-900 mb-3">
              Desempenho Completo por Jogador — {userClub.name}
            </h3>
            <div className="border border-[#E2E8E5] rounded-xl overflow-hidden">
              <div className="overflow-x-auto max-h-[300px]">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#F4F7F5] text-slate-500 border-b border-[#E2E8E5] sticky top-0">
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
                  <tbody className="divide-y divide-[#EDF2EF] font-mono tabular-nums">
                    {sortedSquad.map((p) => {
                      const s = p.seasonStats;
                      const passPct =
                        s.passesAttempted > 0
                          ? `${Math.round((s.passesCompleted / s.passesAttempted) * 100)}%`
                          : '—';
                      const avg =
                        s.ratingCount > 0 ? (s.ratingSum / s.ratingCount).toFixed(2) : '—';
                      return (
                        <tr key={p.id} className="hover:bg-[#F8FAF9]">
                          <td className="py-2 px-4 font-sans font-semibold text-slate-900">
                            {p.name}
                          </td>
                          <td className="py-2 px-2.5 text-slate-500">{p.position}</td>
                          <td className="py-2 px-2.5 font-sans text-slate-700">{p.playingProfile}</td>
                          <td className="py-2 px-2.5 text-right">{s.matches}</td>
                          <td className="py-2 px-2.5 text-right text-slate-500">{s.minutes}</td>
                          <td className="py-2 px-2.5 text-right font-bold text-emerald-700">
                            {s.goals}
                          </td>
                          <td className="py-2 px-2.5 text-right font-bold text-sky-700">
                            {s.assists}
                          </td>
                          <td className="py-2 px-2.5 text-right">{s.xg.toFixed(1)}</td>
                          <td className="py-2 px-2.5 text-right">{s.xa.toFixed(1)}</td>
                          <td className="py-2 px-2.5 text-right">{passPct}</td>
                          <td className="py-2 px-2.5 text-right">{s.tackles}</td>
                          <td className="py-2 px-4 text-right font-bold text-amber-700">{avg}</td>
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
        <div className="px-6 py-4 border-t border-[#E2E8E5] bg-[#F8FAF9] flex items-center justify-between gap-4">
          <div className="text-xs text-slate-500">
            Acessos e rebaixamentos serão aplicados automaticamente ao iniciar a Temporada {season + 1}.
          </div>
          <button
            type="button"
            onClick={onStartNextSeason}
            className="px-5 py-2.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-sm font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            Iniciar Temporada {season + 1}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
