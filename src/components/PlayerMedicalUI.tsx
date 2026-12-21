import React from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  GitCompareArrows,
  ShieldAlert,
  Stethoscope,
} from 'lucide-react';
import {
  CONDITION_BAND_META,
  CONFIDENCE_LABELS,
  DIVERGENCE_LEVEL_LABELS,
  INJURY_FAMILY_LABELS,
  INJURY_SEVERITY_LABELS,
  RECOMMENDATION_LABELS,
  RISK_LEVEL_LABELS,
  type PlayerMedicalView,
  type VisualSemanticTone,
} from '../utils/medicalDisplay';
import type { MedicalIntelligenceAssessment } from '../engine/medicalIntelligenceEngine';

const LIGHT_TONE_TEXT: Record<VisualSemanticTone, string> = {
  emerald: 'text-emerald-700',
  sky: 'text-sky-700',
  slate: 'text-slate-600',
  amber: 'text-amber-700',
  rose: 'text-rose-700',
  indigo: 'text-indigo-700',
};

const DARK_TONE_TEXT: Record<VisualSemanticTone, string> = {
  emerald: 'text-emerald-300',
  sky: 'text-sky-300',
  slate: 'text-slate-300',
  amber: 'text-amber-300',
  rose: 'text-rose-300',
  indigo: 'text-indigo-300',
};

const LIGHT_BADGE_CLASS: Record<VisualSemanticTone, { solid: string; dashed: string }> = {
  emerald: {
    solid: 'bg-emerald-50 text-emerald-800 border border-emerald-300',
    dashed: 'bg-emerald-50/70 text-emerald-800 border border-dashed border-emerald-300',
  },
  sky: {
    solid: 'bg-sky-50 text-sky-800 border border-sky-300',
    dashed: 'bg-sky-50/70 text-sky-800 border border-dashed border-sky-300',
  },
  slate: {
    solid: 'bg-slate-100 text-slate-700 border border-slate-300',
    dashed: 'bg-slate-50 text-slate-600 border border-dashed border-slate-300',
  },
  amber: {
    solid: 'bg-amber-50 text-amber-800 border border-amber-300',
    dashed: 'bg-amber-50/70 text-amber-800 border border-dashed border-amber-300',
  },
  rose: {
    solid: 'bg-rose-50 text-rose-800 border border-rose-300',
    dashed: 'bg-rose-50/70 text-rose-800 border border-dashed border-rose-300',
  },
  indigo: {
    solid: 'bg-indigo-50 text-indigo-800 border border-indigo-300',
    dashed: 'bg-indigo-50/70 text-indigo-800 border border-dashed border-indigo-300',
  },
};

const DARK_BADGE_CLASS: Record<VisualSemanticTone, { solid: string; dashed: string }> = {
  emerald: {
    solid: 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/50',
    dashed: 'bg-emerald-500/10 text-emerald-200 border border-dashed border-emerald-400/40',
  },
  sky: {
    solid: 'bg-sky-500/20 text-sky-200 border border-sky-400/50',
    dashed: 'bg-sky-500/10 text-sky-200 border border-dashed border-sky-400/40',
  },
  slate: {
    solid: 'bg-white/10 text-slate-200 border border-white/25',
    dashed: 'bg-white/5 text-slate-300 border border-dashed border-white/20',
  },
  amber: {
    solid: 'bg-amber-500/20 text-amber-200 border border-amber-400/50',
    dashed: 'bg-amber-500/10 text-amber-200 border border-dashed border-amber-400/40',
  },
  rose: {
    solid: 'bg-rose-500/25 text-rose-200 border border-rose-400/60',
    dashed: 'bg-rose-500/10 text-rose-200 border border-dashed border-rose-400/45',
  },
  indigo: {
    solid: 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/50',
    dashed: 'bg-indigo-500/10 text-indigo-200 border border-dashed border-indigo-400/45',
  },
};

/**
 * Qualitative physical condition label replacing raw fitness% exposure.
 */
export const MedicalConditionBadge: React.FC<{
  view: PlayerMedicalView;
  surface?: 'light' | 'dark';
  className?: string;
}> = ({ view, surface = 'light', className = '' }) => {
  const colorCls =
    surface === 'dark'
      ? DARK_TONE_TEXT[view.conditionTone]
      : LIGHT_TONE_TEXT[view.conditionTone];

  return (
    <span
      className={`font-sans font-semibold whitespace-nowrap ${colorCls} ${className}`}
      title={
        view.hasConfirmedInjury && view.medicalAssessment.confirmedInjury
          ? `Fato confirmado: ${view.medicalAssessment.confirmedInjury.label}`
          : `Condição física percebida (confiança ${CONFIDENCE_LABELS[view.medicalAssessment.confidence].toLowerCase()})`
      }
    >
      {view.conditionLabel}
    </span>
  );
};

/**
 * Compact medical alert indicator. Confirmed facts use solid border;
 * perceived estimates and divergences use dashed border.
 */
export const MedicalAlertChip: React.FC<{
  view: PlayerMedicalView;
  surface?: 'light' | 'dark';
  compact?: boolean;
}> = ({ view, surface = 'light', compact = false }) => {
  const { badge } = view;
  if (badge.kind === 'none') return null;

  const palette = surface === 'dark' ? DARK_BADGE_CLASS : LIGHT_BADGE_CLASS;
  const cls = badge.isConfirmedFact ? palette[badge.tone].solid : palette[badge.tone].dashed;
  const Icon =
    badge.kind === 'confirmed_injury'
      ? ShieldAlert
      : badge.kind === 'divergence'
        ? GitCompareArrows
        : AlertTriangle;

  return (
    <span
      title={badge.title}
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-sans font-semibold whitespace-nowrap shrink-0 ${cls}`}
    >
      <Icon className="w-3 h-3 shrink-0" />
      <span>{compact ? badge.shortLabel : badge.label}</span>
    </span>
  );
};

const AssessmentCard: React.FC<{
  title: string;
  assessment: MedicalIntelligenceAssessment;
  icon: React.ReactNode;
}> = ({ title, assessment, icon }) => {
  const isFact = assessment.confirmedInjury !== null;
  const riskTone: VisualSemanticTone =
    assessment.riskLevel === 'confirmado' || assessment.riskLevel === 'alto'
      ? 'rose'
      : assessment.riskLevel === 'elevado' || assessment.riskLevel === 'moderado'
        ? 'amber'
        : 'emerald';
  const badgeCls = isFact
    ? LIGHT_BADGE_CLASS[riskTone].solid
    : LIGHT_BADGE_CLASS[riskTone].dashed;

  return (
    <div className="bg-white border border-[#E2E8E5] rounded-xl p-3.5 space-y-2.5 flex flex-col">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
            {icon}
            <span className="truncate">{title}</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 truncate">
            {assessment.staffContextLabel}
          </div>
        </div>
        <span
          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold whitespace-nowrap shrink-0 ${badgeCls}`}
        >
          {isFact ? 'Fato confirmado' : `Risco ${RISK_LEVEL_LABELS[assessment.riskLevel]}`}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 text-[11px]">
        <div className="bg-[#F4F7F5] rounded-lg px-2.5 py-1.5">
          <div className="text-[10px] text-slate-500">Condição percebida</div>
          <div className="font-semibold text-slate-900 mt-0.5">
            {CONDITION_BAND_META[assessment.conditionBand].label}
          </div>
        </div>
        <div className="bg-[#F4F7F5] rounded-lg px-2.5 py-1.5">
          <div className="text-[10px] text-slate-500">Confiança</div>
          <div className="font-semibold text-slate-900 mt-0.5">
            {CONFIDENCE_LABELS[assessment.confidence]}
          </div>
        </div>
      </div>

      {assessment.suspectedSignals.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Sinais suspeitos (estimativa)
          </div>
          <ul className="space-y-1">
            {assessment.suspectedSignals.map((sig, idx) => (
              <li
                key={`${sig.kind}-${sig.family ?? 'gen'}-${idx}`}
                className="text-[11px] text-slate-700 bg-amber-50/60 border border-dashed border-amber-200 rounded-md px-2 py-1 flex items-center justify-between gap-2"
              >
                <span className="min-w-0 leading-snug">
                  {sig.label}
                  {sig.family && (
                    <span className="text-amber-800 font-medium">
                      {' '}
                      · {INJURY_FAMILY_LABELS[sig.family]}
                    </span>
                  )}
                </span>
                <span className="text-[10px] text-slate-500 whitespace-nowrap shrink-0">
                  {CONFIDENCE_LABELS[sig.certainty]}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-auto pt-2 border-t border-[#EDF2EF] space-y-1">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="text-slate-500">Recomendação consultiva</span>
          <span className="font-semibold text-slate-900">
            {RECOMMENDATION_LABELS[assessment.recommendation]}
          </span>
        </div>
        <p className="text-[11px] text-slate-600 leading-relaxed">{assessment.rationale}</p>
      </div>
    </div>
  );
};

/**
 * Full individual medical intelligence section for senior players in PlayerDetailModal.
 * Strictly separates confirmed injury facts from estimated risk assessments and never
 * exposes hidden physicalProfile attributes or internal numeric risk scores.
 */
export const PlayerMedicalSection: React.FC<{
  view: PlayerMedicalView;
}> = ({ view }) => {
  const med = view.medicalAssessment;
  const fact = med.confirmedInjury;

  return (
    <section
      aria-label="Situação médica e percepção física"
      className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-4 space-y-3.5"
    >
      {/* Section Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
          <Stethoscope className="w-4 h-4 text-[#0F764A] shrink-0" />
          Situação Médica & Condição Física
        </h3>
        <span
          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold whitespace-nowrap ${
            fact
              ? 'bg-rose-50 text-rose-800 border border-rose-300'
              : 'bg-white text-slate-600 border border-dashed border-slate-300'
          }`}
        >
          {fact ? 'Fato clínico confirmado' : 'Avaliações estimadas (consultivas)'}
        </span>
      </div>

      {/* Confirmed Injury Fact Banner */}
      {fact ? (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-rose-900">
                  {fact.label}{' '}
                  <span className="font-semibold text-rose-700">
                    · {fact.unavailableForMatch ? 'Indisponível' : 'Desconforto ativo'}
                  </span>
                </div>
                <div className="text-[11px] text-rose-800 mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5">
                  <span>Família: {INJURY_FAMILY_LABELS[fact.family]}</span>
                  <span>· Gravidade: {INJURY_SEVERITY_LABELS[fact.severity]}</span>
                  {fact.bodyArea && <span>· Região: {fact.bodyArea.replace(/_/g, ' ')}</span>}
                </div>
              </div>
            </div>
            <span className="px-2 py-0.5 rounded bg-rose-100 border border-rose-300 text-[10px] font-bold text-rose-900 uppercase tracking-wide shrink-0">
              Fato
            </span>
          </div>

          {fact.estimatedReturn && (
            <div className="bg-white/80 border border-rose-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-rose-900">
                {fact.estimatedReturn.label}
              </span>
              <span className="text-rose-700">
                Incerteza {CONFIDENCE_LABELS[fact.estimatedReturn.uncertainty].toLowerCase()}
              </span>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white border border-[#E2E8E5] rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 text-slate-700 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            Sem lesão confirmada no momento
          </span>
          <span className="text-[11px] text-slate-500">
            Condição percebida:{' '}
            <MedicalConditionBadge view={view} surface="light" />
          </span>
        </div>
      )}

      {/* External club notice vs internal dual-lens assessments */}
      {view.isExternalView ? (
        <div className="bg-white border border-dashed border-[#CBD5D0] rounded-xl px-3.5 py-2.5 text-[11px] text-slate-600">
          Observação externa: sem acesso às avaliações médicas internas ou à percepção do treinador do clube atual.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <AssessmentCard
              title="Avaliação Médica"
              assessment={med}
              icon={<Stethoscope className="w-3.5 h-3.5 text-[#0F764A] shrink-0" />}
            />
            {view.coachAssessment && (
              <AssessmentCard
                title="Percepção do Treinador"
                assessment={view.coachAssessment}
                icon={<Activity className="w-3.5 h-3.5 text-sky-700 shrink-0" />}
              />
            )}
          </div>

          {view.divergence?.hasDivergence && (
            <div className="bg-indigo-50 border border-dashed border-indigo-300 rounded-xl px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-indigo-900">
              <GitCompareArrows className="w-4 h-4 text-indigo-700 shrink-0 mt-0.5" />
              <div className="space-y-0.5 min-w-0">
                <div className="font-bold">
                  Divergência {DIVERGENCE_LEVEL_LABELS[view.divergence.level].toLowerCase()} entre avaliação médica e treinador
                </div>
                <div className="text-indigo-800 leading-snug">{view.divergence.summary}</div>
              </div>
            </div>
          )}
        </>
      )}

      <p className="text-[10px] text-slate-500 leading-snug">
        Informações meramente consultivas — a decisão de utilização permanece com o gestor e a comissão técnica. Estimativas dependem da estrutura do clube e da leitura dos profissionais.
      </p>
    </section>
  );
};
