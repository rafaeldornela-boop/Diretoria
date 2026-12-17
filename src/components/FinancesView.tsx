import React, { useState } from 'react';
import {
  Club,
  ClubFacilities,
  FinancialRecord,
  FootballEcosystemState,
  NegotiationSystemState,
  Player,
  Scout,
} from '../types/game';
import { computeClubEffectiveWeeklyWages } from '../engine/footballEcosystemEngine';
import { getYouthFacilityUpgradeCost } from '../engine/youthAcademyEngine';
import { formatMoney } from '../utils/format';
import { Building2, FileSignature, GraduationCap, TrendingDown, TrendingUp, Wallet } from 'lucide-react';

interface FinancesViewProps {
  club: Club;
  squad: Player[];
  players?: Record<string, Player>;
  clubs?: Record<string, Club>;
  scouts: Scout[];
  records: FinancialRecord[];
  ecosystem?: FootballEcosystemState;
  negotiations?: NegotiationSystemState;
  youthWeeklyCost?: number;
  onReallocateBudget: (newTransferBudget: number, newWageBudget: number) => void;
  onUpgradeFacility: (key: keyof ClubFacilities, cost: number) => void;
}

export const FinancesView: React.FC<FinancesViewProps> = ({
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
}) => {
  const wageBreakdown = players ? computeClubEffectiveWeeklyWages(club.id, players) : null;
  const weeklyWages = wageBreakdown
    ? wageBreakdown.totalWeeklyWages
    : squad.reduce((sum, p) => sum + p.wage, 0);
  const weeklyScouts = scouts
    .filter((s) => s.hired)
    .reduce((sum, s) => sum + s.weeklyWage, 0);
  const avgHomeTicket = Math.round(
    (club.stadiumCapacity * (0.76 + (club.reputation / 100) * 0.2) * 38) / 2,
  );
  const weeklyRevenueEst = club.sponsorWeekly + club.tvRightsWeekly + avgHomeTicket;
  const weeklyExpenseEst = weeklyWages + weeklyScouts + youthWeeklyCost;
  const weeklyNet = weeklyRevenueEst - weeklyExpenseEst;

  // Budget reallocation slider: shift +/- 25% of transferBudget <-> wageBudget
  const totalPool = club.transferBudget + club.wageBudget * 35;
  const [sliderTransfer, setSliderTransfer] = useState(club.transferBudget);

  const handleSliderChange = (val: number) => {
    setSliderTransfer(val);
    const remainingForWages = Math.max(50_000, Math.round((totalPool - val) / 35));
    onReallocateBudget(val, remainingForWages);
  };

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
          <h2 className="font-display text-base font-bold text-slate-900">
            Realocação de Orçamento (Transferências ↔ Salários)
          </h2>

          <div>
            <div className="flex justify-between text-xs mb-2 font-mono tabular-nums">
              <span className="text-emerald-700 font-semibold">
                Transferências: {formatMoney(sliderTransfer)}
              </span>
              <span className="text-sky-700 font-semibold">
                Teto Salarial: {formatMoney(club.wageBudget)}/sem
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
