import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  CheckCircle2,
  FastForward,
  FileBarChart2,
  Pause,
  Play,
  ShieldAlert,
  SkipForward,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { Club, Fixture, GameState, MatchEvent, MatchReport } from '../types/game';
import {
  buildLiveMatchSnapshotAtMinute,
  extractPresentedCoachDecisions,
  type PresentedCoachDecision,
} from '../engine/matchPresentationHelper';
import { ClubCrest } from './ClubCrest';

interface LiveMatchViewProps {
  state: GameState;
  fixture: Fixture | null;
  onOpenFullReport: (fixtureId: string) => void;
  onFinishToHub: () => void;
  onMinuteChange?: (minute: number) => void;
}

function toPitchX(x: number): number {
  const clamped = Math.max(3, Math.min(97, x));
  return 18 + (clamped / 100) * 564;
}

function toPitchY(y: number): number {
  const clamped = Math.max(4, Math.min(96, y));
  return 18 + (clamped / 100) * 344;
}

function shortPlayerLabel(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length <= 1) return name.slice(0, 10);
  return parts[parts.length - 1].slice(0, 10);
}

function isRelevantLiveEvent(ev: MatchEvent): boolean {
  return (
    ev.type === 'goal' ||
    ev.type === 'yellow_card' ||
    ev.type === 'red_card' ||
    ev.type === 'substitution' ||
    ev.type === 'injury' ||
    ev.type === 'penalty_awarded' ||
    ev.type === 'penalty_missed' ||
    ev.type === 'goal_disallowed' ||
    ev.type === 'big_chance_missed' ||
    ev.type === 'shot_saved' ||
    ev.type === 'controversy'
  );
}

function eventBadge(ev: MatchEvent): { label: string; className: string } {
  switch (ev.type) {
    case 'goal':
      return { label: 'GOL', className: 'bg-[#0F764A] text-white' };
    case 'yellow_card':
      return { label: 'CA', className: 'bg-amber-400 text-slate-900' };
    case 'red_card':
      return { label: 'CV', className: 'bg-rose-600 text-white' };
    case 'substitution':
      return { label: 'SUB', className: 'bg-sky-100 text-sky-800' };
    case 'injury':
      return { label: 'LES', className: 'bg-rose-100 text-rose-800' };
    case 'penalty_awarded':
    case 'penalty_missed':
      return { label: 'PEN', className: 'bg-amber-100 text-amber-900' };
    case 'shot_saved':
      return { label: 'DEF', className: 'bg-emerald-100 text-emerald-800' };
    case 'big_chance_missed':
      return { label: 'CHANCE', className: 'bg-slate-200 text-slate-800' };
    default:
      return { label: 'LANCE', className: 'bg-slate-100 text-slate-700' };
  }
}

export const LiveMatchView: React.FC<LiveMatchViewProps> = ({
  state,
  fixture,
  onOpenFullReport,
  onFinishToHub,
  onMinuteChange,
}) => {
  const resolvedFixture = fixture ?? state.lastMatchResult ?? null;
  const report: MatchReport | undefined = resolvedFixture?.report;

  const [minute, setMinute] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [speed, setSpeed] = useState<1 | 2 | 4>(2);
  const [mobileFeedTab, setMobileFeedTab] = useState<'events' | 'coaches'>('events');

  // Reset clock when fixture changes
  useEffect(() => {
    setMinute(0);
    setIsPlaying(true);
  }, [resolvedFixture?.id]);

  useEffect(() => {
    onMinuteChange?.(minute);
  }, [minute, onMinuteChange]);

  useEffect(() => {
    if (!isPlaying || !report) return;
    if (minute >= 90) {
      setIsPlaying(false);
      return;
    }
    const intervalMs = speed === 4 ? 95 : speed === 2 ? 190 : 360;
    const timer = window.setInterval(() => {
      setMinute((prev) => {
        if (prev >= 90) {
          setIsPlaying(false);
          return 90;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, speed, minute, report]);

  const allDecisions = useMemo<PresentedCoachDecision[]>(
    () => (report ? extractPresentedCoachDecisions(report) : []),
    [report],
  );

  const snapshot = useMemo(() => {
    if (!report) return null;
    return buildLiveMatchSnapshotAtMinute(report, minute, allDecisions);
  }, [report, minute, allDecisions]);

  if (!resolvedFixture || !report || !snapshot) {
    return (
      <div className="bg-white rounded-2xl border border-[#E2E8E5] p-6 text-center space-y-3">
        <Activity className="w-8 h-8 text-[#0F764A] mx-auto" />
        <h2 className="text-base font-bold text-slate-900">
          Partida concluída
        </h2>
        <p className="text-xs text-slate-600">
          {resolvedFixture
            ? `${state.clubs[resolvedFixture.homeClubId]?.shortName || 'MAN'} ${resolvedFixture.homeGoals ?? 0} – ${resolvedFixture.awayGoals ?? 0} ${state.clubs[resolvedFixture.awayClubId]?.shortName || 'VIS'}`
            : 'Nenhum dado detalhado disponível para esta partida.'}
        </p>
        <button
          type="button"
          onClick={onFinishToHub}
          className="px-4 py-2 rounded-lg bg-[#0F764A] text-white text-xs font-semibold hover:bg-[#0B5E3A] cursor-pointer"
        >
          Ir para a Tela Inicial
        </button>
      </div>
    );
  }

  const homeClub: Club | undefined = state.clubs[report.homeClubId];
  const awayClub: Club | undefined = state.clubs[report.awayClubId];
  const homeColor = homeClub?.primaryColor || '#0F764A';
  const awayColor =
    awayClub?.primaryColor && awayClub.primaryColor !== homeColor
      ? awayClub.primaryColor
      : '#2563EB';
  const isFinished = minute >= 90;

  const displayedEvents = [...snapshot.visibleEvents]
    .filter(isRelevantLiveEvent)
    .reverse();
  const displayedDecisions = [...snapshot.visibleDecisions].reverse();

  return (
    <div className="space-y-4">
      {/* Match Scoreboard & Controls */}
      <section className="bg-white rounded-2xl border border-[#E2E8E5] shadow-[var(--shadow-card)] overflow-hidden">
        <div className="px-4 sm:px-6 py-2.5 border-b border-[#EDF2EF] bg-[#F8FAF9] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex items-center gap-2 font-medium min-w-0">
            <span className="truncate">{report.competitionName}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{report.stageName}</span>
          </div>
          <div className="flex items-center gap-2 font-mono tabular-nums">
            <span
              className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                isFinished
                  ? 'bg-slate-900 text-white'
                  : 'bg-[#E9F7F0] text-[#0F764A]'
              }`}
            >
              {isFinished ? "90' · Fim de Jogo" : `${minute}'`}
            </span>
          </div>
        </div>

        <div className="px-4 sm:px-6 py-4 flex flex-col gap-4">
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-5">
            {/* Home */}
            <div className="flex items-center justify-end gap-2.5 min-w-0">
              <div className="text-right min-w-0">
                <div className="text-sm sm:text-base font-bold text-slate-900 truncate">
                  {report.homeClubName}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {snapshot.homeFormation}
                </div>
              </div>
              <ClubCrest
                shortName={report.homeShortName}
                primaryColor={homeColor}
                secondaryColor={homeClub?.secondaryColor || '#FFFFFF'}
                size={36}
              />
            </div>

            {/* Score */}
            <div className="px-4 py-2 rounded-xl bg-[#F4F7F5] border border-[#E2E8E5] text-center">
              <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-slate-900 leading-none">
                {snapshot.homeGoals} – {snapshot.awayGoals}
              </div>
              {isFinished && report.penaltiesScore && (
                <div className="text-[10px] font-mono font-semibold text-amber-700 mt-1">
                  Pênaltis: {report.penaltiesScore}
                </div>
              )}
            </div>

            {/* Away */}
            <div className="flex items-center justify-start gap-2.5 min-w-0">
              <ClubCrest
                shortName={report.awayShortName}
                primaryColor={awayColor}
                secondaryColor={awayClub?.secondaryColor || '#FFFFFF'}
                size={36}
              />
              <div className="text-left min-w-0">
                <div className="text-sm sm:text-base font-bold text-slate-900 truncate">
                  {report.awayClubName}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {snapshot.awayFormation}
                </div>
              </div>
            </div>
          </div>

          {/* Progress bar + playback controls */}
          <div className="space-y-2.5">
            <div className="w-full h-1.5 bg-[#EDF2EF] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#0F764A] transition-all duration-150"
                style={{ width: `${Math.round((minute / 90) * 100)}%` }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {!isFinished && (
                  <button
                    type="button"
                    onClick={() => setIsPlaying((p) => !p)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        Pausar
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Continuar
                      </>
                    )}
                  </button>
                )}

                {([1, 2, 4] as const).map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => setSpeed(spd)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                      speed === spd
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-[#E2E8E5] hover:bg-[#F4F7F5]'
                    }`}
                  >
                    {spd}x
                  </button>
                ))}

                {!isFinished && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsPlaying(false);
                      setMinute(90);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E2E8E5] bg-white hover:bg-[#F4F7F5] text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <FastForward className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Pular para o Fim</span>
                    <span className="sm:hidden">90&apos;</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenFullReport(report.fixtureId)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0F764A] text-[#0F764A] hover:bg-[#E9F7F0] text-xs font-semibold transition-colors cursor-pointer"
                >
                  <FileBarChart2 className="w-3.5 h-3.5" />
                  Relatório Pós-Jogo
                </button>
                {isFinished && (
                  <button
                    type="button"
                    onClick={onFinishToHub}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <SkipForward className="w-3.5 h-3.5" />
                    Tela Inicial
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Main Layout: 2D Pitch + Live Events & Coach Decisions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* 2D Pitch */}
        <section className="lg:col-span-7 bg-white rounded-2xl border border-[#E2E8E5] p-3 sm:p-4 shadow-[var(--shadow-card)] space-y-3">
          <div className="w-full overflow-hidden rounded-xl border border-[#D4DFD9] bg-[#1D6A42]">
            <svg
              viewBox="0 0 600 380"
              className="block w-full h-auto select-none"
              role="img"
              aria-label={`Campo da partida ${report.homeShortName} vs ${report.awayShortName}`}
            >
              {/* Grass stripes */}
              {Array.from({ length: 10 }).map((_, idx) => (
                <rect
                  key={idx}
                  x={idx * 60}
                  y={0}
                  width={60}
                  height={380}
                  fill={idx % 2 === 0 ? '#1E6F45' : '#1B663F'}
                />
              ))}

              {/* Field lines */}
              <g stroke="rgba(255,255,255,0.55)" strokeWidth="1.5" fill="none">
                <rect x="18" y="18" width="564" height="344" rx="2" />
                <line x1="300" y1="18" x2="300" y2="362" />
                <circle cx="300" cy="190" r="46" />
                <circle cx="300" cy="190" r="2.5" fill="rgba(255,255,255,0.75)" />
                <rect x="18" y="94" width="90" height="192" />
                <rect x="18" y="138" width="32" height="104" />
                <circle cx="80" cy="190" r="2" fill="rgba(255,255,255,0.75)" />
                <path d="M 108 156 A 42 42 0 0 1 108 224" />
                <rect x="492" y="94" width="90" height="192" />
                <rect x="550" y="138" width="32" height="104" />
                <circle cx="520" cy="190" r="2" fill="rgba(255,255,255,0.75)" />
                <path d="M 492 156 A 42 42 0 0 0 492 224" />
              </g>

              {/* Active Home Players */}
              {snapshot.activeHomePlayers.map((p) => {
                const cx = toPitchX(p.avgX);
                const cy = toPitchY(p.avgY);
                const subbedIn = p.subbedInMinute !== undefined && p.subbedInMinute <= minute;
                return (
                  <g
                    key={p.playerId}
                    transform={`translate(${cx}, ${cy})`}
                    style={{ transition: 'transform 220ms ease-out' }}
                  >
                    <circle
                      r="10"
                      fill={homeColor}
                      stroke={subbedIn ? '#38BDF8' : '#FFFFFF'}
                      strokeWidth={subbedIn ? '2.2' : '1.8'}
                    />
                    <text
                      y="3.5"
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="8"
                      fontWeight="700"
                    >
                      {p.position}
                    </text>
                    <text
                      y="19"
                      textAnchor="middle"
                      fill="rgba(255,255,255,0.92)"
                      fontSize="8.5"
                      fontWeight="600"
                    >
                      {shortPlayerLabel(p.playerName)}
                    </text>
                  </g>
                );
              })}

              {/* Active Away Players */}
              {snapshot.activeAwayPlayers.map((p) => {
                const cx = toPitchX(p.avgX);
                const cy = toPitchY(p.avgY);
                const subbedIn = p.subbedInMinute !== undefined && p.subbedInMinute <= minute;
                return (
                  <g
                    key={p.playerId}
                    transform={`translate(${cx}, ${cy})`}
                    style={{ transition: 'transform 220ms ease-out' }}
                  >
                    <circle
                      r="10"
                      fill={awayColor}
                      stroke={subbedIn ? '#38BDF8' : '#FFFFFF'}
                      strokeWidth={subbedIn ? '2.2' : '1.8'}
                    />
                    <text
                      y="3.5"
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="8"
                      fontWeight="700"
                    >
                      {p.position}
                    </text>
                    <text
                      y="19"
                      textAnchor="middle"
                      fill="rgba(255,255,255,0.92)"
                      fontSize="8.5"
                      fontWeight="600"
                    >
                      {shortPlayerLabel(p.playerName)}
                    </text>
                  </g>
                );
              })}

              {/* Ball / Action Marker */}
              {(() => {
                const bx = toPitchX(snapshot.ballPosition.x);
                const by = toPitchY(snapshot.ballPosition.y);
                return (
                  <g
                    transform={`translate(${bx}, ${by})`}
                    style={{ transition: 'transform 260ms ease-out' }}
                  >
                    <circle r="11" fill="rgba(255,255,255,0.22)" />
                    <circle r="5.5" fill="#FFFFFF" stroke="#0F172A" strokeWidth="1.5" />
                  </g>
                );
              })()}

              {/* Attack direction */}
              <text
                x="26"
                y="374"
                fill="rgba(255,255,255,0.85)"
                fontSize="10"
                fontWeight="600"
              >
                {report.homeShortName} ATACA →
              </text>
              <text
                x="574"
                y="374"
                textAnchor="end"
                fill="rgba(255,255,255,0.85)"
                fontSize="10"
                fontWeight="600"
              >
                ← {report.awayShortName} ATACA
              </text>
            </svg>
          </div>

          {/* Latest highlight strip under pitch */}
          <div className="rounded-xl bg-[#F8FAF9] border border-[#E2E8E5] px-3.5 py-2.5 flex items-center gap-2.5 text-xs">
            <span className="font-mono font-bold text-[#0F764A] shrink-0">
              {snapshot.latestEvent ? `${snapshot.latestEvent.minute}'` : "0'"}
            </span>
            <span className="text-slate-700 truncate">
              {snapshot.latestEvent
                ? snapshot.latestEvent.description
                : 'Bola rolando! As equipes iniciam a disputa em campo.'}
            </span>
          </div>
        </section>

        {/* Right Column: Live Events & Coach Decisions */}
        <section className="lg:col-span-5 bg-white rounded-2xl border border-[#E2E8E5] shadow-[var(--shadow-card)] overflow-hidden">
          <div className="grid grid-cols-2 border-b border-[#E2E8E5] bg-[#FAFCFB]">
            <button
              type="button"
              onClick={() => setMobileFeedTab('events')}
              className={`py-2.5 px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                mobileFeedTab === 'events'
                  ? 'border-[#0F764A] text-[#0F764A] bg-white'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              Lances ({displayedEvents.length})
            </button>
            <button
              type="button"
              onClick={() => setMobileFeedTab('coaches')}
              className={`py-2.5 px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                mobileFeedTab === 'coaches'
                  ? 'border-[#0F764A] text-[#0F764A] bg-white'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              Treinadores ({displayedDecisions.length})
            </button>
          </div>

          <div className="p-3.5 max-h-[380px] overflow-y-auto space-y-2.5">
            {mobileFeedTab === 'events' ? (
              displayedEvents.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">
                  Aguardando os primeiros lances importantes da partida...
                </p>
              ) : (
                displayedEvents.map((ev, idx) => {
                  const badge = eventBadge(ev);
                  const clubShort =
                    ev.team === 'home' ? report.homeShortName : report.awayShortName;
                  return (
                    <div
                      key={`${ev.id || ev.minute}-${idx}`}
                      className="rounded-xl border border-[#EDF2EF] bg-[#F8FAF9] p-2.5 flex items-start gap-2.5 text-xs"
                    >
                      <span className="font-mono font-bold text-slate-700 w-7 shrink-0 pt-0.5">
                        {ev.minute}&apos;
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-600">
                            {clubShort}
                          </span>
                        </div>
                        <p className="text-slate-800 leading-snug">{ev.description}</p>
                      </div>
                    </div>
                  );
                })
              )
            ) : displayedDecisions.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-6">
                Nenhuma intervenção relevante dos treinadores até este minuto.
              </p>
            ) : (
              displayedDecisions.map((dec) => (
                <div
                  key={dec.id}
                  className="rounded-xl border border-[#E2E8E5] bg-[#F8FAF9] p-3 space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono font-bold text-[#0F764A]">
                        {dec.minute}&apos;
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 text-[10px] font-bold">
                        {dec.clubShortName}
                      </span>
                      <span className="text-[11px] font-semibold text-slate-700 truncate">
                        {dec.typeLabel}
                      </span>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                        dec.status === 'executada'
                          ? 'bg-emerald-100 text-emerald-800'
                          : dec.status === 'rejeitada'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {dec.status === 'executada' ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : dec.status === 'rejeitada' ? (
                        <XCircle className="w-3 h-3" />
                      ) : (
                        <Sparkles className="w-3 h-3" />
                      )}
                      {dec.statusLabel}
                    </span>
                  </div>
                  <div className="font-semibold text-slate-900">{dec.title}</div>
                  <p className="text-slate-600 leading-snug">{dec.reason}</p>
                  {dec.consequencesSummary && (
                    <div className="pt-1 border-t border-[#E2E8E5] text-[11px] text-slate-600 flex items-start gap-1">
                      <ArrowLeftRight className="w-3 h-3 text-[#0F764A] shrink-0 mt-0.5" />
                      <span>{dec.consequencesSummary}</span>
                    </div>
                  )}
                  {dec.status === 'rejeitada' && dec.rejectionReason && (
                    <div className="text-[11px] text-rose-700 flex items-start gap-1">
                      <ShieldAlert className="w-3 h-3 shrink-0 mt-0.5" />
                      <span>{dec.rejectionReason}</span>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
