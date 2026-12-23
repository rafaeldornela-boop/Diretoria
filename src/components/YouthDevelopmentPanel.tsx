import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Club,
  GameState,
  Player,
  PlayingProfile,
  Position,
  YouthCategoryId,
  YouthSpecialProgramOutcome,
  YouthSpecialProgramType,
  YouthTrainingIntensity,
  YouthTrainingPlanId,
} from '../types/game';
import {
  getClubYouthPlayers,
  getYouthObservableAssessment,
  YOUTH_CATEGORY_ORDER,
  YOUTH_CATEGORY_SPECS,
} from '../engine/youthAcademyEngine';
import {
  evaluatePlanCompatibility,
  getActiveClubSpecialProgramsCount,
  getAvailableTargetProfilesForPlayer,
  getClubSpecialProgramCapacity,
  getSpecialProgramCost,
  getYouthDevelopmentDiagnostic,
  INTENSITY_LABELS,
  YOUTH_SPECIAL_PROGRAM_ORDER,
  YOUTH_SPECIAL_PROGRAMS,
  YOUTH_TRAINING_PLAN_ORDER,
  YOUTH_TRAINING_PLANS,
} from '../engine/youthDevelopmentEngine';
import { formatMoney } from '../utils/format';
import { CharacterPortrait } from './CharacterPortrait';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Award,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Dumbbell,
  ExternalLink,
  HeartPulse,
  Search,
  Sparkles,
  Target,
  TrendingUp,
} from 'lucide-react';

interface YouthDevelopmentPanelProps {
  state: GameState;
  club: Club;
  initialSelectedPlayerId?: string | null;
  onInspectPlayer: (player: Player) => void;
  onAssignTrainingPlan: (
    playerId: string,
    planId: YouthTrainingPlanId,
    intensity: YouthTrainingIntensity,
    targetProfile?: PlayingProfile,
    targetPosition?: Position,
  ) => void;
  onStartSpecialProgram: (playerId: string, type: YouthSpecialProgramType) => void;
}

type StatusFilter = 'all' | 'alerts' | 'stagnated' | 'program';

const OUTFIELD_ADAPTATION_POSITIONS: Position[] = [
  'ZAG',
  'LD',
  'LE',
  'VOL',
  'MC',
  'MEI',
  'PD',
  'PE',
  'ATA',
];

const CONDITION_TONE_CLASS: Record<'emerald' | 'sky' | 'amber' | 'rose', string> = {
  emerald: 'text-emerald-700',
  sky: 'text-sky-700',
  amber: 'text-amber-700',
  rose: 'text-rose-700',
};

const EVOLUTION_TONE_CLASS: Record<'emerald' | 'sky' | 'slate' | 'amber' | 'rose', string> = {
  emerald: 'text-emerald-700',
  sky: 'text-sky-700',
  slate: 'text-slate-500',
  amber: 'text-amber-700',
  rose: 'text-rose-700',
};

const OUTCOME_LABEL: Record<YouthSpecialProgramOutcome, { label: string; className: string }> = {
  excelente: { label: 'Excelente resposta', className: 'text-emerald-700' },
  positivo: { label: 'Retorno positivo', className: 'text-sky-700' },
  neutro: { label: 'Retorno discreto', className: 'text-slate-500' },
  desgaste: { label: 'Desgaste elevado', className: 'text-rose-700' },
};

export const YouthDevelopmentPanel: React.FC<YouthDevelopmentPanelProps> = ({
  state,
  club,
  initialSelectedPlayerId = null,
  onInspectPlayer,
  onAssignTrainingPlan,
  onStartSpecialProgram,
}) => {
  const academy = club.youthAcademy;
  const allYouth = useMemo(
    () => getClubYouthPlayers(state.players, club.id),
    [state.players, club.id],
  );

  const [categoryFilter, setCategoryFilter] = useState<'all' | YouthCategoryId>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedPlayerId);
  const [mobileView, setMobileView] = useState<'list' | 'detail'>(
    initialSelectedPlayerId ? 'detail' : 'list',
  );

  useEffect(() => {
    if (initialSelectedPlayerId) {
      setSelectedId(initialSelectedPlayerId);
      setMobileView('detail');
    }
  }, [initialSelectedPlayerId]);

  const diagnosticsById = useMemo(() => {
    const map: Record<string, ReturnType<typeof getYouthDevelopmentDiagnostic>> = {};
    for (const p of allYouth) {
      map[p.id] = getYouthDevelopmentDiagnostic(p, club, state.season, state.currentRound);
    }
    return map;
  }, [allYouth, club, state.season, state.currentRound]);

  const assessmentsById = useMemo(() => {
    const map: Record<string, ReturnType<typeof getYouthObservableAssessment>> = {};
    for (const p of allYouth) {
      map[p.id] = getYouthObservableAssessment(p, club, state.season);
    }
    return map;
  }, [allYouth, club, state.season]);

  // Club-wide summary KPIs
  const maxSlots = getClubSpecialProgramCapacity(club);
  const usedSlots = getActiveClubSpecialProgramsCount(state.players, club.id);

  const kpis = useMemo(() => {
    let overloaded = 0;
    let injured = 0;
    let stagnated = 0;
    let lowCompat = 0;
    let rising = 0;
    let totalInvestedClub = 0;

    for (const p of allYouth) {
      const diag = diagnosticsById[p.id];
      if (!diag) continue;
      if ((p.activeInjury?.roundsRemaining ?? 0) > 0) injured++;
      else if (diag.dev.overloadState === 'sobrecarga' || diag.dev.overloadState === 'esgotado') {
        overloaded++;
      }
      if (diag.dev.stagnationRounds >= 5) stagnated++;
      if (diag.compatibility.level === 'baixa') lowCompat++;
      if (diag.recentEvolutionLabel === 'Em Ascensão') rising++;
      totalInvestedClub += diag.totalInvested;
    }

    return { overloaded, injured, stagnated, lowCompat, rising, totalInvestedClub };
  }, [allYouth, diagnosticsById]);

  const filteredYouth = useMemo(() => {
    return allYouth
      .filter((p) => {
        if (categoryFilter !== 'all' && p.youthCategory !== categoryFilter) return false;
        const diag = diagnosticsById[p.id];
        if (statusFilter === 'alerts') {
          if (
            (p.activeInjury?.roundsRemaining ?? 0) === 0 &&
            diag.dev.overloadState !== 'sobrecarga' &&
            diag.dev.overloadState !== 'esgotado' &&
            diag.compatibility.level !== 'baixa'
          ) {
            return false;
          }
        } else if (statusFilter === 'stagnated') {
          if (diag.dev.stagnationRounds < 4 && diag.recentEvolutionLabel !== 'Sinais de Estagnação') {
            return false;
          }
        } else if (statusFilter === 'program') {
          if (!diag.dev.activeSpecialProgram) return false;
        }
        if (search.trim()) {
          const q = search.trim().toLowerCase();
          if (
            !p.name.toLowerCase().includes(q) &&
            !p.position.toLowerCase().includes(q) &&
            !p.playingProfile.toLowerCase().includes(q) &&
            !diag.planLabel.toLowerCase().includes(q)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        const da = diagnosticsById[a.id];
        const db = diagnosticsById[b.id];
        const aUrg =
          ((a.activeInjury?.roundsRemaining ?? 0) > 0 ? 3 : 0) +
          (da.dev.overloadState === 'esgotado' || da.dev.overloadState === 'sobrecarga' ? 2 : 0) +
          (da.dev.activeSpecialProgram ? 1 : 0);
        const bUrg =
          ((b.activeInjury?.roundsRemaining ?? 0) > 0 ? 3 : 0) +
          (db.dev.overloadState === 'esgotado' || db.dev.overloadState === 'sobrecarga' ? 2 : 0) +
          (db.dev.activeSpecialProgram ? 1 : 0);
        if (bUrg !== aUrg) return bUrg - aUrg;
        if (b.age !== a.age) return b.age - a.age;
        return a.name.localeCompare(b.name);
      });
  }, [allYouth, categoryFilter, statusFilter, search, diagnosticsById]);

  const selectedPlayer = useMemo(() => {
    if (selectedId) {
      const exact = allYouth.find((p) => p.id === selectedId);
      if (exact) return exact;
    }
    return filteredYouth[0] ?? allYouth[0] ?? null;
  }, [selectedId, allYouth, filteredYouth]);

  const selectedDiag = selectedPlayer ? diagnosticsById[selectedPlayer.id] : null;
  const selectedObs = selectedPlayer ? assessmentsById[selectedPlayer.id] : null;

  // Draft form state synced with selectedPlayer
  const [draftPlan, setDraftPlan] = useState<YouthTrainingPlanId>('equilibrado');
  const [draftIntensity, setDraftIntensity] = useState<YouthTrainingIntensity>('padrao');
  const [draftTargetProfile, setDraftTargetProfile] = useState<PlayingProfile | undefined>(
    undefined,
  );
  const [draftTargetPosition, setDraftTargetPosition] = useState<Position | ''>('');

  const selectedPlayerRef = useRef(selectedPlayer);
  selectedPlayerRef.current = selectedPlayer;
  const selectedDiagRef = useRef(selectedDiag);
  selectedDiagRef.current = selectedDiag;

  const selectedPlayerId = selectedPlayer?.id;
  const selectedPlan = selectedDiag?.dev.currentPlan;
  const selectedIntensity = selectedDiag?.dev.intensity;
  const selectedTargetProfile = selectedDiag?.dev.targetProfile;
  const selectedTargetPosition = selectedDiag?.dev.targetPosition;

  useEffect(() => {
    const player = selectedPlayerRef.current;
    const diag = selectedDiagRef.current;
    if (!player || !diag) return;
    setDraftPlan(diag.dev.currentPlan);
    setDraftIntensity(diag.dev.intensity);
    setDraftTargetProfile(
      diag.dev.targetProfile ?? getAvailableTargetProfilesForPlayer(player)[0],
    );
    setDraftTargetPosition(diag.dev.targetPosition ?? '');
  }, [
    selectedPlayerId,
    selectedPlan,
    selectedIntensity,
    selectedTargetProfile,
    selectedTargetPosition,
  ]);

  if (!academy || allYouth.length === 0) {
    return (
      <div className="bg-white border border-[#E2E8E5] rounded-xl p-8 text-center text-xs text-slate-500">
        Nenhum jovem ativo nas categorias de base para acompanhar o desenvolvimento individual.
      </div>
    );
  }

  const activeCategories = YOUTH_CATEGORY_ORDER.filter((cid) => academy.categories[cid]?.active);
  const availableProfiles = selectedPlayer
    ? getAvailableTargetProfilesForPlayer(selectedPlayer)
    : [];
  const draftCompatibility = selectedPlayer
    ? evaluatePlanCompatibility(
        selectedPlayer,
        draftPlan,
        draftIntensity,
        draftPlan === 'funcao_especifica' ? draftTargetProfile : undefined,
      )
    : null;

  const isPlanDirty = Boolean(
    selectedDiag &&
      (draftPlan !== selectedDiag.dev.currentPlan ||
        draftIntensity !== selectedDiag.dev.intensity ||
        (draftPlan === 'funcao_especifica' &&
          (draftTargetProfile !== selectedDiag.dev.targetProfile ||
            (draftTargetPosition || undefined) !== selectedDiag.dev.targetPosition))),
  );

  const handleApplyPlan = () => {
    if (!selectedPlayer) return;
    onAssignTrainingPlan(
      selectedPlayer.id,
      draftPlan,
      draftIntensity,
      draftPlan === 'funcao_especifica' ? draftTargetProfile : undefined,
      draftPlan === 'funcao_especifica' && draftTargetPosition ? draftTargetPosition : undefined,
    );
  };

  const navPool = filteredYouth.length > 0 ? filteredYouth : allYouth;
  const selectedIndex = selectedPlayer
    ? navPool.findIndex((p) => p.id === selectedPlayer.id)
    : -1;

  const handleStepPlayer = (delta: number) => {
    if (navPool.length <= 1 || selectedIndex < 0) return;
    const nextIdx = (selectedIndex + delta + navPool.length) % navPool.length;
    setSelectedId(navPool[nextIdx].id);
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* 4 KPI Summary Strip (hidden on mobile when inspecting an individual athlete) */}
      <div
        className={`${
          mobileView === 'detail' ? 'hidden lg:grid' : 'grid'
        } grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 font-mono tabular-nums`}
      >
        <div className="bg-white border border-[#E2E8E5] rounded-xl p-3 sm:p-4">
          <div className="text-[11px] font-sans text-slate-500 truncate">Programas Ativos</div>
          <div className="text-base sm:text-xl font-bold text-slate-900 mt-0.5">
            {usedSlots}
            <span className="text-xs text-slate-500 font-normal"> / {maxSlots} vagas</span>
          </div>
          <div className="text-[11px] font-sans text-slate-500 mt-0.5 truncate">
            Base Nível {club.facilities.youth}/5 · {formatMoney(club.balance)}
          </div>
        </div>

        <div className="bg-white border border-[#E2E8E5] rounded-xl p-3 sm:p-4">
          <div className="text-[11px] font-sans text-slate-500 truncate">Saúde & Carga</div>
          <div className="text-base sm:text-xl font-bold text-slate-900 mt-0.5">
            <span className={kpis.overloaded > 0 ? 'text-amber-700' : 'text-slate-900'}>
              {kpis.overloaded}
            </span>
            <span className="text-[11px] sm:text-xs font-sans text-slate-500 font-normal"> carga · </span>
            <span className={kpis.injured > 0 ? 'text-rose-700' : 'text-slate-900'}>
              {kpis.injured}
            </span>
            <span className="text-[11px] sm:text-xs font-sans text-slate-500 font-normal"> lesão</span>
          </div>
          <div className="text-[11px] font-sans text-slate-500 mt-0.5 truncate">
            {allYouth.length} jovens monitorados
          </div>
        </div>

        <div className="bg-white border border-[#E2E8E5] rounded-xl p-3 sm:p-4">
          <div className="text-[11px] font-sans text-slate-500 truncate">Estagnação</div>
          <div className="text-base sm:text-xl font-bold text-slate-900 mt-0.5">
            <span className={kpis.stagnated > 0 ? 'text-amber-700' : 'text-slate-900'}>
              {kpis.stagnated}
            </span>
            <span className="text-[11px] sm:text-xs font-sans text-slate-500 font-normal"> estag. · </span>
            <span className={kpis.lowCompat > 0 ? 'text-rose-700' : 'text-slate-900'}>
              {kpis.lowCompat}
            </span>
            <span className="text-[11px] sm:text-xs font-sans text-slate-500 font-normal"> alerta</span>
          </div>
          <div className="text-[11px] font-sans text-slate-500 mt-0.5 truncate">
            Desalinhados ou sem minutos
          </div>
        </div>

        <div className="bg-white border border-[#E2E8E5] rounded-xl p-3 sm:p-4">
          <div className="text-[11px] font-sans text-slate-500 truncate">Em Ascensão</div>
          <div className="text-base sm:text-xl font-bold text-emerald-700 mt-0.5">
            {kpis.rising}
            <span className="text-xs font-sans text-slate-500 font-normal"> destaques</span>
          </div>
          <div className="text-[11px] font-sans text-slate-500 mt-0.5 truncate">
            Investido: {formatMoney(kpis.totalInvestedClub)}
          </div>
        </div>
      </div>

      {/* Main Master-Detail Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
        {/* Left: Youth Selector List */}
        <div
          className={`${
            mobileView === 'detail' ? 'hidden lg:flex' : 'flex'
          } lg:col-span-5 bg-white border border-[#E2E8E5] rounded-xl overflow-hidden flex-col`}
        >
          <div className="p-3 sm:p-3.5 border-b border-[#E2E8E5] space-y-2.5 bg-[#F8FAF9]">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 -mx-1 px-1 sm:flex-wrap sm:overflow-visible sm:pb-0 sm:mx-0 sm:px-0" role="group" aria-label="Filtrar por categoria">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`min-h-[36px] sm:min-h-0 px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-lg sm:rounded-md text-xs sm:text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                  categoryFilter === 'all'
                    ? 'bg-[#0F764A] text-white'
                    : 'bg-[#F4F7F5] text-slate-700 hover:text-slate-900'
                }`}
              >
                Todas ({allYouth.length})
              </button>
              {activeCategories.map((cid) => (
                <button
                  key={cid}
                  type="button"
                  onClick={() => setCategoryFilter(cid)}
                  className={`min-h-[36px] sm:min-h-0 px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-lg sm:rounded-md text-xs sm:text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                    categoryFilter === cid
                      ? 'bg-[#0F764A] text-white'
                      : 'bg-[#F4F7F5] text-slate-700 hover:text-slate-900'
                  }`}
                >
                  {YOUTH_CATEGORY_SPECS[cid].label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar por estado de desenvolvimento">
              {(
                [
                  { id: 'all', label: 'Todos' },
                  { id: 'alerts', label: 'Sobrecarga / Lesão' },
                  { id: 'stagnated', label: 'Estagnados' },
                  { id: 'program', label: 'Em Programa' },
                ] as Array<{ id: StatusFilter; label: string }>
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`min-h-[38px] sm:min-h-0 px-2.5 sm:px-2 py-1.5 sm:py-1 rounded-lg sm:rounded-md text-xs sm:text-[11px] font-medium cursor-pointer whitespace-nowrap text-center ${
                    statusFilter === f.id
                      ? 'bg-sky-600 text-white'
                      : 'bg-[#F4F7F5] text-slate-600 hover:text-slate-800'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar jovem, posição ou plano..."
                aria-label="Buscar jovem no painel de desenvolvimento"
                className="w-full min-h-[42px] sm:min-h-0 bg-white sm:bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg pl-8 pr-3 py-2 sm:py-1.5 text-sm sm:text-xs text-slate-900 placeholder:text-slate-500"
              />
            </div>
          </div>

          <div className="divide-y divide-[#EDF2EF] lg:max-h-[680px] lg:overflow-y-auto">
            {filteredYouth.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Nenhum atleta corresponde aos filtros atuais.
              </div>
            ) : (
              filteredYouth.map((p) => {
                const diag = diagnosticsById[p.id];
                const isSelected = selectedPlayer?.id === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(p.id);
                      setMobileView('detail');
                    }}
                    className={`w-full text-left px-3.5 py-3 flex items-center gap-2.5 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#E9F7F0] lg:border lg:border-[#B8E6CF]'
                        : 'hover:bg-[#F8FAF9]'
                    }`}
                  >
                    <CharacterPortrait
                      id={p.id}
                      name={p.name}
                      role="player"
                      primaryColor={club.primaryColor}
                      secondaryColor={club.secondaryColor}
                      size={40}
                      age={p.age}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm sm:text-xs text-slate-900 truncate">{p.name}</span>
                        <span
                          className={`text-[11px] font-semibold shrink-0 ${CONDITION_TONE_CLASS[diag.conditionTone]}`}
                        >
                          {diag.conditionLabel}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                        <span className="font-mono text-slate-700 font-semibold">{p.position}</span> · {p.age}a ·{' '}
                        {p.youthCategory ? YOUTH_CATEGORY_SPECS[p.youthCategory].label : 'Base'} ·{' '}
                        {p.playingProfile}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 mt-1 text-[11px]">
                        <span className="text-slate-700 truncate">
                          {diag.planShortLabel} ({diag.intensityLabel})
                        </span>
                        <span
                          className={`font-medium shrink-0 ${EVOLUTION_TONE_CLASS[diag.recentEvolutionTone]}`}
                        >
                          {diag.dev.activeSpecialProgram
                            ? `${YOUTH_SPECIAL_PROGRAMS[diag.dev.activeSpecialProgram.type].shortLabel} · ${diag.dev.activeSpecialProgram.roundsRemaining}s`
                            : diag.recentEvolutionLabel}
                        </span>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 lg:hidden" />
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Selected Youth Individual Development Dossier */}
        {selectedPlayer && selectedDiag && selectedObs && (
          <div
            className={`${
              mobileView === 'list' ? 'hidden lg:block' : 'block'
            } lg:col-span-7 space-y-4`}
          >
            {/* Mobile Back + Athlete Stepper Bar */}
            <div className="lg:hidden flex items-center justify-between gap-2 bg-white border border-[#E2E8E5] rounded-xl px-2.5 py-2">
              <button
                type="button"
                onClick={() => setMobileView('list')}
                className="min-h-[40px] px-2.5 rounded-lg text-xs font-semibold text-slate-800 hover:bg-[#F4F7F5] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 text-emerald-700" />
                Lista de jovens
              </button>

              {navPool.length > 1 && selectedIndex >= 0 && (
                <div className="flex items-center gap-1">
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 px-1.5">
                    {selectedIndex + 1}/{navPool.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleStepPlayer(-1)}
                    aria-label="Jovem anterior"
                    className="min-w-[40px] min-h-[40px] rounded-lg bg-[#F4F7F5] border border-[#E2E8E5] text-slate-700 flex items-center justify-center cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStepPlayer(1)}
                    aria-label="Próximo jovem"
                    className="min-w-[40px] min-h-[40px] rounded-lg bg-[#F4F7F5] border border-[#E2E8E5] text-slate-700 flex items-center justify-center cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>

            {/* Athlete Executive Header */}
            <div className="bg-white border border-[#E2E8E5] rounded-xl p-3.5 sm:p-5 space-y-3.5 sm:space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <CharacterPortrait
                    id={selectedPlayer.id}
                    name={selectedPlayer.name}
                    role="player"
                    primaryColor={club.primaryColor}
                    secondaryColor={club.secondaryColor}
                    size={48}
                    age={selectedPlayer.age}
                  />
                  <div className="min-w-0">
                    <div className="text-[11px] text-slate-500 font-mono">
                      <span className="text-emerald-700 font-semibold">
                        {selectedPlayer.position}
                        {selectedPlayer.secondaryPositions?.[0]
                          ? `/${selectedPlayer.secondaryPositions[0]}`
                          : ''}
                      </span>{' '}
                      · {selectedPlayer.age} anos ·{' '}
                      {selectedPlayer.youthCategory
                        ? YOUTH_CATEGORY_SPECS[selectedPlayer.youthCategory].label
                        : 'Base'}
                    </div>
                    <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 truncate">
                      {selectedPlayer.name}
                    </h2>
                    <div className="text-xs text-slate-700 mt-0.5 truncate">
                      {selectedPlayer.playingProfile} · {selectedPlayer.personality.archetype}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 pt-2.5 border-t border-[#EDF2EF] sm:border-0 sm:pt-0 shrink-0">
                  <div className="text-left sm:text-right">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">
                      Projeção Estimada
                    </div>
                    <div className="text-xs font-bold text-emerald-700">
                      {selectedObs.estimatedPotentialBand}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                      Margem ±{selectedObs.uncertaintyTenScale.toFixed(1).replace('.', ',')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onInspectPlayer(selectedPlayer)}
                    className="min-h-[40px] sm:min-h-0 px-3.5 sm:px-3 py-2 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Dossiê
                  </button>
                </div>
              </div>

              {/* 3-Metric Condition / Evolution / Minutes Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3 text-xs">
                <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <HeartPulse className="w-3.5 h-3.5" />
                      Condição & Carga
                    </span>
                    <span className={`font-semibold ${CONDITION_TONE_CLASS[selectedDiag.conditionTone]}`}>
                      {selectedDiag.conditionLabel}
                    </span>
                  </div>
                  <div className="h-1.5 bg-[#EDF2EF] rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        selectedDiag.dev.trainingLoad >= 78
                          ? 'bg-rose-500'
                          : selectedDiag.dev.trainingLoad >= 62
                            ? 'bg-amber-400'
                            : 'bg-emerald-500'
                      }`}
                      style={{ width: `${selectedDiag.dev.trainingLoad}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                    {selectedPlayer.activeInjury && selectedPlayer.activeInjury.roundsRemaining > 0
                      ? `${selectedPlayer.activeInjury.label || 'Lesão'} · ${selectedPlayer.activeInjury.roundsRemaining} sem.`
                      : `Carga ${selectedDiag.dev.trainingLoad}% · Fadiga ${selectedDiag.dev.fatigue}%`}
                  </div>
                </div>

                <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <TrendingUp className="w-3.5 h-3.5" />
                      Evolução Recente
                    </span>
                    <span className="font-mono tabular-nums text-slate-700">
                      {selectedDiag.dev.continuityRounds} sem.
                    </span>
                  </div>
                  <div className={`font-semibold ${EVOLUTION_TONE_CLASS[selectedDiag.recentEvolutionTone]}`}>
                    {selectedDiag.recentEvolutionLabel}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Aderência:{' '}
                    <span
                      className={
                        selectedDiag.compatibility.level === 'alta'
                          ? 'text-emerald-700'
                          : selectedDiag.compatibility.level === 'moderada'
                            ? 'text-sky-700'
                            : 'text-amber-700'
                      }
                    >
                      {selectedDiag.compatibility.level === 'alta'
                        ? 'Alta'
                        : selectedDiag.compatibility.level === 'moderada'
                          ? 'Moderada'
                          : 'Baixa'}
                    </span>
                  </div>
                </div>

                <div className="col-span-2 sm:col-span-1 bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <Activity className="w-3.5 h-3.5" />
                      Ritmo Competitivo
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-800 leading-relaxed">
                    {selectedDiag.competitiveSummary}
                  </div>
                </div>
              </div>
            </div>

            {/* Individual Training Plan Editor */}
            <div className="bg-white border border-[#E2E8E5] rounded-xl p-3.5 sm:p-5 space-y-3.5 sm:space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <Target className="w-4 h-4 text-emerald-700" />
                    Plano Individual de Treinamento
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Escolha um único foco prioritário. Mudar de foco com frequência reduz continuidade e atrasa a assimilação.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!isPlanDirty}
                  onClick={handleApplyPlan}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-3.5 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:bg-[#EDF2EF] disabled:text-slate-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 sm:self-start"
                >
                  {isPlanDirty ? 'Aplicar Plano Individual' : 'Plano Ativo'}
                </button>
              </div>

              <div
                className="grid grid-cols-1 sm:grid-cols-2 gap-2"
                role="radiogroup"
                aria-label={`Foco de treinamento para ${selectedPlayer.name}`}
              >
                {YOUTH_TRAINING_PLAN_ORDER.map((planId) => {
                  const spec = YOUTH_TRAINING_PLANS[planId];
                  const active = draftPlan === planId;
                  const isIncompatible = spec.incompatiblePositions.includes(selectedPlayer.position);
                  return (
                    <button
                      key={planId}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setDraftPlan(planId)}
                      className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#E9F7F0] border-[#0F764A]'
                          : 'bg-[#F4F7F5] border-[#E2E8E5] hover:border-[#CBD5D0]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900">{spec.label}</span>
                        {isIncompatible && (
                          <span className="text-[10px] text-amber-700 font-semibold shrink-0">
                            Fora de perfil
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                        {spec.description}
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Role / Position adaptation options when funcao_especifica is selected */}
              {draftPlan === 'funcao_especifica' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3.5">
                  <div className="space-y-1">
                    <label
                      htmlFor="youth-target-profile"
                      className="block text-[11px] font-semibold text-slate-700"
                    >
                      Perfil de Jogo Desejado
                    </label>
                    <select
                      id="youth-target-profile"
                      value={draftTargetProfile ?? availableProfiles[0] ?? ''}
                      onChange={(e) => setDraftTargetProfile(e.target.value as PlayingProfile)}
                      className="w-full min-h-[42px] sm:min-h-0 bg-white border border-[#E2E8E5] rounded-lg sm:rounded-md px-2.5 py-2 sm:py-1.5 text-sm sm:text-xs text-slate-900 cursor-pointer"
                    >
                      {availableProfiles.map((prof) => (
                        <option key={prof} value={prof}>
                          {prof}
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedPlayer.position !== 'GOL' && (
                    <div className="space-y-1">
                      <label
                        htmlFor="youth-target-position"
                        className="block text-[11px] font-semibold text-slate-700"
                      >
                        Adaptação de Posição (opcional)
                      </label>
                      <select
                        id="youth-target-position"
                        value={draftTargetPosition}
                        onChange={(e) => setDraftTargetPosition(e.target.value as Position | '')}
                        className="w-full min-h-[42px] sm:min-h-0 bg-white border border-[#E2E8E5] rounded-lg sm:rounded-md px-2.5 py-2 sm:py-1.5 text-sm sm:text-xs text-slate-900 cursor-pointer"
                      >
                        <option value="">Manter {selectedPlayer.position}</option>
                        {OUTFIELD_ADAPTATION_POSITIONS.filter(
                          (pos) => pos !== selectedPlayer.position,
                        ).map((pos) => (
                          <option key={pos} value={pos}>
                            Adaptar para {pos}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              {/* 3-tier Intensity Selector */}
              <div className="space-y-2">
                <div className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                  Intensidade Semanal de Treino
                </div>
                <div className="grid grid-cols-3 gap-2" role="group" aria-label="Intensidade do treino">
                  {(['leve', 'padrao', 'intensa'] as YouthTrainingIntensity[]).map((intKey) => {
                    const spec = INTENSITY_LABELS[intKey];
                    const active = draftIntensity === intKey;
                    return (
                      <button
                        key={intKey}
                        type="button"
                        onClick={() => setDraftIntensity(intKey)}
                        className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                          active
                            ? intKey === 'intensa'
                              ? 'bg-amber-50 border-amber-500 text-slate-900'
                              : 'bg-[#E9F7F0] border-[#0F764A] text-slate-900'
                            : 'bg-[#F4F7F5] border-[#E2E8E5] text-slate-700 hover:border-[#CBD5D0]'
                        }`}
                      >
                        <div className="text-xs font-semibold">{spec.label}</div>
                        <div className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                          {intKey === 'leve'
                            ? 'Foco em recuperação'
                            : intKey === 'padrao'
                              ? 'Ritmo sustentável'
                              : 'Maior ganho e carga'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Live Compatibility Note */}
              {draftCompatibility && (
                <div
                  className={`rounded-lg border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
                    draftCompatibility.level === 'baixa'
                      ? 'bg-amber-50 border-amber-200 text-amber-700'
                      : draftCompatibility.level === 'moderada'
                        ? 'bg-[#F4F7F5] border-[#E2E8E5] text-slate-700'
                        : 'bg-[#E9F7F0] border-emerald-200 text-emerald-700'
                  }`}
                >
                  {draftCompatibility.level === 'baixa' ? (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                  )}
                  <span>{draftCompatibility.reason}</span>
                </div>
              )}
            </div>

            {/* Qualitative Staff Analysis & Recommendations */}
            <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="space-y-2.5">
                <h3 className="font-semibold text-slate-900 text-xs uppercase tracking-wider">
                  Observações da Comissão Técnica
                </h3>
                <div className="space-y-1">
                  <div className="text-[11px] text-emerald-700 font-semibold">Pontos fortes</div>
                  <ul className="space-y-1 text-slate-700">
                    {selectedDiag.observedStrengths.map((item, i) => (
                      <li key={i}>· {item}</li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-1 pt-1">
                  <div className="text-[11px] text-amber-700 font-semibold">
                    Dificuldades e pontos de atenção
                  </div>
                  <ul className="space-y-1 text-slate-700">
                    {selectedDiag.observedDifficulties.map((item, i) => (
                      <li key={i}>· {item}</li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="space-y-2.5 md:border-l md:border-[#E2E8E5] md:pl-4">
                <h3 className="font-semibold text-slate-900 text-xs uppercase tracking-wider flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-sky-700" />
                  Recomendações de Gestão
                </h3>
                <ul className="space-y-2 text-slate-700 leading-relaxed">
                  {selectedDiag.staffRecommendations.map((rec, i) => (
                    <li
                      key={i}
                      className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3 py-2 text-[11px]"
                    >
                      {rec}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Special Training & Targeted Investment */}
            <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <Dumbbell className="w-4 h-4 text-amber-700" />
                    Treinamento Especial & Investimento Direcionado
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Programas opcionais com retorno incerto. Investir ajuda na rotina, mas não garante salto técnico nem supera o limite natural do jovem.
                  </p>
                </div>
                <div className="text-right font-mono tabular-nums text-[11px] text-slate-700">
                  <div>
                    Vagas no clube: <strong className="text-slate-900">{usedSlots}/{maxSlots}</strong>
                  </div>
                  <div className="text-slate-500">
                    Limite/época: {selectedDiag.dev.seasonSpecialProgramsCount}/2
                  </div>
                </div>
              </div>

              {selectedDiag.dev.activeSpecialProgram ? (
                <div className="bg-[#F4F7F5] border border-emerald-200 rounded-lg p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-emerald-700">
                      Em andamento: {selectedDiag.dev.activeSpecialProgram.focusLabel}
                    </div>
                    <div className="text-xs font-mono tabular-nums text-slate-900 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-emerald-700" />
                      {selectedDiag.dev.activeSpecialProgram.roundsRemaining} de{' '}
                      {selectedDiag.dev.activeSpecialProgram.totalRounds} sem. restantes
                    </div>
                  </div>
                  <div className="h-1.5 bg-[#EDF2EF] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-500"
                      style={{
                        width: `${Math.round(
                          ((selectedDiag.dev.activeSpecialProgram.totalRounds -
                            selectedDiag.dev.activeSpecialProgram.roundsRemaining) /
                            Math.max(1, selectedDiag.dev.activeSpecialProgram.totalRounds)) *
                            100,
                        )}%`,
                      }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Investimento alocado: {formatMoney(selectedDiag.dev.activeSpecialProgram.cost)} · O resultado será avaliado pela comissão ao fim do ciclo.
                  </div>
                </div>
              ) : (
                <div className="divide-y divide-[#EDF2EF] border border-[#E2E8E5] rounded-lg overflow-hidden bg-[#F4F7F5]">
                  {YOUTH_SPECIAL_PROGRAM_ORDER.map((progType) => {
                    const spec = YOUTH_SPECIAL_PROGRAMS[progType];
                    const cost = getSpecialProgramCost(club, progType);
                    const isRecovery = progType === 'recuperacao_prevencao';
                    const blockedByInjury =
                      (selectedPlayer.activeInjury?.roundsRemaining ?? 0) > 0 && !spec.allowedWhileInjured;
                    const blockedByCooldown =
                      selectedDiag.dev.specialProgramCooldownRounds > 0 && !isRecovery;
                    const blockedBySeasonCap =
                      selectedDiag.dev.seasonSpecialProgramsCount >= 2 && !isRecovery;
                    const blockedBySlots = usedSlots >= maxSlots;
                    const blockedByCash = club.balance < cost;
                    const disabled =
                      blockedByInjury ||
                      blockedByCooldown ||
                      blockedBySeasonCap ||
                      blockedBySlots ||
                      blockedByCash;

                    const disabledReason = blockedByInjury
                      ? 'Lesionado'
                      : blockedByCooldown
                        ? `Intervalo (${selectedDiag.dev.specialProgramCooldownRounds}s)`
                        : blockedBySeasonCap
                          ? 'Limite da época'
                          : blockedBySlots
                            ? 'Sem vagas'
                            : blockedByCash
                              ? 'Sem saldo'
                              : null;

                    return (
                      <div
                        key={progType}
                        className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-2 text-xs">
                            <span className="font-semibold text-slate-900">{spec.label}</span>
                            <span className="font-mono tabular-nums text-[11px] text-slate-500">
                              · {spec.durationRounds} sem. · {formatMoney(cost)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-700 leading-snug">
                            {spec.description}
                          </p>
                          <p className="text-[10px] text-slate-500 leading-snug">{spec.riskNote}</p>
                        </div>

                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => onStartSpecialProgram(selectedPlayer.id, progType)}
                          aria-label={`Contratar ${spec.label} para ${selectedPlayer.name}`}
                          className="w-full sm:w-auto min-h-[42px] sm:min-h-0 px-3 py-2 sm:py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:bg-[#EDF2EF] disabled:text-slate-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {disabledReason || 'Contratar'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Development Timeline & Completed Investments */}
            <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <Award className="w-4 h-4 text-sky-700" />
                  Histórico Individual & Investimentos
                </h3>
                {selectedDiag.totalInvested > 0 && (
                  <span className="text-[11px] font-mono tabular-nums text-amber-700">
                    Total investido: {formatMoney(selectedDiag.totalInvested)}
                  </span>
                )}
              </div>

              {selectedDiag.dev.completedSpecialPrograms.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] text-slate-500 font-semibold">
                    Programas concluídos
                  </div>
                  <div className="divide-y divide-[#EDF2EF] border border-[#E2E8E5] rounded-lg overflow-hidden bg-[#F4F7F5]">
                    {selectedDiag.dev.completedSpecialPrograms
                      .slice()
                      .reverse()
                      .slice(0, 5)
                      .map((rec) => {
                        const out = OUTCOME_LABEL[rec.outcome];
                        return (
                          <div key={rec.id} className="p-2.5 text-xs space-y-0.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900">
                                {YOUTH_SPECIAL_PROGRAMS[rec.type].label} · T{rec.season} S
                                {rec.completedRound}
                              </span>
                              <span className={`font-semibold text-[11px] ${out.className}`}>
                                {out.label} · {formatMoney(rec.cost)}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500">{rec.summary}</p>
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}

              {selectedDiag.dev.recentEvents.length > 0 ? (
                <div className="divide-y divide-[#EDF2EF] border border-[#E2E8E5] rounded-lg overflow-hidden bg-[#F4F7F5]">
                  {selectedDiag.dev.recentEvents
                    .slice()
                    .reverse()
                    .slice(0, 7)
                    .map((ev, idx) => (
                      <div key={`${ev.season}_${ev.round}_${idx}`} className="p-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">{ev.title}</span>
                          <span className="font-mono text-[10px] text-slate-500 tabular-nums shrink-0">
                            T{ev.season} S{ev.round}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">{ev.detail}</p>
                      </div>
                    ))}
                </div>
              ) : (
                <div className="text-xs text-slate-500 bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                  Ainda sem marcos registrados nesta temporada. Avance semanas ou ajuste o plano individual para acompanhar a trajetória de {selectedPlayer.name}.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
