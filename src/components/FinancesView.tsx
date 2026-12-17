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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Gestão Financeira & Infraestrutura
        </h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Controle fluxo de caixa, realoque orçamento entre contratações e salários e invista nas instalações do clube.
        </p>
      </div>

      {/* Top 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 font-mono tabular-nums">
        <div className="bg-white border border-[#E2E8E5] rounded-xl p-4">
          <div className="text-xs text-slate-500 font-sans mb-1 flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-emerald-700" />
            Saldo Bancário Global
          </div>
          <div className="text-2xl font-bold text-slate-900">
            {formatMoney(club.balance)}
          </div>
        </div>

        <div className="bg-white border border-[#E2E8E5] rounded-xl p-4">
          <div className="text-xs text-slate-500 font-sans mb-1">Orçamento de Transferências</div>
          <div className="text-2xl font-bold text-emerald-700">
            {formatMoney(club.transferBudget)}
          </div>
        </div>

        <div className="bg-white border border-[#E2E8E5] rounded-xl p-4">
          <div className="text-xs text-slate-500 font-sans mb-1">Folha / Teto Salarial</div>
          <div className="text-xl font-bold text-slate-900">
            {formatMoney(weeklyWages)}
            <span className="text-xs text-slate-500 font-normal">
              {' '}
              / {formatMoney(club.wageBudget)}
            </span>
          </div>
          {wageBreakdown && (wageBreakdown.loanedInCount > 0 || wageBreakdown.loanedOutCount > 0) && (
            <div className="text-[11px] font-sans text-sky-700 mt-0.5">
              Rateio empréstimos: {wageBreakdown.loanedInCount} receb. · {wageBreakdown.loanedOutCount} ced.
            </div>
          )}
        </div>

        <div className="bg-white border border-[#E2E8E5] rounded-xl p-4">
          <div className="text-xs text-slate-500 font-sans mb-1 flex items-center gap-1.5">
            {weeklyNet >= 0 ? (
              <TrendingUp className="w-3.5 h-3.5 text-emerald-700" />
            ) : (
              <TrendingDown className="w-3.5 h-3.5 text-rose-700" />
            )}
            Projeção Líquida / Rodada
          </div>
          <div
            className={`text-2xl font-bold ${
              weeklyNet >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {weeklyNet >= 0 ? '+' : ''}{formatMoney(weeklyNet)}
          </div>
          {youthWeeklyCost > 0 && (
            <div className="text-[11px] font-sans text-slate-500 mt-0.5">
              Inclui Base & Formação ({formatMoney(youthWeeklyCost)}/sem)
            </div>
          )}
        </div>
      </div>

      {/* Budget Slider + Revenue/Expense Chart + Facilities */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white border border-[#E2E8E5] rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold text-slate-900">
              Realocação de Orçamento (Transferências ↔ Salários)
            </h2>
            {governance && (
              <span className="text-[11px] font-mono text-slate-500">
                CFO: {cfoName}
              </span>
            )}
          </div>

          <div>
            <div className="flex justify-between text-xs mb-2 font-mono tabular-nums">
              <span className="text-emerald-700 font-semibold">
                Transferências: {formatMoney(sliderTransfer)}
              </span>
              <span className="text-sky-700 font-semibold">
                Teto Salarial: {formatMoney(proposedWageFromSlider)}/sem
              </span>
            </div>
            <input
              type="range"
              min={Math.round(totalPool * 0.1)}
              max={Math.round(totalPool * 0.85)}
              step={100_000}
              value={Math.min(Math.round(totalPool * 0.85), Math.max(Math.round(totalPool * 0.1), sliderTransfer))}
              onChange={(e) => handleSliderChange(Number(e.target.value))}
              aria-label="Ajustar proporção entre orçamento de transferências e salários"
              className="w-full accent-emerald-500"
            />
            {financialPolicy && exceedsPolicyLimits && (
              <div className="mt-2.5 p-2.5 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-amber-900">
                  Esta realocação ultrapassa a diretriz vigente (Lim. Transf.:{' '}
                  {formatMoney(financialPolicy.transferBudgetLimit)} · Lim. Folha:{' '}
                  {formatMoney(financialPolicy.wageCapLimit)}/sem) ou a folha atual.
                </span>
                <button
                  type="button"
                  onClick={() => onReallocateBudget(sliderTransfer, proposedWageFromSlider, true)}
                  className="px-3 py-1.5 rounded-md bg-amber-700 hover:bg-amber-800 text-white font-semibold cursor-pointer"
                >
                  Autorizar como CEO
                </button>
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-[#E2E8E5] space-y-3">
            <div className="text-xs font-semibold text-slate-900">
              Balanço Acumulado (Receitas vs Despesas)
            </div>
            <div className="space-y-2 text-xs font-mono tabular-nums">
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-slate-700 font-sans">Total de Receitas</span>
                  <span className="text-emerald-700 font-bold">
                    +{formatMoney(incomeTotal)}
                  </span>
                </div>
                <div className="h-2.5 bg-[#F4F7F5] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-500"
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
                    className="h-full bg-red-500"
                    style={{ width: `${(expenseTotal / maxBar) * 100}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Facilities Upgrades */}
        <div className="lg:col-span-6 bg-white border border-[#E2E8E5] rounded-xl p-5 space-y-3">
          <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-emerald-700" />
            Infraestrutura do Clube
          </h2>
          {facilityMeta.map((f) => {
            const level = club.facilities[f.key];
            const cost = f.key === 'youth' ? getYouthFacilityUpgradeCost(club) : level * 1_800_000;
            const maxed = level >= 5;
            return (
              <div
                key={f.key}
                className="flex items-center justify-between gap-4 bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3.5"
              >
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    {f.name}{' '}
                    <span className="font-mono text-emerald-700 ml-1">Nível {level}/5</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{f.effect}</div>
                </div>

                <button
                  type="button"
                  disabled={maxed || club.balance < cost}
                  onClick={() => onUpgradeFacility(f.key, cost)}
                  className="px-3.5 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:bg-[#E2E8E5] disabled:text-slate-500 text-white text-xs font-semibold font-mono tabular-nums cursor-pointer shrink-0 whitespace-nowrap"
                >
                  {maxed ? 'Nível Máximo' : `Expandir (${formatMoney(cost)})`}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* CEO Financial Directives & CFO Projections (Realized vs Projected) */}
      {governance && projections && policyDraft && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* CEO Financial Policy */}
          <div className="lg:col-span-6 bg-white border border-[#E2E8E5] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                Diretrizes Financeiras do CEO
              </h2>
              <span className="text-[11px] text-slate-500">
                CFO: <strong className="text-slate-800">{cfoName}</strong>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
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
                  className="w-full px-3 py-1.5 rounded-lg border border-[#E2E8E5] font-mono tabular-nums"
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
                  className="w-full px-3 py-1.5 rounded-lg border border-[#E2E8E5] font-mono tabular-nums"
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
                  className="w-full px-3 py-1.5 rounded-lg border border-[#E2E8E5] font-mono tabular-nums"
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
                  className="w-full px-3 py-1.5 rounded-lg border border-[#E2E8E5] font-mono tabular-nums"
                />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="text-slate-600 font-medium block">Teto Anual Categorias de Base</span>
                <input
                  type="number"
                  step={100_000}
                  min={0}
                  value={policyDraft.youthBudgetCap}
                  onChange={(e) =>
                    setPolicyDraft({ ...policyDraft, youthBudgetCap: Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-[#E2E8E5] font-mono tabular-nums"
                />
              </label>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="text-[11px] text-slate-500 font-mono">
                Gasto Temp.: Infra {formatMoney(governance.infrastructureBudgetSpentSeason ?? 0)} · Base{' '}
                {formatMoney(governance.youthBudgetSpentSeason ?? 0)}
              </div>
              {onUpdateFinancialPolicy && (
                <button
                  type="button"
                  onClick={() => onUpdateFinancialPolicy(policyDraft)}
                  className="px-3.5 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold cursor-pointer"
                >
                  Salvar Diretrizes do CEO
                </button>
              )}
            </div>
          </div>

          {/* CFO Projections: Realized vs Projected & Risk Alerts */}
          <div className="lg:col-span-6 bg-white border border-[#E2E8E5] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-slate-900">
                Projeções do CFO (Realizado vs. Projetado)
              </h2>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                  projections.riskLevel === 'critico'
                    ? 'bg-rose-100 text-rose-800'
                    : projections.riskLevel === 'atencao'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                Risco: {projections.riskLevel === 'critico' ? 'Crítico' : projections.riskLevel === 'atencao' ? 'Atenção' : 'Saudável'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                <div className="text-slate-500 font-sans">Realizado na Temporada</div>
                <div
                  className={`text-base font-bold mt-0.5 ${
                    projections.realizedNet >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {projections.realizedNet >= 0 ? '+' : ''}
                  {formatMoney(projections.realizedNet)}
                </div>
                <div className="text-[11px] text-slate-500 font-sans mt-0.5">
                  +{formatMoney(projections.realizedIncome)} / -{formatMoney(projections.realizedExpense)}
                </div>
              </div>

              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                <div className="text-slate-500 font-sans">
                  Saldo Projetado Fim Temp. ({projections.remainingRounds} sem.)
                </div>
                <div
                  className={`text-base font-bold mt-0.5 ${
                    projections.projectedSeasonEndBalance >= (financialPolicy?.minCashReserve ?? 0)
                      ? 'text-emerald-700'
                      : 'text-amber-700'
                  }`}
                >
                  {formatMoney(projections.projectedSeasonEndBalance)}
                </div>
                <div className="text-[11px] text-slate-500 font-sans mt-0.5">
                  Operacional: {formatMoney(projections.weeklyOperationalCosts)}/sem
                </div>
              </div>

              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                <div className="text-slate-500 font-sans">Projetos Aprovados (A Pagar)</div>
                <div className="text-sm font-bold text-slate-900 mt-0.5">
                  {formatMoney(projections.approvedProjectsCommitment)}
                </div>
              </div>

              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                <div className="text-slate-500 font-sans">Compromissos Futuros Mercado</div>
                <div className="text-sm font-bold text-slate-900 mt-0.5">
                  {formatMoney(projections.futureTransferCommitments)}
                </div>
              </div>
            </div>

            {projections.cfoAlerts.length > 0 && (
              <div className="space-y-2">
                {projections.cfoAlerts.map((al) => (
                  <div
                    key={al.id}
                    className={`p-2.5 rounded-lg border text-xs flex items-start gap-2 ${
                      al.severity === 'critical'
                        ? 'bg-rose-50 border-rose-200 text-rose-900'
                        : al.severity === 'warning'
                          ? 'bg-amber-50 border-amber-200 text-amber-900'
                          : 'bg-sky-50 border-sky-200 text-sky-900'
                    }`}
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold">{al.title}</div>
                      <div className="text-[11px] opacity-90">{al.detail}</div>
                      <div className="text-[11px] font-medium mt-0.5">
                        Recomendação CFO: {al.recommendation}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Strategic Projects Lifecycle & Routine Maintenance */}
      {governance && (
        <div className="bg-white border border-[#E2E8E5] rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <Building2 className="w-4 h-4 text-emerald-700" />
                Projetos Estratégicos & Manutenção Rotineira
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Propostas das áreas passam pela análise de viabilidade do CFO e aprovação do CEO antes da execução e débito. Manutenções rotineiras ficam sob gestão direta do CFO.
              </p>
            </div>
            {onExecuteRoutineMaintenance && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onExecuteRoutineMaintenance('training')}
                  className="px-3 py-1.5 rounded-lg border border-[#E2E8E5] bg-[#F4F7F5] hover:bg-[#E2E8E5] text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Wrench className="w-3.5 h-3.5 text-slate-600" />
                  Manutenção Rotineira CT (CFO)
                </button>
              </div>
            )}
          </div>

          {onProposeStrategicProject && suggestedProjects.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {suggestedProjects.map((sp) => (
                <div
                  key={sp.key}
                  className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3.5 flex flex-col justify-between gap-2"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">{sp.name}</span>
                      <span className="text-[11px] font-mono font-semibold text-emerald-700">
                        {formatMoney(sp.estimatedCost)} · {sp.durationRounds} sem.
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Proponente: {sp.proposerName} ({sp.proposerRole})
                    </div>
                    <div className="text-[11px] text-slate-600 mt-1">{sp.expectedBenefits}</div>
                  </div>
                  <div className="flex justify-end">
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
                      className="px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:bg-[#E2E8E5] disabled:text-slate-500 text-white text-xs font-semibold cursor-pointer"
                    >
                      {sp.disabledReason || 'Propor Projeto'}
                    </button>
                  </div>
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
                    className="border border-[#E2E8E5] rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-1 max-w-2xl">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-slate-900">{proj.name}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${statusMeta.className}`}>
                          {statusMeta.label}
                        </span>
                        <span className="text-[11px] font-mono text-slate-600">
                          {formatMoney(proj.estimatedCost)} · {proj.durationRounds} sem.
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Proposto por {proj.proposerName} ({proj.proposerRole}) · {proj.expectedBenefits}
                      </div>
                      <div className="text-[11px] text-slate-700">
                        Parecer CFO ({proj.cfoViabilityStatus}): {proj.cfoViabilityNote}
                      </div>
                      {proj.status === 'em_execucao' && (
                        <div className="text-[11px] font-mono text-emerald-700">
                          Início: T{proj.startSeason}·S{proj.startRound} → Previsão: T
                          {proj.expectedCompletionSeason}·S{proj.expectedCompletionRound} (Debitado:{' '}
                          {formatMoney(proj.chargedCost)})
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {proj.status === 'proposto' && onSubmitProjectForApproval && (
                        <button
                          type="button"
                          onClick={() => onSubmitProjectForApproval(proj.id)}
                          className="px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer"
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
                            className="px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:bg-[#E2E8E5] disabled:text-slate-500 text-white text-xs font-semibold cursor-pointer"
                          >
                            Aprovar & Executar (CEO)
                          </button>
                        )}
                      {(proj.status === 'proposto' ||
                        proj.status === 'aguardando_aprovacao' ||
                        proj.status === 'aprovado') &&
                        onCancelStrategicProject && (
                          <button
                            type="button"
                            onClick={() => onCancelStrategicProject(proj.id)}
                            className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold cursor-pointer"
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

      {/* Institutional Objectives (CEO) */}
      {governance && (
        <div className="bg-white border border-[#E2E8E5] rounded-xl p-5 space-y-4">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
              <Target className="w-4 h-4 text-emerald-700" />
              Objetivos Institucionais do CEO
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Metas acompanhadas pelos resultados reais da temporada. O conselheiro institucional opina sem impor decisões ao CEO.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(governance.objectives || []).map((obj) => (
              <div
                key={obj.id}
                className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                    {OBJECTIVE_CATEGORY_LABELS[obj.category]}
                  </span>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 ${
                        obj.status === 'atingido'
                          ? 'bg-emerald-100 text-emerald-800'
                          : obj.status === 'em_risco' || obj.status === 'nao_atingido'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-sky-100 text-sky-800'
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
                    {onRemoveObjective && (
                      <button
                        type="button"
                        onClick={() => onRemoveObjective(obj.id)}
                        className="text-[11px] text-slate-400 hover:text-rose-700 cursor-pointer"
                      >
                        Remover
                      </button>
                    )}
                  </div>
                </div>
                <div className="text-xs font-bold text-slate-900">{obj.title}</div>
                <div className="text-[11px] font-mono text-slate-700">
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
                  <div className="text-[11px] text-slate-500 italic">{obj.counselorNote}</div>
                )}
              </div>
            ))}
          </div>

          {onUpsertObjective && (
            <div className="pt-3 border-t border-[#E2E8E5] grid grid-cols-1 sm:grid-cols-12 gap-2 items-end text-xs">
              <label className="sm:col-span-3 space-y-1">
                <span className="text-slate-600 block">Categoria</span>
                <select
                  value={objCategory}
                  onChange={(e) => setObjCategory(e.target.value as InstitutionalObjectiveCategory)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#E2E8E5] bg-white"
                >
                  <option value="esportivo">Esportivo</option>
                  <option value="financeiro">Financeiro</option>
                  <option value="base">Categorias de Base</option>
                  <option value="infraestrutura">Infraestrutura</option>
                  <option value="crescimento_institucional">Crescimento Institucional</option>
                </select>
              </label>
              <label className="sm:col-span-4 space-y-1">
                <span className="text-slate-600 block">Título da Meta (CEO)</span>
                <input
                  type="text"
                  placeholder="Ex.: Alcançar G-4 ou Caixa de R$ 15M"
                  value={objTitle}
                  onChange={(e) => setObjTitle(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#E2E8E5]"
                />
              </label>
              <label className="sm:col-span-3 space-y-1">
                <span className="text-slate-600 block">Indicador Real</span>
                <select
                  value={objMetric}
                  onChange={(e) => setObjMetric(e.target.value as InstitutionalObjectiveMetricKey)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#E2E8E5] bg-white"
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
                <span className="text-slate-600 block">Alvo</span>
                <input
                  type="number"
                  value={objTarget}
                  onChange={(e) => setObjTarget(Number(e.target.value))}
                  className="w-full px-2 py-1.5 rounded-lg border border-[#E2E8E5] font-mono"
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
                className="sm:col-span-1 px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white font-semibold cursor-pointer"
              >
                Criar
              </button>
            </div>
          )}
        </div>
      )}

      {/* Formation Revenue & Solidarity Compensations */}
      {ecosystem?.clubFormationStats[club.id] && (() => {
        const clubStats = ecosystem.clubFormationStats[club.id];
        const clubCompEntries = ecosystem.compensationLedger
          .filter((rec) => rec.recipientClubId === club.id)
          .slice(0, 8);
        return (
          <div className="bg-white border border-[#E2E8E5] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <GraduationCap className="w-4 h-4 text-emerald-700" />
                Receitas de Formação & Compensações (Clube Formador)
              </h2>
              <span className="text-xs font-mono text-emerald-700">
                Reputação Formadora: {clubStats.formativeReputation}/100
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 font-mono tabular-nums text-xs">
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                <div className="text-slate-500 font-sans">Solidariedade Recebida</div>
                <div className="text-base font-bold text-emerald-700 mt-0.5">
                  {formatMoney(clubStats.totalSolidarityEarned)}
                </div>
              </div>
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                <div className="text-slate-500 font-sans">Comp. Formação (Livre)</div>
                <div className="text-base font-bold text-sky-700 mt-0.5">
                  {formatMoney(clubStats.totalTrainingCompEarned)}
                </div>
              </div>
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                <div className="text-slate-500 font-sans">Vendas da Base</div>
                <div className="text-base font-bold text-amber-700 mt-0.5">
                  {formatMoney(clubStats.totalAcademySalesRevenue)}
                </div>
              </div>
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                <div className="text-slate-500 font-sans">Graduados Promovidos / Vendidos</div>
                <div className="text-base font-bold text-slate-900 mt-0.5">
                  {clubStats.graduatesPromoted} / {clubStats.graduatesSold}
                </div>
              </div>
            </div>

            {clubCompEntries.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-700">
                  Últimas Compensações Recebidas por Transferências de Terceiros
                </div>
                <div className="divide-y divide-[#EDF2EF] border border-[#E2E8E5] rounded-lg bg-[#F4F7F5]">
                  {clubCompEntries.map((comp) => (
                    <div
                      key={comp.id}
                      className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-slate-900">{comp.playerName}</span>{' '}
                        <span className="text-slate-500">
                          ({comp.fromClubName} → {comp.toClubName} ·{' '}
                          {Math.round(comp.contributionWeight * 100)}% formador
                          {comp.isInternational ? ' · Internacional' : ''})
                        </span>
                      </div>
                      <span className="font-mono font-bold text-emerald-700 tabular-nums">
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
          <div className="bg-white border border-[#E2E8E5] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <FileSignature className="w-4 h-4 text-sky-700" />
                Compromissos Contratuais & Parcelas Futuras
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {pendingInstallments.length} parcela(s) · {pendingBonuses.length} bônus ·{' '}
                {activeSellOns.length} revenda(s) · {activeLoanClauses.length} cláusula(s) de empréstimo
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono tabular-nums text-xs">
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                <div className="text-slate-500 font-sans">Parcelas Futuras Pendentes</div>
                <div className="text-base font-bold text-amber-700 mt-0.5">
                  {formatMoney(totalInstallmentsRemaining)}
                </div>
              </div>
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                <div className="text-slate-500 font-sans">Exposição em Bônus por Metas</div>
                <div className="text-base font-bold text-sky-700 mt-0.5">
                  {formatMoney(totalPotentialBonuses)}
                </div>
              </div>
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                <div className="text-slate-500 font-sans">Cláusulas de Futura Venda</div>
                <div className="text-base font-bold text-slate-900 mt-0.5">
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
                          className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">
                              {inst.playerName}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              Credor: {clubs?.[inst.toClubId]?.name || 'Clube'} · Próxima em T{inst.nextDueSeason} ({inst.seasonsRemaining} temp. rest.)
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
                    <div className="divide-y divide-[#EDF2EF] border border-[#E2E8E5] rounded-lg bg-[#F4F7F5] max-h-48 overflow-y-auto">
                      {activeLoanClauses.map((lp) => {
                        const loan = lp.activeLoan!;
                        const isObligation = loan.type === 'obrigacao_compra';
                        return (
                          <div
                            key={`lc_${lp.id}`}
                            className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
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
                                  ({isObligation ? 'Obrigação' : 'Opção — não obrigatória'})
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                Origem: {loan.originClubName} · Só contabilizada se ativada/exercida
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
                          className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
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
                          className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">
                              {so.playerName}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              Percentual de futura venda para {clubs?.[so.beneficiaryClubId]?.name || so.beneficiaryClubName}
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

      {/* Ledger Table */}
      <div className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E2E8E5]">
          <h2 className="font-display text-base font-bold text-slate-900">
            Extrato Financeiro Detalhado
          </h2>
        </div>
        <div className="overflow-x-auto max-h-[320px]">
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
                  <td className="py-2 px-4 font-mono tabular-nums text-slate-500">
                    T{r.season} · R{r.round}
                  </td>
                  <td
                    className={`py-2 px-3 font-medium ${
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
                    className={`py-2 px-4 text-right font-mono font-bold tabular-nums ${
                      r.amount >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {r.amount >= 0 ? '+' : ''}{formatMoney(r.amount, false)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
