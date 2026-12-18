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
  UserPlus,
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
  const availableScouts = scouts.filter((s) => !s.hired);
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
  }, [state, reports, observedIds, players]);

  return (
    <div className="space-y-6">
      {/* Header & Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Inteligência de Mercado & Observação
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Combine a leitura dos Olheiros, o acompanhamento individual do Observador e o parecer estratégico do Diretor de Futebol.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              {
                id: 'missions',
                label: `Missões de Observação (${activeMissions.length})`,
                icon: Target,
              },
              {
                id: 'observer',
                label: `Observador Individual (${observedIds.length}/${MAX_SIMULTANEOUS_OBSERVATIONS})`,
                icon: UserCheck,
              },
              {
                id: 'scouts',
                label: `Olheiros & Relatórios (${visibleReports.length})`,
                icon: Binoculars,
              },
              { id: 'director', label: `Diretor de Futebol`, icon: Briefcase },
            ] as Array<{
              id: ScoutingSubTab;
              label: string;
              icon: React.ComponentType<{ className?: string }>;
            }>
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border cursor-pointer transition-colors whitespace-nowrap ${
                  subTab === t.id
                    ? 'bg-[#0F764A] border-emerald-500 text-white'
                    : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#EDF2EF]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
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
        <div className="space-y-6">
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
                      ? 'bg-[#E9F7F0] border-[#0F764A]'
                      : 'bg-white border-[#E2E8E5] hover:border-[#CBD5D0]'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-display font-bold text-sm text-slate-900 flex items-center gap-1.5">
                      <Compass className="w-3.5 h-3.5 text-emerald-700" />
                      {reg.name}
                    </span>
                    <span className="font-mono text-xs text-emerald-700 tabular-nums">
                      {countReports} relatórios
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed mb-2">{reg.profile}</p>
                  <div className="text-[11px] text-slate-700">
                    {activeScoutsInRegion.length > 0
                      ? `Em missão: ${activeScoutsInRegion.map((s) => s.name).join(', ')}`
                      : 'Sem olheiro alocado'}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Left: Scouts Staff */}
            <div className="xl:col-span-4 space-y-4">
              <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 space-y-3">
                <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                  <Binoculars className="w-4 h-4 text-emerald-700" />
                  Equipe de Olheiros ({hiredScouts.length}/{scouts.length})
                </h2>

                {hiredScouts.map((s) => {
                  const activeMission = activeMissionByScout.get(s.id);
                  return (
                    <div
                      key={s.id}
                      className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-slate-900">{s.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {s.nationality} · Especialidade: {s.specialtyRegion}
                          </div>
                        </div>
                        <div className="text-right space-y-1">
                          <div className="font-mono text-[11px] tabular-nums text-emerald-700">
                            Téc {s.judgingAbility}/20 · Teto {s.judgingPotential}/20
                          </div>
                          {onDismissScout && (
                            <button
                              type="button"
                              onClick={() => onDismissScout(s.id)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-[10px] font-semibold cursor-pointer"
                            >
                              <UserMinus className="w-3 h-3" />
                              Dispensar
                            </button>
                          )}
                        </div>
                      </div>

                      {activeMission ? (
                        <div className="bg-[#E9F7F0] border border-emerald-200 rounded-md p-2.5 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-emerald-700 font-semibold">
                              Em Missão Estruturada ({activeMission.criteria.position})
                            </span>
                            <button
                              type="button"
                              onClick={() => setSubTab('missions')}
                              className="text-sky-700 hover:text-sky-700 underline cursor-pointer"
                            >
                              Ver missão
                            </button>
                          </div>
                          <div className="text-[11px] text-slate-700 truncate">
                            {activeMission.objective}
                          </div>
                        </div>
                      ) : (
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
                            className="bg-white border border-[#E2E8E5] rounded-md px-2 py-1.5 text-[11px] text-slate-900"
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
                            className="bg-white border border-[#E2E8E5] rounded-md px-2 py-1.5 text-[11px] text-slate-900"
                          >
                            <option value="wonderkids">Jovens Promessas</option>
                            <option value="first_team">Titulares Imediatos</option>
                            <option value="bargains">Oportunidades</option>
                          </select>
                        </div>
                      )}

                      <div>
                        <div className="flex justify-between text-[11px] text-slate-500 mb-1">
                          <span>
                            {activeMission ? 'Progresso da Missão Ativa' : 'Varredura Regional'}
                          </span>
                          <span className="font-mono tabular-nums text-slate-900">
                            {activeMission ? activeMission.progress : s.missionProgress}%
                          </span>
                        </div>
                        <div className="h-1.5 bg-white rounded-full overflow-hidden">
                          <div
                            className="h-full bg-emerald-500 transition-all"
                            style={{
                              width: `${activeMission ? activeMission.progress : s.missionProgress}%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {availableScouts.length > 0 && (
                <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold text-slate-700">
                    Contratar Novos Olheiros
                  </h3>
                  {availableScouts.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-2 bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-slate-900">{s.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {s.specialtyRegion} · Avaliação {s.judgingAbility}/{s.judgingPotential} · {formatMoney(s.weeklyWage, false)}/sem
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onHireScout(s.id)}
                        className="px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        Contratar
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Right: Scout Reports (Zero Raw OVR/POT) */}
            <div className="xl:col-span-8 bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-[#E2E8E5] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-bold text-slate-900">
                    Relatórios dos Olheiros ({visibleReports.length})
                  </h2>
                  <div className="text-[11px] text-slate-500">
                    Avaliações trabalham com faixas estimadas (0–10) e projeção qualitativa. Aprofunde ou acione o Observador para reduzir a incerteza.
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRegionFilter('ALL')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                      regionFilter === 'ALL'
                        ? 'bg-[#0F764A] text-white'
                        : 'bg-[#F4F7F5] text-slate-700'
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
                        : 'bg-[#F4F7F5] text-slate-700'
                    }`}
                  >
                    <Bookmark className="w-3.5 h-3.5" />
                    Lista Preferencial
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
                        className="px-5 py-3.5 hover:bg-white/[0.025] transition-colors space-y-2.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => onInspectPlayer(p)}
                            className="text-left hover:text-emerald-700 cursor-pointer min-w-0"
                          >
                            <div className="text-sm font-semibold text-slate-900">
                              {p.name}{' '}
                              <span className="font-mono text-xs text-emerald-700">
                                · {p.position}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {vis.observedProfile ?? 'Perfil em apuração'} · {p.age} anos ·{' '}
                              {c ? c.shortName : 'Sem clube'} · Olheiro {r.scoutName}
                            </div>
                          </button>

                          <div className="flex items-center gap-4 text-xs shrink-0 font-mono tabular-nums">
                            <div className="text-right">
                              <div className="text-[10px] font-sans uppercase tracking-wider text-slate-500">
                                Projeção
                              </div>
                              <div className="font-sans font-semibold text-emerald-700">
                                {vis.potentialBand ?? 'Em análise'}
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="text-[10px] font-sans uppercase tracking-wider text-slate-500">
                                Leitura
                              </div>
                              <div className="text-slate-800">{r.knowledge}%</div>
                            </div>
                            <div className="text-right">
                              <div className="text-[10px] font-sans uppercase tracking-wider text-slate-500">
                                Parecer
                              </div>
                              <div
                                className={`font-bold ${
                                  r.grade.startsWith('A')
                                    ? 'text-emerald-700'
                                    : r.grade.startsWith('B')
                                      ? 'text-sky-700'
                                      : 'text-slate-500'
                                }`}
                              >
                                {r.grade}
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                          <div className="space-y-0.5 min-w-0">
                            <div className="text-[11px] font-mono tabular-nums text-sky-700">
                              {vis.highlightSummary}
                            </div>
                            {!dir.agreesWithScouts && (
                              <div className="text-[11px] text-amber-700 flex items-center gap-1">
                                <ShieldAlert className="w-3 h-3 shrink-0" />
                                Diretor diverge ({dir.verdict})
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => onToggleShortlist(r.id)}
                              aria-label={`Favoritar ${p.name}`}
                              className={`p-1.5 rounded-md border cursor-pointer ${
                                r.shortlisted
                                  ? 'bg-amber-600/20 border-amber-500 text-amber-700'
                                  : 'bg-[#F4F7F5] border-[#E2E8E5] text-slate-500 hover:text-slate-900'
                              }`}
                            >
                              <Bookmark className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onToggleObservePlayer(p.id)}
                              title={
                                observing
                                  ? 'Parar acompanhamento individual'
                                  : 'Designar Observador Individual'
                              }
                              className={`px-2.5 py-1.5 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                                observing
                                  ? 'bg-sky-50 border-sky-200 text-sky-700'
                                  : 'bg-[#F4F7F5] border-[#E2E8E5] text-slate-700 hover:text-slate-900'
                              }`}
                            >
                              <Eye className="w-3 h-3" />
                              {observing ? 'Observando' : 'Observar'}
                            </button>
                            {canDeepen && (
                              <button
                                type="button"
                                onClick={() => onDeepenReport(r.id)}
                                title="Aprofundar relatório do olheiro (R$ 150 mil)"
                                className="px-2.5 py-1.5 rounded-md bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-[11px] font-semibold text-slate-800 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <Search className="w-3 h-3" />
                                Aprofundar
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onNegotiatePlayer(p)}
                              className="px-2.5 py-1.5 rounded-md bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                            >
                              Negociar
                            </button>
                          </div>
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
          <div className="bg-white border border-[#E2E8E5] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-sky-700" />
                Acompanhamento Individual em Campo ({observedIds.length}/{MAX_SIMULTANEOUS_OBSERVATIONS} vagas ativas)
              </h2>
              <p className="text-xs text-slate-500">
                O Observador acompanha alvos específicos rodada a rodada, revelando personalidade, características especiais, objetivos pessoais e limitações práticas que relatórios rápidos não captam.
              </p>
            </div>
          </div>

          {allObserverReports.length === 0 ? (
            <div className="bg-white border border-[#E2E8E5] rounded-xl p-8 text-center space-y-2">
              <div className="text-sm font-semibold text-slate-900">
                Nenhum jogador em observação individual no momento
              </div>
              <p className="text-xs text-slate-500 max-w-lg mx-auto">
                Vá até a aba de Olheiros ou ao Mercado de Transferências e clique em &ldquo;Observar&rdquo; em até {MAX_SIMULTANEOUS_OBSERVATIONS} atletas para iniciar relatórios progressivos.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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
                    className="bg-white border border-[#E2E8E5] rounded-xl p-5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <button
                          type="button"
                          onClick={() => onInspectPlayer(p)}
                          className="font-display text-base font-bold text-slate-900 hover:text-emerald-700 cursor-pointer text-left"
                        >
                          {p.name} ({p.position})
                        </button>
                        <div className="text-xs text-slate-500">
                          {obs.observedProfile ?? 'Perfil tático em identificação'} · {p.age} anos ·{' '}
                          {c ? c.name : 'Sem clube'}
                        </div>
                      </div>
                      <div className="text-right font-mono text-xs tabular-nums">
                        <div className="text-sky-700 font-semibold">{stageText}</div>
                        <div className="text-[11px] text-slate-500">
                          {obs.roundsWatched} rodada(s) · {obs.reliability}% conf.
                          {obs.uncertaintyTenScale !== undefined
                            ? ` · ±${obs.uncertaintyTenScale.toFixed(1).replace('.', ',')}`
                            : ''}
                        </div>
                      </div>
                    </div>

                    <p className="text-xs text-slate-700 leading-relaxed">
                      {obs.behavioralNotes}
                    </p>

                    {obs.observedCharacteristics && obs.observedCharacteristics.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1 text-[11px] font-mono tabular-nums">
                        {obs.observedCharacteristics.slice(0, 4).map((ch) => (
                          <span
                            key={ch.id}
                            className="px-2 py-0.5 rounded bg-[#F4F7F5] border border-[#E2E8E5] text-slate-800"
                          >
                            {ch.label}:{' '}
                            <strong className="text-emerald-700">
                              {formatAttributeRange(ch.min, ch.max)}
                            </strong>
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#E2E8E5] text-[11px]">
                      <div>
                        <div className="text-slate-500 font-semibold mb-1">Pontos Fortes em Campo</div>
                        <div className="text-emerald-700 font-mono tabular-nums">
                          {obs.fieldStrengths.length > 0
                            ? obs.fieldStrengths.join(' · ')
                            : 'Em apuração inicial'}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500 font-semibold mb-1">Limitações Observadas</div>
                        <div className="text-amber-700 font-mono tabular-nums">
                          {obs.fieldLimitations.length > 0
                            ? obs.fieldLimitations.join(' · ')
                            : 'Em apuração inicial'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E8E5] text-xs">
                      <div className="text-slate-500">
                        {obs.stage === 'completo' && obs.discoveredPersonality ? (
                          <span>
                            Perfil: <strong className="text-slate-900">{obs.discoveredPersonality}</strong>
                            {obs.discoveredAmbition ? ` · ${obs.discoveredAmbition}` : ''}
                          </span>
                        ) : (
                          'Personalidade, ambição e traços especiais seguem ocultos até o dossiê completo'
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onToggleObservePlayer(p.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#F4F7F5] hover:bg-[#EDF2EF] border border-[#E2E8E5] text-[11px] text-slate-700 cursor-pointer"
                        >
                          {isActive ? 'Encerrar Acompanhamento' : 'Retomar Observação'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onInspectPlayer(p)}
                          className="px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-[11px] font-semibold cursor-pointer"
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
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left: Squad Needs Diagnosis */}
          <div className="xl:col-span-4 bg-white border border-[#E2E8E5] rounded-xl p-5 space-y-4">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-amber-700" />
                Diagnóstico de {state.owner.sportingDirector.name}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Especialidade: {state.owner.sportingDirector.specialty} · Alinhado ao esquema{' '}
                {userClub.tactics.formation} ({state.owner.coach.style}).
              </p>
            </div>

            <div className="space-y-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Carências Mapeadas no Elenco
              </div>
              {squadNeeds.length === 0 ? (
                <div className="text-xs text-emerald-700 bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                  Elenco equilibrado em profundidade e faixa etária. Foque em reforços pontuais de alto encaixe tático.
                </div>
              ) : (
                squadNeeds.map((n) => (
                  <div
                    key={n.position}
                    className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between">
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
                    <p className="text-[11px] text-slate-500">{n.reason}</p>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right: Target Evaluations & Disagreements */}
          <div className="xl:col-span-8 bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8E5]">
              <h2 className="font-display text-base font-bold text-slate-900">
                Pareceres Executivos sobre Alvos Observados ({directorEvaluatedTargets.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                O Diretor cruza necessidade do elenco, encaixe tático, impacto financeiro e perfil comportamental — podendo divergir frontalmente das notas dos olheiros.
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
                    <div key={p.id} className="p-4 space-y-2 hover:bg-white/[0.02]">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <button
                            type="button"
                            onClick={() => onInspectPlayer(p)}
                            className="font-semibold text-sm text-slate-900 hover:text-emerald-700 cursor-pointer"
                          >
                            {p.name} ({p.position})
                          </button>
                          <div className="text-[11px] text-slate-500">
                            {vis.observedProfile ?? 'Perfil em apuração'} · {p.age} anos · {d.squadNeedLevel} · {d.tacticalFitLabel} ({d.tacticalFitScore}%)
                          </div>
                        </div>

                        <div className="flex items-center gap-3">
                          <div className="text-right">
                            <div className={`text-xs font-bold ${verdictColor}`}>{d.verdict}</div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-500">
                              Teto sugerido: {formatMoney(d.recommendedMaxFee)}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onNegotiatePlayer(p)}
                            className="px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Negociar
                          </button>
                        </div>
                      </div>

                      <p className="text-xs text-slate-700">{d.summary}</p>
                      <div className="text-[11px] text-slate-500">{d.personalityNote}</div>

                      {!d.agreesWithScouts && d.disagreementReason && (
                        <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-[11px] text-amber-700 flex items-start gap-2">
                          <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                          <span>
                            {d.disagreementReason}
                            {report ? ` (Olheiro: ${report.scoutName || 'Rede'}, conceito ${report.grade})` : ''}
                          </span>
                        </div>
                      )}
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
