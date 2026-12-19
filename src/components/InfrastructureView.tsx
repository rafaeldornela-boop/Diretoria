import React, { useMemo } from 'react';
import {
  Club,
  ClubFacilities,
  GameState,
  StrategicProjectStatus,
} from '../types/game';
import {
  ensureFinancialGovernanceFields,
  getSuggestedStrategicProjects,
  type proposeStrategicProject,
} from '../engine/financialGovernanceEngine';
import { getYouthFacilityUpgradeCost } from '../engine/youthAcademyEngine';
import { formatMoney } from '../utils/format';
import { Building2, Landmark, Wallet } from 'lucide-react';

interface InfrastructureViewProps {
  state?: GameState;
  club: Club;
  onUpgradeFacility: (key: keyof ClubFacilities, cost: number, ceoApproved?: boolean) => void;
  onProposeStrategicProject?: (input: Parameters<typeof proposeStrategicProject>[1]) => void;
  onSubmitProjectForApproval?: (projectId: string) => void;
  onApproveStrategicProject?: (projectId: string) => void;
  onCancelStrategicProject?: (projectId: string) => void;
  onOpenCity?: () => void;
}

const PROJECT_STATUS_META: Record<
  StrategicProjectStatus,
  { label: string; className: string }
> = {
  proposto: { label: 'Proposto', className: 'text-slate-700' },
  aguardando_aprovacao: {
    label: 'Aguardando Aprovação (CEO)',
    className: 'text-amber-800',
  },
  aprovado: { label: 'Aprovado', className: 'text-sky-700' },
  em_execucao: { label: 'Em Execução', className: 'text-emerald-700' },
  concluido: { label: 'Concluído', className: 'text-emerald-800' },
  cancelado: { label: 'Cancelado', className: 'text-rose-700' },
};

const FACILITY_META: Array<{
  key: keyof ClubFacilities;
  name: string;
  effect: string;
}> = [
  {
    key: 'training',
    name: 'Centro de Treinamento',
    effect: 'Acelera a evolução técnica dos atletas ao fim da temporada.',
  },
  {
    key: 'youth',
    name: 'Academia de Base',
    effect: 'Aumenta a qualidade dos jovens talentos gerados pelo clube.',
  },
  {
    key: 'analytics',
    name: 'Centro de Análise Tática',
    effect: 'Melhora projeções de desempenho e precisão das contratações.',
  },
];

export const InfrastructureView: React.FC<InfrastructureViewProps> = ({
  state,
  club,
  onUpgradeFacility,
  onProposeStrategicProject,
  onSubmitProjectForApproval,
  onApproveStrategicProject,
  onCancelStrategicProject,
  onOpenCity,
}) => {
  const govState = useMemo(
    () => (state ? ensureFinancialGovernanceFields(state) : null),
    [state],
  );
  const suggestedProjects = useMemo(
    () => (govState ? getSuggestedStrategicProjects(govState) : []),
    [govState],
  );
  const governance = govState?.governance;
  const projects = governance?.projects || [];
  const activeOrPendingProjects = projects.filter(
    (p) =>
      p.status === 'proposto' ||
      p.status === 'aguardando_aprovacao' ||
      p.status === 'aprovado' ||
      p.status === 'em_execucao',
  ).length;

  const avgLevel = (
    (club.facilities.training + club.facilities.youth + club.facilities.analytics) /
    3
  )
    .toFixed(1)
    .replace('.', ',');

  const infraCap = governance?.financialPolicy?.infrastructureBudgetCap ?? 0;
  const infraSpent = governance?.infrastructureBudgetSpentSeason ?? 0;

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header */}
      <div className="min-w-0">
        <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 leading-tight text-balance flex items-center gap-2">
          <Landmark className="w-5 h-5 sm:w-6 sm:h-6 text-emerald-700 shrink-0" />
          <span>Infraestrutura do Clube</span>
        </h1>
        <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
          Expanda as instalações permanentes do {club.shortName} e aprove projetos estratégicos de longo prazo.
        </p>
      </div>

      {/* Compact Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4 font-mono tabular-nums">
        <div className="bg-white border border-[#E2E8E5] rounded-xl p-3 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-xs text-slate-500 font-sans mb-1 flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <span className="truncate">Saldo em Caixa</span>
          </div>
          <div className="text-base sm:text-xl font-bold text-slate-900 truncate">
            {formatMoney(club.balance)}
          </div>
        </div>

        <div className="bg-white border border-[#E2E8E5] rounded-xl p-3 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-xs text-slate-500 font-sans mb-1 truncate">
            Média Instalações
          </div>
          <div className="text-base sm:text-xl font-bold text-emerald-700 truncate">
            Nv. {avgLevel}/5
          </div>
        </div>

        <div className="bg-white border border-[#E2E8E5] rounded-xl p-3 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-xs text-slate-500 font-sans mb-1 truncate">
            Projetos Ativos
          </div>
          <div className="text-base sm:text-xl font-bold text-slate-900 truncate">
            {activeOrPendingProjects}
          </div>
        </div>

        <div className="bg-white border border-[#E2E8E5] rounded-xl p-3 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-xs text-slate-500 font-sans mb-1 truncate">
            Teto Anual Infra
          </div>
          <div className="text-sm sm:text-lg font-bold text-slate-900 truncate">
            {infraCap > 0 ? formatMoney(infraCap) : 'Livre'}
          </div>
          {infraCap > 0 && (
            <div className="text-[10px] sm:text-[11px] font-sans text-slate-500 mt-0.5 truncate">
              Gasto: {formatMoney(infraSpent)}
            </div>
          )}
        </div>
      </div>

      {/* Facilities Upgrades */}
      <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-3">
        <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
          <Building2 className="w-4 h-4 text-emerald-700 shrink-0" />
          Instalações Permanentes
        </h2>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          {FACILITY_META.map((f) => {
            const level = club.facilities[f.key];
            const cost = f.key === 'youth' ? getYouthFacilityUpgradeCost(club) : level * 1_800_000;
            const maxed = level >= 5;
            return (
              <div
                key={f.key}
                className="flex flex-col justify-between gap-3 bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-3.5"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">{f.name}</span>
                    <span className="font-mono text-xs font-bold text-emerald-700 tabular-nums shrink-0">
                      Nv. {level}/5
                    </span>
                  </div>
                  <div className="flex items-center gap-1 pt-0.5">
                    {[1, 2, 3, 4, 5].map((step) => (
                      <span
                        key={step}
                        className={`h-1.5 flex-1 rounded-full ${
                          step <= level ? 'bg-[#0F764A]' : 'bg-[#D6E0DA]'
                        }`}
                      />
                    ))}
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed pt-1">{f.effect}</p>
                </div>

                <button
                  type="button"
                  disabled={maxed || club.balance < cost}
                  onClick={() => onUpgradeFacility(f.key, cost)}
                  className="w-full min-h-[42px] sm:min-h-[36px] px-3.5 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:bg-[#E2E8E5] disabled:text-slate-500 text-white text-xs font-semibold font-mono tabular-nums cursor-pointer whitespace-nowrap transition-colors"
                >
                  {maxed ? 'Nível Máximo' : `Expandir (${formatMoney(cost)})`}
                </button>
              </div>
            );
          })}
        </div>

        {/* Stadium cross-reference (expansion managed under City urban projects) */}
        <div className="mt-1 pt-3 border-t border-[#E2E8E5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <div className="text-xs font-bold text-slate-900">
              Estádio Municipal — {club.stadiumName}
            </div>
            <div className="text-[11px] text-slate-600 font-mono tabular-nums">
              {club.stadiumCapacity.toLocaleString('pt-BR')} lugares · Obra urbana Nv.{' '}
              {state?.town.projects.stadium ?? 1}/5
            </div>
          </div>
          {onOpenCity && (
            <button
              type="button"
              onClick={onOpenCity}
              className="min-h-[38px] sm:min-h-[34px] px-3.5 py-1.5 rounded-lg bg-[#F4F7F5] hover:bg-[#EDF2EF] border border-[#E2E8E5] text-emerald-700 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              Expandir na aba Cidade →
            </button>
          )}
        </div>
      </div>

      {/* Strategic Projects Lifecycle */}
      {governance && (
        <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-4 sm:space-y-5">
          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-emerald-700 shrink-0" />
              Projetos Estratégicos
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Propostas passam pela análise do CFO e aprovação do CEO antes da execução.
            </p>
          </div>

          {onProposeStrategicProject && suggestedProjects.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {suggestedProjects.map((sp) => (
                <div
                  key={sp.key}
                  className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-3.5 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 leading-snug">
                        {sp.name}
                      </span>
                      <span className="text-[11px] font-mono font-bold text-emerald-700 tabular-nums shrink-0">
                        {formatMoney(sp.estimatedCost)} · {sp.durationRounds}s
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {sp.proposerName} ({sp.proposerRole})
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      {sp.expectedBenefits}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(sp.disabledReason)}
                    onClick={() =>
                      onProposeStrategicProject({
                        name: sp.name,
                        description: sp.description,
                        proposerName: sp.proposerName,
                        proposerRole: sp.proposerRole,
                        area: sp.area,
                        estimatedCost: sp.estimatedCost,
                        durationRounds: sp.durationRounds,
                        expectedBenefits: sp.expectedBenefits,
                        targetEffect: sp.targetEffect,
                        submitImmediately: false,
                      })
                    }
                    className="w-full sm:w-auto sm:self-end min-h-[42px] sm:min-h-[34px] px-3.5 py-2 sm:py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:bg-[#E2E8E5] disabled:text-slate-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    {sp.disabledReason || 'Propor Projeto'}
                  </button>
                </div>
              ))}
            </div>
          )}

          {projects.length > 0 ? (
            <div className="space-y-2.5">
              {projects.map((proj) => {
                const statusMeta = PROJECT_STATUS_META[proj.status];
                return (
                  <div
                    key={proj.id}
                    className="border border-[#E2E8E5] rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                        <span className={`font-semibold ${statusMeta.className}`}>
                          {statusMeta.label}
                        </span>
                        <span className="text-slate-400" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-emerald-700 font-semibold">
                          {formatMoney(proj.estimatedCost)} · {proj.durationRounds} sem.
                        </span>
                      </div>
                      <div className="text-xs font-bold text-slate-900">{proj.name}</div>
                      <div className="text-[11px] text-slate-500 leading-relaxed">
                        {proj.proposerName} ({proj.proposerRole}) · {proj.expectedBenefits}
                      </div>
                      <div className="text-[11px] text-slate-700 leading-relaxed">
                        CFO ({proj.cfoViabilityStatus}): {proj.cfoViabilityNote}
                      </div>
                      {proj.status === 'em_execucao' && (
                        <div className="text-[11px] font-mono tabular-nums text-emerald-700">
                          T{proj.startSeason}·S{proj.startRound} → Prev. T
                          {proj.expectedCompletionSeason}·S{proj.expectedCompletionRound} (Deb.:{' '}
                          {formatMoney(proj.chargedCost)})
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                      {proj.status === 'proposto' && onSubmitProjectForApproval && (
                        <button
                          type="button"
                          onClick={() => onSubmitProjectForApproval(proj.id)}
                          className="min-h-[42px] sm:min-h-[34px] px-3 py-2 sm:py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          Enviar ao CEO
                        </button>
                      )}
                      {(proj.status === 'proposto' ||
                        proj.status === 'aguardando_aprovacao' ||
                        proj.status === 'aprovado') &&
                        onApproveStrategicProject && (
                          <button
                            type="button"
                            disabled={club.balance < proj.estimatedCost}
                            onClick={() => onApproveStrategicProject(proj.id)}
                            className="min-h-[42px] sm:min-h-[34px] px-3 py-2 sm:py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:bg-[#E2E8E5] disabled:text-slate-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Aprovar & Executar
                          </button>
                        )}
                      {(proj.status === 'proposto' ||
                        proj.status === 'aguardando_aprovacao' ||
                        proj.status === 'aprovado') &&
                        onCancelStrategicProject && (
                          <button
                            type="button"
                            onClick={() => onCancelStrategicProject(proj.id)}
                            className="min-h-[42px] sm:min-h-[34px] px-3 py-2 sm:py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Cancelar
                          </button>
                        )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Nenhum projeto estratégico em carteira nesta temporada. Proponha um projeto acima para análise do CFO.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
