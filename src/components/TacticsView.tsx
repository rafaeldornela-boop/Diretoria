import React, { useMemo, useState } from 'react';
import {
  Club,
  ClubEmployee,
  ClubStaffCoach,
  Fixture,
  Player,
  PlayerRole,
  TacticsConfig,
} from '../types/game';
import {
  computeTacticalMetrics,
  FORMATION_SLOTS,
  getAdjustedSlotCoordinates,
  getPositionFitFactor,
} from '../engine/tacticsEngine';
import { formatTenScale, getTopAttributeHighlights } from '../engine/playerIdentityEngine';
import { MedicalAlertChip, MedicalConditionBadge } from './PlayerMedicalUI';
import {
  buildPlayerMedicalView,
  extractRecentRoundMinutesMap,
  RECOMMENDATION_LABELS,
  type PlayerMedicalView,
} from '../utils/medicalDisplay';
import { Activity, MessageSquare, X } from 'lucide-react';

interface TacticsViewProps {
  season?: number;
  currentRound?: number;
  club: Club;
  squad: Player[];
  playersMap: Record<string, Player>;
  coach: ClubStaffCoach;
  fitnessCoach?: ClubEmployee | null;
  doctor?: ClubEmployee | null;
  physio?: ClubEmployee | null;
  healthParkLevel?: number;
  lastMatchResult?: Fixture | null;
  fixtures?: Fixture[];
  worldSeed?: number;
  delegateCoach: boolean;
  onToggleDelegateCoach: () => void;
  onTalkToCoach: () => void;
  onUpdateTactics: (next: TacticsConfig) => void;
  onPlayMatch: () => void;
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
  season = 1,
  currentRound = 1,
  club,
  squad,
  playersMap,
  coach,
  fitnessCoach = null,
  doctor = null,
  physio = null,
  healthParkLevel = 0,
  lastMatchResult = null,
  fixtures,
  worldSeed,
  onTalkToCoach,
  onUpdateTactics,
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

  const medicalViews = useMemo(() => {
    const recentMinutes = extractRecentRoundMinutesMap({
      lastMatchResult,
      fixtures,
      clubId: club.id,
      season,
      currentRound,
    });
    const map = new Map<string, PlayerMedicalView>();
    for (const p of squad) {
      map.set(
        p.id,
        buildPlayerMedicalView({
          player: p,
          clubId: club.id,
          season,
          round: currentRound,
          trainingLevel: club.facilities?.training ?? 2,
          healthParkLevel,
          fitnessCoach,
          doctor,
          physio,
          coach,
          recentMatchMinutes: recentMinutes[p.id] ?? 0,
          worldSeed,
        }),
      );
    }
    return map;
  }, [squad, club, season, currentRound, healthParkLevel, fitnessCoach, doctor, physio, coach, lastMatchResult, fixtures, worldSeed]);

  const slotCoords = useMemo(
    () => slots.map((s) => getAdjustedSlotCoordinates(s, tactics)),
    [slots, tactics],
  );

  const handleSlotClick = (slotIdx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedSlotIdx((prev) => (prev === slotIdx ? null : slotIdx));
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
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Diretrizes Táticas · CEO & Comissão Técnica
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onTalkToCoach}
            className="px-3.5 py-2 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-xs font-semibold text-slate-900 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <MessageSquare className="w-3.5 h-3.5 text-emerald-700" />
            Conversar com {coach.name}
          </button>
        </div>
      </div>

      {/* Main Tactical Workbench */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Interactive 2D Pitch + Passing Network + Zone Projection */}
        <div className="xl:col-span-5 bg-white border border-[#E2E8E5] rounded-xl p-4">

          {/* Interactive SVG Pitch (Vertical orientation: own goal bottom, attacking top) */}
          <div
            onClick={() => setSelectedSlotIdx(null)}
            className="relative rounded-xl border border-[#CBD5D0] bg-[#144724]"
          >
            <div className="rounded-xl overflow-hidden">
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
            </div>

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
              const medView = player ? medicalViews.get(player.id) : undefined;
              const dotColor = medView?.hasUnavailableInjury
                ? 'bg-rose-500 border-white'
                : medView?.badge.kind === 'confirmed_discomfort' || medView?.badge.kind === 'risk'
                  ? 'bg-amber-400 border-white'
                  : medView?.badge.kind === 'divergence'
                    ? 'bg-indigo-400 border-white'
                    : null;

              return (
                <button
                  key={slot.slotIndex}
                  type="button"
                  onClick={(e) => handleSlotClick(idx, e)}
                  aria-expanded={isSelected}
                  style={{
                    left: `${leftPct}%`,
                    top: `${topPct}%`,
                    transform: 'translate(-50%, -50%)',
                  }}
                  className={`absolute flex flex-col items-center group cursor-pointer focus:outline-none ${
                    isSelected ? 'z-20' : 'z-10'
                  }`}
                  title={
                    player
                      ? `${player.name} (${player.position} · ${player.playingProfile}${topSkill ? ` · ${topSkill.label} ${formatTenScale(topSkill.value)}` : ''}${medView?.badge.title ? ` · ${medView.badge.title}` : ''})`
                      : slot.label
                  }
                >
                  <div className="relative">
                    <div
                      className={`w-9 h-9 rounded-full flex items-center justify-center font-mono text-[11px] font-bold border-2 shadow-lg transition-transform ${
                        isSelected
                          ? 'scale-115 border-amber-400 bg-amber-500 text-slate-950'
                          : medView?.hasUnavailableInjury
                            ? 'border-rose-400 bg-[#F4F7F5] text-slate-900'
                            : fit < 0.85
                              ? 'border-amber-400 bg-white text-amber-700'
                              : 'border-white bg-[#F4F7F5] text-slate-900 group-hover:scale-105'
                      }`}
                      style={{
                        backgroundColor: isSelected ? undefined : club.primaryColor,
                      }}
                    >
                      {player ? player.position : slot.label}
                    </div>
                    {dotColor && (
                      <span
                        aria-label={medView?.badge.label}
                        className={`w-2.5 h-2.5 rounded-full border ${dotColor} absolute -top-0.5 -right-0.5 shadow-sm`}
                      />
                    )}
                  </div>
                  <span className="mt-0.5 px-1.5 py-0.5 rounded bg-slate-900/90 text-[11px] font-semibold text-white whitespace-nowrap max-w-[78px] truncate">
                    {player ? player.name.split(' ').slice(-1)[0] : slot.label}
                  </span>
                </button>
              );
            })}

            {/* Touch-Friendly Starter Tooltip */}
            {selectedSlotIdx !== null && (() => {
              const slot = slots[selectedSlotIdx];
              const pid = tactics.starterIds[selectedSlotIdx];
              const player = playersMap[pid];
              const coords = slotCoords[selectedSlotIdx];
              if (!slot || !player || !coords) return null;

              const leftPct = coords.y;
              const topPct = 100 - coords.x;
              const showBelow = topPct < 34;
              const topSkills = getTopAttributeHighlights(player, 2);
              const avgRating =
                player.seasonStats.ratingCount > 0
                  ? (player.seasonStats.ratingSum / player.seasonStats.ratingCount)
                      .toFixed(1)
                      .replace('.', ',')
                  : null;
              const characteristic =
                player.specialTraits?.[0] || player.trait || null;

              const horizontalStyle: React.CSSProperties =
                leftPct < 30
                  ? { left: '8px' }
                  : leftPct > 70
                    ? { right: '8px' }
                    : { left: `${leftPct}%`, transform: 'translateX(-50%)' };

              const verticalStyle: React.CSSProperties = showBelow
                ? { top: `calc(${topPct}% + 32px)` }
                : { bottom: `calc(${100 - topPct}% + 28px)` };

              return (
                <div
                  role="dialog"
                  aria-label={`Detalhes de ${player.name}`}
                  onClick={(e) => e.stopPropagation()}
                  style={{ ...horizontalStyle, ...verticalStyle }}
                  className="absolute z-30 w-[232px] max-w-[calc(100%-16px)] rounded-xl bg-slate-950/95 border border-emerald-400/40 text-white shadow-xl backdrop-blur-sm p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-mono text-[10px] font-bold shrink-0">
                          {player.position}
                        </span>
                        <span className="text-xs font-bold text-white truncate">
                          {player.name}
                        </span>
                      </div>
                      <div className="text-[11px] text-emerald-300 font-medium mt-0.5 leading-snug">
                        {player.playingProfile}
                      </div>
                      {characteristic && (
                        <div className="text-[10px] text-slate-300 leading-snug mt-0.5">
                          Característica: <span className="text-amber-300 font-medium">{characteristic}</span>
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedSlotIdx(null)}
                      aria-label="Fechar detalhes do jogador"
                      className="p-1 -mr-1 -mt-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="pt-2 border-t border-white/10 grid grid-cols-2 gap-1.5">
                    {topSkills.map((skill) => (
                      <div
                        key={skill.key}
                        className="rounded-lg bg-white/[0.06] px-2 py-1.5 flex items-center justify-between gap-1"
                      >
                        <span className="text-[10px] text-slate-300 truncate">
                          {skill.label}
                        </span>
                        <span className="font-mono text-xs font-bold text-emerald-300 tabular-nums shrink-0">
                          {formatTenScale(skill.value)}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[10px] text-slate-300 font-mono tabular-nums">
                    <span>
                      Nota:{' '}
                      <strong className="text-amber-300">
                        {avgRating ?? '—'}
                      </strong>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      Condição:{' '}
                      {(() => {
                        const mv = medicalViews.get(player.id);
                        return mv ? (
                          <MedicalConditionBadge view={mv} surface="dark" className="text-[10px]" />
                        ) : (
                          '—'
                        );
                      })()}
                    </span>
                  </div>
                  {(() => {
                    const mv = medicalViews.get(player.id);
                    if (!mv || !mv.needsAttention) return null;
                    return (
                      <div className="pt-1.5 border-t border-white/10 space-y-1 text-[10px]">
                        <div className="flex items-center justify-between gap-1.5">
                          <MedicalAlertChip view={mv} surface="dark" />
                          <span className="text-slate-300 truncate">
                            {RECOMMENDATION_LABELS[mv.medicalAssessment.recommendation]}
                          </span>
                        </div>
                        {mv.medicalAssessment.confirmedInjury?.estimatedReturn && (
                          <div className="text-rose-200 leading-snug">
                            {mv.medicalAssessment.confirmedInjury.estimatedReturn.label}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              );
            })()}
          </div>

          <div className="flex items-center justify-between gap-2 mt-3 text-xs">
            <button
              type="button"
              onClick={() => setShowPassingNetwork((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                showPassingNetwork
                  ? 'bg-[#0F764A]/20 border-emerald-200 text-emerald-300'
                  : 'bg-[#F4F7F5] border-[#E2E8E5] text-slate-500'
              }`}
            >
              Rede de Passes
            </button>
            <button
              type="button"
              onClick={() => setShowZoneOverlay((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                showZoneOverlay
                  ? 'bg-sky-50 border-sky-200 text-sky-700'
                  : 'bg-[#F4F7F5] border-[#E2E8E5] text-slate-500'
              }`}
            >
              Zonas de Domínio
            </button>
          </div>
        </div>

        {/* Right: Bench & Reserves above Real-Time Tactical Performance */}
        <div className="xl:col-span-7 space-y-4">
          {/* Bench & Reserves */}
          <div className="bg-white border border-[#E2E8E5] rounded-xl p-4">
            <div className="text-xs font-semibold text-slate-900 mb-2.5">
              Banco & Reservas {selectedSlotIdx !== null ? '(Clique para entrar)' : ''}
            </div>
            <div className="space-y-1.5 max-h-[240px] overflow-y-auto pr-1">
              {reservePool.map((p) => {
                const topSkill = getTopAttributeHighlights(p, 1)[0];
                const medView = medicalViews.get(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={selectedSlotIdx === null}
                    onClick={() => handleBenchSwap(p.id)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border hover:border-emerald-500/60 disabled:opacity-75 text-xs cursor-pointer transition-colors ${
                      medView?.hasUnavailableInjury
                        ? 'bg-rose-50/60 border-rose-200'
                        : 'bg-[#F4F7F5] border-[#E2E8E5]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[11px] text-slate-500 w-7 text-left shrink-0">
                        {p.position}
                      </span>
                      <div className="min-w-0 text-left">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-slate-900 font-medium truncate">{p.name}</span>
                          {medView && <MedicalAlertChip view={medView} surface="light" compact />}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate flex items-center gap-1.5">
                          <span className="truncate">{p.playingProfile}</span>
                          {medView && (
                            <>
                              <span>·</span>
                              <MedicalConditionBadge view={medView} surface="light" className="text-[10px]" />
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                    <span className="font-mono text-[11px] font-semibold text-emerald-700 tabular-nums shrink-0">
                      {topSkill ? formatTenScale(topSkill.value) : '—'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tactical Performance */}
          <div className="bg-white border border-[#E2E8E5] rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <Activity className="w-4 h-4 text-emerald-700" />
                Desempenho Tático
              </h2>
              <span className="font-mono text-xs font-bold text-emerald-700 tabular-nums">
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
                    <span className="text-slate-700">{m.label}</span>
                    <span className="font-mono font-bold text-slate-900 tabular-nums">
                      {m.val}{m.suffix || ''}
                    </span>
                  </div>
                  <div className="h-2 bg-[#F4F7F5] rounded-full overflow-hidden">
                    <div className={`h-full ${m.color} transition-all duration-200`} style={{ width: `${m.val}%` }} />
                  </div>
                </div>
              ))}
            </div>

            {/* Zone Dominance Distribution */}
            <div className="pt-2 border-t border-[#E2E8E5]">
              <div className="text-xs text-slate-500 mb-1.5">
                Ocupação por Terço de Campo
              </div>
              <div className="h-3 rounded-full overflow-hidden flex bg-[#F4F7F5] mb-1.5">
                <div className="bg-amber-500" style={{ width: `${metrics.zoneControl.defensiveThird}%` }} />
                <div className="bg-sky-500" style={{ width: `${metrics.zoneControl.middleThird}%` }} />
                <div className="bg-emerald-500" style={{ width: `${metrics.zoneControl.attackingThird}%` }} />
              </div>
              <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-500">
                <span>Def {metrics.zoneControl.defensiveThird}%</span>
                <span>Meio {metrics.zoneControl.middleThird}%</span>
                <span>Atq {metrics.zoneControl.attackingThird}%</span>
              </div>
            </div>
          </div>

          {/* Selected Player Role Config */}
          {selectedSlotIdx !== null && (
            <div className="bg-white border border-amber-200 rounded-xl p-4">
              <div className="text-xs text-amber-700 font-semibold mb-1">
                Função Individual · {slots[selectedSlotIdx].label}
              </div>
              <div className="text-sm font-bold text-slate-900 mb-0.5">
                {playersMap[tactics.starterIds[selectedSlotIdx]]?.name}
              </div>
              <div className="text-[11px] text-slate-500 mb-2">
                Perfil natural: <span className="text-emerald-700 font-medium">{playersMap[tactics.starterIds[selectedSlotIdx]]?.playingProfile}</span>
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
                className="w-full bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3 py-2 text-xs text-slate-900"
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
      </div>
    </div>
  );
};
