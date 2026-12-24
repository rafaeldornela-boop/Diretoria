import {
  Club,
  ClubEmployee,
  ClubStaffCoach,
  ExecutiveProposal,
  GameState,
  OwnerAsset,
  OwnerProfile,
  Player,
  Position,
  TownProjects,
  TownState,
} from '../types/game';
import {
  calculateMarketValue,
  calculateWeeklyWage,
  emptySeasonStats,
} from '../data/worldDatabase';
import { generatePersonNameForNationality } from '../data/nameDatabase';
import {
  computeHiddenOverallFromAttributes,
  createSeededRng,
  derivePositionalIdentity,
  generateCoherentPersonalityAndTraits,
  generateSpecializedAttributes,
  inferPlayingProfile,
  mapProfileToTacticalRole,
  potentialToBand,
  sampleProceduralPlayerLevel,
} from './playerIdentityEngine';
import {
  autoPickBestLineup,
  canClubReleaseSeniorGoalkeeper,
  canClubReleaseSeniorPlayer,
} from './tacticsEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';
import { ensurePlayerPhysicalProfile } from './injuryEngine';
import {
  getClubYouthPlayers,
  getYouthObservableAssessment,
  promoteYouthPlayerToSenior,
  syncClubYouthAcademyWithFacilities,
} from './youthAcademyEngine';
import { syncClubCaptureNetwork } from './regionalCaptureEngine';
import {
  createCoachHiringNewsArticle,
  createConversationNewsArticle,
  createTownUpgradeNewsArticle,
  createTransferNewsArticle,
  prependNewsArticles,
} from './newsEngine';
import {
  DEFAULT_CEO_TITLE,
  ORG_MEMBER_IDS,
  authorizeExecutiveAction,
  createDefaultYouthDirector,
  enrichExecutiveProposal,
  getCanonicalSportingDirector,
  hasProposalBeenExecuted,
  migrateGovernanceState,
  recordAuthorizationEvent,
  recordDirectCEODecision,
  recordProposalResolution,
} from './governanceEngine';
import {
  appendCareerMilestone,
  appendTransferEvent,
  applyPermanentTransferWithEcosystem,
  classifyClubOriginTier,
  recomputeFormativeWeights,
} from './footballEcosystemEngine';
import {
  generateProceduralInitialCoach,
  generateProceduralInitialStaff,
  getCoachSeveranceFee,
} from './staffMarketEngine';
import {
  deriveCoachCompetencies,
  deriveCoachPersonalityTraits,
  ensureCoachCompetencies,
  ensureCoachPersonalityTraits,
} from './coachDecisionInfrastructure';

export const TOWN_TIER_LABELS: Record<TownState['tier'], string> = {
  1: 'Vila Local',
  2: 'Cidade Pequena',
  3: 'Polo Regional',
  4: 'Grande Cidade',
  5: 'Metrópole do Futebol',
};

export const TOWN_PROJECT_META: Array<{
  key: keyof TownProjects;
  name: string;
  effect: string;
  baseCost: number;
}> = [
  {
    key: 'stadium',
    name: 'Expansão do Estádio Municipal',
    effect: 'Aumenta a capacidade das arquibancadas e a renda de bilheteria em jogos em casa.',
    baseCost: 1_200_000,
  },
  {
    key: 'commerce',
    name: 'Polo Comercial & Patrocinadores',
    effect: 'Aquece a economia da cidade, elevando a população e o patrocínio semanal do clube.',
    baseCost: 900_000,
  },
  {
    key: 'transport',
    name: 'Mobilidade Urbana & Acesso',
    effect: 'Melhora o fluxo de torcedores, ampliando a taxa de ocupação do estádio.',
    baseCost: 750_000,
  },
  {
    key: 'communityYouth',
    name: 'Escolinhas Comunitárias da Cidade',
    effect: 'Revela jovens promessas da própria cidade com maior potencial técnico.',
    baseCost: 850_000,
  },
  {
    key: 'healthPark',
    name: 'Parque Esportivo & Saúde Pública',
    effect: 'Aumenta a felicidade dos cidadãos e melhora a recuperação física do elenco.',
    baseCost: 700_000,
  },
];

export const INITIAL_OWNER_ASSETS: OwnerAsset[] = [
  {
    id: 'asset_apt',
    name: 'Apartamento no Centro',
    category: 'Imóvel',
    cost: 650_000,
    weeklyPassiveIncome: 4_500,
    prestigeBonus: 2,
    owned: false,
  },
  {
    id: 'asset_car',
    name: 'SUV Executivo Blindado',
    category: 'Veículo',
    cost: 420_000,
    weeklyPassiveIncome: 0,
    prestigeBonus: 3,
    owned: false,
  },
  {
    id: 'asset_bistro',
    name: 'Churrascaria da Torcida',
    category: 'Negócio',
    cost: 1_400_000,
    weeklyPassiveIncome: 18_000,
    prestigeBonus: 5,
    owned: false,
  },
  {
    id: 'asset_farm',
    name: 'Haras & Fazenda Regional',
    category: 'Imóvel',
    cost: 3_200_000,
    weeklyPassiveIncome: 34_000,
    prestigeBonus: 8,
    owned: false,
  },
  {
    id: 'asset_penthouse',
    name: 'Cobertura Beira-Mar',
    category: 'Imóvel',
    cost: 6_800_000,
    weeklyPassiveIncome: 55_000,
    prestigeBonus: 14,
    owned: false,
  },
];

export const AVAILABLE_COACHES: ClubStaffCoach[] = [
  {
    name: 'Rafael Guanaes',
    style: 'Posse & Base',
    rating: 82,
    preferredFormation: '4-2-3-1',
    weeklyWage: 58_000,
    competencies: deriveCoachCompetencies({
      name: 'Rafael Guanaes',
      style: 'Posse & Base',
      rating: 82,
      isInterim: false,
    }),
    personalityTraits: deriveCoachPersonalityTraits({
      name: 'Rafael Guanaes',
      style: 'Posse & Base',
      rating: 82,
      isInterim: false,
    }),
  },
  {
    name: 'Rogério Ceni',
    style: 'Ofensivo',
    rating: 84,
    preferredFormation: '4-3-3',
    weeklyWage: 85_000,
    competencies: deriveCoachCompetencies({
      name: 'Rogério Ceni',
      style: 'Ofensivo',
      rating: 84,
      isInterim: false,
    }),
    personalityTraits: deriveCoachPersonalityTraits({
      name: 'Rogério Ceni',
      style: 'Ofensivo',
      rating: 84,
      isInterim: false,
    }),
  },
  {
    name: 'Filipe Luís',
    style: 'Ofensivo',
    rating: 86,
    preferredFormation: '4-2-3-1',
    weeklyWage: 110_000,
    competencies: deriveCoachCompetencies({
      name: 'Filipe Luís',
      style: 'Ofensivo',
      rating: 86,
      isInterim: false,
    }),
    personalityTraits: deriveCoachPersonalityTraits({
      name: 'Filipe Luís',
      style: 'Ofensivo',
      rating: 86,
      isInterim: false,
    }),
  },
  {
    name: 'Léo Condé',
    style: 'Equilibrado',
    rating: 76,
    preferredFormation: '4-4-2',
    weeklyWage: 32_000,
    competencies: deriveCoachCompetencies({
      name: 'Léo Condé',
      style: 'Equilibrado',
      rating: 76,
      isInterim: false,
    }),
    personalityTraits: deriveCoachPersonalityTraits({
      name: 'Léo Condé',
      style: 'Equilibrado',
      rating: 76,
      isInterim: false,
    }),
  },
  {
    name: 'Itamar Schülle',
    style: 'Defesa Sólida',
    rating: 72,
    preferredFormation: '5-3-2',
    weeklyWage: 18_000,
    competencies: deriveCoachCompetencies({
      name: 'Itamar Schülle',
      style: 'Defesa Sólida',
      rating: 72,
      isInterim: false,
    }),
    personalityTraits: deriveCoachPersonalityTraits({
      name: 'Itamar Schülle',
      style: 'Defesa Sólida',
      rating: 72,
      isInterim: false,
    }),
  },
];

export function computeTownTier(projects: TownProjects): TownState['tier'] {
  const avg =
    (projects.stadium +
      projects.commerce +
      projects.transport +
      projects.communityYouth +
      projects.healthPark) /
    5;
  if (avg >= 4.4) return 5;
  if (avg >= 3.5) return 4;
  if (avg >= 2.6) return 3;
  if (avg >= 1.7) return 2;
  return 1;
}

export function createInitialClubStaff(
  isLowerTier: boolean,
  seed: number | string = 'default_staff',
  excludedNames: string[] = [],
  clubReputation?: number,
): ClubEmployee[] {
  return generateProceduralInitialStaff(isLowerTier, seed, excludedNames, clubReputation);
}

const TOWN_MAYOR_NAMES = [
  'Prefeita Helena Duarte',
  'Prefeito Marcos Vinícius Rocha',
  'Prefeita Patrícia Vasconcelos',
  'Prefeito Cláudio Mendonça',
  'Prefeita Renata Alencar',
  'Prefeito Gilberto Peixoto',
  'Prefeita Simone Magalhães',
  'Prefeito Augusto Lacerda',
];

const TOWN_FAN_LEADER_NAMES = [
  'Beto "Bandeirão"',
  'Zé "Tamborim"',
  'Carla "Arquibancada"',
  'Toninho "Camisa 12"',
  'Duda "Bateria"',
  'Gerson "Mosaico"',
  'Nando "Caldeirão"',
  'Lúcia "Faixa"',
];

const TOWN_TYCOON_NAMES = [
  'Roberto Fonseca',
  'Henrique Drummond',
  'Márcia Bastos',
  'Antônio Guimarães',
  'Eduardo Queiroz',
  'Beatriz Pacheco',
  'Sérgio Cavalcanti',
  'Fernando Camargo',
];

export function createInitialTownAndOwner(
  club: Club,
  ownerName = 'Carlos Eduardo',
  worldSeed?: number,
): { town: TownState; owner: OwnerProfile } {
  const isLowerTier = club.leagueId === 'br_d' || club.leagueId === 'br_c';
  const effectiveSeed = worldSeed ?? 2026;
  const townRng = createSeededRng(`town_npcs_${club.id}_${effectiveSeed}`);
  const pickNpc = (pool: string[]) => pool[Math.floor(townRng() * pool.length) % pool.length];

  const baseLvl = club.isCustomHometown
    ? 1
    : club.leagueId === 'br_d'
      ? 1
      : club.leagueId === 'br_c'
        ? 2
        : club.leagueId === 'br_b'
          ? 3
          : 4;

  const projects: TownProjects = {
    stadium: baseLvl,
    commerce: baseLvl,
    transport: baseLvl,
    communityYouth: baseLvl,
    healthPark: baseLvl,
  };

  const basePop =
    baseLvl === 1
      ? 55_000
      : baseLvl === 2
        ? 240_000
        : baseLvl === 3
          ? 850_000
          : 2_600_000;

  const cleanOwnerName = ownerName.trim() || 'CEO';
  const defaultCoach = generateProceduralInitialCoach(
    club,
    `${club.id}_${effectiveSeed}`,
    [cleanOwnerName],
  );
  const staff = createInitialClubStaff(
    isLowerTier,
    `${club.id}_${effectiveSeed}`,
    [cleanOwnerName, defaultCoach.name],
    club.reputation,
  );
  const canonicalDirector = staff[0];

  const town: TownState = {
    cityName: club.city || 'São Paulo',
    stateCode: club.stateCode || 'BR',
    tier: computeTownTier(projects),
    population: basePop,
    happiness: 68,
    projects,
    npcs: [
      {
        id: 'npc_mayor',
        name: pickNpc(TOWN_MAYOR_NAMES),
        role: 'Prefeito(a)',
        approval: 65,
        perkSummary: 'Aprovação >= 75 concede 15% de desconto em obras na cidade.',
      },
      {
        id: 'npc_fans',
        name: pickNpc(TOWN_FAN_LEADER_NAMES),
        role: 'Líder da Torcida',
        approval: 72,
        perkSummary: 'Aprovação alta eleva a ocupação do estádio e o fator casa.',
      },
      {
        id: 'npc_director',
        name: canonicalDirector.name,
        role: 'Diretor de Futebol',
        approval: 74,
        perkSummary: 'Indica oportunidades de mercado e renovações na Mesa do CEO.',
      },
      {
        id: 'npc_tycoon',
        name: pickNpc(TOWN_TYCOON_NAMES),
        role: 'Empresário Local',
        approval: 62,
        perkSummary: 'Traz patrocínios regionais extras conforme a cidade evolui.',
      },
    ],
  };

  const owner: OwnerProfile = {
    name: cleanOwnerName,
    roleTitle: DEFAULT_CEO_TITLE,
    age: 34,
    generation: 1,
    personalWealth: club.isCustomHometown ? 1_200_000 : 2_400_000,
    weeklyDividend: isLowerTier ? 18_000 : 65_000,
    married: true,
    spouseName: 'Camila',
    heirs: [
      {
        id: 'heir_1',
        name: 'Lucas Filho',
        age: 14,
        ambition: 'Promessa da Base',
        talent: 84,
      },
      {
        id: 'heir_2',
        name: 'Sofia',
        age: 11,
        ambition: 'Gestor do Clube',
        talent: 88,
      },
    ],
    assets: INITIAL_OWNER_ASSETS.map((a) => ({ ...a })),
    delegateLineupToCoach: true,
    coach: defaultCoach,
    sportingDirector: {
      name: canonicalDirector.name,
      rating: canonicalDirector.rating,
      specialty: canonicalDirector.specialty,
      weeklyWage: canonicalDirector.weeklyWage,
    },
    staff,
    vacantStaffRoles: [],
  };

  return { town, owner };
}

export function getTownUpgradeCost(
  key: keyof TownProjects,
  currentLevel: number,
  mayorApproval: number,
): number {
  const meta = TOWN_PROJECT_META.find((m) => m.key === key)!;
  const discount = mayorApproval >= 75 ? 0.85 : 1.0;
  return Math.round((meta.baseCost * currentLevel * currentLevel * discount) / 50_000) * 50_000;
}

export function upgradeTownProject(
  state: GameState,
  key: keyof TownProjects,
  options?: { requesterMemberId?: string },
): GameState {
  const club = state.clubs[state.userClubId];
  const currentLvl = state.town.projects[key];
  if (currentLvl >= 5) return state;

  const mayor = state.town.npcs.find((n) => n.id === 'npc_mayor');
  const cost = getTownUpgradeCost(key, currentLvl, mayor?.approval || 60);
  const meta = TOWN_PROJECT_META.find((m) => m.key === key)!;

  const authRequest = {
    actionCategory: 'infrastructure_investment' as const,
    requesterMemberId: options?.requesterMemberId || ORG_MEMBER_IDS.ceo,
    description: `Investimento em infraestrutura: ${meta.name} (Nível ${currentLvl + 1})`,
    financialValue: cost,
    source: 'domain' as const,
  };
  const auth = authorizeExecutiveAction(state, authRequest);
  const auditedState = recordAuthorizationEvent(state, authRequest, auth);
  if (!auth.allowed) {
    return auditedState;
  }

  if (club.balance < cost) return auditedState;

  const nextProjects: TownProjects = {
    ...auditedState.town.projects,
    [key]: currentLvl + 1,
  };
  const nextTier = computeTownTier(nextProjects);
  const popGain = key === 'commerce' ? 145_000 * currentLvl : 55_000 * currentLvl;

  let nextStadiumCap = club.stadiumCapacity;
  let nextSponsor = club.sponsorWeekly;
  let nextYouthFacility = club.facilities.youth;

  if (key === 'stadium') {
    nextStadiumCap = Math.min(82_000, club.stadiumCapacity + (currentLvl <= 2 ? 7_500 : 12_000));
  } else if (key === 'commerce') {
    nextSponsor = Math.round(club.sponsorWeekly * 1.22);
  } else if (key === 'communityYouth') {
    nextYouthFacility = Math.min(5, club.facilities.youth + 1);
  }

  const nextTown: TownState = {
    ...auditedState.town,
    tier: nextTier,
    population: auditedState.town.population + popGain,
    happiness: Math.min(100, auditedState.town.happiness + (key === 'healthPark' ? 8 : 4)),
    projects: nextProjects,
    npcs: auditedState.town.npcs.map((n) => ({
      ...n,
      approval: Math.min(100, n.approval + (n.id === 'npc_mayor' || n.id === 'npc_fans' ? 6 : 3)),
    })),
  };

  const updatedClubRecord = syncClubCaptureNetwork(
    syncClubYouthAcademyWithFacilities({
      ...club,
      balance: club.balance - cost,
      stadiumCapacity: nextStadiumCap,
      sponsorWeekly: nextSponsor,
      reputation: Math.min(96, club.reputation + 1),
      facilities: {
        ...club.facilities,
        youth: nextYouthFacility,
      },
    }),
    nextTown,
    auditedState.season,
  );

  const nextState: GameState = {
    ...auditedState,
    clubs: {
      ...auditedState.clubs,
      [club.id]: updatedClubRecord,
    },
    town: nextTown,
    finances: [
      {
        id: `fin_town_${key}_${Date.now()}`,
        round: auditedState.currentRound,
        season: auditedState.season,
        category: 'Cidade & Obras',
        description: `${meta.name} (Nível ${currentLvl + 1}) em ${auditedState.town.cityName}`,
        amount: -cost,
      },
      ...auditedState.finances,
    ],
    newsFeed: prependNewsArticles(auditedState.newsFeed, [
      createTownUpgradeNewsArticle(auditedState, meta.name, currentLvl + 1, cost),
    ]),
  };

  return recordDirectCEODecision(nextState, {
    category: 'infrastructure_investment',
    summary: `Obra aprovada: ${meta.name} (Nível ${currentLvl + 1}) em ${auditedState.town.cityName}.`,
    financialImpact: -cost,
  });
}

export function generateRoundProposals(state: GameState): ExecutiveProposal[] {
  const club = state.clubs[state.userClubId];
  const proposals: ExecutiveProposal[] = [];

  // 1. Sporting Director recommends an affordable target player
  const allPlayers = Object.values(state.players);
  const seniorSquadByClub = new Map<string, Player[]>();
  for (const sp of allPlayers) {
    if (!sp.clubId || !isSeniorSquadPlayer(sp)) continue;
    let squad = seniorSquadByClub.get(sp.clubId);
    if (!squad) {
      squad = [];
      seniorSquadByClub.set(sp.clubId, squad);
    }
    squad.push(sp);
  }

  const maxTransferCost = Math.max(club.transferBudget * 1.15, 1_500_000);
  const minOverall = Math.max(60, club.reputation - 12);
  const affordable = allPlayers
    .filter((p) => {
      if (
        !isSeniorSquadPlayer(p) ||
        p.activeLoan ||
        p.clubId === club.id ||
        p.marketValue > maxTransferCost ||
        p.overall < minOverall
      ) {
        return false;
      }
      if (p.clubId) {
        const sellerSquad = seniorSquadByClub.get(p.clubId) ?? [];
        if (
          !canClubReleaseSeniorPlayer(sellerSquad, p, state.currentRound, state.season).allowed ||
          !canClubReleaseSeniorGoalkeeper(sellerSquad, p, state.currentRound, state.season).allowed
        ) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => b.potential - a.potential);

  const pickTarget = affordable[state.currentRound % Math.max(1, affordable.length)];
  if (pickTarget) {
    const canonicalDirector = getCanonicalSportingDirector(state);
    const bargainFee = Math.round(pickTarget.marketValue * 0.88);
    const potBand = potentialToBand(pickTarget.potential, pickTarget.age);
    proposals.push({
      id: `prop_tr_${state.season}_${state.currentRound}_${pickTarget.id}`,
      round: state.currentRound,
      type: 'transfer_recommendation',
      senderName: canonicalDirector.name,
      senderRole: 'Diretor de Futebol',
      title: `Oportunidade de Mercado: ${pickTarget.name} (${pickTarget.position})`,
      description: `Negociei condições especiais por ${pickTarget.name} (${pickTarget.age} anos · ${pickTarget.playingProfile} · projeção: ${potBand}). Se o senhor aprovar, fechamos hoje com desconto.`,
      cost: bargainFee,
      playerId: pickTarget.id,
      npcId: 'npc_director',
      npcApprovalDelta: 5,
    });
  }

  // 2. Alternating City Event / Local Sponsor / Local Youth Gem
  const cycle = (state.currentRound + state.season) % 3;
  if (cycle === 0) {
    const bonus = Math.round(Math.max(250_000, club.sponsorWeekly * 3.5));
    const weeklyBoost = Math.round(Math.max(18_000, club.sponsorWeekly * 0.08));
    proposals.push({
      id: `prop_spon_${state.season}_${state.currentRound}`,
      round: state.currentRound,
      type: 'sponsor_deal',
      senderName: 'Roberto Fonseca',
      senderRole: 'Empresário Local',
      title: `Patrocínio Regional de ${state.town.cityName}`,
      description: `Empresas de ${state.town.cityName} querem estampar a marca na manga do uniforme com luvas imediatas e aumento semanal no patrocínio.`,
      cost: -bonus,
      sponsorWeeklyBonus: weeklyBoost,
      npcId: 'npc_tycoon',
      npcApprovalDelta: 6,
      fanApprovalDelta: -1,
    });
  } else if (cycle === 1) {
    const cost = Math.round(Math.max(120_000, club.balance * 0.03));
    proposals.push({
      id: `prop_city_${state.season}_${state.currentRound}`,
      round: state.currentRound,
      type: 'city_event',
      senderName: 'Prefeita Helena Duarte',
      senderRole: 'Prefeito(a)',
      title: `Festival do Futebol Comunitário em ${state.town.cityName}`,
      description: `Parceria entre o clube e a prefeitura para revitalizar quadras de bairro e atrair novos torcedores ao ${club.stadiumName}.`,
      cost,
      npcId: 'npc_mayor',
      npcApprovalDelta: 9,
      fanApprovalDelta: 7,
      populationDelta: 22_000,
    });
  } else {
    // Prefer recommending an actual standout from the club's own Youth Academy (aged 16+)
    const academyCandidates = getClubYouthPlayers(state.players, club.id)
      .filter((p) => p.age >= 16)
      .sort((a, b) => {
        const scoreA = a.overall + (a.youthCategory === 'sub20' ? 5 : a.youthCategory === 'sub18' ? 3 : 0);
        const scoreB = b.overall + (b.youthCategory === 'sub20' ? 5 : b.youthCategory === 'sub18' ? 3 : 0);
        return scoreB - scoreA;
      });
    const standout = academyCandidates[0];

    if (standout) {
      const obs = getYouthObservableAssessment(standout, club, state.season);
      const catLabel =
        standout.youthCategory === 'sub20'
          ? 'Sub-20'
          : standout.youthCategory === 'sub18'
            ? 'Sub-18'
            : 'Sub-17';
      proposals.push({
        id: `prop_youth_${state.season}_${state.currentRound}_${standout.id}`,
        round: state.currentRound,
        type: 'youth_promotion',
        senderName: state.owner.coach.name,
        senderRole: 'Treinador Principal',
        title: `Base em destaque: Promover ${standout.name} (${catLabel})`,
        description: `${standout.name} (${standout.age} anos · ${standout.position} · ${standout.playingProfile} · projeção estimada: ${obs.estimatedPotentialBand}) se destacou na equipe ${catLabel}. Aprova a promoção definitiva ao elenco profissional?`,
        cost: 0,
        playerId: standout.id,
        npcId: 'npc_fans',
        npcApprovalDelta: 7,
      });
    } else {
      const rng = createSeededRng(`youth_${club.id}_${state.season}_${state.currentRound}_${Object.keys(state.players).length}`);
      const positions: Position[] = ['ATA', 'MEI', 'PD', 'PE', 'MC', 'ZAG', 'VOL', 'LD', 'LE', 'GOL'];
      const pos = positions[Math.floor(rng() * positions.length)];
      const firstNames = ['Cauã', 'Enzo', 'Gabriel', 'Matheus', 'Ryan', 'Kauê', 'Vitor', 'Pedro', 'Yuri', 'Breno', 'Luan'];
      const lastNames = ['Oliveira', 'Silva', 'Pereira', 'Mendes', 'Almeida', 'Cardoso', 'Souza', 'Costa', 'Batista', 'Farias'];
      const youthName = `${firstNames[Math.floor(rng() * firstNames.length)]} ${lastNames[Math.floor(rng() * lastNames.length)]}`;
      const leagueTier = state.leagues.find((l) => l.id === club.leagueId)?.tier ?? 3;
      const sampled = sampleProceduralPlayerLevel(Math.max(1, leagueTier - (state.town.projects.communityYouth >= 4 ? 1 : 0)), 17, rng);
      const targetLevel = Math.min(74, Math.max(52, sampled.level + Math.floor(state.town.projects.communityYouth * 1.4)));
      const attrs = generateSpecializedAttributes(pos, targetLevel, rng);
      const baseOvr = computeHiddenOverallFromAttributes(pos, attrs);
      const pot = Math.min(93, Math.max(baseOvr + 4, sampled.potential + Math.floor(state.town.projects.communityYouth * 0.8)));
      const playingProfile = inferPlayingProfile(pos, attrs);
      const { secondaryPositions } = derivePositionalIdentity(pos, attrs, rng);
      const { personality, specialTraits, ambition } = generateCoherentPersonalityAndTraits({
        age: 17,
        hiddenLevel: baseOvr,
        potential: pot,
        position: pos,
        attributes: attrs,
        isHomegrown: true,
        leagueTier,
        rng,
      });
      const potBand = potentialToBand(pot, 17);

      proposals.push({
        id: `prop_youth_${state.season}_${state.currentRound}`,
        round: state.currentRound,
        type: 'youth_promotion',
        senderName: state.owner.coach.name,
        senderRole: 'Treinador Principal',
        title: `Joia de ${state.town.cityName}: Promover ${youthName}`,
        description: `Garoto de 17 anos revelado nas escolinhas de ${state.town.cityName} (${playingProfile} · projeção: ${potBand}) está chamando atenção nos treinos. Aprova a assinatura do contrato profissional?`,
        cost: 80_000,
        youthCandidate: {
          name: youthName,
          position: pos,
          age: 17,
          overall: baseOvr,
          potential: pot,
          playingProfile,
          potentialBand: potBand,
          specialTraits,
          ambition,
          personality,
          attributes: attrs,
          secondaryPositions,
        },
        npcId: 'npc_fans',
        npcApprovalDelta: 7,
      });
    }
  }

  return proposals.map((p) => enrichExecutiveProposal(state, p));
}

export function resolveExecutiveProposal(
  state: GameState,
  proposalId: string,
  approve: boolean,
  options?: { requesterMemberId?: string },
): GameState {
  // Idempotency invariant: an approved/executed proposal can NEVER execute twice
  if (hasProposalBeenExecuted(state, proposalId)) {
    return state;
  }

  const rawProposal = state.proposals.find((p) => p.id === proposalId);
  if (!rawProposal) return state;

  const proposal = enrichExecutiveProposal(state, rawProposal);
  const deciderId = options?.requesterMemberId || ORG_MEMBER_IDS.ceo;
  const authRequest = {
    actionCategory: proposal.decisionCategory || ('institutional_recommendations' as const),
    requesterMemberId: deciderId,
    description: `${approve ? 'Aprovação' : 'Rejeição'} de solicitação executiva: ${proposal.title}`,
    financialValue: Math.abs(proposal.cost),
    targetEntityId: proposal.id,
    source: 'domain' as const,
  };
  const auth = authorizeExecutiveAction(state, authRequest);
  const auditedState = recordAuthorizationEvent(state, authRequest, auth);

  // Domain authority check: unauthorized actors (e.g. board advisor or coach on admin proposals) cannot decide
  if (!auth.allowed) {
    return auditedState;
  }

  const remaining = auditedState.proposals.filter((p) => p.id !== proposalId);
  const club = auditedState.clubs[auditedState.userClubId];

  if (!approve) {
    const rejectedBase: GameState = {
      ...auditedState,
      proposals: remaining,
      town: {
        ...auditedState.town,
        npcs: auditedState.town.npcs.map((n) =>
          n.id === proposal.npcId ? { ...n, approval: Math.max(15, n.approval - 3) } : n,
        ),
      },
    };
    return recordProposalResolution(rejectedBase, proposal, {
      status: 'rejeitada',
      decidedByMemberId: deciderId,
      decidedByName: auditedState.owner.name,
      note: 'Solicitação rejeitada pelo CEO.',
    });
  }

  if (proposal.cost > 0 && club.balance < proposal.cost) {
    return auditedState;
  }

  let nextClubs = { ...state.clubs };
  let nextPlayers = { ...state.players };
  let nextFinances = [...state.finances];
  let nextNewsFeed = state.newsFeed || [];
  let nextTown = {
    ...state.town,
    population: state.town.population + (proposal.populationDelta || 0),
    happiness: Math.min(100, state.town.happiness + (proposal.fanApprovalDelta || 2)),
    npcs: state.town.npcs.map((n) => {
      let delta = 0;
      if (n.id === proposal.npcId) delta += proposal.npcApprovalDelta || 5;
      if (n.id === 'npc_fans' && proposal.fanApprovalDelta) delta += proposal.fanApprovalDelta;
      return { ...n, approval: Math.max(10, Math.min(100, n.approval + delta)) };
    }),
  };

  let updatedClub: Club = {
    ...club,
    balance: club.balance - proposal.cost,
    sponsorWeekly: club.sponsorWeekly + (proposal.sponsorWeeklyBonus || 0),
  };

  if (proposal.type === 'transfer_recommendation' && proposal.playerId) {
    const target = state.players[proposal.playerId];
    if (!target || target.activeLoan || target.clubId === club.id || !isSeniorSquadPlayer(target)) {
      return recordProposalResolution(
        { ...auditedState, proposals: remaining },
        proposal,
        {
          status: 'cancelada',
          decidedByMemberId: deciderId,
          decidedByName: auditedState.owner.name,
          note: 'Operação cancelada: atleta não está mais disponível para transferência.',
        },
      );
    }
    if (updatedClub.transferBudget < proposal.cost) {
      return state;
    }
    const sellerBefore = target.clubId ? state.clubs[target.clubId] || null : null;
    if (sellerBefore) {
      const sellerSquad = Object.values(state.players).filter(
        (sp) => sp.clubId === sellerBefore.id && isSeniorSquadPlayer(sp),
      );
      const releaseCheck = canClubReleaseSeniorPlayer(
        sellerSquad,
        target,
        state.currentRound,
        state.season,
      );
      if (!releaseCheck.allowed) {
        return recordProposalResolution(
          { ...auditedState, proposals: remaining },
          proposal,
          {
            status: 'cancelada',
            decidedByMemberId: deciderId,
            decidedByName: auditedState.owner.name,
            note: `Operação cancelada: ${sellerBefore.shortName} ficaria com apenas ${releaseCheck.eligibleAfter} profissionais aptos a jogar (mínimo: 11).`,
          },
        );
      }
      const gkReleaseCheck = canClubReleaseSeniorGoalkeeper(
        sellerSquad,
        target,
        state.currentRound,
        state.season,
      );
      if (!gkReleaseCheck.allowed) {
        return recordProposalResolution(
          { ...auditedState, proposals: remaining },
          proposal,
          {
            status: 'cancelada',
            decidedByMemberId: deciderId,
            decidedByName: auditedState.owner.name,
            note: `Operação cancelada: ${sellerBefore.shortName} ficaria sem goleiro profissional apto a jogar (mínimo: 1).`,
          },
        );
      }
    }
    const ecoRes = applyPermanentTransferWithEcosystem({
      state: {
        ...state,
        town: nextTown,
        proposals: remaining,
      },
      playerId: target.id,
      buyingClubId: club.id,
      fee: proposal.cost,
      addToBuyerBenchIfRoom: true,
      rebuildSellerLineup: Boolean(sellerBefore),
      financesDescriptionPrefix: 'Aprovação Executiva: Contratação de',
    });
    const movedPlayer = ecoRes.state.players[target.id];
    const executedTransferState: GameState = {
      ...ecoRes.state,
      governance: auditedState.governance,
      players: {
        ...ecoRes.state.players,
        [target.id]: { ...movedPlayer, morale: 90 },
      },
      town: nextTown,
      proposals: remaining,
      newsFeed: prependNewsArticles(ecoRes.state.newsFeed, [
        createTransferNewsArticle(
          auditedState,
          'buy',
          movedPlayer,
          sellerBefore,
          proposal.cost,
        ),
      ]),
    };
    return recordProposalResolution(executedTransferState, proposal, {
      status: 'executada',
      decidedByMemberId: deciderId,
      decidedByName: auditedState.owner.name,
      note: `Contratação de ${movedPlayer.name} aprovada e concluída.`,
      executionResult: {
        executed: true,
        executedSeason: auditedState.season,
        executedRound: auditedState.currentRound,
        summary: `Atleta ${movedPlayer.name} integrado ao elenco principal.`,
        financialDelta: -proposal.cost,
      },
    });
  } else if (proposal.type === 'youth_promotion' && proposal.playerId) {
    const promoRes = promoteYouthPlayerToSenior(auditedState, proposal.playerId);
    if (!promoRes.ok) {
      return recordProposalResolution(
        { ...auditedState, proposals: remaining },
        proposal,
        {
          status: 'cancelada',
          decidedByMemberId: deciderId,
          decidedByName: auditedState.owner.name,
          note: 'Promoção cancelada: atleta não está mais elegível na base.',
        },
      );
    }
    const promoted = promoRes.state.players[proposal.playerId];
    const promotedState: GameState = {
      ...promoRes.state,
      town: nextTown,
      proposals: remaining,
      newsFeed: prependNewsArticles(promoRes.state.newsFeed, [
        createConversationNewsArticle(
          promoRes.state,
          `Da base ao profissional: ${club.name} promove ${promoted.name}`,
          `Com aval do CEO, o ${promoted.playingProfile} (${promoted.position}, ${promoted.age} anos) sobe em definitivo para o elenco principal.`,
          'mercado',
          {
            speaker: auditedState.owner.coach.name,
            role: `Técnico do ${club.shortName}`,
            text: `${promoted.name} mostrou evolução consistente na base. Agora é hora de ganhar rodagem no time de cima.`,
          },
        ),
      ]),
    };
    return recordProposalResolution(promotedState, proposal, {
      status: 'executada',
      decidedByMemberId: deciderId,
      decidedByName: auditedState.owner.name,
      note: `Promoção definitiva de ${promoted.name} ao elenco profissional.`,
      executionResult: {
        executed: true,
        executedSeason: auditedState.season,
        executedRound: auditedState.currentRound,
        summary: `${promoted.name} promovido ao elenco principal.`,
        financialDelta: 0,
      },
    });
  } else if (proposal.type === 'youth_promotion' && proposal.youthCandidate) {
    const yc = proposal.youthCandidate;
    const newId = `p_hg_${Date.now()}`;
    const rng = createSeededRng(`${newId}_${yc.name}_${yc.position}`);
    const attrs = yc.attributes ?? generateSpecializedAttributes(yc.position, yc.overall, rng);
    const playingProfile = yc.playingProfile ?? inferPlayingProfile(yc.position, attrs);
    const derivedPos = derivePositionalIdentity(yc.position, attrs, rng);
    const generatedMental = generateCoherentPersonalityAndTraits({
      age: yc.age,
      hiddenLevel: yc.overall,
      potential: yc.potential,
      position: yc.position,
      attributes: attrs,
      isHomegrown: true,
      rng,
    });
    const specialTraits = yc.specialTraits ?? generatedMental.specialTraits;
    const personality = yc.personality ?? generatedMental.personality;
    const ambition = yc.ambition ?? generatedMental.ambition;
    const potBand = yc.potentialBand ?? potentialToBand(yc.potential, yc.age);

    const youthPlayer: Player = {
      id: newId,
      name: yc.name,
      nationality: yc.nationality || 'Brasil',
      region: 'América do Sul',
      age: yc.age,
      position: yc.position,
      secondaryPositions: yc.secondaryPositions ?? derivedPos.secondaryPositions,
      positionFamiliarity: derivedPos.positionFamiliarity,
      playingProfile,
      overall: yc.overall,
      potential: yc.potential,
      marketValue: calculateMarketValue(yc.overall, yc.potential, yc.age),
      wage: calculateWeeklyWage(yc.overall),
      contractYears: 4,
      morale: 92,
      fitness: 100,
      form: [7.0, 7.1, 7.2, 7.0, 7.3],
      attributes: attrs,
      role: mapProfileToTacticalRole(playingProfile, yc.position),
      trait: specialTraits[0],
      specialTraits,
      personality,
      ambition,
      physicalProfile: ensurePlayerPhysicalProfile({
        id: newId,
        age: yc.age,
        position: yc.position,
        specialTraits,
      }),
      clubId: club.id,
      squadLevel: 'senior',
      isTransferListed: false,
      isHomegrown: true,
      careerStatus: 'active',
      originType: 'club_youth_intake',
      originCity: state.town.cityName,
      originClubOrProject: `Base do ${club.name}`,
      generatedSeason: state.season,
      promotedSeason: state.season,
      formationRecord: {
        originCity: state.town.cityName,
        originRegion: 'América do Sul',
        originProjectOrClub: `Base do ${club.name}`,
        originSource: 'club_academy',
        originTier: classifyClubOriginTier(club, 'club_academy'),
        promotedFromClubId: club.id,
        promotedFromClubName: club.name,
        formativeStints: recomputeFormativeWeights([
          {
            clubId: club.id,
            clubName: club.name,
            categories: ['sub18'],
            startSeason: state.season,
            endSeason: state.season,
            startAge: yc.age,
            endAge: yc.age,
            seasonsCount: 2,
            ovrGain: 3,
            trainingQuality: 58 + club.facilities.youth * 6,
            contributionWeight: 1,
          },
        ]),
      },
      transferHistory: appendTransferEvent(undefined, {
        id: `tr_promo_prop_${state.season}_${newId}`,
        season: state.season,
        round: state.currentRound,
        type: 'promocao',
        fromClubId: club.id,
        fromClubName: `${club.name} (Base)`,
        toClubId: club.id,
        toClubName: club.name,
        fee: 0,
        isInternational: false,
        solidarityDistributed: 0,
      }),
      careerMilestones: appendCareerMilestone(undefined, {
        id: `ms_promo_prop_${state.season}_${newId}`,
        season: state.season,
        round: state.currentRound,
        kind: 'promocao',
        title: `Promovido no ${club.shortName}`,
        detail: `Revelado em ${state.town.cityName}, assinou vínculo profissional pela diretoria.`,
        clubId: club.id,
        clubName: club.name,
      }),
      proDebutSeason: state.season,
      proDebutClubId: club.id,
      proDebutClubName: club.name,
      peakOverall: yc.overall,
      peakSeason: state.season,
      careerTrajectoryState: 'ascensao',
      seasonStats: emptySeasonStats(),
      careerHistory: [],
    };
    nextPlayers[newId] = youthPlayer;
    if (updatedClub.tactics.benchIds.length < 7) {
      updatedClub = {
        ...updatedClub,
        tactics: {
          ...updatedClub.tactics,
          benchIds: [...updatedClub.tactics.benchIds, newId],
        },
      };
    }
    nextFinances.unshift({
      id: `fin_prop_hg_${Date.now()}`,
      round: state.currentRound,
      season: state.season,
      category: 'Infraestrutura',
      description: `Contrato Profissional da Base: ${yc.name} (${state.town.cityName})`,
      amount: -proposal.cost,
    });
    nextNewsFeed = prependNewsArticles(nextNewsFeed, [
      createConversationNewsArticle(
        state,
        `Joia da cidade promovida: ${club.name} assina contrato profissional com ${yc.name}`,
        `Aos 17 anos, o ${playingProfile} (${yc.position}) revelado em ${state.town.cityName} — avaliado como ${potBand} — sobe ao elenco principal com aval da presidência.`,
        'mercado',
        {
          speaker: state.owner.coach.name,
          role: `Técnico do ${club.shortName}`,
          text: `${yc.name} tem personalidade e características interessantes como ${playingProfile.toLowerCase()}. Vamos lapidá-lo com cuidado no profissional.`,
        },
      ),
    ]);
  } else if (proposal.cost !== 0) {
    nextFinances.unshift({
      id: `fin_prop_${Date.now()}`,
      round: state.currentRound,
      season: state.season,
      category: proposal.cost < 0 ? 'Patrocínio' : 'Cidade & Obras',
      description: proposal.title,
      amount: -proposal.cost,
    });
  }

  nextClubs[club.id] = updatedClub;

  const executedState: GameState = {
    ...auditedState,
    clubs: nextClubs,
    players: nextPlayers,
    town: nextTown,
    proposals: remaining,
    finances: nextFinances.slice(0, 90),
    newsFeed: nextNewsFeed,
  };

  return recordProposalResolution(executedState, proposal, {
    status: 'executada',
    decidedByMemberId: deciderId,
    decidedByName: auditedState.owner.name,
    note: `Solicitação "${proposal.title}" aprovada e executada.`,
    executionResult: {
      executed: true,
      executedSeason: auditedState.season,
      executedRound: auditedState.currentRound,
      summary: proposal.title,
      financialDelta: -proposal.cost,
    },
  });
}

export function buyOwnerAsset(state: GameState, assetId: string): GameState {
  const asset = state.owner.assets.find((a) => a.id === assetId);
  if (!asset || asset.owned || state.owner.personalWealth < asset.cost) return state;

  const club = state.clubs[state.userClubId];
  return {
    ...state,
    owner: {
      ...state.owner,
      personalWealth: state.owner.personalWealth - asset.cost,
      assets: state.owner.assets.map((a) => (a.id === assetId ? { ...a, owned: true } : a)),
    },
    clubs: {
      ...state.clubs,
      [club.id]: {
        ...club,
        reputation: Math.min(97, club.reputation + Math.round(asset.prestigeBonus / 3)),
      },
    },
  };
}

export function injectOwnerCapital(state: GameState, amount: number): GameState {
  if (amount <= 0 || state.owner.personalWealth < amount) return state;
  const club = state.clubs[state.userClubId];
  return {
    ...state,
    owner: {
      ...state.owner,
      personalWealth: state.owner.personalWealth - amount,
    },
    clubs: {
      ...state.clubs,
      [club.id]: {
        ...club,
        balance: club.balance + amount,
        transferBudget: club.transferBudget + Math.round(amount * 0.7),
      },
    },
    finances: [
      {
        id: `fin_inject_${Date.now()}`,
        round: state.currentRound,
        season: state.season,
        category: 'Aporte do Dono',
        description: `Aporte de capital pessoal de ${state.owner.name}`,
        amount,
      },
      ...state.finances,
    ],
  };
}

export function hireClubCoach(
  state: GameState,
  coach: ClubStaffCoach,
  options?: { requesterMemberId?: string; signingFee?: number; chargeSeverance?: boolean },
): GameState {
  const club = state.clubs[state.userClubId];
  const authRequest = {
    actionCategory: 'coach_hiring_firing' as const,
    requesterMemberId: options?.requesterMemberId || ORG_MEMBER_IDS.ceo,
    description: `Contratação do treinador principal: ${coach.name} (${coach.style})`,
    weeklyWage: coach.weeklyWage,
    source: 'domain' as const,
  };
  const auth = authorizeExecutiveAction(state, authRequest);
  const auditedState = recordAuthorizationEvent(state, authRequest, auth);
  if (!auth.allowed) {
    return auditedState;
  }

  const prevCoach = auditedState.owner.coach;
  const severanceFee =
    options?.chargeSeverance && prevCoach && !prevCoach.isInterim && prevCoach.name !== coach.name
      ? getCoachSeveranceFee(prevCoach)
      : 0;
  const signingFee = options?.signingFee ?? 0;
  const totalFee = severanceFee + signingFee;

  if (totalFee > 0 && club.balance < totalFee) {
    return auditedState;
  }

  const squad = Object.values(auditedState.players).filter(
    (p) => p.clubId === club.id && isSeniorSquadPlayer(p),
  );
  const { starterIds, benchIds } = autoPickBestLineup(squad, coach.preferredFormation, auditedState.currentRound, auditedState.season);
  const normalizedCoach = ensureCoachPersonalityTraits(ensureCoachCompetencies(coach));
  const hiredCoach: ClubStaffCoach = {
    name: normalizedCoach.name,
    style: normalizedCoach.style,
    rating: normalizedCoach.rating,
    preferredFormation: normalizedCoach.preferredFormation,
    weeklyWage: normalizedCoach.weeklyWage,
    trust: 78,
    isInterim: false,
    competencies: { ...normalizedCoach.competencies! },
    personalityTraits: { ...normalizedCoach.personalityTraits! },
  };

  const nextFinances = [...auditedState.finances];
  if (severanceFee > 0) {
    nextFinances.unshift({
      id: `fin_coach_sev_${Date.now()}`,
      round: auditedState.currentRound,
      season: auditedState.season,
      category: 'Salários',
      description: `Rescisão contratual de ${prevCoach.name} na troca de comando`,
      amount: -severanceFee,
    });
  }
  if (signingFee > 0) {
    nextFinances.unshift({
      id: `fin_coach_sign_${Date.now()}`,
      round: auditedState.currentRound,
      season: auditedState.season,
      category: 'Luvas & Comissões',
      description: `Luvas de contratação do treinador ${hiredCoach.name}`,
      amount: -signingFee,
    });
  }

  const nextStaffMarket = auditedState.staffMarket
    ? {
        ...auditedState.staffMarket,
        coaches: auditedState.staffMarket.coaches.filter(
          (c) => c.name.toLowerCase() !== hiredCoach.name.toLowerCase(),
        ),
      }
    : undefined;

  const hiredState: GameState = {
    ...auditedState,
    owner: {
      ...auditedState.owner,
      coach: hiredCoach,
    },
    finances: nextFinances,
    staffMarket: nextStaffMarket,
    conversations: {
      ...(auditedState.conversations || {}),
      head_coach: {
        contactId: 'head_coach',
        category: 'coach',
        lastTalkedRound: 0,
        lastTalkedSeason: 0,
        messages: [
          {
            id: `msg_hire_coach_${Date.now()}`,
            round: auditedState.currentRound,
            season: auditedState.season,
            sender: 'contact',
            senderName: hiredCoach.name,
            text: `CEO ${auditedState.owner.name}, obrigado pela oportunidade no ${club.name}. Já comecei a implementar o esquema ${hiredCoach.preferredFormation} (${hiredCoach.style}). Pode contar comigo sempre que quiser alinhar o rumo do time.`,
          },
        ],
      },
    },
    newsFeed: prependNewsArticles(auditedState.newsFeed, [
      createCoachHiringNewsArticle(
        auditedState,
        hiredCoach.name,
        hiredCoach.style,
        hiredCoach.preferredFormation,
      ),
    ]),
    clubs: {
      ...auditedState.clubs,
      [club.id]: {
        ...club,
        balance: club.balance - totalFee,
        tactics: auditedState.owner.delegateLineupToCoach
          ? {
              ...club.tactics,
              formation: hiredCoach.preferredFormation,
              mentality:
                hiredCoach.style === 'Ofensivo'
                  ? 'ofensiva'
                  : hiredCoach.style === 'Defesa Sólida'
                    ? 'defensiva'
                    : 'equilibrada',
              starterIds,
              benchIds,
            }
          : club.tactics,
      },
    },
  };

  return migrateGovernanceState(
    recordDirectCEODecision(hiredState, {
      category: 'coach_hiring_firing',
      summary: `Novo treinador principal contratado: ${hiredCoach.name} (${hiredCoach.style}, ${hiredCoach.preferredFormation}).`,
    }),
  );
}

export function promoteHeirToSquad(state: GameState, heirId: string): GameState {
  const heir = state.owner.heirs.find((h) => h.id === heirId);
  if (!heir || heir.age < 17 || heir.promotedToSquad || heir.ambition !== 'Promessa da Base') {
    return state;
  }

  const club = state.clubs[state.userClubId];
  const newId = `p_heir_${heir.id}`;
  const ovr = Math.max(64, Math.min(78, Math.round(heir.talent - 12)));
  const rng = createSeededRng(`heir_${heir.id}_${heir.name}`);
  const attrs = generateSpecializedAttributes('MEI', ovr, rng);
  const playingProfile = inferPlayingProfile('MEI', attrs);
  const { secondaryPositions, positionFamiliarity } = derivePositionalIdentity('MEI', attrs, rng);
  const { personality, specialTraits, ambition } = generateCoherentPersonalityAndTraits({
    age: heir.age,
    hiddenLevel: ovr,
    potential: heir.talent,
    position: 'MEI',
    attributes: attrs,
    isHomegrown: true,
    rng,
  });

  const heirPlayer: Player = {
    id: newId,
    name: `${heir.name} (${state.owner.name.split(' ')[0]})`,
    nationality: 'Brasil',
    region: 'América do Sul',
    age: heir.age,
    position: 'MEI',
    secondaryPositions,
    positionFamiliarity,
    playingProfile,
    overall: ovr,
    potential: heir.talent,
    marketValue: calculateMarketValue(ovr, heir.talent, heir.age),
    wage: calculateWeeklyWage(ovr),
    contractYears: 5,
    morale: 96,
    fitness: 100,
    form: [7.2, 7.4, 7.1, 7.3, 7.5],
    attributes: attrs,
    role: mapProfileToTacticalRole(playingProfile, 'MEI'),
    trait: specialTraits[0],
    specialTraits,
    personality,
    ambition,
    physicalProfile: ensurePlayerPhysicalProfile({
      id: newId,
      age: heir.age,
      position: 'MEI',
      specialTraits,
    }),
    clubId: club.id,
    squadLevel: 'senior',
    isTransferListed: false,
    isHomegrown: true,
    originCity: state.town.cityName,
    originClubOrProject: `Base do ${club.name}`,
    promotedSeason: state.season,
    formationRecord: {
      originCity: state.town.cityName,
      originRegion: 'América do Sul',
      originProjectOrClub: `Base do ${club.name}`,
      originSource: 'club_academy',
      originTier: classifyClubOriginTier(club, 'club_academy'),
      promotedFromClubId: club.id,
      promotedFromClubName: club.name,
      formativeStints: recomputeFormativeWeights([
        {
          clubId: club.id,
          clubName: club.name,
          categories: ['sub18'],
          startSeason: Math.max(1, state.season - 2),
          endSeason: state.season,
          startAge: Math.max(15, heir.age - 2),
          endAge: heir.age,
          seasonsCount: 2,
          ovrGain: 4,
          trainingQuality: 62 + club.facilities.youth * 6,
          contributionWeight: 1,
        },
      ]),
    },
    transferHistory: appendTransferEvent(undefined, {
      id: `tr_heir_${state.season}_${newId}`,
      season: state.season,
      round: state.currentRound,
      type: 'promocao',
      fromClubId: club.id,
      fromClubName: `${club.name} (Base)`,
      toClubId: club.id,
      toClubName: club.name,
      fee: 0,
      isInternational: false,
      solidarityDistributed: 0,
    }),
    careerMilestones: appendCareerMilestone(undefined, {
      id: `ms_heir_${state.season}_${newId}`,
      season: state.season,
      round: state.currentRound,
      kind: 'promocao',
      title: `Promessa da família sobe ao profissional`,
      detail: `${heir.name} estreou no profissional do ${club.name} formado em ${state.town.cityName}.`,
      clubId: club.id,
      clubName: club.name,
    }),
    proDebutSeason: state.season,
    proDebutClubId: club.id,
    proDebutClubName: club.name,
    peakOverall: ovr,
    peakSeason: state.season,
    careerTrajectoryState: 'ascensao',
    seasonStats: emptySeasonStats(),
    careerHistory: [],
  };

  return {
    ...state,
    players: {
      ...state.players,
      [newId]: heirPlayer,
    },
    owner: {
      ...state.owner,
      heirs: state.owner.heirs.map((h) =>
        h.id === heirId ? { ...h, promotedToSquad: true } : h,
      ),
    },
  };
}

export function passTorchToHeir(state: GameState, heirId: string): GameState {
  const heir = state.owner.heirs.find((h) => h.id === heirId);
  if (!heir || heir.age < 18) return state;

  return migrateGovernanceState({
    ...state,
    owner: {
      ...state.owner,
      name: heir.name,
      roleTitle: state.owner.roleTitle || DEFAULT_CEO_TITLE,
      age: heir.age,
      generation: state.owner.generation + 1,
      heirs: [
        ...state.owner.heirs.filter((h) => h.id !== heirId),
        {
          id: `heir_gen${state.owner.generation + 1}`,
          name: `Arthur ${state.owner.generation + 1}º`,
          age: 12,
          ambition: 'Gestor do Clube',
          talent: 86,
        },
      ],
    },
  });
}
