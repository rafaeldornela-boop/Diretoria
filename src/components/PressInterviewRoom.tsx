import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  History,
  Loader2,
  Mic,
  Newspaper,
  Quote,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  GameState,
  PressInterviewKind,
  PressInterviewSession,
} from '../types/game';
import {
  ALL_PRESS_JOURNALISTS,
  getInterviewKindLabel,
  migratePressAIState,
  startPressInterview,
  submitPressInterviewAnswers,
} from '../ai/pressAI';
import type { DispatchAIOperationFn } from '../ai/aiStateTransaction';
import { getJournalistDispositionLabel } from '../engine/pressRepercussionEngine';

interface PressInterviewRoomProps {
  state: GameState;
  preselectedKind?: PressInterviewKind;
  preselectedJournalistId?: string;
  onDispatchAIOperation: DispatchAIOperationFn;
  getCareerSessionId?: () => number;
  onJumpToFrontPage: () => void;
}

const INTERVIEW_FORMATS: Array<{
  kind: PressInterviewKind;
  title: string;
  subtitle: string;
  panelDesc: string;
}> = [
  {
    kind: 'coletiva',
    title: 'Coletiva de Imprensa',
    subtitle: '3 jornalistas · Mesa completa',
    panelDesc: 'Patrícia Nogueira, Henrique Bastos e Eduardo Salles',
  },
  {
    kind: 'pre_jogo',
    title: 'Entrevista Pré-Jogo',
    subtitle: '2 jornalistas · Expectativa e tática',
    panelDesc: 'Henrique Bastos e Márcia Azevedo',
  },
  {
    kind: 'pos_jogo',
    title: 'Entrevista Pós-Jogo',
    subtitle: '2 jornalistas · Análise e pressão',
    panelDesc: 'Henrique Bastos e Eduardo Salles',
  },
  {
    kind: 'individual',
    title: 'Entrevista Exclusiva',
    subtitle: '1 a 1 · Escolha o jornalista',
    panelDesc: 'Conversa aprofundada com um setorista específico',
  },
];

export const PressInterviewRoom: React.FC<PressInterviewRoomProps> = ({
  state,
  preselectedKind,
  preselectedJournalistId,
  onDispatchAIOperation,
  getCareerSessionId,
  onJumpToFrontPage,
}) => {
  const migrated = migratePressAIState(state);
  const latestStateRef = useRef<GameState>(migrated);
  latestStateRef.current = migrated;
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const press = migrated.pressAI!;
  const activeSession = press.activeInterview;
  const completedInterviews = press.completedInterviews;
  const pendingFollowups = (press.pendingRepercussions || []).filter(
    (p) => p.status === 'pendente',
  );

  const [selectedKind, setSelectedKind] = useState<PressInterviewKind>(
    preselectedKind || 'coletiva',
  );
  const [selectedJournalistId, setSelectedJournalistId] = useState<string>(
    preselectedJournalistId || 'journ_diario',
  );
  const [focusTopic, setFocusTopic] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [loadingStart, setLoadingStart] = useState(false);
  const [loadingPublish, setLoadingPublish] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [justPublished, setJustPublished] = useState<PressInterviewSession | null>(null);
  const [expandedArchiveId, setExpandedArchiveId] = useState<string | null>(null);

  useEffect(() => {
    if (preselectedKind) setSelectedKind(preselectedKind);
  }, [preselectedKind]);

  useEffect(() => {
    if (preselectedJournalistId) setSelectedJournalistId(preselectedJournalistId);
  }, [preselectedJournalistId]);

  const activeSessionRef = useRef(activeSession);
  activeSessionRef.current = activeSession;
  const activeSessionId = activeSession?.id;

  // Reset draft answers whenever a brand-new active interview session starts
  useEffect(() => {
    const current = activeSessionRef.current;
    if (current) {
      setAnswers((prev) => {
        const next: Record<string, string> = {};
        for (const q of current.questions) {
          next[q.id] = prev[q.id] ?? '';
        }
        return next;
      });
    }
  }, [activeSessionId]);

  const handleStartInterview = async () => {
    setErrorMsg(null);
    setJustPublished(null);
    setLoadingStart(true);
    try {
      const res = await startPressInterview(
        latestStateRef.current,
        {
          kind: selectedKind,
          journalistIds:
            selectedKind === 'individual' ? [selectedJournalistId] : undefined,
          focusTopic: focusTopic.trim() || undefined,
        },
        {
          careerSessionId: getCareerSessionId?.(),
        },
      );
      if (!res.ok || !res.guard || !res.interviewStartPayload) {
        if (isMountedRef.current) {
          setErrorMsg(
            res.error?.message ||
              'Não foi possível abrir a entrevista agora. Verifique a conexão com o serviço de IA.',
          );
        }
        return;
      }
      const outcome = await onDispatchAIOperation({
        type: 'press_interview_started',
        guard: res.guard,
        payload: res.interviewStartPayload,
      });
      if (!isMountedRef.current) return;
      if (!outcome.applied) {
        setErrorMsg(outcome.errorMessage);
        return;
      }
      setFocusTopic('');
    } catch {
      if (isMountedRef.current) {
        setErrorMsg('Erro de comunicação ao abrir a sala de imprensa. Tente novamente.');
      }
    } finally {
      if (isMountedRef.current) {
        setLoadingStart(false);
      }
    }
  };

  const handleDismiss = () => {
    setErrorMsg(null);
    setAnswers({});
    void onDispatchAIOperation({ type: 'press_interview_dismissed' });
  };

  const handleSubmitAnswers = async () => {
    if (!activeSession) return;
    setErrorMsg(null);
    setLoadingPublish(true);
    try {
      const res = await submitPressInterviewAnswers(
        latestStateRef.current,
        answers,
        {
          careerSessionId: getCareerSessionId?.(),
        },
      );
      if (!res.ok || !res.session || !res.guard || !res.interviewPublishPayload) {
        if (isMountedRef.current) {
          setErrorMsg(
            res.error?.message ||
              'Não foi possível publicar a cobertura agora. Suas respostas foram mantidas.',
          );
        }
        return;
      }
      const outcome = await onDispatchAIOperation({
        type: 'press_interview_published',
        guard: res.guard,
        payload: res.interviewPublishPayload,
      });
      if (!isMountedRef.current) return;
      if (!outcome.applied) {
        setErrorMsg(outcome.errorMessage);
        return;
      }
      setAnswers({});
      setJustPublished(outcome.publishedSession ?? res.session);
    } catch {
      if (isMountedRef.current) {
        setErrorMsg('Erro de comunicação ao publicar a cobertura da entrevista.');
      }
    } finally {
      if (isMountedRef.current) {
        setLoadingPublish(false);
      }
    }
  };

  const allQuestionsAnswered = Boolean(
    activeSession &&
      activeSession.questions.every((q) => (answers[q.id] || '').trim().length >= 3),
  );

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-xs text-rose-800 flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
          <div className="flex-1 leading-relaxed">{errorMsg}</div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            aria-label="Fechar aviso"
            className="text-rose-600 hover:text-rose-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Just Published Front-Page Edition Recap */}
      {justPublished && !activeSession && (
        <section className="bg-[#E9F7F0] border border-[#0F764A]/40 rounded-xl p-5 sm:p-6 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#0F764A]">
              <CheckCircle2 className="w-4 h-4" />
              <span>Cobertura Publicada na Edição do Dia</span>
            </div>
            <button
              type="button"
              onClick={onJumpToFrontPage}
              className="px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5D3A] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Newspaper className="w-3.5 h-3.5" />
              Ver na Edição do Dia
            </button>
          </div>
          <h3 className="font-display text-lg sm:text-xl font-bold text-slate-900 leading-snug">
            {justPublished.publishedHeadline}
          </h3>
          {justPublished.repercussionSummary && (
            <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
              <strong className="text-slate-900">Repercussão imediata:</strong>{' '}
              {justPublished.repercussionSummary}
            </p>
          )}
          {justPublished.appliedEffects && justPublished.appliedEffects.length > 0 && (
            <div className="pt-2 border-t border-[#0F764A]/20 text-xs text-slate-700 space-y-1">
              <div className="font-semibold text-slate-900">Efeitos validados pelo motor:</div>
              <ul className="list-disc pl-4 space-y-0.5">
                {justPublished.appliedEffects.map((ef, i) => (
                  <li key={i}>{ef}</li>
                ))}
              </ul>
            </div>
          )}
          {justPublished.blockedAuthorityNote && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <span>{justPublished.blockedAuthorityNote}</span>
            </div>
          )}
        </section>
      )}

      {/* ACTIVE INTERVIEW / PRESS CONFERENCE IN PROGRESS */}
      {activeSession ? (
        <section className="bg-white border border-[#CBD5D0] rounded-xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E2E8E5]">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#0F764A]">
                <Mic className="w-4 h-4" />
                <span>{getInterviewKindLabel(activeSession.kind)} em andamento</span>
              </div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                {activeSession.title}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {activeSession.contextSummary}
              </p>
            </div>
            <button
              type="button"
              onClick={handleDismiss}
              disabled={loadingPublish}
              title="Recusar ou encerrar sem responder pode esfriar a postura dos setoristas presentes"
              className="px-3 py-1.5 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] text-slate-700 text-xs font-semibold cursor-pointer transition-colors"
            >
              Encerrar sem responder
            </button>
          </div>

          <div className="space-y-5">
            {activeSession.questions.map((q, index) => (
              <div
                key={q.id}
                className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-[#0F764A]">
                      Pergunta {index + 1}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="font-bold text-slate-900">{q.journalistName}</span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-600">{q.outlet}</span>
                  </div>
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    {q.topic}
                  </span>
                </div>

                {q.referencesPastStatement && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/75 px-3 py-2 text-xs text-amber-950 leading-relaxed">
                    <span className="font-semibold">Retomada de declaração anterior:</span>{' '}
                    {q.referencesPastStatement}
                  </div>
                )}

                <p className="font-display text-base font-semibold text-slate-900 leading-snug">
                  “{q.question}”
                </p>

                {q.suggestedAngles.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                      Linhas de resposta sugeridas (clique para usar como base):
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {q.suggestedAngles.map((angle, aIdx) => (
                        <button
                          key={aIdx}
                          type="button"
                          onClick={() =>
                            setAnswers((prev) => ({
                              ...prev,
                              [q.id]: angle,
                            }))
                          }
                          className="text-left px-2.5 py-1.5 rounded-lg bg-white hover:bg-[#EDF2EF] border border-[#CBD5D0] text-xs text-slate-700 hover:text-slate-900 cursor-pointer transition-colors"
                        >
                          {angle}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor={`answer-${q.id}`}
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    Sua resposta oficial ({migrated.owner.name}):
                  </label>
                  <textarea
                    id={`answer-${q.id}`}
                    rows={3}
                    value={answers[q.id] || ''}
                    onChange={(e) =>
                      setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                    }
                    placeholder="Escreva seu posicionamento à imprensa..."
                    className="w-full rounded-lg bg-white border border-[#CBD5D0] px-3 py-2.5 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0F764A]"
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2E8E5]">
            <p className="text-xs text-slate-500">
              Suas declarações entram no arquivo da imprensa e podem ser cobradas em futuras entrevistas.
            </p>
            <button
              type="button"
              onClick={handleSubmitAnswers}
              disabled={!allQuestionsAnswered || loadingPublish}
              className="px-4 py-2.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5D3A] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors"
            >
              {loadingPublish ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Publicando cobertura...
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  Responder e Publicar Cobertura
                </>
              )}
            </button>
          </div>
        </section>
      ) : (
        /* LAUNCH NEW INTERVIEW / PRESS CONFERENCE */
        <section className="bg-white border border-[#E2E8E5] rounded-xl p-5 sm:p-6 space-y-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#0F764A]">
              <Mic className="w-4 h-4" />
              <span>Sala de Coletiva & Entrevistas</span>
            </div>
            <h2 className="font-display text-xl font-bold text-slate-900">
              Conceder Entrevista aos Setoristas
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed max-w-2xl">
              Escolha o formato da entrevista. Os jornalistas formulam perguntas com base nos resultados reais, nas finanças, no elenco e nas declarações que você já deu anteriormente.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {INTERVIEW_FORMATS.map((fmt) => {
              const active = selectedKind === fmt.kind;
              return (
                <button
                  key={fmt.kind}
                  type="button"
                  onClick={() => setSelectedKind(fmt.kind)}
                  className={`text-left p-4 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                    active
                      ? 'bg-[#E9F7F0] border-[#0F764A]'
                      : 'bg-[#F8FAF9] hover:bg-[#EDF2EF] border-[#E2E8E5]'
                  }`}
                >
                  <div className="font-display text-sm font-bold text-slate-900">
                    {fmt.title}
                  </div>
                  <div className="text-[11px] font-semibold text-[#0F764A]">
                    {fmt.subtitle}
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    {fmt.panelDesc}
                  </p>
                </button>
              );
            })}
          </div>

          {pendingFollowups.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/60 px-4 py-3 space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                Pautas que os setoristas pretendem cobrar nesta sala
              </div>
              <ul className="space-y-1 text-xs text-slate-700">
                {pendingFollowups.slice(0, 2).map((item) => (
                  <li key={item.id} className="leading-snug">
                    <strong className="text-slate-900">{item.headline}</strong>{' '}
                    <span className="text-slate-500">({item.outlet})</span> — {item.summary}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            {selectedKind === 'individual' && (
              <div className="md:col-span-5 space-y-1.5">
                <label
                  htmlFor="exclusive-journalist-select"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Jornalista convidado para exclusiva
                </label>
                <select
                  id="exclusive-journalist-select"
                  value={selectedJournalistId}
                  onChange={(e) => setSelectedJournalistId(e.target.value)}
                  className="w-full rounded-lg bg-[#F8FAF9] border border-[#CBD5D0] px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-[#0F764A]"
                >
                  {ALL_PRESS_JOURNALISTS.map((j) => {
                    const disp = press.journalistMemories[j.id]?.interviewDisposition;
                    return (
                      <option key={j.id} value={j.id}>
                        {j.name} — {j.outlet} ({getJournalistDispositionLabel(disp)})
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

            <div
              className={
                selectedKind === 'individual' ? 'md:col-span-4 space-y-1.5' : 'md:col-span-8 space-y-1.5'
              }
            >
              <label
                htmlFor="interview-focus-topic"
                className="block text-xs font-semibold text-slate-700"
              >
                Pauta opcional (deixe em branco para os jornalistas pautarem o momento)
              </label>
              <input
                id="interview-focus-topic"
                type="text"
                value={focusTopic}
                onChange={(e) => setFocusTopic(e.target.value)}
                maxLength={140}
                placeholder="Ex.: momento da equipe, janela de transferências, aproveitamento da base..."
                className="w-full rounded-lg bg-[#F8FAF9] border border-[#CBD5D0] px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0F764A]"
              />
            </div>

            <div
              className={
                selectedKind === 'individual' ? 'md:col-span-3' : 'md:col-span-4'
              }
            >
              <button
                type="button"
                onClick={handleStartInterview}
                disabled={loadingStart}
                className="w-full px-4 py-2.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5D3A] disabled:opacity-55 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {loadingStart ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Convocando imprensa...
                  </>
                ) : (
                  <>
                    <Mic className="w-4 h-4" />
                    Abrir Sala de Imprensa
                  </>
                )}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* ARCHIVE OF PAST INTERVIEWS */}
      {completedInterviews.length > 0 && (
        <section className="bg-white border border-[#E2E8E5] rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600">
              <History className="w-4 h-4 text-[#0F764A]" />
              <span>Histórico de Coletivas & Entrevistas</span>
            </div>
            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
              {completedInterviews.length} registrada(s)
            </span>
          </div>

          <div className="divide-y divide-[#E2E8E5]">
            {completedInterviews.map((session) => {
              const expanded = expandedArchiveId === session.id;
              return (
                <div key={session.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <span className="font-semibold text-[#0F764A]">
                          {getInterviewKindLabel(session.kind)}
                        </span>
                        <span>·</span>
                        <span className="font-mono tabular-nums">
                          T{session.season} · Sem. {session.round}
                        </span>
                      </div>
                      <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
                        {session.publishedHeadline || session.title}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedArchiveId(expanded ? null : session.id)
                      }
                      className="text-xs font-semibold text-[#0F764A] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      {expanded ? 'Ocultar transcrição' : 'Ver transcrição'}
                      {expanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  {session.repercussionSummary && (
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {session.repercussionSummary}
                    </p>
                  )}

                  {expanded && (
                    <div className="mt-3 space-y-3 bg-[#F8FAF9] border border-[#E2E8E5] rounded-lg p-3.5">
                      {session.questions.map((q) => (
                        <div key={q.id} className="space-y-1 text-xs">
                          <div className="font-semibold text-slate-800">
                            {q.journalistName} ({q.outlet}):{' '}
                            <span className="font-normal text-slate-700">“{q.question}”</span>
                          </div>
                          {q.answer && (
                            <div className="rounded-md border border-[#E2E8E5] bg-white px-3 py-2 text-slate-700 flex items-start gap-1.5">
                              <Quote className="w-3 h-3 text-[#0F764A] shrink-0 mt-0.5" />
                              <span className="italic">{q.answer}</span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
