import type {
  ApprovalDecisionHistoryEntry,
  ApprovalExecutionResult,
  ApprovalRequestStatus,
  AuthorityLimits,
  AuthorityMode,
  AuthorityPolicy,
  AuthorizationAuditEntry,
  AuthorizationResult,
  Club,
  ClubEmployee,
  ClubEmployeeRole,
  ExecutiveActionRequest,
  ExecutiveProposal,
  ExecutiveProposalType,
  GameState,
  GovernanceCEODecisionRecord,
  GovernanceDecisionCategory,
  GovernanceDepartment,
  GovernanceState,
  OrganizationalMember,
  OrganizationalRoleId,
  OwnerProfile,
  TownState,
} from '../types/game';
import { formatMoney } from '../utils/format';

export const GOVERNANCE_STATE_VERSION = 1;
export const DEFAULT_CEO_TITLE = 'CEO & Proprietário';
export const INSTITUTIONAL_ADVISOR_ROLE_LABEL = 'Conselheiro Institucional';

export const ORG_MEMBER_IDS = {
  ceo: 'org_ceo',
  sportingDirector: 'org_sporting_director',
  headCoach: 'org_head_coach',
  cfo: 'org_cfo',
  youthDirector: 'org_youth_director',
  fitnessCoach: 'org_fitness_coach',
  clubDoctor: 'org_club_doctor',
  physio: 'org_physio',
  chiefScout: 'org_chief_scout',
  marketingDirector: 'org_marketing_director',
  boardAdvisor: 'org_board_advisor',
} as const;

const ADMINISTRATIVE_CATEGORIES: ReadonlySet<GovernanceDecisionCategory> = new Set([
  'player_signing',
  'player_sale',
  'contract_renewal',
  'coach_hiring_firing',
  'budget_definition',
  'infrastructure_investment',
]);

const CEO_EXCLUSIVE_CATEGORIES: ReadonlySet<GovernanceDecisionCategory> = new Set([
  'coach_hiring_firing',
  'budget_definition',
]);

const MAX_APPROVAL_HISTORY = 48;
const MAX_AUTHORIZATION_LOG = 60;
const MAX_CEO_DECISIONS = 25;
const DEFAULT_PROPOSAL_LIFETIME_ROUNDS = 4;

export const DEPARTMENT_LABELS: Record<GovernanceDepartment, string> = {
  presidencia_ceo: 'Diretoria Executiva (CEO)',
  futebol: 'Departamento de Futebol',
  comissao_tecnica: 'Comissão Técnica',
  financas: 'Departamento Financeiro',
  base: 'Categorias de Base',
  preparacao_fisica: 'Preparação Física & Saúde',
  departamento_medico: 'Departamento Médico',
  scouting: 'Departamento de Scouting',
  marketing: 'Marketing & Comercial',
  conselho_consultivo: 'Conselho Consultivo',
};

export const AUTHORITY_MODE_LABELS: Record<AuthorityMode, string> = {
  ceo_direct: 'Execução direta pelo CEO',
  delegated_autonomous: 'Delegação com autonomia (dentro dos limites)',
  approval_required: 'Aprovação obrigatória do CEO',
  coach_exclusive: 'Competência exclusiva do treinador',
};

export function isLowerTierLeague(leagueId?: string): boolean {
  return leagueId === 'br_d' || leagueId === 'br_c';
}

export function createDefaultYouthDirector(isLowerTier: boolean): ClubEmployee {
  return {
    id: 'staff_youth_director',
    name: isLowerTier ? 'Eduardo Baptista Jr.' : 'João Paulo Sampaio',
    role: 'Diretor de Base',
    rating: isLowerTier ? 69 : 83,
    trust: 78,
    weeklyWage: isLowerTier ? 6_500 : 28_000,
    specialty: 'Formação, transição Sub-20 e captação juvenil',
  };
}

/**
 * Canonical Sporting Director synchronization.
 * Ensures a single individual exists across `owner.staff` (`staff_director`),
 * `owner.sportingDirector` (backward-compatible projection), and `town.npcs` (`npc_director`).
 * Also guarantees a single `Diretor de Base` entry exists in `owner.staff` without duplication.
 */
export function syncCanonicalClubLeadership(
  owner: OwnerProfile,
  town: TownState,
  isLowerTier: boolean,
): { owner: OwnerProfile; town: TownState; canonicalDirector: ClubEmployee | null } {
  const rawStaff = Array.isArray(owner.staff) ? [...owner.staff] : [];
  const vacantSet = new Set<ClubEmployeeRole>(owner.vacantStaffRoles || []);

  // Deduplicate Diretor de Futebol entries: keep single canonical staff_director unless explicitly vacant
  const directorCandidates = rawStaff.filter(
    (s) => s.id === 'staff_director' || s.role === 'Diretor de Futebol',
  );
  const nonDirectors = rawStaff.filter(
    (s) => s.id !== 'staff_director' && s.role !== 'Diretor de Futebol',
  );

  let canonicalDirector: ClubEmployee | null = null;
  if (directorCandidates.length > 0) {
    const primary =
      directorCandidates.find((s) => s.id === 'staff_director') || directorCandidates[0];
    canonicalDirector = {
      ...primary,
      id: 'staff_director',
      role: 'Diretor de Futebol',
      name: primary.name || owner.sportingDirector?.name || (isLowerTier ? 'Fabiano Soares' : 'Paulo Bracks'),
      rating: primary.rating || owner.sportingDirector?.rating || (isLowerTier ? 68 : 82),
      weeklyWage: primary.weeklyWage || owner.sportingDirector?.weeklyWage || (isLowerTier ? 8_000 : 35_000),
      specialty:
        primary.specialty ||
        owner.sportingDirector?.specialty ||
        'Negociação de Contratos e Mercado',
      trust: primary.trust ?? 76,
    };
    vacantSet.delete('Diretor de Futebol');
  } else if (!vacantSet.has('Diretor de Futebol')) {
    canonicalDirector = {
      id: 'staff_director',
      name: owner.sportingDirector?.name || (isLowerTier ? 'Fabiano Soares' : 'Paulo Bracks'),
      role: 'Diretor de Futebol',
      rating: owner.sportingDirector?.rating || (isLowerTier ? 68 : 82),
      trust: 76,
      weeklyWage: owner.sportingDirector?.weeklyWage || (isLowerTier ? 8_000 : 35_000),
      specialty:
        owner.sportingDirector?.specialty || 'Negociação de Contratos e Mercado',
    };
  }

  // Deduplicate Diretor de Base entries and guarantee presence unless explicitly vacant
  const youthCandidates = nonDirectors.filter(
    (s) => s.id === 'staff_youth_director' || s.role === 'Diretor de Base',
  );
  const remainingStaff = nonDirectors.filter(
    (s) => s.id !== 'staff_youth_director' && s.role !== 'Diretor de Base',
  );
  let canonicalYouthDirector: ClubEmployee | null = null;
  if (youthCandidates.length > 0) {
    canonicalYouthDirector = {
      ...(youthCandidates.find((s) => s.id === 'staff_youth_director') || youthCandidates[0]),
      id: 'staff_youth_director',
      role: 'Diretor de Base',
    };
    vacantSet.delete('Diretor de Base');
  } else if (!vacantSet.has('Diretor de Base')) {
    canonicalYouthDirector = createDefaultYouthDirector(isLowerTier);
  }

  // Deduplicate any remaining staff by id (defensive idempotency)
  const seenIds = new Set<string>(['staff_director', 'staff_youth_director']);
  const dedupedRest: ClubEmployee[] = [];
  for (const emp of remainingStaff) {
    if (!seenIds.has(emp.id)) {
      seenIds.add(emp.id);
      vacantSet.delete(emp.role);
      dedupedRest.push(emp);
    }
  }

  const nextStaff: ClubEmployee[] = [
    ...(canonicalDirector ? [canonicalDirector] : []),
    ...dedupedRest,
    ...(canonicalYouthDirector ? [canonicalYouthDirector] : []),
  ];

  const syncedOwner: OwnerProfile = {
    ...owner,
    name: owner.name?.trim() || 'CEO',
    roleTitle: owner.roleTitle?.trim() || DEFAULT_CEO_TITLE,
    sportingDirector: canonicalDirector
      ? {
          name: canonicalDirector.name,
          rating: canonicalDirector.rating,
          specialty: canonicalDirector.specialty,
          weeklyWage: canonicalDirector.weeklyWage,
        }
      : {
          name: 'Cargo Vago',
          rating: 60,
          specialty: 'Diretoria interina (aguardando contratação)',
          weeklyWage: 0,
        },
    staff: nextStaff,
    vacantStaffRoles: Array.from(vacantSet),
  };

  // Sync town NPC reference for Diretor de Futebol to prevent identity drift
  const syncedTown: TownState = {
    ...town,
    npcs: Array.isArray(town.npcs)
      ? town.npcs.map((npc) =>
          npc.id === 'npc_director'
            ? {
                ...npc,
                name: canonicalDirector ? canonicalDirector.name : 'Cargo Vago (Futebol)',
                role: 'Diretor de Futebol',
              }
            : npc,
        )
      : town.npcs,
  };

  return { owner: syncedOwner, town: syncedTown, canonicalDirector };
}

/**
 * Returns the canonical Sporting Director entity from GameState.
 */
export function getCanonicalSportingDirector(state: GameState): ClubEmployee {
  const found = state.owner.staff.find(
    (s) => s.id === 'staff_director' || s.role === 'Diretor de Futebol',
  );
  if (found) return found;
  return {
    id: 'staff_director',
    name: state.owner.sportingDirector?.name || 'Cargo Vago',
    role: 'Diretor de Futebol',
    rating: state.owner.sportingDirector?.rating || 60,
    trust: 70,
    weeklyWage: state.owner.sportingDirector?.weeklyWage || 0,
    specialty: state.owner.sportingDirector?.specialty || 'Diretoria interina (aguardando contratação)',
  };
}

/**
 * Default authority policies calibrated for the club's scale, following Governança Etapa 1 rules.
 */
export function createDefaultAuthorityPolicies(
  club?: Club,
): Record<GovernanceDecisionCategory, AuthorityPolicy> {
  const budgetRef = Math.max(200_000, club?.transferBudget || 1_500_000);
  const wageRef = Math.max(15_000, Math.round((club?.wageBudget || 150_000) * 0.12));
  const signingLimit = Math.round(Math.min(Math.max(budgetRef * 0.35, 150_000), 15_000_000));
  const saleLimit = Math.round(Math.min(Math.max(budgetRef * 0.45, 200_000), 20_000_000));

  return {
    player_signing: {
      category: 'player_signing',
      label: 'Contratação de jogadores',
      department: 'futebol',
      mode: 'approval_required',
      configurableModes: ['ceo_direct', 'delegated_autonomous', 'approval_required'],
      assignedRole: 'sporting_director',
      allowedRequesterRoles: ['ceo_owner', 'sporting_director', 'chief_scout'],
      ceoCanOverride: true,
      ceoExclusive: false,
      coachExclusive: false,
      limits: {
        maxFinancialValue: signingLimit,
        maxWeeklyWage: wageRef,
        maxContractYears: 4,
        notes: 'Diretor de Futebol sempre respeita teto financeiro definido pelo CEO.',
      },
      description:
        'Define se contratações são executadas pelo CEO, delegadas ao Diretor de Futebol até o teto ou exigem aprovação prévia.',
    },
    player_sale: {
      category: 'player_sale',
      label: 'Venda de jogadores',
      department: 'futebol',
      mode: 'approval_required',
      configurableModes: ['ceo_direct', 'delegated_autonomous', 'approval_required'],
      assignedRole: 'sporting_director',
      allowedRequesterRoles: ['ceo_owner', 'sporting_director', 'cfo'],
      ceoCanOverride: true,
      ceoExclusive: false,
      coachExclusive: false,
      limits: {
        maxFinancialValue: saleLimit,
        notes: 'Vendas acima do teto definido pelo CEO exigem aprovação formal.',
      },
      description:
        'Controla quem pode negociar e concluir vendas de atletas do elenco profissional ou da base.',
    },
    contract_renewal: {
      category: 'contract_renewal',
      label: 'Renovações contratuais',
      department: 'futebol',
      mode: 'approval_required',
      configurableModes: ['ceo_direct', 'delegated_autonomous', 'approval_required'],
      assignedRole: 'sporting_director',
      allowedRequesterRoles: ['ceo_owner', 'sporting_director'],
      ceoCanOverride: true,
      ceoExclusive: false,
      coachExclusive: false,
      limits: {
        maxWeeklyWage: wageRef,
        maxContractYears: 4,
        notes: 'Renovações delegadas respeitam o teto salarial semanal e prazo máximo.',
      },
      description:
        'Define a autonomia para renovar contratos e ajustar salários de jogadores.',
    },
    coach_hiring_firing: {
      category: 'coach_hiring_firing',
      label: 'Contratação e demissão de treinador',
      department: 'presidencia_ceo',
      mode: 'ceo_direct',
      configurableModes: ['ceo_direct'],
      assignedRole: 'ceo_owner',
      allowedRequesterRoles: ['ceo_owner', 'sporting_director'],
      ceoCanOverride: true,
      ceoExclusive: true,
      coachExclusive: false,
      limits: {
        notes: 'Decisão exclusiva do CEO. Diretor de Futebol pode apenas encaminhar recomendações.',
      },
      description:
        'Escolha, troca ou demissão do treinador principal é prerrogativa exclusiva do CEO.',
    },
    budget_definition: {
      category: 'budget_definition',
      label: 'Definição de orçamento',
      department: 'financas',
      mode: 'ceo_direct',
      configurableModes: ['ceo_direct'],
      assignedRole: 'ceo_owner',
      allowedRequesterRoles: ['ceo_owner', 'cfo'],
      ceoCanOverride: true,
      ceoExclusive: true,
      coachExclusive: false,
      limits: {
        notes: 'Exclusiva do CEO. O Diretor Financeiro assessora e alerta riscos, sem alterar diretrizes estratégicas.',
      },
      description:
        'Alocação de orçamento de transferências, folha salarial e aportes do proprietário.',
    },
    infrastructure_investment: {
      category: 'infrastructure_investment',
      label: 'Investimentos em infraestrutura',
      department: 'financas',
      mode: 'approval_required',
      configurableModes: ['ceo_direct', 'approval_required'],
      assignedRole: 'cfo',
      allowedRequesterRoles: [
        'ceo_owner',
        'cfo',
        'sporting_director',
        'youth_director',
        'marketing_director',
      ],
      ceoCanOverride: true,
      ceoExclusive: false,
      coachExclusive: false,
      limits: {
        maxFinancialValue: Math.round(Math.max(budgetRef * 0.5, 250_000)),
        notes: 'Obras em CT, estádio, base e cidade requerem aprovação explícita do CEO.',
      },
      description:
        'Expansões de estádio, centro de treinamento, categorias de base e estrutura local.',
    },
    special_training_programs: {
      category: 'special_training_programs',
      label: 'Programas especiais de treinamento',
      department: 'base',
      mode: 'approval_required',
      configurableModes: ['ceo_direct', 'approval_required'],
      assignedRole: 'youth_director',
      allowedRequesterRoles: [
        'ceo_owner',
        'youth_director',
        'fitness_coach',
        'sporting_director',
        'head_coach',
      ],
      ceoCanOverride: true,
      ceoExclusive: false,
      coachExclusive: false,
      limits: {
        maxFinancialValue: Math.round(Math.max(budgetRef * 0.2, 80_000)),
        notes: 'Programas especiais, promoções e investimentos formativos passam pelo crivo do CEO.',
      },
      description:
        'Aprovação de programas especiais de formação, preparação física extraordinária e promoções estruturadas.',
    },
    lineup_and_tactics: {
      category: 'lineup_and_tactics',
      label: 'Escalação e tática de jogo',
      department: 'comissao_tecnica',
      mode: 'coach_exclusive',
      configurableModes: ['coach_exclusive'],
      assignedRole: 'head_coach',
      allowedRequesterRoles: ['head_coach'],
      ceoCanOverride: false,
      ceoExclusive: false,
      coachExclusive: true,
      limits: {
        notes: 'Competência esportiva exclusiva do treinador principal. O treinador não possui autoridade administrativa.',
      },
      description:
        'Define a separação entre autonomia esportiva do treinador em campo e gestão administrativa do CEO.',
    },
    institutional_recommendations: {
      category: 'institutional_recommendations',
      label: 'Recomendações institucionais',
      department: 'conselho_consultivo',
      mode: 'approval_required',
      configurableModes: ['approval_required'],
      assignedRole: 'board_advisor',
      allowedRequesterRoles: [
        'ceo_owner',
        'board_advisor',
        'sporting_director',
        'cfo',
        'youth_director',
        'fitness_coach',
        'chief_scout',
        'marketing_director',
        'head_coach',
      ],
      ceoCanOverride: true,
      ceoExclusive: false,
      coachExclusive: false,
      limits: {
        notes: 'Submissão formal ao CEO para avaliação. Órgãos consultivos nunca executam ou vetam decisões.',
      },
      description:
        'Propostas de patrocínio, eventos institucionais, parcerias e recomendações estratégicas submetidas ao CEO.',
    },
  };
}

function mapEmployeeRoleToGovernance(role: ClubEmployeeRole): {
  memberId: string;
  roleId: OrganizationalRoleId;
  department: GovernanceDepartment;
} {
  switch (role) {
    case 'Diretor de Futebol':
      return {
        memberId: ORG_MEMBER_IDS.sportingDirector,
        roleId: 'sporting_director',
        department: 'futebol',
      };
    case 'Diretor Financeiro':
      return {
        memberId: ORG_MEMBER_IDS.cfo,
        roleId: 'cfo',
        department: 'financas',
      };
    case 'Diretor de Base':
      return {
        memberId: ORG_MEMBER_IDS.youthDirector,
        roleId: 'youth_director',
        department: 'base',
      };
    case 'Preparador Físico':
      return {
        memberId: ORG_MEMBER_IDS.fitnessCoach,
        roleId: 'fitness_coach',
        department: 'preparacao_fisica',
      };
    case 'Médico do Clube':
      return {
        memberId: ORG_MEMBER_IDS.clubDoctor,
        roleId: 'club_doctor',
        department: 'departamento_medico',
      };
    case 'Fisioterapeuta':
      return {
        memberId: ORG_MEMBER_IDS.physio,
        roleId: 'physio',
        department: 'departamento_medico',
      };
    case 'Chefe de Olheiros':
      return {
        memberId: ORG_MEMBER_IDS.chiefScout,
        roleId: 'chief_scout',
        department: 'scouting',
      };
    case 'Diretor de Marketing':
      return {
        memberId: ORG_MEMBER_IDS.marketingDirector,
        roleId: 'marketing_director',
        department: 'marketing',
      };
  }
}

/**
 * Builds the canonical organizational chart from existing GameState entities
 * without duplicating characters.
 */
export function buildCanonicalOrgChart(state: GameState): OrganizationalMember[] {
  const clubId = state.userClubId;
  const members: OrganizationalMember[] = [];

  // 1. CEO / Proprietário (Player)
  members.push({
    id: ORG_MEMBER_IDS.ceo,
    roleId: 'ceo_owner',
    roleLabel: state.owner.roleTitle || DEFAULT_CEO_TITLE,
    department: 'presidencia_ceo',
    clubId,
    name: state.owner.name || 'CEO',
    isPlayer: true,
    advisoryOnly: false,
    active: true,
    hiredSeason: 1,
  });

  // 2. Treinador Principal (from owner.coach)
  if (state.owner.coach) {
    members.push({
      id: ORG_MEMBER_IDS.headCoach,
      roleId: 'head_coach',
      roleLabel: 'Treinador Principal',
      department: 'comissao_tecnica',
      clubId,
      name: state.owner.coach.name,
      isPlayer: false,
      advisoryOnly: false,
      active: true,
      rating: state.owner.coach.rating,
      trust: state.owner.coach.trust ?? 76,
      weeklyWage: state.owner.coach.weeklyWage,
      specialty: `${state.owner.coach.style} (${state.owner.coach.preferredFormation})`,
      legacyStaffId: 'head_coach',
      hiredSeason: 1,
    });
  }

  // 3. Executive & Technical Staff (single source of truth in owner.staff)
  const seenMemberIds = new Set<string>(members.map((m) => m.id));
  for (const emp of state.owner.staff || []) {
    const mapped = mapEmployeeRoleToGovernance(emp.role);
    if (seenMemberIds.has(mapped.memberId)) continue;
    seenMemberIds.add(mapped.memberId);

    members.push({
      id: mapped.memberId,
      roleId: mapped.roleId,
      roleLabel: emp.role,
      department: mapped.department,
      clubId,
      name: emp.name,
      isPlayer: false,
      advisoryOnly: false,
      active: true,
      rating: emp.rating,
      trust: emp.trust,
      weeklyWage: emp.weeklyWage,
      specialty: emp.specialty,
      legacyStaffId: emp.id,
      legacyNpcId: emp.id === 'staff_director' ? 'npc_director' : undefined,
      hiredSeason: 1,
    });
  }

  // 4. Institutional Advisor (preserved legacy clubPresident character — consultative only)
  if (state.clubPresident?.identity) {
    members.push({
      id: ORG_MEMBER_IDS.boardAdvisor,
      roleId: 'board_advisor',
      roleLabel:
        state.clubPresident.identity.institutionalRole || INSTITUTIONAL_ADVISOR_ROLE_LABEL,
      department: 'conselho_consultivo',
      clubId,
      name: state.clubPresident.identity.name,
      isPlayer: false,
      advisoryOnly: true,
      active: true,
      trust: state.clubPresident.relationship?.trustLevel,
      specialty: state.clubPresident.personality?.archetypeLabel,
      legacyPresidentId: state.clubPresident.identity.id,
      hiredSeason: state.clubPresident.identity.mandateStartSeason,
    });
  }

  return members;
}

/**
 * Resolves an OrganizationalMember by canonical memberId, legacyStaffId, roleId, or legacy contact ID.
 */
export function resolveOrganizationalMember(
  state: GameState,
  identifier: string,
): OrganizationalMember | null {
  const chart = state.governance?.orgChart?.length
    ? state.governance.orgChart
    : buildCanonicalOrgChart(state);

  if (!identifier) return null;

  const normalized = identifier.trim();
  if (normalized === 'club_president' || normalized === 'president') {
    return chart.find((m) => m.roleId === 'board_advisor') || null;
  }
  if (normalized === 'coach' || normalized === 'head_coach' || normalized === 'coach_main') {
    return chart.find((m) => m.roleId === 'head_coach') || null;
  }
  if (normalized === 'owner' || normalized === 'ceo' || normalized === 'player') {
    return chart.find((m) => m.roleId === 'ceo_owner') || null;
  }

  return (
    chart.find(
      (m) =>
        m.id === normalized ||
        m.legacyStaffId === normalized ||
        m.legacyNpcId === normalized ||
        m.legacyPresidentId === normalized ||
        m.roleId === normalized,
    ) || null
  );
}

/**
 * Maps existing ExecutiveProposalType into canonical governance category, department, and requester.
 */
export function mapProposalToGovernanceMeta(
  state: GameState,
  proposal: ExecutiveProposal,
): {
  decisionCategory: GovernanceDecisionCategory;
  department: GovernanceDepartment;
  requesterMemberId: string;
  requesterRoleId: OrganizationalRoleId;
} {
  const chart = state.governance?.orgChart?.length
    ? state.governance.orgChart
    : buildCanonicalOrgChart(state);

  const byRole = (roleId: OrganizationalRoleId) =>
    chart.find((m) => m.roleId === roleId);

  switch (proposal.type) {
    case 'transfer_recommendation': {
      const director = byRole('sporting_director');
      return {
        decisionCategory: 'player_signing',
        department: 'futebol',
        requesterMemberId: director?.id || ORG_MEMBER_IDS.sportingDirector,
        requesterRoleId: 'sporting_director',
      };
    }
    case 'youth_promotion': {
      const youthDir = byRole('youth_director');
      return {
        decisionCategory: 'special_training_programs',
        department: 'base',
        requesterMemberId: youthDir?.id || ORG_MEMBER_IDS.youthDirector,
        requesterRoleId: 'youth_director',
      };
    }
    case 'coach_request': {
      const coach = byRole('head_coach');
      return {
        decisionCategory: 'special_training_programs',
        department: 'comissao_tecnica',
        requesterMemberId: coach?.id || ORG_MEMBER_IDS.headCoach,
        requesterRoleId: 'head_coach',
      };
    }
    case 'sponsor_deal':
    case 'city_event':
    default: {
      const marketing = byRole('marketing_director');
      return {
        decisionCategory: 'institutional_recommendations',
        department: 'marketing',
        requesterMemberId: marketing?.id || ORG_MEMBER_IDS.marketingDirector,
        requesterRoleId: 'marketing_director',
      };
    }
  }
}

/**
 * Idempotently enriches an ExecutiveProposal with canonical governance approval metadata.
 */
export function enrichExecutiveProposal(
  state: GameState,
  proposal: ExecutiveProposal,
): ExecutiveProposal {
  const meta = mapProposalToGovernanceMeta(state, proposal);
  const createdSeason = proposal.createdSeason ?? proposal.season ?? state.season;
  const createdRound = proposal.createdRound ?? proposal.round ?? state.currentRound;
  const expiresRound =
    proposal.expiresRound ??
    Math.min(state.totalRounds + 1, createdRound + DEFAULT_PROPOSAL_LIFETIME_ROUNDS);

  const status: ApprovalRequestStatus = proposal.status ?? 'pendente';
  const financialImpact = proposal.financialImpact ?? -proposal.cost;

  // Keep senderName aligned with canonical Sporting Director for transfer_recommendation
  const canonicalDirector = getCanonicalSportingDirector(state);
  const alignedSenderName =
    proposal.type === 'transfer_recommendation' && proposal.npcId === 'npc_director'
      ? canonicalDirector.name
      : proposal.senderName;

  return {
    ...proposal,
    senderName: alignedSenderName,
    season: createdSeason,
    decisionCategory: proposal.decisionCategory ?? meta.decisionCategory,
    department: proposal.department ?? meta.department,
    requesterMemberId: proposal.requesterMemberId ?? meta.requesterMemberId,
    requesterRoleId: proposal.requesterRoleId ?? meta.requesterRoleId,
    proposedAction: proposal.proposedAction ?? proposal.title,
    rationale: proposal.rationale ?? proposal.description,
    financialImpact,
    createdSeason,
    createdRound,
    expiresRound,
    status,
    decisionHistory: Array.isArray(proposal.decisionHistory) ? proposal.decisionHistory : [],
  };
}

/**
 * Checks whether an approval request / proposal has already been executed (idempotency guard).
 */
export function hasProposalBeenExecuted(state: GameState, proposalId: string): boolean {
  if (!proposalId) return false;
  const executedIds = state.governance?.executedProposalIds || [];
  if (executedIds.includes(proposalId)) return true;
  const historyMatch = (state.governance?.approvalHistory || []).find(
    (item) => item.id === proposalId && item.status === 'executada',
  );
  return Boolean(historyMatch);
}

/**
 * Creates a fresh GovernanceState from a GameState.
 */
export function createInitialGovernanceState(state: GameState): GovernanceState {
  const club = state.clubs[state.userClubId];
  const orgChart = buildCanonicalOrgChart(state);
  const policies = createDefaultAuthorityPolicies(club);

  return {
    version: GOVERNANCE_STATE_VERSION,
    ceoIdentity: {
      memberId: ORG_MEMBER_IDS.ceo,
      name: state.owner.name || 'CEO',
      title: state.owner.roleTitle || DEFAULT_CEO_TITLE,
      ownershipSharePct: 100,
      clubId: state.userClubId,
    },
    orgChart,
    policies,
    approvalHistory: [],
    executedProposalIds: [],
    authorizationLog: [],
    recentCEODecisions: [],
  };
}

/**
 * Strictly idempotent migration that initializes or synchronizes GovernanceState on any save.
 * - Preserves all existing staff, memories, relationships, finances, contracts, squad, and calendar.
 * - Eliminates Sporting Director identity duplication.
 * - Reinterprets legacy `clubPresident` as strictly advisory without removing personality/memory.
 * - Enriches pending proposals without creating a duplicate queue or artificial proposals.
 */
export function migrateGovernanceState(state: GameState): GameState {
  const club = state.clubs[state.userClubId];
  const lowerTier = isLowerTierLeague(club?.leagueId);

  const { owner: syncedOwner, town: syncedTown } = syncCanonicalClubLeadership(
    state.owner,
    state.town,
    lowerTier,
  );

  // Preserve clubPresident character, marking advisory role metadata without deleting memory or personality
  const syncedClubPresident = state.clubPresident
    ? {
        ...state.clubPresident,
        identity: {
          ...state.clubPresident.identity,
          institutionalRole:
            state.clubPresident.identity.institutionalRole || INSTITUTIONAL_ADVISOR_ROLE_LABEL,
          advisoryOnly: true,
        },
      }
    : undefined;

  const workingState: GameState = {
    ...state,
    owner: syncedOwner,
    town: syncedTown,
    clubPresident: syncedClubPresident,
  };

  const defaultPolicies = createDefaultAuthorityPolicies(club);
  const existingGov = state.governance;

  // Merge policies preserving user customizations while guaranteeing all 9 categories & guardrails
  const mergedPolicies = { ...defaultPolicies };
  if (existingGov?.policies) {
    (Object.keys(defaultPolicies) as GovernanceDecisionCategory[]).forEach((cat) => {
      const savedPolicy = existingGov.policies[cat];
      if (!savedPolicy) return;
      const base = defaultPolicies[cat];
      const validMode = base.configurableModes.includes(savedPolicy.mode)
        ? savedPolicy.mode
        : base.mode;
      mergedPolicies[cat] = {
        ...base,
        ...savedPolicy,
        category: cat,
        mode: validMode,
        configurableModes: base.configurableModes,
        ceoExclusive: base.ceoExclusive,
        coachExclusive: base.coachExclusive,
        limits: {
          ...base.limits,
          ...(savedPolicy.limits || {}),
        },
      };
    });
  }

  const orgChart = buildCanonicalOrgChart(workingState);
  const executedIds = Array.from(new Set(existingGov?.executedProposalIds || []));

  const governance: GovernanceState = {
    version: GOVERNANCE_STATE_VERSION,
    ceoIdentity: {
      memberId: ORG_MEMBER_IDS.ceo,
      name: syncedOwner.name,
      title: syncedOwner.roleTitle || DEFAULT_CEO_TITLE,
      ownershipSharePct: existingGov?.ceoIdentity?.ownershipSharePct ?? 100,
      clubId: state.userClubId,
    },
    orgChart,
    policies: mergedPolicies,
    approvalHistory: (existingGov?.approvalHistory || []).slice(0, MAX_APPROVAL_HISTORY),
    executedProposalIds: executedIds,
    authorizationLog: (existingGov?.authorizationLog || []).slice(0, MAX_AUTHORIZATION_LOG),
    recentCEODecisions: (existingGov?.recentCEODecisions || []).slice(0, MAX_CEO_DECISIONS),
    financialPolicy: existingGov?.financialPolicy,
    projects: existingGov?.projects,
    objectives: existingGov?.objectives,
    infrastructureBudgetSpentSeason: existingGov?.infrastructureBudgetSpentSeason,
    youthBudgetSpentSeason: existingGov?.youthBudgetSpentSeason,
    lastFinancialEvalSeason: existingGov?.lastFinancialEvalSeason,
    seasonPlanCompletedSeason: existingGov?.seasonPlanCompletedSeason,
  };

  const withGov: GameState = {
    ...workingState,
    governance,
  };

  // Enrich active proposals idempotently and filter out any already-executed proposal IDs
  const seenProposalIds = new Set<string>();
  const normalizedProposals: ExecutiveProposal[] = [];
  for (const prop of state.proposals || []) {
    if (!prop?.id || seenProposalIds.has(prop.id)) continue;
    if (executedIds.includes(prop.id)) continue;
    seenProposalIds.add(prop.id);
    normalizedProposals.push(enrichExecutiveProposal(withGov, prop));
  }

  return {
    ...withGov,
    proposals: normalizedProposals,
  };
}

/**
 * Updates an authority policy with strict domain guardrails.
 * Prevents giving administrative authority to the coach, removing CEO exclusivity,
 * or granting unrestricted financial authority to the Sporting Director.
 */
export function updateAuthorityPolicy(
  state: GameState,
  category: GovernanceDecisionCategory,
  patch: {
    mode?: AuthorityMode;
    limits?: Partial<AuthorityLimits>;
  },
): { ok: true; nextState: GameState; policy: AuthorityPolicy } | { ok: false; message: string } {
  const migrated = migrateGovernanceState(state);
  const gov = migrated.governance!;
  const current = gov.policies[category];
  if (!current) {
    return { ok: false, message: `Categoria de decisão desconhecida: ${category}.` };
  }

  const nextMode = patch.mode ?? current.mode;

  // Guardrail 1: Coach exclusive domain cannot be overwritten into an administrative mode
  if (current.coachExclusive && nextMode !== 'coach_exclusive') {
    return {
      ok: false,
      message:
        'Escalação e tática de jogo permanecem como competência esportiva exclusiva do treinador principal.',
    };
  }

  // Guardrail 2: CEO exclusive categories cannot be delegated
  if (CEO_EXCLUSIVE_CATEGORIES.has(category) && nextMode !== 'ceo_direct') {
    return {
      ok: false,
      message: `${current.label} é decisão exclusiva do CEO e não pode ser delegada.`,
    };
  }

  // Guardrail 3: Mode must be supported by the category
  if (!current.configurableModes.includes(nextMode)) {
    return {
      ok: false,
      message: `A modalidade "${AUTHORITY_MODE_LABELS[nextMode]}" não é permitida para ${current.label}.`,
    };
  }

  const nextLimits: AuthorityLimits = {
    ...current.limits,
    ...(patch.limits || {}),
  };

  // Guardrail 4: Sporting Director can never have unrestricted financial authority when delegated
  if (
    nextMode === 'delegated_autonomous' &&
    current.assignedRole === 'sporting_director' &&
    (category === 'player_signing' || category === 'player_sale')
  ) {
    if (
      typeof nextLimits.maxFinancialValue !== 'number' ||
      !Number.isFinite(nextLimits.maxFinancialValue) ||
      nextLimits.maxFinancialValue <= 0
    ) {
      return {
        ok: false,
        message:
          'A delegação ao Diretor de Futebol exige um teto financeiro positivo definido pelo CEO.',
      };
    }
  }

  if (
    nextMode === 'delegated_autonomous' &&
    category === 'contract_renewal' &&
    (typeof nextLimits.maxWeeklyWage !== 'number' ||
      !Number.isFinite(nextLimits.maxWeeklyWage) ||
      nextLimits.maxWeeklyWage <= 0)
  ) {
    return {
      ok: false,
      message:
        'A delegação de renovações contratuais exige um teto salarial semanal definido pelo CEO.',
    };
  }

  const updatedPolicy: AuthorityPolicy = {
    ...current,
    mode: nextMode,
    limits: nextLimits,
    updatedSeason: migrated.season,
    updatedRound: migrated.currentRound,
  };

  const decisionRecord: GovernanceCEODecisionRecord = {
    id: `ceo_pol_${migrated.season}_${migrated.currentRound}_${category}_${gov.recentCEODecisions.length + 1}`,
    season: migrated.season,
    round: migrated.currentRound,
    category,
    summary: `Política de "${current.label}" definida para: ${AUTHORITY_MODE_LABELS[nextMode]}.`,
    outcome: 'politica_atualizada',
  };

  return {
    ok: true,
    policy: updatedPolicy,
    nextState: {
      ...migrated,
      governance: {
        ...gov,
        policies: {
          ...gov.policies,
          [category]: updatedPolicy,
        },
        recentCEODecisions: [decisionRecord, ...gov.recentCEODecisions].slice(
          0,
          MAX_CEO_DECISIONS,
        ),
      },
    },
  };
}

/**
 * Central domain-level authority engine.
 * Evaluates requester -> action category -> policy -> limits & guardrails -> decision.
 * Must be consulted BEFORE executing domain operations so neither UI nor AI can bypass rules.
 */
export function authorizeExecutiveAction(
  state: GameState,
  request: ExecutiveActionRequest,
): AuthorizationResult {
  const migrated = state.governance ? state : migrateGovernanceState(state);
  const gov = migrated.governance!;
  const policy = gov.policies[request.actionCategory];
  const member = resolveOrganizationalMember(migrated, request.requesterMemberId);
  const requesterRoleId: OrganizationalRoleId | null =
    member?.roleId ?? request.requesterRoleId ?? null;

  if (!requesterRoleId) {
    return {
      decision: 'reject',
      allowed: false,
      requiresApproval: false,
      category: request.actionCategory,
      policyMode: policy.mode,
      requesterMemberId: request.requesterMemberId,
      requesterRoleId: null,
      reasonCode: 'UNKNOWN_REQUESTER',
      message: `Solicitante "${request.requesterMemberId}" não pertence à estrutura organizacional do clube.`,
    };
  }

  // Guardrail A: Institutional Advisor (legacy clubPresident) is strictly consultative
  if (requesterRoleId === 'board_advisor' || member?.advisoryOnly) {
    if (request.actionCategory === 'institutional_recommendations') {
      return {
        decision: 'require_approval',
        allowed: false,
        requiresApproval: true,
        category: request.actionCategory,
        policyMode: policy.mode,
        requesterMemberId: member?.id || request.requesterMemberId,
        requesterRoleId,
        reasonCode: 'APPROVAL_REQUIRED_BY_POLICY',
        message:
          'O Conselheiro Institucional pode encaminhar recomendações ao CEO, mas não tem poder para executar ou vetar decisões.',
      };
    }
    return {
      decision: 'reject',
      allowed: false,
      requiresApproval: false,
      category: request.actionCategory,
      policyMode: policy.mode,
      requesterMemberId: member?.id || request.requesterMemberId,
      requesterRoleId,
      reasonCode: 'BOARD_ADVISOR_CONSULTATIVE_ONLY',
      message:
        'Ação bloqueada: o Conselheiro Institucional possui papel estritamente consultivo e não controla nem aprova decisões do CEO.',
    };
  }

  // Guardrail B: Lineup & tactics belong exclusively to the Head Coach
  if (policy.coachExclusive || request.actionCategory === 'lineup_and_tactics') {
    if (requesterRoleId === 'head_coach') {
      return {
        decision: 'allow_execute',
        allowed: true,
        requiresApproval: false,
        category: request.actionCategory,
        policyMode: policy.mode,
        requesterMemberId: member?.id || request.requesterMemberId,
        requesterRoleId,
        reasonCode: 'COACH_SPORTING_AUTHORITY',
        message: 'Autorizado: escalação e tática de jogo são competência exclusiva do treinador principal.',
      };
    }
    return {
      decision: 'reject',
      allowed: false,
      requiresApproval: false,
      category: request.actionCategory,
      policyMode: policy.mode,
      requesterMemberId: member?.id || request.requesterMemberId,
      requesterRoleId,
      reasonCode: 'COACH_EXCLUSIVE_DOMAIN',
      message:
        'Escalação e tática de jogo são competência esportiva exclusiva do treinador principal.',
    };
  }

  // Guardrail C: Head Coach NEVER receives administrative authority
  if (requesterRoleId === 'head_coach' && ADMINISTRATIVE_CATEGORIES.has(request.actionCategory)) {
    return {
      decision: 'reject',
      allowed: false,
      requiresApproval: false,
      category: request.actionCategory,
      policyMode: policy.mode,
      requesterMemberId: member?.id || request.requesterMemberId,
      requesterRoleId,
      reasonCode: 'COACH_NO_ADMIN_AUTHORITY',
      message:
        'Ação bloqueada: o treinador possui autonomia esportiva em campo, mas não detém autoridade administrativa ou financeira.',
    };
  }

  // Guardrail D: CEO direct authority on all non-coach-exclusive decisions
  if (requesterRoleId === 'ceo_owner') {
    return {
      decision: 'allow_execute',
      allowed: true,
      requiresApproval: false,
      category: request.actionCategory,
      policyMode: policy.mode,
      requesterMemberId: member?.id || ORG_MEMBER_IDS.ceo,
      requesterRoleId: 'ceo_owner',
      reasonCode: 'CEO_DIRECT_AUTHORITY',
      message: `Autorizado diretamente pelo CEO (${gov.ceoIdentity.name}).`,
    };
  }

  // Guardrail E: CFO cannot alter CEO strategic decisions
  if (requesterRoleId === 'cfo' && CEO_EXCLUSIVE_CATEGORIES.has(request.actionCategory)) {
    return {
      decision: 'reject',
      allowed: false,
      requiresApproval: false,
      category: request.actionCategory,
      policyMode: policy.mode,
      requesterMemberId: member?.id || request.requesterMemberId,
      requesterRoleId,
      reasonCode: 'CFO_CANNOT_OVERRIDE_CEO_STRATEGY',
      message:
        'Ação bloqueada: o Diretor Financeiro pode assessorar e alertar riscos, mas não pode alterar decisões estratégicas exclusivas do CEO.',
    };
  }

  // Check if role is even allowed to request this category
  if (!policy.allowedRequesterRoles.includes(requesterRoleId)) {
    return {
      decision: 'reject',
      allowed: false,
      requiresApproval: false,
      category: request.actionCategory,
      policyMode: policy.mode,
      requesterMemberId: member?.id || request.requesterMemberId,
      requesterRoleId,
      reasonCode: 'UNAUTHORIZED_ROLE',
      message: `${member?.roleLabel || requesterRoleId} não tem competência para atuar em "${policy.label}".`,
    };
  }

  // CEO-exclusive decisions cannot be executed by subordinates
  if (policy.ceoExclusive || policy.mode === 'ceo_direct') {
    return {
      decision: 'reject',
      allowed: false,
      requiresApproval: false,
      category: request.actionCategory,
      policyMode: policy.mode,
      requesterMemberId: member?.id || request.requesterMemberId,
      requesterRoleId,
      reasonCode: 'CEO_EXCLUSIVE_DOMAIN',
      message: `"${policy.label}" está configurada para execução exclusiva do CEO.`,
    };
  }

  // Approval required mode -> subordinate must submit request for CEO approval
  if (policy.mode === 'approval_required') {
    return {
      decision: 'require_approval',
      allowed: false,
      requiresApproval: true,
      category: request.actionCategory,
      policyMode: policy.mode,
      requesterMemberId: member?.id || request.requesterMemberId,
      requesterRoleId,
      reasonCode: 'APPROVAL_REQUIRED_BY_POLICY',
      message: `"${policy.label}" exige aprovação obrigatória do CEO antes da execução.`,
    };
  }

  // Delegated autonomous mode: only the assigned role may execute autonomously, and strictly within limits
  if (policy.mode === 'delegated_autonomous') {
    if (requesterRoleId !== policy.assignedRole) {
      return {
        decision: 'require_approval',
        allowed: false,
        requiresApproval: true,
        category: request.actionCategory,
        policyMode: policy.mode,
        requesterMemberId: member?.id || request.requesterMemberId,
        requesterRoleId,
        reasonCode: 'APPROVAL_REQUIRED_BY_POLICY',
        message: `A autonomia delegada em "${policy.label}" pertence ao cargo designado; solicitações de outras áreas exigem aprovação do CEO.`,
      };
    }

    // Enforce Sporting Director mandatory financial cap guardrail
    if (
      requesterRoleId === 'sporting_director' &&
      (request.actionCategory === 'player_signing' || request.actionCategory === 'player_sale') &&
      (policy.limits.maxFinancialValue === undefined || policy.limits.maxFinancialValue <= 0)
    ) {
      return {
        decision: 'require_approval',
        allowed: false,
        requiresApproval: true,
        category: request.actionCategory,
        policyMode: policy.mode,
        requesterMemberId: member?.id || request.requesterMemberId,
        requesterRoleId,
        reasonCode: 'DIRECTOR_FINANCIAL_CAP_REQUIRED',
        message:
          'O Diretor de Futebol não pode operar sem teto financeiro definido; operação encaminhada para aprovação do CEO.',
      };
    }

    const finVal = Math.abs(request.financialValue ?? 0);
    if (
      policy.limits.maxFinancialValue !== undefined &&
      finVal > policy.limits.maxFinancialValue
    ) {
      return {
        decision: 'require_approval',
        allowed: false,
        requiresApproval: true,
        category: request.actionCategory,
        policyMode: policy.mode,
        requesterMemberId: member?.id || request.requesterMemberId,
        requesterRoleId,
        reasonCode: 'DELEGATED_EXCEEDS_LIMITS',
        exceededLimit: {
          field: 'maxFinancialValue',
          requested: finVal,
          limit: policy.limits.maxFinancialValue,
        },
        message: `Valor (${formatMoney(finVal, false)}) excede o teto delegado de ${formatMoney(policy.limits.maxFinancialValue, false)}. Aprovação do CEO obrigatória.`,
      };
    }

    if (
      policy.limits.maxWeeklyWage !== undefined &&
      request.weeklyWage !== undefined &&
      request.weeklyWage > policy.limits.maxWeeklyWage
    ) {
      return {
        decision: 'require_approval',
        allowed: false,
        requiresApproval: true,
        category: request.actionCategory,
        policyMode: policy.mode,
        requesterMemberId: member?.id || request.requesterMemberId,
        requesterRoleId,
        reasonCode: 'DELEGATED_EXCEEDS_LIMITS',
        exceededLimit: {
          field: 'maxWeeklyWage',
          requested: request.weeklyWage,
          limit: policy.limits.maxWeeklyWage,
        },
        message: `Salário semanal (${formatMoney(request.weeklyWage, false)}) excede o teto delegado de ${formatMoney(policy.limits.maxWeeklyWage, false)}. Aprovação do CEO obrigatória.`,
      };
    }

    if (
      policy.limits.maxContractYears !== undefined &&
      request.contractYears !== undefined &&
      request.contractYears > policy.limits.maxContractYears
    ) {
      return {
        decision: 'require_approval',
        allowed: false,
        requiresApproval: true,
        category: request.actionCategory,
        policyMode: policy.mode,
        requesterMemberId: member?.id || request.requesterMemberId,
        requesterRoleId,
        reasonCode: 'DELEGATED_EXCEEDS_LIMITS',
        exceededLimit: {
          field: 'maxContractYears',
          requested: request.contractYears,
          limit: policy.limits.maxContractYears,
        },
        message: `Prazo contratual (${request.contractYears} anos) excede o limite delegado (${policy.limits.maxContractYears} anos). Aprovação do CEO obrigatória.`,
      };
    }

    return {
      decision: 'allow_execute',
      allowed: true,
      requiresApproval: false,
      category: request.actionCategory,
      policyMode: policy.mode,
      requesterMemberId: member?.id || request.requesterMemberId,
      requesterRoleId,
      reasonCode: 'DELEGATED_WITHIN_LIMITS',
      message: `Autorizado por delegação do CEO dentro dos limites definidos para "${policy.label}".`,
    };
  }

  return {
    decision: 'reject',
    allowed: false,
    requiresApproval: false,
    category: request.actionCategory,
    policyMode: policy.mode,
    requesterMemberId: member?.id || request.requesterMemberId,
    requesterRoleId,
    reasonCode: 'UNAUTHORIZED_ROLE',
    message: `Operação não autorizada para "${policy.label}".`,
  };
}

/**
 * Records an authorization check into `state.governance.authorizationLog`.
 */
export function recordAuthorizationEvent(
  state: GameState,
  request: ExecutiveActionRequest,
  result: AuthorizationResult,
): GameState {
  const migrated = state.governance ? state : migrateGovernanceState(state);
  const gov = migrated.governance!;
  const member = resolveOrganizationalMember(migrated, request.requesterMemberId);

  const entry: AuthorizationAuditEntry = {
    id: `auth_${migrated.season}_${migrated.currentRound}_${gov.authorizationLog.length + 1}_${request.actionCategory}`,
    season: migrated.season,
    round: migrated.currentRound,
    category: request.actionCategory,
    requesterMemberId: result.requesterMemberId,
    requesterName: request.requesterName || member?.name || request.requesterMemberId,
    requesterRoleId: result.requesterRoleId,
    decision: result.decision,
    reasonCode: result.reasonCode,
    financialValue: request.financialValue,
    description: request.description.slice(0, 180),
    message: result.message,
    source: request.source || 'domain',
  };

  return {
    ...migrated,
    governance: {
      ...gov,
      authorizationLog: [entry, ...gov.authorizationLog].slice(0, MAX_AUTHORIZATION_LOG),
    },
  };
}

/**
 * Archives expired pending proposals into `governance.approvalHistory` with status `expirada`.
 */
export function expireStaleProposals(state: GameState): GameState {
  const migrated = state.governance ? state : migrateGovernanceState(state);
  const gov = migrated.governance!;
  const active: ExecutiveProposal[] = [];
  const newlyExpired: ExecutiveProposal[] = [];

  for (const rawProp of migrated.proposals) {
    const prop = enrichExecutiveProposal(migrated, rawProp);
    const isPastSeason = prop.createdSeason !== undefined && prop.createdSeason < migrated.season;
    const isPastRound =
      prop.expiresRound !== undefined && migrated.currentRound > prop.expiresRound;

    if (isPastSeason || isPastRound) {
      const historyEntry: ApprovalDecisionHistoryEntry = {
        season: migrated.season,
        round: migrated.currentRound,
        status: 'expirada',
        decidedByMemberId: 'system',
        decidedByName: 'Calendário do Clube',
        note: 'Prazo de resposta encerrado sem decisão do CEO.',
      };
      newlyExpired.push({
        ...prop,
        status: 'expirada',
        decisionHistory: [...(prop.decisionHistory || []), historyEntry],
      });
    } else {
      active.push(prop);
    }
  }

  if (newlyExpired.length === 0) return migrated;

  return {
    ...migrated,
    proposals: active,
    governance: {
      ...gov,
      approvalHistory: [...newlyExpired, ...gov.approvalHistory].slice(0, MAX_APPROVAL_HISTORY),
    },
  };
}

/**
 * Submits a new approval request into the single unified `state.proposals` queue
 * without duplicating an existing pending or already-executed proposal ID.
 */
export function submitApprovalRequest(
  state: GameState,
  proposal: ExecutiveProposal,
): GameState {
  const migrated = state.governance ? state : migrateGovernanceState(state);
  if (
    hasProposalBeenExecuted(migrated, proposal.id) ||
    migrated.proposals.some((p) => p.id === proposal.id)
  ) {
    return migrated;
  }

  const enriched = enrichExecutiveProposal(migrated, {
    ...proposal,
    status: 'pendente',
  });

  return {
    ...migrated,
    proposals: [enriched, ...migrated.proposals],
  };
}

/**
 * Records the resolution (executed, rejected, or cancelled) of a unified approval proposal
 * and updates idempotency tracking (`executedProposalIds`) and CEO decision history.
 */
export function recordProposalResolution(
  state: GameState,
  proposal: ExecutiveProposal,
  params: {
    status: Extract<ApprovalRequestStatus, 'executada' | 'rejeitada' | 'cancelada'>;
    decidedByMemberId?: string;
    decidedByName?: string;
    note: string;
    executionResult?: ApprovalExecutionResult;
  },
): GameState {
  const migrated = state.governance ? state : migrateGovernanceState(state);
  const gov = migrated.governance!;
  const enriched = enrichExecutiveProposal(migrated, proposal);

  const actorId = params.decidedByMemberId || ORG_MEMBER_IDS.ceo;
  const actorName = params.decidedByName || gov.ceoIdentity.name;

  const historyEntry: ApprovalDecisionHistoryEntry = {
    season: migrated.season,
    round: migrated.currentRound,
    status: params.status,
    decidedByMemberId: actorId,
    decidedByName: actorName,
    note: params.note,
  };

  const resolvedRecord: ExecutiveProposal = {
    ...enriched,
    status: params.status,
    decisionHistory: [...(enriched.decisionHistory || []), historyEntry],
    executionResult: params.executionResult ?? enriched.executionResult,
  };

  const nextExecutedIds =
    params.status === 'executada'
      ? Array.from(new Set([...gov.executedProposalIds, proposal.id]))
      : gov.executedProposalIds;

  const ceoDecision: GovernanceCEODecisionRecord = {
    id: `ceo_dec_${migrated.season}_${migrated.currentRound}_${proposal.id}`,
    season: migrated.season,
    round: migrated.currentRound,
    category: enriched.decisionCategory || 'institutional_recommendations',
    summary: `${enriched.title} (${enriched.senderRole}) — ${
      params.status === 'executada'
        ? 'aprovada e executada'
        : params.status === 'rejeitada'
          ? 'rejeitada'
          : 'cancelada'
    }`,
    outcome: params.status === 'executada' ? 'executada' : 'rejeitada',
    financialImpact: enriched.financialImpact,
  };

  const nextHistory = [
    resolvedRecord,
    ...gov.approvalHistory.filter((item) => item.id !== proposal.id),
  ].slice(0, MAX_APPROVAL_HISTORY);

  return {
    ...migrated,
    proposals: migrated.proposals.filter((p) => p.id !== proposal.id),
    governance: {
      ...gov,
      approvalHistory: nextHistory,
      executedProposalIds: nextExecutedIds,
      recentCEODecisions: [ceoDecision, ...gov.recentCEODecisions].slice(0, MAX_CEO_DECISIONS),
    },
  };
}

/**
 * Records a direct CEO domain decision (e.g. hiring coach, infrastructure upgrade)
 * into `governance.recentCEODecisions`.
 */
export function recordDirectCEODecision(
  state: GameState,
  params: {
    category: GovernanceDecisionCategory;
    summary: string;
    financialImpact?: number;
  },
): GameState {
  const migrated = state.governance ? state : migrateGovernanceState(state);
  const gov = migrated.governance!;
  const record: GovernanceCEODecisionRecord = {
    id: `ceo_dir_${migrated.season}_${migrated.currentRound}_${gov.recentCEODecisions.length + 1}`,
    season: migrated.season,
    round: migrated.currentRound,
    category: params.category,
    summary: params.summary.slice(0, 200),
    outcome: 'executada',
    financialImpact: params.financialImpact,
  };
  return {
    ...migrated,
    governance: {
      ...gov,
      recentCEODecisions: [record, ...gov.recentCEODecisions].slice(0, MAX_CEO_DECISIONS),
    },
  };
}

// ============================================================================
// AI GOVERNANCE CONTEXT BUILDER (Shared across presidentAI, staffAI, playerAI, pressAI)
// ============================================================================

export interface GovernanceAIContext {
  ceoName: string;
  ceoTitle: string;
  clubName: string;
  actor: {
    memberId: string;
    name: string;
    roleId: OrganizationalRoleId;
    roleLabel: string;
    departmentLabel: string;
    advisoryOnly: boolean;
  } | null;
  competencies: {
    canExecuteDirectly: string[];
    requiresCEOApproval: string[];
    outsideScope: string[];
  };
  configuredLimits: string[];
  pendingApprovals: Array<{
    id: string;
    title: string;
    category: GovernanceDecisionCategory;
    department: GovernanceDepartment;
    senderName: string;
    financialImpact: number;
    expiresRound?: number;
  }>;
  recentCEODecisions: Array<{
    season: number;
    round: number;
    summary: string;
    outcome: GovernanceCEODecisionRecord['outcome'];
  }>;
  hierarchyRule: string;
}

/**
 * Builds a structured governance context snapshot for any AI agent or dialogue system.
 * Keeps authority rules centralized in domain code (never duplicated in prompts).
 */
export function buildGovernanceAIContext(
  state: GameState,
  actorIdentifier?: string,
): GovernanceAIContext {
  const migrated = state.governance ? state : migrateGovernanceState(state);
  const gov = migrated.governance!;
  const club = migrated.clubs[migrated.userClubId];
  const actorMember = actorIdentifier
    ? resolveOrganizationalMember(migrated, actorIdentifier)
    : null;

  const canExecuteDirectly: string[] = [];
  const requiresCEOApproval: string[] = [];
  const outsideScope: string[] = [];
  const configuredLimits: string[] = [];

  (Object.values(gov.policies) as AuthorityPolicy[]).forEach((policy) => {
    if (policy.limits.maxFinancialValue !== undefined) {
      configuredLimits.push(
        `${policy.label}: teto financeiro ${formatMoney(policy.limits.maxFinancialValue, false)}`,
      );
    } else if (policy.limits.maxWeeklyWage !== undefined) {
      configuredLimits.push(
        `${policy.label}: teto salarial ${formatMoney(policy.limits.maxWeeklyWage, false)}/sem`,
      );
    }

    if (!actorMember) return;
    const probe = authorizeExecutiveAction(migrated, {
      actionCategory: policy.category,
      requesterMemberId: actorMember.id,
      description: `Consulta de competência: ${policy.label}`,
      financialValue: 0,
      source: 'ai',
    });

    if (probe.decision === 'allow_execute') {
      canExecuteDirectly.push(policy.label);
    } else if (probe.decision === 'require_approval') {
      requiresCEOApproval.push(policy.label);
    } else {
      outsideScope.push(policy.label);
    }
  });

  const pendingApprovals = (migrated.proposals || []).slice(0, 6).map((p) => {
    const enr = enrichExecutiveProposal(migrated, p);
    return {
      id: enr.id,
      title: enr.title,
      category: enr.decisionCategory || 'institutional_recommendations',
      department: enr.department || 'futebol',
      senderName: enr.senderName,
      financialImpact: enr.financialImpact ?? -enr.cost,
      expiresRound: enr.expiresRound,
    };
  });

  const recentCEODecisions = gov.recentCEODecisions.slice(0, 5).map((d) => ({
    season: d.season,
    round: d.round,
    summary: d.summary,
    outcome: d.outcome,
  }));

  const hierarchyRule = actorMember?.advisoryOnly
    ? `${gov.ceoIdentity.name} é o ${gov.ceoIdentity.title} do ${club?.name || 'clube'}. Você ocupa papel estritamente consultivo (${actorMember.roleLabel}): pode opinar, cobrar resultados, discordar e sugerir rumos, mas NUNCA aprova, veta ou controla decisões do CEO.`
    : `${gov.ceoIdentity.name} é o ${gov.ceoIdentity.title} do ${club?.name || 'clube'}, autoridade máxima administrativa. O treinador principal detém competência esportiva em campo, mas não tem autoridade administrativa.`;

  return {
    ceoName: gov.ceoIdentity.name,
    ceoTitle: gov.ceoIdentity.title,
    clubName: club?.name || 'Clube',
    actor: actorMember
      ? {
          memberId: actorMember.id,
          name: actorMember.name,
          roleId: actorMember.roleId,
          roleLabel: actorMember.roleLabel,
          departmentLabel: DEPARTMENT_LABELS[actorMember.department],
          advisoryOnly: actorMember.advisoryOnly,
        }
      : null,
    competencies: {
      canExecuteDirectly,
      requiresCEOApproval,
      outsideScope,
    },
    configuredLimits: configuredLimits.slice(0, 5),
    pendingApprovals,
    recentCEODecisions,
    hierarchyRule,
  };
}

/**
 * Formats a compact, token-budget-friendly governance block for AI prompts.
 */
export function formatGovernanceContextForPrompt(
  state: GameState,
  actorIdentifier?: string,
): string {
  const ctx = buildGovernanceAIContext(state, actorIdentifier);
  const lines: string[] = [
    `[GOVERNANÇA DO CLUBE]`,
    `Liderança: ${ctx.ceoName} (${ctx.ceoTitle} do ${ctx.clubName}).`,
    `Regra institucional: ${ctx.hierarchyRule}`,
  ];

  if (ctx.actor) {
    lines.push(
      `Seu cargo: ${ctx.actor.roleLabel} (${ctx.actor.departmentLabel})${
        ctx.actor.advisoryOnly ? ' [CARÁTER CONSULTIVO]' : ''
      }.`,
    );
    if (ctx.competencies.canExecuteDirectly.length > 0) {
      lines.push(`Autonomia direta: ${ctx.competencies.canExecuteDirectly.join(', ')}.`);
    }
    if (ctx.competencies.requiresCEOApproval.length > 0) {
      lines.push(`Depende de aprovação do CEO: ${ctx.competencies.requiresCEOApproval.join(', ')}.`);
    }
    if (ctx.competencies.outsideScope.length > 0) {
      lines.push(`Fora da sua alçada: ${ctx.competencies.outsideScope.slice(0, 4).join(', ')}.`);
    }
  }

  if (ctx.configuredLimits.length > 0) {
    lines.push(`Limites vigentes: ${ctx.configuredLimits.slice(0, 3).join(' | ')}.`);
  }

  if (ctx.pendingApprovals.length > 0) {
    lines.push(
      `Aprovações pendentes na mesa do CEO (${ctx.pendingApprovals.length}): ${ctx.pendingApprovals
        .slice(0, 3)
        .map((p) => `"${p.title}" (${p.senderName})`)
        .join('; ')}.`,
    );
  } else {
    lines.push(`Aprovações pendentes na mesa do CEO: nenhuma no momento.`);
  }

  if (ctx.recentCEODecisions.length > 0) {
    lines.push(
      `Decisões recentes do CEO: ${ctx.recentCEODecisions
        .slice(0, 3)
        .map((d) => `[T${d.season}R${d.round}] ${d.summary}`)
        .join(' | ')}.`,
    );
  }

  return lines.join('\n');
}
