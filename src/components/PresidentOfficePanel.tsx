import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Landmark,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Target,
} from 'lucide-react';
import type {
  ClubPresidentState,
  GameState,
  PresidentDialogueTone,
} from '../types/game';
import {
  buildPresidentClubContext,
  migrateClubPresidentState,
  sendPresidentDialogueMessage,
} from '../ai/presidentAI';
import { formatMoney } from '../utils/format';
import type { DispatchAIOperationFn } from '../ai/aiStateTransaction';
import { CharacterPortrait } from './CharacterPortrait';

interface PresidentOfficePanelProps {
  state: GameState;
  onDispatchAIOperation: DispatchAIOperationFn;
  getCareerSessionId?: () => number;
}

const TONE_LABELS: Record<PresidentDialogueTone, string> = {
  alinhado: 'Alinhado',
  profissional: 'Profissional',
  cobrador: 'Cobrador',
  preocupado: 'Preocupado',
  cauteloso: 'Cauteloso',
  entusiasmado: 'Entusiasmado',
  firme: 'Firme',
};

const RISK_LABELS: Record<ClubPresidentState['personality']['financialRiskTolerance'], string> = {
  conservador: 'Conservador',
  moderado: 'Moderado',
  arrojado: 'Arrojado',
};

const PATIENCE_LABELS: Record<ClubPresidentState['personality']['patienceWithCoach'], string> = {
  baixa: 'Curta',
  media: 'Equilibrada',
  alta: 'Longa',
};

const QUICK_TOPICS: Array<{ label: string; prompt: string }> = [
  {
    label: 'Avaliação do momento',
    prompt: 'Qual é a leitura do conselho sobre o momento esportivo e institucional do clube?',
  },
  {
    label: 'Orçamento e mercado',
    prompt: 'Quero ouvir sua avaliação sobre nossa situação financeira atual e o espaço para investimentos no elenco.',
  },
  {
    label: 'Expectativas da temporada',
    prompt: 'Como você enxerga as expectativas do conselho diante da realidade atual do nosso elenco?',
  },
  {
    label: 'Alinhamento institucional',
    prompt: 'Como podemos fortalecer o respaldo institucional junto à torcida e ao conselho nas próximas semanas?',
  },
];

export const PresidentOfficePanel: React.FC<PresidentOfficePanelProps> = ({
  state,
  onDispatchAIOperation,
  getCareerSessionId,
}) => {
  const [dossierTab, setDossierTab] = useState<'profile' | 'memory'>('profile');
  const [draft, setDraft] = useState<string>('');
  const [isSending, setIsSending] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<{
    message: string;
    retryable: boolean;
    lastAttemptText: string;
  } | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const normalizedState = useMemo(() => migrateClubPresidentState(state), [state]);
  const latestStateRef = useRef<GameState>(normalizedState);
  latestStateRef.current = normalizedState;
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const president = normalizedState.clubPresident!;
  const club = normalizedState.clubs[normalizedState.userClubId];
  const clubCtx = useMemo(
    () => buildPresidentClubContext(normalizedState),
    [normalizedState],
  );

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [president.recentTranscript.length, isSending]);

  const handleSubmitMessage = async (rawText: string) => {
    const clean = rawText.trim();
    if (!clean || isSending) return;

    setIsSending(true);
    setErrorState(null);

    const result = await sendPresidentDialogueMessage(
      latestStateRef.current,
      clean,
      undefined,
      { careerSessionId: getCareerSessionId?.() },
    );

    if (!result.ok) {
      if (isMountedRef.current) {
        setIsSending(false);
        setErrorState({
          message: result.error.message,
          retryable: result.error.retryable,
          lastAttemptText: clean,
        });
      }
      return;
    }

    const outcome = await onDispatchAIOperation({
      type: 'president_dialogue_turn',
      guard: result.guard,
      payload: result.turnPayload,
    });

    if (!isMountedRef.current) return;
    setIsSending(false);

    if (!outcome.applied) {
      setErrorState({
        message: outcome.errorMessage,
        retryable: outcome.retryable,
        lastAttemptText: clean,
      });
      return;
    }

    setDraft('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmitMessage(draft);
    }
  };

  const trustBarColor =
    president.relationship.trustLevel >= 72
      ? 'bg-[#0F764A]'
      : president.relationship.trustLevel >= 48
        ? 'bg-sky-600'
        : 'bg-amber-600';

  const totalMemories =
    president.memory.importantDecisions.length +
    president.memory.promises.length +
    president.memory.relevantConversations.length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left Executive Dossier (4 columns) */}
      <aside className="lg:col-span-4 bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
        {/* Identity Header */}
        <div className="p-5 border-b border-[#EDF2EF] bg-[#F8FAF9]">
          <div className="flex items-start gap-3.5">
            <CharacterPortrait
              id={president.identity.id}
              name={president.identity.name}
              role="owner"
              primaryColor={club.primaryColor}
              secondaryColor={club.secondaryColor}
              size={56}
              age={president.identity.age}
            />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#0F764A]">
                {president.identity.institutionalRole || 'Conselheiro Institucional'} · {club.shortName}
              </div>
              <h2 className="font-display text-lg font-bold text-slate-900 leading-tight truncate mt-0.5">
                {president.identity.name}
              </h2>
              <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                {president.identity.age} anos · Conselho Consultivo (T{president.identity.mandateStartSeason})
              </div>
              <div className="text-xs font-medium text-slate-700 mt-0.5">
                {president.personality.archetypeLabel}
              </div>
            </div>
          </div>

          {/* Relationship Status */}
          <div className="mt-4 pt-3.5 border-t border-[#E2E8E5]">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600">Relação institucional</span>
              <span className="font-semibold text-slate-900">
                {president.relationship.statusLabel}
              </span>
            </div>
            <div className="mt-1.5 flex items-center gap-2.5">
              <div className="flex-1 h-1.5 bg-[#E2E8E5] rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${trustBarColor}`}
                  style={{ width: `${president.relationship.trustLevel}%` }}
                />
              </div>
              <span className="text-xs font-mono font-bold text-slate-800 tabular-nums">
                {president.relationship.trustLevel}%
              </span>
            </div>
          </div>
        </div>

        {/* Dossier Section Switcher */}
        <div className="p-2.5 border-b border-[#EDF2EF] bg-white">
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#F4F7F5] rounded-lg">
            <button
              type="button"
              onClick={() => setDossierTab('profile')}
              className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                dossierTab === 'profile'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Target className="w-3.5 h-3.5" />
              Perfil & Metas
            </button>
            <button
              type="button"
              onClick={() => setDossierTab('memory')}
              className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                dossierTab === 'memory'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              Memória ({totalMemories})
            </button>
          </div>
        </div>

        {/* Dossier Content */}
        <div className="p-5 space-y-5 max-h-[540px] overflow-y-auto">
          {dossierTab === 'profile' ? (
            <>
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-500">Trajetória</div>
                <p className="text-xs text-slate-700 leading-relaxed">
                  {president.identity.background}.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4 pt-4 border-t border-[#EDF2EF]">
                <div>
                  <div className="text-xs text-slate-500">Risco financeiro</div>
                  <div className="text-sm font-semibold text-slate-900 mt-0.5">
                    {RISK_LABELS[president.personality.financialRiskTolerance]}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Paciência c/ gestão</div>
                  <div className="text-sm font-semibold text-slate-900 mt-0.5">
                    {PATIENCE_LABELS[president.personality.patienceWithCoach]}
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-4 border-t border-[#EDF2EF]">
                <div className="text-xs font-semibold text-slate-500">
                  Metas da Temporada {president.currentObjectives.season}
                </div>
                <dl className="space-y-2 text-xs">
                  <div>
                    <dt className="text-slate-500">Liga</dt>
                    <dd className="font-medium text-slate-900 mt-0.5">
                      {president.currentObjectives.leagueTarget}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Copas</dt>
                    <dd className="font-medium text-slate-900 mt-0.5">
                      {president.currentObjectives.cupTarget}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Finanças</dt>
                    <dd className="font-medium text-slate-900 mt-0.5">
                      {president.currentObjectives.financialTarget}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="space-y-2 pt-4 border-t border-[#EDF2EF]">
                <div className="text-xs font-semibold text-slate-500">
                  Preferências Administrativas
                </div>
                <ul className="space-y-1.5 text-xs text-slate-700 leading-relaxed">
                  {president.personality.administrativePreferences.map((pref) => (
                    <li key={pref} className="flex items-start gap-2">
                      <span className="text-[#0F764A] font-bold" aria-hidden="true">
                        –
                      </span>
                      <span>{pref}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          ) : (
            <div className="space-y-5">
              {/* Active Promises */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-500">Compromissos & Promessas</span>
                  <span className="font-mono text-slate-400 tabular-nums">
                    {president.memory.promises.length}
                  </span>
                </div>
                {president.memory.promises.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Nenhuma promessa formal registrada nas reuniões até o momento.
                  </p>
                ) : (
                  <div className="divide-y divide-[#EDF2EF]">
                    {president.memory.promises.map((prom) => (
                      <div key={prom.id} className="py-2 first:pt-0 last:pb-0">
                        <div className="text-xs text-slate-800 leading-snug">{prom.summary}</div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                          T{prom.season} · Sem. {prom.round} ·{' '}
                          <span className="font-sans font-semibold text-[#0F764A]">
                            {prom.status === 'ativa'
                              ? 'Em acompanhamento'
                              : prom.status === 'cumprida'
                                ? 'Cumprida'
                                : 'Descumprida'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Relevant Conversations */}
              <div className="space-y-2 pt-4 border-t border-[#EDF2EF]">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-500">Conversas Relevantes</span>
                  <span className="font-mono text-slate-400 tabular-nums">
                    {president.memory.relevantConversations.length}
                  </span>
                </div>
                {president.memory.relevantConversations.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Os marcos relevantes das suas reuniões com o presidente serão arquivados aqui.
                  </p>
                ) : (
                  <div className="divide-y divide-[#EDF2EF]">
                    {president.memory.relevantConversations.map((conv) => (
                      <div key={conv.id} className="py-2 first:pt-0 last:pb-0">
                        <div className="text-xs text-slate-800 leading-snug">{conv.summary}</div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                          T{conv.season} · Sem. {conv.round}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Important Decisions */}
              <div className="space-y-2 pt-4 border-t border-[#EDF2EF]">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-500">Decisões & Marcos</span>
                  <span className="font-mono text-slate-400 tabular-nums">
                    {president.memory.importantDecisions.length}
                  </span>
                </div>
                <div className="divide-y divide-[#EDF2EF]">
                  {president.memory.importantDecisions.map((dec) => (
                    <div key={dec.id} className="py-2 first:pt-0 last:pb-0">
                      <div className="text-xs text-slate-800 leading-snug">{dec.summary}</div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                        T{dec.season} · Sem. {dec.round}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Compacted Historical Digest */}
              {president.memory.compactedArchiveSummary && (
                <div className="space-y-1.5 pt-4 border-t border-[#EDF2EF]">
                  <div className="text-xs font-semibold text-slate-500">
                    Resumo Histórico Consolidado ({president.memory.totalCompactedCount})
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {president.memory.compactedArchiveSummary}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Right Institutional Meeting Room (8 columns) */}
      <section className="lg:col-span-8 bg-white border border-[#E2E8E5] rounded-xl overflow-hidden flex flex-col">
        {/* Institutional Header + Live Desk Context */}
        <div className="px-5 py-4 border-b border-[#E2E8E5] bg-[#F8FAF9] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Landmark className="w-4 h-4 text-[#0F764A] shrink-0" />
              <h3 className="font-display text-base font-bold text-slate-900 truncate">
                Conselho Consultivo — Reunião Institucional
              </h3>
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
              Temporada {clubCtx.season} · Semana {clubCtx.round}/{clubCtx.totalRounds}
            </div>
          </div>

          {/* Transparent Live Facts on the President's Desk */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 pt-2 border-t border-[#EDF2EF]">
            <span>
              Caixa:{' '}
              <strong className="font-mono tabular-nums text-slate-900">
                {formatMoney(clubCtx.finances.balance)}
              </strong>
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span>
              Verba:{' '}
              <strong className="font-mono tabular-nums text-[#0F764A]">
                {formatMoney(clubCtx.finances.transferBudget)}
              </strong>
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span>
              Liga:{' '}
              <strong className="font-mono tabular-nums text-slate-900">
                {clubCtx.sporting.leaguePosition
                  ? `${clubCtx.sporting.leaguePosition}º (${clubCtx.sporting.points} pts)`
                  : 'Pré-rodada'}
              </strong>
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span>
              Torcida:{' '}
              <strong className="font-mono tabular-nums text-slate-900">
                {clubCtx.leadership.fanApproval}%
              </strong>
            </span>
          </div>
        </div>

        {/* Meeting Transcript */}
        <div
          role="log"
          aria-live="polite"
          aria-label="Histórico da reunião com o conselheiro institucional"
          className="p-5 space-y-4 min-h-[340px] max-h-[470px] overflow-y-auto bg-[#F4F7F5]/65"
        >
          {president.recentTranscript.map((msg) => {
            const isManager = msg.sender === 'manager';
            return (
              <article
                key={msg.id}
                className={`flex flex-col ${isManager ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[90%] rounded-xl px-4 py-3.5 text-sm leading-relaxed border ${
                    isManager
                      ? 'bg-[#E9F7F0] border-[#B8E6CF] text-slate-900'
                      : 'bg-white border-[#E2E8E5] text-slate-800'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 text-xs mb-1.5">
                    <span
                      className={`font-semibold ${
                        isManager ? 'text-[#0F764A]' : 'text-slate-900'
                      }`}
                    >
                      {isManager
                        ? `${msg.senderName} (CEO)`
                        : `${president.identity.institutionalRole || 'Conselheiro'} ${msg.senderName}`}
                    </span>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-mono tabular-nums">
                      {msg.tone && (
                        <>
                          <span className="font-sans font-medium text-slate-600">
                            {TONE_LABELS[msg.tone]}
                          </span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      <span>
                        T{msg.season} S{msg.round}
                      </span>
                    </div>
                  </div>

                  <p className="whitespace-pre-line">{msg.text}</p>

                  {msg.advisorySuggestions && msg.advisorySuggestions.length > 0 && (
                    <div className="mt-3 pt-2.5 border-t border-[#EDF2EF] space-y-1">
                      <div className="text-[11px] font-semibold text-slate-500">
                        Recomendações do Conselho Consultivo (caráter consultivo)
                      </div>
                      <ul className="space-y-1 text-xs text-slate-700">
                        {msg.advisorySuggestions.map((sug, idx) => (
                          <li key={idx} className="flex items-start gap-1.5">
                            <span className="text-[#0F764A]" aria-hidden="true">
                              –
                            </span>
                            <span>{sug}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {msg.blockedAuthorityNote && (
                    <div className="mt-3 pt-2.5 border-t border-amber-200 text-xs text-amber-800 flex items-start gap-2">
                      <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                      <span>{msg.blockedAuthorityNote}</span>
                    </div>
                  )}
                </div>
              </article>
            );
          })}

          {isSending && (
            <div className="flex items-start">
              <div className="rounded-xl px-4 py-3 bg-white border border-[#E2E8E5] text-xs text-slate-600 inline-flex items-center gap-2.5">
                <Loader2 className="w-4 h-4 animate-spin text-[#0F764A] shrink-0" />
                <span>
                  Conselheiro {president.identity.name} analisando os relatórios atuais do {club.shortName}...
                </span>
              </div>
            </div>
          )}

          <div ref={transcriptEndRef} />
        </div>

        {/* Honest API Error / Availability Banner */}
        {errorState && (
          <div
            role="alert"
            className="mx-5 mt-4 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-semibold">Comunicação com o Conselho Consultivo indisponível</div>
                <p className="text-amber-800 leading-relaxed">{errorState.message}</p>
              </div>
            </div>
            {errorState.retryable && (
              <button
                type="button"
                disabled={isSending}
                onClick={() => void handleSubmitMessage(errorState.lastAttemptText)}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white hover:bg-amber-100/70 border border-amber-300 text-amber-900 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Tentar novamente
              </button>
            )}
          </div>
        )}

        {/* Executive Free-Form Composer */}
        <div className="p-5 border-t border-[#E2E8E5] bg-white space-y-3">
          {/* Optional Conversation Starters (never a rigid form) */}
          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_TOPICS.map((topic) => (
              <button
                key={topic.label}
                type="button"
                disabled={isSending}
                onClick={() => {
                  setDraft(topic.prompt);
                  textareaRef.current?.focus();
                }}
                className="px-2.5 py-1 rounded-md bg-[#F4F7F5] hover:bg-[#E9F7F0] border border-[#E2E8E5] hover:border-[#B8E6CF] text-xs font-medium text-slate-700 hover:text-[#0F764A] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {topic.label}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSubmitMessage(draft);
            }}
            className="space-y-2.5"
          >
            <label htmlFor="president-message-input" className="sr-only">
              Mensagem para o conselheiro institucional do clube
            </label>
            <textarea
              id="president-message-input"
              ref={textareaRef}
              rows={3}
              maxLength={800}
              disabled={isSending}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={`Converse livremente com ${president.identity.name} (Conselho Consultivo) sobre finanças, orçamento, desempenho, expectativas ou rumos da gestão...`}
              className="w-full rounded-xl bg-[#F8FAF9] border border-[#CBD5D0] focus:border-[#0F764A] focus:bg-white focus:outline-none px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-500 resize-none leading-relaxed disabled:opacity-60"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-[11px] text-slate-500 flex items-center gap-2">
                <span className="font-mono tabular-nums">{draft.length}/800</span>
                <span aria-hidden="true">·</span>
                <span>
                  Papel estritamente consultivo — o CEO detém a autoridade executiva final.
                </span>
              </div>

              <button
                type="submit"
                disabled={isSending || draft.trim().length < 2}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {isSending ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Enviando...
                  </>
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5" />
                    Enviar ao Conselho
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </section>
    </div>
  );
};
