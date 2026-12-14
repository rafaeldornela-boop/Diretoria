import React, { useState } from 'react';
import {
  Club,
  Player,
  Scout,
  ScoutingRegion,
  ScoutReport,
} from '../types/game';
import { formatMoney } from '../utils/format';
import { Binoculars, Bookmark, Compass, Search, UserPlus } from 'lucide-react';

interface ScoutingViewProps {
  scouts: Scout[];
  reports: ScoutReport[];
  players: Record<string, Player>;
  clubs: Record<string, Club>;
  userClub: Club;
  onHireScout: (scoutId: string) => void;
  onAssignScout: (
    scoutId: string,
    region: ScoutingRegion,
    focus: Scout['missionFocus'],
  ) => void;
  onDeepenReport: (reportId: string) => void;
  onToggleShortlist: (reportId: string) => void;
  onInspectPlayer: (player: Player) => void;
  onNegotiatePlayer: (player: Player) => void;
}

const REGIONS: Array<{ name: ScoutingRegion; profile: string }> = [
  { name: 'América do Sul', profile: 'Alta densidade de pontas criativos, camisas 10 e atacantes técnicos.' },
  { name: 'Europa Ocidental', profile: 'Atletas taticamente prontos com alto rigor posicional e passe.' },
  { name: 'Europa Oriental', profile: 'Zagueiros fortes, meio-campistas versáteis e ótimo custo-benefício.' },
  { name: 'África', profile: 'Força física explosiva, velocidade nas pontas e volantes incansáveis.' },
  { name: 'Ásia & Oceania', profile: 'Jogadores disciplinados, alta resistência e excelente agilidade.' },
  { name: 'América do Norte', profile: 'Atletas de transição rápida com potencial de valorização comercial.' },
];

export const ScoutingView: React.FC<ScoutingViewProps> = ({
  scouts,
  reports,
  players,
  clubs,
  userClub,
  onHireScout,
  onAssignScout,
  onDeepenReport,
  onToggleShortlist,
  onInspectPlayer,
  onNegotiatePlayer,
}) => {
  const [regionFilter, setRegionFilter] = useState<'ALL' | ScoutingRegion>('ALL');
  const [onlyShortlist, setOnlyShortlist] = useState(false);

  const visibleReports = reports.filter((r) => {
    const p = players[r.playerId];
    if (!p || p.clubId === userClub.id) return false;
    if (regionFilter !== 'ALL' && r.region !== regionFilter) return false;
    if (onlyShortlist && !r.shortlisted) return false;
    return true;
  });

  const hiredScouts = scouts.filter((s) => s.hired);
  const availableScouts = scouts.filter((s) => !s.hired);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">
            Rede Global de Olheiros & Escolta de Talentos
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Envie olheiros para regiões do mundo, acompanhe missões por rodada e revele atributos ocultos de joias Sub-21.
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs font-mono tabular-nums bg-[#121A22] border border-white/10 rounded-lg px-4 py-2">
          <span className="text-slate-400 font-sans">Olheiros Ativos:</span>
          <span className="font-bold text-emerald-400">
            {hiredScouts.length}/{scouts.length}
          </span>
        </div>
      </div>

      {/* Regions Overview */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {REGIONS.map((reg) => {
          const activeScoutsInRegion = hiredScouts.filter((s) => s.assignedRegion === reg.name);
          const countReports = reports.filter((r) => r.region === reg.name).length;
          return (
            <button
              key={reg.name}
              type="button"
              onClick={() =>
                setRegionFilter((prev) => (prev === reg.name ? 'ALL' : reg.name))
              }
              className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                regionFilter === reg.name
                  ? 'bg-[#17232E] border-emerald-500'
                  : 'bg-[#121A22] border-white/10 hover:border-white/20'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="font-display font-bold text-sm text-white flex items-center gap-1.5">
                  <Compass className="w-3.5 h-3.5 text-emerald-400" />
                  {reg.name}
                </span>
                <span className="font-mono text-xs text-emerald-400 tabular-nums">
                  {countReports} relatórios
                </span>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed mb-2">{reg.profile}</p>
              <div className="text-[11px] text-slate-300">
                {activeScoutsInRegion.length > 0
                  ? `Em missão: ${activeScoutsInRegion.map((s) => s.name).join(', ')}`
                  : 'Sem olheiro alocado'}
              </div>
            </button>
          );
        })}
      </div>

      {/* Scouts Management + Reports Table */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Scouts Staff */}
        <div className="xl:col-span-4 space-y-4">
          <div className="bg-[#121A22] border border-white/10 rounded-xl p-4 space-y-3">
            <h2 className="font-display text-base font-bold text-white flex items-center gap-2">
              <Binoculars className="w-4 h-4 text-emerald-400" />
              Equipe de Observação
            </h2>

            {hiredScouts.map((s) => (
              <div
                key={s.id}
                className="bg-[#0B1117] border border-white/8 rounded-lg p-3 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-white">{s.name}</div>
                    <div className="text-[11px] text-slate-400">
                      {s.nationality} · Especialidade: {s.specialtyRegion}
                    </div>
                  </div>
                  <div className="text-right font-mono text-[11px] tabular-nums text-emerald-400">
                    CAP {s.judgingAbility} · POT {s.judgingPotential}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={s.assignedRegion || s.specialtyRegion}
                    onChange={(e) =>
                      onAssignScout(
                        s.id,
                        e.target.value as ScoutingRegion,
                        s.missionFocus,
                      )
                    }
                    aria-label={`Região de ${s.name}`}
                    className="bg-[#121A22] border border-white/12 rounded-md px-2 py-1.5 text-[11px] text-white"
                  >
                    {REGIONS.map((r) => (
                      <option key={r.name} value={r.name}>
                        {r.name}
                      </option>
                    ))}
                  </select>

                  <select
                    value={s.missionFocus}
                    onChange={(e) =>
                      onAssignScout(
                        s.id,
                        s.assignedRegion || s.specialtyRegion,
                        e.target.value as Scout['missionFocus'],
                      )
                    }
                    aria-label={`Foco de ${s.name}`}
                    className="bg-[#121A22] border border-white/12 rounded-md px-2 py-1.5 text-[11px] text-white"
                  >
                    <option value="wonderkids">Jovens Promessas</option>
                    <option value="first_team">Titulares Imediatos</option>
                    <option value="bargains">Oportunidades</option>
                  </select>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Progresso da Missão</span>
                    <span className="font-mono tabular-nums text-white">{s.missionProgress}%</span>
                  </div>
                  <div className="h-1.5 bg-[#121A22] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{ width: `${s.missionProgress}%` }}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {availableScouts.length > 0 && (
            <div className="bg-[#121A22] border border-white/10 rounded-xl p-4 space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-300">
                Contratar Novos Olheiros Globais
              </h3>
              {availableScouts.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 bg-[#0B1117] border border-white/8 rounded-lg p-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-white">{s.name}</div>
                    <div className="text-[11px] text-slate-400">
                      {s.specialtyRegion} · POT {s.judgingPotential}/20 · {formatMoney(s.weeklyWage, false)}/sem
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onHireScout(s.id)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Contratar
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Discovered Talent Dossiers */}
        <div className="xl:col-span-8 bg-[#121A22] border border-white/10 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-white">
                Relatórios de Talentos Descobertos ({visibleReports.length})
              </h2>
              <div className="text-[11px] text-slate-400">
                Conhecimento em 100% revela OVR e Potencial exatos sem margem de erro.
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setRegionFilter('ALL')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                  regionFilter === 'ALL'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-[#0B1117] text-slate-300'
                }`}
              >
                Todas as Regiões
              </button>
              <button
                type="button"
                onClick={() => setOnlyShortlist((v) => !v)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                  onlyShortlist
                    ? 'bg-amber-600 text-white'
                    : 'bg-[#0B1117] text-slate-300'
                }`}
              >
                <Bookmark className="w-3.5 h-3.5" />
                Lista Preferencial
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#0B1117] text-slate-400 border-b border-white/10">
                <tr>
                  <th className="py-3 px-4 font-semibold">Talento</th>
                  <th className="py-3 px-3 font-semibold">Região</th>
                  <th className="py-3 px-3 font-semibold text-right">Conhec.</th>
                  <th className="py-3 px-3 font-semibold text-right">OVR Est.</th>
                  <th className="py-3 px-3 font-semibold text-right">POT Est.</th>
                  <th className="py-3 px-3 font-semibold text-center">Nota</th>
                  <th className="py-3 px-4 font-semibold text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {visibleReports.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400">
                      Nenhum relatório nesta seleção. Avance rodadas para seus olheiros enviarem novos dossiês.
                    </td>
                  </tr>
                ) : (
                  visibleReports.map((r) => {
                    const p = players[r.playerId];
                    if (!p) return null;
                    const c = p.clubId ? clubs[p.clubId] : null;
                    const exact = r.knowledge >= 100;

                    return (
                      <tr key={r.id} className="hover:bg-white/[0.03] transition-colors">
                        <td className="py-2.5 px-4">
                          <button
                            type="button"
                            onClick={() => onInspectPlayer(p)}
                            className="text-left hover:text-emerald-400 cursor-pointer"
                          >
                            <div className="font-semibold text-white">
                              {p.name} ({p.position})
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {p.age} anos · {p.nationality} · {c ? c.shortName : 'Joia Livre'}
                            </div>
                          </button>
                        </td>
                        <td className="py-2.5 px-3 text-slate-300">{r.region}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          <span className={exact ? 'text-emerald-400 font-bold' : 'text-slate-300'}>
                            {r.knowledge}%
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-white font-semibold">
                          {exact ? p.overall : `${r.estimatedMinOvr}–${r.estimatedMaxOvr}`}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-400 font-bold">
                          {exact ? p.potential : `${r.estimatedMinPot}–${r.estimatedMaxPot}`}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold">
                          <span
                            className={
                              r.grade.startsWith('A')
                                ? 'text-emerald-400'
                                : r.grade.startsWith('B')
                                  ? 'text-sky-400'
                                  : 'text-slate-400'
                            }
                          >
                            {r.grade}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => onToggleShortlist(r.id)}
                              aria-label={`Favoritar ${p.name}`}
                              className={`p-1.5 rounded-md border cursor-pointer ${
                                r.shortlisted
                                  ? 'bg-amber-600/20 border-amber-500 text-amber-400'
                                  : 'bg-[#0B1117] border-white/10 text-slate-400 hover:text-white'
                              }`}
                            >
                              <Bookmark className="w-3.5 h-3.5" />
                            </button>
                            {!exact && (
                              <button
                                type="button"
                                onClick={() => onDeepenReport(r.id)}
                                title="Aprofundar observação (R$ 150 mil)"
                                className="px-2.5 py-1.5 rounded-md bg-[#19232E] hover:bg-[#233140] border border-white/10 text-[11px] font-semibold text-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <Search className="w-3 h-3" />
                                Aprofundar
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onNegotiatePlayer(p)}
                              className="px-2.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                            >
                              Contratar
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
