import React, { useMemo, useState } from 'react';
import {
  Club,
  GameState,
  Player,
  PlayingProfile,
  Position,
  Scout,
  ScoutingMission,
  ScoutingMissionCriteria,
  ScoutingMissionDepth,
  ScoutingMissionRegionFilter,
} from '../types/game';
import {
  ALL_SCOUTING_POSITIONS,
  buildMissionObjectiveLabel,
  getCharacteristicsForPosition,
  getCharacteristicSpec,
  getTacticalProfilesForPosition,
  POSITION_LABELS_PT,
  sanitizeMissionCriteriaForPosition,
} from '../engine/scoutingCatalog';
import {
  calculateMissionDuration,
  computeExpectedCompletion,
  getEligibleWorldPoolForCriteria,
} from '../engine/scoutingEngine';
import { formatAttributeRange } from '../engine/playerIdentityEngine';
import {
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Compass,
  Edit3,
  Eye,
  FileText,
  Plus,
  Sparkles,
  Target,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';

interface ScoutingMissionsPanelProps {
  state: GameState;
  scouts: Scout[];
  players: Record<string, Player>;
  clubs: Record<string, Club>;
  observedIds: string[];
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
  onInspectPlayer: (player: Player) => void;
  onHireScout: (scoutId: string) => void;
}

const MISSION_REGIONS: Array<{ value: ScoutingMissionRegionFilter; label: string }> = [
  { value: 'TODAS', label: 'Todas as Regiões (Busca Global)' },
  { value: 'América do Sul', label: 'América do Sul' },
  { value: 'Europa Ocidental', label: 'Europa Ocidental' },
  { value: 'Europa Oriental', label: 'Europa Oriental' },
  { value: 'África', label: 'África' },
  { value: 'Ásia & Oceania', label: 'Ásia & Oceania' },
  { value: 'América do Norte', label: 'América do Norte' },
];

const DEPTH_OPTIONS: Array<{
  value: ScoutingMissionDepth;
  label: string;
  desc: string;
}> = [
  {
    value: 'superficial',
    label: 'Superficial',
    desc: 'Triagem mais rápida com primeiras impressões e faixas amplas.',
  },
  {
    value: 'padrao',
    label: 'Padrão',
    desc: 'Equilíbrio entre prazo e estimativas de atributos e características.',
  },
  {
    value: 'aprofundada',
    label: 'Aprofundada',
    desc: 'Mais rodadas em campo para elevar confiabilidade e ler perfil comportamental.',
  },
];

const DEFAULT_CRITERIA: ScoutingMissionCriteria = {
  position: 'LD',
  technicalCharacteristics: ['cruzamento'],
  physicalCharacteristics: ['velocidade', 'resistencia'],
  tacticalProfile: null,
  minAge: 18,
  maxAge: 23,
  region: 'América do Sul',
  depth: 'padrao',
};

export const ScoutingMissionsPanel: React.FC<ScoutingMissionsPanelProps> = ({
  state,
  scouts,
  players,
  clubs,
  observedIds,
  onCreateMission,
  onUpdateMission,
  onCancelMission,
  onDeepenCandidateObservation,
  onInspectPlayer,
  onHireScout,
}) => {
  const missions = useMemo(() => state.scoutingMissions ?? [], [state.scoutingMissions]);
  const hiredScouts = scouts.filter((s) => s.hired);
  const availableScoutsToHire = scouts.filter((s) => !s.hired);

  const activeMissions = missions.filter((m) => m.status === 'ativa');
  const completedMissions = missions.filter((m) => m.status === 'concluida');
  const canceledMissions = missions.filter((m) => m.status === 'cancelada');

  const busyScoutIds = useMemo(
    () => new Set(activeMissions.map((m) => m.scoutId)),
    [activeMissions],
  );
  const freeHiredScouts = hiredScouts.filter((s) => !busyScoutIds.has(s.id));

  const [composerOpen, setComposerOpen] = useState(false);
  const [editingMissionId, setEditingMissionId] = useState<string | null>(null);
  const [selectedScoutId, setSelectedScoutId] = useState<string>(
    freeHiredScouts[0]?.id ?? hiredScouts[0]?.id ?? '',
  );
  const [criteria, setCriteria] = useState<ScoutingMissionCriteria>(DEFAULT_CRITERIA);
  const [customObjective, setCustomObjective] = useState('');
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ativas' | 'concluidas' | 'canceladas'>(
    'ativas',
  );
  const [expandedPartials, setExpandedPartials] = useState<Record<string, boolean>>({});

  const physicalOptions = useMemo(
    () => getCharacteristicsForPosition(criteria.position, 'fisica'),
    [criteria.position],
  );
  const technicalOptions = useMemo(
    () => getCharacteristicsForPosition(criteria.position, 'tecnica'),
    [criteria.position],
  );
  const tacticalProfileOptions = useMemo(
    () => getTacticalProfilesForPosition(criteria.position),
    [criteria.position],
  );

  const selectableScouts = useMemo(() => {
    const editingMission = editingMissionId
      ? missions.find((m) => m.id === editingMissionId)
      : undefined;
    return hiredScouts.filter(
      (s) => !busyScoutIds.has(s.id) || s.id === editingMission?.scoutId,
    );
  }, [hiredScouts, busyScoutIds, editingMissionId, missions]);

  const effectiveScout =
    selectableScouts.find((s) => s.id === selectedScoutId) ?? selectableScouts[0];

  const liveForecast = useMemo(() => {
    if (!effectiveScout) return null;
    const clean = sanitizeMissionCriteriaForPosition(criteria.position, criteria);
    const pool = getEligibleWorldPoolForCriteria(state, clean);
    const dur = calculateMissionDuration({
      criteria: clean,
      scout: effectiveScout,
      poolSize: pool.length,
    });
    const eta = computeExpectedCompletion(
      state.season,
      state.currentRound,
      dur.estimatedTotalRounds,
      state.totalRounds,
    );
    return {
      ...dur,
      ...eta,
      objectivePreview: buildMissionObjectiveLabel(clean),
    };
  }, [criteria, effectiveScout, state]);

  const openCreateForm = () => {
    setEditingMissionId(null);
    setSelectedScoutId(freeHiredScouts[0]?.id ?? '');
    setCriteria(DEFAULT_CRITERIA);
    setCustomObjective('');
    setCleanupNotice(null);
    setComposerOpen(true);
  };

  const openEditForm = (mission: ScoutingMission) => {
    setEditingMissionId(mission.id);
    setSelectedScoutId(mission.scoutId);
    setCriteria({ ...mission.criteria });
    setCustomObjective(mission.objective);
    setCleanupNotice(null);
    setComposerOpen(true);
  };

  const handlePositionChange = (nextPos: Position) => {
    const prevSelectedCount =
      criteria.technicalCharacteristics.length +
      criteria.physicalCharacteristics.length +
      (criteria.tacticalProfile ? 1 : 0);
    const sanitized = sanitizeMissionCriteriaForPosition(nextPos, criteria);
    const nextSelectedCount =
      sanitized.technicalCharacteristics.length +
      sanitized.physicalCharacteristics.length +
      (sanitized.tacticalProfile ? 1 : 0);

    setCriteria(sanitized);
    if (prevSelectedCount > nextSelectedCount) {
      const removed = prevSelectedCount - nextSelectedCount;
      setCleanupNotice(
        `${removed} critério(s) incompatível(is) com ${nextPos} foram removidos automaticamente.`,
      );
    } else {
      setCleanupNotice(null);
    }
  };

  const toggleCharacteristic = (category: 'tecnica' | 'fisica', id: string) => {
    setCleanupNotice(null);
    setCriteria((prev) => {
      const key =
        category === 'tecnica' ? 'technicalCharacteristics' : 'physicalCharacteristics';
      const exists = prev[key].includes(id);
      return {
        ...prev,
        [key]: exists ? prev[key].filter((x) => x !== id) : [...prev[key], id],
      };
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveScout) return;
    const clean = sanitizeMissionCriteriaForPosition(criteria.position, criteria);

    if (editingMissionId) {
      const ok = onUpdateMission(editingMissionId, {
        scoutId: effectiveScout.id,
        criteria: clean,
        objective: customObjective.trim() || undefined,
      });
      if (ok) {
        setComposerOpen(false);
        setEditingMissionId(null);
        setStatusFilter('ativas');
      }
    } else {
      const ok = onCreateMission({
        scoutId: effectiveScout.id,
        criteria: clean,
        objective: customObjective.trim() || undefined,
      });
      if (ok) {
        setComposerOpen(false);
        setStatusFilter('ativas');
      }
    }
  };

  const displayedMissions =
    statusFilter === 'ativas'
      ? activeMissions
      : statusFilter === 'concluidas'
        ? completedMissions
        : canceledMissions;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header Banner */}
      <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="space-y-1 max-w-2xl min-w-0">
          <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
            <Target className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>Missões de Observação ({activeMissions.length} ativas)</span>
          </h2>
          <p className="text-xs text-slate-500 leading-relaxed">
            Designe observadores por posição, características, idade e região. O progresso avança rodada a rodada.
          </p>
        </div>

        <button
          type="button"
          onClick={() => (composerOpen ? setComposerOpen(false) : openCreateForm())}
          disabled={!composerOpen && freeHiredScouts.length === 0}
          className={`w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
            composerOpen
              ? 'bg-[#EDF2EF] border border-[#CBD5D0] text-slate-800 hover:bg-[#E2E8E5] cursor-pointer'
              : freeHiredScouts.length === 0
                ? 'bg-[#EDF2EF] text-slate-500 border border-[#E2E8E5] cursor-not-allowed'
                : 'bg-[#0F764A] hover:bg-[#0B5E3A] text-white cursor-pointer'
          }`}
        >
          {composerOpen ? (
            <>
              <X className="w-3.5 h-3.5" />
              Fechar Formulário
            </>
          ) : (
            <>
              <Plus className="w-3.5 h-3.5" />
              Nova Missão
            </>
          )}
        </button>
      </div>

      {/* Notice if all hired scouts are busy */}
      {!composerOpen && freeHiredScouts.length === 0 && availableScoutsToHire.length > 0 && (
        <div className="bg-white border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-amber-800 leading-relaxed">
            Todos os seus {hiredScouts.length} olheiros estão em missões ativas. Cancele uma missão ou contrate outro olheiro.
          </div>
          <button
            type="button"
            onClick={() => onHireScout(availableScoutsToHire[0].id)}
            className="w-full sm:w-auto min-h-[42px] sm:min-h-[34px] px-3.5 py-2 sm:py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Contratar {availableScoutsToHire[0].name}
          </button>
        </div>
      )}

      {/* Mission Composer / Editor */}
      {composerOpen && (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-emerald-200 rounded-xl p-4 sm:p-5 space-y-4 sm:space-y-5"
          aria-label={editingMissionId ? 'Alterar missão de observação' : 'Criar missão de observação'}
        >
          <div className="flex items-start justify-between gap-3 border-b border-[#E2E8E5] pb-3">
            <div className="min-w-0">
              <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
                {editingMissionId ? 'Alterar Missão' : 'Configurar Nova Missão'}
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                As características se adaptam automaticamente à posição escolhida.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setComposerOpen(false);
                setEditingMissionId(null);
              }}
              aria-label="Fechar formulário de missão"
              className="min-w-[36px] min-h-[36px] rounded-lg bg-[#F4F7F5] hover:bg-[#EDF2EF] text-slate-500 hover:text-slate-900 flex items-center justify-center cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Row 1: Scout, Position, Tactical Profile */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4">
            <div className="space-y-1">
              <label
                htmlFor="mission-scout-select"
                className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500"
              >
                Observador Designado
              </label>
              <select
                id="mission-scout-select"
                value={effectiveScout?.id ?? ''}
                onChange={(e) => setSelectedScoutId(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-[38px] bg-[#F4F7F5] border border-[#CBD5D0] rounded-lg px-3 py-2 text-xs text-slate-900"
              >
                {selectableScouts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {s.specialtyRegion} (Téc {s.judgingAbility}/Teto {s.judgingPotential})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="mission-position-select"
                className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500"
              >
                Posição Principal
              </label>
              <select
                id="mission-position-select"
                value={criteria.position}
                onChange={(e) => handlePositionChange(e.target.value as Position)}
                className="w-full min-h-[44px] sm:min-h-[38px] bg-[#F4F7F5] border border-[#CBD5D0] rounded-lg px-3 py-2 text-xs text-slate-900"
              >
                {ALL_SCOUTING_POSITIONS.map((pos) => (
                  <option key={pos} value={pos}>
                    {POSITION_LABELS_PT[pos]}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="mission-profile-select"
                className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500"
              >
                Perfil Tático
              </label>
              <select
                id="mission-profile-select"
                value={criteria.tacticalProfile ?? ''}
                onChange={(e) =>
                  setCriteria((prev) => ({
                    ...prev,
                    tacticalProfile: (e.target.value || null) as PlayingProfile | null,
                  }))
                }
                className="w-full min-h-[44px] sm:min-h-[38px] bg-[#F4F7F5] border border-[#CBD5D0] rounded-lg px-3 py-2 text-xs text-slate-900"
              >
                <option value="">Qualquer perfil da posição</option>
                {tacticalProfileOptions.map((prof) => (
                  <option key={prof} value={prof}>
                    {prof}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Cleanup feedback */}
          {cleanupNotice && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-[11px] text-amber-800">
              {cleanupNotice}
            </div>
          )}

          {/* Contextual Characteristics: Physical & Technical */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
            <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-700">
                  Físicas ({criteria.position})
                </span>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {criteria.physicalCharacteristics.length} sel.
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5 sm:gap-2">
                {physicalOptions.map((spec) => {
                  const selected = criteria.physicalCharacteristics.includes(spec.id);
                  return (
                    <button
                      key={spec.id}
                      type="button"
                      onClick={() => toggleCharacteristic('fisica', spec.id)}
                      title={spec.description}
                      aria-pressed={selected}
                      className={`min-h-[38px] sm:min-h-0 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                        selected
                          ? 'bg-sky-50 border-sky-400 text-sky-900 font-semibold'
                          : 'bg-white border-[#E2E8E5] text-slate-700 hover:border-[#CBD5D0] hover:text-slate-900'
                      }`}
                    >
                      {spec.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
                  Técnicas ({criteria.position})
                </span>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {criteria.technicalCharacteristics.length} sel.
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5 sm:gap-2">
                {technicalOptions.map((spec) => {
                  const selected = criteria.technicalCharacteristics.includes(spec.id);
                  return (
                    <button
                      key={spec.id}
                      type="button"
                      onClick={() => toggleCharacteristic('tecnica', spec.id)}
                      title={spec.description}
                      aria-pressed={selected}
                      className={`min-h-[38px] sm:min-h-0 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#E9F7F0] border-emerald-500 text-emerald-900 font-semibold'
                          : 'bg-white border-[#E2E8E5] text-slate-700 hover:border-[#CBD5D0] hover:text-slate-900'
                      }`}
                    >
                      {spec.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Row 3: Age Range (2-col on mobile), Region, Objective */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="space-y-1">
              <label
                htmlFor="mission-min-age"
                className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500"
              >
                Idade Mín.
              </label>
              <input
                id="mission-min-age"
                type="number"
                min={16}
                max={40}
                value={criteria.minAge}
                onChange={(e) => {
                  const val = Math.max(16, Math.min(40, Number(e.target.value) || 16));
                  setCriteria((prev) => ({
                    ...prev,
                    minAge: val,
                    maxAge: Math.max(val, prev.maxAge),
                  }));
                }}
                className="w-full min-h-[44px] sm:min-h-[38px] bg-[#F4F7F5] border border-[#CBD5D0] rounded-lg px-3 py-2 text-xs text-slate-900 font-mono tabular-nums"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="mission-max-age"
                className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500"
              >
                Idade Máx.
              </label>
              <input
                id="mission-max-age"
                type="number"
                min={criteria.minAge}
                max={40}
                value={criteria.maxAge}
                onChange={(e) => {
                  const val = Math.max(
                    criteria.minAge,
                    Math.min(40, Number(e.target.value) || criteria.minAge),
                  );
                  setCriteria((prev) => ({ ...prev, maxAge: val }));
                }}
                className="w-full min-h-[44px] sm:min-h-[38px] bg-[#F4F7F5] border border-[#CBD5D0] rounded-lg px-3 py-2 text-xs text-slate-900 font-mono tabular-nums"
              />
            </div>

            <div className="col-span-2 lg:col-span-1 space-y-1">
              <label
                htmlFor="mission-region-select"
                className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500"
              >
                Região de Busca
              </label>
              <select
                id="mission-region-select"
                value={criteria.region}
                onChange={(e) =>
                  setCriteria((prev) => ({
                    ...prev,
                    region: e.target.value as ScoutingMissionRegionFilter,
                  }))
                }
                className="w-full min-h-[44px] sm:min-h-[38px] bg-[#F4F7F5] border border-[#CBD5D0] rounded-lg px-3 py-2 text-xs text-slate-900"
              >
                {MISSION_REGIONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="col-span-2 lg:col-span-1 space-y-1">
              <label
                htmlFor="mission-objective-input"
                className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500"
              >
                Objetivo (opcional)
              </label>
              <input
                id="mission-objective-input"
                type="text"
                value={customObjective}
                onChange={(e) => setCustomObjective(e.target.value)}
                placeholder={liveForecast?.objectivePreview ?? 'Gerado automaticamente'}
                className="w-full min-h-[44px] sm:min-h-[38px] bg-[#F4F7F5] border border-[#CBD5D0] rounded-lg px-3 py-2 text-xs text-slate-900 placeholder:text-slate-500"
              />
            </div>
          </div>

          {/* Depth Selector */}
          <div className="space-y-2">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Profundidade da Observação
            </span>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 sm:gap-3">
              {DEPTH_OPTIONS.map((opt) => {
                const active = criteria.depth === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setCriteria((prev) => ({ ...prev, depth: opt.value }))}
                    aria-pressed={active}
                    className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#E9F7F0] border-emerald-500 text-slate-900'
                        : 'bg-[#F4F7F5] border-[#E2E8E5] text-slate-700 hover:border-[#CBD5D0]'
                    }`}
                  >
                    <div className="text-xs font-bold">{opt.label}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                      {opt.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live Duration Forecast & Submit */}
          {liveForecast && (
            <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 text-xs">
                <div className="flex items-center gap-1.5 text-emerald-700 font-semibold">
                  <CalendarClock className="w-4 h-4 shrink-0" />
                  <span>
                    Prazo: {liveForecast.estimatedTotalRounds} rod. (R
                    {liveForecast.expectedCompletionRound} · T{liveForecast.expectedCompletionSeason})
                  </span>
                </div>
                <div className="text-[11px] text-slate-500">
                  {liveForecast.totalSteps} etapas · Qualidade efetiva:{' '}
                  <strong className="text-slate-900 font-mono">
                    {liveForecast.effectiveScoutQuality}/20
                  </strong>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => {
                    setComposerOpen(false);
                    setEditingMissionId(null);
                  }}
                  className="min-h-[44px] sm:min-h-[38px] px-3 py-2 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold cursor-pointer"
                >
                  {editingMissionId ? 'Salvar' : 'Iniciar Missão'}
                </button>
              </div>
            </div>
          )}
        </form>
      )}

      {/* Status Filter Tabs */}
      <div className="grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 bg-[#E9EFEA] border border-[#DCE5DF] rounded-xl w-full sm:w-auto">
        {(
          [
            {
              id: 'ativas',
              label: `Missões Ativas (${activeMissions.length})`,
              mobileLabel: `Ativas (${activeMissions.length})`,
            },
            {
              id: 'concluidas',
              label: `Concluídas (${completedMissions.length})`,
              mobileLabel: `Concluídas (${completedMissions.length})`,
            },
            {
              id: 'canceladas',
              label: `Canceladas (${canceledMissions.length})`,
              mobileLabel: `Canceladas (${canceledMissions.length})`,
            },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusFilter(tab.id)}
            className={`min-h-[42px] sm:min-h-[34px] px-2 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors inline-flex items-center justify-center whitespace-nowrap truncate ${
              statusFilter === tab.id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
            }`}
          >
            <span className="sm:hidden truncate">{tab.mobileLabel}</span>
            <span className="hidden sm:inline">{tab.label}</span>
          </button>
        ))}
      </div>

      {/* Missions List */}
      {displayedMissions.length === 0 ? (
        <div className="bg-white border border-[#E2E8E5] rounded-xl p-6 sm:p-8 text-center space-y-2">
          <div className="text-sm font-semibold text-slate-900">
            {statusFilter === 'ativas'
              ? 'Nenhuma missão de observação ativa'
              : statusFilter === 'concluidas'
                ? 'Nenhuma missão concluída ainda'
                : 'Nenhuma missão cancelada'}
          </div>
          <p className="text-xs text-slate-500 max-w-lg mx-auto leading-relaxed">
            {statusFilter === 'ativas'
              ? 'Toque em "Nova Missão" para definir posição, características, idade e região para sua equipe buscar jogadores.'
              : 'Avance rodadas do calendário para acompanhar a evolução e conclusão das suas missões.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {displayedMissions.map((mission) => {
            const selectedCharLabels = [
              ...mission.criteria.physicalCharacteristics,
              ...mission.criteria.technicalCharacteristics,
            ]
              .map((id) => getCharacteristicSpec(mission.criteria.position, id)?.label)
              .filter((v): v is string => Boolean(v));
            const partialsOpen = Boolean(expandedPartials[mission.id]);
            const depthLabel =
              mission.criteria.depth === 'superficial'
                ? 'Superficial'
                : mission.criteria.depth === 'padrao'
                  ? 'Padrão'
                  : 'Aprofundada';

            return (
              <div
                key={mission.id}
                className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden"
              >
                {/* Mission Header */}
                <div className="p-4 sm:p-5 space-y-3.5">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-emerald-700">
                          {mission.criteria.position}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            mission.status === 'ativa'
                              ? 'text-sky-700'
                              : mission.status === 'concluida'
                                ? 'text-emerald-700'
                                : 'text-rose-700'
                          }`}
                        >
                          {mission.status === 'ativa'
                            ? 'Em andamento'
                            : mission.status === 'concluida'
                              ? 'Concluída'
                              : 'Cancelada'}
                        </span>
                      </div>

                      <h3 className="font-display text-sm sm:text-base font-bold text-slate-900 leading-snug">
                        {mission.objective}
                      </h3>
                    </div>

                    {mission.status === 'ativa' && (
                      <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditForm(mission)}
                          className="min-h-[40px] sm:min-h-[34px] px-3 py-1.5 rounded-lg bg-[#F4F7F5] hover:bg-[#EDF2EF] border border-[#E2E8E5] text-xs font-semibold text-slate-800 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <Edit3 className="w-3.5 h-3.5 shrink-0" />
                          Alterar
                        </button>
                        <button
                          type="button"
                          onClick={() => onCancelMission(mission.id)}
                          className="min-h-[40px] sm:min-h-[34px] px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100/70 border border-rose-200 text-xs font-semibold text-rose-700 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <XCircle className="w-3.5 h-3.5 shrink-0" />
                          Cancelar
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Structured 2x2 Mission Metadata Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-lg px-2.5 py-2 min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">
                        Observador
                      </div>
                      <div className="font-semibold text-slate-900 truncate mt-0.5">
                        {mission.scoutName}{' '}
                        <span className="font-mono text-emerald-700">({mission.scoutQuality})</span>
                      </div>
                    </div>

                    <div className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-lg px-2.5 py-2 min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-slate-500 flex items-center gap-1">
                        <Compass className="w-3 h-3 text-emerald-700 shrink-0" />
                        Região
                      </div>
                      <div className="font-semibold text-slate-900 truncate mt-0.5">
                        {mission.criteria.region === 'TODAS' ? 'Global' : mission.criteria.region}
                      </div>
                    </div>

                    <div className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-lg px-2.5 py-2 min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">
                        Idade
                      </div>
                      <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                        {mission.criteria.minAge}–{mission.criteria.maxAge} anos
                      </div>
                    </div>

                    <div className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-lg px-2.5 py-2 min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">
                        Profundidade
                      </div>
                      <div className="font-semibold text-slate-900 truncate mt-0.5">
                        {depthLabel}
                        {mission.criteria.tacticalProfile ? ` · ${mission.criteria.tacticalProfile}` : ''}
                      </div>
                    </div>
                  </div>

                  {/* Selected Characteristics */}
                  {selectedCharLabels.length > 0 && (
                    <div className="text-[11px] text-slate-600 leading-relaxed">
                      <span className="font-semibold text-slate-700">Critérios: </span>
                      {selectedCharLabels.join(' · ')}
                    </div>
                  )}

                  {/* Progress & Calendar Timeline */}
                  <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 space-y-2.5">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-slate-600">
                      <div>
                        Início:{' '}
                        <strong className="font-mono text-slate-900">
                          T{mission.startSeason}·R{mission.startRound}
                        </strong>
                      </div>
                      <div>
                        Previsão:{' '}
                        <strong className="font-mono text-emerald-700">
                          T{mission.expectedCompletionSeason}·R{mission.expectedCompletionRound}
                        </strong>
                      </div>
                      <div>
                        Etapas:{' '}
                        <strong className="font-mono text-slate-900">
                          {mission.completedSteps}/{mission.totalSteps}
                        </strong>
                      </div>
                      <div>
                        Avaliados:{' '}
                        <strong className="font-mono text-slate-900">
                          {mission.evaluatedPlayersCount}
                        </strong>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <div className="h-2 flex-1 bg-white rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            mission.status === 'cancelada'
                              ? 'bg-rose-500/70'
                              : 'bg-emerald-500'
                          }`}
                          style={{ width: `${mission.progress}%` }}
                        />
                      </div>
                      <span className="font-mono text-xs font-bold text-emerald-700 tabular-nums shrink-0">
                        {mission.progress}%
                      </span>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-0.5">
                      <p className="text-[11px] text-slate-700 leading-relaxed">
                        {mission.summaryNote}
                      </p>
                      {mission.partialReports.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPartials((prev) => ({
                              ...prev,
                              [mission.id]: !prev[mission.id],
                            }))
                          }
                          className="text-xs font-semibold text-sky-700 inline-flex items-center gap-1 cursor-pointer shrink-0 self-start sm:self-auto py-1"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          Parciais ({mission.partialReports.length})
                          {partialsOpen ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>

                    {partialsOpen && mission.partialReports.length > 0 && (
                      <div className="pt-2 border-t border-[#E2E8E5] space-y-2">
                        {mission.partialReports.map((pr, idx) => (
                          <div
                            key={`${mission.id}_pr_${idx}`}
                            className="text-[11px] bg-white border border-[#E2E8E5] rounded-lg px-3 py-2 space-y-0.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900">
                                Etapa {pr.step} · T{pr.season}·R{pr.round}
                              </span>
                              <span className="font-mono text-emerald-700 tabular-nums shrink-0">
                                {pr.reliability}% conf.
                              </span>
                            </div>
                            <div className="text-slate-700 leading-relaxed">{pr.summary}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Discovered Candidates */}
                <div className="border-t border-[#E2E8E5] bg-[#F8FAF9] p-4 sm:px-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-xs font-bold text-slate-900">
                      Resultados Encontrados ({mission.results.length})
                    </span>
                    <span className="hidden sm:inline text-[11px] text-slate-500">
                      Estimativas progressivas com incerteza
                    </span>
                  </div>

                  {mission.results.length === 0 ? (
                    <div className="text-xs text-slate-500 bg-white border border-[#E2E8E5] rounded-lg p-3.5 leading-relaxed">
                      {mission.status === 'ativa' && mission.completedSteps === 0
                        ? 'Observação iniciada nesta rodada. Avance o calendário para receber os primeiros candidatos.'
                        : 'Nenhum jogador compatível encontrado até esta etapa com os critérios escolhidos.'}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {mission.results.map((cand) => {
                        const player = players[cand.playerId];
                        if (!player) return null;
                        const club = player.clubId ? clubs[player.clubId] : null;
                        const alreadyObserved = observedIds.includes(player.id);
                        const stageLabel =
                          cand.stage === 'completo'
                            ? 'Completo'
                            : cand.stage === 'acompanhamento'
                              ? 'Acompanhamento'
                              : 'Inicial';

                        return (
                          <div
                            key={`${mission.id}_${cand.playerId}`}
                            className="bg-white border border-[#E2E8E5] rounded-xl p-3.5 sm:p-4 space-y-3"
                          >
                            {/* Candidate Identity */}
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-baseline gap-1.5 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => onInspectPlayer(player)}
                                  className="text-sm font-bold text-slate-900 hover:text-emerald-700 cursor-pointer text-left"
                                >
                                  {player.name}
                                </button>
                                <span className="font-mono text-xs font-bold text-emerald-700">
                                  {player.position}
                                </span>
                                <span className="text-[11px] text-slate-500">
                                  · {player.age}a · {club ? club.shortName : 'Livre'}
                                </span>
                              </div>

                              {(cand.originTag === 'promessa' ||
                                cand.originTag === 'livre' ||
                                cand.isExceptionalFind) && (
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold">
                                  {cand.originTag === 'promessa' && (
                                    <span className="text-sky-700">Jovem Promessa</span>
                                  )}
                                  {cand.originTag === 'livre' && (
                                    <span className="text-amber-700">Livre no Mercado</span>
                                  )}
                                  {cand.isExceptionalFind && (
                                    <span className="text-emerald-700 inline-flex items-center gap-1">
                                      <Sparkles className="w-3 h-3 shrink-0" />
                                      Talento de Destaque
                                    </span>
                                  )}
                                </div>
                              )}

                              <div className="text-[11px] text-slate-500 leading-snug">
                                {cand.observedProfile ?? 'Perfil em apuração'} ·{' '}
                                {cand.potentialBand ?? 'Projeção em apuração'}
                              </div>
                            </div>

                            {/* Clean 2-Col Compatibility & Reading Strip */}
                            <div className="grid grid-cols-2 gap-2 bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-2.5 text-xs">
                              <div className="min-w-0">
                                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                                  Compatibilidade
                                </div>
                                <div className="font-mono font-bold text-emerald-700 tabular-nums mt-0.5">
                                  {cand.perceivedFitMin}–{cand.perceivedFitMax}%
                                </div>
                              </div>
                              <div className="min-w-0 text-right">
                                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                                  Estágio / Conf.
                                </div>
                                <div className="font-semibold text-sky-700 truncate mt-0.5">
                                  {stageLabel} ·{' '}
                                  <span className="font-mono tabular-nums">{cand.reliability}%</span>
                                </div>
                              </div>
                            </div>

                            <p className="text-xs text-slate-700 leading-relaxed">
                              {cand.scoutNote}
                            </p>

                            {/* Observed Characteristics */}
                            {cand.observedCharacteristics.length > 0 && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] font-mono tabular-nums">
                                {cand.observedCharacteristics.map((ch) => (
                                  <div
                                    key={ch.id}
                                    className="px-2.5 py-1.5 rounded-lg bg-[#F8FAF9] border border-[#E2E8E5] text-slate-800 flex items-center justify-between gap-2 min-w-0"
                                  >
                                    <span className="font-sans text-slate-600 truncate">
                                      {ch.label}
                                    </span>
                                    <span className="shrink-0">
                                      <strong className="text-emerald-700">
                                        {formatAttributeRange(ch.min, ch.max)}
                                      </strong>{' '}
                                      <span className="font-sans text-slate-500">
                                        ({ch.bandLabel})
                                      </span>
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* Behavioral Info & Responsive Actions */}
                            <div className="pt-2 border-t border-[#EDF2EF] space-y-2.5">
                              {cand.stage === 'completo' && (
                                <div className="text-[11px] text-slate-600 leading-relaxed">
                                  Personalidade:{' '}
                                  <strong className="text-slate-900">
                                    {cand.discoveredPersonality}
                                  </strong>
                                  {cand.discoveredAmbition ? ` · ${cand.discoveredAmbition}` : ''}
                                  {cand.discoveredTraits.length > 0
                                    ? ` · ${cand.discoveredTraits.join(', ')}`
                                    : ''}
                                </div>
                              )}

                              <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    onDeepenCandidateObservation(player.id, mission.id)
                                  }
                                  className={`min-h-[42px] sm:min-h-[34px] px-3 py-2 sm:py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap truncate ${
                                    alreadyObserved
                                      ? 'bg-sky-50 border-sky-200 text-sky-700'
                                      : 'bg-[#F4F7F5] border-[#E2E8E5] text-slate-800 hover:border-sky-400/60'
                                  }`}
                                >
                                  <Eye className="w-3.5 h-3.5 shrink-0" />
                                  <span className="sm:hidden truncate">
                                    {alreadyObserved ? 'Observando' : 'Observar'}
                                  </span>
                                  <span className="hidden sm:inline">
                                    {alreadyObserved
                                      ? 'Em Observação Individual'
                                      : 'Aprofundar Observação'}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onInspectPlayer(player)}
                                  className="min-h-[42px] sm:min-h-[34px] px-3.5 py-2 sm:py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold inline-flex items-center justify-center cursor-pointer whitespace-nowrap"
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
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
