import React, { useEffect, useMemo, useState } from 'react';
import {
  Club,
  ClubFacilities,
  FinancialPolicy,
  FinancialRecord,
  FootballEcosystemState,
  GameState,
  InstitutionalObjectiveCategory,
  InstitutionalObjectiveMetricKey,
  NegotiationSystemState,
  Player,
  Scout,
  StrategicProjectStatus,
} from '../types/game';
import {
  computeFinancialProjections,
  ensureFinancialGovernanceFields,
  getCFOMemberName,
  getSuggestedStrategicProjects,
  type proposeStrategicProject,
  type upsertInstitutionalObjective,
} from '../engine/financialGovernanceEngine';
import { computeClubEffectiveWeeklyWages } from '../engine/footballEcosystemEngine';
import { getYouthFacilityUpgradeCost } from '../engine/youthAcademyEngine';
import { formatMoney } from '../utils/format';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  FileSignature,
  GraduationCap,
  ShieldCheck,
  Target,
  TrendingDown,
  TrendingUp,
  Wallet,
  Wrench,
} from 'lucide-react';

interface FinancesViewProps {
  state?: GameState;
  club: Club;
  squad: Player[];
  players?: Record<string, Player>;
  clubs?: Record<string, Club>;
  scouts: Scout[];
  records: FinancialRecord[];
  ecosystem?: FootballEcosystemState;
  negotiations?: NegotiationSystemState;
  youthWeeklyCost?: number;
  onReallocateBudget: (
    newTransferBudget: number,
    newWageBudget: number,
    ceoApproved?: boolean,
  ) => void;
  onUpgradeFacility: (key: keyof ClubFacilities, cost: number, ceoApproved?: boolean) => void;
  onUpdateFinancialPolicy?: (policy: Partial<FinancialPolicy>) => void;
  onProposeStrategicProject?: (input: Parameters<typeof proposeStrategicProject>[1]) => void;
  onSubmitProjectForApproval?: (projectId: string) => void;
  onApproveStrategicProject?: (projectId: string) => void;
  onCancelStrategicProject?: (projectId: string) => void;
  onExecuteRoutineMaintenance?: (facilityKey: keyof ClubFacilities) => void;
  onUpsertObjective?: (input: Parameters<typeof upsertInstitutionalObjective>[1]) => void;
  onRemoveObjective?: (objectiveId: string) => void;
}

const PROJECT_STATUS_META: Record<
  StrategicProjectStatus,
  { label: string; className: string }
> = {
  proposto: { label: 'Proposto', className: 'bg-slate-100 text-slate-700' },
  aguardando_aprovacao: {
    label: 'Aguardando Aprovação (CEO)',
    className: 'bg-amber-100 text-amber-800',
  },
  aprovado: { label: 'Aprovado', className: 'bg-sky-100 text-sky-800' },
  em_execucao: { label: 'Em Execução', className: 'bg-emerald-100 text-emerald-800' },
  concluido: { label: 'Concluído', className: 'bg-emerald-700 text-white' },
  cancelado: { label: 'Cancelado', className: 'bg-rose-100 text-rose-700' },
};

const OBJECTIVE_CATEGORY_LABELS: Record<InstitutionalObjectiveCategory, string> = {
  esportivo: 'Esportivo',
  financeiro: 'Financeiro',
  base: 'Categorias de Base',
  infraestrutura: 'Infraestrutura',
  crescimento_institucional: 'Crescimento Institucional',
};

export const FinancesView: React.FC<FinancesViewProps> = ({
  state,
  club,
  squad,
  players,
  clubs,
  scouts,
  records,
  ecosystem,
  negotiations,
  youthWeeklyCost = 0,
  onReallocateBudget,
  onUpgradeFacility,
  onUpdateFinancialPolicy,
  onProposeStrategicProject,
  onSubmitProjectForApproval,
  onApproveStrategicProject,
  onCancelStrategicProject,
  onExecuteRoutineMaintenance,
  onUpsertObjective,
  onRemoveObjective,
}) => {
  const govState = useMemo(
    () => (state ? ensureFinancialGovernanceFields(state) : null),
    [state],
  );
  const projections = useMemo(
    () => (govState ? computeFinancialProjections(govState) : null),
    [govState],
  );
  const suggestedProjects = useMemo(
    () => (govState ? getSuggestedStrategicProjects(govState) : []),
    [govState],
  );
  const governance = govState?.governance;
  const financialPolicy = governance?.financialPolicy;
  const cfoName = govState ? getCFOMemberName(govState) : 'Diretor Financeiro (CFO)';

  const wageBreakdown = players ? computeClubEffectiveWeeklyWages(club.id, players) : null;
  const weeklyWages = projections
    ? projections.weeklyPlayerWages
    : wageBreakdown
      ? wageBreakdown.totalWeeklyWages
      : squad.reduce((sum, p) => sum + p.wage, 0);
  const weeklyScouts = projections
    ? projections.weeklyScoutsCost
    : scouts.filter((s) => s.hired).reduce((sum, s) => sum + s.weeklyWage, 0);
  const avgHomeTicket = Math.round(
    (club.stadiumCapacity * (0.76 + (club.reputation / 100) * 0.2) * 38) / 2,
  );
  const weeklyRevenueEst = projections
    ? projections.weeklyRecurringRevenue
    : club.sponsorWeekly + club.tvRightsWeekly + avgHomeTicket;
  const weeklyExpenseEst = projections
    ? projections.weeklyWageBill + projections.weeklyOperationalCosts
    : weeklyWages + weeklyScouts + youthWeeklyCost;
  const weeklyNet = projections ? projections.weeklyProjectedNet : weeklyRevenueEst - weeklyExpenseEst;

  // Budget reallocation slider: shift +/- within governance policy
  const totalPool = club.transferBudget + club.wageBudget * 35;
  const [sliderTransfer, setSliderTransfer] = useState(club.transferBudget);
  useEffect(() => {
    setSliderTransfer(club.transferBudget);
  }, [club.transferBudget]);

  const proposedWageFromSlider = Math.max(50_000, Math.round((totalPool - sliderTransfer) / 35));
  const exceedsPolicyLimits = Boolean(
    financialPolicy &&
      (sliderTransfer > financialPolicy.transferBudgetLimit ||
        proposedWageFromSlider > financialPolicy.wageCapLimit ||
        proposedWageFromSlider < weeklyWages),
  );

  const handleSliderChange = (val: number) => {
    setSliderTransfer(val);
    const remainingForWages = Math.max(50_000, Math.round((totalPool - val) / 35));
    const willExceed = Boolean(
      financialPolicy &&
        (val > financialPolicy.transferBudgetLimit ||
          remainingForWages > financialPolicy.wageCapLimit ||
          remainingForWages < weeklyWages),
    );
    if (!willExceed) {
      onReallocateBudget(val, remainingForWages, false);
    }
  };

  // CEO policy draft state
  const [policyDraft, setPolicyDraft] = useState<FinancialPolicy | null>(
    financialPolicy ?? null,
  );
  useEffect(() => {
    if (financialPolicy) {
      setPolicyDraft(financialPolicy);
    }
  }, [financialPolicy]);

  const [financeTab, setFinanceTab] = useState<'overview' | 'infra' | 'governance' | 'ledger'>(
    'overview',
  );

  // New institutional objective form
  const [objCategory, setObjCategory] = useState<InstitutionalObjectiveCategory>('esportivo');
  const [objTitle, setObjTitle] = useState('');
  const [objMetric, setObjMetric] = useState<InstitutionalObjectiveMetricKey>('league_position');
  const [objTarget, setObjTarget] = useState<number>(4);

  const facilityMeta: Array<{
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

  const incomeTotal = records
    .filter((r) => r.amount > 0)
    .reduce((s, r) => s + r.amount, 0);
  const expenseTotal = Math.abs(
    records.filter((r) => r.amount < 0).reduce((s, r) => s + r.amount, 0),
  );
  const maxBar = Math.max(1, incomeTotal, expenseTotal);

  const pendingProjectsCount = (governance?.projects || []).filter(
    (p) => p.status === 'aguardando_aprovacao' || p.status === 'proposto',
  ).length;
  const cfoAlertsCount = projections?.cfoAlerts.length ?? 0;

  const tabs = [
    {
      id: 'overview' as const,
      label: 'Resumo & Caixa',
      mobileLabel: 'Resumo',
      icon: Wallet,
      count: cfoAlertsCount > 0 ? cfoAlertsCount : undefined,
      countTone: 'amber' as const,
    },
    {
      id: 'infra' as const,
      label: 'Infra & Projetos',
      mobileLabel: 'Infraestrutura',
      icon: Building2,
      count: pendingProjectsCount > 0 ? pendingProjectsCount : undefined,
      countTone: 'amber' as const,
    },
    ...(governance
      ? [
          {
            id: 'governance' as const,
            label: 'Diretrizes & Metas',
            mobileLabel: 'Metas & CEO',
            icon: Target,
            count: undefined,
            countTone: 'neutral' as const,
          },
        ]
      : []),
    {
      id: 'ledger' as const,
      label: 'Extrato & Contratos',
      mobileLabel: 'Extrato',
      icon: FileSignature,
      count: undefined,
      countTone: 'neutral' as const,
    },
  ];

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header */}
      <div className="min-w-0">
        <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 leading-tight text-balance">
          Gestão Financeira & Infraestrutura
        </h1>
        <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
          Controle fluxo de caixa, orçamento, diretrizes do CEO e investimentos nas instalações do clube.
        </p>
      </div>

      {/* Top 4 KPI Cards — Compact 2x2 Grid on Mobile, 4-Col on Desktop */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4 font-mono tabular-nums">
        <div className="bg-white border border-[#E2E8E5] rounded-xl p-3 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-xs text-slate-500 font-sans mb-1 flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <span className="truncate">Saldo em Caixa</span>
          </div>
          <div className="text-base sm:text-2xl font-bold text-slate-900 truncate">
            {formatMoney(club.balance)}
          </div>
        </div>

        <div className="bg-white border border-[#E2E8E5] rounded-xl p-3 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-xs text-slate-500 font-sans mb-1 truncate">
            Orç. Transferências
          </div>
          <div className="text-base sm:text-2xl font-bold text-emerald-700 truncate">
            {formatMoney(club.transferBudget)}
          </div>
        </div>

        <div className="bg-white border border-[#E2E8E5] rounded-xl p-3 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-xs text-slate-500 font-sans mb-1 truncate">
            Folha / Teto (/sem)
          </div>
          <div className="text-sm sm:text-xl font-bold text-slate-900 truncate">
            {formatMoney(weeklyWages)}
          </div>
          <div className="text-[10px] sm:text-xs text-slate-500 truncate mt-0.5">
            Teto {formatMoney(club.wageBudget)}
          </div>
          {wageBreakdown && (wageBreakdown.loanedInCount > 0 || wageBreakdown.loanedOutCount > 0) && (
            <div className="hidden sm:block text-[11px] font-sans text-sky-700 mt-0.5 truncate">
              Rateio: {wageBreakdown.loanedInCount} receb. · {wageBreakdown.loanedOutCount} ced.
            </div>
          )}
        </div>

        <div className="bg-white border border-[#E2E8E5] rounded-xl p-3 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-xs text-slate-500 font-sans mb-1 flex items-center gap-1.5">
            {weeklyNet >= 0 ? (
              <TrendingUp className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            ) : (
              <TrendingDown className="w-3.5 h-3.5 text-rose-700 shrink-0" />
            )}
            <span className="truncate">Líquido / Rodada</span>
          </div>
          <div
            className={`text-base sm:text-2xl font-bold truncate ${
              weeklyNet >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {weeklyNet >= 0 ? '+' : ''}
            {formatMoney(weeklyNet)}
          </div>
          {youthWeeklyCost > 0 && (
            <div className="text-[10px] sm:text-[11px] font-sans text-slate-500 mt-0.5 truncate">
              Base: {formatMoney(youthWeeklyCost)}/sem
            </div>
          )}
        </div>
      </div>

      {/* Section Switcher — Symmetrical 2x2 Grid on Mobile, Segmented Bar on Desktop */}
      <div
        role="tablist"
        aria-label="Seções de finanças"
        className={`bg-[#E9EFEA] border border-[#DCE5DF] rounded-xl p-1 grid ${
          tabs.length === 4 ? 'grid-cols-2' : 'grid-cols-3'
        } sm:inline-flex items-center gap-1 w-full sm:w-auto`}
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = financeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFinanceTab(tab.id)}
              className={`min-h-[44px] sm:min-h-[38px] px-2.5 sm:px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap truncate ${
                active
                  ? 'bg-[#0F764A] text-white shadow-xs'
                  : 'text-slate-700 hover:bg-white/70'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden truncate">{tab.mobileLabel}</span>
              <span className="hidden sm:inline">{tab.label}</span>
              {tab.count !== undefined && (
                <span
                  className={`font-mono tabular-nums text-[11px] font-bold ${
                    active ? 'text-amber-200' : 'text-amber-700'
                  }`}
                >
                  ({tab.count})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ============================================================
          TAB 1: RESUMO & CAIXA (Budget Allocation + CFO Projections)
         ============================================================ */}
      {financeTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6">
          {/* Budget Slider + Revenue/Expense Chart */}
          <div className="lg:col-span-6 bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-4 sm:space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
                Realocação de Orçamento
              </h2>
              {governance && (
                <span className="text-[11px] font-mono text-slate-500">
                  CFO: {cfoName}
                </span>
              )}
            </div>

            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-2.5">
                  <div className="text-[10px] font-sans text-slate-500">Transferências</div>
                  <div className="text-emerald-700 font-bold text-sm mt-0.5 truncate">
                    {formatMoney(sliderTransfer)}
                  </div>
                </div>
                <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-2.5">
                  <div className="text-[10px] font-sans text-slate-500">Teto Salarial /sem</div>
                  <div className="text-sky-700 font-bold text-sm mt-0.5 truncate">
                    {formatMoney(proposedWageFromSlider)}
                  </div>
                </div>
              </div>

              <div className="py-1">
                <input
                  type="range"
                  min={Math.round(totalPool * 0.1)}
                  max={Math.round(totalPool * 0.85)}
                  step={100_000}
                  value={Math.min(
                    Math.round(totalPool * 0.85),
                    Math.max(Math.round(totalPool * 0.1), sliderTransfer),
                  )}
                  onChange={(e) => handleSliderChange(Number(e.target.value))}
                  aria-label="Ajustar proporção entre orçamento de transferências e salários"
                  className="w-full h-2 accent-[#0F764A] cursor-pointer"
                />
              </div>

              {financialPolicy && exceedsPolicyLimits && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                  <span className="text-amber-900 leading-relaxed">
                    Ultrapassa a diretriz vigente (Transf.:{' '}
                    {formatMoney(financialPolicy.transferBudgetLimit)} · Folha:{' '}
                    {formatMoney(financialPolicy.wageCapLimit)}/sem) ou a folha atual.
                  </span>
                  <button
                    type="button"
                    onClick={() => onReallocateBudget(sliderTransfer, proposedWageFromSlider, true)}
                    className="w-full sm:w-auto min-h-[42px] sm:min-h-[34px] px-3.5 py-2 sm:py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Autorizar como CEO
                  </button>
                </div>
              )}
            </div>

            <div className="pt-3.5 border-t border-[#E2E8E5] space-y-3">
              <div className="text-xs font-semibold text-slate-900">
                Balanço Acumulado (Receitas vs Despesas)
              </div>
              <div className="space-y-2.5 text-xs font-mono tabular-nums">
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-slate-700 font-sans">Total de Receitas</span>
                    <span className="text-emerald-700 font-bold">
                      +{formatMoney(incomeTotal)}
                    </span>
                  </div>
                  <div className="h-2.5 bg-[#F4F7F5] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 rounded-full"
                      style={{ width: `${(incomeTotal / maxBar) * 100}%` }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-slate-700 font-sans">Total de Despesas</span>
                    <span className="text-rose-700 font-bold">
                      -{formatMoney(expenseTotal)}
                    </span>
                  </div>
                  <div className="h-2.5 bg-[#F4F7F5] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-rose-500 rounded-full"
                      style={{ width: `${(expenseTotal / maxBar) * 100}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* CFO Projections: Realized vs Projected & Risk Alerts */}
          {governance && projections && (
            <div className="lg:col-span-6 bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
                  Projeções do CFO
                </h2>
                <span
                  className={`text-xs font-semibold ${
                    projections.riskLevel === 'critico'
                      ? 'text-rose-700'
                      : projections.riskLevel === 'atencao'
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                  }`}
                >
                  Risco:{' '}
                  {projections.riskLevel === 'critico'
                    ? 'Crítico'
                    : projections.riskLevel === 'atencao'
                      ? 'Atenção'
                      : 'Saudável'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:gap-3 text-xs font-mono tabular-nums">
                <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 min-w-0">
                  <div className="text-[11px] text-slate-500 font-sans truncate">
                    Realizado na Temp.
                  </div>
                  <div
                    className={`text-sm sm:text-base font-bold mt-0.5 truncate ${
                      projections.realizedNet >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {projections.realizedNet >= 0 ? '+' : ''}
                    {formatMoney(projections.realizedNet)}
                  </div>
                  <div className="text-[10px] sm:text-[11px] text-slate-500 font-sans mt-0.5 truncate">
                    +{formatMoney(projections.realizedIncome)} / -{formatMoney(projections.realizedExpense)}
                  </div>
                </div>

                <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 min-w-0">
                  <div className="text-[11px] text-slate-500 font-sans truncate">
                    Fim Temp. ({projections.remainingRounds} sem.)
                  </div>
                  <div
                    className={`text-sm sm:text-base font-bold mt-0.5 truncate ${
                      projections.projectedSeasonEndBalance >= (financialPolicy?.minCashReserve ?? 0)
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                    }`}
                  >
                    {formatMoney(projections.projectedSeasonEndBalance)}
                  </div>
                  <div className="text-[10px] sm:text-[11px] text-slate-500 font-sans mt-0.5 truncate">
                    Oper.: {formatMoney(projections.weeklyOperationalCosts)}/sem
                  </div>
                </div>

                <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 min-w-0">
                  <div className="text-[11px] text-slate-500 font-sans truncate">
                    Projetos a Pagar
                  </div>
                  <div className="text-sm font-bold text-slate-900 mt-0.5 truncate">
                    {formatMoney(projections.approvedProjectsCommitment)}
                  </div>
                </div>

                <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 min-w-0">
                  <div className="text-[11px] text-slate-500 font-sans truncate">
                    Parcelas Mercado
                  </div>
                  <div className="text-sm font-bold text-slate-900 mt-0.5 truncate">
                    {formatMoney(projections.futureTransferCommitments)}
                  </div>
                </div>
              </div>

              {projections.cfoAlerts.length > 0 && (
                <div className="space-y-2">
                  {projections.cfoAlerts.map((al) => (
                    <div
                      key={al.id}
                      className={`p-3 rounded-lg border text-xs flex items-start gap-2.5 ${
                        al.severity === 'critical'
                          ? 'bg-rose-50 border-rose-200 text-rose-900'
                          : al.severity === 'warning'
                            ? 'bg-amber-50 border-amber-200 text-amber-900'
                            : 'bg-sky-50 border-sky-200 text-sky-900'
                      }`}
                    >
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-semibold leading-snug">{al.title}</div>
                        <div className="text-[11px] opacity-90 leading-relaxed">{al.detail}</div>
                        <div className="text-[11px] font-medium pt-0.5">
                          CFO: {al.recommendation}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          TAB 2: INFRAESTRUTURA & PROJETOS ESTRATÉGICOS
         ============================================================ */}
      {financeTab === 'infra' && (
        <div className="space-y-4 sm:space-y-6">
          {/* Facilities Upgrades */}
          <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-3">
            <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-emerald-700 shrink-0" />
              Infraestrutura do Clube
            </h2>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              {facilityMeta.map((f) => {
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
          </div>

          {/* Strategic Projects Lifecycle & Routine Maintenance */}
          {governance && (
            <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-4 sm:space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    Projetos Estratégicos & Manutenção
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                    Propostas passam pela análise do CFO e aprovação do CEO antes da execução.
                  </p>
                </div>
                {onExecuteRoutineMaintenance && (
                  <button
                    type="button"
                    onClick={() => onExecuteRoutineMaintenance('training')}
                    className="w-full sm:w-auto min-h-[42px] sm:min-h-[36px] px-3.5 py-2 rounded-lg border border-[#CBD5D0] bg-[#F4F7F5] hover:bg-[#E2E8E5] text-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Wrench className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    Manutenção Rotineira CT (CFO)
                  </button>
                )}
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

              {(governance.projects || []).length > 0 ? (
                <div className="space-y-2.5">
                  {(governance.projects || []).map((proj) => {
                    const statusMeta = PROJECT_STATUS_META[proj.status];
                    return (
                      <div
                        key={proj.id}
                        className="border border-[#E2E8E5] rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                            <span className="font-semibold text-slate-700">{statusMeta.label}</span>
                            <span className="text-slate-400" aria-hidden="true">·</span>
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
      )}

      {/* ============================================================
          TAB 3: DIRETRIZES DO CEO & OBJETIVOS INSTITUCIONAIS
         ============================================================ */}
      {financeTab === 'governance' && governance && (
        <div className="space-y-4 sm:space-y-6">
          {/* CEO Financial Policy */}
          {policyDraft && (
            <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                  Diretrizes Financeiras do CEO
                </h2>
                <span className="text-[11px] text-slate-500">
                  CFO: <strong className="text-slate-800">{cfoName}</strong>
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium block">Limite Transferências</span>
                  <input
                    type="number"
                    step={100_000}
                    min={100_000}
                    value={policyDraft.transferBudgetLimit}
                    onChange={(e) =>
                      setPolicyDraft({ ...policyDraft, transferBudgetLimit: Number(e.target.value) })
                    }
                    className="w-full min-h-[44px] sm:min-h-[36px] px-3 py-2 rounded-lg border border-[#CBD5D0] bg-[#F8FAF9] font-mono tabular-nums text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium block">Teto Folha Salarial (/sem)</span>
                  <input
                    type="number"
                    step={25_000}
                    min={50_000}
                    value={policyDraft.wageCapLimit}
                    onChange={(e) =>
                      setPolicyDraft({ ...policyDraft, wageCapLimit: Number(e.target.value) })
                    }
                    className="w-full min-h-[44px] sm:min-h-[36px] px-3 py-2 rounded-lg border border-[#CBD5D0] bg-[#F8FAF9] font-mono tabular-nums text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium block">Reserva Mínima de Caixa</span>
                  <input
                    type="number"
                    step={100_000}
                    min={0}
                    value={policyDraft.minCashReserve}
                    onChange={(e) =>
                      setPolicyDraft({ ...policyDraft, minCashReserve: Number(e.target.value) })
                    }
                    className="w-full min-h-[44px] sm:min-h-[36px] px-3 py-2 rounded-lg border border-[#CBD5D0] bg-[#F8FAF9] font-mono tabular-nums text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium block">Teto Anual Infraestrutura</span>
                  <input
                    type="number"
                    step={100_000}
                    min={0}
                    value={policyDraft.infrastructureBudgetCap}
                    onChange={(e) =>
                      setPolicyDraft({
                        ...policyDraft,
                        infrastructureBudgetCap: Number(e.target.value),
                      })
                    }
                    className="w-full min-h-[44px] sm:min-h-[36px] px-3 py-2 rounded-lg border border-[#CBD5D0] bg-[#F8FAF9] font-mono tabular-nums text-slate-900"
                  />
                </label>
                <label className="space-y-1 sm:col-span-2 lg:col-span-2">
                  <span className="text-slate-600 font-medium block">Teto Anual Categorias de Base</span>
                  <input
                    type="number"
                    step={100_000}
                    min={0}
                    value={policyDraft.youthBudgetCap}
                    onChange={(e) =>
                      setPolicyDraft({ ...policyDraft, youthBudgetCap: Number(e.target.value) })
                    }
                    className="w-full min-h-[44px] sm:min-h-[36px] px-3 py-2 rounded-lg border border-[#CBD5D0] bg-[#F8FAF9] font-mono tabular-nums text-slate-900"
                  />
                </label>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
                <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                  Gasto Temp.: Infra {formatMoney(governance.infrastructureBudgetSpentSeason ?? 0)} · Base{' '}
                  {formatMoney(governance.youthBudgetSpentSeason ?? 0)}
                </div>
                {onUpdateFinancialPolicy && (
                  <button
                    type="button"
                    onClick={() => onUpdateFinancialPolicy(policyDraft)}
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Salvar Diretrizes do CEO
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Institutional Objectives (CEO) */}
          <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-4">
            <div>
              <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                <Target className="w-4 h-4 text-emerald-700 shrink-0" />
                Objetivos Institucionais do CEO
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Metas acompanhadas pelos resultados reais da temporada.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(governance.objectives || []).map((obj) => (
                <div
                  key={obj.id}
                  className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-emerald-700 truncate">
                        {OBJECTIVE_CATEGORY_LABELS[obj.category]}
                      </span>
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span
                        className={`font-semibold inline-flex items-center gap-1 shrink-0 ${
                          obj.status === 'atingido'
                            ? 'text-emerald-700'
                            : obj.status === 'em_risco' || obj.status === 'nao_atingido'
                              ? 'text-rose-700'
                              : 'text-sky-700'
                        }`}
                      >
                        {obj.status === 'atingido' && <CheckCircle2 className="w-3 h-3" />}
                        {obj.status === 'atingido'
                          ? 'Atingido'
                          : obj.status === 'em_risco'
                            ? 'Em Risco'
                            : obj.status === 'nao_atingido'
                              ? 'Não Atingido'
                              : 'Em Andamento'}
                      </span>
                    </div>
                    {onRemoveObjective && (
                      <button
                        type="button"
                        onClick={() => onRemoveObjective(obj.id)}
                        className="text-[11px] text-slate-500 hover:text-rose-700 cursor-pointer py-1 px-1.5 -my-1 -mr-1.5 shrink-0"
                      >
                        Remover
                      </button>
                    )}
                  </div>
                  <div className="text-xs font-bold text-slate-900">{obj.title}</div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-700">
                    Atual:{' '}
                    {obj.unit === 'dinheiro'
                      ? formatMoney(obj.currentValue)
                      : obj.unit === 'posicao'
                        ? `${obj.currentValue}º`
                        : obj.currentValue}{' '}
                    / Meta:{' '}
                    {obj.unit === 'dinheiro'
                      ? formatMoney(obj.targetValue)
                      : obj.unit === 'posicao'
                        ? `${obj.targetValue}º`
                        : obj.targetValue}
                  </div>
                  {obj.counselorNote && (
                    <div className="text-[11px] text-slate-500 italic leading-relaxed">
                      {obj.counselorNote}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {onUpsertObjective && (
              <div className="pt-3.5 border-t border-[#E2E8E5] grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end text-xs">
                <label className="sm:col-span-3 space-y-1">
                  <span className="text-slate-600 block font-medium">Categoria</span>
                  <select
                    value={objCategory}
                    onChange={(e) => setObjCategory(e.target.value as InstitutionalObjectiveCategory)}
                    className="w-full min-h-[44px] sm:min-h-[36px] px-2.5 py-2 rounded-lg border border-[#CBD5D0] bg-white"
                  >
                    <option value="esportivo">Esportivo</option>
                    <option value="financeiro">Financeiro</option>
                    <option value="base">Categorias de Base</option>
                    <option value="infraestrutura">Infraestrutura</option>
                    <option value="crescimento_institucional">Crescimento Institucional</option>
                  </select>
                </label>
                <label className="sm:col-span-4 space-y-1">
                  <span className="text-slate-600 block font-medium">Título da Meta (CEO)</span>
                  <input
                    type="text"
                    placeholder="Ex.: Alcançar G-4 ou Caixa de R$ 15M"
                    value={objTitle}
                    onChange={(e) => setObjTitle(e.target.value)}
                    className="w-full min-h-[44px] sm:min-h-[36px] px-2.5 py-2 rounded-lg border border-[#CBD5D0]"
                  />
                </label>
                <label className="sm:col-span-3 space-y-1">
                  <span className="text-slate-600 block font-medium">Indicador Real</span>
                  <select
                    value={objMetric}
                    onChange={(e) => setObjMetric(e.target.value as InstitutionalObjectiveMetricKey)}
                    className="w-full min-h-[44px] sm:min-h-[36px] px-2.5 py-2 rounded-lg border border-[#CBD5D0] bg-white"
                  >
                    <option value="league_position">Posição na Liga (≤)</option>
                    <option value="club_balance">Saldo em Caixa (≥)</option>
                    <option value="youth_promotions">Promovidos da Base (≥)</option>
                    <option value="youth_facility_level">Nível da Base (≥)</option>
                    <option value="avg_facility_level">Média Infraestrutura (≥)</option>
                    <option value="club_reputation">Reputação do Clube (≥)</option>
                    <option value="fan_approval">Aprovação da Torcida (≥)</option>
                  </select>
                </label>
                <label className="sm:col-span-1 space-y-1">
                  <span className="text-slate-600 block font-medium">Alvo</span>
                  <input
                    type="number"
                    value={objTarget}
                    onChange={(e) => setObjTarget(Number(e.target.value))}
                    className="w-full min-h-[44px] sm:min-h-[36px] px-2.5 py-2 rounded-lg border border-[#CBD5D0] font-mono tabular-nums"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const unit =
                      objMetric === 'league_position'
                        ? 'posicao'
                        : objMetric === 'club_balance'
                          ? 'dinheiro'
                          : objMetric === 'youth_facility_level' || objMetric === 'avg_facility_level'
                            ? 'nivel'
                            : objMetric === 'youth_promotions'
                              ? 'quantidade'
                              : 'pontos';
                    onUpsertObjective({
                      category: objCategory,
                      title: objTitle || `Meta: ${OBJECTIVE_CATEGORY_LABELS[objCategory]}`,
                      description: 'Objetivo institucional definido pelo CEO.',
                      metricKey: objMetric,
                      targetValue: objTarget,
                      unit,
                      lowerIsBetter: objMetric === 'league_position',
                    });
                    setObjTitle('');
                  }}
                  className="sm:col-span-1 w-full min-h-[44px] sm:min-h-[36px] px-3 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white font-semibold cursor-pointer"
                >
                  Criar
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================
          TAB 4: EXTRATO, CONTRATOS & FORMAÇÃO
         ============================================================ */}
      {financeTab === 'ledger' && (
        <div className="space-y-4 sm:space-y-6">
          {/* Ledger Table / Mobile Transaction List */}
          <div className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-[#E2E8E5] flex items-center justify-between gap-2">
              <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
                Extrato Financeiro Detalhado
              </h2>
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                {records.length} lançamento(s)
              </span>
            </div>

            {/* Mobile Transaction List */}
            <div className="sm:hidden divide-y divide-[#EDF2EF] max-h-[420px] overflow-y-auto">
              {records.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Nenhum lançamento registrado ainda.
                </div>
              ) : (
                records.map((r) => (
                  <div
                    key={r.id}
                    className="px-4 py-3 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-semibold text-slate-900 leading-snug">
                        {r.description}
                      </div>
                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-1.5">
                        <span className="font-mono tabular-nums">
                          T{r.season}·R{r.round}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-medium ${
                            r.category === 'Compensação de Formação'
                              ? 'text-emerald-700'
                              : r.category === 'Luvas & Comissões'
                                ? 'text-amber-700'
                                : r.category === 'Taxa de Empréstimo' ||
                                    r.category === 'Parcelas de Transferência' ||
                                    r.category === 'Bônus Contratuais'
                                  ? 'text-sky-700'
                                  : 'text-slate-600'
                          }`}
                        >
                          {r.category}
                        </span>
                      </div>
                    </div>
                    <span
                      className={`font-mono font-bold tabular-nums shrink-0 ${
                        r.amount >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {r.amount >= 0 ? '+' : ''}
                      {formatMoney(r.amount, false)}
                    </span>
                  </div>
                ))
              )}
            </div>

            {/* Desktop Ledger Table */}
            <div className="hidden sm:block overflow-x-auto max-h-[360px]">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F4F7F5] text-slate-500 border-b border-[#E2E8E5] sticky top-0">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Temp / Rod</th>
                    <th className="py-2.5 px-3 font-semibold">Categoria</th>
                    <th className="py-2.5 px-3 font-semibold">Descrição</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF2EF]">
                  {records.map((r) => (
                    <tr key={r.id} className="hover:bg-[#F8FAF9]">
                      <td className="py-2 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        T{r.season} · R{r.round}
                      </td>
                      <td
                        className={`py-2 px-3 font-medium whitespace-nowrap ${
                          r.category === 'Compensação de Formação'
                            ? 'text-emerald-700'
                            : r.category === 'Luvas & Comissões'
                              ? 'text-amber-700'
                              : r.category === 'Taxa de Empréstimo'
                                ? 'text-sky-700'
                                : r.category === 'Parcelas de Transferência' ||
                                    r.category === 'Bônus Contratuais'
                                  ? 'text-sky-700'
                                  : 'text-slate-700'
                        }`}
                      >
                        {r.category}
                      </td>
                      <td className="py-2 px-3 text-slate-800">{r.description}</td>
                      <td
                        className={`py-2 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                          r.amount >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {r.amount >= 0 ? '+' : ''}
                        {formatMoney(r.amount, false)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Contractual Commitments: Future Installments, Conditional Bonuses & Sell-On Clauses */}
          {negotiations && (() => {
            const pendingInstallments = negotiations.installments.filter(
              (inst) => inst.fromClubId === club.id && inst.seasonsRemaining > 0 && inst.remainingAmount > 0,
            );
            const pendingBonuses = negotiations.activeBonuses.filter(
              (b) => b.payerClubId === club.id && !b.settled,
            );
            const activeSellOns = negotiations.sellOnClauses.filter(
              (s) => s.holdingClubId === club.id && s.active,
            );
            const totalInstallmentsRemaining = pendingInstallments.reduce(
              (sum, inst) => sum + inst.remainingAmount,
              0,
            );
            const totalPotentialBonuses = pendingBonuses.reduce(
              (sum, b) => sum + b.amount,
              0,
            );

            const activeLoanClauses = Object.values(players || {}).filter(
              (p) =>
                p.activeLoan &&
                p.activeLoan.loanClubId === club.id &&
                (p.activeLoan.type === 'opcao_compra' || p.activeLoan.type === 'obrigacao_compra') &&
                (p.activeLoan.buyFee ?? 0) > 0 &&
                p.activeLoan.optionDecision !== 'recusada' &&
                p.activeLoan.optionDecision !== 'expirada',
            );

            return (
              <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                  <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                    <FileSignature className="w-4 h-4 text-sky-700 shrink-0" />
                    Compromissos Contratuais & Parcelas
                  </h2>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500">
                    {pendingInstallments.length} parc. · {pendingBonuses.length} bônus ·{' '}
                    {activeSellOns.length} rev. · {activeLoanClauses.length} empr.
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3 font-mono tabular-nums text-xs">
                  <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 flex sm:block items-center justify-between">
                    <div className="text-slate-500 font-sans">Parcelas Pendentes</div>
                    <div className="text-sm sm:text-base font-bold text-amber-700 sm:mt-0.5">
                      {formatMoney(totalInstallmentsRemaining)}
                    </div>
                  </div>
                  <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 flex sm:block items-center justify-between">
                    <div className="text-slate-500 font-sans">Exposição em Bônus</div>
                    <div className="text-sm sm:text-base font-bold text-sky-700 sm:mt-0.5">
                      {formatMoney(totalPotentialBonuses)}
                    </div>
                  </div>
                  <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 flex sm:block items-center justify-between">
                    <div className="text-slate-500 font-sans">Cláusulas de Revenda</div>
                    <div className="text-sm sm:text-base font-bold text-slate-900 sm:mt-0.5">
                      {activeSellOns.length} atleta(s)
                    </div>
                  </div>
                </div>

                {(pendingInstallments.length > 0 ||
                  pendingBonuses.length > 0 ||
                  activeSellOns.length > 0 ||
                  activeLoanClauses.length > 0) ? (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {pendingInstallments.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-xs font-semibold text-slate-700">
                          Cronograma de Parcelas de Transferência
                        </div>
                        <div className="divide-y divide-[#EDF2EF] border border-[#E2E8E5] rounded-lg bg-[#F4F7F5]">
                          {pendingInstallments.map((inst) => (
                            <div
                              key={inst.id}
                              className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 truncate">
                                  {inst.playerName}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  {clubs?.[inst.toClubId]?.name || 'Clube'} · Próx. T{inst.nextDueSeason} ({inst.seasonsRemaining}x)
                                </div>
                              </div>
                              <div className="text-right font-mono tabular-nums shrink-0">
                                <div className="font-bold text-amber-700">
                                  {formatMoney(inst.perSeasonAmount)}/temp
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  Saldo {formatMoney(inst.remainingAmount)}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {(pendingBonuses.length > 0 || activeSellOns.length > 0 || activeLoanClauses.length > 0) && (
                      <div className="space-y-1.5">
                        <div className="text-xs font-semibold text-slate-700">
                          Bônus, Revenda & Cláusulas de Empréstimo
                        </div>
                        <div className="divide-y divide-[#EDF2EF] border border-[#E2E8E5] rounded-lg bg-[#F4F7F5] max-h-56 overflow-y-auto">
                          {activeLoanClauses.map((lp) => {
                            const loan = lp.activeLoan!;
                            const isObligation = loan.type === 'obrigacao_compra';
                            return (
                              <div
                                key={`lc_${lp.id}`}
                                className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-900 truncate">
                                    {lp.name}{' '}
                                    <span
                                      className={
                                        isObligation
                                          ? 'text-amber-700 font-normal'
                                          : 'text-sky-700 font-normal'
                                      }
                                    >
                                      ({isObligation ? 'Obrigação' : 'Opção'})
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 truncate">
                                    Origem: {loan.originClubName}
                                  </div>
                                </div>
                                <span className="font-mono font-bold text-amber-700 tabular-nums shrink-0">
                                  {formatMoney(loan.buyFee ?? 0)}
                                </span>
                              </div>
                            );
                          })}
                          {pendingBonuses.slice(0, 8).map((bonus) => (
                            <div
                              key={bonus.id}
                              className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 truncate">
                                  {bonus.playerName}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  {bonus.description}
                                </div>
                              </div>
                              <span className="font-mono font-bold text-sky-700 tabular-nums shrink-0">
                                {formatMoney(bonus.amount)}
                              </span>
                            </div>
                          ))}
                          {activeSellOns.map((so) => (
                            <div
                              key={so.id}
                              className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 truncate">
                                  {so.playerName}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  Revenda p/ {clubs?.[so.beneficiaryClubId]?.name || so.beneficiaryClubName}
                                </div>
                              </div>
                              <span className="font-mono font-bold text-amber-700 tabular-nums shrink-0">
                                {so.percentage}%
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    Nenhum compromisso futuro de parcelamento, bônus condicional, empréstimo com compra ou revenda em aberto no momento.
                  </p>
                )}
              </div>
            );
          })()}

          {/* Formation Revenue & Solidarity Compensations */}
          {ecosystem?.clubFormationStats[club.id] && (() => {
            const clubStats = ecosystem.clubFormationStats[club.id];
            const clubCompEntries = ecosystem.compensationLedger
              .filter((rec) => rec.recipientClubId === club.id)
              .slice(0, 8);
            return (
              <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                    <GraduationCap className="w-4 h-4 text-emerald-700 shrink-0" />
                    Receitas de Formação & Solidariedade
                  </h2>
                  <span className="text-xs font-mono tabular-nums text-emerald-700">
                    Rep. Formadora: {clubStats.formativeReputation}/100
                  </span>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 font-mono tabular-nums text-xs">
                  <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 min-w-0">
                    <div className="text-[11px] text-slate-500 font-sans truncate">Solidariedade</div>
                    <div className="text-sm sm:text-base font-bold text-emerald-700 mt-0.5 truncate">
                      {formatMoney(clubStats.totalSolidarityEarned)}
                    </div>
                  </div>
                  <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 min-w-0">
                    <div className="text-[11px] text-slate-500 font-sans truncate">Comp. Formação</div>
                    <div className="text-sm sm:text-base font-bold text-sky-700 mt-0.5 truncate">
                      {formatMoney(clubStats.totalTrainingCompEarned)}
                    </div>
                  </div>
                  <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 min-w-0">
                    <div className="text-[11px] text-slate-500 font-sans truncate">Vendas da Base</div>
                    <div className="text-sm sm:text-base font-bold text-amber-700 mt-0.5 truncate">
                      {formatMoney(clubStats.totalAcademySalesRevenue)}
                    </div>
                  </div>
                  <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 min-w-0">
                    <div className="text-[11px] text-slate-500 font-sans truncate">Prom. / Vend.</div>
                    <div className="text-sm sm:text-base font-bold text-slate-900 mt-0.5">
                      {clubStats.graduatesPromoted} / {clubStats.graduatesSold}
                    </div>
                  </div>
                </div>

                {clubCompEntries.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-slate-700">
                      Últimas Compensações Recebidas
                    </div>
                    <div className="divide-y divide-[#EDF2EF] border border-[#E2E8E5] rounded-lg bg-[#F4F7F5]">
                      {clubCompEntries.map((comp) => (
                        <div
                          key={comp.id}
                          className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">
                              {comp.playerName}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {comp.fromClubName} → {comp.toClubName} ·{' '}
                              {Math.round(comp.contributionWeight * 100)}%
                              {comp.isInternational ? ' · Int.' : ''}
                            </div>
                          </div>
                          <span className="font-mono font-bold text-emerald-700 tabular-nums shrink-0">
                            +{formatMoney(comp.amount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    Nenhuma compensação externa recebida ainda. Quando atletas formados aqui forem negociados entre outros clubes, os valores aparecem automaticamente neste histórico.
                  </p>
                )}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
};
