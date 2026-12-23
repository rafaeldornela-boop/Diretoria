import React, { useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Minus,
  Plus,
} from 'lucide-react';
import { GameState } from '../types/game';
import {
  CEOSeasonPlanInput,
  CEOSeasonPlanObjectiveInput,
  getCEOSeasonPlanDefaults,
} from '../engine/financialGovernanceEngine';
import { ClubCrest } from './ClubCrest';
import { formatMoney } from '../utils/format';

interface SeasonPlanningModalProps {
  state: GameState;
  onConfirm: (plan: CEOSeasonPlanInput) => void;
}

type PlanStep = 'budget' | 'goals';
type InvestmentProfile = 'cauteloso' | 'equilibrado' | 'agressivo';
type YouthMetricMode = 'facility' | 'promotions';
type InstitutionalMetricMode = 'reputation' | 'fans';

const PROFILE_CONFIG: Record<
  InvestmentProfile,
  { label: string; subtitle: string; reserveRatio: number }
> = {
  cauteloso: {
    label: 'Cauteloso',
    subtitle: 'Protege o caixa',
    reserveRatio: 0.25,
  },
  equilibrado: {
    label: 'Equilibrado',
    subtitle: 'Recomendado',
    reserveRatio: 0.15,
  },
  agressivo: {
    label: 'Agressivo',
    subtitle: 'Libera mais verba',
    reserveRatio: 0.08,
  },
};

export const SeasonPlanningModal: React.FC<SeasonPlanningModalProps> = ({
  state,
  onConfirm,
}) => {
  const club = state.clubs[state.userClubId];
  const defaults = useMemo(() => getCEOSeasonPlanDefaults(state), [state]);

  const [step, setStep] = useState<PlanStep>('budget');
  const [profile, setProfile] = useState<InvestmentProfile>('equilibrado');

  // Single transparent budget pool driven by investment profile
  const basePool = defaults.transferBudget + defaults.wageBudget * 35;

  const getPoolForProfile = useCallback((prof: InvestmentProfile): number => {
    const minWageFloor = Math.max(
      50_000,
      Math.round((defaults.currentWeeklyPlayerWages * 0.9) / 5_000) * 5_000,
    );
    if (prof === 'cauteloso') {
      const trim = Math.round((defaults.transferBudget * 0.25) / 50_000) * 50_000;
      return Math.max(minWageFloor * 35 + 100_000, basePool - trim);
    }
    if (prof === 'agressivo') {
      const extra = Math.max(
        250_000,
        Math.round((defaults.clubBalance * 0.22) / 50_000) * 50_000,
      );
      return basePool + extra;
    }
    return basePool;
  }, [defaults, basePool]);

  const activePool = useMemo(() => getPoolForProfile(profile), [profile, getPoolForProfile]);

  const minWageFloor = useMemo(
    () =>
      Math.max(
        50_000,
        Math.round((defaults.currentWeeklyPlayerWages * 0.9) / 5_000) * 5_000,
      ),
    [defaults.currentWeeklyPlayerWages],
  );

  const maxTransferForPool = useMemo(
    () =>
      Math.max(
        100_000,
        Math.round((activePool - minWageFloor * 35) / 50_000) * 50_000,
      ),
    [activePool, minWageFloor],
  );

  // Single state value for transfer budget; wage budget is ALWAYS the exact complement of activePool
  const [transferBudgetRaw, setTransferBudgetRaw] = useState<number>(defaults.transferBudget);

  const transferBudget = Math.max(0, Math.min(maxTransferForPool, transferBudgetRaw));
  const wageBudget = Math.max(
    50_000,
    Math.round(((activePool - transferBudget) / 35) / 5_000) * 5_000,
  );

  const minCashReserve = useMemo(() => {
    const ratio = PROFILE_CONFIG[profile].reserveRatio;
    return Math.max(200_000, Math.round((defaults.clubBalance * ratio) / 50_000) * 50_000);
  }, [defaults.clubBalance, profile]);

  const transferStep = useMemo(() => {
    if (maxTransferForPool >= 20_000_000) return 1_000_000;
    if (maxTransferForPool >= 5_000_000) return 500_000;
    if (maxTransferForPool >= 1_500_000) return 200_000;
    return 100_000;
  }, [maxTransferForPool]);

  const handleSelectProfile = (nextProfile: InvestmentProfile) => {
    const prevPool = activePool;
    const prevTransferShare = prevPool > 0 ? transferBudget / prevPool : 0.25;
    const nextPool = getPoolForProfile(nextProfile);
    const nextMaxTransfer = Math.max(
      100_000,
      Math.round((nextPool - minWageFloor * 35) / 50_000) * 50_000,
    );
    const scaledTransfer = Math.round((nextPool * prevTransferShare) / 50_000) * 50_000;
    setProfile(nextProfile);
    setTransferBudgetRaw(Math.max(0, Math.min(nextMaxTransfer, scaledTransfer)));
  };

  const wageMargin = wageBudget - defaults.currentWeeklyPlayerWages;
  const transferSharePct =
    activePool > 0 ? Math.min(100, Math.max(0, Math.round((transferBudget / activePool) * 100))) : 0;
  const wageSharePct = 100 - transferSharePct;
  const transferPressuresReserve =
    transferBudget > Math.max(0, defaults.clubBalance - minCashReserve);

  // Objectives state
  const defaultSporting = defaults.objectives.find((o) => o.category === 'esportivo');
  const defaultFinancial = defaults.objectives.find((o) => o.category === 'financeiro');
  const defaultYouth = defaults.objectives.find((o) => o.category === 'base');
  const defaultInfra = defaults.objectives.find((o) => o.category === 'infraestrutura');
  const defaultInst = defaults.objectives.find((o) => o.category === 'crescimento_institucional');

  const [sportingTargetPos, setSportingTargetPos] = useState<number>(
    defaultSporting?.targetValue ?? (defaults.leagueTier >= 2 ? 4 : 6),
  );

  const [financialTargetBalance, setFinancialTargetBalance] = useState<number>(
    defaultFinancial?.targetValue ??
      Math.max(1_000_000, Math.round((defaults.clubBalance * 1.08) / 100_000) * 100_000),
  );

  const [enableYouthGoal, setEnableYouthGoal] = useState<boolean>(true);
  const [youthMode, setYouthMode] = useState<YouthMetricMode>(
    club.facilities.youth >= 5 ? 'promotions' : 'facility',
  );
  const [youthFacilityTarget, setYouthFacilityTarget] = useState<number>(
    defaultYouth?.targetValue ?? Math.min(5, club.facilities.youth + 1),
  );
  const [youthPromotionsTarget, setYouthPromotionsTarget] = useState<number>(2);

  const [enableInfraGoal, setEnableInfraGoal] = useState<boolean>(
    (club.facilities.training + club.facilities.youth + club.facilities.analytics) / 3 < 4.9,
  );
  const currentAvgFacilities = Number(
    ((club.facilities.training + club.facilities.youth + club.facilities.analytics) / 3).toFixed(1),
  );
  const [infraTargetAvg, setInfraTargetAvg] = useState<number>(
    defaultInfra?.targetValue ?? Number(Math.min(5, currentAvgFacilities + 0.3).toFixed(1)),
  );

  const [enableInstGoal, setEnableInstGoal] = useState<boolean>(true);
  const [instMode, setInstMode] = useState<InstitutionalMetricMode>('reputation');
  const [repTarget, setRepTarget] = useState<number>(
    defaultInst?.targetValue ?? Math.min(99, club.reputation + 2),
  );
  const currentFanApproval = state.town.npcs.find((n) => n.id === 'npc_fans')?.approval ?? 72;
  const [fanApprovalTarget, setFanApprovalTarget] = useState<number>(
    Math.min(95, Math.max(75, currentFanApproval + 6)),
  );

  const sportingPresets = useMemo(() => {
    const safeStay = Math.max(6, defaults.leagueClubCount - 3);
    const midTable = Math.max(5, Math.round(defaults.leagueClubCount * 0.5));
    const list = [
      { label: 'Título (1º)', pos: 1 },
      {
        label: defaults.leagueTier >= 2 ? 'Acesso (Top 3)' : 'G-4 (Top 4)',
        pos: defaults.leagueTier >= 2 ? 3 : 4,
      },
      { label: 'Top 6', pos: 6 },
      { label: `Top ${midTable}`, pos: midTable },
      { label: `Ficar (Top ${safeStay})`, pos: safeStay },
    ];
    const seen = new Set<number>();
    return list
      .filter((p) => {
        if (p.pos > defaults.leagueClubCount || seen.has(p.pos)) return false;
        seen.add(p.pos);
        return true;
      })
      .slice(0, 4);
  }, [defaults.leagueClubCount, defaults.leagueTier]);

  const financialPresets = useMemo(() => {
    const base = Math.max(500_000, defaults.clubBalance);
    const round100k = (n: number) => Math.max(500_000, Math.round(n / 100_000) * 100_000);
    return [
      { label: 'Manter', value: round100k(base) },
      { label: '+10%', value: round100k(base * 1.1) },
      { label: '+20%', value: round100k(base * 1.2) },
      { label: '+35%', value: round100k(base * 1.35) },
    ];
  }, [defaults.clubBalance]);

  const builtObjectives = useMemo<CEOSeasonPlanObjectiveInput[]>(() => {
    const list: CEOSeasonPlanObjectiveInput[] = [
      {
        id: `obj_esp_s${state.season}`,
        category: 'esportivo',
        title:
          sportingTargetPos === 1
            ? `Conquistar o título da ${defaults.leagueName}`
            : `Terminar no Top ${sportingTargetPos} da ${defaults.leagueName}`,
        description: `Meta esportiva oficial definida pelo CEO ${state.owner.name} para a Temporada ${state.season}.`,
        metricKey: 'league_position',
        targetValue: sportingTargetPos,
        unit: 'posicao',
        lowerIsBetter: true,
      },
      {
        id: `obj_fin_s${state.season}`,
        category: 'financeiro',
        title: `Fechar temporada com ${formatMoney(financialTargetBalance)} em caixa`,
        description: 'Meta financeira de solvência e saúde de caixa traçada pelo CEO.',
        metricKey: 'club_balance',
        targetValue: financialTargetBalance,
        unit: 'dinheiro',
        lowerIsBetter: false,
      },
    ];

    if (enableYouthGoal) {
      if (youthMode === 'facility') {
        list.push({
          id: `obj_base_s${state.season}`,
          category: 'base',
          title: `Academia de Base no Nível ${youthFacilityTarget}`,
          description: 'Evolução estrutural da formação de atletas definida pelo CEO.',
          metricKey: 'youth_facility_level',
          targetValue: youthFacilityTarget,
          unit: 'nivel',
          lowerIsBetter: false,
        });
      } else {
        list.push({
          id: `obj_base_s${state.season}`,
          category: 'base',
          title: `Manter ${youthPromotionsTarget}+ crias da base no elenco principal`,
          description: 'Meta de aproveitamento de talentos formados no clube.',
          metricKey: 'youth_promotions',
          targetValue: youthPromotionsTarget,
          unit: 'quantidade',
          lowerIsBetter: false,
        });
      }
    }

    if (enableInfraGoal) {
      list.push({
        id: `obj_inf_s${state.season}`,
        category: 'infraestrutura',
        title: `Infraestrutura média em Nível ${infraTargetAvg.toFixed(1)}`,
        description: 'Modernização combinada de CT, Base e Análise Tática.',
        metricKey: 'avg_facility_level',
        targetValue: infraTargetAvg,
        unit: 'nivel',
        lowerIsBetter: false,
      });
    }

    if (enableInstGoal) {
      if (instMode === 'reputation') {
        list.push({
          id: `obj_inst_s${state.season}`,
          category: 'crescimento_institucional',
          title: `Elevar reputação do clube para ${repTarget}`,
          description: 'Meta de crescimento de marca e prestígio nacional.',
          metricKey: 'club_reputation',
          targetValue: repTarget,
          unit: 'pontos',
          lowerIsBetter: false,
        });
      } else {
        list.push({
          id: `obj_inst_s${state.season}`,
          category: 'crescimento_institucional',
          title: `Alcançar ${fanApprovalTarget}% de aprovação da torcida`,
          description: 'Meta institucional de engajamento e apoio das arquibancadas.',
          metricKey: 'fan_approval',
          targetValue: fanApprovalTarget,
          unit: 'pontos',
          lowerIsBetter: false,
        });
      }
    }

    return list;
  }, [
    state.season,
    state.owner.name,
    defaults.leagueName,
    sportingTargetPos,
    financialTargetBalance,
    enableYouthGoal,
    youthMode,
    youthFacilityTarget,
    youthPromotionsTarget,
    enableInfraGoal,
    infraTargetAvg,
    enableInstGoal,
    instMode,
    repTarget,
    fanApprovalTarget,
  ]);

  const handleSubmit = () => {
    onConfirm({
      transferBudget,
      wageBudget,
      minCashReserve,
      objectives: builtObjectives,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="season-plan-title"
    >
      <div className="bg-white sm:border sm:border-[#D8E2DC] w-full h-[100dvh] sm:h-auto sm:max-h-[90vh] sm:max-w-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Compact Header (<=12% mobile height) */}
        <header className="px-4 sm:px-6 pt-3.5 pb-3 border-b border-[#E2E8E5] bg-white shrink-0 space-y-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <ClubCrest
              shortName={club.shortName}
              primaryColor={club.primaryColor}
              secondaryColor={club.secondaryColor}
              size={36}
            />
            <div className="min-w-0 flex-1">
              <h1
                id="season-plan-title"
                className="font-display text-base sm:text-lg font-bold text-slate-900 truncate"
              >
                Plano da Temporada {state.season}
              </h1>
              <div className="text-xs text-slate-500 truncate">
                {club.name} · {defaults.leagueName} · CEO {state.owner.name}
              </div>
            </div>
          </div>

          {/* 2-Step Segmented Switcher */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl">
            <button
              type="button"
              onClick={() => setStep('budget')}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                step === 'budget'
                  ? 'bg-white text-[#0F764A] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              1. Orçamento
            </button>
            <button
              type="button"
              onClick={() => setStep('goals')}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                step === 'goals'
                  ? 'bg-white text-[#0F764A] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              2. Metas ({builtObjectives.length})
            </button>
          </div>
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5 space-y-5">
          {step === 'budget' ? (
            <>
              {/* Financial Baseline Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div className="rounded-xl bg-[#F8FAF9] border border-[#E2E8E5] px-3.5 py-2.5">
                  <div className="text-[11px] text-slate-500">Caixa do Clube</div>
                  <div className="font-mono text-sm sm:text-base font-bold text-slate-900 tabular-nums mt-0.5">
                    {formatMoney(defaults.clubBalance)}
                  </div>
                </div>
                <div className="rounded-xl bg-[#F8FAF9] border border-[#E2E8E5] px-3.5 py-2.5">
                  <div className="text-[11px] text-slate-500">Folha Atual</div>
                  <div className="font-mono text-sm sm:text-base font-bold text-slate-900 tabular-nums mt-0.5">
                    {formatMoney(defaults.currentWeeklyPlayerWages)}/sem
                  </div>
                </div>
                <div className="col-span-2 sm:col-span-1 rounded-xl bg-[#F8FAF9] border border-[#E2E8E5] px-3.5 py-2.5">
                  <div className="text-[11px] text-slate-500">Receita Semanal Est.</div>
                  <div className="font-mono text-sm sm:text-base font-bold text-[#0F764A] tabular-nums mt-0.5">
                    {formatMoney(defaults.weeklyRecurringRevenue)}/sem
                  </div>
                </div>
              </div>

              {/* Step 1A: Investment Posture */}
              <div className="space-y-2">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-display text-sm font-bold text-slate-900">
                    Postura Financeira
                  </h2>
                  <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                    Reserva mín.: {formatMoney(minCashReserve)}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['cauteloso', 'equilibrado', 'agressivo'] as const).map((key) => {
                    const cfg = PROFILE_CONFIG[key];
                    const active = profile === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => handleSelectProfile(key)}
                        className={`min-h-[58px] px-2.5 py-2.5 rounded-xl border text-left transition-colors cursor-pointer flex flex-col justify-center ${
                          active
                            ? 'bg-[#E9F7F0] border-[#0F764A] text-[#0F764A]'
                            : 'bg-white border-[#E2E8E5] text-slate-800 hover:bg-[#F8FAF9]'
                        }`}
                      >
                        <div className="text-xs sm:text-sm font-bold leading-tight">
                          {cfg.label}
                        </div>
                        <div
                          className={`text-[11px] leading-tight mt-0.5 ${
                            active ? 'text-[#0B5E3A]' : 'text-slate-500'
                          }`}
                        >
                          {cfg.subtitle}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 1B: Single Clear Split Between Wages & Transfers */}
              <div className="rounded-2xl border border-[#E2E8E5] bg-white p-4 space-y-4">
                <div>
                  <h2 className="font-display text-sm font-bold text-slate-900">
                    Divisão entre Salários e Transferências
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Use a barra única abaixo: o que sair de salários entra direto na verba de contratações, e vice-versa.
                  </p>
                </div>

                {/* Live Two-Bucket Readout */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl bg-[#F8FAF9] border border-[#E2E8E5] p-3">
                    <div className="text-[11px] font-semibold text-slate-500">
                      Salários ({wageSharePct}%)
                    </div>
                    <div
                      className={`font-mono text-base sm:text-lg font-bold tabular-nums mt-0.5 ${
                        wageMargin < 0 ? 'text-rose-700' : 'text-slate-900'
                      }`}
                    >
                      {formatMoney(wageBudget)}
                      <span className="text-xs font-normal text-slate-500">/sem</span>
                    </div>
                    <div
                      className={`text-[11px] font-mono tabular-nums mt-1 ${
                        wageMargin < 0 ? 'text-rose-600 font-semibold' : 'text-[#0F764A]'
                      }`}
                    >
                      {wageMargin >= 0
                        ? `+${formatMoney(wageMargin)} livre`
                        : `${formatMoney(wageMargin)} déficit`}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#E9F7F0]/60 border border-[#B8E6CF] p-3">
                    <div className="text-[11px] font-semibold text-[#0F764A]">
                      Transferências ({transferSharePct}%)
                    </div>
                    <div className="font-mono text-base sm:text-lg font-bold text-[#0F764A] tabular-nums mt-0.5">
                      {formatMoney(transferBudget)}
                    </div>
                    <div className="text-[11px] text-slate-600 mt-1">
                      Verba para reforços
                    </div>
                  </div>
                </div>

                {/* Proportional Split Visual Bar */}
                <div className="space-y-2.5">
                  <div className="h-2.5 w-full rounded-full bg-[#E2E8E5] overflow-hidden flex">
                    <div
                      className="h-full bg-slate-700 transition-all duration-150"
                      style={{ width: `${wageSharePct}%` }}
                    />
                    <div
                      className="h-full bg-[#0F764A] transition-all duration-150"
                      style={{ width: `${transferSharePct}%` }}
                    />
                  </div>

                  {/* Single Intuitive Slider: Left = More Wages, Right = More Transfers */}
                  <input
                    type="range"
                    aria-label="Dividir verba entre salários e transferências"
                    min={0}
                    max={maxTransferForPool}
                    step={50_000}
                    value={transferBudget}
                    onChange={(e) => setTransferBudgetRaw(Number(e.target.value))}
                    className="w-full h-3 accent-[#0F764A] cursor-pointer"
                  />

                  <div className="grid grid-cols-2 gap-2.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        setTransferBudgetRaw((v) => Math.max(0, Math.min(maxTransferForPool, v) - transferStep))
                      }
                      disabled={transferBudget <= 0}
                      className="min-h-[44px] px-3 rounded-xl border border-[#CBD5D0] bg-white hover:bg-[#F4F7F5] disabled:opacity-40 text-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                      Mais Salários
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setTransferBudgetRaw((v) =>
                          Math.min(maxTransferForPool, Math.max(0, v) + transferStep),
                        )
                      }
                      disabled={transferBudget >= maxTransferForPool}
                      className="min-h-[44px] px-3 rounded-xl border border-[#B8E6CF] bg-[#E9F7F0] hover:bg-emerald-100 disabled:opacity-40 text-[#0F764A] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      Mais Transferências
                      <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                    </button>
                  </div>
                </div>

                {(wageMargin < 0 || transferPressuresReserve) && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      {wageMargin < 0 && (
                        <div>
                          O teto salarial ficou abaixo da folha atual ({formatMoney(defaults.currentWeeklyPlayerWages)}/sem). Deslize para a esquerda ou reduza a folha vendendo atletas.
                        </div>
                      )}
                      {transferPressuresReserve && (
                        <div>
                          A verba de transferências avança sobre a reserva mínima ({formatMoney(minCashReserve)}).
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            /* STEP 2: GOALS (Mobile-Optimized, Clean Touch Cards) */
            <div className="space-y-3.5">
              <p className="text-xs text-slate-500">
                Defina os objetivos que guiarão o clube na Temporada {state.season}. Marcos atingidos ou perdidos aparecem na imprensa e nos relatórios do staff.
              </p>

              {/* 1. Sporting Goal */}
              <div className="rounded-2xl border border-[#E2E8E5] bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900">Meta Esportiva</div>
                    <div className="text-xs text-slate-500 truncate">
                      Classificação final na {defaults.leagueName}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSportingTargetPos((p) => Math.max(1, p - 1))}
                      aria-label="Posição mais alta"
                      className="w-10 h-10 rounded-xl border border-[#CBD5D0] hover:bg-[#F4F7F5] flex items-center justify-center text-slate-700 cursor-pointer"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span className="font-mono text-sm font-bold text-[#0F764A] tabular-nums min-w-[54px] text-center">
                      {sportingTargetPos === 1 ? '1º' : `Top ${sportingTargetPos}`}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSportingTargetPos((p) => Math.min(defaults.leagueClubCount, p + 1))
                      }
                      aria-label="Posição mais baixa"
                      className="w-10 h-10 rounded-xl border border-[#CBD5D0] hover:bg-[#F4F7F5] flex items-center justify-center text-slate-700 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {sportingPresets.map((preset) => (
                    <button
                      key={preset.pos}
                      type="button"
                      onClick={() => setSportingTargetPos(preset.pos)}
                      className={`min-h-[44px] px-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                        sportingTargetPos === preset.pos
                          ? 'bg-[#0F764A] text-white border-[#0F764A]'
                          : 'bg-[#F8FAF9] text-slate-700 border-[#E2E8E5] hover:bg-[#EDF2EF]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 2. Financial Goal */}
              <div className="rounded-2xl border border-[#E2E8E5] bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900">Meta Financeira</div>
                    <div className="text-xs text-slate-500">
                      Caixa atual: {formatMoney(defaults.clubBalance)}
                    </div>
                  </div>
                  <div className="font-mono text-sm font-bold text-slate-900 tabular-nums shrink-0">
                    {formatMoney(financialTargetBalance)}
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {financialPresets.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setFinancialTargetBalance(preset.value)}
                      className={`min-h-[44px] px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer flex flex-col items-center justify-center ${
                        financialTargetBalance === preset.value
                          ? 'bg-[#0F764A] text-white border-[#0F764A]'
                          : 'bg-[#F8FAF9] text-slate-700 border-[#E2E8E5] hover:bg-[#EDF2EF]'
                      }`}
                    >
                      <span>{preset.label}</span>
                      <span
                        className={`font-mono text-[10px] tabular-nums ${
                          financialTargetBalance === preset.value
                            ? 'text-emerald-100'
                            : 'text-slate-500'
                        }`}
                      >
                        {formatMoney(preset.value)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* 3. Youth Academy Goal (Optional Toggle) */}
              <div className="rounded-2xl border border-[#E2E8E5] bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900">Categorias de Base</div>
                    <div className="text-xs text-slate-500">
                      Academia atual: Nível {club.facilities.youth}/5
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEnableYouthGoal((v) => !v)}
                    className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
                      enableYouthGoal
                        ? 'bg-[#E9F7F0] text-[#0F764A] border-[#B8E6CF]'
                        : 'bg-[#F8FAF9] text-slate-500 border-[#E2E8E5]'
                    }`}
                  >
                    {enableYouthGoal ? 'Ativa' : 'Desativada'}
                  </button>
                </div>

                {enableYouthGoal && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-2 gap-1 p-1 bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl">
                      <button
                        type="button"
                        onClick={() => setYouthMode('facility')}
                        className={`min-h-[36px] rounded-lg text-xs font-semibold cursor-pointer ${
                          youthMode === 'facility'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Nível Academia
                      </button>
                      <button
                        type="button"
                        onClick={() => setYouthMode('promotions')}
                        className={`min-h-[36px] rounded-lg text-xs font-semibold cursor-pointer ${
                          youthMode === 'promotions'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Crias no Elenco
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {youthMode === 'facility'
                        ? [2, 3, 4, 5]
                            .filter((lvl) => lvl >= club.facilities.youth)
                            .map((lvl) => (
                              <button
                                key={lvl}
                                type="button"
                                onClick={() => setYouthFacilityTarget(lvl)}
                                className={`min-h-[44px] px-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                                  youthFacilityTarget === lvl
                                    ? 'bg-[#0F764A] text-white border-[#0F764A]'
                                    : 'bg-[#F8FAF9] text-slate-700 border-[#E2E8E5] hover:bg-[#EDF2EF]'
                                }`}
                              >
                                Nível {lvl}/5
                              </button>
                            ))
                        : [1, 2, 3, 4].map((cnt) => (
                            <button
                              key={cnt}
                              type="button"
                              onClick={() => setYouthPromotionsTarget(cnt)}
                              className={`min-h-[44px] px-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                                youthPromotionsTarget === cnt
                                  ? 'bg-[#0F764A] text-white border-[#0F764A]'
                                  : 'bg-[#F8FAF9] text-slate-700 border-[#E2E8E5] hover:bg-[#EDF2EF]'
                              }`}
                            >
                              {cnt}+ atletas
                            </button>
                          ))}
                    </div>
                  </div>
                )}
              </div>

              {/* 4. Infrastructure Goal (Optional Toggle) */}
              <div className="rounded-2xl border border-[#E2E8E5] bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900">Infraestrutura</div>
                    <div className="text-xs text-slate-500">
                      Média atual (CT, Base, Análise): {currentAvgFacilities.toFixed(1)}/5.0
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEnableInfraGoal((v) => !v)}
                    className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
                      enableInfraGoal
                        ? 'bg-[#E9F7F0] text-[#0F764A] border-[#B8E6CF]'
                        : 'bg-[#F8FAF9] text-slate-500 border-[#E2E8E5]'
                    }`}
                  >
                    {enableInfraGoal ? 'Ativa' : 'Desativada'}
                  </button>
                </div>

                {enableInfraGoal && (
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      Number(Math.min(5, currentAvgFacilities + 0.3).toFixed(1)),
                      Number(Math.min(5, currentAvgFacilities + 0.7).toFixed(1)),
                      Number(Math.min(5, currentAvgFacilities + 1.0).toFixed(1)),
                    ]
                      .filter((val, idx, arr) => arr.indexOf(val) === idx)
                      .map((val) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setInfraTargetAvg(val)}
                          className={`min-h-[44px] px-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                            infraTargetAvg === val
                              ? 'bg-[#0F764A] text-white border-[#0F764A]'
                              : 'bg-[#F8FAF9] text-slate-700 border-[#E2E8E5] hover:bg-[#EDF2EF]'
                          }`}
                        >
                          Nível {val.toFixed(1)}
                        </button>
                      ))}
                  </div>
                )}
              </div>

              {/* 5. Institutional Growth Goal (Optional Toggle) */}
              <div className="rounded-2xl border border-[#E2E8E5] bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900">Prestígio & Torcida</div>
                    <div className="text-xs text-slate-500">
                      Reputação {club.reputation} · Torcida {currentFanApproval}%
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEnableInstGoal((v) => !v)}
                    className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
                      enableInstGoal
                        ? 'bg-[#E9F7F0] text-[#0F764A] border-[#B8E6CF]'
                        : 'bg-[#F8FAF9] text-slate-500 border-[#E2E8E5]'
                    }`}
                  >
                    {enableInstGoal ? 'Ativa' : 'Desativada'}
                  </button>
                </div>

                {enableInstGoal && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-2 gap-1 p-1 bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl">
                      <button
                        type="button"
                        onClick={() => setInstMode('reputation')}
                        className={`min-h-[36px] rounded-lg text-xs font-semibold cursor-pointer ${
                          instMode === 'reputation'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Reputação
                      </button>
                      <button
                        type="button"
                        onClick={() => setInstMode('fans')}
                        className={`min-h-[36px] rounded-lg text-xs font-semibold cursor-pointer ${
                          instMode === 'fans'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Torcida
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {instMode === 'reputation'
                        ? [1, 2, 4, 6]
                            .map((delta) => Math.min(99, club.reputation + delta))
                            .filter((val, idx, arr) => arr.indexOf(val) === idx)
                            .map((val) => (
                              <button
                                key={val}
                                type="button"
                                onClick={() => setRepTarget(val)}
                                className={`min-h-[44px] px-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                                  repTarget === val
                                    ? 'bg-[#0F764A] text-white border-[#0F764A]'
                                    : 'bg-[#F8FAF9] text-slate-700 border-[#E2E8E5] hover:bg-[#EDF2EF]'
                                }`}
                              >
                                Rep. {val}
                              </button>
                            ))
                        : [75, 80, 85, 90].map((val) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => setFanApprovalTarget(val)}
                              className={`min-h-[44px] px-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                                fanApprovalTarget === val
                                  ? 'bg-[#0F764A] text-white border-[#0F764A]'
                                  : 'bg-[#F8FAF9] text-slate-700 border-[#E2E8E5] hover:bg-[#EDF2EF]'
                              }`}
                            >
                              Torcida {val}%
                            </button>
                          ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Thumb-Zone Sticky Footer */}
        <footer className="px-4 sm:px-6 py-3 sm:py-4 border-t border-[#E2E8E5] bg-white pb-safe shrink-0">
          {step === 'budget' ? (
            <button
              type="button"
              onClick={() => setStep('goals')}
              className="w-full min-h-[48px] px-5 rounded-xl bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              Avançar para Metas
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setStep('budget')}
                className="min-h-[48px] px-4 rounded-xl border border-[#CBD5D0] bg-white hover:bg-[#F4F7F5] text-slate-700 text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
                Orçamento
              </button>
              <button
                type="button"
                onClick={handleSubmit}
                className="flex-1 min-h-[48px] px-5 rounded-xl bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Check className="w-4 h-4" />
                Confirmar Plano
              </button>
            </div>
          )}
        </footer>
      </div>
    </div>
  );
};
