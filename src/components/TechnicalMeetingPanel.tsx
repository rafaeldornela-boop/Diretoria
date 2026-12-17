import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ClipboardList,
  Clock,
  Loader2,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import type {
  GameState,
  StaffAIStance,
  TechnicalMeetingRecord,
  TechnicalMeetingTopicId,
} from '../types/game';
import {
  getClubStaffMembers,
  getDefaultParticipantsForTopic,
  runTechnicalMeeting,
  TECHNICAL_MEETING_TOPICS,
} from '../ai/staffAI';
import type { DispatchAIOperationFn } from '../ai/aiStateTransaction';
import { CharacterPortrait } from './CharacterPortrait';

interface TechnicalMeetingPanelProps {
  state: GameState;
  onDispatchAIOperation: DispatchAIOperationFn;
  getCareerSessionId?: () => number;
  onOpenStaffChat: (staffId: string) => void;
}

const STANCE_TEXT: Record<StaffAIStance, { label: string; className: string }> = {
  alinhado: { label: 'Alinhado', className: 'text-emerald-700' },
  ressalva: { label: 'Com ressalva', className: 'text-amber-700' },
  divergente: { label: 'Divergente', className: 'text-rose-700' },
};

export const TechnicalMeetingPanel: React.FC<TechnicalMeetingPanelProps> = ({
  state,
  onDispatchAIOperation,
  getCareerSessionId,
  onOpenStaffChat,
}) => {
  const club = state.clubs[state.userClubId];
  const allMembers = useMemo(() => getClubStaffMembers(state), [state]);
  const pastMeetings = useMemo(
    () => [...(state.staffAI?.meetings || [])].reverse(),
    [state.staffAI?.meetings],
  );

  const [topicId, setTopicId] = useState<TechnicalMeetingTopicId>('desempenho_recente');
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    getDefaultParticipantsForTopic(state, 'desempenho_recente'),
  );
  const [customAgenda, setCustomAgenda] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<{
    message: string;
    retryable: boolean;
  } | null>(null);

  const latestStateRef = useRef<GameState>(state);
  latestStateRef.current = state;
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const activeTopic = useMemo(
    () =>
      TECHNICAL_MEETING_TOPICS.find((t) => t.id === topicId) || TECHNICAL_MEETING_TOPICS[0],
    [topicId],
  );

  const activeMeeting: TechnicalMeetingRecord | null = useMemo(() => {
    if (selectedMeetingId) {
      const found = pastMeetings.find((m) => m.id === selectedMeetingId);
      if (found) return found;
    }
    return pastMeetings[0] || null;
  }, [pastMeetings, selectedMeetingId]);

  const recMap = useMemo(() => {
    return new Map((state.staffAI?.recommendations || []).map((r) => [r.id, r]));
  }, [state.staffAI?.recommendations]);

  const handleSelectTopic = (nextTopicId: TechnicalMeetingTopicId) => {
    setTopicId(nextTopicId);
    setSelectedIds(getDefaultParticipantsForTopic(latestStateRef.current, nextTopicId));
  };

  const toggleParticipant = (staffId: string) => {
    setSelectedIds((prev) =>
      prev.includes(staffId) ? prev.filter((id) => id !== staffId) : [...prev, staffId],
    );
  };

  const handleRunMeeting = async () => {
    if (isRunning || selectedIds.length === 0) return;
    setIsRunning(true);
    setErrorBanner(null);

    const res = await runTechnicalMeeting(
      latestStateRef.current,
      {
        topicId,
        participantIds: selectedIds,
        customAgenda: customAgenda.trim() || undefined,
      },
      {
        careerSessionId: getCareerSessionId?.(),
      },
    );

    if (!res.ok) {
      if (isMountedRef.current) {
        setIsRunning(false);
        setErrorBanner({
          message: res.error.message,
          retryable: res.error.retryable,
        });
      }
      return;
    }

    const outcome = await onDispatchAIOperation({
      type: 'technical_meeting_result',
      guard: res.guard,
      payload: res.meetingPayload,
    });

    if (!isMountedRef.current) return;
    setIsRunning(false);

    if (!outcome.applied) {
      setErrorBanner({
        message: outcome.errorMessage,
        retryable: outcome.retryable,
      });
      return;
    }

    setSelectedMeetingId(outcome.publishedMeeting?.id ?? res.meeting.id);
    setCustomAgenda('');
  };

  const handleDecideRec = (recId: string, decision: 'aceita' | 'rejeitada') => {
    void onDispatchAIOperation({
      type: 'staff_recommendation_decision',
      recommendationId: recId,
      decision,
    });
  };

  return (
    <div className="space-y-5">
      {/* Meeting Convening Console */}
      <section className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
        <div className="px-5 py-4 bg-[#F4F7F5] border-b border-[#E2E8E5] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-emerald-700" />
              Sala de Reunião Técnica
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Reúna a comissão técnica e diretoria para análise integrada por especialidade, pontos de divergência reais e recomendações consultivas.
            </p>
          </div>
          <div className="text-xs font-mono text-slate-500 tabular-nums">
            Temporada {state.season} · Rodada {state.currentRound}
          </div>
        </div>

        <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Topic Picker */}
          <div className="lg:col-span-6 space-y-2.5">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-600">
              1. Pauta da Reunião
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {TECHNICAL_MEETING_TOPICS.map((t) => {
                const selected = t.id === topicId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    disabled={isRunning}
                    onClick={() => handleSelectTopic(t.id)}
                    className={`text-left p-3 rounded-lg border transition-colors cursor-pointer disabled:opacity-60 ${
                      selected
                        ? 'bg-[#E9F7F0] border-emerald-500 text-slate-900'
                        : 'bg-[#F8FAF9] border-[#E2E8E5] hover:bg-white text-slate-700'
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-900">{t.shortLabel}</div>
                    <div className="text-[11px] text-slate-600 mt-0.5 line-clamp-2">
                      {t.description}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Participants + Custom Agenda + Trigger */}
          <div className="lg:col-span-6 flex flex-col justify-between gap-4">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  2. Profissionais Convocados ({selectedIds.length})
                </span>
                <span className="text-[11px] text-slate-500">
                  Cargos reais do clube
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {allMembers.map((m) => {
                  const checked = selectedIds.includes(m.staffId);
                  return (
                    <button
                      key={m.staffId}
                      type="button"
                      disabled={isRunning}
                      onClick={() => toggleParticipant(m.staffId)}
                      aria-pressed={checked}
                      className={`text-left px-3 py-2 rounded-lg border flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-60 ${
                        checked
                          ? 'bg-[#E9F7F0] border-emerald-500'
                          : 'bg-white border-[#E2E8E5] hover:bg-[#F8FAF9]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">{m.name}</div>
                        <div className="text-[11px] text-slate-500 truncate">{m.roleLabel}</div>
                      </div>
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                          checked
                            ? 'bg-[#0F764A] border-[#0F764A] text-white'
                            : 'bg-white border-slate-300'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3" />}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="pt-1">
                <label
                  htmlFor="technical-meeting-agenda"
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  Pergunta ou foco adicional (opcional)
                </label>
                <input
                  id="technical-meeting-agenda"
                  type="text"
                  value={customAgenda}
                  onChange={(e) => setCustomAgenda(e.target.value)}
                  disabled={isRunning}
                  maxLength={240}
                  placeholder={`Ex.: Sobre ${activeTopic.shortLabel.toLowerCase()}, vale poupar titulares ou mudar o esquema?`}
                  className="w-full rounded-lg bg-[#F8FAF9] border border-[#E2E8E5] focus:bg-white focus:border-emerald-600 focus:outline-none px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#EDF2EF]">
              <span className="text-[11px] text-slate-500">
                Pauta: <strong className="text-slate-700">{activeTopic.label}</strong>
              </span>
              <button
                type="button"
                disabled={isRunning || selectedIds.length === 0}
                onClick={() => void handleRunMeeting()}
                className="px-4 py-2.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:opacity-45 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors"
              >
                {isRunning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Coordenando comissão...
                  </>
                ) : (
                  <>
                    <ClipboardList className="w-4 h-4" />
                    Convocar Reunião Técnica
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {errorBanner && (
          <div className="mx-5 mb-5 rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorBanner.message}</span>
            </div>
            {errorBanner.retryable && (
              <button
                type="button"
                onClick={() => void handleRunMeeting()}
                className="px-2.5 py-1 rounded bg-white border border-rose-200 hover:bg-rose-100 text-rose-800 font-semibold flex items-center gap-1 cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3 h-3" />
                Tentar novamente
              </button>
            )}
          </div>
        )}
      </section>

      {/* Active Meeting Minutes + Past Archive Selector */}
      {activeMeeting && (
        <section className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
          <div className="px-5 py-4 bg-[#F8FAF9] border-b border-[#E2E8E5] flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                Ata da Reunião · {activeMeeting.topicLabel} · T{activeMeeting.season} R{activeMeeting.round}
              </div>
              <h3 className="font-display text-lg font-bold text-slate-900">
                {activeMeeting.headline}
              </h3>
              {activeMeeting.customAgenda && (
                <p className="text-xs text-slate-600">
                  <strong className="text-slate-700">Foco solicitado:</strong> {activeMeeting.customAgenda}
                </p>
              )}
            </div>

            {pastMeetings.length > 1 && (
              <div className="flex items-center gap-2 shrink-0">
                <Clock className="w-3.5 h-3.5 text-slate-500" />
                <select
                  aria-label="Selecionar ata de reunião anterior"
                  value={activeMeeting.id}
                  onChange={(e) => setSelectedMeetingId(e.target.value)}
                  className="rounded-lg bg-white border border-[#E2E8E5] px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none"
                >
                  {pastMeetings.map((m) => (
                    <option key={m.id} value={m.id}>
                      T{m.season}R{m.round} · {m.topicLabel}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="p-5 space-y-5">
            {/* Executive Synthesis */}
            <div className="rounded-lg bg-[#F4F7F5] border border-[#E2E8E5] p-4 space-y-1">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Síntese Integrada da Comissão
              </div>
              <p className="text-sm text-slate-800 leading-relaxed">
                {activeMeeting.executiveSynthesis}
              </p>
            </div>

            {activeMeeting.blockedAuthorityNote && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-800 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{activeMeeting.blockedAuthorityNote}</span>
              </div>
            )}

            {/* Divergences */}
            {activeMeeting.divergences.length > 0 && (
              <div className="rounded-lg bg-amber-50/80 border border-amber-200 p-4 space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-700" />
                  Pontos de Divergência entre Áreas
                </div>
                <ul className="space-y-1 text-xs text-amber-950 list-disc pl-4">
                  {activeMeeting.divergences.map((div, idx) => (
                    <li key={idx}>{div}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Individual Specialist Contributions */}
            <div className="space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Pareceres por Especialidade ({activeMeeting.contributions.length})
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {activeMeeting.contributions.map((contrib) => {
                  const stanceInfo = STANCE_TEXT[contrib.stance];
                  const linkedRec = contrib.recommendationId
                    ? recMap.get(contrib.recommendationId)
                    : undefined;
                  const isCoach = contrib.staffId === 'coach_main';

                  return (
                    <article
                      key={contrib.staffId}
                      className="rounded-xl border border-[#E2E8E5] bg-white p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <CharacterPortrait
                              id={contrib.staffId}
                              name={contrib.staffName}
                              role={isCoach ? 'coach' : 'staff'}
                              primaryColor={club?.primaryColor || '#0F764A'}
                              size={36}
                            />
                            <div className="min-w-0">
                              <div className="text-sm font-bold text-slate-900 truncate">
                                {contrib.staffName}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {contrib.roleLabel} ·{' '}
                                <span className={`font-semibold ${stanceInfo.className}`}>
                                  {stanceInfo.label}
                                </span>
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => onOpenStaffChat(contrib.staffId)}
                            className="px-2.5 py-1 rounded-md bg-[#F4F7F5] hover:bg-[#E9F7F0] border border-[#E2E8E5] text-[11px] font-semibold text-emerald-800 flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            <MessageSquare className="w-3 h-3" />
                            Conversar
                          </button>
                        </div>

                        <p className="text-xs text-slate-700 leading-relaxed">
                          {contrib.analysis}
                        </p>

                        <div className="text-[11px] text-slate-600 bg-[#F8FAF9] border border-[#EDF2EF] rounded-lg px-3 py-2">
                          <strong className="text-slate-800">Dado-chave:</strong>{' '}
                          {contrib.keyDataPoint}
                        </div>
                      </div>

                      <div className="pt-2.5 border-t border-[#EDF2EF] space-y-2">
                        <div className="text-xs text-slate-800">
                          <span className="font-semibold text-emerald-800">Recomendação:</span>{' '}
                          {contrib.specificRecommendation}
                        </div>

                        {linkedRec && (
                          <div className="flex items-center justify-between gap-2">
                            {linkedRec.status === 'pendente' ? (
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleDecideRec(linkedRec.id, 'aceita')}
                                  className="px-2.5 py-1 rounded bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                                >
                                  <Check className="w-3 h-3" />
                                  Acolher
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDecideRec(linkedRec.id, 'rejeitada')}
                                  className="px-2.5 py-1 rounded bg-[#EDF2EF] hover:bg-[#E2E8E5] text-slate-700 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                                >
                                  <X className="w-3 h-3" />
                                  Descartar
                                </button>
                              </div>
                            ) : (
                              <span
                                className={`text-[11px] font-semibold ${
                                  linkedRec.status === 'aceita'
                                    ? 'text-emerald-700'
                                    : 'text-slate-500'
                                }`}
                              >
                                {linkedRec.status === 'aceita'
                                  ? 'Recomendação acolhida (registrada na memória)'
                                  : 'Recomendação descartada (registrada na memória)'}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>

            {/* Agreed Next Steps */}
            {activeMeeting.agreedNextSteps.length > 0 && (
              <div className="rounded-lg border border-[#E2E8E5] bg-[#F8FAF9] p-4 space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Próximos Passos Sugeridos (Decisão Manual do Gestor)
                </div>
                <ol className="space-y-1 text-xs text-slate-700 list-decimal pl-4">
                  {activeMeeting.agreedNextSteps.map((step, idx) => (
                    <li key={idx}>{step}</li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
};
