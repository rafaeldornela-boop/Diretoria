import {
  ConversationCategory,
  ExecutiveProposal,
  GameState,
  InstitutionalObjective,
  NewsArticle,
  StrategicProject,
  WorkspaceTab,
} from '../types/game';
import {
  buildCanonicalOrgChart,
  getCanonicalSportingDirector,
  migrateGovernanceState,
  ORG_MEMBER_IDS,
} from './governanceEngine';
import {
  computeFinancialProjections,
  ensureFinancialGovernanceFields,
  FinancialProjectionsReport,
  getCFOMemberName,
} from './financialGovernanceEngine';
import { getClubYouthPlayers } from './youthAcademyEngine';
import { getUpcomingHubAgenda } from '../utils/calendarHelper';
import { formatMoney } from '../utils/format';

export type CabinetPriority = 'urgente' | 'importante' | 'informativo';

export interface CEOCabinetExecutiveSnapshot {
  sporting: {
    rank: number;
    leagueName: string;
    points: number;
    recordLabel: string;
    summary: string;
  };
  financial: {
    balance: number;
    weeklyNet: number;
    riskLevel: FinancialProjectionsReport['riskLevel'];
    summary: string;
  };
  institutional: {
    fanApproval: number;
    reputation: number;
    advisorTrust: number;
    summary: string;
  };
  squad: {
    seniorCount: number;
    injuredCount: number;
    avgMorale: number;
    summary: string;
  };
  youth: {
    youthCount: number;
    facilityLevel: number;
    readyForPromotionCount: number;
    summary: string;
  };
  projects: {
    inExecutionCount: number;
    awaitingApprovalCount: number;
    summary: string;
  };
}

export type CEOPendingDecisionKind =
  | 'executive_proposal'
  | 'strategic_project'
  | 'financial_policy_exception'
  | 'market_action'
  | 'dressing_room_escalation';

export interface CEOPendingDecisionItem {
  id: string;
  dedupeKey: string;
  kind: CEOPendingDecisionKind;
  priority: CabinetPriority;
  requesterName: string;
  requesterRole: string;
  title: string;
  justification: string;
  financialImpact: number;
  expectedConsequences: string;
  recommendation: string;
  supportsDirectResolve: boolean;
  supportsAdjustments: boolean;
  proposalId?: string;
  projectId?: string;
  targetTab: WorkspaceTab;
  actionLabel: string;
}

export interface CEOStaffReportItem {
  id: string;
  memberId: string;
  name: string;
  roleLabel: string;
  specialty: 'esportivo' | 'mercado' | 'financeiro' | 'base' | 'institucional';
  stance: 'alinhado' | 'ressalva' | 'divergente';
  autonomyNote: string;
  headline: string;
  reportSummary: string;
  recommendation: string;
  priority: CabinetPriority;
  conversationCategory?: ConversationCategory;
  conversationContactId?: string;
  targetTab?: WorkspaceTab;
}

export interface CEOAgendaEventItem {
  id: string;
  dedupeKey: string;
  priority: CabinetPriority;
  tag: string;
  title: string;
  detail: string;
  targetTab: WorkspaceTab;
}

export interface CEOCabinetData {
  snapshot: CEOCabinetExecutiveSnapshot;
  pendingDecisions: CEOPendingDecisionItem[];
  staffReports: CEOStaffReportItem[];
  projections: FinancialProjectionsReport;
  objectives: InstitutionalObjective[];
  activeProjects: StrategicProject[];
  agendaItems: CEOAgendaEventItem[];
  delegatedAutonomySummary: string[];
  recentCEODecisionsCount: number;
  leadNews: NewsArticle | null;
}

const PRIORITY_WEIGHT: Record<CabinetPriority, number> = {
  urgente: 0,
  importante: 1,
  informativo: 2,
};

function sortByPriority<T extends { priority: CabinetPriority }>(items: T[]): T[] {
  return [...items].sort((a, b) => PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority]);
}

function getLeagueStandingSummary(state: GameState, clubId: string) {
  const club = state.clubs[clubId];
  const league = state.leagues.find((l) => l.id === club.leagueId);
  const table = Object.values(state.standings[club.leagueId] || {}).sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.won !== a.won) return b.won - a.won;
    if (b.goalsFor - b.goalsAgainst !== a.goalsFor - a.goalsAgainst) {
      return b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst);
    }
    return b.goalsFor - a.goalsFor;
  });
  const idx = table.findIndex((s) => s.clubId === clubId);
  const standing = idx >= 0 ? table[idx] : undefined;
  return {
    rank: idx >= 0 ? idx + 1 : 1,
    totalClubs: Math.max(1, table.length),
    leagueName: league?.name || club.leagueId,
    standing,
  };
}

function inferProposalConsequences(p: ExecutiveProposal): string {
  if (p.type === 'transfer_recommendation') {
    return 'Reforço imediato ao elenco principal com impacto na folha e no orçamento de mercado.';
  }
  if (p.type === 'sponsor_deal') {
    return p.sponsorWeeklyBonus
      ? `Eleva receita semanal de patrocínio em +${formatMoney(p.sponsorWeeklyBonus)}/sem.`
      : 'Amplia receitas comerciais e aprovação institucional.';
  }
  if (p.type === 'youth_promotion') {
    return 'Integra jovem formado ao elenco principal sem custo de aquisição no mercado.';
  }
  if (p.type === 'city_event') {
    return 'Fortalece vínculo com torcida e cidade, com reflexo positivo em aprovação.';
  }
  return 'Atende demanda direta do comando técnico para o ciclo atual.';
}

/**
 * Aggregates real GameState, GovernanceState, FinancialProjections, StaffAI, and YouthAcademy
 * into the 5 executive areas of the Gabinete do CEO.
 * Pure, deterministic, deduplicated, and respectful of staff delegated autonomy.
 */
export function buildCEOCabinetData(state: GameState): CEOCabinetData {
  const prepared = ensureFinancialGovernanceFields(migrateGovernanceState(state));
  const club = prepared.clubs[prepared.userClubId];
  const gov = prepared.governance!;
  const projections = computeFinancialProjections(prepared);

  // 1. Executive Snapshot (Area A)
  const { rank, totalClubs, leagueName, standing } = getLeagueStandingSummary(prepared, club.id);
  const seniorSquad = Object.values(prepared.players).filter(
    (p) => p.clubId === club.id && p.squadLevel !== 'youth',
  );
  const injuredCount = seniorSquad.filter((p) => p.fitness < 65).length;
  const avgMorale =
    seniorSquad.length > 0
      ? Math.round(seniorSquad.reduce((s, p) => s + p.morale, 0) / seniorSquad.length)
      : 70;
  const youthPlayers = getClubYouthPlayers(prepared.players, club.id);
  const readyYouthCount = youthPlayers.filter((p) => p.age >= 18 && p.overall >= 62).length;
  const fanApproval = prepared.town.npcs.find((n) => n.id === 'npc_fans')?.approval ?? 70;
  const advisorTrust = prepared.clubPresident?.relationship?.trustLevel ?? 70;
  const allProjects = gov.projects || [];
  const inExecutionProjects = allProjects.filter((p) => p.status === 'em_execucao');
  const awaitingApprovalProjects = allProjects.filter((p) => p.status === 'aguardando_aprovacao');

  const snapshot: CEOCabinetExecutiveSnapshot = {
    sporting: {
      rank,
      leagueName,
      points: standing?.points ?? 0,
      recordLabel: `${standing?.won ?? 0}V ${standing?.drawn ?? 0}E ${standing?.lost ?? 0}D`,
      summary:
        rank <= Math.ceil(totalClubs * 0.25)
          ? 'Campanha na parte superior da tabela.'
          : rank >= Math.ceil(totalClubs * 0.75)
            ? 'Zona de pressão esportiva na tabela.'
            : 'Campanha intermediária com margem de evolução.',
    },
    financial: {
      balance: club.balance,
      weeklyNet: projections.weeklyProjectedNet,
      riskLevel: projections.riskLevel,
      summary:
        projections.riskLevel === 'critico'
          ? 'Alerta crítico de liquidez ou teto salarial.'
          : projections.riskLevel === 'atencao'
            ? 'Fluxo exige atenção às margens e reservas.'
            : 'Caixa e projeções dentro da política vigente.',
    },
    institutional: {
      fanApproval,
      reputation: club.reputation,
      advisorTrust,
      summary:
        fanApproval >= 75
          ? 'Ambiente institucional estável e torcida alinhada.'
          : fanApproval < 50
            ? 'Pressão elevada da arquibancada sobre a gestão.'
            : 'Clima institucional moderado.',
    },
    squad: {
      seniorCount: seniorSquad.length,
      injuredCount,
      avgMorale,
      summary:
        injuredCount >= 3
          ? `${injuredCount} baixas médicas exigem atenção ao desgaste.`
          : avgMorale < 62
            ? 'Moral do grupo abaixo do ideal; exige diálogo do comando.'
            : 'Elenco equilibrado e disponível.',
    },
    youth: {
      youthCount: youthPlayers.length,
      facilityLevel: club.facilities.youth,
      readyForPromotionCount: readyYouthCount,
      summary:
        readyYouthCount > 0
          ? `${readyYouthCount} jovem(ns) em ponto de transição ao profissional.`
          : 'Formação em andamento dentro da rotina da base.',
    },
    projects: {
      inExecutionCount: inExecutionProjects.length,
      awaitingApprovalCount: awaitingApprovalProjects.length,
      summary:
        inExecutionProjects.length > 0
          ? `${inExecutionProjects.length} projeto(s) em execução no clube.`
          : awaitingApprovalProjects.length > 0
            ? `${awaitingApprovalProjects.length} projeto(s) aguardando aval do CEO.`
            : 'Sem obras estratégicas ativas no momento.',
    },
  };

  // 2. Pending Decisions (Area B — ONLY what truly depends on CEO; deduplicated)
  const pendingDecisions: CEOPendingDecisionItem[] = [];
  const seenKeys = new Set<string>();

  const pushDecision = (item: CEOPendingDecisionItem) => {
    if (seenKeys.has(item.dedupeKey)) return;
    seenKeys.add(item.dedupeKey);
    pendingDecisions.push(item);
  };

  // B1. Executive proposals from state.proposals (already enriched by governanceEngine)
  for (const prop of prepared.proposals) {
    const isUrgent =
      prop.cost > club.balance * 0.25 ||
      prop.type === 'transfer_recommendation';
    pushDecision({
      id: `prop_${prop.id}`,
      dedupeKey: `proposal:${prop.id}`,
      kind: 'executive_proposal',
      priority: isUrgent ? 'urgente' : 'importante',
      requesterName: prop.senderName,
      requesterRole: prop.senderRole,
      title: prop.title,
      justification: prop.description,
      financialImpact: prop.cost,
      expectedConsequences: inferProposalConsequences(prop),
      recommendation:
        prop.cost > 0 && club.balance - prop.cost < (gov.financialPolicy?.minCashReserve ?? 0)
          ? 'CFO recomenda cautela: aprovação reduz caixa abaixo da reserva mínima.'
          : `${prop.senderRole} recomenda aprovação para ganho esportivo/institucional.`,
      supportsDirectResolve: true,
      supportsAdjustments: prop.type === 'transfer_recommendation',
      proposalId: prop.id,
      targetTab: 'hometown',
      actionLabel: 'Analisar',
    });
  }

  // B2. Strategic projects awaiting CEO approval
  for (const proj of awaitingApprovalProjects) {
    const isViable = proj.cfoViabilityStatus === 'viavel';
    pushDecision({
      id: `proj_${proj.id}`,
      dedupeKey: `project:${proj.id}`,
      kind: 'strategic_project',
      priority: proj.cfoViabilityStatus === 'inviavel' ? 'importante' : 'urgente',
      requesterName: proj.proposerName,
      requesterRole: proj.proposerRole,
      title: proj.name,
      justification: proj.description,
      financialImpact: proj.estimatedCost,
      expectedConsequences: `${proj.expectedBenefits} (Prazo: ${proj.durationRounds} sem.)`,
      recommendation: `CFO (${proj.cfoViabilityStatus}): ${proj.cfoViabilityNote}`,
      supportsDirectResolve: isViable || proj.cfoViabilityStatus === 'atencao',
      supportsAdjustments: true,
      projectId: proj.id,
      targetTab: 'finances',
      actionLabel: 'Revisar em Finanças',
    });
  }

  // B3. Critical financial policy breaches requiring CEO directive review (deduped)
  for (const alert of projections.cfoAlerts) {
    if (alert.severity !== 'critical') continue;
    pushDecision({
      id: `fin_${alert.id}`,
      dedupeKey: `cfo_alert:${alert.id}`,
      kind: 'financial_policy_exception',
      priority: 'urgente',
      requesterName: getCFOMemberName(prepared),
      requesterRole: 'Diretor Financeiro (CFO)',
      title: alert.title,
      justification: alert.detail,
      financialImpact: 0,
      expectedConsequences: 'Risco de desequilíbrio orçamentário ou bloqueio de operações.',
      recommendation: alert.recommendation,
      supportsDirectResolve: false,
      supportsAdjustments: true,
      targetTab: 'finances',
      actionLabel: 'Ajustar Diretrizes',
    });
  }

  // B4. Incoming market offers (only if CEO authority is required or high value)
  const incomingOffers = (prepared.autonomousMarket?.incomingOffers || []).filter(
    (o) => o.status === 'pendente',
  );
  if (incomingOffers.length > 0) {
    const topOffer = incomingOffers[0];
    const offerFee = topOffer.upfrontFee + topOffer.installmentsTotal;
    const salePolicy = gov.policies.player_sale;
    const requiresCEO =
      salePolicy.mode === 'ceo_direct' ||
      salePolicy.mode === 'approval_required' ||
      (salePolicy.limits.maxFinancialValue !== undefined &&
        offerFee > salePolicy.limits.maxFinancialValue);
    if (requiresCEO) {
      pushDecision({
        id: `offer_${topOffer.id}`,
        dedupeKey: `incoming_offer:${topOffer.id}`,
        kind: 'market_action',
        priority: 'urgente',
        requesterName: getCanonicalSportingDirector(prepared).name,
        requesterRole: 'Diretor de Futebol',
        title: `Proposta de saída: ${topOffer.playerName} (${formatMoney(offerFee)})`,
        justification: `${topOffer.buyingClubName} formalizou oferta oficial pelo atleta.`,
        financialImpact: -offerFee, // negative = cash inflow
        expectedConsequences: 'Impacta receita imediata e composição do elenco principal.',
        recommendation:
          offerFee >= 2_000_000
            ? 'Diretoria sugere avaliar impacto esportivo antes de liberar.'
            : 'Operação dentro do valor de mercado observado.',
        supportsDirectResolve: false,
        supportsAdjustments: true,
        targetTab: 'transfers',
        actionLabel: 'Decidir no Mercado',
      });
    }
  }

  // B5. High-urgency dressing room / agent escalations only
  const highUrgencySituations = (prepared.behaviorSystem?.pendingSituations || []).filter(
    (s) => !s.resolved && s.urgency === 'alta',
  );
  if (highUrgencySituations.length > 0) {
    const topSit = highUrgencySituations[0];
    pushDecision({
      id: `sit_${topSit.id}`,
      dedupeKey: `situation:${topSit.id}`,
      kind: 'dressing_room_escalation',
      priority: 'importante',
      requesterName: topSit.entityName,
      requesterRole: topSit.entitySubtitle,
      title: topSit.headline,
      justification: 'Situação de vestiário com impacto direto no clima do elenco.',
      financialImpact: 0,
      expectedConsequences: 'Intervenção executiva ou alinhamento evita desgaste prolongado.',
      recommendation: 'Treinador sugere conversa institucional para estabilizar o ambiente.',
      supportsDirectResolve: false,
      supportsAdjustments: false,
      targetTab: 'conversations',
      actionLabel: 'Abrir Diálogo',
    });
  }

  // 3. Staff Executive Reports (Area C — preserves personality, competence & disagreements)
  const orgChart = buildCanonicalOrgChart(prepared);
  const coach = prepared.owner.coach;
  const director = getCanonicalSportingDirector(prepared);
  const cfoMember = orgChart.find((m) => m.id === ORG_MEMBER_IDS.cfo);
  const youthDirMember = orgChart.find((m) => m.id === ORG_MEMBER_IDS.youthDirector);

  const coachConv = prepared.staffAI?.conversations?.['coach'];
  const latestCoachMsg = coachConv?.recentTranscript?.slice().reverse().find((m) => m.sender === 'staff');
  const coachStance: CEOStaffReportItem['stance'] =
    latestCoachMsg?.stance ||
    (avgMorale < 60 || rank > Math.ceil(totalClubs * 0.65) ? 'ressalva' : 'alinhado');

  const directorConv = prepared.staffAI?.conversations?.['staff_director'];
  const latestDirectorMsg = directorConv?.recentTranscript
    ?.slice()
    .reverse()
    .find((m) => m.sender === 'staff');
  const transferPolicy = gov.policies.player_signing;
  const directorStance: CEOStaffReportItem['stance'] =
    latestDirectorMsg?.stance ||
    (seniorSquad.length < 20 && club.transferBudget < 500_000 ? 'divergente' : 'alinhado');

  const cfoStance: CEOStaffReportItem['stance'] =
    projections.riskLevel === 'critico'
      ? 'divergente'
      : projections.riskLevel === 'atencao'
        ? 'ressalva'
        : 'alinhado';

  const youthStance: CEOStaffReportItem['stance'] =
    readyYouthCount >= 2 && club.facilities.youth <= 2 ? 'ressalva' : 'alinhado';

  const advisorArchetype = prepared.clubPresident?.identity?.archetype || 'construtor_projeto';
  const advisorStance: CEOStaffReportItem['stance'] =
    advisorTrust < 45
      ? 'divergente'
      : advisorArchetype === 'austeridade_estrategica' && projections.weeklyProjectedNet < 0
        ? 'ressalva'
        : 'alinhado';

  const staffReports: CEOStaffReportItem[] = [
    {
      id: 'rep_coach',
      memberId: ORG_MEMBER_IDS.headCoach,
      name: coach.name,
      roleLabel: `Treinador Principal · ${coach.style}`,
      specialty: 'esportivo',
      stance: coachStance,
      autonomyNote: prepared.owner.delegateLineupToCoach
        ? 'Autonomia esportiva ativa (escalação e tática)'
        : 'Comando tático compartilhado com diretoria',
      headline:
        injuredCount > 0
          ? `${rank}º lugar · ${injuredCount} baixa(s) no departamento médico`
          : `${rank}º lugar · Elenco com moral média ${avgMorale}/100`,
      reportSummary:
        latestCoachMsg?.text.slice(0, 180) ||
        `Esquema ${club.tactics.formation} (${club.tactics.mentality}). Grupo com ${seniorSquad.length} atletas disponíveis para a semana ${prepared.currentRound}.`,
      recommendation:
        injuredCount >= 3
          ? 'Ajustar carga física e avaliar rotação para preservar titulares.'
          : rank <= 4
            ? 'Manter base tática e foco na consistência competitiva.'
            : 'Reforçar competitividade nos setores com menor rendimento.',
      priority: coachStance === 'ressalva' || injuredCount >= 3 ? 'importante' : 'informativo',
      conversationCategory: 'coach',
      conversationContactId: 'coach',
      targetTab: 'tactics',
    },
    {
      id: 'rep_director',
      memberId: ORG_MEMBER_IDS.sportingDirector,
      name: director.name,
      roleLabel: 'Diretor de Futebol',
      specialty: 'mercado',
      stance: directorStance,
      autonomyNote:
        transferPolicy.mode === 'delegated_autonomous'
          ? `Delegado até ${formatMoney(transferPolicy.limits.maxFinancialValue || 0)}`
          : 'Exige aval executivo nas operações',
      headline: `Verba ${formatMoney(club.transferBudget)} · ${prepared.scouts.filter((s) => s.hired).length} olheiro(s) ativo(s)`,
      reportSummary:
        latestDirectorMsg?.text.slice(0, 180) ||
        `Elenco com ${seniorSquad.length} atletas. ${incomingOffers.length > 0 ? `${incomingOffers.length} proposta(s) recebida(s) em análise.` : 'Monitoramento contínuo de oportunidades na janela.'}`,
      recommendation:
        seniorSquad.length < 21
          ? 'Ampliar profundidade do elenco via mercado ou promoção da base.'
          : 'Operar com seletividade dentro do orçamento de transferências.',
      priority: incomingOffers.length > 0 ? 'importante' : 'informativo',
      conversationCategory: 'staff',
      conversationContactId: 'staff_director',
      targetTab: 'transfers',
    },
    {
      id: 'rep_cfo',
      memberId: ORG_MEMBER_IDS.cfo,
      name: cfoMember?.name || getCFOMemberName(prepared),
      roleLabel: 'Diretor Financeiro (CFO)',
      specialty: 'financeiro',
      stance: cfoStance,
      autonomyNote: `Administra fluxo e manutenção dentro das diretrizes do CEO`,
      headline: `Caixa ${formatMoney(club.balance)} · Fluxo ${projections.weeklyProjectedNet >= 0 ? '+' : ''}${formatMoney(projections.weeklyProjectedNet)}/sem`,
      reportSummary:
        projections.cfoAlerts[0]?.detail ||
        `Projeção de fim de temporada em ${formatMoney(projections.projectedSeasonEndBalance)}, respeitando reserva mínima de ${formatMoney(gov.financialPolicy?.minCashReserve ?? 0)}.`,
      recommendation:
        projections.cfoAlerts[0]?.recommendation ||
        'Manter disciplina na folha salarial e aprovar projetos apenas com reserva preservada.',
      priority:
        projections.riskLevel === 'critico'
          ? 'urgente'
          : projections.riskLevel === 'atencao'
            ? 'importante'
            : 'informativo',
      targetTab: 'finances',
    },
    {
      id: 'rep_youth',
      memberId: ORG_MEMBER_IDS.youthDirector,
      name: youthDirMember?.name || 'Diretor da Base',
      roleLabel: 'Diretor das Categorias de Base',
      specialty: 'base',
      stance: youthStance,
      autonomyNote: 'Gerencia treinos, categorias e rotina de formação',
      headline: `${youthPlayers.length} jovens · Academia Nível ${club.facilities.youth}/5`,
      reportSummary:
        readyYouthCount > 0
          ? `${readyYouthCount} atleta(s) com maturidade para transição ou contrato profissional.`
          : 'Categorias em evolução regular sob supervisão técnica da base.',
      recommendation:
        club.facilities.youth < 3
          ? 'Avaliar projeto estratégico de expansão estrutural quando o caixa permitir.'
          : 'Priorizar minutos em campo e transição gradual dos destaques do Sub-20.',
      priority: readyYouthCount >= 2 ? 'importante' : 'informativo',
      targetTab: 'youth',
    },
    {
      id: 'rep_advisor',
      memberId: ORG_MEMBER_IDS.boardAdvisor,
      name: prepared.clubPresident?.identity?.name || 'Conselheiro Institucional',
      roleLabel: prepared.clubPresident?.identity?.institutionalRole || 'Conselheiro Institucional',
      specialty: 'institucional',
      stance: advisorStance,
      autonomyNote: 'Papel estritamente consultivo (sem veto executivo)',
      headline: `Confiança ${advisorTrust}/100 · Torcida ${fanApproval}%`,
      reportSummary:
        prepared.clubPresident?.recentTranscript?.slice().reverse().find((m) => m.sender === 'president')
          ?.text.slice(0, 180) ||
        `Acompanha o cumprimento das metas da Temporada ${prepared.season} e a estabilidade institucional do ${club.shortName}.`,
      recommendation:
        advisorArchetype === 'austeridade_estrategica' && projections.weeklyProjectedNet < 0
          ? 'Recomenda contenção de despesas para proteger o balanço anual.'
          : 'Sugere manter coerência entre ambição esportiva e planejamento financeiro.',
      priority: advisorTrust < 45 ? 'importante' : 'informativo',
      conversationCategory: 'president',
      conversationContactId: 'club_president',
    },
  ];

  // 4. Executive Agenda & Relevant Events (Area E — filtered & prioritized, no noise)
  const agendaItems: CEOAgendaEventItem[] = [];
  const agendaDedupe = new Set<string>();
  const pushAgenda = (item: CEOAgendaEventItem) => {
    if (agendaDedupe.has(item.dedupeKey)) return;
    agendaDedupe.add(item.dedupeKey);
    agendaItems.push(item);
  };

  // E1. Next match & calendar milestones
  const upcoming = getUpcomingHubAgenda(prepared, 4);
  for (const wk of upcoming) {
    if (wk.status === 'current' && wk.userFixture && wk.opponent) {
      pushAgenda({
        id: `fx_cur_${wk.round}`,
        dedupeKey: `fixture:${wk.userFixture.id}`,
        priority: wk.userFixture.isKnockout ? 'urgente' : 'importante',
        tag: `Semana ${wk.round}`,
        title: `${wk.isUserHome ? 'vs' : '@'} ${wk.opponent.name}`,
        detail: `${wk.userFixture.competitionName || leagueName}${wk.userFixture.isKnockout ? ' · Mata-mata' : ''}`,
        targetTab: 'calendar',
      });
    } else if (wk.milestones.length > 0) {
      pushAgenda({
        id: `mile_${wk.round}`,
        dedupeKey: `milestone:${wk.round}:${wk.milestones[0].title}`,
        priority: 'importante',
        tag: `Semana ${wk.round}`,
        title: wk.milestones[0].title,
        detail: 'Marco importante do calendário institucional.',
        targetTab: 'calendar',
      });
    }
  }

  // E2. Projects close to completion (within 1-2 rounds)
  for (const proj of inExecutionProjects) {
    const isNearCompletion =
      proj.expectedCompletionSeason === prepared.season &&
      (proj.expectedCompletionRound ?? 99) - prepared.currentRound <= 2;
    if (isNearCompletion) {
      pushAgenda({
        id: `proj_due_${proj.id}`,
        dedupeKey: `project_due:${proj.id}`,
        priority: 'informativo',
        tag: `Conclusão S${proj.expectedCompletionRound}`,
        title: `Entrega próxima: ${proj.name}`,
        detail: proj.expectedBenefits,
        targetTab: 'finances',
      });
    }
  }

  // E3. Key players with expiring contracts (<= 1 year)
  const expiringKeyPlayers = seniorSquad.filter(
    (p) => p.contractYears <= 1 && p.overall >= 72,
  );
  if (expiringKeyPlayers.length > 0) {
    pushAgenda({
      id: `exp_contracts`,
      dedupeKey: `expiring_contracts:${expiringKeyPlayers.length}`,
      priority: 'importante',
      tag: 'Contratos',
      title: `${expiringKeyPlayers.length} titular(es)/chave no último ano de contrato`,
      detail: expiringKeyPlayers
        .slice(0, 3)
        .map((p) => p.name)
        .join(', '),
      targetTab: 'squad',
    });
  }

  // E4. Pending press repercussions or top unread breaking news
  const pendingPress = (prepared.pressAI?.pendingRepercussions || []).find(
    (p) => p.status === 'pendente',
  );
  if (pendingPress) {
    pushAgenda({
      id: `press_rep_${pendingPress.id}`,
      dedupeKey: `press_rep:${pendingPress.id}`,
      priority: 'importante',
      tag: 'Imprensa',
      title: pendingPress.headline,
      detail: 'Repercussão na imprensa aguarda acompanhamento.',
      targetTab: 'news',
    });
  } else {
    const breakingNews = (prepared.newsFeed || []).find((n) => !n.read && n.isBreaking);
    if (breakingNews) {
      pushAgenda({
        id: `news_brk_${breakingNews.id}`,
        dedupeKey: `news:${breakingNews.id}`,
        priority: 'informativo',
        tag: breakingNews.outlet,
        title: breakingNews.headline,
        detail: breakingNews.dayLabel,
        targetTab: 'news',
      });
    }
  }

  const delegatedAutonomySummary: string[] = [
    `Treinador (${coach.name}): ${prepared.owner.delegateLineupToCoach ? 'escalação, tática e substituições delegadas' : 'comando tático compartilhado'}.`,
    `Diretor de Futebol (${director.name}): ${transferPolicy.mode === 'delegated_autonomous' ? `negociações até ${formatMoney(transferPolicy.limits.maxFinancialValue || 0)} dentro da política` : 'submete contratações ao aval do CEO'}.`,
    `CFO (${getCFOMemberName(prepared)}): fluxo semanal e manutenção rotineira dentro das diretrizes.`,
    `Diretor da Base: treinos, categorias e desenvolvimento cotidiano sem exigir aprovação do CEO.`,
  ];

  return {
    snapshot,
    pendingDecisions: sortByPriority(pendingDecisions),
    staffReports: sortByPriority(staffReports),
    projections,
    objectives: gov.objectives || [],
    activeProjects: allProjects.filter((p) => p.status !== 'cancelado'),
    agendaItems: sortByPriority(agendaItems),
    delegatedAutonomySummary,
    recentCEODecisionsCount: gov.recentCEODecisions.length,
    leadNews: (prepared.newsFeed || [])[0] || null,
  };
}
