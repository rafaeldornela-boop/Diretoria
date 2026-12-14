import React, { useMemo, useState } from 'react';
import {
  Club,
  ClubStaffCoach,
  DefensiveLine,
  FormationKey,
  Mentality,
  PassingStyle,
  Player,
  PlayerRole,
  PressingStyle,
  TacticsConfig,
  TempoStyle,
  WidthStyle,
} from '../types/game';
import {
  autoPickBestLineup,
  computeTacticalMetrics,
  FORMATION_SLOTS,
  getAdjustedSlotCoordinates,
  getPositionFitFactor,
} from '../engine/tacticsEngine';
import { formatTenScale, getTopAttributeHighlights } from '../engine/playerIdentityEngine';
import { Sparkles, Play, Activity, MessageSquare } from 'lucide-react';

interface TacticsViewProps {
  club: Club;
  squad: Player[];
  playersMap: Record<string, Player>;
  coach: ClubStaffCoach;
  delegateCoach: boolean;
  onToggleDelegateCoach: () => void;
  onTalkToCoach: () => void;
  onUpdateTactics: (next: TacticsConfig) => void;
  onStartMatch3D: () => void;
}

const ALL_ROLES: PlayerRole[] = [
  'Goleiro Líbero',
  'Zagueiro Construtor',
  'Zagueiro Rebatedor',
  'Lateral Ofensivo',
  'Ala Invertido',
  'Volante Primeiro',
  'Box-to-Box',
  'Armador Avançado',
  'Ponta Invertido',
  'Extremo Clássico',
  'Falso 9',
  'Centroavante Fixo',
];

export const TacticsView: React.FC<TacticsViewProps> = ({
  club,
  squad,
  playersMap,
  coach,
  delegateCoach,
  onToggleDelegateCoach,
  onTalkToCoach,
  onUpdateTactics,
  onStartMatch3D,
}) => {
  const tactics = club.tactics;
  const [selectedSlotIdx, setSelectedSlotIdx] = useState<number | null>(null);
  const [showPassingNetwork, setShowPassingNetwork] = useState<boolean>(true);
  const [showZoneOverlay, setShowZoneOverlay] = useState<boolean>(true);

  const slots = FORMATION_SLOTS[tactics.formation];
  const metrics = useMemo(
    () => computeTacticalMetrics(tactics, playersMap),
    [tactics, playersMap],
  );

  const slotCoords = useMemo(
    () => slots.map((s) => getAdjustedSlotCoordinates(s, tactics)),
    [slots, tactics],
  );

  const handleFormationChange = (formation: FormationKey) => {
    const newRoles: Record<number, PlayerRole> = {};
    FORMATION_SLOTS[formation].forEach((s, idx) => {
      newRoles[idx] = s.defaultRole;
    });
    const best = autoPickBestLineup(squad, formation);
    onUpdateTactics({
      ...tactics,
      formation,
      starterIds: best.starterIds,
      benchIds: best.benchIds,
      slotRoles: newRoles,
    });
    setSelectedSlotIdx(null);
  };

  const handleAutoPick = () => {
    const best = autoPickBestLineup(squad, tactics.formation);
    onUpdateTactics({
      ...tactics,
      starterIds: best.starterIds,
      benchIds: best.benchIds,
    });
    setSelectedSlotIdx(null);
  };

  const handleSlotClick = (slotIdx: number) => {
    if (selectedSlotIdx === null) {
      setSelectedSlotIdx(slotIdx);
      return;
    }
    if (selectedSlotIdx === slotIdx) {
      setSelectedSlotIdx(null);
      return;
    }
    const nextStarters = [...tactics.starterIds];
    const tmp = nextStarters[selectedSlotIdx];
    nextStarters[selectedSlotIdx] = nextStarters[slotIdx];
    nextStarters[slotIdx] = tmp;
    onUpdateTactics({ ...tactics, starterIds: nextStarters });
    setSelectedSlotIdx(null);
  };

  const handleBenchSwap = (benchPlayerId: string) => {
    if (selectedSlotIdx === null) return;
    const nextStarters = [...tactics.starterIds];
    const outgoingId = nextStarters[selectedSlotIdx];
    nextStarters[selectedSlotIdx] = benchPlayerId;
    const nextBench = tactics.benchIds.map((id) => (id === benchPlayerId ? outgoingId : id));
    onUpdateTactics({ ...tactics, starterIds: nextStarters, benchIds: nextBench });
    setSelectedSlotIdx(null);
  };

  const starterSet = new Set(tactics.starterIds);
  const reservePool = squad.filter((p) => !starterSet.has(p.id));

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">
            Diretrizes Táticas · Presidência & Comissão Técnica
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            O técnico {coach.name} ({coach.style}) comanda a equipe em campo. Como Presidente, você pode deixá-lo autônomo ou intervir na filosofia e escalação.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onTalkToCoach}
            className="px-3.5 py-2 rounded-lg bg-[#19232E] hover:bg-[#22303F] border border-white/10 text-xs font-semibold text-slate-100 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
            Conversar com {coach.name}
          </button>
          <button
            type="button"
            onClick={handleAutoPick}
            className="px-3.5 py-2 rounded-lg bg-[#19232E] hover:bg-[#22303F] border border-white/10 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
            Escalação Ideal
          </button>
          <button
            type="button"
            onClick={onStartMatch3D}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            Assistir em 3D
          </button>
        </div>
      </div>

      {/* Coach Autonomy Governance Strip */}
      <div className="bg-[#121A22] border border-white/10 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="text-slate-300">
          Status da Comissão Técnica:{' '}
          <strong className={delegateCoach ? 'text-emerald-400' : 'text-amber-300'}>
            {delegateCoach
              ? `Autonomia Ativa — ${coach.name} define automaticamente os 11 titulares no ${coach.preferredFormation}`
              : 'Intervenção Presidencial — Sua escalação manual abaixo será usada na próxima partida'}
          </strong>
        </div>
        <button
          type="button"
          onClick={onToggleDelegateCoach}
          className="px-3 py-1.5 rounded-lg bg-[#19232E] hover:bg-[#22303F] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer whitespace-nowrap"
        >
          {delegateCoach ? 'Intervir Manualmente' : 'Devolver Autonomia ao Técnico'}
        </button>
      </div>

      {/* Main 3-Column Tactical Workbench */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Interactive 2D Pitch + Passing Network + Zone Projection */}
        <div className="xl:col-span-5 bg-[#121A22] border border-white/10 rounded-xl p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              {(Object.keys(FORMATION_SLOTS) as FormationKey[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => handleFormationChange(f)}
                  className={`px-2.5 py-1 text-xs font-mono font-semibold rounded-md cursor-pointer transition-colors ${
                    tactics.formation === f
                      ? 'bg-emerald-600 text-white'
                      : 'bg-[#0B1117] text-slate-300 hover:bg-[#19232E]'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          {/* Interactive SVG Pitch (Vertical orientation: own goal bottom, attacking top) */}
          <div className="relative rounded-xl overflow-hidden border border-white/15 bg-[#144724]">
            <svg viewBox="0 0 360 500" className="w-full h-auto block">
              {/* Turf Stripes */}
              {Array.from({ length: 10 }).map((_, idx) => (
                <rect
                  key={idx}
                  x={0}
                  y={idx * 50}
                  width={360}
                  height={50}
                  fill={idx % 2 === 0 ? '#17542B' : '#1B5E31'}
                />
              ))}

              {/* Zone Dominance Overlay */}
              {showZoneOverlay && (
                <>
                  <rect
                    x={16}
                    y={16}
                    width={328}
                    height={156}
                    fill="#10B981"
                    fillOpacity={(metrics.zoneControl.attackingThird - 15) * 0.009}
                  />
                  <rect
                    x={16}
                    y={172}
                    width={328}
                    height={156}
                    fill="#38BDF8"
                    fillOpacity={(metrics.zoneControl.middleThird - 25) * 0.006}
                  />
                  <rect
                    x={16}
                    y={328}
                    width={328}
                    height={156}
                    fill="#F59E0B"
                    fillOpacity={(metrics.zoneControl.defensiveThird - 15) * 0.008}
                  />
                </>
              )}

              {/* Pitch Chalk Lines */}
              <g stroke="rgba(255,255,255,0.55)" strokeWidth="1.5" fill="none">
                <rect x={16} y={16} width={328} height={468} />
                <line x1={16} y1={250} x2={344} y2={250} />
                <circle cx={180} cy={250} r={44} />
                <circle cx={180} cy={250} r={2.5} fill="#FFF" />
                {/* Top (Attacking) box */}
                <rect x={92} y={16} width={176} height={68} />
                <rect x={132} y={16} width={96} height={24} />
                {/* Bottom (Own) box */}
                <rect x={92} y={416} width={176} height={68} />
                <rect x={132} y={460} width={96} height={24} />
              </g>

              {/* Passing Network Overlay */}
              {showPassingNetwork &&
                metrics.passingLinks.map((link, idx) => {
                  const a = slotCoords[link.fromSlot];
                  const b = slotCoords[link.toSlot];
                  if (!a || !b) return null;
                  const ax = (a.y / 100) * 328 + 16;
                  const ay = 484 - (a.x / 100) * 468;
                  const bx = (b.y / 100) * 328 + 16;
                  const by = 484 - (b.x / 100) * 468;
                  return (
                    <line
                      key={idx}
                      x1={ax}
                      y1={ay}
                      x2={bx}
                      y2={by}
                      stroke="#A7F3D0"
                      strokeOpacity={Math.max(0.18, link.strength / 140)}
                      strokeWidth={Math.max(1, link.strength / 30)}
                      strokeDasharray="4 3"
                    />
                  );
                })}
            </svg>

            {/* Interactive DOM Player Nodes over Pitch */}
            {slots.map((slot, idx) => {
              const pid = tactics.starterIds[idx];
              const player = playersMap[pid];
              const coords = slotCoords[idx];
              const leftPct = coords.y;
              const topPct = 100 - coords.x;
              const fit = player ? getPositionFitFactor(player, slot.position) : 1;
              const isSelected = selectedSlotIdx === idx;
              const topSkill = player ? getTopAttributeHighlights(player, 1)[0] : null;

              return (
                <button
                  key={slot.slotIndex}
                  type="button"
                  onClick={() => handleSlotClick(idx)}
                  style={{
                    left: `${leftPct}%`,
                    top: `${topPct}%`,
                    transform: 'translate(-50%, -50%)',
                  }}
                  className={`absolute flex flex-col items-center group cursor-pointer focus:outline-none`}
                  title={
                    player
                      ? `${player.name} (${player.position} · ${player.playingProfile}${topSkill ? ` · ${topSkill.label} ${formatTenScale(topSkill.value)}` : ''})`
                      : slot.label
                  }
                >
                  <div
                    className={`w-9 h-9 rounded-full flex items-center justify-center font-mono text-[11px] font-bold border-2 shadow-lg transition-transform ${
                      isSelected
                        ? 'scale-115 border-amber-400 bg-amber-500 text-slate-950'
                        : fit < 0.85
                          ? 'border-amber-400 bg-[#121A22] text-amber-300'
                          : 'border-white bg-[#0B1117] text-white group-hover:scale-105'
                    }`}
                    style={{
                      backgroundColor: isSelected ? undefined : club.primaryColor,
                    }}
                  >
                    {player ? player.position : slot.label}
                  </div>
                  <span className="mt-0.5 px-1.5 py-0.5 rounded bg-[#09111A]/90 text-[10px] font-semibold text-white whitespace-nowrap max-w-[78px] truncate">
                    {player ? player.name.split(' ').slice(-1)[0] : slot.label}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 mt-3 text-xs">
            <button
              type="button"
              onClick={() => setShowPassingNetwork((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                showPassingNetwork
                  ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-300'
                  : 'bg-[#0B1117] border-white/10 text-slate-400'
              }`}
            >
              Rede de Passes
            </button>
            <button
              type="button"
              onClick={() => setShowZoneOverlay((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                showZoneOverlay
                  ? 'bg-sky-600/20 border-sky-500/50 text-sky-300'
                  : 'bg-[#0B1117] border-white/10 text-slate-400'
              }`}
            >
              Zonas de Domínio
            </button>
          </div>
        </div>

        {/* Middle: Tactical Instructions & Selected Slot Role */}
        <div className="xl:col-span-4 space-y-4">
          <div className="bg-[#121A22] border border-white/10 rounded-xl p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-white">
              Instruções Coletivas
            </h2>

            <div>
              <div className="text-xs text-slate-400 mb-1.5">Mentalidade da Equipe</div>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'defensiva', label: 'Defensiva' },
                    { id: 'equilibrada', label: 'Equilibrada' },
                    { id: 'ofensiva', label: 'Ofensiva' },
                    { id: 'pressao_total', label: 'Pressão Total' },
                  ] as Array<{ id: Mentality; label: string }>
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onUpdateTactics({ ...tactics, mentality: m.id })}
                    className={`px-3 py-2 text-xs font-semibold rounded-lg border cursor-pointer ${
                      tactics.mentality === m.id
                        ? 'bg-emerald-600 border-emerald-500 text-white'
                        : 'bg-[#0B1117] border-white/10 text-slate-300 hover:bg-[#19232E]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-400 mb-1.5">Altura da Linha Defensiva</div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'baixa', label: 'Baixa' },
                    { id: 'media', label: 'Média' },
                    { id: 'alta', label: 'Alta' },
                  ] as Array<{ id: DefensiveLine; label: string }>
                ).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onUpdateTactics({ ...tactics, defensiveLine: d.id })}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                      tactics.defensiveLine === d.id
                        ? 'bg-emerald-600 border-emerald-500 text-white'
                        : 'bg-[#0B1117] border-white/10 text-slate-300 hover:bg-[#19232E]'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-400 mb-1.5">Intensidade de Marcação</div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'contencao', label: 'Contenção' },
                    { id: 'padrao', label: 'Padrão' },
                    { id: 'gegenpress', label: 'Gegenpress' },
                  ] as Array<{ id: PressingStyle; label: string }>
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onUpdateTactics({ ...tactics, pressing: p.id })}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                      tactics.pressing === p.id
                        ? 'bg-emerald-600 border-emerald-500 text-white'
                        : 'bg-[#0B1117] border-white/10 text-slate-300 hover:bg-[#19232E]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-400 mb-1.5">Estilo de Passe & Largura</div>
              <div className="grid grid-cols-3 gap-1.5 mb-2">
                {(
                  [
                    { id: 'curto', label: 'Curto' },
                    { id: 'misto', label: 'Misto' },
                    { id: 'direto', label: 'Direto' },
                  ] as Array<{ id: PassingStyle; label: string }>
                ).map((ps) => (
                  <button
                    key={ps.id}
                    type="button"
                    onClick={() => onUpdateTactics({ ...tactics, passingStyle: ps.id })}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                      tactics.passingStyle === ps.id
                        ? 'bg-emerald-600 border-emerald-500 text-white'
                        : 'bg-[#0B1117] border-white/10 text-slate-300 hover:bg-[#19232E]'
                    }`}
                  >
                    {ps.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'estreita', label: 'Estreita' },
                    { id: 'equilibrada', label: 'Equilibrada' },
                    { id: 'larga', label: 'Larga' },
                  ] as Array<{ id: WidthStyle; label: string }>
                ).map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => onUpdateTactics({ ...tactics, width: w.id })}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                      tactics.width === w.id
                        ? 'bg-sky-600 border-sky-500 text-white'
                        : 'bg-[#0B1117] border-white/10 text-slate-300 hover:bg-[#19232E]'
                    }`}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-400 mb-1.5">Ritmo de Transição</div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'lento', label: 'Cadenciado' },
                    { id: 'padrao', label: 'Equilibrado' },
                    { id: 'veloz', label: 'Veloz' },
                  ] as Array<{ id: TempoStyle; label: string }>
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onUpdateTactics({ ...tactics, tempo: t.id })}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                      tactics.tempo === t.id
                        ? 'bg-emerald-600 border-emerald-500 text-white'
                        : 'bg-[#0B1117] border-white/10 text-slate-300 hover:bg-[#19232E]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Selected Player Role Config */}
          {selectedSlotIdx !== null && (
            <div className="bg-[#121A22] border border-amber-500/40 rounded-xl p-4">
              <div className="text-xs text-amber-400 font-semibold mb-1">
                Função Individual · {slots[selectedSlotIdx].label}
              </div>
              <div className="text-sm font-bold text-white mb-0.5">
                {playersMap[tactics.starterIds[selectedSlotIdx]]?.name}
              </div>
              <div className="text-[11px] text-slate-400 mb-2">
                Perfil natural: <span className="text-emerald-300 font-medium">{playersMap[tactics.starterIds[selectedSlotIdx]]?.playingProfile}</span>
              </div>
              <select
                value={tactics.slotRoles[selectedSlotIdx] || slots[selectedSlotIdx].defaultRole}
                onChange={(e) =>
                  onUpdateTactics({
                    ...tactics,
                    slotRoles: {
                      ...tactics.slotRoles,
                      [selectedSlotIdx]: e.target.value as PlayerRole,
                    },
                  })
                }
                aria-label="Selecionar função do jogador"
                className="w-full bg-[#0B1117] border border-white/12 rounded-lg px-3 py-2 text-xs text-white"
              >
                {ALL_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Right: Real-Time Tactical Performance Visualizer & Bench */}
        <div className="xl:col-span-3 space-y-4">
          <div className="bg-[#121A22] border border-white/10 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-white flex items-center gap-2">
                <Activity className="w-4 h-4 text-emerald-400" />
                Desempenho Tático
              </h2>
              <span className="font-mono text-xs font-bold text-emerald-400 tabular-nums">
                {metrics.tacticalFit}% Encaixe
              </span>
            </div>

            {/* Tactical Bars */}
            <div className="space-y-2.5 text-xs">
              {[
                { label: 'Poder Ofensivo', val: metrics.attackPower, color: 'bg-emerald-500' },
                { label: 'Controle de Meio', val: metrics.midfieldControl, color: 'bg-sky-500' },
                { label: 'Solidez Defensiva', val: metrics.defenseSolidity, color: 'bg-indigo-500' },
                { label: 'Pressão Pós-Perda', val: metrics.pressingIntensity, color: 'bg-amber-500' },
                { label: 'Compactação', val: metrics.compactness, color: 'bg-teal-500' },
                { label: 'Posse Projetada', val: metrics.expectedPossession, color: 'bg-emerald-400', suffix: '%' },
              ].map((m) => (
                <div key={m.label}>
                  <div className="flex justify-between mb-1">
                    <span className="text-slate-300">{m.label}</span>
                    <span className="font-mono font-bold text-white tabular-nums">
                      {m.val}{m.suffix || ''}
                    </span>
                  </div>
                  <div className="h-2 bg-[#0B1117] rounded-full overflow-hidden">
                    <div className={`h-full ${m.color} transition-all duration-200`} style={{ width: `${m.val}%` }} />
                  </div>
                </div>
              ))}
            </div>

            {/* Zone Dominance Distribution */}
            <div className="pt-2 border-t border-white/8">
              <div className="text-xs text-slate-400 mb-1.5">
                Ocupação por Terço de Campo
              </div>
              <div className="h-3 rounded-full overflow-hidden flex bg-[#0B1117] mb-1.5">
                <div className="bg-amber-500" style={{ width: `${metrics.zoneControl.defensiveThird}%` }} />
                <div className="bg-sky-500" style={{ width: `${metrics.zoneControl.middleThird}%` }} />
                <div className="bg-emerald-500" style={{ width: `${metrics.zoneControl.attackingThird}%` }} />
              </div>
              <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-400">
                <span>Def {metrics.zoneControl.defensiveThird}%</span>
                <span>Meio {metrics.zoneControl.middleThird}%</span>
                <span>Atq {metrics.zoneControl.attackingThird}%</span>
              </div>
            </div>
          </div>

          {/* Bench & Reserves */}
          <div className="bg-[#121A22] border border-white/10 rounded-xl p-4">
            <div className="text-xs font-semibold text-white mb-2.5">
              Banco & Reservas {selectedSlotIdx !== null ? '(Clique para entrar)' : ''}
            </div>
            <div className="space-y-1.5 max-h-[240px] overflow-y-auto pr-1">
              {reservePool.map((p) => {
                const topSkill = getTopAttributeHighlights(p, 1)[0];
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={selectedSlotIdx === null}
                    onClick={() => handleBenchSwap(p.id)}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0B1117] border border-white/8 hover:border-emerald-500/60 disabled:opacity-75 text-xs cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[11px] text-slate-400 w-7 text-left shrink-0">
                        {p.position}
                      </span>
                      <div className="min-w-0 text-left">
                        <div className="text-slate-100 font-medium truncate">{p.name}</div>
                        <div className="text-[10px] text-slate-500 truncate">{p.playingProfile}</div>
                      </div>
                    </div>
                    <span className="font-mono text-[11px] font-semibold text-emerald-400 tabular-nums shrink-0">
                      {topSkill ? formatTenScale(topSkill.value) : '—'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
