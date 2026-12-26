import {
  Club,
  ClubFacilities,
  FinancialPolicy,
  FinancialRecord,
  GameState,
  GovernanceDecisionCategory,
  InstitutionalObjective,
  InstitutionalObjectiveCategory,
  InstitutionalObjectiveMetricKey,
  InstitutionalObjectiveStatus,
  StrategicProject,
  StrategicProjectArea,
  StrategicProjectEffect,
} from '../types/game';
import {
  authorizeExecutiveAction,
  migrateGovernanceState,
  ORG_MEMBER_IDS,
  recordAuthorizationEvent,
  recordDirectCEODecision,
} from './governanceEngine';
import { computeClubEffectiveWeeklyWages } from './footballEcosystemEngine';
import {
  computeClubYouthWeeklyCost,
  getYouthFacilityUpgradeCost,
  upgradeClubYouthInfrastructure,
} from './youthAcademyEngine';
import { syncClubCaptureNetwork } from './regionalCaptureEngine';
import { computeWeeklyStaffPayroll } from './staffMarketEngine';
import {
  computeAnnualClubOperationalMaintenance,
  computeClubFinancialSnapshot,
} from './seasonRoundFinances';
import { prependNewsArticles } from './newsEngine';
import { formatMoney } from '../utils/format';
import type { NewsArticle } from '../types/game';

export interface CFOAlert {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  detail: string;
  recommendation: string;
}

export interface FinancialProjectionsReport {
  currentBalance: number;
  realizedIncome: number;
  realizedExpense: number;
  realizedNet: number;
  weeklyRecurringRevenue: number;
  weeklyWageBill: number;
  weeklyPlayerWages: number;
  weeklyScoutsCost: number;
  weeklyYouthCost: number;
  weeklyStaffCost: number;
  weeklyOperationalCosts: number;
  weeklyProjectedNet: number;
  remainingRounds: number;
  futureTransferCommitments: number;
  conditionalBonusExposure: number;
  approvedProjectsCommitment: number;
  inExecutionAlreadyDebited: number;
  projectedSeasonEndBalance: number;
  riskLevel: 'saudavel' | 'atencao' | 'critico';
  cfoAlerts: CFOAlert[];
}

export interface FinancialGovernanceOutcome {
  ok: boolean;
  requiresCEOApproval: boolean;
  message: string;
  state: GameState;
}

function deriveDefaultFinancialPolicy(state: GameState, club: Club): FinancialPolicy {
  const minCashReserve = Math.max(
    250_000,
    Math.round((club.balance * 0.15) / 50_000) * 50_000,
  );
  const transferBudgetLimit = Math.max(club.transferBudget, Math.round(club.balance * 0.6));
  const wageCapLimit = Math.max(club.wageBudget, Math.round(club.wageBudget * 1.15));
  const infrastructureBudgetCap = Math.max(1_200_000, Math.round(club.balance * 0.35));
  const youthBudgetCap = Math.max(900_000, Math.round(club.balance * 0.25));
  return {
    transferBudgetLimit,
    wageCapLimit,
    minCashReserve,
    infrastructureBudgetCap,
    youthBudgetCap,
    lastUpdatedSeason: state.season,
    lastUpdatedRound: state.currentRound,
  };
}

function getClubLeaguePosition(state: GameState, clubId: string): number {
  const club = state.clubs[clubId];
  if (!club) return 10;
  const table = Object.values(state.standings[club.leagueId] || {}).sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.won !== a.won) return b.won - a.won;
    if (b.goalsFor - b.goalsAgainst !== a.goalsFor - a.goalsAgainst) {
      return b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst);
    }
    return b.goalsFor - a.goalsFor;
  });
  const idx = table.findIndex((row) => row.clubId === clubId);
  return idx >= 0 ? idx + 1 : Math.max(1, table.length);
}

function computeObjectiveMetricValue(
  state: GameState,
  metricKey: InstitutionalObjectiveMetricKey,
): number {
  const club = state.clubs[state.userClubId];
  if (!club) return 0;
  switch (metricKey) {
    case 'league_position':
      return getClubLeaguePosition(state, club.id);
    case 'club_balance':
      return club.balance;
    case 'youth_promotions':
      return Object.values(state.players).filter(
        (p) => p.clubId === club.id && p.isHomegrown && p.squadLevel !== 'youth',
      ).length;
    case 'youth_facility_level':
      return club.facilities.youth;
    case 'avg_facility_level':
      return Number(
        (
          (club.facilities.training + club.facilities.youth + club.facilities.analytics) /
          3
        ).toFixed(1),
      );
    case 'club_reputation':
      return club.reputation;
    case 'fan_approval':
      return state.town.npcs.find((n) => n.id === 'npc_fans')?.approval ?? 70;
  }
}

function buildCounselorNote(
  state: GameState,
  obj: Pick<
    InstitutionalObjective,
    'category' | 'title' | 'targetValue' | 'currentValue' | 'lowerIsBetter' | 'unit'
  >,
): string {
  const presidentName = state.clubPresident?.identity?.name || 'Conselheiro Institucional';
  const archetype = state.clubPresident?.identity?.archetype || 'construtor_projeto';
  const met = obj.lowerIsBetter
    ? obj.currentValue <= obj.targetValue
    : obj.currentValue >= obj.targetValue;

  if (met) {
    return `${presidentName}: Meta institucional dentro do esperado — manter execução consistente até o fim da temporada.`;
  }
  if (obj.category === 'financeiro' && archetype === 'austeridade_estrategica') {
    return `${presidentName} recomenda priorizar reserva de caixa e evitar compromissos acima do teto.`;
  }
  if (obj.category === 'base') {
    return `${presidentName} reforça que investir na base reduz dependência do mercado sem comprometer o longo prazo.`;
  }
  if (obj.category === 'esportivo' && obj.unit === 'posicao' && obj.targetValue <= 4) {
    return `${presidentName} pondera que brigar no topo exige equilíbrio entre elenco competitivo e solvência.`;
  }
  return `${presidentName} acompanha o indicador e sugere alinhar orçamento semanal ao objetivo traçado pelo CEO.`;
}

function buildDefaultObjectives(state: GameState, club: Club): InstitutionalObjective[] {
  const league = state.leagues.find((l) => l.id === club.leagueId);
  const tier = league?.tier ?? 1;
  const targetPos = tier === 1 && club.reputation >= 80 ? 4 : tier >= 2 ? 4 : 8;
  const targetBalance = Math.max(
    1_000_000,
    Math.round((club.balance * 1.05) / 100_000) * 100_000,
  );
  const targetYouthLevel = Math.min(5, club.facilities.youth + (club.facilities.youth < 5 ? 1 : 0));
  const targetAvgFac = Number(
    Math.min(
      5,
      (club.facilities.training + club.facilities.youth + club.facilities.analytics) / 3 + 0.3,
    ).toFixed(1),
  );
  const targetRep = Math.min(99, club.reputation + 2);

  const raw: Array<Omit<InstitutionalObjective, 'currentValue' | 'status' | 'counselorNote'>> = [
    {
      id: `obj_esp_s${state.season}`,
      season: state.season,
      category: 'esportivo',
      title: `Terminar no Top ${targetPos} da liga`,
      description: 'Meta esportiva definida pelo CEO para a classificação da temporada.',
      metricKey: 'league_position',
      targetValue: targetPos,
      unit: 'posicao',
      lowerIsBetter: true,
      setBy: 'ceo',
    },
    {
      id: `obj_fin_s${state.season}`,
      season: state.season,
      category: 'financeiro',
      title: 'Sustentar reserva de caixa saudável',
      description: 'Garantir saldo positivo e solvência operacional ao longo da temporada.',
      metricKey: 'club_balance',
      targetValue: targetBalance,
      unit: 'dinheiro',
      lowerIsBetter: false,
      setBy: 'ceo',
    },
    {
      id: `obj_base_s${state.season}`,
      season: state.season,
      category: 'base',
      title: `Consolidar Academia de Base (Nível ${targetYouthLevel})`,
      description: 'Elevar estrutura formadora para sustentar revelação de talentos.',
      metricKey: 'youth_facility_level',
      targetValue: targetYouthLevel,
      unit: 'nivel',
      lowerIsBetter: false,
      setBy: 'ceo',
    },
    {
      id: `obj_inf_s${state.season}`,
      season: state.season,
      category: 'infraestrutura',
      title: 'Modernizar infraestrutura do clube',
      description: 'Elevar a média estrutural entre CT, Base e Análise Tática.',
      metricKey: 'avg_facility_level',
      targetValue: targetAvgFac,
      unit: 'nivel',
      lowerIsBetter: false,
      setBy: 'ceo',
    },
    {
      id: `obj_inst_s${state.season}`,
      season: state.season,
      category: 'crescimento_institucional',
      title: 'Ampliar prestígio institucional',
      description: 'Fortalecer reputação e projeção do clube no cenário nacional.',
      metricKey: 'club_reputation',
      targetValue: targetRep,
      unit: 'pontos',
      lowerIsBetter: false,
      setBy: 'ceo',
    },
  ];

  return raw.map((o) => {
    const currentValue = computeObjectiveMetricValue(state, o.metricKey);
    const met = o.lowerIsBetter ? currentValue <= o.targetValue : currentValue >= o.targetValue;
    const status: InstitutionalObjectiveStatus = met ? 'atingido' : 'em_andamento';
    return {
      ...o,
      currentValue,
      status,
      counselorNote: buildCounselorNote(state, { ...o, currentValue }),
    };
  });
}

export function evaluateProjectViability(
  state: GameState,
  project: Pick<StrategicProject, 'estimatedCost' | 'isRoutineMaintenance' | 'area'>,
): { status: 'viavel' | 'atencao' | 'inviavel'; note: string } {
  const club = state.clubs[state.userClubId];
  const policy = state.governance?.financialPolicy;
  if (!club || !policy) {
    return { status: 'atencao', note: 'Avaliação financeira pendente.' };
  }
  if (club.balance < project.estimatedCost) {
    return {
      status: 'inviavel',
      note: 'Saldo atual insuficiente para cobrir o custo estimado do projeto.',
    };
  }
  const remainingAfter = club.balance - project.estimatedCost;
  if (!project.isRoutineMaintenance && remainingAfter < policy.minCashReserve) {
    return {
      status: 'atencao',
      note: 'Execução reduzirá o caixa abaixo da reserva mínima definida pelo CEO.',
    };
  }
  const youthSpent = state.governance?.youthBudgetSpentSeason ?? 0;
  if (
    project.area === 'base' &&
    !project.isRoutineMaintenance &&
    youthSpent + project.estimatedCost > policy.youthBudgetCap
  ) {
    return {
      status: 'atencao',
      note: 'Investimento ultrapassa o teto anual da base; requer autorização expressa do CEO.',
    };
  }
  const infraSpent = state.governance?.infrastructureBudgetSpentSeason ?? 0;
  if (
    project.area === 'infraestrutura' &&
    !project.isRoutineMaintenance &&
    infraSpent + project.estimatedCost > policy.infrastructureBudgetCap
  ) {
    return {
      status: 'atencao',
      note: 'Investimento ultrapassa o teto anual de infraestrutura; requer aprovação do CEO.',
    };
  }
  return {
    status: 'viavel',
    note: 'Viável dentro da política financeira vigente e com preservação da reserva mínima.',
  };
}

function formatObjectiveTargetValue(obj: Pick<InstitutionalObjective, 'targetValue' | 'unit'>): string {
  switch (obj.unit) {
    case 'dinheiro':
      return formatMoney(obj.targetValue);
    case 'posicao':
      return `Top ${obj.targetValue}`;
    case 'nivel':
      return `Nível ${obj.targetValue}`;
    case 'quantidade':
      return `${obj.targetValue} atleta(s)`;
    case 'pontos':
      return `${obj.targetValue} pts`;
  }
}

export function evaluateInstitutionalObjectives(
  state: GameState,
  options?: { emitMilestoneNews?: boolean },
): GameState {
  const gov = state.governance;
  if (!gov || !gov.objectives) return state;

  const club = state.clubs[state.userClubId];
  const seasonFinished = state.currentRound > state.totalRounds;
  const nearEnd = state.currentRound >= Math.max(1, state.totalRounds - 4);
  const minReserve = gov.financialPolicy?.minCashReserve ?? 0;
  const existingNewsIds = new Set((state.newsFeed || []).map((n) => n.id));
  const milestoneArticles: NewsArticle[] = [];

  const updatedObjectives: InstitutionalObjective[] = gov.objectives.map((obj) => {
    if (obj.season < state.season) {
      return obj;
    }
    const prevStatus = obj.status;
    const currentValue = computeObjectiveMetricValue(state, obj.metricKey);
    const met = obj.lowerIsBetter
      ? currentValue <= obj.targetValue
      : currentValue >= obj.targetValue;

    let status: InstitutionalObjectiveStatus;
    if (met) {
      status = 'atingido';
    } else if (seasonFinished) {
      status = 'nao_atingido';
    } else if (nearEnd) {
      status = 'em_risco';
    } else if (obj.metricKey === 'club_balance' && currentValue < minReserve) {
      status = 'em_risco';
    } else {
      status = 'em_andamento';
    }

    if (options?.emitMilestoneNews && club && state.currentRound >= 2) {
      const targetLabel = formatObjectiveTargetValue(obj);
      if (prevStatus !== 'atingido' && status === 'atingido') {
        const hitId = `news_obj_hit_${obj.id}_s${state.season}`;
        if (!existingNewsIds.has(hitId)) {
          existingNewsIds.add(hitId);
          milestoneArticles.push({
            id: hitId,
            season: state.season,
            round: state.currentRound,
            dayLabel: `T${state.season} · Sem. ${state.currentRound}`,
            category: 'diretoria',
            outlet: 'Portal Mercado FC',
            headline: `Meta atingida: ${club.shortName} cumpre marco "${obj.title}"`,
            summary: `Objetivo definido pelo CEO ${state.owner.name} (${targetLabel}) foi alcançado na semana ${state.currentRound}. O conselho e o staff celebram o avanço no planejamento da Temporada ${state.season}.`,
            relatedClubId: club.id,
            isBreaking: true,
            read: false,
          });
        }
      } else if (prevStatus !== 'nao_atingido' && status === 'nao_atingido') {
        const missId = `news_obj_miss_${obj.id}_s${state.season}`;
        if (!existingNewsIds.has(missId)) {
          existingNewsIds.add(missId);
          milestoneArticles.push({
            id: missId,
            season: state.season,
            round: state.currentRound,
            dayLabel: `T${state.season} · Sem. ${state.currentRound}`,
            category: 'diretoria',
            outlet: 'Gazeta do Gramado',
            headline: `Meta não alcançada: ${club.shortName} fica abaixo de "${obj.title}"`,
            summary: `Ao fim da Temporada ${state.season}, o ${club.name} não atingiu o marco estipulado pelo CEO (${targetLabel}) e deverá recalibrar o plano para o próximo ciclo.`,
            relatedClubId: club.id,
            isBreaking: true,
            read: false,
          });
        }
      } else if (prevStatus !== 'em_risco' && prevStatus !== 'nao_atingido' && status === 'em_risco') {
        const riskId = `news_obj_risk_${obj.id}_s${state.season}`;
        if (!existingNewsIds.has(riskId)) {
          existingNewsIds.add(riskId);
          milestoneArticles.push({
            id: riskId,
            season: state.season,
            round: state.currentRound,
            dayLabel: `T${state.season} · Sem. ${state.currentRound}`,
            category: 'diretoria',
            outlet: 'Diário da Bola BR',
            headline: `Alerta na diretoria: meta "${obj.title}" entra em risco no ${club.shortName}`,
            summary: `Com o andamento da Temporada ${state.season}, o objetivo traçado pelo CEO (${targetLabel}) demanda reação imediata do staff técnico e financeiro.`,
            relatedClubId: club.id,
            read: false,
          });
        }
      }
    }

    return {
      ...obj,
      currentValue,
      status,
      counselorNote: buildCounselorNote(state, { ...obj, currentValue }),
    };
  });

  return {
    ...state,
    newsFeed:
      milestoneArticles.length > 0
        ? prependNewsArticles(state.newsFeed, milestoneArticles)
        : state.newsFeed,
    governance: {
      ...gov,
      objectives: updatedObjectives,
    },
  };
}

/**
 * Ensures Etapa 3 financial governance fields exist on GovernanceState idempotently.
 */
export function ensureFinancialGovernanceFields(state: GameState): GameState {
  const migrated = state.governance ? state : migrateGovernanceState(state);
  const club = migrated.clubs[migrated.userClubId];
  const gov = migrated.governance;
  if (!club || !gov) return migrated;

  const needsSeasonReset =
    gov.lastFinancialEvalSeason !== undefined && gov.lastFinancialEvalSeason !== migrated.season;

  const financialPolicy = gov.financialPolicy || deriveDefaultFinancialPolicy(migrated, club);
  const existingObjectives = gov.objectives || [];
  const hasCurrentSeasonObjectives = existingObjectives.some(
    (o) => o.season === migrated.season,
  );
  const objectives = hasCurrentSeasonObjectives
    ? existingObjectives
    : [...buildDefaultObjectives(migrated, club), ...existingObjectives.slice(0, 10)];

  const withFields: GameState = {
    ...migrated,
    governance: {
      ...gov,
      financialPolicy,
      projects: gov.projects || [],
      objectives,
      infrastructureBudgetSpentSeason: needsSeasonReset
        ? 0
        : gov.infrastructureBudgetSpentSeason ?? 0,
      youthBudgetSpentSeason: needsSeasonReset ? 0 : gov.youthBudgetSpentSeason ?? 0,
      lastFinancialEvalSeason: migrated.season,
    },
  };

  const refreshedProjects = (withFields.governance!.projects || []).map((p) => {
    if (p.status === 'proposto' || p.status === 'aguardando_aprovacao' || p.status === 'aprovado') {
      const viability = evaluateProjectViability(withFields, p);
      const ceoAdjustmentIndex = p.cfoViabilityNote?.indexOf('[Ajuste CEO]:') ?? -1;
      const preservedAdjustment =
        ceoAdjustmentIndex >= 0 ? ` | ${p.cfoViabilityNote!.slice(ceoAdjustmentIndex)}` : '';
      return {
        ...p,
        cfoViabilityStatus: viability.status,
        cfoViabilityNote: `${viability.note}${preservedAdjustment}`,
      };
    }
    return p;
  });

  return evaluateInstitutionalObjectives({
    ...withFields,
    governance: {
      ...withFields.governance!,
      projects: refreshedProjects,
    },
  });
}

export function getCFOMemberName(state: GameState): string {
  const orgCfo = state.governance?.orgChart?.find((m) => m.id === ORG_MEMBER_IDS.cfo);
  return orgCfo?.name || 'Diretor Financeiro (CFO)';
}

export function computeFinancialProjections(state: GameState): FinancialProjectionsReport {
  const prepared = ensureFinancialGovernanceFields(state);
  const club = prepared.clubs[prepared.userClubId];
  const gov = prepared.governance!;
  const policy = gov.financialPolicy!;

  const snapshot = computeClubFinancialSnapshot(prepared, club.id);
  const leagueTier =
    snapshot?.leagueTier ??
    prepared.leagues.find((l) => l.id === club.leagueId)?.tier ??
    (club.leagueId === 'conmebol_ext' ? 1 : 2);

  const wageBreakdown = computeClubEffectiveWeeklyWages(club.id, prepared.players);
  const weeklyPlayerWages = snapshot
    ? snapshot.effectiveWeeklyWages
    : wageBreakdown.totalWeeklyWages;
  const hiredUserScoutsCost = prepared.scouts
    .filter((s) => s.hired)
    .reduce((sum, s) => sum + s.weeklyWage, 0);
  const weeklyCaptureCost = snapshot ? snapshot.captureWeeklyCost : 0;
  const weeklyScoutsCost = hiredUserScoutsCost + weeklyCaptureCost;
  const weeklyYouthCost = snapshot
    ? snapshot.youthWeeklyCost
    : computeClubYouthWeeklyCost(club, prepared.players).totalWeeklyCost;
  const weeklyStaffCost = computeWeeklyStaffPayroll(prepared.owner).totalWeeklyStaffPayroll;
  const weeklyWageBill = weeklyPlayerWages + weeklyScoutsCost + weeklyYouthCost + weeklyStaffCost;

  const weeklyRecurringRevenue = snapshot
    ? snapshot.totalExpectedWeeklyRevenue
    : club.sponsorWeekly + club.tvRightsWeekly;
  const totalRounds = Math.max(1, prepared.totalRounds || 32);
  const annualMaint = computeAnnualClubOperationalMaintenance(
    club,
    leagueTier,
    weeklyRecurringRevenue * totalRounds,
  );
  const weeklyOperationalCosts = Math.round(annualMaint.totalAnnualOperationalCost / totalRounds);
  const weeklyProjectedNet = weeklyRecurringRevenue - weeklyWageBill - weeklyOperationalCosts;

  const seasonRecords = prepared.finances.filter(
    (r) => r.season === undefined || r.season === prepared.season,
  );
  const realizedIncome = seasonRecords
    .filter((r) => r.amount > 0)
    .reduce((sum, r) => sum + r.amount, 0);
  const realizedExpense = Math.abs(
    seasonRecords.filter((r) => r.amount < 0).reduce((sum, r) => sum + r.amount, 0),
  );
  const realizedNet = realizedIncome - realizedExpense;

  const futureTransferCommitments =
    (snapshot
      ? snapshot.pendingInstallmentsPayable + snapshot.pendingLoanBuyObligations
      : (prepared.negotiations?.installments || [])
          .filter((inst) => inst.fromClubId === club.id && inst.remainingAmount > 0)
          .reduce((sum, inst) => sum + inst.remainingAmount, 0));

  const conditionalBonusExposure = snapshot
    ? snapshot.pendingConditionalBonuses
    : (prepared.negotiations?.activeBonuses || [])
        .filter((b) => b.payerClubId === club.id && !b.settled)
        .reduce((sum, b) => sum + b.amount, 0);

  const projects = gov.projects || [];
  const approvedProjectsCommitment = projects
    .filter((p) => p.status === 'aprovado')
    .reduce((sum, p) => sum + Math.max(0, p.estimatedCost - p.chargedCost), 0);

  const inExecutionAlreadyDebited = projects
    .filter((p) => p.status === 'em_execucao')
    .reduce((sum, p) => sum + p.chargedCost, 0);

  const remainingRounds = Math.max(0, prepared.totalRounds - prepared.currentRound + 1);
  const projectedSeasonEndBalance = Math.round(
    club.balance +
      weeklyProjectedNet * remainingRounds -
      approvedProjectsCommitment -
      futureTransferCommitments,
  );

  const cfoAlerts: CFOAlert[] = [];

  if (weeklyPlayerWages > policy.wageCapLimit) {
    cfoAlerts.push({
      id: 'alert_wage_cap',
      severity: 'critical',
      title: 'Folha acima do teto definido pelo CEO',
      detail: `Folha atual (${weeklyPlayerWages.toLocaleString('pt-BR')}) excede o limite de ${policy.wageCapLimit.toLocaleString('pt-BR')}/sem.`,
      recommendation: 'Conter novas contratações salariais ou revisar o teto de folha.',
    });
  }

  if (club.balance < policy.minCashReserve) {
    cfoAlerts.push({
      id: 'alert_cash_reserve',
      severity: 'critical',
      title: 'Caixa abaixo da reserva mínima',
      detail: 'Saldo disponível está abaixo da reserva institucional de segurança.',
      recommendation: 'Suspender projetos não essenciais até recompor a liquidez.',
    });
  } else if (projectedSeasonEndBalance < policy.minCashReserve) {
    cfoAlerts.push({
      id: 'alert_projected_reserve',
      severity: 'warning',
      title: 'Projeção de fim de temporada abaixo da reserva',
      detail: 'Considerando fluxo semanal e compromissos futuros, o saldo projetado fica abaixo da reserva mínima.',
      recommendation: 'Reavaliar projetos pendentes ou ampliar receitas recorrentes.',
    });
  }

  if (weeklyProjectedNet < 0) {
    cfoAlerts.push({
      id: 'alert_negative_flow',
      severity: 'warning',
      title: 'Fluxo semanal projetado deficitário',
      detail: 'Despesas recorrentes (folha + operação) superam a receita semanal estimada.',
      recommendation: 'Ajustar folha salarial ou buscar novas fontes comerciais.',
    });
  }

  if (futureTransferCommitments > 0) {
    cfoAlerts.push({
      id: 'alert_installments',
      severity: 'info',
      title: 'Parcelas futuras de transferências ativas',
      detail: 'Existem compromissos de mercado parcelados vinculados às próximas janelas/temporadas.',
      recommendation: 'Manter margem de caixa antes de aprovar novos investimentos.',
    });
  }

  const riskLevel: FinancialProjectionsReport['riskLevel'] = cfoAlerts.some(
    (a) => a.severity === 'critical',
  )
    ? 'critico'
    : cfoAlerts.some((a) => a.severity === 'warning')
      ? 'atencao'
      : 'saudavel';

  return {
    currentBalance: club.balance,
    realizedIncome,
    realizedExpense,
    realizedNet,
    weeklyRecurringRevenue,
    weeklyWageBill,
    weeklyPlayerWages,
    weeklyScoutsCost,
    weeklyYouthCost,
    weeklyStaffCost,
    weeklyOperationalCosts,
    weeklyProjectedNet,
    remainingRounds,
    futureTransferCommitments,
    conditionalBonusExposure,
    approvedProjectsCommitment,
    inExecutionAlreadyDebited,
    projectedSeasonEndBalance,
    riskLevel,
    cfoAlerts,
  };
}

export function updateFinancialPolicy(
  state: GameState,
  policy: Partial<FinancialPolicy>,
): FinancialGovernanceOutcome {
  const prepared = ensureFinancialGovernanceFields(state);
  const gov = prepared.governance!;
  const currentPolicy = gov.financialPolicy!;

  const authReq = {
    requesterMemberId: ORG_MEMBER_IDS.ceo,
    actionCategory: 'budget_definition' as const,
    description: 'Atualização das diretrizes financeiras do CEO',
    source: 'domain' as const,
  };
  const auth = authorizeExecutiveAction(prepared, authReq);
  if (!auth.allowed) {
    return {
      ok: false,
      requiresCEOApproval: auth.requiresApproval,
      message: auth.message,
      state: recordAuthorizationEvent(prepared, authReq, auth),
    };
  }

  const nextPolicy: FinancialPolicy = {
    transferBudgetLimit: Math.max(
      100_000,
      Math.round(policy.transferBudgetLimit ?? currentPolicy.transferBudgetLimit),
    ),
    wageCapLimit: Math.max(50_000, Math.round(policy.wageCapLimit ?? currentPolicy.wageCapLimit)),
    minCashReserve: Math.max(0, Math.round(policy.minCashReserve ?? currentPolicy.minCashReserve)),
    infrastructureBudgetCap: Math.max(
      0,
      Math.round(policy.infrastructureBudgetCap ?? currentPolicy.infrastructureBudgetCap),
    ),
    youthBudgetCap: Math.max(0, Math.round(policy.youthBudgetCap ?? currentPolicy.youthBudgetCap)),
    lastUpdatedSeason: prepared.season,
    lastUpdatedRound: prepared.currentRound,
  };

  let nextState: GameState = {
    ...prepared,
    governance: {
      ...gov,
      financialPolicy: nextPolicy,
    },
  };
  nextState = recordAuthorizationEvent(nextState, authReq, auth);
  nextState = recordDirectCEODecision(nextState, {
    category: 'budget_definition',
    summary: 'Diretrizes financeiras institucionais atualizadas pelo CEO.',
  });

  return {
    ok: true,
    requiresCEOApproval: false,
    message: 'Diretrizes financeiras atualizadas com sucesso.',
    state: evaluateInstitutionalObjectives(nextState),
  };
}

export function executeAuthorizedBudgetReallocation(
  state: GameState,
  newTransferBudget: number,
  newWageBudget: number,
  ceoApproved = false,
): FinancialGovernanceOutcome {
  const prepared = ensureFinancialGovernanceFields(state);
  const club = prepared.clubs[prepared.userClubId];
  const gov = prepared.governance!;
  const policy = gov.financialPolicy!;

  const newTransfer = Math.max(0, Math.round(newTransferBudget));
  const newWage = Math.max(50_000, Math.round(newWageBudget));

  const authReq = {
    requesterMemberId: ceoApproved ? ORG_MEMBER_IDS.ceo : ORG_MEMBER_IDS.cfo,
    actionCategory: 'budget_definition' as const,
    financialValue: Math.abs(newTransfer - club.transferBudget),
    description: `Realocação orçamentária (${newTransfer} transf. / ${newWage} folha)`,
    source: 'domain' as const,
  };
  const auth = authorizeExecutiveAction(prepared, authReq);

  if (!auth.allowed && !ceoApproved) {
    return {
      ok: false,
      requiresCEOApproval: true,
      message: auth.message,
      state: recordAuthorizationEvent(prepared, authReq, auth),
    };
  }

  const wageBreakdown = computeClubEffectiveWeeklyWages(club.id, prepared.players);
  if (newWage < wageBreakdown.totalWeeklyWages && !ceoApproved) {
    const msg = `Teto salarial proposto (${newWage.toLocaleString('pt-BR')}) ficaria abaixo da folha atual (${wageBreakdown.totalWeeklyWages.toLocaleString('pt-BR')}).`;
    return {
      ok: false,
      requiresCEOApproval: true,
      message: msg,
      state: prepared,
    };
  }

  const exceedsTransferLimit = newTransfer > policy.transferBudgetLimit;
  const exceedsWageLimit = newWage > policy.wageCapLimit;

  if ((exceedsTransferLimit || exceedsWageLimit) && !ceoApproved) {
    const msg = exceedsTransferLimit
      ? `Novo orçamento de transferências excede o limite do CEO (${policy.transferBudgetLimit.toLocaleString('pt-BR')}).`
      : `Novo teto salarial excede o limite definido pelo CEO (${policy.wageCapLimit.toLocaleString('pt-BR')}).`;
    return {
      ok: false,
      requiresCEOApproval: true,
      message: msg,
      state: prepared,
    };
  }

  const nextPolicy: FinancialPolicy = ceoApproved
    ? {
        ...policy,
        transferBudgetLimit: Math.max(policy.transferBudgetLimit, newTransfer),
        wageCapLimit: Math.max(policy.wageCapLimit, newWage),
        lastUpdatedSeason: prepared.season,
        lastUpdatedRound: prepared.currentRound,
      }
    : policy;

  let nextState: GameState = {
    ...prepared,
    clubs: {
      ...prepared.clubs,
      [club.id]: {
        ...club,
        transferBudget: newTransfer,
        wageBudget: newWage,
      },
    },
    governance: {
      ...gov,
      financialPolicy: nextPolicy,
    },
  };

  nextState = recordAuthorizationEvent(nextState, authReq, auth);
  if (ceoApproved) {
    nextState = recordDirectCEODecision(nextState, {
      category: 'budget_definition',
      summary: `Realocação orçamentária autorizada pelo CEO.`,
    });
  }

  return {
    ok: true,
    requiresCEOApproval: false,
    message: ceoApproved
      ? 'Realocação autorizada pelo CEO e diretrizes ajustadas.'
      : 'Realocação executada pelo Diretor Financeiro dentro das diretrizes do CEO.',
    state: nextState,
  };
}

export function executeAuthorizedFacilityUpgrade(
  state: GameState,
  facilityKey: keyof ClubFacilities,
  cost: number,
  ceoApproved = true,
): FinancialGovernanceOutcome {
  const prepared = ensureFinancialGovernanceFields(state);
  const club = prepared.clubs[prepared.userClubId];
  const gov = prepared.governance!;
  const policy = gov.financialPolicy!;

  if (club.facilities[facilityKey] >= 5) {
    return {
      ok: false,
      requiresCEOApproval: false,
      message: 'Esta instalação já atingiu o nível máximo (5/5).',
      state: prepared,
    };
  }
  if (club.balance < cost) {
    return {
      ok: false,
      requiresCEOApproval: false,
      message: 'Saldo bancário insuficiente para expandir esta instalação.',
      state: prepared,
    };
  }

  const authReq = {
    requesterMemberId: ceoApproved ? ORG_MEMBER_IDS.ceo : ORG_MEMBER_IDS.cfo,
    actionCategory: 'infrastructure_investment' as const,
    financialValue: cost,
    description: `Expansão de instalação (${facilityKey})`,
    source: 'domain' as const,
  };
  const auth = authorizeExecutiveAction(prepared, authReq);

  if (!auth.allowed && !ceoApproved) {
    return {
      ok: false,
      requiresCEOApproval: auth.requiresApproval,
      message: auth.message,
      state: recordAuthorizationEvent(prepared, authReq, auth),
    };
  }

  const spentInfra = gov.infrastructureBudgetSpentSeason ?? 0;
  const breachesReserve = club.balance - cost < policy.minCashReserve;
  const exceedsCap = spentInfra + cost > policy.infrastructureBudgetCap;
  if ((breachesReserve || exceedsCap) && !ceoApproved) {
    return {
      ok: false,
      requiresCEOApproval: true,
      message: breachesReserve
        ? 'Investimento reduz o caixa abaixo da reserva mínima e exige aprovação do CEO.'
        : 'Investimento ultrapassa o teto anual de infraestrutura e exige aprovação do CEO.',
      state: prepared,
    };
  }

  let nextState: GameState = {
    ...prepared,
    clubs: {
      ...prepared.clubs,
      [club.id]: {
        ...club,
        balance: club.balance - cost,
        facilities: {
          ...club.facilities,
          [facilityKey]: club.facilities[facilityKey] + 1,
        },
      },
    },
    finances: [
      {
        id: `fin_fac_${facilityKey}_s${prepared.season}_r${prepared.currentRound}`,
        round: prepared.currentRound,
        season: prepared.season,
        category: 'Infraestrutura',
        description: `Expansão de instalação (${facilityKey}) para nível ${club.facilities[facilityKey] + 1}`,
        amount: -cost,
      },
      ...prepared.finances,
    ],
    governance: {
      ...gov,
      infrastructureBudgetSpentSeason: spentInfra + cost,
    },
  };

  nextState = recordAuthorizationEvent(nextState, authReq, auth);
  if (ceoApproved) {
    nextState = recordDirectCEODecision(nextState, {
      category: 'infrastructure_investment',
      summary: `Expansão de instalação (${facilityKey}) aprovada pelo CEO.`,
      financialImpact: -cost,
    });
  }

  return {
    ok: true,
    requiresCEOApproval: false,
    message: 'Infraestrutura expandida com sucesso!',
    state: evaluateInstitutionalObjectives(nextState),
  };
}

export function executeAuthorizedYouthInvestment(
  state: GameState,
  title: string,
  cost: number,
  ceoApproved = false,
): FinancialGovernanceOutcome {
  const prepared = ensureFinancialGovernanceFields(state);
  const club = prepared.clubs[prepared.userClubId];
  const gov = prepared.governance!;
  const policy = gov.financialPolicy!;

  if (club.balance < cost) {
    return {
      ok: false,
      requiresCEOApproval: false,
      message: 'Saldo insuficiente para o investimento na base.',
      state: prepared,
    };
  }

  const authReq = {
    requesterMemberId: ceoApproved ? ORG_MEMBER_IDS.ceo : ORG_MEMBER_IDS.youthDirector,
    actionCategory: 'infrastructure_investment' as const,
    financialValue: cost,
    description: title,
    source: 'domain' as const,
  };
  const auth = authorizeExecutiveAction(prepared, authReq);

  if (!auth.allowed && !ceoApproved) {
    return {
      ok: false,
      requiresCEOApproval: auth.requiresApproval,
      message: auth.message,
      state: recordAuthorizationEvent(prepared, authReq, auth),
    };
  }

  const youthSpent = gov.youthBudgetSpentSeason ?? 0;
  const breachesReserve = club.balance - cost < policy.minCashReserve;
  const exceedsCap = youthSpent + cost > policy.youthBudgetCap;
  if ((breachesReserve || exceedsCap) && !ceoApproved) {
    return {
      ok: false,
      requiresCEOApproval: true,
      message: breachesReserve
        ? 'Investimento na base reduz o caixa abaixo da reserva mínima; aprovação do CEO necessária.'
        : 'Investimento ultrapassa o teto anual da base; aprovação do CEO necessária.',
      state: prepared,
    };
  }

  let nextState: GameState = {
    ...prepared,
    governance: {
      ...gov,
      youthBudgetSpentSeason: youthSpent + cost,
    },
  };
  nextState = recordAuthorizationEvent(nextState, authReq, auth);
  if (ceoApproved) {
    nextState = recordDirectCEODecision(nextState, {
      category: 'infrastructure_investment',
      summary: title,
      financialImpact: -cost,
    });
  }

  return {
    ok: true,
    requiresCEOApproval: false,
    message: 'Investimento na base autorizado.',
    state: nextState,
  };
}

export function proposeStrategicProject(
  state: GameState,
  input: {
    id?: string;
    name: string;
    description: string;
    proposerName: string;
    proposerRole: string;
    area: StrategicProjectArea;
    estimatedCost: number;
    durationRounds: number;
    expectedBenefits: string;
    isRoutineMaintenance?: boolean;
    targetEffect: StrategicProjectEffect;
    submitImmediately?: boolean;
  },
): GameState {
  const prepared = ensureFinancialGovernanceFields(state);
  const gov = prepared.governance!;
  const existingProjects = gov.projects || [];
  const isRoutine = Boolean(input.isRoutineMaintenance);
  const viability = evaluateProjectViability(prepared, {
    estimatedCost: input.estimatedCost,
    isRoutineMaintenance: isRoutine,
    area: input.area,
  });

  const projectId =
    input.id ||
    `proj_${input.area}_s${prepared.season}_r${prepared.currentRound}_${existingProjects.length + 1}`;

  const project: StrategicProject = {
    id: projectId,
    name: input.name,
    description: input.description,
    proposerName: input.proposerName,
    proposerRole: input.proposerRole,
    area: input.area,
    status: input.submitImmediately ? 'aguardando_aprovacao' : 'proposto',
    estimatedCost: Math.max(0, Math.round(input.estimatedCost)),
    durationRounds: Math.max(1, Math.round(input.durationRounds)),
    expectedBenefits: input.expectedBenefits,
    isRoutineMaintenance: isRoutine,
    cfoViabilityStatus: viability.status,
    cfoViabilityNote: viability.note,
    chargedCost: 0,
    targetEffect: input.targetEffect,
  };

  return {
    ...prepared,
    governance: {
      ...gov,
      projects: [project, ...existingProjects],
    },
  };
}

export function submitProjectForApproval(state: GameState, projectId: string): GameState {
  const prepared = ensureFinancialGovernanceFields(state);
  const gov = prepared.governance!;
  return {
    ...prepared,
    governance: {
      ...gov,
      projects: (gov.projects || []).map((p) => {
        if (p.id !== projectId || p.status !== 'proposto') return p;
        const viability = evaluateProjectViability(prepared, p);
        return {
          ...p,
          status: 'aguardando_aprovacao',
          cfoViabilityStatus: viability.status,
          cfoViabilityNote: viability.note,
        };
      }),
    },
  };
}

export function approveAndStartStrategicProject(
  state: GameState,
  projectId: string,
  ceoApproved = true,
): FinancialGovernanceOutcome {
  const prepared = ensureFinancialGovernanceFields(state);
  const club = prepared.clubs[prepared.userClubId];
  const gov = prepared.governance!;
  const project = (gov.projects || []).find((p) => p.id === projectId);

  if (!project) {
    return {
      ok: false,
      requiresCEOApproval: false,
      message: 'Projeto estratégico não encontrado.',
      state: prepared,
    };
  }
  if (
    project.status !== 'proposto' &&
    project.status !== 'aguardando_aprovacao' &&
    project.status !== 'aprovado'
  ) {
    return {
      ok: false,
      requiresCEOApproval: false,
      message: `Projeto em estado "${project.status}" não pode ser aprovado novamente.`,
      state: prepared,
    };
  }
  if (!project.isRoutineMaintenance && !ceoApproved) {
    return {
      ok: false,
      requiresCEOApproval: true,
      message: 'Projetos estratégicos exigem aprovação explícita do CEO antes da execução e do débito.',
      state: prepared,
    };
  }
  if (project.chargedCost > 0) {
    return {
      ok: false,
      requiresCEOApproval: false,
      message: 'Projeto já teve seu custo debitado anteriormente.',
      state: prepared,
    };
  }
  if (club.balance < project.estimatedCost) {
    return {
      ok: false,
      requiresCEOApproval: false,
      message: 'Saldo insuficiente para aprovar e iniciar a execução deste projeto.',
      state: prepared,
    };
  }

  const authReq = {
    requesterMemberId: ceoApproved ? ORG_MEMBER_IDS.ceo : ORG_MEMBER_IDS.cfo,
    actionCategory: 'infrastructure_investment' as const,
    financialValue: project.estimatedCost,
    targetEntityId: project.id,
    description: `Aprovação de projeto estratégico: ${project.name}`,
    source: 'domain' as const,
  };
  const auth = authorizeExecutiveAction(prepared, authReq);

  if (!auth.allowed && !ceoApproved) {
    return {
      ok: false,
      requiresCEOApproval: auth.requiresApproval,
      message: auth.message,
      state: recordAuthorizationEvent(prepared, authReq, auth),
    };
  }

  const absCompletionRound = prepared.currentRound + Math.max(1, project.durationRounds);
  const expectedCompletionSeason =
    absCompletionRound > prepared.totalRounds
      ? prepared.season + Math.floor((absCompletionRound - 1) / prepared.totalRounds)
      : prepared.season;
  const expectedCompletionRound = ((absCompletionRound - 1) % prepared.totalRounds) + 1;

  const updatedProject: StrategicProject = {
    ...project,
    status: 'em_execucao',
    startSeason: prepared.season,
    startRound: prepared.currentRound,
    expectedCompletionSeason,
    expectedCompletionRound,
    chargedCost: project.estimatedCost,
  };

  const financeRecord: FinancialRecord = {
    id: `fin_proj_${project.id}_s${prepared.season}_r${prepared.currentRound}`,
    round: prepared.currentRound,
    season: prepared.season,
    category: project.area === 'base' ? 'Base & Formação' : 'Infraestrutura',
    description: `Projeto aprovado (${project.name})`,
    amount: -project.estimatedCost,
  };

  let nextState: GameState = {
    ...prepared,
    clubs: {
      ...prepared.clubs,
      [club.id]: {
        ...club,
        balance: club.balance - project.estimatedCost,
      },
    },
    finances: [financeRecord, ...prepared.finances],
    governance: {
      ...gov,
      infrastructureBudgetSpentSeason:
        project.area !== 'base'
          ? (gov.infrastructureBudgetSpentSeason ?? 0) + project.estimatedCost
          : gov.infrastructureBudgetSpentSeason ?? 0,
      youthBudgetSpentSeason:
        project.area === 'base'
          ? (gov.youthBudgetSpentSeason ?? 0) + project.estimatedCost
          : gov.youthBudgetSpentSeason ?? 0,
      projects: (gov.projects || []).map((p) => (p.id === project.id ? updatedProject : p)),
    },
  };

  nextState = recordAuthorizationEvent(nextState, authReq, auth);
  if (ceoApproved) {
    nextState = recordDirectCEODecision(nextState, {
      category: 'infrastructure_investment',
      summary: `Projeto "${project.name}" aprovado pelo CEO.`,
      financialImpact: -project.estimatedCost,
    });
  }

  return {
    ok: true,
    requiresCEOApproval: false,
    message: `Projeto "${project.name}" aprovado e iniciado!`,
    state: evaluateInstitutionalObjectives(nextState),
  };
}

export function cancelStrategicProject(state: GameState, projectId: string): GameState {
  const prepared = ensureFinancialGovernanceFields(state);
  const gov = prepared.governance!;
  return {
    ...prepared,
    governance: {
      ...gov,
      projects: (gov.projects || []).map((p) => {
        if (p.id !== projectId) return p;
        if (p.status === 'concluido' || p.status === 'cancelado') return p;
        return {
          ...p,
          status: 'cancelado',
        };
      }),
    },
  };
}

export function executeRoutineMaintenance(
  state: GameState,
  facilityKey: keyof ClubFacilities,
): FinancialGovernanceOutcome {
  const prepared = ensureFinancialGovernanceFields(state);
  const club = prepared.clubs[prepared.userClubId];
  const cost = 45_000 + club.facilities[facilityKey] * 15_000;

  if (club.balance < cost) {
    return {
      ok: false,
      requiresCEOApproval: false,
      message: 'Saldo insuficiente para manutenção rotineira.',
      state: prepared,
    };
  }

  const label =
    facilityKey === 'training'
      ? 'Centro de Treinamento'
      : facilityKey === 'youth'
        ? 'Academia de Base'
        : 'Centro de Análise Tática';

  const authReq = {
    requesterMemberId: ORG_MEMBER_IDS.cfo,
    actionCategory: 'infrastructure_investment' as const,
    financialValue: cost,
    description: `Manutenção rotineira: ${label}`,
    source: 'domain' as const,
  };
  const auth = authorizeExecutiveAction(prepared, authReq);

  const record: FinancialRecord = {
    id: `fin_maint_${facilityKey}_s${prepared.season}_r${prepared.currentRound}_${prepared.finances.length + 1}`,
    round: prepared.currentRound,
    season: prepared.season,
    category: 'Infraestrutura',
    description: `Manutenção rotineira: ${label}`,
    amount: -cost,
  };

  let nextState: GameState = {
    ...prepared,
    clubs: {
      ...prepared.clubs,
      [club.id]: {
        ...club,
        balance: club.balance - cost,
      },
    },
    finances: [record, ...prepared.finances],
  };
  nextState = recordAuthorizationEvent(nextState, authReq, {
    ...auth,
    allowed: true,
    decision: 'allow_execute',
  });

  return {
    ok: true,
    requiresCEOApproval: false,
    message: `Manutenção rotineira de ${label} executada pelo CFO sem necessidade de aprovação do CEO.`,
    state: nextState,
  };
}

function applyCompletedProjectEffect(state: GameState, project: StrategicProject): GameState {
  const club = state.clubs[state.userClubId];
  if (!club) return state;

  const eff = project.targetEffect;
  if (eff.kind === 'facility_upgrade') {
    if (eff.facilityKey === 'youth') {
      const upgraded = upgradeClubYouthInfrastructure(state, { freeExecution: true });
      if (!upgraded.ok) return state;
      const upgradedClub = upgraded.state.clubs[upgraded.state.userClubId];
      const syncedClub = syncClubCaptureNetwork(
        upgradedClub,
        upgraded.state.town,
        upgraded.state.season,
      );
      return {
        ...upgraded.state,
        clubs: {
          ...upgraded.state.clubs,
          [syncedClub.id]: syncedClub,
        },
      };
    }

    const currentLvl = club.facilities[eff.facilityKey];
    if (currentLvl >= 5) return state;
    return {
      ...state,
      clubs: {
        ...state.clubs,
        [club.id]: {
          ...club,
          facilities: {
            ...club.facilities,
            [eff.facilityKey]: currentLvl + 1,
          },
        },
      },
    };
  }

  if (eff.kind === 'youth_infrastructure_upgrade') {
    const upgraded = upgradeClubYouthInfrastructure(state, { freeExecution: true });
    if (!upgraded.ok) return state;
    const upgradedClub = upgraded.state.clubs[upgraded.state.userClubId];
    const syncedClub = syncClubCaptureNetwork(
      upgradedClub,
      upgraded.state.town,
      upgraded.state.season,
    );
    return {
      ...upgraded.state,
      clubs: {
        ...upgraded.state.clubs,
        [syncedClub.id]: syncedClub,
      },
    };
  }

  if (eff.kind === 'town_project_upgrade') {
    const currentLvl = state.town.projects[eff.projectKey];
    if (currentLvl >= 5) return state;
    return {
      ...state,
      town: {
        ...state.town,
        projects: {
          ...state.town.projects,
          [eff.projectKey]: currentLvl + 1,
        },
      },
      clubs: {
        ...state.clubs,
        [club.id]: {
          ...club,
          stadiumCapacity:
            eff.projectKey === 'stadium' ? club.stadiumCapacity + 4_500 : club.stadiumCapacity,
          sponsorWeekly:
            eff.projectKey === 'commerce' ? club.sponsorWeekly + 35_000 : club.sponsorWeekly,
        },
      },
    };
  }

  if (eff.kind === 'commercial_boost') {
    return {
      ...state,
      clubs: {
        ...state.clubs,
        [club.id]: {
          ...club,
          sponsorWeekly: club.sponsorWeekly + eff.sponsorWeeklyDelta,
        },
      },
    };
  }

  return state;
}

export function advanceStrategicProjectsRound(state: GameState): GameState {
  let working = ensureFinancialGovernanceFields(state);
  const gov = working.governance!;
  const completedIds = new Set<string>();

  for (const project of gov.projects || []) {
    if (project.status !== 'em_execucao') continue;
    const expSeason = project.expectedCompletionSeason ?? working.season;
    const expRound = project.expectedCompletionRound ?? working.currentRound;
    const isDue =
      working.season > expSeason ||
      (working.season === expSeason && working.currentRound >= expRound);
    if (isDue) {
      working = applyCompletedProjectEffect(working, project);
      completedIds.add(project.id);
    }
  }

  if (completedIds.size > 0 && working.governance) {
    working = {
      ...working,
      governance: {
        ...working.governance,
        projects: (working.governance.projects || []).map((p) =>
          completedIds.has(p.id)
            ? {
                ...p,
                status: 'concluido',
                completedSeason: working.season,
                completedRound: working.currentRound,
              }
            : p,
        ),
      },
    };
  }

  return evaluateInstitutionalObjectives(working, { emitMilestoneNews: true });
}

export function getSuggestedStrategicProjects(state: GameState): Array<{
  key: string;
  name: string;
  description: string;
  proposerName: string;
  proposerRole: string;
  area: StrategicProjectArea;
  estimatedCost: number;
  durationRounds: number;
  expectedBenefits: string;
  targetEffect: StrategicProjectEffect;
  disabledReason?: string;
}> {
  const club = state.clubs[state.userClubId];
  const coachName = state.owner?.coach?.name || 'Treinador Principal';
  const directorName = state.owner?.sportingDirector?.name || 'Diretor de Futebol';
  const cfoName = getCFOMemberName(state);

  const trainingCost = 550_000 + club.facilities.training * 450_000;
  const analyticsCost = 450_000 + club.facilities.analytics * 350_000;
  const youthCost = getYouthFacilityUpgradeCost(club);
  const commercialCost = 420_000 + Math.round(club.reputation * 3_500);

  return [
    {
      key: 'ct_upgrade',
      name: `Expansão do Centro de Treinamento (Nível ${Math.min(5, club.facilities.training + 1)})`,
      description: 'Ampliação dos campos de treinamento, academia de força e departamento médico.',
      proposerName: coachName,
      proposerRole: 'Comissão Técnica',
      area: 'infraestrutura',
      estimatedCost: trainingCost,
      durationRounds: 3,
      expectedBenefits: '+1 Nível de CT · Acelera evolução técnica do elenco.',
      targetEffect: { kind: 'facility_upgrade', facilityKey: 'training' },
      disabledReason: club.facilities.training >= 5 ? 'Nível máximo atingido' : undefined,
    },
    {
      key: 'analytics_upgrade',
      name: `Modernização do Centro de Análise (Nível ${Math.min(5, club.facilities.analytics + 1)})`,
      description: 'Implantação de plataformas de dados táticos, vídeo e monitoramento de mercado.',
      proposerName: directorName,
      proposerRole: 'Diretoria de Futebol',
      area: 'infraestrutura',
      estimatedCost: analyticsCost,
      durationRounds: 2,
      expectedBenefits: '+1 Nível de Análise Tática · Melhora projeções e prospecção.',
      targetEffect: { kind: 'facility_upgrade', facilityKey: 'analytics' },
      disabledReason: club.facilities.analytics >= 5 ? 'Nível máximo atingido' : undefined,
    },
    {
      key: 'youth_upgrade',
      name: `Expansão da Academia de Base (Nível ${Math.min(5, club.facilities.youth + 1)})`,
      description: 'Novos alojamentos, campos exclusivos e estrutura de captação regional.',
      proposerName: 'Diretor da Base',
      proposerRole: 'Categorias de Base',
      area: 'base',
      estimatedCost: youthCost,
      durationRounds: 3,
      expectedBenefits: '+1 Nível de Academia · Amplia vagas e qualidade de formação.',
      targetEffect: { kind: 'youth_infrastructure_upgrade' },
      disabledReason: club.facilities.youth >= 5 ? 'Nível máximo atingido' : undefined,
    },
    {
      key: 'commercial_hub',
      name: 'Programa de Ativação Comercial & Sócios',
      description: 'Reestruturação de propriedades comerciais e pacotes de patrocínio recorrente.',
      proposerName: cfoName,
      proposerRole: 'Diretoria Financeira',
      area: 'comercial',
      estimatedCost: commercialCost,
      durationRounds: 2,
      expectedBenefits: '+R$ 30.000/sem em receitas recorrentes de patrocínio.',
      targetEffect: { kind: 'commercial_boost', sponsorWeeklyDelta: 30_000 },
    },
  ];
}

export function upsertInstitutionalObjective(
  state: GameState,
  input: {
    id?: string;
    category: InstitutionalObjectiveCategory;
    title: string;
    description: string;
    metricKey: InstitutionalObjectiveMetricKey;
    targetValue: number;
    unit: InstitutionalObjective['unit'];
    lowerIsBetter?: boolean;
  },
): GameState {
  const prepared = ensureFinancialGovernanceFields(state);
  const gov = prepared.governance!;
  const existing = gov.objectives || [];
  const objId =
    input.id || `obj_${input.category}_s${prepared.season}_${existing.length + 1}`;

  const currentValue = computeObjectiveMetricValue(prepared, input.metricKey);
  const newObj: InstitutionalObjective = {
    id: objId,
    season: prepared.season,
    category: input.category,
    title: input.title.trim() || 'Objetivo Institucional',
    description: input.description.trim() || 'Meta definida pelo CEO.',
    metricKey: input.metricKey,
    targetValue: input.targetValue,
    currentValue,
    unit: input.unit,
    lowerIsBetter: Boolean(input.lowerIsBetter),
    status: 'em_andamento',
    setBy: 'ceo',
  };

  const hasId = existing.some((o) => o.id === objId);
  const nextObjectives = hasId
    ? existing.map((o) => (o.id === objId ? newObj : o))
    : [newObj, ...existing];

  return evaluateInstitutionalObjectives({
    ...prepared,
    governance: {
      ...gov,
      objectives: nextObjectives,
    },
  });
}

export function removeInstitutionalObjective(state: GameState, objectiveId: string): GameState {
  const prepared = ensureFinancialGovernanceFields(state);
  const gov = prepared.governance!;
  return {
    ...prepared,
    governance: {
      ...gov,
      objectives: (gov.objectives || []).filter((o) => o.id !== objectiveId),
    },
  };
}

export function requestGovernanceAdjustment(
  state: GameState,
  params: {
    title: string;
    category: GovernanceDecisionCategory;
    note?: string;
    projectId?: string;
    requestedBy?: string;
    financialImpact?: number;
  },
): GameState {
  const prepared = ensureFinancialGovernanceFields(state);
  const gov = prepared.governance!;
  const note = params.note?.trim() || 'CEO solicitou revisão/ajuste antes da decisão final.';

  let nextProjects = gov.projects || [];
  if (params.projectId) {
    nextProjects = nextProjects.map((project) => {
      if (project.id !== params.projectId) return project;
      if (
        (project.status === 'aguardando_aprovacao' || project.status === 'aprovado') &&
        project.chargedCost === 0
      ) {
        const previousNote = project.cfoViabilityNote ? `${project.cfoViabilityNote} | ` : '';
        return {
          ...project,
          status: 'proposto',
          cfoViabilityNote: `${previousNote}[Ajuste CEO]: ${note}`,
        };
      }
      return project;
    });
  }

  const withProjects: GameState = {
    ...prepared,
    governance: {
      ...gov,
      projects: nextProjects,
    },
  };

  return recordDirectCEODecision(withProjects, {
    category: params.category,
    summary: `Ajuste solicitado para "${params.title}"${params.requestedBy ? ` (${params.requestedBy})` : ''}: ${note}`,
    financialImpact: params.financialImpact,
  });
}

export interface CEOSeasonPlanObjectiveInput {
  id?: string;
  category: InstitutionalObjectiveCategory;
  title: string;
  description: string;
  metricKey: InstitutionalObjectiveMetricKey;
  targetValue: number;
  unit: InstitutionalObjective['unit'];
  lowerIsBetter?: boolean;
}

export interface CEOSeasonPlanInput {
  transferBudget: number;
  wageBudget: number;
  minCashReserve: number;
  objectives: CEOSeasonPlanObjectiveInput[];
}

export interface CEOSeasonPlanDefaults {
  transferBudget: number;
  wageBudget: number;
  minCashReserve: number;
  totalBudgetPool: number;
  maxTransferBudget: number;
  minWageBudget: number;
  currentWeeklyPlayerWages: number;
  weeklyRecurringRevenue: number;
  clubBalance: number;
  leagueClubCount: number;
  leagueTier: number;
  leagueName: string;
  objectives: CEOSeasonPlanObjectiveInput[];
}

export function getCEOSeasonPlanDefaults(state: GameState): CEOSeasonPlanDefaults {
  const prepared = ensureFinancialGovernanceFields(state);
  const club = prepared.clubs[prepared.userClubId];
  const projections = computeFinancialProjections(prepared);
  const league = prepared.leagues.find((l) => l.id === club.leagueId);
  const leagueClubCount = Math.max(
    8,
    Object.values(prepared.clubs).filter((c) => c.leagueId === club.leagueId).length,
  );
  const leagueTier = league?.tier ?? 1;
  const leagueName = league?.name || 'Campeonato Nacional';

  const currentWeeklyPlayerWages = projections.weeklyPlayerWages;
  const defaultWageBudget = Math.max(
    club.wageBudget,
    Math.round((currentWeeklyPlayerWages * 1.12) / 5_000) * 5_000,
    50_000,
  );
  const defaultTransferBudget = Math.max(0, Math.round(club.transferBudget / 50_000) * 50_000);
  // Same 35-week pool equivalence used in FinancesView, with extra headroom from healthy cash reserves
  const basePool = defaultTransferBudget + defaultWageBudget * 35;
  const cashHeadroom = Math.max(0, Math.round((club.balance * 0.2) / 50_000) * 50_000);
  const totalBudgetPool = basePool + cashHeadroom;
  const minWageBudget = Math.max(50_000, Math.round((currentWeeklyPlayerWages * 0.85) / 5_000) * 5_000);
  const maxTransferBudget = Math.max(
    defaultTransferBudget,
    Math.round((totalBudgetPool - minWageBudget * 35) / 50_000) * 50_000,
  );
  const minCashReserve =
    prepared.governance?.financialPolicy?.minCashReserve ??
    Math.max(250_000, Math.round((club.balance * 0.15) / 50_000) * 50_000);

  const defaultObjectives = buildDefaultObjectives(prepared, club).map((o) => ({
    id: o.id,
    category: o.category,
    title: o.title,
    description: o.description,
    metricKey: o.metricKey,
    targetValue: o.targetValue,
    unit: o.unit,
    lowerIsBetter: o.lowerIsBetter,
  }));

  return {
    transferBudget: defaultTransferBudget,
    wageBudget: defaultWageBudget,
    minCashReserve,
    totalBudgetPool,
    maxTransferBudget,
    minWageBudget,
    currentWeeklyPlayerWages,
    weeklyRecurringRevenue: projections.weeklyRecurringRevenue,
    clubBalance: club.balance,
    leagueClubCount,
    leagueTier,
    leagueName,
    objectives: defaultObjectives,
  };
}

/**
 * Commits the CEO's pre-season plan (custom goals + transfer/wage budgets + cash guardrail)
 * at the start of a career and at the start of every new season.
 */
export function applyCEOSeasonPlan(
  state: GameState,
  plan: CEOSeasonPlanInput,
): GameState {
  const prepared = ensureFinancialGovernanceFields(state);
  const club = prepared.clubs[prepared.userClubId];
  const gov = prepared.governance!;
  const currentPolicy = gov.financialPolicy!;

  const transferBudget = Math.max(0, Math.round(plan.transferBudget / 10_000) * 10_000);
  const wageBudget = Math.max(50_000, Math.round(plan.wageBudget / 5_000) * 5_000);
  const minCashReserve = Math.max(0, Math.round(plan.minCashReserve / 50_000) * 50_000);

  const nextPolicy: FinancialPolicy = {
    ...currentPolicy,
    transferBudgetLimit: Math.max(transferBudget, Math.round((transferBudget * 1.1) / 50_000) * 50_000, 250_000),
    wageCapLimit: Math.max(wageBudget, Math.round((wageBudget * 1.08) / 5_000) * 5_000, 50_000),
    minCashReserve,
    lastUpdatedSeason: prepared.season,
    lastUpdatedRound: prepared.currentRound,
  };

  const chosenInputs =
    plan.objectives.length > 0
      ? plan.objectives
      : buildDefaultObjectives(prepared, club);

  const seasonObjectives: InstitutionalObjective[] = chosenInputs.map((input, idx) => {
    const currentValue = computeObjectiveMetricValue(prepared, input.metricKey);
    const lowerIsBetter = Boolean(input.lowerIsBetter);
    const obj: InstitutionalObjective = {
      id: input.id || `obj_${input.category}_s${prepared.season}_${idx + 1}`,
      season: prepared.season,
      category: input.category,
      title: input.title.trim() || 'Meta da Temporada',
      description: input.description.trim() || 'Meta oficial definida pelo CEO para a temporada.',
      metricKey: input.metricKey,
      targetValue: input.targetValue,
      currentValue,
      unit: input.unit,
      lowerIsBetter,
      status: 'em_andamento',
      setBy: 'ceo',
    };
    obj.counselorNote = buildCounselorNote(prepared, obj);
    return obj;
  });

  const archivedObjectives = (gov.objectives || []).filter((o) => o.season < prepared.season);
  const headlineTargets = seasonObjectives
    .slice(0, 2)
    .map((o) => o.title)
    .join(' · ');

  const planNews: NewsArticle = {
    id: `news_ceo_plan_s${prepared.season}`,
    season: prepared.season,
    round: prepared.currentRound,
    dayLabel: `T${prepared.season} · Sem. ${prepared.currentRound}`,
    category: 'diretoria',
    outlet: 'Portal Mercado FC',
    headline: `CEO ${prepared.owner.name} define metas e orçamento do ${club.shortName} para a Temporada ${prepared.season}`,
    summary: `Orçamento fixado em ${formatMoney(transferBudget)} para transferências e ${formatMoney(wageBudget)}/sem na folha (reserva mínima de ${formatMoney(minCashReserve)}). Principais metas: ${headlineTargets}.`,
    relatedClubId: club.id,
    read: false,
  };

  const updatedState: GameState = {
    ...prepared,
    clubs: {
      ...prepared.clubs,
      [club.id]: {
        ...club,
        transferBudget,
        wageBudget,
      },
    },
    newsFeed: prependNewsArticles(
      prepared.newsFeed.filter((n) => n.id !== planNews.id),
      [planNews],
    ),
    governance: {
      ...gov,
      financialPolicy: nextPolicy,
      objectives: [...seasonObjectives, ...archivedObjectives.slice(0, 10)],
      seasonPlanCompletedSeason: prepared.season,
    },
  };

  const withDecision = recordDirectCEODecision(updatedState, {
    category: 'budget_definition',
    summary: `Plano da Temporada ${prepared.season} confirmado: Transf. ${formatMoney(transferBudget)} · Folha ${formatMoney(wageBudget)}/sem · ${seasonObjectives.length} metas.`,
  });

  return evaluateInstitutionalObjectives(withDecision, { emitMilestoneNews: false });
}
