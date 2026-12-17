import React from 'react';
import {
  BookOpen,
  FileCheck2,
  FileText,
  Mic,
  PenTool,
  ShieldCheck,
} from 'lucide-react';
import type {
  GameState,
  NewsOutlet,
  PressJournalistDisposition,
} from '../types/game';
import {
  ALL_PRESS_OUTLETS,
  getLeadJournalistForOutlet,
  getPressOutletProfile,
  migratePressAIState,
} from '../ai/pressAI';
import {
  describeJournalistBehavior,
  getEffectiveOutletCredibility,
  getJournalistDispositionLabel,
  summarizeObservableInteractionHistory,
} from '../engine/pressRepercussionEngine';

interface PressOutletsDirectoryProps {
  state: GameState;
  onRequestColumn: (outlet: NewsOutlet, journalistId: string) => void;
  onRequestExclusive: (journalistId: string) => void;
}

const STATEMENT_STATUS_STYLES: Record<string, { label: string; color: string }> = {
  ativa: { label: 'Em vigência', color: 'text-emerald-700' },
  cumprida: { label: 'Cumprida', color: 'text-[#0F764A]' },
  descumprida: { label: 'Descumprida', color: 'text-rose-700' },
  condicao_alterada: { label: 'Condição alterada', color: 'text-slate-600' },
  confirmada: { label: 'Confirmada', color: 'text-sky-700' },
  contradita: { label: 'Contradita pela imprensa', color: 'text-rose-700' },
  arquivada: { label: 'Arquivada', color: 'text-slate-500' },
};

const DISPOSITION_TONE: Record<PressJournalistDisposition, string> = {
  receptivo: 'text-[#0F764A]',
  profissional: 'text-slate-700',
  exigente: 'text-amber-800',
  reticente: 'text-rose-700',
};

const SOURCE_LABELS: Record<string, string> = {
  nota_oficial: 'Nota Oficial',
  coletiva: 'Coletiva',
  entrevista: 'Entrevista',
};

export const PressOutletsDirectory: React.FC<PressOutletsDirectoryProps> = ({
  state,
  onRequestColumn,
  onRequestExclusive,
}) => {
  const migrated = migratePressAIState(state);
  const press = migrated.pressAI!;
  const corrections = press.correctionHistory || [];

  return (
    <div className="space-y-6">
      {/* 5 Outlets & Anchor Journalists */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#0F764A]">
              <BookOpen className="w-4 h-4" />
              <span>Redações & Setoristas</span>
            </div>
            <h2 className="font-display text-lg font-bold text-slate-900 mt-0.5">
              Veículos que Cobrem o Clube
            </h2>
          </div>
          <p className="text-xs text-slate-500">
            Cada redação acompanha o clube com critérios próprios; o relacionamento aparece na postura editorial e nas perguntas.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {ALL_PRESS_OUTLETS.map((outletName) => {
            const outlet = getPressOutletProfile(outletName);
            const journalist = getLeadJournalistForOutlet(outletName);
            const outletRel = press.outletRelations[outletName];
            const jMem = press.journalistMemories[journalist.id];
            const effectiveCredibility = getEffectiveOutletCredibility(
              outletName,
              outletRel,
            );
            const disposition: PressJournalistDisposition =
              jMem?.interviewDisposition || 'profissional';
            const behaviorNote =
              jMem?.recentBehaviorNote || describeJournalistBehavior(jMem);
            const historyLine = summarizeObservableInteractionHistory(
              jMem?.interactionStats,
            );
            const totalMemories =
              (jMem?.memories.length || 0) + (jMem?.totalCompactedCount || 0);
            const correctionsCount = outletRel?.editorialCorrectionsCount || 0;

            return (
              <article
                key={outletName}
                className="bg-white border border-[#E2E8E5] rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  {/* Outlet Header */}
                  <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#E2E8E5]">
                    <div className="min-w-0 flex-1">
                      <h3 className="font-display text-base font-bold text-slate-900">
                        {outlet.outlet}
                      </h3>
                      <div className="text-xs text-slate-500 mt-0.5 leading-snug">
                        {outlet.scopeLabel} · {outlet.editorialProfile}
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono tabular-nums">
                      <div className="text-xs font-bold text-slate-900">
                        Cred. {effectiveCredibility}/100
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {outletRel?.articlesPublished ?? 0} matéria(s)
                        {correctionsCount > 0 ? ` · ${correctionsCount} errata(s)` : ''}
                      </div>
                    </div>
                  </div>

                  {/* Coverage Tendency */}
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {outlet.coverageTendency}
                  </p>

                  {/* Lead Journalist Profile */}
                  <div className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-lg p-3.5 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-bold text-slate-900">
                          {journalist.name}
                        </span>
                        <span className="text-xs text-slate-500">
                          {' '}
                          · {journalist.roleTitle}
                        </span>
                      </div>
                      <span className="text-[11px] font-semibold text-[#0F764A] inline-flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Rigor {journalist.rigorLevel}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      <strong className="text-slate-800">{journalist.personalityLabel}:</strong>{' '}
                      {journalist.personalityDescription}
                    </p>
                  </div>

                  {/* Discrete Observable Editorial Posture (NO friendship progress bar) */}
                  <div className="pt-2 border-t border-[#EDF2EF] space-y-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                      <span className="text-slate-500">Postura editorial:</span>
                      <span className={`font-semibold ${DISPOSITION_TONE[disposition]}`}>
                        {getJournalistDispositionLabel(disposition)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {behaviorNote}
                    </p>
                    <div className="text-[11px] text-slate-500 pt-0.5">
                      {historyLine}
                    </div>
                  </div>

                  {/* Stored Memories Preview */}
                  {jMem && jMem.memories.length > 0 && (
                    <div className="space-y-1 pt-2 border-t border-[#EDF2EF]">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Caderno do setorista ({totalMemories} anotação{totalMemories !== 1 ? 'ões' : ''}):
                      </div>
                      <ul className="space-y-1 text-xs text-slate-600">
                        {jMem.memories.slice(0, 2).map((m) => (
                          <li key={m.id} className="leading-snug">
                            <span className="font-mono text-[11px] text-slate-500">
                              T{m.season}R{m.round}:
                            </span>{' '}
                            {m.summary}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#E2E8E5]">
                  <button
                    type="button"
                    onClick={() => onRequestColumn(outlet.outlet, journalist.id)}
                    className="px-3 py-1.5 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <PenTool className="w-3.5 h-3.5 text-[#0F764A]" />
                    Pautar Matéria
                  </button>
                  <button
                    type="button"
                    onClick={() => onRequestExclusive(journalist.id)}
                    className="px-3 py-1.5 rounded-lg bg-white hover:bg-[#F8FAF9] border border-[#CBD5D0] text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Mic className="w-3.5 h-3.5 text-[#0F764A]" />
                    Conceder Exclusiva
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Public Statements & Promises Archive */}
      <section className="bg-white border border-[#E2E8E5] rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-700">
              <FileText className="w-4 h-4" />
              <span>Arquivo da Imprensa</span>
            </div>
            <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 mt-0.5">
              Declarações e Compromissos Públicos Registrados
            </h2>
          </div>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {press.publicStatements.length} arquivo(s)
          </span>
        </div>

        {press.publicStatements.length === 0 ? (
          <p className="text-xs text-slate-500 leading-relaxed">
            Nenhuma declaração pública arquivada ainda. Notas oficiais da diretoria e respostas em coletivas passam a ser acompanhadas aqui, com prazo de verificação quando envolvem compromisso público.
          </p>
        ) : (
          <div className="divide-y divide-[#E2E8E5]">
            {press.publicStatements.map((stmt) => {
              const stMeta =
                STATEMENT_STATUS_STYLES[stmt.status] || STATEMENT_STATUS_STYLES.ativa;
              return (
                <div key={stmt.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2 text-slate-500">
                      <span className="font-mono tabular-nums font-semibold text-slate-700">
                        T{stmt.season} · Sem. {stmt.round}
                      </span>
                      <span>·</span>
                      <span>{SOURCE_LABELS[stmt.source] || stmt.source}</span>
                      {stmt.outlet && (
                        <>
                          <span>·</span>
                          <span>{stmt.outlet}</span>
                        </>
                      )}
                      {stmt.isPromise && (
                        <>
                          <span>·</span>
                          <span className="font-semibold text-amber-700">
                            Compromisso Público
                            {stmt.deadlineRound
                              ? ` (prazo T${stmt.deadlineSeason ?? stmt.season} · Sem. ${stmt.deadlineRound})`
                              : ''}
                          </span>
                        </>
                      )}
                    </div>
                    <span className={`font-semibold ${stMeta.color}`}>
                      {stMeta.label}
                    </span>
                  </div>
                  <div className="text-xs font-bold text-slate-900">{stmt.topic}</div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {stmt.statementSummary}
                  </p>
                  {stmt.evaluationNote && (
                    <p className="text-[11px] text-slate-500 leading-relaxed pt-0.5">
                      <span className="font-semibold text-slate-700">Apuração da redação:</span>{' '}
                      {stmt.evaluationNote}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Editorial Corrections & Disproof History (only when present) */}
      {corrections.length > 0 && (
        <section className="bg-white border border-[#E2E8E5] rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700">
                <FileCheck2 className="w-4 h-4 text-[#0F764A]" />
                <span>Histórico Editorial</span>
              </div>
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 mt-0.5">
                Erratas e Desmentidos Registrados
              </h2>
            </div>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {corrections.length} registro(s)
            </span>
          </div>

          <div className="divide-y divide-[#E2E8E5]">
            {corrections.map((corr) => (
              <div key={corr.id} className="py-3 first:pt-0 last:pb-0 space-y-1 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono tabular-nums font-semibold text-slate-700">
                      T{corr.season} · Sem. {corr.round}
                    </span>
                    <span>·</span>
                    <span>{corr.outlet}</span>
                  </div>
                  <span className="font-semibold text-slate-700 uppercase tracking-wide text-[10px]">
                    {corr.resultingStatus === 'desmentida' ? 'Desmentido' : 'Errata'}
                  </span>
                </div>
                <div className="font-semibold text-slate-900">{corr.originalClaim}</div>
                <p className="text-slate-600 leading-relaxed">{corr.correctionNote}</p>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  <span className="font-semibold text-slate-700">Evidência verificável:</span>{' '}
                  {corr.verifiableEvidence}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
