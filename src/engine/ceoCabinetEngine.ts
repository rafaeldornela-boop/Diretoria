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
import { COACH_CONTACT_ID } from './presidentConversationEngine';
import {
  evaluatePlayerMedicalIntelligence,
  type AdvisoryRecommendation,
  type AssessmentConfidence,
  type MedicalAssessmentDivergence,
  type PerceivedConditionBand,
  type PerceivedRiskLevel,
} from './medicalIntelligenceEngine';
import { formatMoney } from '../utils/format';

export type CabinetPriority = 'urgente' | 'importante' | 'informativo';

export type CEOMedicalConcernType =
  | 'lesao_confirmada'
  | 'risco_muscular'
  | 'risco_articular_ligamentar'
  | 'risco_impacto'
  | 'recorrencia'
  | 'desgaste'
  | 'divergencia';

export interface CEOMedicalAttentionItem {
  playerId: string;
  playerName: string;
  position: string;
  concernType: CEOMedicalConcernType;
  concernLabel: string;
  isConfirmedFact: boolean;
  estimatedReturnLabel: string | null;
  medicalConditionBand: PerceivedConditionBand;
  medicalRiskLevel: PerceivedRiskLevel;
  medicalConfidence: AssessmentConfidence;
  medicalRecommendation: AdvisoryRecommendation;
  coachConditionBand: PerceivedConditionBand;
  coachRiskLevel: PerceivedRiskLevel;
  coachConfidence: AssessmentConfidence;
  coachRecommendation: AdvisoryRecommendation;
  hasDivergence: boolean;
  divergenceLevel: MedicalAssessmentDivergence['level'];
  divergenceSummary: string;
  advisoryOnly: true;
}

export interface CEOMedicalOverview {
  confirmedInjuriesCount: number;
  attentionPlayersCount: number;
  divergencesCount: number;
  attentionPlayers: CEOMedicalAttentionItem[];
  summary: string;
  advisoryOnly: true;
}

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
    lowFitnessCount: number;
    avgMorale: number;
    medicalOverview: CEOMedicalOverview;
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
  requesterId?: string;
  requesterName: string;
  requesterRole: string;
  requesterPortraitRole?: 'coach' | 'staff' | 'player' | 'owner';
  title: string;
  justification: string;
  financialImpact: number;
  expectedConsequences: string;
  recommendation: string;
  supportsDirectResolve: boolean;
  supportsAdjustments: boolean;
  proposalId?: string;
  projectId?: string;
  incomingOfferId?: string;
  loanPlayerId?: string;
  pitchId?: string;
  deadlineRound?: number;
  isDeadlineExpiring?: boolean;
  targetTab: WorkspaceTab;
  actionLabel: string;
  conversationCategory?: ConversationCategory;
  conversationContactId?: string;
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
  secondaryNews: NewsArticle[];
  backstageAlert: { isPending: boolean; label: string; summary: string } | null;
}

const PRIORITY_WEIGHT: Record<CabinetPriority, number> = {
  urgente: 0,
  importante: 1,
  informativo: 2,
};

function sortByPriority<T extends { priority: CabinetPriority }>(items: T[]): T[] {
  return [...items].sort((a, b) => PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority]);
}

function isLastWeekToChoose(
  currentRound: number,
  deadlineRound?: number,
  currentSeason?: number,
  deadlineSeason?: number,
): boolean {
  if (deadlineRound === undefined) return false;
  if (deadlineSeason !== undefined && currentSeason !== undefined) {
    if (currentSeason > deadlineSeason) return true;
    if (currentSeason < deadlineSeason) return false;
  }
  return deadlineRound - currentRound <= 0;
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
  const lowFitnessCount = seniorSquad.filter((p) => p.fitness < 65).length;

  // Read-only qualitative medical & coach intelligence for the senior squad
  const recentMinutesByPlayer: Record<string, number> = {};
  const lastFixture =
    prepared.lastMatchResult &&
    (prepared.lastMatchResult.homeClubId === club.id ||
      prepared.lastMatchResult.awayClubId === club.id)
      ? prepared.lastMatchResult
      : [...prepared.fixtures]
          .filter(
            (f) =>
              f.played && (f.homeClubId === club.id || f.awayClubId === club.id),
          )
          .sort((a, b) => b.round - a.round)[0] || null;
  if (
    lastFixture?.played &&
    lastFixture.report?.players &&
    lastFixture.report.season === prepared.season &&
    lastFixture.report.round >= prepared.currentRound - 1
  ) {
    for (const [pid, perf] of Object.entries(lastFixture.report.players)) {
      if (perf && typeof perf.minutes === 'number' && Number.isFinite(perf.minutes)) {
        recentMinutesByPlayer[pid] = perf.minutes;
      }
    }
  }

  const staffList = prepared.owner?.staff || [];
  const fitnessCoach =
    staffList.find(
      (e) => e.role === 'Preparador Físico' || e.id === 'staff_fitness',
    ) || null;
  const doctor =
    staffList.find(
      (e) => e.role === 'Médico do Clube' || e.id === 'staff_doctor',
    ) || null;
  const physio =
    staffList.find(
      (e) => e.role === 'Fisioterapeuta' || e.id === 'staff_physio',
    ) || null;
  const trainingLevel = club.facilities?.training ?? 2;
  const healthParkLevel = prepared.town?.projects?.healthPark ?? 0;
  const headCoach = prepared.owner?.coach ?? null;
  const starterIdSet = new Set(club.tactics?.starterIds || []);

  const riskOrd: Record<PerceivedRiskLevel, number> = {
    confirmado: 4,
    alto: 3,
    elevado: 2,
    moderado: 1,
    baixo: 0,
  };
  const divOrd: Record<MedicalAssessmentDivergence['level'], number> = {
    significativa: 3,
    moderada: 2,
    leve: 1,
    alinhada: 0,
  };

  const medicalItems: Array<{ item: CEOMedicalAttentionItem; sortWeight: number }> = [];
  let confirmedInjuriesCount = 0;
  let divergencesCount = 0;

  for (const p of seniorSquad) {
    const report = evaluatePlayerMedicalIntelligence({
      player: p,
      season: prepared.season,
      round: prepared.currentRound,
      clubId: club.id,
      trainingLevel,
      healthParkLevel,
      fitnessCoach,
      doctor,
      physio,
      coach: headCoach,
      recentMatchMinutes: recentMinutesByPlayer[p.id] ?? 0,
      worldSeed: prepared.worldSeed,
    });
    const med = report.medicalAssessment;
    const coachEval = report.coachAssessment;
    const fact = med.confirmedInjury;

    if (fact) confirmedInjuriesCount += 1;
    if (report.divergence.hasDivergence && !fact) divergencesCount += 1;

    const needsAttention =
      Boolean(fact) ||
      med.riskLevel === 'alto' ||
      med.riskLevel === 'elevado' ||
      coachEval.riskLevel === 'alto' ||
      coachEval.riskLevel === 'elevado' ||
      (med.riskLevel === 'moderado' && med.suspectedSignals.length > 0) ||
      (report.divergence.hasDivergence &&
        (report.divergence.level === 'moderada' ||
          report.divergence.level === 'significativa'));

    if (!needsAttention) continue;

    let concernType: CEOMedicalConcernType = 'desgaste';
    let concernLabel = 'Sinais de desgaste físico';

    if (fact) {
      concernType = 'lesao_confirmada';
      concernLabel = `Lesão confirmada: ${fact.label}${fact.unavailableForMatch ? ' (indisponível)' : ' (desconforto)'}`;
    } else if (
      report.divergence.hasDivergence &&
      (report.divergence.level === 'significativa' ||
        report.divergence.level === 'moderada') &&
      med.riskLevel !== 'alto' &&
      med.riskLevel !== 'elevado'
    ) {
      concernType = 'divergencia';
      concernLabel = report.divergence.summary;
    } else {
      const recSig = med.suspectedSignals.find((s) => s.kind === 'recurrence_watch');
      const famSig = med.suspectedSignals.find((s) => s.kind === 'family_vulnerability');
      if (recSig) {
        concernType = 'recorrencia';
        concernLabel = recSig.label;
      } else if (famSig?.family === 'muscular') {
        concernType = 'risco_muscular';
        concernLabel = famSig.label;
      } else if (famSig?.family === 'ligament_joint') {
        concernType = 'risco_articular_ligamentar';
        concernLabel = famSig.label;
      } else if (famSig?.family === 'contusion') {
        concernType = 'risco_impacto';
        concernLabel = famSig.label;
      } else if (med.suspectedSignals[0]) {
        concernType = 'desgaste';
        concernLabel = med.suspectedSignals[0].label;
      } else if (coachEval.suspectedSignals[0]) {
        concernType = 'desgaste';
        concernLabel = coachEval.suspectedSignals[0].label;
      }
    }

    const sortWeight =
      (fact?.unavailableForMatch ? 1000 : fact ? 850 : 0) +
      Math.max(riskOrd[med.riskLevel], riskOrd[coachEval.riskLevel]) * 100 +
      divOrd[report.divergence.level] * 35 +
      (starterIdSet.has(p.id) ? 20 : 0);

    medicalItems.push({
      sortWeight,
      item: {
        playerId: p.id,
        playerName: p.name,
        position: p.position,
        concernType,
        concernLabel,
        isConfirmedFact: Boolean(fact),
        estimatedReturnLabel: fact?.estimatedReturn?.label ?? null,
        medicalConditionBand: med.conditionBand,
        medicalRiskLevel: med.riskLevel,
        medicalConfidence: med.confidence,
        medicalRecommendation: med.recommendation,
        coachConditionBand: coachEval.conditionBand,
        coachRiskLevel: coachEval.riskLevel,
        coachConfidence: coachEval.confidence,
        coachRecommendation: coachEval.recommendation,
        hasDivergence: report.divergence.hasDivergence,
        divergenceLevel: report.divergence.level,
        divergenceSummary: report.divergence.summary,
        advisoryOnly: true,
      },
    });
  }

  medicalItems.sort(
    (a, b) => b.sortWeight - a.sortWeight || a.item.playerName.localeCompare(b.item.playerName),
  );
  const attentionPlayers = medicalItems.slice(0, 6).map((x) => x.item);
  const hasHighOrElevatedRisk = medicalItems.some(
    (x) =>
      !x.item.isConfirmedFact &&
      (x.item.medicalRiskLevel === 'alto' || x.item.medicalRiskLevel === 'elevado'),
  );
  const hasSignificantDivergence = medicalItems.some(
    (x) => x.item.hasDivergence && x.item.divergenceLevel === 'significativa',
  );

  const medicalOverviewParts: string[] = [];
  if (confirmedInjuriesCount > 0) {
    medicalOverviewParts.push(`${confirmedInjuriesCount} lesão(ões) confirmada(s)`);
  }
  if (attentionPlayers.length > confirmedInjuriesCount) {
    medicalOverviewParts.push(
      `${attentionPlayers.length - confirmedInjuriesCount} alerta(s) estimado(s) de desgaste ou risco`,
    );
  }
  if (divergencesCount > 0) {
    medicalOverviewParts.push(`${divergencesCount} divergência(s) entre treinador e avaliação médica`);
  }
  const medicalOverview: CEOMedicalOverview = {
    confirmedInjuriesCount,
    attentionPlayersCount: medicalItems.length,
    divergencesCount,
    attentionPlayers,
    summary:
      medicalOverviewParts.length > 0
        ? `${medicalOverviewParts.join('; ')}.`
        : 'Nenhum alerta físico ou lesão profissional registrada no momento.',
    advisoryOnly: true,
  };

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
      lowFitnessCount,
      avgMorale,
      medicalOverview,
      summary:
        confirmedInjuriesCount > 0 && lowFitnessCount >= 3
          ? `${confirmedInjuriesCount} lesão(ões) confirmada(s) e ${lowFitnessCount} atleta(s) com desgaste físico elevado exigem atenção.`
          : confirmedInjuriesCount > 0
            ? `${confirmedInjuriesCount} lesão(ões) confirmada(s) e ${medicalItems.length} caso(s) de desgaste físico ou monitoramento.`
            : lowFitnessCount >= 3
              ? `${lowFitnessCount} atletas com desgaste físico elevado exigem atenção consultiva.`
              : attentionPlayers.length > 0
                ? `${attentionPlayers.length} atleta(s) em monitoramento por sinais estimados de desgaste físico${divergencesCount > 0 ? ` (${divergencesCount} divergência(s) de leitura)` : ''}.`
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
    const isDeadlineExpiring = isLastWeekToChoose(prepared.currentRound, prop.expiresRound);
    const isUrgent = isDeadlineExpiring;
    const roleLower = prop.senderRole.toLowerCase();
    const isCoachProp =
      roleLower.includes('treinador') ||
      roleLower.includes('técnic') ||
      prop.senderName === prepared.owner.coach.name;
    const isDirectorProp =
      roleLower.includes('diretor de futebol') || prop.npcId === 'npc_director';
    const isYouthProp = roleLower.includes('base');
    const isCfoProp = roleLower.includes('financeir') || roleLower.includes('cfo');

    const requesterId = isCoachProp
      ? COACH_CONTACT_ID
      : isDirectorProp
        ? 'staff_director'
        : isYouthProp
          ? 'staff_youth_director'
          : isCfoProp
            ? 'staff_cfo'
            : prop.npcId || prop.id;
    const requesterPortraitRole: 'coach' | 'staff' = isCoachProp ? 'coach' : 'staff';

    pushDecision({
      id: `prop_${prop.id}`,
      dedupeKey: `proposal:${prop.id}`,
      kind: 'executive_proposal',
      priority: isUrgent ? 'urgente' : 'importante',
      requesterId,
      requesterName: prop.senderName,
      requesterRole: prop.senderRole,
      requesterPortraitRole,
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
      deadlineRound: prop.expiresRound,
      isDeadlineExpiring,
      targetTab: 'board_staff',
      actionLabel: 'Analisar',
    });
  }

  // B2. Strategic projects awaiting CEO approval
  for (const proj of awaitingApprovalProjects) {
    const isViable = proj.cfoViabilityStatus === 'viavel';
    const roleLower = proj.proposerRole.toLowerCase();
    const isCoachProj =
      roleLower.includes('treinador') ||
      roleLower.includes('técnic') ||
      proj.proposerName === prepared.owner.coach.name;
    const isDirectorProj = roleLower.includes('futebol');
    const isYouthProj = roleLower.includes('base') || proj.area === 'base';

    const requesterId = isCoachProj
      ? COACH_CONTACT_ID
      : isDirectorProj
        ? 'staff_director'
        : isYouthProj
          ? 'staff_youth_director'
          : 'staff_cfo';
    const requesterPortraitRole: 'coach' | 'staff' = isCoachProj ? 'coach' : 'staff';

    pushDecision({
      id: `proj_${proj.id}`,
      dedupeKey: `project:${proj.id}`,
      kind: 'strategic_project',
      priority: 'importante',
      requesterId,
      requesterName: proj.proposerName,
      requesterRole: proj.proposerRole,
      requesterPortraitRole,
      title: proj.name,
      justification: proj.description,
      financialImpact: proj.estimatedCost,
      expectedConsequences: `${proj.expectedBenefits} (Prazo: ${proj.durationRounds} sem.)`,
      recommendation: `CFO (${proj.cfoViabilityStatus}): ${proj.cfoViabilityNote}`,
      supportsDirectResolve: isViable || proj.cfoViabilityStatus === 'atencao',
      supportsAdjustments: true,
      projectId: proj.id,
      targetTab: 'infrastructure',
      actionLabel: 'Revisar em Infraestrutura',
    });
  }

  // B3. Critical financial policy breaches requiring CEO directive review (deduped)
  for (const alert of projections.cfoAlerts) {
    if (alert.severity !== 'critical') continue;
    pushDecision({
      id: `fin_${alert.id}`,
      dedupeKey: `cfo_alert:${alert.id}`,
      kind: 'financial_policy_exception',
      priority: 'importante',
      requesterId: 'staff_cfo',
      requesterName: getCFOMemberName(prepared),
      requesterRole: 'Diretor Financeiro (CFO)',
      requesterPortraitRole: 'staff',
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

  // B4. Market decisions that genuinely require CEO authority (all pending/counter offers, open negotiations, loan buy options, pitches)
  const directorName = getCanonicalSportingDirector(prepared).name;
  const salePolicy = gov.policies.player_sale;
  const signingPolicy = gov.policies.player_signing;

  const incomingOffers = (prepared.autonomousMarket?.incomingOffers || []).filter(
    (o) => o.status === 'pendente' || o.status === 'contraproposta',
  );
  for (const offer of incomingOffers) {
    const offerFee = offer.upfrontFee + offer.installmentsTotal;
    const requiresCEO =
      salePolicy.mode === 'ceo_direct' ||
      salePolicy.mode === 'approval_required' ||
      (salePolicy.limits.maxFinancialValue !== undefined &&
        offerFee > salePolicy.limits.maxFinancialValue);
    if (!requiresCEO) continue;

    const isDeadlineExpiring = isLastWeekToChoose(prepared.currentRound, offer.expiresRound);

    pushDecision({
      id: `offer_${offer.id}`,
      dedupeKey: `market_player:${offer.playerId}:offer_${offer.id}`,
      kind: 'market_action',
      priority: isDeadlineExpiring ? 'urgente' : 'importante',
      requesterId: 'staff_director',
      requesterName: directorName,
      requesterRole: 'Diretor de Futebol',
      requesterPortraitRole: 'staff',
      title:
        offer.status === 'contraproposta'
          ? `Contraproposta de saída: ${offer.playerName} (${formatMoney(offerFee)})`
          : `Proposta de saída: ${offer.playerName} (${formatMoney(offerFee)})`,
      justification: `${offer.buyingClubName} aguarda resposta oficial (${offer.kind === 'emprestimo' ? 'empréstimo' : 'venda'}).`,
      financialImpact: -offerFee, // negative = cash inflow
      expectedConsequences: 'Impacta receita imediata e composição do elenco principal.',
      recommendation:
        offerFee >= 2_000_000
          ? 'Diretoria sugere avaliar impacto esportivo antes de liberar.'
          : 'Operação dentro do valor de mercado observado.',
      supportsDirectResolve: true,
      supportsAdjustments: true,
      incomingOfferId: offer.id,
      deadlineRound: offer.expiresRound,
      isDeadlineExpiring,
      targetTab: 'transfers',
      actionLabel: 'Decidir no Mercado',
    });
  }

  // B4b. Active negotiation sessions awaiting club decision / counter-offer that exceed delegated policy
  const openSessions = Object.values(prepared.negotiations?.sessions || {}).filter(
    (s) => s.stage === 'clube' || s.stage === 'pessoal',
  );
  for (const session of openSessions) {
    const targetPlayer = prepared.players[session.playerId];
    if (!targetPlayer) continue;
    const estFee =
      session.clubCounterOffer?.upfrontFee ??
      session.lastClubOffer?.upfrontFee ??
      targetPlayer.marketValue;
    const estWage =
      session.personalCounterOffer?.weeklyWage ??
      session.lastPersonalOffer?.weeklyWage ??
      targetPlayer.wage;
    const estYears =
      session.personalCounterOffer?.contractYears ??
      session.lastPersonalOffer?.contractYears ??
      3;

    const requiresCEO =
      signingPolicy.mode === 'ceo_direct' ||
      signingPolicy.mode === 'approval_required' ||
      (signingPolicy.limits.maxFinancialValue !== undefined &&
        estFee > signingPolicy.limits.maxFinancialValue) ||
      (signingPolicy.limits.maxWeeklyWage !== undefined &&
        estWage > signingPolicy.limits.maxWeeklyWage) ||
      (signingPolicy.limits.maxContractYears !== undefined &&
        estYears > signingPolicy.limits.maxContractYears);

    if (!requiresCEO) continue;

    const hasCounter =
      (session.stage === 'clube' && Boolean(session.clubCounterOffer)) ||
      (session.stage === 'pessoal' && Boolean(session.personalCounterOffer));

    pushDecision({
      id: `neg_${session.id}`,
      dedupeKey: `negotiation_player:${session.playerId}`,
      kind: 'market_action',
      priority: 'importante',
      requesterId: 'staff_director',
      requesterName: directorName,
      requesterRole: 'Diretor de Futebol',
      requesterPortraitRole: 'staff',
      title: `Negociação em curso: ${targetPlayer.name} (${formatMoney(estFee)})`,
      justification:
        session.stage === 'pessoal'
          ? 'Acordo entre clubes concluído; termos salariais/contratuais aguardam definição.'
          : hasCounter
            ? 'Contraproposta recebida aguardando resposta executiva.'
            : 'Tratativa de contratação acima da alçada delegada.',
      financialImpact: estFee,
      expectedConsequences: `Impacto salarial estimado de ${formatMoney(estWage)}/sem por ${estYears} ano(s).`,
      recommendation:
        club.balance - estFee < (gov.financialPolicy?.minCashReserve ?? 0)
          ? 'CFO alerta que a operação pressiona a reserva mínima de caixa.'
          : 'Diretor de Futebol aguarda aval para avançar os termos.',
      supportsDirectResolve: false,
      supportsAdjustments: true,
      targetTab: 'transfers',
      actionLabel: 'Continuar no Mercado',
    });
  }

  // B4c. Loan buy options pending CEO authorization
  const pendingBuyOptions = seniorSquad.filter(
    (p) =>
      p.activeLoan &&
      (p.activeLoan.status === 'ativo' || p.activeLoan.status === 'opcao_pendente') &&
      p.activeLoan.loanClubId === club.id &&
      p.activeLoan.type === 'opcao_compra' &&
      p.activeLoan.optionDecision === 'pendente',
  );
  for (const loanedPlayer of pendingBuyOptions) {
    const loan = loanedPlayer.activeLoan!;
    const fee = loan.buyFee ?? 0;
    const requiresCEO =
      signingPolicy.mode === 'ceo_direct' ||
      signingPolicy.mode === 'approval_required' ||
      (signingPolicy.limits.maxFinancialValue !== undefined &&
        fee > signingPolicy.limits.maxFinancialValue);
    if (!requiresCEO) continue;

    const deadlineSeason = loan.optionDeadlineSeason ?? loan.endSeason;
    const effectiveDeadlineRound =
      loan.optionDeadlineRound ??
      (deadlineSeason === prepared.season ? prepared.totalRounds : undefined);
    const isDeadlineExpiring = isLastWeekToChoose(
      prepared.currentRound,
      effectiveDeadlineRound,
      prepared.season,
      deadlineSeason,
    );

    pushDecision({
      id: `loan_opt_${loanedPlayer.id}`,
      dedupeKey: `loan_option:${loanedPlayer.id}`,
      kind: 'market_action',
      priority: isDeadlineExpiring ? 'urgente' : 'importante',
      requesterId: 'staff_director',
      requesterName: directorName,
      requesterRole: 'Diretor de Futebol',
      requesterPortraitRole: 'staff',
      title: `Opção de compra: ${loanedPlayer.name} (${formatMoney(fee)})`,
      justification: `Empréstimo com cláusula de compra definitiva ativa (${loan.optionDeadlineRound ? `prazo S${loan.optionDeadlineRound}` : `fim T${loan.endSeason}`}).`,
      financialImpact: fee,
      expectedConsequences: 'Exercer a opção integra o atleta em definitivo; recusar libera ao fim do empréstimo.',
      recommendation:
        club.balance < fee
          ? 'Saldo insuficiente para exercer a cláusula neste momento.'
          : 'Avaliar custo-benefício esportivo antes do encerramento do prazo.',
      supportsDirectResolve: true,
      supportsAdjustments: false,
      loanPlayerId: loanedPlayer.id,
      deadlineRound: deadlineSeason === prepared.season ? effectiveDeadlineRound : undefined,
      isDeadlineExpiring,
      targetTab: 'transfers',
      actionLabel: 'Decidir no Mercado',
    });
  }

  // B4d. Proactive agent market pitches when CEO approval is required and not already in open negotiation
  const pendingPitches = (prepared.autonomousMarket?.agentPitches || []).filter(
    (p) => p.status === 'pendente',
  );
  for (const pitch of pendingPitches) {
    if (seenKeys.has(`negotiation_player:${pitch.playerId}`)) continue;
    const pitchedPlayer = prepared.players[pitch.playerId];
    const estVal = pitchedPlayer?.marketValue ?? 0;
    const requiresCEO =
      signingPolicy.mode === 'ceo_direct' ||
      signingPolicy.mode === 'approval_required' ||
      (signingPolicy.limits.maxFinancialValue !== undefined &&
        estVal > signingPolicy.limits.maxFinancialValue);
    if (!requiresCEO) continue;

    const isDeadlineExpiring = isLastWeekToChoose(prepared.currentRound, pitch.expiresRound);

    pushDecision({
      id: `pitch_${pitch.id}`,
      dedupeKey: `negotiation_player:${pitch.playerId}`,
      kind: 'market_action',
      priority: isDeadlineExpiring ? 'urgente' : 'importante',
      requesterId: 'staff_director',
      requesterName: directorName,
      requesterRole: 'Diretor de Futebol',
      requesterPortraitRole: 'staff',
      title: pitch.headline,
      justification: `Indicação de ${pitch.agentName} (${pitch.agencyName}) acima da alçada delegada ao Diretor de Futebol.`,
      financialImpact: estVal,
      expectedConsequences: 'Pode iniciar negociação formal no setor de contratações.',
      recommendation: `${directorName} aguarda sinalização executiva para abrir tratativa.`,
      supportsDirectResolve: true,
      supportsAdjustments: false,
      pitchId: pitch.id,
      deadlineRound: pitch.expiresRound,
      isDeadlineExpiring,
      targetTab: 'transfers',
      actionLabel: 'Ver no Mercado',
    });
  }

  // B5. High-urgency dressing room / player initiative escalations (only urgent in last week to choose)
  const relevantSituations = (prepared.behaviorSystem?.pendingSituations || [])
    .filter(
      (s) =>
        !s.resolved &&
        (s.requiresCEODecision !== false || isLastWeekToChoose(prepared.currentRound, s.expiresRound)) &&
        (s.urgency === 'alta' ||
          s.requiresCEODecision === true ||
          isLastWeekToChoose(prepared.currentRound, s.expiresRound)),
    )
    .sort((a, b) => a.expiresRound - b.expiresRound);
  const expiringSituations = relevantSituations.filter((s) =>
    isLastWeekToChoose(prepared.currentRound, s.expiresRound),
  );
  const situationsToShow =
    expiringSituations.length > 0 ? expiringSituations : relevantSituations.slice(0, 1);

  for (const sit of situationsToShow) {
    const isDeadlineExpiring = isLastWeekToChoose(prepared.currentRound, sit.expiresRound);
    const justification = sit.contextNote
      ? `${sit.contextNote}${sit.desiredOutcome ? ` Pedido: ${sit.desiredOutcome}` : ''}`
      : 'Situação de vestiário com impacto direto no clima do elenco.';
    pushDecision({
      id: `sit_${sit.id}`,
      dedupeKey: `situation:${sit.id}`,
      kind: 'dressing_room_escalation',
      priority: isDeadlineExpiring ? 'urgente' : 'importante',
      requesterId: sit.entityId,
      requesterName: sit.entityName,
      requesterRole: sit.entitySubtitle,
      requesterPortraitRole: 'player',
      title: sit.headline,
      justification,
      financialImpact: 0,
      expectedConsequences:
        sit.consequencesPreview ||
        'Intervenção executiva ou alinhamento evita desgaste prolongado.',
      recommendation:
        sit.requiresCEODecision === true
          ? 'Avalie a solicitação preservando as diretrizes do clube antes do prazo.'
          : 'Treinador sugere conversa institucional para estabilizar o ambiente.',
      supportsDirectResolve: false,
      supportsAdjustments: false,
      deadlineRound: sit.expiresRound,
      isDeadlineExpiring,
      targetTab: 'conversations',
      actionLabel: 'Abrir Diálogo',
      conversationCategory: 'players',
      conversationContactId: sit.entityId,
    });
  }

  // 3. Staff Executive Reports (Area C — preserves personality, competence & disagreements)
  const orgChart = buildCanonicalOrgChart(prepared);
  const coach = prepared.owner.coach;
  const director = getCanonicalSportingDirector(prepared);
  const cfoMember = orgChart.find((m) => m.id === ORG_MEMBER_IDS.cfo);
  const youthDirMember = orgChart.find((m) => m.id === ORG_MEMBER_IDS.youthDirector);

  const coachConv = prepared.staffAI?.conversations?.[COACH_CONTACT_ID];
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

  const hasActiveDirector = prepared.owner.staff.some(
    (s) => s.id === 'staff_director' || s.role === 'Diretor de Futebol',
  );
  const hasActiveCfo = prepared.owner.staff.some(
    (s) => s.id === 'staff_cfo' || s.role === 'Diretor Financeiro',
  );
  const hasActiveYouthDir = prepared.owner.staff.some(
    (s) => s.id === 'staff_youth_director' || s.role === 'Diretor de Base',
  );

  const seasonObjectivesForStaff = (gov.objectives || []).filter((o) => o.season === prepared.season);
  const sportingObj = seasonObjectivesForStaff.find((o) => o.category === 'esportivo');
  const financialObj = seasonObjectivesForStaff.find((o) => o.category === 'financeiro');
  const youthObj = seasonObjectivesForStaff.find((o) => o.category === 'base');
  const achievedObjsCount = seasonObjectivesForStaff.filter((o) => o.status === 'atingido').length;
  const atRiskObjs = seasonObjectivesForStaff.filter(
    (o) => o.status === 'em_risco' || o.status === 'nao_atingido',
  );

  const objectiveNote = (obj?: typeof sportingObj): string => {
    if (!obj) return '';
    if (obj.status === 'atingido') return ` Meta "${obj.title}" atingida.`;
    if (obj.status === 'nao_atingido') return ` Alerta: meta "${obj.title}" não foi alcançada.`;
    if (obj.status === 'em_risco') return ` Atenção: meta "${obj.title}" está em risco.`;
    return '';
  };

  const formatMedicalCoachSummary = (): string => {
    const base = `Esquema ${club.tactics.formation} (${club.tactics.mentality}). Grupo com ${seniorSquad.length} atletas disponíveis para a semana ${prepared.currentRound}.${objectiveNote(sportingObj)}`;
    if (attentionPlayers.length === 0) return base;
    const highlights = attentionPlayers.slice(0, 3).map((item) => {
      if (item.isConfirmedFact) {
        return `${item.playerName} (${item.concernLabel}${item.estimatedReturnLabel ? `, ${item.estimatedReturnLabel}` : ''})`;
      }
      const divNote = item.hasDivergence
        ? `, divergência ${item.divergenceLevel}`
        : '';
      return `${item.playerName} (${item.concernLabel.toLowerCase()}, conf. ${item.medicalConfidence}${divNote})`;
    });
    return `${base} Atenção física (consultivo): ${highlights.join('; ')}.`;
  };

  const formatMedicalCoachRecommendation = (): string => {
    if (attentionPlayers.length === 0) {
      return rank <= 4
        ? 'Manter base tática e foco na consistência competitiva.'
        : 'Reforçar competitividade nos setores com menor rendimento.';
    }
    const lead = attentionPlayers[0];
    const extraCount = attentionPlayers.length - 1;
    const suffix = extraCount > 0 ? ` e mais ${extraCount} atleta(s)` : '';
    if (lead.hasDivergence && lead.divergenceLevel !== 'alinhada') {
      return `Avaliar ${lead.playerName}${suffix} com a comissão: ${lead.divergenceSummary} (médica: ${lead.medicalRecommendation}, conf. ${lead.medicalConfidence}; treinador: ${lead.coachRecommendation}, conf. ${lead.coachConfidence}).`;
    }
    if (lead.isConfirmedFact) {
      return `Manter acompanhamento de ${lead.playerName}${suffix} (${lead.estimatedReturnLabel || 'lesão confirmada'}) e planejar alternativas no elenco.`;
    }
    return `Acompanhar ${lead.playerName}${suffix} (${lead.concernLabel.toLowerCase()}, conf. ${lead.medicalConfidence}; sugestão consultiva: ${lead.medicalRecommendation}).`;
  };

  const staffReports: CEOStaffReportItem[] = [
    {
      id: 'rep_coach',
      memberId: ORG_MEMBER_IDS.headCoach,
      name: coach.name,
      roleLabel: coach.isInterim
        ? 'Comando Interino · Vaga Aberta'
        : `Treinador Principal · ${coach.style}`,
      specialty: 'esportivo',
      stance: coach.isInterim ? 'ressalva' : hasSignificantDivergence ? 'ressalva' : coachStance,
      autonomyNote: coach.isInterim
        ? 'Comando temporário — contrate um treinador definitivo no setor de Staff'
        : prepared.owner.delegateLineupToCoach
          ? 'Autonomia esportiva ativa (escalação e tática)'
          : 'Comando tático compartilhado com diretoria',
      headline: coach.isInterim
        ? `Comissão Interina no comando · ${rank}º lugar`
        : confirmedInjuriesCount > 0
          ? `${rank}º lugar · ${confirmedInjuriesCount} lesão(ões) confirmada(s)${divergencesCount > 0 ? ` · ${divergencesCount} divergência(s)` : ''}`
          : attentionPlayers.length > 0
            ? `${rank}º lugar · ${attentionPlayers.length} alerta(s) físico(s)${divergencesCount > 0 ? ` · ${divergencesCount} divergência(s)` : ''}`
            : lowFitnessCount > 0
              ? `${rank}º lugar · ${lowFitnessCount} atleta(s) com desgaste físico`
              : `${rank}º lugar · Elenco com moral média ${avgMorale}/100`,
      reportSummary:
        latestCoachMsg?.text.slice(0, 180) || formatMedicalCoachSummary(),
      recommendation: coach.isInterim
        ? 'Avalie os candidatos no Mercado de Staff para contratar um treinador definitivo.'
        : sportingObj?.status === 'em_risco'
          ? `Foco total na meta esportiva (${sportingObj.title}): priorizar titulares em boa condição física.${attentionPlayers.length > 0 ? ` Atenção: ${attentionPlayers[0].playerName} (${attentionPlayers[0].concernLabel.toLowerCase()}, conf. ${attentionPlayers[0].medicalConfidence}).` : ''}`
          : formatMedicalCoachRecommendation(),
      priority:
        coach.isInterim ||
        coachStance === 'ressalva' ||
        confirmedInjuriesCount > 0 ||
        hasHighOrElevatedRisk ||
        hasSignificantDivergence ||
        lowFitnessCount >= 3 ||
        sportingObj?.status === 'em_risco'
          ? 'importante'
          : 'informativo',
      conversationCategory: 'coach',
      conversationContactId: COACH_CONTACT_ID,
      targetTab: coach.isInterim ? 'board_staff' : 'tactics',
    },
    {
      id: 'rep_director',
      memberId: ORG_MEMBER_IDS.sportingDirector,
      name: hasActiveDirector ? director.name : 'Cargo Vago',
      roleLabel: 'Diretor de Futebol',
      specialty: 'mercado',
      stance: hasActiveDirector ? directorStance : 'ressalva',
      autonomyNote: hasActiveDirector
        ? transferPolicy.mode === 'delegated_autonomous'
          ? `Delegado até ${formatMoney(transferPolicy.limits.maxFinancialValue || 0)}`
          : 'Exige aval executivo nas operações'
        : 'Pasta vaga — contrate um novo Diretor de Futebol no mercado de staff',
      headline: `Verba ${formatMoney(club.transferBudget)} · ${prepared.scouts.filter((s) => s.hired).length} olheiro(s) ativo(s)`,
      reportSummary: hasActiveDirector
        ? latestDirectorMsg?.text.slice(0, 180) ||
          `Elenco com ${seniorSquad.length} atletas. ${incomingOffers.length > 0 ? `${incomingOffers.length} proposta(s) recebida(s) em análise.` : 'Monitoramento contínuo de oportunidades na janela.'}`
        : 'O cargo de Diretor de Futebol está vago após dispensa. Acesse Gestão de Staff para contratar um substituto.',
      recommendation: hasActiveDirector
        ? seniorSquad.length < 21
          ? 'Ampliar profundidade do elenco via mercado ou promoção da base.'
          : 'Operar com seletividade dentro do orçamento de transferências.'
        : 'Contrate um novo Diretor de Futebol para reforçar as negociações e indicações.',
      priority: !hasActiveDirector || incomingOffers.length > 0 ? 'importante' : 'informativo',
      conversationCategory: hasActiveDirector ? 'staff' : undefined,
      conversationContactId: hasActiveDirector ? 'staff_director' : undefined,
      targetTab: hasActiveDirector ? 'transfers' : 'board_staff',
    },
    {
      id: 'rep_cfo',
      memberId: ORG_MEMBER_IDS.cfo,
      name: hasActiveCfo ? cfoMember?.name || getCFOMemberName(prepared) : 'Cargo Vago',
      roleLabel: 'Diretor Financeiro (CFO)',
      specialty: 'financeiro',
      stance: hasActiveCfo ? cfoStance : 'ressalva',
      autonomyNote: hasActiveCfo
        ? `Administra fluxo e manutenção dentro das diretrizes do CEO`
        : 'Pasta vaga — contrate um novo Diretor Financeiro no mercado de staff',
      headline: `Caixa ${formatMoney(club.balance)} · Fluxo ${projections.weeklyProjectedNet >= 0 ? '+' : ''}${formatMoney(projections.weeklyProjectedNet)}/sem`,
      reportSummary: hasActiveCfo
        ? (projections.cfoAlerts[0]?.detail ||
            `Projeção de fim de temporada em ${formatMoney(projections.projectedSeasonEndBalance)}, respeitando reserva mínima de ${formatMoney(gov.financialPolicy?.minCashReserve ?? 0)}.`) +
          objectiveNote(financialObj)
        : 'Diretoria Financeira sem titular no momento. O controle provisório segue no gabinete do CEO.',
      recommendation: hasActiveCfo
        ? projections.cfoAlerts[0]?.recommendation ||
          'Manter disciplina na folha salarial e aprovar projetos apenas com reserva preservada.'
        : 'Contrate um novo Diretor Financeiro para monitorar fluxo de caixa e viabilidade.',
      priority:
        !hasActiveCfo
          ? 'importante'
          : projections.riskLevel === 'critico'
            ? 'urgente'
            : projections.riskLevel === 'atencao' || financialObj?.status === 'em_risco'
              ? 'importante'
              : 'informativo',
      conversationCategory: hasActiveCfo ? 'staff' : undefined,
      conversationContactId: hasActiveCfo ? 'staff_cfo' : undefined,
      targetTab: hasActiveCfo ? 'finances' : 'board_staff',
    },
    {
      id: 'rep_youth',
      memberId: ORG_MEMBER_IDS.youthDirector,
      name: hasActiveYouthDir ? youthDirMember?.name || 'Diretor da Base' : 'Cargo Vago',
      roleLabel: 'Diretor das Categorias de Base',
      specialty: 'base',
      stance: hasActiveYouthDir ? youthStance : 'ressalva',
      autonomyNote: hasActiveYouthDir
        ? 'Gerencia treinos, categorias e rotina de formação'
        : 'Pasta vaga — contrate um novo Diretor de Base no mercado de staff',
      headline: `${youthPlayers.length} jovens · Academia Nível ${club.facilities.youth}/5`,
      reportSummary: hasActiveYouthDir
        ? (readyYouthCount > 0
            ? `${readyYouthCount} atleta(s) com maturidade para transição ou contrato profissional.`
            : 'Categorias em evolução regular sob supervisão técnica da base.') +
          objectiveNote(youthObj)
        : 'Diretoria de Base sem titular. Contrate um novo profissional para liderar a formação.',
      recommendation: hasActiveYouthDir
        ? club.facilities.youth < 3
          ? 'Avaliar projeto estratégico de expansão estrutural quando o caixa permitir.'
          : 'Priorizar minutos em campo e transição gradual dos destaques do Sub-20.'
        : 'Contrate um novo Diretor de Base no mercado de staff.',
      priority: !hasActiveYouthDir || readyYouthCount >= 2 ? 'importante' : 'informativo',
      conversationCategory: hasActiveYouthDir ? 'staff' : undefined,
      conversationContactId: hasActiveYouthDir ? 'staff_youth_director' : undefined,
      targetTab: hasActiveYouthDir ? 'youth' : 'board_staff',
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
        (atRiskObjs.length > 0
          ? `Atenção às metas da Temporada ${prepared.season}: ${atRiskObjs.length} objetivo(s) em risco (${atRiskObjs[0].title}) e ${achievedObjsCount}/${seasonObjectivesForStaff.length} atingido(s).`
          : `Balanço das metas da Temporada ${prepared.season}: ${achievedObjsCount}/${seasonObjectivesForStaff.length} objetivo(s) atingido(s) até o momento no ${club.shortName}.`),
      recommendation:
        advisorArchetype === 'austeridade_estrategica' && projections.weeklyProjectedNet < 0
          ? 'Recomenda contenção de despesas para proteger o balanço anual.'
          : 'Sugere manter coerência entre ambição esportiva e planejamento financeiro.',
      priority: advisorTrust < 45 || atRiskObjs.length > 0 ? 'importante' : 'informativo',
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

  // E1. Next match, upcoming weeks & calendar milestones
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
    } else if (wk.status === 'upcoming' && wk.userFixture && wk.opponent) {
      pushAgenda({
        id: `fx_upc_${wk.round}`,
        dedupeKey: `fixture:${wk.userFixture.id}`,
        priority: 'informativo',
        tag: `Semana ${wk.round}`,
        title: `${wk.isUserHome ? 'vs' : '@'} ${wk.opponent.name}`,
        detail: `${wk.userFixture.competitionName || leagueName}${wk.userFixture.isKnockout ? ' · Mata-mata' : ''}`,
        targetTab: 'calendar',
      });
    }
    if (wk.milestones.length > 0) {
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
        targetTab: 'infrastructure',
      });
    }
  }

  // E3. Key players with expiring contracts (<= 1 year), relative to club starters & average OVR
  const starterSet = new Set(club.tactics?.starterIds || []);
  const clubAvgOvr =
    seniorSquad.length > 0
      ? Math.round(seniorSquad.reduce((acc, p) => acc + p.overall, 0) / seniorSquad.length)
      : 65;
  const expiringKeyPlayers = seniorSquad.filter(
    (p) =>
      p.contractYears <= 1 &&
      (starterSet.has(p.id) || p.overall >= Math.max(60, clubAvgOvr)),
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

  const latestReaction = prepared.pressAI?.characterReactions?.[0];
  const backstageAlert = pendingPress
    ? {
        isPending: true,
        label: 'Repercussão pendente',
        summary: pendingPress.headline,
      }
    : latestReaction
      ? {
          isPending: false,
          label: latestReaction.characterName,
          summary: latestReaction.summary,
        }
      : null;

  const delegatedAutonomySummary: string[] = [
    `Treinador (${coach.name}): ${prepared.owner.delegateLineupToCoach ? 'escalação, tática e substituições delegadas' : 'comando tático compartilhado'}.`,
    `Diretor de Futebol (${director.name}): ${transferPolicy.mode === 'delegated_autonomous' ? `negociações até ${formatMoney(transferPolicy.limits.maxFinancialValue || 0)} dentro da política` : 'submete contratações ao aval do CEO'}.`,
    `CFO (${getCFOMemberName(prepared)}): fluxo semanal e manutenção rotineira dentro das diretrizes.`,
    `Diretor da Base: treinos, categorias e desenvolvimento cotidiano sem exigir aprovação do CEO.`,
  ];

  const currentSeasonObjectives = (gov.objectives || []).filter(
    (o) => o.season === prepared.season,
  );

  return {
    snapshot,
    pendingDecisions: sortByPriority(pendingDecisions),
    staffReports: sortByPriority(staffReports),
    projections,
    objectives: currentSeasonObjectives.length > 0 ? currentSeasonObjectives : gov.objectives || [],
    activeProjects: allProjects.filter((p) => p.status !== 'cancelado'),
    agendaItems: sortByPriority(agendaItems),
    delegatedAutonomySummary,
    recentCEODecisionsCount: gov.recentCEODecisions.length,
    leadNews: (prepared.newsFeed || [])[0] || null,
    secondaryNews: (prepared.newsFeed || []).slice(1, 3),
    backstageAlert,
  };
}

/**
 * Returns CEO pending decisions that are in their last week to choose
 * and must be decided before advancing a week or playing a match.
 */
export function getBlockingUrgentCEODecisions(state: GameState): CEOPendingDecisionItem[] {
  const cabinet = buildCEOCabinetData(state);
  return cabinet.pendingDecisions.filter(
    (item) =>
      item.kind !== 'financial_policy_exception' &&
      item.priority === 'urgente' &&
      Boolean(item.isDeadlineExpiring),
  );
}

