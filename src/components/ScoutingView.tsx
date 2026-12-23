import React, { useMemo, useState } from 'react';
import {
  Club,
  GameState,
  Player,
  Scout,
  ScoutingMissionCriteria,
  ScoutingRegion,
  ScoutReport,
} from '../types/game';
import { formatMoney } from '../utils/format';
import { formatAttributeRange } from '../engine/playerIdentityEngine';
import {
  evaluatePlayerBySportingDirector,
  getPlayerVisibilityAssessment,
  getSportingDirectorSquadNeeds,
  MAX_SIMULTANEOUS_OBSERVATIONS,
} from '../engine/scoutingEngine';
import { isUnattachedYouth } from '../engine/worldPopulationEngine';
import { ScoutingMissionsPanel } from './ScoutingMissionsPanel';
import {
  Binoculars,
  Bookmark,
  Briefcase,
  Compass,
  Eye,
  Search,
  ShieldAlert,
  Target,
  UserCheck,
  UserMinus,
} from 'lucide-react';

interface ScoutingViewProps {
  state: GameState;
  scouts: Scout[];
  reports: ScoutReport[];
  players: Record<string, Player>;
  clubs: Record<string, Club>;
  userClub: Club;
  onHireScout: (scoutId: string) => void;
  onDismissScout?: (scoutId: string) => void;
  onAssignScout: (
    scoutId: string,
    region: ScoutingRegion,
    focus: Scout['missionFocus'],
  ) => void;
  onCreateMission: (params: {
    scoutId: string;
    criteria: ScoutingMissionCriteria;
    objective?: string;
  }) => boolean;
  onUpdateMission: (
    missionId: string,
    patch: {
      scoutId?: string;
      criteria?: ScoutingMissionCriteria;
      objective?: string;
    },
  ) => boolean;
  onCancelMission: (missionId: string) => void;
  onDeepenCandidateObservation: (playerId: string, missionId: string) => void;
  onDeepenReport: (reportId: string) => void;
  onToggleShortlist: (reportId: string) => void;
  onToggleObservePlayer: (playerId: string) => void;
  onInspectPlayer: (player: Player) => void;
  onNegotiatePlayer: (player: Player) => void;
}

type ScoutingSubTab = 'missions' | 'scouts' | 'observer' | 'director';

const REGIONS: Array<{ name: ScoutingRegion; profile: string }> = [
  { name: 'América do Sul', profile: 'Alta densidade de pontas dribladores, armadores e atacantes móveis.' },
  { name: 'Europa Ocidental', profile: 'Zagueiros construtores, volantes organizadores e leitura tática apurada.' },
  { name: 'Europa Oriental', profile: 'Zagueiros destruidores, meio-campistas box-to-box e ótimo custo-benefício.' },
  { name: 'África', profile: 'Velocidade explosiva nas pontas, força física em duelos e volantes marcadores.' },
  { name: 'Ásia & Oceania', profile: 'Atletas disciplinados, alta resistência e profissionais exemplares.' },
  { name: 'América do Norte', profile: 'Jogadores de transição rápida, laterais ofensivos e boa margem de revenda.' },
];

export const ScoutingView: React.FC<ScoutingViewProps> = ({
  state,
  scouts,
  reports,
  players,
  clubs,
  userClub,
  onHireScout,
  onDismissScout,
  onAssignScout,
  onCreateMission,
  onUpdateMission,
  onCancelMission,
  onDeepenCandidateObservation,
  onDeepenReport,
  onToggleShortlist,
  onToggleObservePlayer,
  onInspectPlayer,
  onNegotiatePlayer,
}) => {
  const [subTab, setSubTab] = useState<ScoutingSubTab>('missions');
  const [regionFilter, setRegionFilter] = useState<'ALL' | ScoutingRegion>('ALL');
  const [onlyShortlist, setOnlyShortlist] = useState(false);

  const activeMissions = (state.scoutingMissions ?? []).filter((m) => m.status === 'ativa');
  const activeMissionByScout = useMemo(
    () => new Map(activeMissions.map((m) => [m.scoutId, m])),
    [activeMissions],
  );

  const visibleReports = reports.filter((r) => {
    const p = players[r.playerId];
    if (!p || p.careerStatus === 'retired' || isUnattachedYouth(p) || p.clubId === userClub.id) return false;
    if (regionFilter !== 'ALL' && r.region !== regionFilter) return false;
    if (onlyShortlist && !r.shortlisted) return false;
    return true;
  });

  const hiredScouts = scouts.filter((s) => s.hired);
  const observedIds = (state.observedPlayerIds || []).filter((pid) => {
    const p = players[pid];
    return Boolean(p && p.careerStatus !== 'retired' && !isUnattachedYouth(p));
  });
  const allObserverReports = Object.values(state.observerReports || {}).filter((rep) => {
    const p = players[rep.playerId];
    return Boolean(p && p.careerStatus !== 'retired' && !isUnattachedYouth(p) && p.clubId !== userClub.id);
  });

  const squadNeeds = useMemo(() => getSportingDirectorSquadNeeds(state), [state]);

  const directorEvaluatedTargets = useMemo(() => {
    const targetIds = new Set<string>([
      ...reports.map((r) => r.playerId),
      ...observedIds,
    ]);
    return Array.from(targetIds)
      .map((pid) => players[pid])
      .filter((p): p is Player => Boolean(p && p.careerStatus !== 'retired' && !isUnattachedYouth(p) && p.clubId !== userClub.id))
      .map((p) => ({
        player: p,
        assessment: evaluatePlayerBySportingDirector(state, p),
        report: reports.find((r) => r.playerId === p.id),
      }))
      .sort((a, b) => b.assessment.tacticalFitScore - a.assessment.tacticalFitScore);
  }, [state, reports, observedIds, players, userClub.id]);

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header & Sub-Navigation */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 leading-tight text-balance">
            Inteligência de Mercado & Observação
          </h1>
          <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
            Combine a leitura dos Olheiros, o acompanhamento individual do Observador e o parecer estratégico do Diretor de Futebol.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 w-full lg:w-auto shrink-0">
          {(
            [
              {
                id: 'missions',
                label: `Missões de Observação (${activeMissions.length})`,
                mobileLabel: `Missões (${activeMissions.length})`,
                icon: Target,
              },
              {
                id: 'observer',
                label: `Observador Individual (${observedIds.length}/${MAX_SIMULTANEOUS_OBSERVATIONS})`,
                mobileLabel: `Observador (${observedIds.length}/${MAX_SIMULTANEOUS_OBSERVATIONS})`,
                icon: UserCheck,
              },
              {
                id: 'scouts',
                label: `Olheiros & Relatórios (${visibleReports.length})`,
                mobileLabel: `Olheiros (${visibleReports.length})`,
                icon: Binoculars,
              },
              {
                id: 'director',
                label: 'Diretor de Futebol',
                mobileLabel: 'Diretor',
                icon: Briefcase,
              },
            ] as Array<{
              id: ScoutingSubTab;
              label: string;
              mobileLabel: string;
              icon: React.ComponentType<{ className?: string }>;
            }>
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`min-h-[44px] sm:min-h-[38px] px-2.5 sm:px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 border cursor-pointer transition-colors whitespace-nowrap truncate ${
                  subTab === t.id
                    ? 'bg-[#0F764A] border-[#0F764A] text-white shadow-xs'
                    : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#EDF2EF]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="sm:hidden truncate">{t.mobileLabel}</span>
                <span className="hidden sm:inline">{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 0: MISSÕES DE OBSERVAÇÃO (BUSCA GERAL POR CRITÉRIOS) */}
      {subTab === 'missions' && (
        <ScoutingMissionsPanel
          state={state}
          scouts={scouts}
          players={players}
          clubs={clubs}
          observedIds={observedIds}
          onCreateMission={onCreateMission}
          onUpdateMission={onUpdateMission}
          onCancelMission={onCancelMission}
          onDeepenCandidateObservation={onDeepenCandidateObservation}
          onInspectPlayer={onInspectPlayer}
          onHireScout={onHireScout}
        />
      )}

      {/* TAB 1: OLHEIROS & RELATÓRIOS */}
      {subTab === 'scouts' && (
        <div className="space-y-4 sm:space-y-6">
          {/* Regions Overview — Compact 2-col on mobile, 3-col on desktop */}
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3">
            {REGIONS.map((reg) => {
              const activeScoutsInRegion = hiredScouts.filter((s) => s.assignedRegion === reg.name);
              const countReports = reports.filter((r) => r.region === reg.name).length;
              const isSelected = regionFilter === reg.name;
              return (
                <button
                  key={reg.name}
                  type="button"
                  onClick={() =>
                    setRegionFilter((prev) => (prev === reg.name ? 'ALL' : reg.name))
                  }
                  className={`text-left p-3 sm:p-4 rounded-xl border transition-colors cursor-pointer min-w-0 flex flex-col justify-between gap-1.5 ${
                    isSelected
                      ? 'bg-[#E9F7F0] border-[#0F764A]'
                      : 'bg-white border-[#E2E8E5] hover:border-[#CBD5D0]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-1.5 min-w-0">
                    <span className="font-display font-bold text-xs sm:text-sm text-slate-900 flex items-center gap-1.5 min-w-0 leading-snug">
                      <Compass className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span className="truncate">{reg.name}</span>
                    </span>
                    <span className="font-mono text-[11px] sm:text-xs font-semibold text-emerald-700 tabular-nums shrink-0">
                      {countReports}
                      <span className="hidden sm:inline"> rel.</span>
                    </span>
                  </div>
                  <p className="hidden sm:block text-[11px] text-slate-500 leading-relaxed">
                    {reg.profile}
                  </p>
                  <div className="text-[11px] text-slate-600 truncate">
                    {activeScoutsInRegion.length > 0 ? (
                      <>
                        <span className="sm:hidden text-emerald-700 font-medium">
                          {activeScoutsInRegion.length}{' '}
                          {activeScoutsInRegion.length === 1 ? 'olheiro' : 'olheiros'}
                        </span>
                        <span className="hidden sm:inline">
                          Em missão: {activeScoutsInRegion.map((s) => s.name).join(', ')}
                        </span>
                      </>
                    ) : (
                      <span className="text-slate-400">Sem olheiro</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-6 items-start">
            {/* Left: Scouts Staff */}
            <div className="xl:col-span-4 space-y-4">
              <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 space-y-3">
                <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                  <Binoculars className="w-4 h-4 text-emerald-700 shrink-0" />
                  Equipe de Olheiros ({hiredScouts.length}/{scouts.length})
                </h2>

                {hiredScouts.map((s) => {
                  const activeMission = activeMissionByScout.get(s.id);
                  return (
                    <div
                      key={s.id}
                      className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-3.5 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 truncate">{s.name}</div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {s.nationality} · {s.specialtyRegion}
                          </div>
                        </div>
                        <div className="font-mono text-[11px] font-semibold tabular-nums text-emerald-700 text-right shrink-0">
                          <div>Téc {s.judgingAbility}/20</div>
                          <div className="text-slate-600">Teto {s.judgingPotential}/20</div>
                        </div>
                      </div>

                      {activeMission ? (
                        <div className="bg-[#E9F7F0] border border-emerald-200 rounded-lg p-2.5 space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-emerald-800 font-semibold truncate">
                              Missão ({activeMission.criteria.position})
                            </span>
                            <button
                              type="button"
                              onClick={() => setSubTab('missions')}
                              className="text-sky-700 font-semibold underline cursor-pointer shrink-0"
                            >
                              Ver missão
                            </button>
                          </div>
                          <div className="text-[11px] text-slate-700 line-clamp-1">
                            {activeMission.objective}
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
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
                            className="w-full min-h-[40px] sm:min-h-[34px] bg-white border border-[#CBD5D0] rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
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
                            className="w-full min-h-[40px] sm:min-h-[34px] bg-white border border-[#CBD5D0] rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                          >
                            <option value="wonderkids">Jovens Promessas</option>
                            <option value="first_team">Titulares Imediatos</option>
                            <option value="bargains">Oportunidades</option>
                          </select>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <div className="flex justify-between items-center text-[11px] text-slate-500">
                          <span>
                            {activeMission ? 'Progresso da Missão' : 'Varredura Regional'}
                          </span>
                          <span className="font-mono font-semibold tabular-nums text-slate-900">
                            {activeMission ? activeMission.progress : s.missionProgress}%
                          </span>
                        </div>
                        <div className="h-2 bg-white rounded-full overflow-hidden">
                          <div
                            className="h-full bg-emerald-500 transition-all"
                            style={{
                              width: `${activeMission ? activeMission.progress : s.missionProgress}%`,
                            }}
                          />
                        </div>
                      </div>

                      {onDismissScout && (
                        <div className="pt-1 border-t border-[#E2E8E5] flex justify-end">
                          <button
                            type="button"
                            onClick={() => onDismissScout(s.id)}
                            className="min-h-[36px] sm:min-h-[30px] px-2.5 py-1 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <UserMinus className="w-3 h-3" />
                            Dispensar
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Scout Reports (Zero Raw OVR/POT) */}
            <div className="xl:col-span-8 bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#E2E8E5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
                    Relatórios dos Olheiros ({visibleReports.length})
                  </h2>
                  <div className="hidden sm:block text-[11px] text-slate-500 mt-0.5">
                    Avaliações trabalham com faixas estimadas (0–10) e projeção qualitativa. Aprofunde ou acione o Observador para reduzir a incerteza.
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto shrink-0">
                  <button
                    type="button"
                    onClick={() => setRegionFilter('ALL')}
                    className={`min-h-[40px] sm:min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center justify-center whitespace-nowrap ${
                      regionFilter === 'ALL'
                        ? 'bg-[#0F764A] text-white'
                        : 'bg-[#F4F7F5] text-slate-700 border border-[#E2E8E5]'
                    }`}
                  >
                    Todas Regiões
                  </button>
                  <button
                    type="button"
                    onClick={() => setOnlyShortlist((v) => !v)}
                    className={`min-h-[40px] sm:min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      onlyShortlist
                        ? 'bg-amber-600 text-white'
                        : 'bg-[#F4F7F5] text-slate-700 border border-[#E2E8E5]'
                    }`}
                  >
                    <Bookmark className="w-3.5 h-3.5 shrink-0" />
                    Preferenciais
                  </button>
                </div>
              </div>

              <div className="divide-y divide-[#EDF2EF]">
                {visibleReports.length === 0 ? (
                  <div className="py-8 px-5 text-center text-xs text-slate-500">
                    Nenhum relatório nesta seleção. Avance rodadas para seus olheiros enviarem novos dossiês.
                  </div>
                ) : (
                  visibleReports.map((r) => {
                    const p = players[r.playerId];
                    if (!p) return null;
                    const c = p.clubId ? clubs[p.clubId] : null;
                    const vis = getPlayerVisibilityAssessment(state, p);
                    const dir = evaluatePlayerBySportingDirector(state, p);
                    const observing = observedIds.includes(p.id);
                    const canDeepen = r.knowledge < 92;

                    return (
                      <div
                        key={r.id}
                        className="p-4 sm:px-5 sm:py-4 space-y-3"
                      >
                        {/* Top Row: Identity + Bookmark */}
                        <div className="flex items-start justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => onInspectPlayer(p)}
                            className="text-left hover:text-emerald-700 cursor-pointer min-w-0 flex-1"
                          >
                            <div className="flex items-baseline gap-1.5 flex-wrap">
                              <span className="text-sm font-bold text-slate-900 truncate">
                                {p.name}
                              </span>
                              <span className="font-mono text-xs font-bold text-emerald-700 shrink-0">
                                {p.position}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                              {p.age} anos · {c ? c.shortName : 'Sem clube'} · {vis.observedProfile ?? 'Perfil em apuração'}
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() => onToggleShortlist(r.id)}
                            aria-label={`Favoritar ${p.name}`}
                            className={`min-w-[38px] min-h-[38px] sm:min-w-[32px] sm:min-h-[32px] rounded-lg border flex items-center justify-center cursor-pointer shrink-0 transition-colors ${
                              r.shortlisted
                                ? 'bg-amber-50 border-amber-400 text-amber-700'
                                : 'bg-[#F4F7F5] border-[#E2E8E5] text-slate-500 hover:text-slate-900'
                            }`}
                          >
                            <Bookmark className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          </button>
                        </div>

                        {/* Clean 3-Col Metric Strip — Zero Text Collision */}
                        <div className="grid grid-cols-3 gap-2 bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-2.5 text-xs">
                          <div className="min-w-0">
                            <div className="text-[10px] uppercase tracking-wider text-slate-500">
                              Projeção
                            </div>
                            <div className="font-semibold text-emerald-700 truncate mt-0.5">
                              {vis.potentialBand ?? 'Em análise'}
                            </div>
                          </div>
                          <div className="min-w-0 text-center">
                            <div className="text-[10px] uppercase tracking-wider text-slate-500">
                              Leitura
                            </div>
                            <div className="font-mono font-bold text-slate-800 tabular-nums mt-0.5">
                              {r.knowledge}%
                            </div>
                          </div>
                          <div className="min-w-0 text-right">
                            <div className="text-[10px] uppercase tracking-wider text-slate-500">
                              Parecer
                            </div>
                            <div
                              className={`font-mono font-bold tabular-nums mt-0.5 ${
                                r.grade.startsWith('A')
                                  ? 'text-emerald-700'
                                  : r.grade.startsWith('B')
                                    ? 'text-sky-700'
                                    : 'text-slate-600'
                              }`}
                            >
                              {r.grade}
                            </div>
                          </div>
                        </div>

                        {/* Highlights & Director Divergence */}
                        <div className="space-y-1 min-w-0">
                          <div className="text-[11px] font-mono tabular-nums text-sky-700 leading-relaxed break-words">
                            {vis.highlightSummary}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                            <span>Olheiro: {r.scoutName}</span>
                            {!dir.agreesWithScouts && (
                              <span className="text-amber-700 font-medium inline-flex items-center gap-1">
                                · <ShieldAlert className="w-3 h-3 shrink-0" />
                                Diretor diverge ({dir.verdict})
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Action Bar — Clean Grid on Mobile, Inline on Desktop */}
                        <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => onToggleObservePlayer(p.id)}
                            title={
                              observing
                                ? 'Parar acompanhamento individual'
                                : 'Designar Observador Individual'
                            }
                            className={`min-h-[42px] sm:min-h-[34px] px-3 py-2 sm:py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                              observing
                                ? 'bg-sky-50 border-sky-200 text-sky-700'
                                : 'bg-[#F4F7F5] border-[#E2E8E5] text-slate-700 hover:text-slate-900'
                            }`}
                          >
                            <Eye className="w-3.5 h-3.5 shrink-0" />
                            {observing ? 'Observando' : 'Observar'}
                          </button>

                          {canDeepen && (
                            <button
                              type="button"
                              onClick={() => onDeepenReport(r.id)}
                              title="Aprofundar relatório do olheiro (R$ 150 mil)"
                              className="min-h-[42px] sm:min-h-[34px] px-3 py-2 sm:py-1.5 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-xs font-semibold text-slate-800 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                            >
                              <Search className="w-3.5 h-3.5 shrink-0" />
                              Aprofundar
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => onNegotiatePlayer(p)}
                            className={`${
                              canDeepen ? 'col-span-2 sm:col-span-1' : ''
                            } min-h-[42px] sm:min-h-[34px] px-4 py-2 sm:py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold inline-flex items-center justify-center cursor-pointer whitespace-nowrap`}
                          >
                            Negociar
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: OBSERVADOR INDIVIDUAL */}
      {subTab === 'observer' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5">
            <div className="space-y-1">
              <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-sky-700 shrink-0" />
                Acompanhamento Individual ({observedIds.length}/{MAX_SIMULTANEOUS_OBSERVATIONS})
              </h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                O Observador acompanha alvos específicos rodada a rodada, revelando personalidade, pontos fortes e limitações em campo.
              </p>
            </div>
          </div>

          {allObserverReports.length === 0 ? (
            <div className="bg-white border border-[#E2E8E5] rounded-xl p-6 sm:p-8 text-center space-y-2">
              <div className="text-sm font-semibold text-slate-900">
                Nenhum jogador em observação individual no momento
              </div>
              <p className="text-xs text-slate-500 max-w-lg mx-auto leading-relaxed">
                Vá até a aba de Olheiros ou ao Mercado de Transferências e clique em &ldquo;Observar&rdquo; em até {MAX_SIMULTANEOUS_OBSERVATIONS} atletas para iniciar relatórios progressivos.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
              {allObserverReports.map((obs) => {
                const p = players[obs.playerId];
                if (!p) return null;
                const c = p.clubId ? clubs[p.clubId] : null;
                const isActive = observedIds.includes(p.id);
                const stageText =
                  obs.stage === 'completo'
                    ? 'Dossiê Completo'
                    : obs.stage === 'acompanhamento'
                      ? 'Em Acompanhamento'
                      : 'Observação Inicial';

                return (
                  <div
                    key={obs.playerId}
                    className="bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-3"
                  >
                    {/* Header: Stacked cleanly on mobile */}
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => onInspectPlayer(p)}
                        className="text-left group cursor-pointer block w-full min-w-0"
                      >
                        <div className="flex items-baseline gap-1.5 flex-wrap">
                          <span className="font-display text-base font-bold text-slate-900 group-hover:text-emerald-700 truncate">
                            {p.name}
                          </span>
                          <span className="font-mono text-xs font-bold text-emerald-700 shrink-0">
                            {p.position}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {p.age} anos · {c ? c.name : 'Sem clube'} · {obs.observedProfile ?? 'Perfil em identificação'}
                        </div>
                      </button>

                      <div className="grid grid-cols-2 gap-2 bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-2.5 text-xs">
                        <div className="min-w-0">
                          <div className="text-[10px] uppercase tracking-wider text-slate-500">
                            Estágio
                          </div>
                          <div className="text-sky-700 font-semibold truncate mt-0.5">
                            {stageText}
                          </div>
                        </div>
                        <div className="min-w-0 text-right font-mono tabular-nums">
                          <div className="text-[10px] font-sans uppercase tracking-wider text-slate-500">
                            Confiança
                          </div>
                          <div className="text-slate-900 font-bold mt-0.5">
                            {obs.reliability}% · {obs.roundsWatched}r
                          </div>
                        </div>
                      </div>
                    </div>

                    <p className="text-xs text-slate-700 leading-relaxed">
                      {obs.behavioralNotes}
                    </p>

                    {obs.observedCharacteristics && obs.observedCharacteristics.length > 0 && (
                      <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono tabular-nums">
                        {obs.observedCharacteristics.slice(0, 4).map((ch) => (
                          <div
                            key={ch.id}
                            className="px-2.5 py-1.5 rounded-lg bg-[#F4F7F5] border border-[#E2E8E5] text-slate-800 flex items-center justify-between gap-1 min-w-0"
                          >
                            <span className="font-sans text-slate-600 truncate">{ch.label}</span>
                            <strong className="text-emerald-700 shrink-0">
                              {formatAttributeRange(ch.min, ch.max)}
                            </strong>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2.5 border-t border-[#E2E8E5] text-[11px]">
                      <div className="min-w-0">
                        <div className="text-slate-500 font-semibold mb-0.5">Pontos Fortes</div>
                        <div className="text-emerald-700 leading-relaxed break-words">
                          {obs.fieldStrengths.length > 0
                            ? obs.fieldStrengths.join(' · ')
                            : 'Em apuração inicial'}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-slate-500 font-semibold mb-0.5">Limitações</div>
                        <div className="text-amber-700 leading-relaxed break-words">
                          {obs.fieldLimitations.length > 0
                            ? obs.fieldLimitations.join(' · ')
                            : 'Em apuração inicial'}
                        </div>
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-[#E2E8E5] space-y-2.5 text-xs">
                      <div className="text-[11px] text-slate-500 leading-relaxed">
                        {obs.stage === 'completo' && obs.discoveredPersonality ? (
                          <span>
                            Perfil: <strong className="text-slate-900">{obs.discoveredPersonality}</strong>
                            {obs.discoveredAmbition ? ` · ${obs.discoveredAmbition}` : ''}
                          </span>
                        ) : (
                          'Personalidade e ambição serão reveladas no dossiê completo.'
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => onToggleObservePlayer(p.id)}
                          className="min-h-[42px] sm:min-h-[34px] px-3 py-2 sm:py-1.5 rounded-lg bg-[#F4F7F5] hover:bg-[#EDF2EF] border border-[#E2E8E5] text-xs font-semibold text-slate-700 cursor-pointer"
                        >
                          {isActive ? 'Encerrar' : 'Retomar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onInspectPlayer(p)}
                          className="min-h-[42px] sm:min-h-[34px] px-3 py-2 sm:py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold cursor-pointer"
                        >
                          Abrir Dossiê
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: DIRETOR DE FUTEBOL */}
      {subTab === 'director' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-6 items-start">
          {/* Left: Squad Needs Diagnosis */}
          <div className="xl:col-span-4 bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-3.5">
            <div>
              <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-amber-700 shrink-0" />
                Diagnóstico de {state.owner.sportingDirector.name}
              </h2>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                {state.owner.sportingDirector.specialty} · Esquema {userClub.tactics.formation} ({state.owner.coach.style}).
              </p>
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Carências Mapeadas no Elenco
              </div>
              {squadNeeds.length === 0 ? (
                <div className="text-xs text-emerald-700 bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 leading-relaxed">
                  Elenco equilibrado em profundidade e faixa etária. Foque em reforços pontuais de alto encaixe tático.
                </div>
              ) : (
                squadNeeds.map((n) => (
                  <div
                    key={n.position}
                    className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-slate-900">{n.position}</span>
                      <span
                        className={
                          n.severity === 'Prioridade Alta'
                            ? 'text-amber-700 font-semibold'
                            : 'text-sky-700 font-semibold'
                        }
                      >
                        {n.severity}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">{n.reason}</p>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right: Target Evaluations & Disagreements */}
          <div className="xl:col-span-8 bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#E2E8E5]">
              <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
                Pareceres sobre Alvos Observados ({directorEvaluatedTargets.length})
              </h2>
              <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
                O Diretor cruza necessidade do elenco, encaixe tático, impacto financeiro e perfil comportamental.
              </p>
            </div>

            <div className="divide-y divide-[#EDF2EF]">
              {directorEvaluatedTargets.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Ainda não há atletas observados para o Diretor avaliar.
                </div>
              ) : (
                directorEvaluatedTargets.map(({ player: p, assessment: d, report }) => {
                  const vis = getPlayerVisibilityAssessment(state, p);
                  const verdictColor =
                    d.verdict === 'Recomenda Forte'
                      ? 'text-emerald-700'
                      : d.verdict === 'Recomenda com Ressalvas'
                        ? 'text-sky-700'
                        : d.verdict === 'Monitorar'
                          ? 'text-amber-700'
                          : 'text-rose-700';

                  return (
                    <div key={p.id} className="p-4 sm:px-5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => onInspectPlayer(p)}
                            className="font-bold text-sm text-slate-900 hover:text-emerald-700 cursor-pointer text-left"
                          >
                            {p.name}{' '}
                            <span className="font-mono text-xs text-emerald-700">{p.position}</span>
                          </button>
                          <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                            {p.age} anos · {vis.observedProfile ?? 'Perfil em apuração'} · Encaixe {d.tacticalFitScore}%
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 sm:gap-3 bg-[#F4F7F5] sm:bg-transparent border sm:border-0 border-[#E2E8E5] rounded-lg p-2.5 sm:p-0 shrink-0">
                          <div className="min-w-0 sm:text-right">
                            <div className="text-[10px] uppercase tracking-wider text-slate-500 sm:hidden">
                              Parecer
                            </div>
                            <div className={`text-xs font-bold truncate ${verdictColor}`}>
                              {d.verdict}
                            </div>
                          </div>
                          <div className="min-w-0 text-right">
                            <div className="text-[10px] uppercase tracking-wider text-slate-500 sm:hidden">
                              Teto Sugerido
                            </div>
                            <div className="text-xs sm:text-[11px] font-mono font-semibold sm:font-normal tabular-nums text-slate-700 sm:text-slate-500 truncate">
                              <span className="hidden sm:inline">Teto: </span>
                              {formatMoney(d.recommendedMaxFee)}
                            </div>
                          </div>
                        </div>
                      </div>

                      <p className="text-xs text-slate-700 leading-relaxed">{d.summary}</p>
                      <div className="text-[11px] text-slate-500 leading-relaxed">{d.personalityNote}</div>

                      {!d.agreesWithScouts && d.disagreementReason && (
                        <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-[11px] text-amber-800 flex items-start gap-2 leading-relaxed">
                          <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                          <span className="min-w-0 break-words">
                            {d.disagreementReason}
                            {report ? ` (Olheiro: ${report.scoutName || 'Rede'}, ${report.grade})` : ''}
                          </span>
                        </div>
                      )}

                      <div className="flex justify-end pt-0.5">
                        <button
                          type="button"
                          onClick={() => onNegotiatePlayer(p)}
                          className="w-full sm:w-auto min-h-[42px] sm:min-h-[34px] px-4 py-2 sm:py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          Negociar com {p.name.split(' ')[0]}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
