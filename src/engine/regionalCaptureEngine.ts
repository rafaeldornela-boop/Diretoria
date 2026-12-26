import {
  calculateMarketValue,
  calculateWeeklyWage,
} from '../data/worldDatabase';
import { generatePersonNameForNationality } from '../data/nameDatabase';
import {
  CaptureLocation,
  CaptureOfferTier,
  CaptureScopeLevel,
  CaptureScout,
  CaptureScoutRole,
  Club,
  ClubCaptureNetwork,
  FinancialRecord,
  GameState,
  GrassrootsPartnerType,
  GrassrootsPartnership,
  League,
  Player,
  Position,
  ScoutingRegion,
  TownState,
  YouthCaptureObservationEntry,
  YouthCaptureReport,
  YouthCategoryId,
  YouthContractType,
  YouthOpenTrial,
  YouthOriginSource,
} from '../types/game';
import {
  clamp,
  createSeededRng,
  formatTenScale,
  inferPlayingProfile,
} from './playerIdentityEngine';
import {
  estimateAttributesWithUncertainty,
  estimatePotentialBand,
  summarizeObservedQualities,
} from './scoutingEngine';
import {
  generateProceduralPlayer,
  inferClubRegion,
  isPlayerActive,
  isUnattachedYouth,
  isYouthAcademyPlayer,
} from './worldPopulationEngine';
import {
  buildClubYouthAcademy,
  canAssignYouthToCategory,
  getClubYouthPlayers,
  YOUTH_CATEGORY_ORDER,
  YOUTH_CATEGORY_SPECS,
} from './youthAcademyEngine';
import { createInitialYouthDevelopment } from './youthDevelopmentEngine';
import {
  appendCareerMilestone,
  getClubFormationReputationBonus,
  getRegionCaptureQualityBonus,
  recordFormativeSeasonForPlayer,
} from './footballEcosystemEngine';

export const CAPTURE_SCOPE_ORDER: CaptureScopeLevel[] = [
  'local',
  'regional',
  'nacional',
  'internacional',
];

export const CAPTURE_SCOPE_LABELS: Record<CaptureScopeLevel, string> = {
  local: 'Local',
  regional: 'Regional',
  nacional: 'Nacional',
  internacional: 'Internacional',
};

export const PARTNER_TYPE_LABELS: Record<GrassrootsPartnerType, string> = {
  escolinha_municipal: 'Escolinha Municipal',
  escolinha_privada: 'Escolinha Privada',
  projeto_social: 'Projeto Esportivo Social',
  escola_esportiva: 'Escola & Colégio Esportivo',
  clube_parceiro: 'Clube Amador Parceiro',
};

export const ORIGIN_SOURCE_LABELS: Record<YouthOriginSource, string> = {
  club_academy: 'Formação Interna do Clube',
  community_project: 'Escolinha / Projeto Comunitário',
  regional_capture: 'Captação Regional',
  open_trial: 'Peneira Aberta',
  scout_network: 'Rede de Olheiros de Base',
};

const MAX_UNATTACHED_CAPTURE_PROSPECTS = 140;
const MAX_REPORTS_PER_USER_CLUB = 36;
const MAX_REPORTS_PER_AI_CLUB = 10;
const OPEN_TRIAL_COOLDOWN_ROUNDS = 3;

const POSITIONS_POOL: Position[] = [
  'GOL',
  'ZAG',
  'ZAG',
  'LD',
  'LE',
  'VOL',
  'VOL',
  'MC',
  'MC',
  'MEI',
  'PD',
  'PE',
  'ATA',
  'ATA',
];

interface GeoNodeTemplate {
  name: string;
  stateOrCountry: string;
  region: ScoutingRegion;
  population: number;
  youthAgeShare: number;
  footballTradition: number;
  distanceKm: number;
}

const BR_STATE_NEIGHBORS: Record<string, GeoNodeTemplate[]> = {
  SP: [
    { name: 'Campinas', stateOrCountry: 'SP', region: 'América do Sul', population: 1_140_000, youthAgeShare: 0.145, footballTradition: 86, distanceKm: 95 },
    { name: 'Ribeirão Preto', stateOrCountry: 'SP', region: 'América do Sul', population: 700_000, youthAgeShare: 0.15, footballTradition: 82, distanceKm: 185 },
    { name: 'Sorocaba', stateOrCountry: 'SP', region: 'América do Sul', population: 720_000, youthAgeShare: 0.152, footballTradition: 79, distanceKm: 105 },
    { name: 'São José dos Campos', stateOrCountry: 'SP', region: 'América do Sul', population: 710_000, youthAgeShare: 0.148, footballTradition: 77, distanceKm: 110 },
  ],
  RJ: [
    { name: 'Niterói', stateOrCountry: 'RJ', region: 'América do Sul', population: 485_000, youthAgeShare: 0.138, footballTradition: 84, distanceKm: 22 },
    { name: 'Duque de Caxias', stateOrCountry: 'RJ', region: 'América do Sul', population: 810_000, youthAgeShare: 0.162, footballTradition: 87, distanceKm: 28 },
    { name: 'Volta Redonda', stateOrCountry: 'RJ', region: 'América do Sul', population: 265_000, youthAgeShare: 0.148, footballTradition: 76, distanceKm: 125 },
    { name: 'Campos dos Goytacazes', stateOrCountry: 'RJ', region: 'América do Sul', population: 485_000, youthAgeShare: 0.156, footballTradition: 78, distanceKm: 270 },
  ],
  MG: [
    { name: 'Contagem', stateOrCountry: 'MG', region: 'América do Sul', population: 625_000, youthAgeShare: 0.155, footballTradition: 83, distanceKm: 24 },
    { name: 'Juiz de Fora', stateOrCountry: 'MG', region: 'América do Sul', population: 545_000, youthAgeShare: 0.144, footballTradition: 78, distanceKm: 255 },
    { name: 'Uberlândia', stateOrCountry: 'MG', region: 'América do Sul', population: 715_000, youthAgeShare: 0.152, footballTradition: 80, distanceKm: 290 },
    { name: 'Montes Claros', stateOrCountry: 'MG', region: 'América do Sul', population: 415_000, youthAgeShare: 0.165, footballTradition: 74, distanceKm: 340 },
  ],
  RS: [
    { name: 'Canoas', stateOrCountry: 'RS', region: 'América do Sul', population: 348_000, youthAgeShare: 0.146, footballTradition: 82, distanceKm: 18 },
    { name: 'Caxias do Sul', stateOrCountry: 'RS', region: 'América do Sul', population: 465_000, youthAgeShare: 0.142, footballTradition: 81, distanceKm: 128 },
    { name: 'Pelotas', stateOrCountry: 'RS', region: 'América do Sul', population: 325_000, youthAgeShare: 0.145, footballTradition: 79, distanceKm: 260 },
    { name: 'Santa Maria', stateOrCountry: 'RS', region: 'América do Sul', population: 272_000, youthAgeShare: 0.154, footballTradition: 75, distanceKm: 290 },
  ],
  PR: [
    { name: 'Londrina', stateOrCountry: 'PR', region: 'América do Sul', population: 555_000, youthAgeShare: 0.15, footballTradition: 81, distanceKm: 370 },
    { name: 'Maringá', stateOrCountry: 'PR', region: 'América do Sul', population: 410_000, youthAgeShare: 0.148, footballTradition: 77, distanceKm: 410 },
    { name: 'Ponta Grossa', stateOrCountry: 'PR', region: 'América do Sul', population: 358_000, youthAgeShare: 0.156, footballTradition: 75, distanceKm: 115 },
    { name: 'Cascavel', stateOrCountry: 'PR', region: 'América do Sul', population: 348_000, youthAgeShare: 0.154, footballTradition: 74, distanceKm: 460 },
  ],
  SC: [
    { name: 'Joinville', stateOrCountry: 'SC', region: 'América do Sul', population: 616_000, youthAgeShare: 0.148, footballTradition: 79, distanceKm: 180 },
    { name: 'Blumenau', stateOrCountry: 'SC', region: 'América do Sul', population: 362_000, youthAgeShare: 0.145, footballTradition: 75, distanceKm: 140 },
    { name: 'Criciúma', stateOrCountry: 'SC', region: 'América do Sul', population: 215_000, youthAgeShare: 0.149, footballTradition: 78, distanceKm: 190 },
    { name: 'Chapecó', stateOrCountry: 'SC', region: 'América do Sul', population: 255_000, youthAgeShare: 0.155, footballTradition: 77, distanceKm: 320 },
  ],
  BA: [
    { name: 'Feira de Santana', stateOrCountry: 'BA', region: 'América do Sul', population: 616_000, youthAgeShare: 0.168, footballTradition: 84, distanceKm: 115 },
    { name: 'Camaçari', stateOrCountry: 'BA', region: 'América do Sul', population: 300_000, youthAgeShare: 0.172, footballTradition: 80, distanceKm: 48 },
    { name: 'Vitória da Conquista', stateOrCountry: 'BA', region: 'América do Sul', population: 370_000, youthAgeShare: 0.165, footballTradition: 77, distanceKm: 390 },
    { name: 'Ilhéus', stateOrCountry: 'BA', region: 'América do Sul', population: 178_000, youthAgeShare: 0.162, footballTradition: 76, distanceKm: 310 },
  ],
  PE: [
    { name: 'Olinda', stateOrCountry: 'PE', region: 'América do Sul', population: 350_000, youthAgeShare: 0.164, footballTradition: 84, distanceKm: 12 },
    { name: 'Caruaru', stateOrCountry: 'PE', region: 'América do Sul', population: 378_000, youthAgeShare: 0.168, footballTradition: 80, distanceKm: 135 },
    { name: 'Jaboatão', stateOrCountry: 'PE', region: 'América do Sul', population: 644_000, youthAgeShare: 0.169, footballTradition: 82, distanceKm: 20 },
    { name: 'Petrolina', stateOrCountry: 'PE', region: 'América do Sul', population: 386_000, youthAgeShare: 0.174, footballTradition: 76, distanceKm: 420 },
  ],
  CE: [
    { name: 'Caucaia', stateOrCountry: 'CE', region: 'América do Sul', population: 356_000, youthAgeShare: 0.172, footballTradition: 81, distanceKm: 18 },
    { name: 'Juazeiro do Norte', stateOrCountry: 'CE', region: 'América do Sul', population: 286_000, youthAgeShare: 0.174, footballTradition: 79, distanceKm: 390 },
    { name: 'Sobral', stateOrCountry: 'CE', region: 'América do Sul', population: 205_000, youthAgeShare: 0.171, footballTradition: 76, distanceKm: 230 },
    { name: 'Maracanaú', stateOrCountry: 'CE', region: 'América do Sul', population: 234_000, youthAgeShare: 0.17, footballTradition: 78, distanceKm: 24 },
  ],
  GO: [
    { name: 'Aparecida de Goiânia', stateOrCountry: 'GO', region: 'América do Sul', population: 528_000, youthAgeShare: 0.166, footballTradition: 81, distanceKm: 20 },
    { name: 'Anápolis', stateOrCountry: 'GO', region: 'América do Sul', population: 398_000, youthAgeShare: 0.158, footballTradition: 78, distanceKm: 55 },
    { name: 'Rio Verde', stateOrCountry: 'GO', region: 'América do Sul', population: 225_000, youthAgeShare: 0.161, footballTradition: 74, distanceKm: 230 },
    { name: 'Catalão', stateOrCountry: 'GO', region: 'América do Sul', population: 114_000, youthAgeShare: 0.155, footballTradition: 72, distanceKm: 260 },
  ],
};

const BR_FALLBACK_LOCAL: GeoNodeTemplate[] = [
  { name: 'Vale Metropolitano', stateOrCountry: 'BR', region: 'América do Sul', population: 245_000, youthAgeShare: 0.158, footballTradition: 77, distanceKm: 38 },
  { name: 'Polo do Interior', stateOrCountry: 'BR', region: 'América do Sul', population: 185_000, youthAgeShare: 0.162, footballTradition: 75, distanceKm: 75 },
  { name: 'Região Serrana', stateOrCountry: 'BR', region: 'América do Sul', population: 310_000, youthAgeShare: 0.154, footballTradition: 78, distanceKm: 165 },
  { name: 'Corredor Estadual', stateOrCountry: 'BR', region: 'América do Sul', population: 420_000, youthAgeShare: 0.16, footballTradition: 80, distanceKm: 240 },
];

const BR_NATIONAL_HUBS: GeoNodeTemplate[] = [
  { name: 'Grande São Paulo', stateOrCountry: 'SP', region: 'América do Sul', population: 2_600_000, youthAgeShare: 0.152, footballTradition: 92, distanceKm: 750 },
  { name: 'Baixada Fluminense', stateOrCountry: 'RJ', region: 'América do Sul', population: 1_950_000, youthAgeShare: 0.164, footballTradition: 91, distanceKm: 820 },
  { name: 'Recife & Zona da Mata', stateOrCountry: 'PE', region: 'América do Sul', population: 1_550_000, youthAgeShare: 0.168, footballTradition: 87, distanceKm: 1_450 },
  { name: 'Salvador & Recôncavo', stateOrCountry: 'BA', region: 'América do Sul', population: 1_850_000, youthAgeShare: 0.166, footballTradition: 88, distanceKm: 1_300 },
  { name: 'Região Sul / Porto Alegre', stateOrCountry: 'RS', region: 'América do Sul', population: 1_480_000, youthAgeShare: 0.145, footballTradition: 88, distanceKm: 1_120 },
];

const INTERNATIONAL_HUBS: GeoNodeTemplate[] = [
  { name: 'Rosário & Grande Buenos Aires', stateOrCountry: 'Argentina', region: 'América do Sul', population: 2_100_000, youthAgeShare: 0.152, footballTradition: 93, distanceKm: 2_300 },
  { name: 'Montevidéu & Interior', stateOrCountry: 'Uruguai', region: 'América do Sul', population: 1_350_000, youthAgeShare: 0.148, footballTradition: 90, distanceKm: 1_950 },
  { name: 'Medellín & Vale do Cauca', stateOrCountry: 'Colômbia', region: 'América do Sul', population: 1_900_000, youthAgeShare: 0.165, footballTradition: 86, distanceKm: 4_100 },
  { name: 'Lisboa & Porto (Formação)', stateOrCountry: 'Portugal', region: 'Europa Ocidental', population: 1_650_000, youthAgeShare: 0.132, footballTradition: 89, distanceKm: 7_700 },
  { name: 'Dacar & Abijã (Academias)', stateOrCountry: 'África Ocidental', region: 'África', population: 2_300_000, youthAgeShare: 0.185, footballTradition: 85, distanceKm: 5_400 },
  { name: 'Belgrado & Zagreb', stateOrCountry: 'Bálcãs', region: 'Europa Oriental', population: 1_450_000, youthAgeShare: 0.136, footballTradition: 86, distanceKm: 9_600 },
];

export function scopeRank(scope: CaptureScopeLevel): number {
  return CAPTURE_SCOPE_ORDER.indexOf(scope);
}

function getClubEconomyScale(club: Club): number {
  return clamp(0.28 + Math.max(0, club.reputation - 50) * 0.019, 0.3, 1.25);
}

export function computeLocationYouthPool(location: CaptureLocation): number {
  const traditionFactor = 0.45 + location.footballTradition / 155;
  return Math.max(450, Math.round(location.population * location.youthAgeShare * 0.045 * traditionFactor));
}

export function computeClubMaxCaptureScope(
  club: Club,
  scouts: CaptureScout[] = [],
): CaptureScopeLevel {
  const youthLvl = clamp(club.facilities.youth || 1, 1, 5);
  const rep = club.reputation;
  const bestScoutRank = scouts
    .filter((s) => s.hired)
    .reduce((max, s) => Math.max(max, scopeRank(s.networkReach)), 0);

  if ((youthLvl >= 4 && rep >= 80 && bestScoutRank >= 3) || (youthLvl >= 5 && rep >= 82)) {
    return 'internacional';
  }
  if ((youthLvl >= 3 && rep >= 72) || (youthLvl >= 3 && bestScoutRank >= 2)) {
    return 'nacional';
  }
  if (youthLvl >= 2 || rep >= 64 || bestScoutRank >= 1) {
    return 'regional';
  }
  return 'local';
}

function getUnlockRequirementText(scope: CaptureScopeLevel): string | undefined {
  if (scope === 'local') return undefined;
  if (scope === 'regional') {
    return 'Requer Base Nível 2+, Reputação 64+ ou olheiro de alcance Regional.';
  }
  if (scope === 'nacional') {
    return 'Requer Base Nível 3+ e Reputação 72+ (ou olheiro de alcance Nacional).';
  }
  return 'Requer Base Nível 4+, Reputação 80+ e olheiro de alcance Internacional (ou Base Nível 5).';
}

export function buildClubCaptureLocations(
  club: Club,
  town: TownState | null,
  maxScope: CaptureScopeLevel,
): CaptureLocation[] {
  const clubRegion = inferClubRegion(club);
  const isUser = Boolean(town);
  const isBrazil = club.country === 'Brasil';
  const rng = createSeededRng(`cap_geo_${club.id}`);
  const maxRank = scopeRank(maxScope);

  const baseHomePop = isUser && town
    ? Math.max(35_000, town.population)
    : isBrazil
      ? Math.round(140_000 + Math.pow(clamp((club.reputation - 45) / 45, 0.08, 1), 1.8) * 2_400_000)
      : Math.round(350_000 + Math.pow(clamp((club.reputation - 55) / 40, 0.15, 1), 1.5) * 3_000_000);

  const homeTradition = clamp(
    Math.round(62 + (club.reputation - 50) * 0.55 + (isUser && town ? town.projects.communityYouth * 3 : 0)),
    55,
    95,
  );

  const locations: CaptureLocation[] = [
    {
      id: `loc_${club.id}_home`,
      name: isUser && town ? town.cityName : club.city,
      stateOrCountry: isUser && town ? town.stateCode : club.stateCode || club.country,
      region: clubRegion,
      scope: 'local',
      population: baseHomePop,
      youthAgeShare: isBrazil ? 0.158 : 0.138,
      footballTradition: homeTradition,
      distanceKm: 0,
      unlocked: true,
    },
  ];

  // Local neighboring municipalities + Regional hubs
  const statePool =
    isBrazil && club.stateCode && BR_STATE_NEIGHBORS[club.stateCode]
      ? BR_STATE_NEIGHBORS[club.stateCode].filter(
          (n) => n.name.toLowerCase() !== (isUser && town ? town.cityName : club.city).toLowerCase(),
        )
      : [];

  if (isBrazil) {
    const combined = [...statePool, ...BR_FALLBACK_LOCAL];
    const localNeighbors = combined.slice(0, 2);
    localNeighbors.forEach((n, idx) => {
      locations.push({
        id: `loc_${club.id}_local_${idx + 1}`,
        name: n.name,
        stateOrCountry: club.stateCode || n.stateOrCountry,
        region: 'América do Sul',
        scope: 'local',
        population: Math.round(n.population * (0.7 + rng() * 0.4)),
        youthAgeShare: n.youthAgeShare,
        footballTradition: n.footballTradition,
        distanceKm: Math.min(90, n.distanceKm),
        unlocked: true,
      });
    });

    const regionalHubs = combined.slice(2, 4);
    regionalHubs.forEach((n, idx) => {
      locations.push({
        id: `loc_${club.id}_reg_${idx + 1}`,
        name: n.name,
        stateOrCountry: club.stateCode || n.stateOrCountry,
        region: 'América do Sul',
        scope: 'regional',
        population: n.population,
        youthAgeShare: n.youthAgeShare,
        footballTradition: n.footballTradition,
        distanceKm: Math.max(115, n.distanceKm),
        unlocked: maxRank >= 1,
        unlockRequirement: getUnlockRequirementText('regional'),
      });
    });

    const natCandidates = BR_NATIONAL_HUBS.filter(
      (h) => h.stateOrCountry !== club.stateCode,
    );
    const natStart = Math.floor(rng() * Math.max(1, natCandidates.length - 1));
    const chosenNat = [
      natCandidates[natStart % natCandidates.length],
      natCandidates[(natStart + 2) % natCandidates.length],
    ];
    chosenNat.forEach((n, idx) => {
      locations.push({
        id: `loc_${club.id}_nat_${idx + 1}`,
        name: n.name,
        stateOrCountry: n.stateOrCountry,
        region: 'América do Sul',
        scope: 'nacional',
        population: n.population,
        youthAgeShare: n.youthAgeShare,
        footballTradition: n.footballTradition,
        distanceKm: n.distanceKm,
        unlocked: maxRank >= 2,
        unlockRequirement: getUnlockRequirementText('nacional'),
      });
    });
  } else {
    // Non-Brazilian world clubs get authentic regional/national hubs in their own country/region
    const localNames = [`Distrito Sul de ${club.city}`, `Arredores de ${club.city}`];
    localNames.forEach((name, idx) => {
      locations.push({
        id: `loc_${club.id}_local_${idx + 1}`,
        name,
        stateOrCountry: club.country,
        region: clubRegion,
        scope: 'local',
        population: Math.round(220_000 + rng() * 380_000),
        youthAgeShare: clubRegion === 'África' ? 0.18 : 0.14,
        footballTradition: clamp(homeTradition - 4 + idx * 3, 60, 92),
        distanceKm: 28 + idx * 32,
        unlocked: true,
      });
    });
    const regNames = [`Região Metropolitana (${club.country})`, `Interior Formador (${club.country})`];
    regNames.forEach((name, idx) => {
      locations.push({
        id: `loc_${club.id}_reg_${idx + 1}`,
        name,
        stateOrCountry: club.country,
        region: clubRegion,
        scope: 'regional',
        population: Math.round(520_000 + rng() * 680_000),
        youthAgeShare: 0.142,
        footballTradition: clamp(homeTradition - 2, 65, 92),
        distanceKm: 170 + idx * 110,
        unlocked: maxRank >= 1,
        unlockRequirement: getUnlockRequirementText('regional'),
      });
    });
    const natNames = [`Polo Nacional Norte (${club.country})`, `Polo Nacional Sul (${club.country})`];
    natNames.forEach((name, idx) => {
      locations.push({
        id: `loc_${club.id}_nat_${idx + 1}`,
        name,
        stateOrCountry: club.country,
        region: clubRegion,
        scope: 'nacional',
        population: Math.round(1_300_000 + rng() * 900_000),
        youthAgeShare: 0.14,
        footballTradition: clamp(homeTradition + 2, 70, 94),
        distanceKm: 520 + idx * 240,
        unlocked: maxRank >= 2,
        unlockRequirement: getUnlockRequirementText('nacional'),
      });
    });
  }

  // International poles (2 hubs tailored to club)
  const intlOffset = Math.floor(rng() * INTERNATIONAL_HUBS.length);
  const intlPicks = [
    INTERNATIONAL_HUBS[intlOffset % INTERNATIONAL_HUBS.length],
    INTERNATIONAL_HUBS[(intlOffset + 3) % INTERNATIONAL_HUBS.length],
  ];
  intlPicks.forEach((n, idx) => {
    locations.push({
      id: `loc_${club.id}_intl_${idx + 1}`,
      name: n.name,
      stateOrCountry: n.stateOrCountry,
      region: n.region,
      scope: 'internacional',
      population: n.population,
      youthAgeShare: n.youthAgeShare,
      footballTradition: n.footballTradition,
      distanceKm: n.distanceKm,
      unlocked: maxRank >= 3,
      unlockRequirement: getUnlockRequirementText('internacional'),
    });
  });

  return locations;
}

export function buildClubCaptureScouts(
  club: Club,
  locations: CaptureLocation[],
): CaptureScout[] {
  const rng = createSeededRng(`cap_scouts_${club.id}`);
  const econScale = getClubEconomyScale(club);
  const usedScoutNames = new Set<string>();
  const pickName = () => {
    const name = generatePersonNameForNationality(club.country || 'Brasil', rng, {
      allowNickname: false,
      usedNames: usedScoutNames,
    });
    usedScoutNames.add(name);
    return name;
  };

  const specs: Array<{
    suffix: string;
    role: CaptureScoutRole;
    reach: CaptureScopeLevel;
    abilityRange: [number, number];
    potRange: [number, number];
    baseWage: number;
    defaultHired: boolean;
  }> = [
    {
      suffix: 'local_1',
      role: 'Olheiro de Base',
      reach: 'local',
      abilityRange: [9, 13],
      potRange: [10, 14],
      baseWage: 6_500,
      defaultHired: true,
    },
    {
      suffix: 'trial_1',
      role: 'Observador de Peneiras',
      reach: 'local',
      abilityRange: [10, 14],
      potRange: [11, 15],
      baseWage: 8_500,
      defaultHired: club.reputation >= 66,
    },
    {
      suffix: 'reg_1',
      role: 'Coordenador Regional',
      reach: 'regional',
      abilityRange: [12, 16],
      potRange: [12, 17],
      baseWage: 14_000,
      defaultHired: club.reputation >= 74 && club.facilities.youth >= 2,
    },
    {
      suffix: 'nat_1',
      role: 'Coordenador Regional',
      reach: 'nacional',
      abilityRange: [14, 18],
      potRange: [14, 18],
      baseWage: 23_000,
      defaultHired: club.reputation >= 82 && club.facilities.youth >= 3,
    },
    {
      suffix: 'intl_1',
      role: 'Coordenador Regional',
      reach: 'internacional',
      abilityRange: [15, 19],
      potRange: [16, 20],
      baseWage: 36_000,
      defaultHired: club.reputation >= 90 && club.facilities.youth >= 5,
    },
  ];

  const homeLoc = locations[0];
  return specs.map((spec) => {
    const roll = ([lo, hi]: [number, number]) => Math.round(lo + rng() * (hi - lo));
    const wage = Math.max(
      2_500,
      Math.round((spec.baseWage * econScale) / 500) * 500,
    );
    const defaultLoc =
      locations.find((l) => l.unlocked && l.scope === spec.reach) ?? homeLoc;
    return {
      id: `cscout_${club.id}_${spec.suffix}`,
      name: pickName(),
      role: spec.role,
      judgingAbility: roll(spec.abilityRange),
      judgingPotential: roll(spec.potRange),
      networkReach: spec.reach,
      weeklyWage: wage,
      hired: spec.defaultHired,
      assignedLocationId: spec.defaultHired ? defaultLoc.id : null,
      assignedPartnerId: null,
      missionProgress: spec.defaultHired ? Math.round(25 + rng() * 45) : 0,
    };
  });
}

export function buildClubGrassrootsPartnerships(
  club: Club,
  locations: CaptureLocation[],
  town: TownState | null,
  season: number,
): GrassrootsPartnership[] {
  const econScale = getClubEconomyScale(club);
  const homeLoc = locations[0];
  const local2 = locations.find((l) => l.scope === 'local' && l.id !== homeLoc.id) ?? homeLoc;
  const reg1 = locations.find((l) => l.scope === 'regional') ?? local2;
  const reg2 = locations.filter((l) => l.scope === 'regional')[1] ?? reg1;
  const nat1 = locations.find((l) => l.scope === 'nacional') ?? reg1;

  const townYouthLvl = town ? clamp(town.projects.communityYouth, 1, 5) : clamp(club.facilities.youth, 1, 5);
  const homePool = computeLocationYouthPool(homeLoc);

  const municipalQuality = clamp(38 + townYouthLvl * 11, 42, 94);
  const municipalTracked = Math.max(
    40,
    Math.round(homePool * (0.045 + townYouthLvl * 0.015)),
  );

  const scaleCost = (base: number) =>
    Math.max(2_000, Math.round((base * econScale) / 500) * 500);

  return [
    {
      id: `partner_${club.id}_municipal`,
      name: town
        ? `Escolinhas Comunitárias de ${town.cityName}`
        : `Escolinha Municipal de ${homeLoc.name}`,
      type: 'escolinha_municipal',
      locationId: homeLoc.id,
      locationName: homeLoc.name,
      scope: 'local',
      ageRange: [13, 17],
      observationCapacity: 4 + townYouthLvl * 2,
      weeklyCost: town ? scaleCost(3_500 + townYouthLvl * 1_200) : scaleCost(5_500),
      structureQuality: municipalQuality,
      estimatedYouthTracked: municipalTracked,
      relationship: town ? clamp(62 + townYouthLvl * 6, 60, 96) : 68,
      active: true,
      isMunicipalHometown: Boolean(town),
      establishedSeason: season,
    },
    {
      id: `partner_${club.id}_projeto_social`,
      name: `Projeto Bola no Futuro (${homeLoc.name})`,
      type: 'projeto_social',
      locationId: homeLoc.id,
      locationName: homeLoc.name,
      scope: 'local',
      ageRange: [13, 16],
      observationCapacity: 6,
      weeklyCost: scaleCost(4_500),
      structureQuality: 54,
      estimatedYouthTracked: Math.max(35, Math.round(homePool * 0.04)),
      relationship: 58,
      active: club.reputation >= 62,
      establishedSeason: club.reputation >= 62 ? season : undefined,
    },
    {
      id: `partner_${club.id}_escola_vizinha`,
      name: `Centro Esportivo Escolar (${local2.name})`,
      type: 'escola_esportiva',
      locationId: local2.id,
      locationName: local2.name,
      scope: 'local',
      ageRange: [14, 18],
      observationCapacity: 7,
      weeklyCost: scaleCost(6_500),
      structureQuality: 61,
      estimatedYouthTracked: Math.max(40, Math.round(computeLocationYouthPool(local2) * 0.05)),
      relationship: 52,
      active: club.reputation >= 70,
      establishedSeason: club.reputation >= 70 ? season : undefined,
    },
    {
      id: `partner_${club.id}_clube_reg`,
      name: `Atlético Amador de ${reg1.name}`,
      type: 'clube_parceiro',
      locationId: reg1.id,
      locationName: reg1.name,
      scope: 'regional',
      ageRange: [15, 19],
      observationCapacity: 9,
      weeklyCost: scaleCost(11_000),
      structureQuality: 69,
      estimatedYouthTracked: Math.max(55, Math.round(computeLocationYouthPool(reg1) * 0.055)),
      relationship: 48,
      active: club.reputation >= 76 && reg1.unlocked,
      establishedSeason: club.reputation >= 76 && reg1.unlocked ? season : undefined,
    },
    {
      id: `partner_${club.id}_privada_reg`,
      name: `Academia de Base ${reg2.name}`,
      type: 'escolinha_privada',
      locationId: reg2.id,
      locationName: reg2.name,
      scope: 'regional',
      ageRange: [13, 18],
      observationCapacity: 10,
      weeklyCost: scaleCost(13_500),
      structureQuality: 75,
      estimatedYouthTracked: Math.max(60, Math.round(computeLocationYouthPool(reg2) * 0.06)),
      relationship: 45,
      active: club.reputation >= 82 && reg2.unlocked,
      establishedSeason: club.reputation >= 82 && reg2.unlocked ? season : undefined,
    },
    {
      id: `partner_${club.id}_polo_nat`,
      name: `Núcleo de Formação ${nat1.name}`,
      type: 'clube_parceiro',
      locationId: nat1.id,
      locationName: nat1.name,
      scope: 'nacional',
      ageRange: [14, 19],
      observationCapacity: 12,
      weeklyCost: scaleCost(19_500),
      structureQuality: 80,
      estimatedYouthTracked: Math.max(90, Math.round(computeLocationYouthPool(nat1) * 0.04)),
      relationship: 40,
      active: club.reputation >= 92 && nat1.unlocked,
      establishedSeason: club.reputation >= 92 && nat1.unlocked ? season : undefined,
    },
  ];
}

export function syncClubCaptureNetwork(
  club: Club,
  town: TownState | null,
  season: number,
): Club {
  const existing = club.captureNetwork;
  if (!existing) {
    const initialMax = computeClubMaxCaptureScope(club, []);
    const locs = buildClubCaptureLocations(club, town, initialMax);
    const scouts = buildClubCaptureScouts(club, locs);
    const finalMax = computeClubMaxCaptureScope(club, scouts);
    const finalRank = scopeRank(finalMax);
    const syncedLocs = locs.map((l) => ({
      ...l,
      unlocked: scopeRank(l.scope) <= finalRank,
    }));
    const partners = buildClubGrassrootsPartnerships(club, syncedLocs, town, season);
    return {
      ...club,
      captureNetwork: {
        maxScope: finalMax,
        accessibleLocations: syncedLocs,
        partnerships: partners,
        scouts,
        reports: [],
        trials: [],
        seasonCaptureBudgetUsed: 0,
        seasonSigningsCount: 0,
        seasonLostToRivalsCount: 0,
      },
    };
  }

  const nextMaxScope = computeClubMaxCaptureScope(club, existing.scouts);
  const nextRank = scopeRank(nextMaxScope);

  const nextLocations = existing.accessibleLocations.map((loc, idx) => {
    const isHome = idx === 0 && Boolean(town);
    const updatedPop = isHome && town ? Math.max(35_000, town.population) : loc.population;
    const updatedTrad =
      isHome && town
        ? clamp(Math.round(62 + (club.reputation - 50) * 0.55 + town.projects.communityYouth * 3), 55, 95)
        : loc.footballTradition;
    return {
      ...loc,
      name: isHome && town ? town.cityName : loc.name,
      stateOrCountry: isHome && town ? town.stateCode : loc.stateOrCountry,
      population: updatedPop,
      footballTradition: updatedTrad,
      unlocked: scopeRank(loc.scope) <= nextRank,
    };
  });

  const homeLoc = nextLocations[0];
  const townYouthLvl = town ? clamp(town.projects.communityYouth, 1, 5) : clamp(club.facilities.youth, 1, 5);
  const homePool = homeLoc ? computeLocationYouthPool(homeLoc) : 1200;

  const nextPartners = existing.partnerships.map((p) => {
    const loc = nextLocations.find((l) => l.id === p.locationId);
    if (p.isMunicipalHometown && town) {
      return {
        ...p,
        name: `Escolinhas Comunitárias de ${town.cityName}`,
        locationName: town.cityName,
        observationCapacity: Math.max(p.observationCapacity, 4 + townYouthLvl * 2),
        structureQuality: Math.max(p.structureQuality, clamp(38 + townYouthLvl * 11, 42, 94)),
        estimatedYouthTracked: Math.max(40, Math.round(homePool * (0.045 + townYouthLvl * 0.015))),
        relationship: Math.max(p.relationship, clamp(62 + townYouthLvl * 6, 60, 96)),
      };
    }
    if (loc && !loc.unlocked && p.active) {
      return { ...p, active: false };
    }
    return p;
  });

  return {
    ...club,
    captureNetwork: {
      ...existing,
      maxScope: nextMaxScope,
      accessibleLocations: nextLocations,
      partnerships: nextPartners,
    },
  };
}

export interface CaptureWeeklyCostBreakdown {
  partnershipsWeekly: number;
  scoutsWeekly: number;
  totalWeeklyCost: number;
  activePartnershipsCount: number;
  hiredScoutsCount: number;
}

export function computeClubCaptureWeeklyCost(club: Club): CaptureWeeklyCostBreakdown {
  const net = club.captureNetwork;
  if (!net) {
    return {
      partnershipsWeekly: 0,
      scoutsWeekly: 0,
      totalWeeklyCost: 0,
      activePartnershipsCount: 0,
      hiredScoutsCount: 0,
    };
  }
  const activePartners = net.partnerships.filter((p) => p.active);
  const hiredScouts = net.scouts.filter((s) => s.hired);
  const partnershipsWeekly = activePartners.reduce((s, p) => s + p.weeklyCost, 0);
  const scoutsWeekly = hiredScouts.reduce((s, sc) => s + sc.weeklyWage, 0);
  return {
    partnershipsWeekly,
    scoutsWeekly,
    totalWeeklyCost: partnershipsWeekly + scoutsWeekly,
    activePartnershipsCount: activePartners.length,
    hiredScoutsCount: hiredScouts.length,
  };
}

export function getOpenTrialCost(club: Club, location: CaptureLocation): number {
  const econScale = getClubEconomyScale(club);
  const scopeBase: Record<CaptureScopeLevel, number> = {
    local: 45_000,
    regional: 95_000,
    nacional: 190_000,
    internacional: 340_000,
  };
  return Math.max(18_000, Math.round((scopeBase[location.scope] * econScale) / 5_000) * 5_000);
}

export function getTrialInvitationCost(club: Club, scope: CaptureScopeLevel): number {
  const econScale = getClubEconomyScale(club);
  const scopeBase: Record<CaptureScopeLevel, number> = {
    local: 15_000,
    regional: 32_000,
    nacional: 65_000,
    internacional: 120_000,
  };
  return Math.max(8_000, Math.round((scopeBase[scope] * econScale) / 1_000) * 1_000);
}

export function getRecommendedYouthCategoryForAge(
  club: Club,
  age: number,
): YouthCategoryId {
  const academy = club.youthAcademy ?? buildClubYouthAcademy(club, 'rec');
  const active = YOUTH_CATEGORY_ORDER.filter((cid) => academy.categories[cid]?.active);
  const exact = active.find((cid) => canAssignYouthToCategory(age, cid, false));
  if (exact) return exact;
  const flex = active.find((cid) => canAssignYouthToCategory(age, cid, true));
  if (flex) return flex;
  if (age <= 15) return 'sub15';
  if (age <= 17) return 'sub17';
  if (age <= 18) return 'sub18';
  return 'sub20';
}

export function buildYouthCaptureReport(params: {
  prospect: Player;
  club: Club;
  scoutAbility: number;
  scoutPotential: number;
  source: YouthOriginSource;
  sourceName: string;
  location: CaptureLocation;
  knowledge: number;
  season: number;
  round: number;
  existing?: YouthCaptureReport;
  interestedClubIds?: string[];
}): YouthCaptureReport {
  const {
    prospect,
    club,
    scoutAbility,
    scoutPotential,
    source,
    sourceName,
    location,
    season,
    round,
    existing,
    interestedClubIds,
  } = params;

  const knowledge = clamp(Math.round(params.knowledge), 18, 95);
  const seedKey = `caprep_${club.id}_${prospect.id}_k${Math.floor(knowledge / 10)}`;
  const { ranges, uncertaintyTenScale } = estimateAttributesWithUncertainty(
    prospect,
    clamp(scoutAbility, 4, 20),
    knowledge,
    seedKey,
  );
  const estimatedPotentialBand = estimatePotentialBand(
    prospect,
    clamp(scoutPotential, 4, 20),
    knowledge,
    seedKey,
  );
  const { strengths, weaknesses } = summarizeObservedQualities(prospect.position, ranges);
  const maxTraits = knowledge >= 82 ? 3 : knowledge >= 60 ? 2 : knowledge >= 42 ? 1 : 0;
  const discoveredTraits = (prospect.specialTraits || []).slice(0, maxTraits);

  return {
    prospectId: prospect.id,
    clubId: club.id,
    source: existing?.source ?? source,
    sourceName: existing?.sourceName ?? sourceName,
    locationId: existing?.locationId ?? location.id,
    locationName: existing?.locationName ?? location.name,
    scope: existing?.scope ?? location.scope,
    knowledge,
    uncertaintyTenScale,
    estimatedAttributes: ranges,
    estimatedPotentialBand,
    observedProfile: prospect.playingProfile || inferPlayingProfile(prospect.position, prospect.attributes),
    discoveredTraits,
    strengths,
    weaknesses,
    recommendedCategory: getRecommendedYouthCategoryForAge(club, prospect.age),
    trackingActive: existing?.trackingActive ?? false,
    trialStatus: existing?.trialStatus ?? 'nenhum',
    trialRoundsLeft: existing?.trialRoundsLeft ?? 0,
    offerStatus: existing?.offerStatus ?? 'nenhuma',
    offerFeedback: existing?.offerFeedback,
    discoveredSeason: existing?.discoveredSeason ?? season,
    discoveredRound: existing?.discoveredRound ?? round,
    lastUpdatedRound: round,
    interestedClubIds: interestedClubIds ?? existing?.interestedClubIds ?? [],
  };
}

function getBestScoutMetricsForLocation(
  club: Club,
  locationId: string,
): { ability: number; potential: number; scoutName: string } {
  const net = club.captureNetwork;
  if (!net) {
    return { ability: 9, potential: 9, scoutName: 'Observação da Base' };
  }
  const assigned = net.scouts.find(
    (s) => s.hired && s.assignedLocationId === locationId,
  );
  if (assigned) {
    return {
      ability: assigned.judgingAbility,
      potential: assigned.judgingPotential,
      scoutName: assigned.name,
    };
  }
  const hired = net.scouts
    .filter((s) => s.hired)
    .sort((a, b) => b.judgingPotential + b.judgingAbility - (a.judgingPotential + a.judgingAbility))[0];
  if (hired) {
    return {
      ability: Math.max(7, hired.judgingAbility - 1),
      potential: Math.max(7, hired.judgingPotential - 1),
      scoutName: hired.name,
    };
  }
  return {
    ability: clamp(7 + club.facilities.youth, 7, 13),
    potential: clamp(7 + club.facilities.youth, 7, 13),
    scoutName: 'Comissão Técnica da Base',
  };
}

function createRegionalYouthProspect(params: {
  id: string;
  season: number;
  round: number;
  club: Club;
  leagueTier: number;
  location: CaptureLocation;
  source: YouthOriginSource;
  sourceName: string;
  ageRange: [number, number];
  partnerQuality?: number;
  regionRepBonus?: number;
  rng: () => number;
}): Player {
  const {
    id,
    season,
    round,
    club,
    leagueTier,
    location,
    source,
    sourceName,
    ageRange,
    partnerQuality = 55,
    regionRepBonus = 0,
    rng,
  } = params;

  const minAge = clamp(ageRange[0], 13, 19);
  const maxAge = clamp(ageRange[1], minAge, 19);
  const age = minAge + Math.floor(rng() * (maxAge - minAge + 1));
  const position = POSITIONS_POOL[Math.floor(rng() * POSITIONS_POOL.length)];

  // Population density + football tradition + partner quality + regional memory influence discovery subtly,
  // preserving realistic scarcity (no automatic superstars!)
  const popBonus = location.population >= 1_200_000 ? 0.25 : location.population >= 450_000 ? 0.1 : 0;
  const memoryShift = Math.min(0.08, Math.max(0, regionRepBonus * 0.015));
  const qualityTierShift =
    partnerQuality >= 78 && location.footballTradition >= 84 && rng() < 0.28 + popBonus * 0.2 + memoryShift
      ? -1
      : 0;
  const effectiveTier = clamp(leagueTier + qualityTierShift, 1, 4);

  const originType =
    source === 'scout_network' ? 'scout_discovery' : 'regional_emergence';

  const base = generateProceduralPlayer({
    id,
    region: location.region,
    position,
    ageOverride: age,
    clubId: null,
    clubCountry: location.scope !== 'internacional' ? club.country : undefined,
    clubReputation: club.reputation,
    leagueTier: effectiveTier,
    season,
    originType,
    squadLevel: 'youth',
    youthOriginSource: source,
    youthContractType: 'formacao',
    rng,
  });

  // Calibrate age-realistic youth entry level & realistic potential cap (skewed, rare gems)
  const ageFloor = age <= 14 ? 42 : age <= 16 ? 47 : 52;
  const ageCap = age <= 14 ? 59 : age <= 16 ? 65 : 70;
  const targetOvr = clamp(base.overall - (age <= 15 ? 4 : 2), ageFloor, ageCap);
  const ovrDelta = targetOvr - base.overall;

  const adjustedAttrs = { ...base.attributes };
  if (ovrDelta !== 0) {
    (Object.keys(adjustedAttrs) as Array<keyof typeof adjustedAttrs>).forEach((k) => {
      adjustedAttrs[k] = clamp(adjustedAttrs[k] + ovrDelta, 28, 86);
    });
  }

  // Keep potential grounded and genuinely rare at the top end
  let calibratedPot = clamp(base.potential, targetOvr + 4, 92);
  if (calibratedPot >= 87 && rng() < 0.65) {
    calibratedPot -= Math.floor(3 + rng() * 6);
  }
  if (partnerQuality >= 74 && rng() < 0.16) {
    calibratedPot = clamp(calibratedPot + 2, targetOvr + 5, 91);
  }

  const observationEntry: YouthCaptureObservationEntry = {
    season,
    round,
    clubId: club.id,
    clubName: club.name,
    source,
    sourceName,
    summary: `Identificado em ${location.name} via ${sourceName} (${ORIGIN_SOURCE_LABELS[source]}).`,
    knowledge: 40,
  };

  return {
    ...base,
    overall: targetOvr,
    potential: calibratedPot,
    attributes: adjustedAttrs,
    marketValue: Math.max(
      25_000,
      Math.round(calculateMarketValue(targetOvr, age, calibratedPot) * 0.45),
    ),
    wage: Math.max(1_500, Math.round(calculateWeeklyWage(targetOvr) * 0.18)),
    contractYears: 0,
    squadLevel: 'youth',
    youthCategory: undefined,
    youthContractType: 'formacao',
    youthOriginSource: source,
    originCity: location.name,
    originClubOrProject: sourceName,
    captureObservationHistory: [observationEntry],
  };
}

export function findCompetingClubsForProspect(
  state: GameState,
  prospect: Player,
  location: CaptureLocation,
  excludeClubId: string,
  rng: () => number,
): string[] {
  const candidates: Array<{ club: Club; score: number }> = [];
  const allClubs = Object.values(state.clubs);

  for (const c of allClubs) {
    if (c.id === excludeClubId) continue;
    const net = c.captureNetwork;
    const academy = c.youthAcademy;
    if (!net || !academy) continue;

    const cRegion = inferClubRegion(c);
    const sameRegion = cRegion === location.region;
    const sameCountry = c.country === 'Brasil' && location.region === 'América do Sul';
    const sameState = Boolean(c.stateCode && c.stateCode === location.stateOrCountry);
    const sameCity = c.city.toLowerCase() === location.name.toLowerCase();

    const maxRank = scopeRank(net.maxScope);
    const canReach =
      sameCity ||
      (sameState && maxRank >= 1) ||
      (sameCountry && maxRank >= 2) ||
      (sameRegion && maxRank >= 2) ||
      maxRank >= 3;
    if (!canReach) continue;

    const recCat = getRecommendedYouthCategoryForAge(c, prospect.age);
    if (!academy.categories[recCat]?.active) continue;

    let interest = 0;
    if (sameCity) interest += 32;
    else if (sameState) interest += 20;
    else if (sameCountry) interest += 12;
    else if (sameRegion) interest += 8;
    else interest += 4;

    interest += (c.reputation - 55) * 0.45;
    interest += (prospect.potential - 70) * 0.7;
    if (c.balance < 150_000) interest -= 18;
    interest += (rng() - 0.5) * 14;

    if (interest >= 24) {
      candidates.push({ club: c, score: interest });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, 3).map((x) => x.club.id);
}

function scoreClubAppealForProspect(params: {
  club: Club;
  prospect: Player;
  originCity: string;
  offerTier: CaptureOfferTier;
  hadTrialAtClub: boolean;
  hasLocalPartner: boolean;
  rng: () => number;
}): number {
  const { club, prospect, originCity, offerTier, hadTrialAtClub, hasLocalPartner, rng } = params;
  const sameCity = club.city.toLowerCase() === originCity.toLowerCase();

  // Family proximity & local identity matter hugely for 13-17 year olds -> real chance for smaller clubs!
  const ageLocalMultiplier = prospect.age <= 15 ? 1.35 : prospect.age <= 17 ? 1.15 : 0.85;
  const proximityScore = sameCity
    ? 28 * ageLocalMultiplier
    : hasLocalPartner
      ? 14 * ageLocalMultiplier
      : 0;

  // Pathway to first team: smaller/mid clubs offer faster minutes than stacked giants
  const pathwayScore =
    club.reputation <= 72
      ? 16 + (prospect.ambition === 'Quer ser titular' ? 8 : 0)
      : club.reputation <= 80
        ? 10
        : 5;

  // Reputation & youth structure
  const wantsBigStage =
    prospect.ambition === 'Quer jogar em um clube maior' ||
    prospect.ambition === 'Busca oportunidades na seleção' ||
    prospect.ambition === 'Quer ser a estrela do time';
  const prestigeScore =
    (club.reputation - 50) * (wantsBigStage ? 0.58 : 0.38) +
    club.facilities.youth * 4.2;

  // Loyalty amplifies hometown/local ties
  const loyaltyFactor =
    (sameCity || hasLocalPartner) && prospect.personality.loyalty >= 65
      ? (prospect.personality.loyalty - 55) * 0.28
      : 0;

  // Offer terms
  const offerBonus =
    offerTier === 'contrato_profissional'
      ? 15
      : offerTier === 'bolsa_reforcada'
        ? 9
        : 3;

  // Trial familiarity & rapport
  const trialBonus = hadTrialAtClub ? 12 : 0;

  return (
    proximityScore +
    pathwayScore +
    prestigeScore +
    loyaltyFactor +
    offerBonus +
    trialBonus +
    (rng() - 0.5) * 12
  );
}

/**
 * Initialize regional capture networks for all clubs in the world and seed initial
 * local observations for the user club so the workspace is alive from Round 1.
 */
export function initializeWorldCaptureNetworks(params: {
  clubs: Record<string, Club>;
  players: Record<string, Player>;
  leagues: League[];
  town: TownState;
  userClubId: string;
  season: number;
  worldSeed: number;
  populationSequence: number;
}): {
  clubs: Record<string, Club>;
  players: Record<string, Player>;
  populationSequence: number;
} {
  const { leagues, town, userClubId, season, worldSeed } = params;
  const leagueTierById = new Map(leagues.map((l) => [l.id, l.tier]));
  const nextClubs: Record<string, Club> = {};
  const nextPlayers: Record<string, Player> = { ...params.players };
  let popSeq = params.populationSequence;

  for (const club of Object.values(params.clubs)) {
    nextClubs[club.id] = syncClubCaptureNetwork(
      club,
      club.id === userClubId ? town : null,
      season,
    );
  }

  // Seed 4 initial observed local/regional prospects for the user club (strictly unattached youth in state.players)
  const userClub = nextClubs[userClubId];
  const userNet = userClub?.captureNetwork;
  if (userClub && userNet) {
    const rng = createSeededRng(`cap_init_${worldSeed}_${userClub.id}`);
    const leagueTier = leagueTierById.get(userClub.leagueId) ?? 3;
    const activePartners = userNet.partnerships.filter((p) => p.active);
    const unlockedLocs = userNet.accessibleLocations.filter((l) => l.unlocked);
    const initialReports: YouthCaptureReport[] = [];

    for (let i = 0; i < 4; i++) {
      const partner = activePartners[i % Math.max(1, activePartners.length)];
      const loc =
        (partner && unlockedLocs.find((l) => l.id === partner.locationId)) ||
        unlockedLocs[i % unlockedLocs.length] ||
        userNet.accessibleLocations[0];
      const source: YouthOriginSource = partner
        ? partner.isMunicipalHometown || partner.type === 'projeto_social'
          ? 'community_project'
          : 'regional_capture'
        : 'scout_network';
      const sourceName = partner ? partner.name : `Observação em ${loc.name}`;
      const ageRange: [number, number] = partner ? partner.ageRange : [14, 18];

      const prospectId = `cap_s${season}_p${popSeq++}`;
      const prospect = createRegionalYouthProspect({
        id: prospectId,
        season,
        round: 1,
        club: userClub,
        leagueTier,
        location: loc,
        source,
        sourceName,
        ageRange,
        partnerQuality: partner?.structureQuality ?? 55,
        rng,
      });

      nextPlayers[prospect.id] = prospect;

      const scoutMetrics = getBestScoutMetricsForLocation(userClub, loc.id);
      const knowledge = clamp(34 + Math.round(rng() * 22) + (partner ? 6 : 0), 30, 62);
      const tempStateLike = { clubs: nextClubs } as GameState;
      const rivals = findCompetingClubsForProspect(
        tempStateLike,
        prospect,
        loc,
        userClub.id,
        rng,
      );

      initialReports.push(
        buildYouthCaptureReport({
          prospect,
          club: userClub,
          scoutAbility: scoutMetrics.ability,
          scoutPotential: scoutMetrics.potential,
          source,
          sourceName,
          location: loc,
          knowledge,
          season,
          round: 1,
          interestedClubIds: rivals,
        }),
      );
    }

    nextClubs[userClub.id] = {
      ...userClub,
      captureNetwork: {
        ...userNet,
        reports: initialReports,
      },
    };
  }

  return {
    clubs: nextClubs,
    players: nextPlayers,
    populationSequence: popSeq,
  };
}

/**
 * Idempotent save migration for existing careers that predate Etapa 3.
 */
export function migrateCaptureNetworkState(state: GameState): GameState {
  const needsAny = Object.values(state.clubs).some((c) => !c.captureNetwork);
  if (!needsAny) {
    // Still sync user club's municipal partnership with current town values
    const userClub = state.clubs[state.userClubId];
    if (!userClub) return state;
    const syncedUser = syncClubCaptureNetwork(userClub, state.town, state.season);
    if (syncedUser === userClub) return state;
    return {
      ...state,
      clubs: {
        ...state.clubs,
        [userClub.id]: syncedUser,
      },
    };
  }

  const init = initializeWorldCaptureNetworks({
    clubs: state.clubs,
    players: state.players,
    leagues: state.leagues,
    town: state.town,
    userClubId: state.userClubId,
    season: state.season,
    worldSeed: state.worldSeed ?? 20260719,
    populationSequence: state.populationSequence ?? 1,
  });

  return {
    ...state,
    clubs: init.clubs,
    players: init.players,
    populationSequence: init.populationSequence,
  };
}

export function toggleGrassrootsPartnership(
  state: GameState,
  partnerId: string,
): { state: GameState; ok: boolean; message: string } {
  const club = state.clubs[state.userClubId];
  const net = club?.captureNetwork;
  if (!club || !net) {
    return { state, ok: false, message: 'Rede de captação indisponível.' };
  }

  const partner = net.partnerships.find((p) => p.id === partnerId);
  if (!partner) {
    return { state, ok: false, message: 'Parceria não encontrada.' };
  }

  const loc = net.accessibleLocations.find((l) => l.id === partner.locationId);
  if (!partner.active && loc && !loc.unlocked) {
    return {
      state,
      ok: false,
      message: `Região ${loc.name} (${CAPTURE_SCOPE_LABELS[loc.scope]}) ainda não está acessível na sua rede.`,
    };
  }

  const activationFee = partner.active ? 0 : Math.max(15_000, partner.weeklyCost * 3);
  if (!partner.active && club.balance < activationFee) {
    return {
      state,
      ok: false,
      message: `Saldo insuficiente para firmar convênio com ${partner.name}.`,
    };
  }

  const nextActive = !partner.active;
  const nextPartnerships = net.partnerships.map((p) =>
    p.id === partnerId
      ? {
          ...p,
          active: nextActive,
          establishedSeason: nextActive ? p.establishedSeason ?? state.season : p.establishedSeason,
          relationship: nextActive ? Math.min(100, p.relationship + 5) : Math.max(25, p.relationship - 8),
        }
      : p,
  );

  const nextClub: Club = {
    ...club,
    balance: club.balance - activationFee,
    captureNetwork: {
      ...net,
      partnerships: nextPartnerships,
      seasonCaptureBudgetUsed: net.seasonCaptureBudgetUsed + activationFee,
    },
  };

  const nextFinances: FinancialRecord[] = activationFee > 0
    ? [
        {
          id: `fin_cap_partner_${partnerId}_s${state.season}_r${state.currentRound}`,
          round: state.currentRound,
          season: state.season,
          category: 'Base & Formação' as const,
          description: `Convênio de captação: ${partner.name} (${partner.locationName})`,
          amount: -activationFee,
        },
        ...state.finances,
      ].slice(0, 90)
    : state.finances;

  return {
    state: {
      ...state,
      clubs: { ...state.clubs, [club.id]: nextClub },
      finances: nextFinances,
    },
    ok: true,
    message: nextActive
      ? `Convênio firmado com ${partner.name}! A base agora monitora ~${partner.estimatedYouthTracked} jovens em ${partner.locationName}.`
      : `Convênio com ${partner.name} encerrado. Custos semanais reduzidos.`,
  };
}

export function investInGrassrootsPartnership(
  state: GameState,
  partnerId: string,
): { state: GameState; ok: boolean; message: string } {
  const club = state.clubs[state.userClubId];
  const net = club?.captureNetwork;
  if (!club || !net) {
    return { state, ok: false, message: 'Rede de captação indisponível.' };
  }
  const partner = net.partnerships.find((p) => p.id === partnerId);
  if (!partner || !partner.active) {
    return { state, ok: false, message: 'Ative o convênio antes de investir na estrutura parceira.' };
  }
  if (partner.structureQuality >= 94 && partner.relationship >= 96) {
    return { state, ok: false, message: `${partner.name} já opera em padrão máximo de parceria.` };
  }

  const investCost = Math.max(25_000, partner.weeklyCost * 5);
  if (club.balance < investCost) {
    return { state, ok: false, message: 'Saldo insuficiente para ampliar o convênio.' };
  }

  const nextPartnerships = net.partnerships.map((p) =>
    p.id === partnerId
      ? {
          ...p,
          structureQuality: Math.min(95, p.structureQuality + 7),
          relationship: Math.min(98, p.relationship + 10),
          observationCapacity: Math.min(20, p.observationCapacity + 2),
          estimatedYouthTracked: Math.round(p.estimatedYouthTracked * 1.15),
        }
      : p,
  );

  return {
    state: {
      ...state,
      clubs: {
        ...state.clubs,
        [club.id]: {
          ...club,
          balance: club.balance - investCost,
          captureNetwork: {
            ...net,
            partnerships: nextPartnerships,
            seasonCaptureBudgetUsed: net.seasonCaptureBudgetUsed + investCost,
          },
        },
      },
      finances: [
        {
          id: `fin_cap_inv_${partnerId}_s${state.season}_r${state.currentRound}`,
          round: state.currentRound,
          season: state.season,
          category: 'Base & Formação' as const,
          description: `Apoio estrutural: ${partner.name}`,
          amount: -investCost,
        },
        ...state.finances,
      ].slice(0, 90),
    },
    ok: true,
    message: `Relação e estrutura reforçadas em ${partner.name}. Capacidade de observação ampliada.`,
  };
}

export function toggleHireCaptureScout(
  state: GameState,
  scoutId: string,
): { state: GameState; ok: boolean; message: string } {
  const club = state.clubs[state.userClubId];
  const net = club?.captureNetwork;
  if (!club || !net) {
    return { state, ok: false, message: 'Rede de captação indisponível.' };
  }
  const scout = net.scouts.find((s) => s.id === scoutId);
  if (!scout) {
    return { state, ok: false, message: 'Profissional de captação não encontrado.' };
  }

  const hiringFee = scout.hired ? 0 : Math.max(15_000, scout.weeklyWage * 3);
  if (!scout.hired && club.balance < hiringFee) {
    return { state, ok: false, message: `Saldo insuficiente para contratar ${scout.name}.` };
  }

  const nextHired = !scout.hired;
  const prelimScouts = net.scouts.map((s) =>
    s.id === scoutId
      ? {
          ...s,
          hired: nextHired,
          assignedLocationId: nextHired ? net.accessibleLocations[0]?.id ?? null : null,
          assignedPartnerId: null,
          missionProgress: nextHired ? 20 : 0,
        }
      : s,
  );

  const updatedClub = syncClubCaptureNetwork(
    {
      ...club,
      balance: club.balance - hiringFee,
      captureNetwork: {
        ...net,
        scouts: prelimScouts,
        seasonCaptureBudgetUsed: net.seasonCaptureBudgetUsed + hiringFee,
      },
    },
    state.town,
    state.season,
  );

  // Assign newly hired scout to best unlocked location matching their reach
  if (nextHired && updatedClub.captureNetwork) {
    const matchLoc =
      updatedClub.captureNetwork.accessibleLocations.find(
        (l) => l.unlocked && l.scope === scout.networkReach,
      ) ?? updatedClub.captureNetwork.accessibleLocations[0];
    updatedClub.captureNetwork = {
      ...updatedClub.captureNetwork,
      scouts: updatedClub.captureNetwork.scouts.map((s) =>
        s.id === scoutId ? { ...s, assignedLocationId: matchLoc?.id ?? null } : s,
      ),
    };
  }

  const nextFinances: FinancialRecord[] = hiringFee > 0
    ? [
        {
          id: `fin_cap_scout_${scoutId}_s${state.season}_r${state.currentRound}`,
          round: state.currentRound,
          season: state.season,
          category: 'Base & Formação' as const,
          description: `Contratação de captação: ${scout.name} (${scout.role})`,
          amount: -hiringFee,
        },
        ...state.finances,
      ].slice(0, 90)
    : state.finances;

  return {
    state: {
      ...state,
      clubs: { ...state.clubs, [club.id]: updatedClub },
      finances: nextFinances,
    },
    ok: true,
    message: nextHired
      ? `${scout.name} (${scout.role} · alcance ${CAPTURE_SCOPE_LABELS[scout.networkReach]}) integrado à rede de captação.`
      : `${scout.name} desligado da equipe de captação.`,
  };
}

export function assignCaptureScout(
  state: GameState,
  scoutId: string,
  locationId: string | null,
  partnerId: string | null = null,
): { state: GameState; ok: boolean; message: string } {
  const club = state.clubs[state.userClubId];
  const net = club?.captureNetwork;
  if (!club || !net) return { state, ok: false, message: 'Rede indisponível.' };

  const scout = net.scouts.find((s) => s.id === scoutId && s.hired);
  if (!scout) return { state, ok: false, message: 'Profissional não contratado.' };

  if (locationId) {
    const loc = net.accessibleLocations.find((l) => l.id === locationId);
    if (!loc || !loc.unlocked) {
      return { state, ok: false, message: 'Região bloqueada para a rede atual do clube.' };
    }
    if (scopeRank(loc.scope) > scopeRank(scout.networkReach)) {
      return {
        state,
        ok: false,
        message: `${scout.name} tem alcance até ${CAPTURE_SCOPE_LABELS[scout.networkReach]} e não cobre ${loc.name}.`,
      };
    }
  }

  const nextScouts = net.scouts.map((s) =>
    s.id === scoutId
      ? {
          ...s,
          assignedLocationId: locationId,
          assignedPartnerId: partnerId,
        }
      : s,
  );

  const locName = locationId
    ? net.accessibleLocations.find((l) => l.id === locationId)?.name ?? 'Região'
    : 'Sem destino';

  return {
    state: {
      ...state,
      clubs: {
        ...state.clubs,
        [club.id]: {
          ...club,
          captureNetwork: {
            ...net,
            scouts: nextScouts,
          },
        },
      },
    },
    ok: true,
    message: locationId
      ? `${scout.name} designado para observar jovens em ${locName}.`
      : `${scout.name} aguardando nova designação.`,
  };
}

export function organizeOpenTrial(
  state: GameState,
  locationId: string,
  targetCategory: YouthCategoryId,
): { state: GameState; ok: boolean; message: string; trial?: YouthOpenTrial } {
  const club = state.clubs[state.userClubId];
  const net = club?.captureNetwork;
  const academy = club?.youthAcademy;
  if (!club || !net || !academy) {
    return { state, ok: false, message: 'Estrutura de base/captação indisponível.' };
  }

  const location = net.accessibleLocations.find((l) => l.id === locationId);
  if (!location || !location.unlocked) {
    return { state, ok: false, message: 'Localidade não desbloqueada na sua rede de captação.' };
  }

  const catState = academy.categories[targetCategory];
  if (!catState || !catState.active) {
    return {
      state,
      ok: false,
      message: `A categoria ${YOUTH_CATEGORY_SPECS[targetCategory].label} ainda não está ativa na sua base.`,
    };
  }

  if (
    net.lastTrialSeason === state.season &&
    net.lastTrialRound !== undefined &&
    state.currentRound - net.lastTrialRound < OPEN_TRIAL_COOLDOWN_ROUNDS
  ) {
    const remaining = OPEN_TRIAL_COOLDOWN_ROUNDS - (state.currentRound - net.lastTrialRound);
    return {
      state,
      ok: false,
      message: `A equipe de avaliação precisa de ${remaining} rodada(s) para organizar nova peneira aberta.`,
    };
  }

  const cost = getOpenTrialCost(club, location);
  if (club.balance < cost) {
    return {
      state,
      ok: false,
      message: `Saldo insuficiente para organizar a peneira em ${location.name}.`,
    };
  }

  const rng = createSeededRng(
    `trial_${state.worldSeed ?? 1}_${club.id}_${state.season}_${state.currentRound}_${location.id}_${targetCategory}`,
  );
  const leagueTier = state.leagues.find((l) => l.id === club.leagueId)?.tier ?? 3;
  const localPartners = net.partnerships.filter((p) => p.active && p.locationId === location.id);
  const youthPool = computeLocationYouthPool(location);

  // Participants scale naturally with city population, youth demographic share, club reputation, and local partners
  const repFactor = 0.6 + (club.reputation / 100) * 0.85;
  const partnerBoost = 1 + localPartners.length * 0.22;
  const participantsCount = clamp(
    Math.round((youthPool * 0.018 + 38) * repFactor * partnerBoost * (0.85 + rng() * 0.3)),
    28,
    420,
  );

  // Standouts surfaced depend on participants and scout quality (2 to 4 candidates)
  const scoutMetrics = getBestScoutMetricsForLocation(club, location.id);
  const standoutsCount = clamp(
    2 + (participantsCount >= 140 ? 1 : 0) + (scoutMetrics.potential >= 14 && rng() < 0.55 ? 1 : 0),
    2,
    4,
  );

  const catSpec = YOUTH_CATEGORY_SPECS[targetCategory];
  const ageRange: [number, number] = [catSpec.minAge, Math.min(19, catSpec.maxAge)];

  let popSeq = state.populationSequence ?? 1;
  const nextPlayers: Record<string, Player> = { ...state.players };
  const newReports: YouthCaptureReport[] = [];
  const discoveredIds: string[] = [];

  for (let i = 0; i < standoutsCount; i++) {
    const pid = `cap_trial_s${state.season}_r${state.currentRound}_p${popSeq++}`;
    const prospect = createRegionalYouthProspect({
      id: pid,
      season: state.season,
      round: state.currentRound,
      club,
      leagueTier,
      location,
      source: 'open_trial',
      sourceName: `Peneira Aberta · ${location.name}`,
      ageRange,
      partnerQuality: localPartners[0]?.structureQuality ?? 52,
      rng,
    });
    nextPlayers[prospect.id] = prospect;
    discoveredIds.push(prospect.id);

    const rivals = findCompetingClubsForProspect(state, prospect, location, club.id, rng);
    // Open trials have moderate initial knowledge (42-60%) -> fallible!
    const knowledge = clamp(42 + Math.round((scoutMetrics.ability - 8) * 1.4 + rng() * 10), 34, 66);
    newReports.push(
      buildYouthCaptureReport({
        prospect,
        club,
        scoutAbility: scoutMetrics.ability,
        scoutPotential: scoutMetrics.potential,
        source: 'open_trial',
        sourceName: `Peneira Aberta · ${location.name}`,
        location,
        knowledge,
        season: state.season,
        round: state.currentRound,
        interestedClubIds: rivals,
      }),
    );
  }

  const trial: YouthOpenTrial = {
    id: `trial_${club.id}_s${state.season}_r${state.currentRound}`,
    season: state.season,
    round: state.currentRound,
    locationId: location.id,
    locationName: location.name,
    scope: location.scope,
    targetCategory,
    cost,
    participantsCount,
    discoveredProspectIds: discoveredIds,
    status: 'concluida',
  };

  const mergedReports = [...newReports, ...net.reports].slice(0, MAX_REPORTS_PER_USER_CLUB);

  const nextClub: Club = {
    ...club,
    balance: club.balance - cost,
    captureNetwork: {
      ...net,
      reports: mergedReports,
      trials: [trial, ...net.trials].slice(0, 14),
      lastTrialRound: state.currentRound,
      lastTrialSeason: state.season,
      seasonCaptureBudgetUsed: net.seasonCaptureBudgetUsed + cost,
    },
  };

  return {
    state: {
      ...state,
      clubs: { ...state.clubs, [club.id]: nextClub },
      players: nextPlayers,
      populationSequence: popSeq,
      finances: [
        {
          id: `fin_trial_${trial.id}`,
          round: state.currentRound,
          season: state.season,
          category: 'Base & Formação' as const,
          description: `Peneira aberta em ${location.name} (${catSpec.label} · ${participantsCount} inscritos)`,
          amount: -cost,
        },
        ...state.finances,
      ].slice(0, 90),
    },
    ok: true,
    trial,
    message: `Peneira em ${location.name} avaliou ${participantsCount} jovens (${catSpec.label}) e destacou ${standoutsCount} nomes para relatório.`,
  };
}

export function toggleTrackCaptureProspect(
  state: GameState,
  prospectId: string,
): { state: GameState; ok: boolean; message: string } {
  const club = state.clubs[state.userClubId];
  const net = club?.captureNetwork;
  if (!club || !net) return { state, ok: false, message: 'Rede indisponível.' };

  const report = net.reports.find((r) => r.prospectId === prospectId);
  const prospect = state.players[prospectId];
  if (!report || !prospect) return { state, ok: false, message: 'Relatório não encontrado.' };

  const nextTracking = !report.trackingActive;
  const nextReports = net.reports.map((r) =>
    r.prospectId === prospectId ? { ...r, trackingActive: nextTracking } : r,
  );

  return {
    state: {
      ...state,
      clubs: {
        ...state.clubs,
        [club.id]: {
          ...club,
          captureNetwork: { ...net, reports: nextReports },
        },
      },
    },
    ok: true,
    message: nextTracking
      ? `${prospect.name} entrou em acompanhamento contínuo. Relatórios serão refinados a cada rodada.`
      : `Acompanhamento contínuo de ${prospect.name} pausado.`,
  };
}

export function inviteProspectToTrial(
  state: GameState,
  prospectId: string,
): { state: GameState; ok: boolean; message: string } {
  const club = state.clubs[state.userClubId];
  const net = club?.captureNetwork;
  const prospect = state.players[prospectId];
  if (!club || !net || !prospect) {
    return { state, ok: false, message: 'Jovem não disponível para avaliação.' };
  }
  if (!isUnattachedYouth(prospect)) {
    return { state, ok: false, message: `${prospect.name} já possui vínculo com outro clube.` };
  }

  const report = net.reports.find((r) => r.prospectId === prospectId);
  if (!report) {
    return { state, ok: false, message: 'Relatório de captação não encontrado.' };
  }
  if (report.trialStatus === 'em_avaliacao') {
    return { state, ok: false, message: `${prospect.name} já está em período de avaliação no CT.` };
  }
  if (report.trialStatus === 'concluida') {
    return { state, ok: false, message: `${prospect.name} já concluiu o período de avaliação.` };
  }

  const cost = getTrialInvitationCost(club, report.scope);
  if (club.balance < cost) {
    return { state, ok: false, message: 'Saldo insuficiente para custear hospedagem e avaliação do jovem.' };
  }

  const loc = net.accessibleLocations.find((l) => l.id === report.locationId) ?? net.accessibleLocations[0];
  const scoutMetrics = getBestScoutMetricsForLocation(club, loc.id);
  const boostedKnowledge = Math.min(92, report.knowledge + 14);
  const updatedReport: YouthCaptureReport = {
    ...buildYouthCaptureReport({
      prospect,
      club,
      scoutAbility: scoutMetrics.ability + 1,
      scoutPotential: scoutMetrics.potential + 1,
      source: report.source,
      sourceName: report.sourceName,
      location: loc,
      knowledge: boostedKnowledge,
      season: state.season,
      round: state.currentRound,
      existing: report,
      interestedClubIds: report.interestedClubIds,
    }),
    trackingActive: true,
    trialStatus: 'em_avaliacao',
    trialRoundsLeft: 2,
  };

  const historyEntry: YouthCaptureObservationEntry = {
    season: state.season,
    round: state.currentRound,
    clubId: club.id,
    clubName: club.name,
    source: report.source,
    sourceName: `Período de Avaliação no CT (${club.shortName})`,
    summary: `Convidado para treinos de avaliação por 2 rodadas (leitura ${boostedKnowledge}%).`,
    knowledge: boostedKnowledge,
  };

  const updatedProspect: Player = {
    ...prospect,
    captureObservationHistory: [...(prospect.captureObservationHistory || []), historyEntry],
  };

  return {
    state: {
      ...state,
      clubs: {
        ...state.clubs,
        [club.id]: {
          ...club,
          balance: club.balance - cost,
          captureNetwork: {
            ...net,
            reports: net.reports.map((r) => (r.prospectId === prospectId ? updatedReport : r)),
            seasonCaptureBudgetUsed: net.seasonCaptureBudgetUsed + cost,
          },
        },
      },
      players: {
        ...state.players,
        [prospect.id]: updatedProspect,
      },
      finances: [
        {
          id: `fin_trial_inv_${prospect.id}_s${state.season}_r${state.currentRound}`,
          round: state.currentRound,
          season: state.season,
          category: 'Base & Formação' as const,
          description: `Período de avaliação no CT: ${prospect.name} (${report.locationName})`,
          amount: -cost,
        },
        ...state.finances,
      ].slice(0, 90),
    },
    ok: true,
    message: `${prospect.name} aceitou o convite para 2 rodadas de avaliação no CT. A leitura técnica já foi refinada.`,
  };
}

export function offerAcademySpotToProspect(
  state: GameState,
  prospectId: string,
  targetCategory: YouthCategoryId,
  offerTier: CaptureOfferTier = 'bolsa_padrao',
): {
  state: GameState;
  ok: boolean;
  outcome: 'aceita' | 'recusada' | 'perdida_concorrencia' | 'invalida';
  winnerClubName?: string;
  message: string;
} {
  const club = state.clubs[state.userClubId];
  const net = club?.captureNetwork;
  const academy = club?.youthAcademy;
  const prospect = state.players[prospectId];

  if (!club || !net || !academy || !prospect) {
    return { state, ok: false, outcome: 'invalida', message: 'Jovem ou estrutura da base indisponível.' };
  }
  if (!isUnattachedYouth(prospect)) {
    return {
      state,
      ok: false,
      outcome: 'invalida',
      message: `${prospect.name} já assinou com outro clube e não está mais disponível.`,
    };
  }

  const catState = academy.categories[targetCategory];
  if (!catState || !catState.active) {
    return {
      state,
      ok: false,
      outcome: 'invalida',
      message: `Categoria ${YOUTH_CATEGORY_SPECS[targetCategory].label} não está ativa no clube.`,
    };
  }

  if (!canAssignYouthToCategory(prospect.age, targetCategory, true)) {
    return {
      state,
      ok: false,
      outcome: 'invalida',
      message: `${prospect.name} (${prospect.age} anos) não é compatível com a faixa etária do ${YOUTH_CATEGORY_SPECS[targetCategory].label}.`,
    };
  }

  const currentRoster = getClubYouthPlayers(state.players, club.id, targetCategory);
  if (currentRoster.length >= catState.maxCapacity) {
    return {
      state,
      ok: false,
      outcome: 'invalida',
      message: `O ${YOUTH_CATEGORY_SPECS[targetCategory].label} está lotado (${currentRoster.length}/${catState.maxCapacity}). Libere uma vaga ou amplie a base.`,
    };
  }

  if (offerTier === 'contrato_profissional' && prospect.age < 16) {
    return {
      state,
      ok: false,
      outcome: 'invalida',
      message: 'Contrato profissional na entrada da base só é permitido a partir dos 16 anos.',
    };
  }

  const signingCost =
    offerTier === 'contrato_profissional'
      ? Math.max(60_000, Math.round(prospect.marketValue * 0.28))
      : offerTier === 'bolsa_reforcada'
        ? Math.max(25_000, Math.round(prospect.marketValue * 0.14))
        : Math.max(10_000, Math.round(prospect.marketValue * 0.06));

  if (club.balance < signingCost) {
    return {
      state,
      ok: false,
      outcome: 'invalida',
      message: 'Saldo insuficiente para custear ajuda de custo / luvas de entrada na base.',
    };
  }

  const report = net.reports.find((r) => r.prospectId === prospectId);
  const originCity = prospect.originCity || report?.locationName || club.city;
  const rng = createSeededRng(
    `offer_${state.worldSeed ?? 1}_${club.id}_${prospect.id}_${state.season}_${state.currentRound}_${offerTier}`,
  );

  const hasLocalPartner = Boolean(
    report && net.partnerships.some((p) => p.active && p.locationId === report.locationId),
  );
  const userScore =
    scoreClubAppealForProspect({
      club,
      prospect,
      originCity,
      offerTier,
      hadTrialAtClub: report?.trialStatus === 'concluida' || report?.trialStatus === 'em_avaliacao',
      hasLocalPartner,
      rng,
    }) + getClubFormationReputationBonus(state, club.id);

  // Evaluate rival AI clubs interested in this prospect
  const rivalIds = report?.interestedClubIds || [];
  let bestRival: { club: Club; score: number; cat: YouthCategoryId } | null = null;
  for (const rid of rivalIds) {
    const rival = state.clubs[rid];
    if (!rival || !rival.youthAcademy || rival.balance < 100_000) continue;
    const rivalCat = getRecommendedYouthCategoryForAge(rival, prospect.age);
    const rivalCatState = rival.youthAcademy.categories[rivalCat];
    if (!rivalCatState || !rivalCatState.active) continue;
    if (!canAssignYouthToCategory(prospect.age, rivalCat, true)) continue;
    const rivalRosterCount = getClubYouthPlayers(state.players, rival.id, rivalCat).length;
    if (rivalRosterCount >= rivalCatState.maxCapacity) continue;

    const rivalHasPartner = Boolean(
      rival.captureNetwork?.partnerships.some(
        (p) => p.active && p.locationName.toLowerCase() === originCity.toLowerCase(),
      ),
    );
    const rivalOffer: CaptureOfferTier =
      rival.reputation >= 80 && prospect.potential >= 79 && prospect.age >= 16
        ? 'contrato_profissional'
        : rival.reputation >= 74
          ? 'bolsa_reforcada'
          : 'bolsa_padrao';

    const rivalScore =
      scoreClubAppealForProspect({
        club: rival,
        prospect,
        originCity,
        offerTier: rivalOffer,
        hadTrialAtClub: false,
        hasLocalPartner: rivalHasPartner,
        rng,
      }) + getClubFormationReputationBonus(state, rival.id);
    if (!bestRival || rivalScore > bestRival.score) {
      bestRival = { club: rival, score: rivalScore, cat: rivalCat };
    }
  }

  // Case 1: Lost to competing club
  if (bestRival && bestRival.score > userScore + 6) {
    const rivalContract: YouthContractType =
      prospect.age >= 16 && bestRival.club.reputation >= 80 ? 'profissional' : 'formacao';
    const rivalDraft: Player = {
      ...prospect,
      clubId: bestRival.club.id,
      squadLevel: 'youth',
      youthCategory: bestRival.cat,
      youthContractType: rivalContract,
      contractYears: rivalContract === 'profissional' ? 4 : 3,
      isHomegrown: true,
      originCity,
      originClubOrProject: prospect.originClubOrProject || report?.sourceName || 'Captação Regional',
      youthDevelopment:
        prospect.youthDevelopment ??
        createInitialYouthDevelopment(prospect, state.season, state.currentRound),
      captureObservationHistory: [
        ...(prospect.captureObservationHistory || []),
        {
          season: state.season,
          round: state.currentRound,
          clubId: bestRival.club.id,
          clubName: bestRival.club.name,
          source: prospect.youthOriginSource || 'regional_capture',
          sourceName: `Disputa de captação vencida por ${bestRival.club.name}`,
          summary: `Optou pelo projeto de formação de ${bestRival.club.name} (${YOUTH_CATEGORY_SPECS[bestRival.cat].label}).`,
          knowledge: report?.knowledge ?? 60,
        },
      ],
    };
    const signedByRival: Player = {
      ...rivalDraft,
      transferHistory: [],
      formationRecord: recordFormativeSeasonForPlayer(
        rivalDraft,
        bestRival.club,
        bestRival.cat,
        state.season,
        0,
        state.clubs,
      ),
      careerMilestones: appendCareerMilestone(prospect.careerMilestones, {
        id: `ms_cap_${state.season}_${prospect.id}_${bestRival.club.id}`,
        season: state.season,
        round: state.currentRound,
        kind: 'captacao',
        title: `Captado pelo ${bestRival.club.shortName}`,
        detail: `Descoberto em ${originCity} e integrado ao ${YOUTH_CATEGORY_SPECS[bestRival.cat].label}.`,
        clubId: bestRival.club.id,
        clubName: bestRival.club.name,
      }),
    };

    const nextUserReports = net.reports.map((r) =>
      r.prospectId === prospectId
        ? {
            ...r,
            trackingActive: false,
            trialStatus: 'concluida' as const,
            trialRoundsLeft: 0,
            offerStatus: 'perdida_concorrencia' as const,
            offerFeedback: `Assinou com ${bestRival!.club.name} após concorrência direta.`,
          }
        : r,
    );

    return {
      state: {
        ...state,
        players: { ...state.players, [prospect.id]: signedByRival },
        clubs: {
          ...state.clubs,
          [club.id]: {
            ...club,
            captureNetwork: {
              ...net,
              reports: nextUserReports,
              seasonLostToRivalsCount: net.seasonLostToRivalsCount + 1,
            },
          },
        },
      },
      ok: false,
      outcome: 'perdida_concorrencia',
      winnerClubName: bestRival.club.name,
      message: `${prospect.name} recusou nossa proposta e escolheu ingressar na base do ${bestRival.club.name}.`,
    };
  }

  // Case 2: Prospect rejects (e.g., far from family & weak offer / prefers waiting)
  const acceptanceThreshold = 34 + (prospect.potential >= 80 ? 8 : 0) + (club.city.toLowerCase() !== originCity.toLowerCase() && prospect.age <= 15 ? 8 : 0);
  if (userScore < acceptanceThreshold) {
    const reason =
      club.city.toLowerCase() !== originCity.toLowerCase() && prospect.age <= 15
        ? `A família preferiu manter ${prospect.name} próximo de ${originCity} neste momento.`
        : `${prospect.name} recusou as condições atuais e preferiu seguir em observação na origem.`;

    const nextReports = net.reports.map((r) =>
      r.prospectId === prospectId
        ? {
            ...r,
            offerStatus: 'recusada' as const,
            offerFeedback: reason,
          }
        : r,
    );

    return {
      state: {
        ...state,
        clubs: {
          ...state.clubs,
          [club.id]: {
            ...club,
            captureNetwork: {
              ...net,
              reports: nextReports,
            },
          },
        },
      },
      ok: false,
      outcome: 'recusada',
      message: reason,
    };
  }

  // Case 3: Accepted! Enroll the EXACT SAME Player into user's Youth Academy (Etapa 2)
  const contractType: YouthContractType =
    offerTier === 'contrato_profissional' ? 'profissional' : 'formacao';
  const nextWage =
    offerTier === 'contrato_profissional'
      ? Math.max(4_500, Math.round(prospect.wage * 1.9))
      : offerTier === 'bolsa_reforcada'
        ? Math.max(2_500, Math.round(prospect.wage * 1.35))
        : Math.max(1_500, prospect.wage);

  const enrolledDraft: Player = {
    ...prospect,
    clubId: club.id,
    squadLevel: 'youth',
    youthCategory: targetCategory,
    youthContractType: contractType,
    contractYears: contractType === 'profissional' ? 4 : 3,
    wage: nextWage,
    isHomegrown: true,
    originCity,
    originClubOrProject: prospect.originClubOrProject || report?.sourceName || 'Captação Regional',
    morale: 84,
    youthDevelopment:
      prospect.youthDevelopment ??
      createInitialYouthDevelopment(prospect, state.season, state.currentRound),
    ageLimitWarning: prospect.age >= YOUTH_CATEGORY_SPECS[targetCategory].alertAge,
    captureObservationHistory: [
      ...(prospect.captureObservationHistory || []),
      {
        season: state.season,
        round: state.currentRound,
        clubId: club.id,
        clubName: club.name,
        source: prospect.youthOriginSource || report?.source || 'regional_capture',
        sourceName: report?.sourceName || prospect.originClubOrProject || 'Rede de Captação',
        summary: `Integrado ao ${YOUTH_CATEGORY_SPECS[targetCategory].label} do ${club.name} (${contractType === 'profissional' ? 'Contrato Profissional' : 'Vínculo de Formação'}).`,
        knowledge: Math.max(report?.knowledge ?? 65, 70),
      },
    ],
  };
  const enrolledPlayer: Player = {
    ...enrolledDraft,
    transferHistory: [],
    formationRecord: recordFormativeSeasonForPlayer(
      enrolledDraft,
      club,
      targetCategory,
      state.season,
      0,
      state.clubs,
    ),
    careerMilestones: appendCareerMilestone(prospect.careerMilestones, {
      id: `ms_cap_${state.season}_${prospect.id}_${club.id}`,
      season: state.season,
      round: state.currentRound,
      kind: 'captacao',
      title: `Captado pelo ${club.shortName}`,
      detail: `Originário de ${originCity}, ingressou no ${YOUTH_CATEGORY_SPECS[targetCategory].label}.`,
      clubId: club.id,
      clubName: club.name,
    }),
  };

  const nextReports = net.reports.map((r) =>
    r.prospectId === prospectId
      ? {
          ...r,
          trackingActive: false,
          trialStatus: 'concluida' as const,
          trialRoundsLeft: 0,
          offerStatus: 'aceita' as const,
          offerFeedback: `Integrado ao ${YOUTH_CATEGORY_SPECS[targetCategory].label}.`,
        }
      : r,
  );

  return {
    state: {
      ...state,
      players: {
        ...state.players,
        [prospect.id]: enrolledPlayer,
      },
      clubs: {
        ...state.clubs,
        [club.id]: {
          ...club,
          balance: club.balance - signingCost,
          captureNetwork: {
            ...net,
            reports: nextReports,
            seasonCaptureBudgetUsed: net.seasonCaptureBudgetUsed + signingCost,
            seasonSigningsCount: net.seasonSigningsCount + 1,
          },
        },
      },
      finances: [
        {
          id: `fin_cap_sign_${prospect.id}_s${state.season}_r${state.currentRound}`,
          round: state.currentRound,
          season: state.season,
          category: 'Base & Formação' as const,
          description: `Captação de base: ${prospect.name} (${YOUTH_CATEGORY_SPECS[targetCategory].label} · ${originCity})`,
          amount: -signingCost,
        },
        ...state.finances,
      ].slice(0, 90),
    },
    ok: true,
    outcome: 'aceita',
    winnerClubName: club.name,
    message: `${prospect.name} (${prospect.age} anos · ${prospect.position}) aceitou a proposta e ingressou no ${YOUTH_CATEGORY_SPECS[targetCategory].label}!`,
  };
}

/**
 * Continuous round-by-round regional capture cycle for BOTH user club and AI clubs.
 * Keeps execution fast (O(P) single pre-index) so 50-season simulations stay snappy.
 */
export function advanceRegionalCaptureRound(state: GameState): GameState {
  const rng = createSeededRng(
    `cap_round_${state.worldSeed ?? 1}_s${state.season}_r${state.currentRound}`,
  );
  const leagueTierById = new Map(state.leagues.map((l) => [l.id, l.tier]));
  const nextClubs: Record<string, Club> = { ...state.clubs };
  const nextPlayers: Record<string, Player> = { ...state.players };
  let popSeq = state.populationSequence ?? 1;

  // Pre-index club youth counts by clubId -> categoryId and unattached youth pool in O(P)
  const youthCountByClubCat = new Map<string, Record<YouthCategoryId, number>>();
  const unattachedProspects: Player[] = [];
  for (const p of Object.values(nextPlayers)) {
    if (!isPlayerActive(p)) continue;
    if (isYouthAcademyPlayer(p) && p.clubId && p.youthCategory) {
      let counts = youthCountByClubCat.get(p.clubId);
      if (!counts) {
        counts = { sub15: 0, sub17: 0, sub18: 0, sub20: 0 };
        youthCountByClubCat.set(p.clubId, counts);
      }
      counts[p.youthCategory]++;
    } else if (isUnattachedYouth(p)) {
      unattachedProspects.push(p);
    }
  }

  // 1. User club continuous capture cycle
  const userClubRaw = nextClubs[state.userClubId];
  const userClub = userClubRaw
    ? syncClubCaptureNetwork(userClubRaw, state.town, state.season)
    : null;

  if (userClub && userClub.captureNetwork) {
    const net = userClub.captureNetwork;
    const locMap = new Map(net.accessibleLocations.map((l) => [l.id, l]));
    let nextReports = [...net.reports];
    const existingReportIds = new Set(nextReports.map((r) => r.prospectId));

    // A. Advance active trial invitations & tracked prospect monitoring
    nextReports = nextReports.map((rep) => {
      const prospect = nextPlayers[rep.prospectId];
      if (!prospect || !isPlayerActive(prospect)) return rep;

      // If an AI club signed this prospect externally, update status
      if (prospect.clubId && prospect.clubId !== userClub.id && rep.offerStatus === 'nenhuma') {
        const signerName = nextClubs[prospect.clubId]?.name || 'clube rival';
        return {
          ...rep,
          trackingActive: false,
          trialStatus: 'concluida',
          trialRoundsLeft: 0,
          offerStatus: 'perdida_concorrencia',
          offerFeedback: `Assinou com ${signerName}.`,
        };
      }

      if (!isUnattachedYouth(prospect)) return rep;

      const loc = locMap.get(rep.locationId) ?? net.accessibleLocations[0];
      const scoutMetrics = getBestScoutMetricsForLocation(userClub, loc.id);

      if (rep.trialStatus === 'em_avaliacao') {
        const nextLeft = Math.max(0, rep.trialRoundsLeft - 1);
        const nextKnowledge = Math.min(94, rep.knowledge + 16);
        const refreshed = buildYouthCaptureReport({
          prospect,
          club: userClub,
          scoutAbility: scoutMetrics.ability + 2,
          scoutPotential: scoutMetrics.potential + 2,
          source: rep.source,
          sourceName: rep.sourceName,
          location: loc,
          knowledge: nextKnowledge,
          season: state.season,
          round: state.currentRound,
          existing: rep,
          interestedClubIds: rep.interestedClubIds,
        });
        nextPlayers[prospect.id] = {
          ...prospect,
          captureObservationHistory: [
            ...(prospect.captureObservationHistory || []),
            {
              season: state.season,
              round: state.currentRound,
              clubId: userClub.id,
              clubName: userClub.name,
              source: rep.source,
              sourceName: `Avaliação no CT (${userClub.shortName})`,
              summary:
                nextLeft === 0
                  ? `Período de avaliação concluído com leitura detalhada (${nextKnowledge}%).`
                  : `Progresso nos treinos de avaliação (leitura ${nextKnowledge}%).`,
              knowledge: nextKnowledge,
            },
          ],
        };
        return {
          ...refreshed,
          trialStatus: nextLeft === 0 ? 'concluida' : 'em_avaliacao',
          trialRoundsLeft: nextLeft,
        };
      }

      if (rep.trackingActive && rep.knowledge < 86) {
        const gain = 7 + Math.floor(scoutMetrics.ability / 4);
        return buildYouthCaptureReport({
          prospect,
          club: userClub,
          scoutAbility: scoutMetrics.ability,
          scoutPotential: scoutMetrics.potential,
          source: rep.source,
          sourceName: rep.sourceName,
          location: loc,
          knowledge: Math.min(86, rep.knowledge + gain),
          season: state.season,
          round: state.currentRound,
          existing: rep,
          interestedClubIds: rep.interestedClubIds,
        });
      }

      return rep;
    });

    // B. Advance hired capture scouts' missions -> discover new prospect in their assigned location
    const leagueTier = leagueTierById.get(userClub.leagueId) ?? 3;
    const nextScouts = net.scouts.map((scout) => {
      if (!scout.hired || !scout.assignedLocationId) return scout;
      const loc = locMap.get(scout.assignedLocationId);
      if (!loc || !loc.unlocked) return scout;

      const gain = 24 + scout.judgingAbility * 1.1;
      let nextProg = scout.missionProgress + gain;

      if (nextProg >= 100 && nextReports.length < MAX_REPORTS_PER_USER_CLUB) {
        nextProg -= 100;
        const partner =
          (scout.assignedPartnerId
            ? net.partnerships.find((p) => p.id === scout.assignedPartnerId && p.active)
            : net.partnerships.find((p) => p.active && p.locationId === loc.id)) ?? null;

        // Reuse an existing unattached prospect from same region occasionally, or surface a fresh regional youngster
        const reusable = unattachedProspects.find(
          (p) =>
            !existingReportIds.has(p.id) &&
            isUnattachedYouth(p) &&
            p.region === loc.region &&
            p.age >= 13 &&
            p.age <= 18,
        );

        let targetProspect: Player;
        const source: YouthOriginSource = partner
          ? partner.isMunicipalHometown || partner.type === 'projeto_social'
            ? 'community_project'
            : 'regional_capture'
          : 'scout_network';
        const sourceName = partner ? partner.name : `Olheiro ${scout.name} (${loc.name})`;

        if (reusable && rng() < 0.35) {
          targetProspect = reusable;
        } else {
          const pid = `cap_s${state.season}_r${state.currentRound}_p${popSeq++}`;
          targetProspect = createRegionalYouthProspect({
            id: pid,
            season: state.season,
            round: state.currentRound,
            club: userClub,
            leagueTier,
            location: loc,
            source,
            sourceName,
            ageRange: partner ? partner.ageRange : [13, 18],
            partnerQuality: partner?.structureQuality ?? 56,
            rng,
          });
          nextPlayers[targetProspect.id] = targetProspect;
          unattachedProspects.push(targetProspect);
        }

        existingReportIds.add(targetProspect.id);
        const rivals = findCompetingClubsForProspect(
          state,
          targetProspect,
          loc,
          userClub.id,
          rng,
        );
        const knowledge = clamp(32 + scout.judgingAbility + Math.round(rng() * 14), 30, 68);

        nextReports.unshift(
          buildYouthCaptureReport({
            prospect: targetProspect,
            club: userClub,
            scoutAbility: scout.judgingAbility,
            scoutPotential: scout.judgingPotential,
            source,
            sourceName,
            location: loc,
            knowledge,
            season: state.season,
            round: state.currentRound,
            interestedClubIds: rivals,
          }),
        );
      }

      return { ...scout, missionProgress: Math.round(nextProg) };
    });

    // C. Periodic direct referral from active grassroots partnerships (based on population & relationship)
    const activePartners = net.partnerships.filter((p) => p.active);
    if (
      activePartners.length > 0 &&
      nextReports.length < MAX_REPORTS_PER_USER_CLUB &&
      state.currentRound % 3 === 0
    ) {
      const partner = activePartners[(state.currentRound + state.season) % activePartners.length];
      const loc = locMap.get(partner.locationId) ?? net.accessibleLocations[0];
      const referralChance = clamp(
        0.24 + (partner.relationship / 100) * 0.25 + (partner.structureQuality / 100) * 0.2 + (loc.population >= 500_000 ? 0.1 : 0),
        0.2,
        0.82,
      );
      if (rng() < referralChance) {
        const pid = `cap_ref_s${state.season}_r${state.currentRound}_p${popSeq++}`;
        const source: YouthOriginSource =
          partner.isMunicipalHometown || partner.type === 'projeto_social'
            ? 'community_project'
            : 'regional_capture';
        const prospect = createRegionalYouthProspect({
          id: pid,
          season: state.season,
          round: state.currentRound,
          club: userClub,
          leagueTier,
          location: loc,
          source,
          sourceName: partner.name,
          ageRange: partner.ageRange,
          partnerQuality: partner.structureQuality,
          regionRepBonus: getRegionCaptureQualityBonus(state, loc.name, userClub.country),
          rng,
        });
        nextPlayers[prospect.id] = prospect;
        unattachedProspects.push(prospect);

        const scoutMetrics = getBestScoutMetricsForLocation(userClub, loc.id);
        const rivals = findCompetingClubsForProspect(state, prospect, loc, userClub.id, rng);
        nextReports.unshift(
          buildYouthCaptureReport({
            prospect,
            club: userClub,
            scoutAbility: scoutMetrics.ability,
            scoutPotential: scoutMetrics.potential,
            source,
            sourceName: partner.name,
            location: loc,
            knowledge: clamp(38 + Math.round(partner.structureQuality * 0.22), 36, 66),
            season: state.season,
            round: state.currentRound,
            interestedClubIds: rivals,
          }),
        );
      }
    }

    nextClubs[userClub.id] = {
      ...userClub,
      captureNetwork: {
        ...net,
        scouts: nextScouts,
        reports: nextReports.slice(0, MAX_REPORTS_PER_USER_CLUB),
      },
    };
  }

  // 2. AI Clubs Continuous Capture Network (rotating slice of ~14 clubs per round -> all 91 clubs operate every season)
  const aiClubIds = Object.keys(nextClubs).filter((id) => id !== state.userClubId);
  const sliceSize = 14;
  const startIdx = ((state.currentRound - 1) * sliceSize) % Math.max(1, aiClubIds.length);
  const protectedByUserTrial = new Set(
    (nextClubs[state.userClubId]?.captureNetwork?.reports || [])
      .filter((r) => r.trialStatus === 'em_avaliacao')
      .map((r) => r.prospectId),
  );

  for (let i = 0; i < Math.min(sliceSize, aiClubIds.length); i++) {
    const cid = aiClubIds[(startIdx + i) % aiClubIds.length];
    const aiClubRaw = nextClubs[cid];
    if (!aiClubRaw || !aiClubRaw.youthAcademy) continue;
    const aiClub = syncClubCaptureNetwork(aiClubRaw, null, state.season);
    const net = aiClub.captureNetwork;
    if (!net) continue;

    let updatedNet = net;
    let updatedBalance = aiClub.balance;

    // Periodic budget-aware partnership & scout adjustment
    const weeklyCaptureCost = computeClubCaptureWeeklyCost(aiClub).totalWeeklyCost;
    if (updatedBalance > 1_600_000 && weeklyCaptureCost < Math.max(20_000, aiClub.sponsorWeekly * 0.14)) {
      const unlockablePartner = updatedNet.partnerships.find((p) => {
        if (p.active) return false;
        const loc = updatedNet.accessibleLocations.find((l) => l.id === p.locationId);
        return Boolean(loc?.unlocked);
      });
      if (unlockablePartner && rng() < 0.20) {
        const fee = unlockablePartner.weeklyCost * 3;
        if (updatedBalance > fee * 4) {
          updatedBalance -= fee;
          updatedNet = {
            ...updatedNet,
            partnerships: updatedNet.partnerships.map((p) =>
              p.id === unlockablePartner.id ? { ...p, active: true, establishedSeason: state.season } : p,
            ),
            seasonCaptureBudgetUsed: updatedNet.seasonCaptureBudgetUsed + fee,
          };
        }
      }
    } else if (updatedBalance < 250_000) {
      // Cost discipline: pause non-municipal optional partner and excess capture scouts if low/negative on cash
      const expendable = updatedNet.partnerships.find(
        (p) => p.active && p.type !== 'escolinha_municipal',
      );
      if (expendable) {
        updatedNet = {
          ...updatedNet,
          partnerships: updatedNet.partnerships.map((p) =>
            p.id === expendable.id ? { ...p, active: false } : p,
          ),
        };
      }
      if (updatedBalance < 0) {
        const hiredScouts = updatedNet.scouts.filter((s) => s.hired);
        if (hiredScouts.length > 1) {
          const priciestScout = [...hiredScouts].sort((a, b) => b.weeklyWage - a.weeklyWage)[0];
          updatedNet = {
            ...updatedNet,
            scouts: updatedNet.scouts.map((s) =>
              s.id === priciestScout.id ? { ...s, hired: false, assignedLocationId: null } : s,
            ),
          };
        }
      }
    }

    // AI club looks to recruit a young prospect into an active category that has room (respects maxCapacity!)
    const counts = youthCountByClubCat.get(cid) ?? { sub15: 0, sub17: 0, sub18: 0, sub20: 0 };
    const openCat = YOUTH_CATEGORY_ORDER.find((catId) => {
      const catState = aiClub.youthAcademy!.categories[catId];
      return catState.active && counts[catId] < catState.maxCapacity;
    });

    if (openCat && rng() < 0.48) {
      const catSpec = YOUTH_CATEGORY_SPECS[openCat];
      const unlockedLocs = updatedNet.accessibleLocations.filter((l) => l.unlocked);
      const activePartners = updatedNet.partnerships.filter((p) => p.active);

      // First check if an existing unattached prospect fits this club's region & category
      const matchingExisting = unattachedProspects.find(
        (p) =>
          isUnattachedYouth(p) &&
          !protectedByUserTrial.has(p.id) &&
          canAssignYouthToCategory(p.age, openCat, false) &&
          unlockedLocs.some((l) => l.region === p.region),
      );

      let chosenProspect: Player | null = null;
      let chosenSource: YouthOriginSource = 'regional_capture';
      let chosenSourceName = `Captação Regional (${aiClub.shortName})`;

      if (matchingExisting && rng() < 0.42) {
        // Competitive signing of existing unattached prospect (zero duplication!)
        chosenProspect = matchingExisting;
        chosenSource = matchingExisting.youthOriginSource || 'regional_capture';
        chosenSourceName = matchingExisting.originClubOrProject || chosenSourceName;
      } else if (unlockedLocs.length > 0 && rng() < 0.68) {
        // AI club discovers & enrolls via partner school, open trial, or capture scout network
        const methodRoll = rng();
        const partner =
          methodRoll < 0.55 && activePartners.length > 0
            ? activePartners[Math.floor(rng() * activePartners.length)]
            : null;
        const loc =
          (partner && unlockedLocs.find((l) => l.id === partner.locationId)) ||
          unlockedLocs[Math.floor(rng() * unlockedLocs.length)];

        if (partner) {
          chosenSource =
            partner.type === 'escolinha_municipal' || partner.type === 'projeto_social'
              ? 'community_project'
              : 'regional_capture';
          chosenSourceName = partner.name;
        } else if (methodRoll < 0.80) {
          chosenSource = 'open_trial';
          chosenSourceName = `Peneira de ${aiClub.shortName} (${loc.name})`;
        } else {
          chosenSource = 'scout_network';
          chosenSourceName = `Olheiro de Base (${loc.name})`;
        }

        const pid = `cap_ai_s${state.season}_r${state.currentRound}_p${popSeq++}`;
        const leagueTier = leagueTierById.get(aiClub.leagueId) ?? 3;
        chosenProspect = createRegionalYouthProspect({
          id: pid,
          season: state.season,
          round: state.currentRound,
          club: aiClub,
          leagueTier,
          location: loc,
          source: chosenSource,
          sourceName: chosenSourceName,
          ageRange: [catSpec.minAge, Math.min(19, catSpec.maxAge)],
          partnerQuality: partner?.structureQuality ?? 54,
          regionRepBonus: getRegionCaptureQualityBonus(state, loc.name, aiClub.country),
          rng,
        });
      }

      if (chosenProspect) {
        const contractType: YouthContractType =
          chosenProspect.age >= 16 && aiClub.reputation >= 78 ? 'profissional' : 'formacao';
        const enrolledDraft: Player = {
          ...chosenProspect,
          clubId: aiClub.id,
          squadLevel: 'youth',
          youthCategory: openCat,
          youthContractType: contractType,
          contractYears: contractType === 'profissional' ? 4 : 3,
          isHomegrown: true,
          youthOriginSource: chosenSource,
          originCity: chosenProspect.originCity || aiClub.city,
          originClubOrProject: chosenProspect.originClubOrProject || chosenSourceName,
          youthDevelopment:
            chosenProspect.youthDevelopment ??
            createInitialYouthDevelopment(chosenProspect, state.season, state.currentRound),
          captureObservationHistory: [
            ...(chosenProspect.captureObservationHistory || []),
            {
              season: state.season,
              round: state.currentRound,
              clubId: aiClub.id,
              clubName: aiClub.name,
              source: chosenSource,
              sourceName: chosenSourceName,
              summary: `Captado para o ${catSpec.label} do ${aiClub.name}.`,
              knowledge: 70,
            },
          ],
        };
        const enrolled: Player = {
          ...enrolledDraft,
          transferHistory: [],
          formationRecord: recordFormativeSeasonForPlayer(
            enrolledDraft,
            aiClub,
            openCat,
            state.season,
            0,
            nextClubs,
          ),
          careerMilestones: appendCareerMilestone(chosenProspect.careerMilestones, {
            id: `ms_cap_${state.season}_${chosenProspect.id}_${aiClub.id}`,
            season: state.season,
            round: state.currentRound,
            kind: 'captacao',
            title: `Captado pelo ${aiClub.shortName}`,
            detail: `Integrado ao ${catSpec.label} via ${chosenSourceName}.`,
            clubId: aiClub.id,
            clubName: aiClub.name,
          }),
        };
        nextPlayers[enrolled.id] = enrolled;
        counts[openCat]++;
        youthCountByClubCat.set(cid, counts);
        updatedNet = {
          ...updatedNet,
          seasonSigningsCount: updatedNet.seasonSigningsCount + 1,
          reports: updatedNet.reports.slice(0, MAX_REPORTS_PER_AI_CLUB),
        };
      }
    }

    nextClubs[cid] = {
      ...aiClub,
      balance: updatedBalance,
      captureNetwork: updatedNet,
    };
  }

  // 3. Keep global unattached capture prospect pool bounded (protect user's active reports)
  const userReportedIds = new Set(
    (nextClubs[state.userClubId]?.captureNetwork?.reports || []).map((r) => r.prospectId),
  );
  const currentUnattached = Object.values(nextPlayers).filter((p) => isUnattachedYouth(p));
  if (currentUnattached.length > MAX_UNATTACHED_CAPTURE_PROSPECTS) {
    const prunable = currentUnattached
      .filter((p) => !userReportedIds.has(p.id))
      .sort((a, b) => (a.generatedSeason ?? 0) - (b.generatedSeason ?? 0) || b.age - a.age);
    const excess = currentUnattached.length - MAX_UNATTACHED_CAPTURE_PROSPECTS;
    for (let i = 0; i < Math.min(excess, prunable.length); i++) {
      delete nextPlayers[prunable[i].id];
    }
  }

  return {
    ...state,
    clubs: nextClubs,
    players: nextPlayers,
    populationSequence: popSeq,
  };
}

/**
 * Annual maintenance called at season turnover:
 * - Syncs unlocked locations and municipal partnerships with updated town/reputation/facilities.
 * - Cleans stale reports referencing retired/pruned/old prospects.
 * - Resets season counters cleanly.
 */
export function runAnnualCaptureMaintenance(state: GameState): GameState {
  const nextClubs: Record<string, Club> = {};
  const nextPlayers: Record<string, Player> = { ...state.players };

  // Clean unattached capture prospects aged >= 19 that were never signed (so database stays lean over 50 seasons)
  for (const p of Object.values(nextPlayers)) {
    if (isUnattachedYouth(p) && p.age >= 19) {
      delete nextPlayers[p.id];
    }
  }

  for (const club of Object.values(state.clubs)) {
    const synced = syncClubCaptureNetwork(
      club,
      club.id === state.userClubId ? state.town : null,
      state.season,
    );
    const net = synced.captureNetwork;
    if (!net) {
      nextClubs[club.id] = synced;
      continue;
    }

    const cleanedReports = net.reports
      .filter((rep) => {
        const p = nextPlayers[rep.prospectId];
        if (!p || !isPlayerActive(p)) return false;
        // Keep active unattached prospects and recent decisions from last season
        if (isUnattachedYouth(p)) return true;
        return rep.discoveredSeason >= state.season - 1;
      })
      .map((rep) => {
        const p = nextPlayers[rep.prospectId];
        if (!p || !isUnattachedYouth(p)) return rep;
        return {
          ...rep,
          recommendedCategory: getRecommendedYouthCategoryForAge(synced, p.age),
        };
      })
      .slice(0, club.id === state.userClubId ? MAX_REPORTS_PER_USER_CLUB : MAX_REPORTS_PER_AI_CLUB);

    nextClubs[club.id] = {
      ...synced,
      captureNetwork: {
        ...net,
        reports: cleanedReports,
        lastTrialRound: undefined,
        lastTrialSeason: undefined,
        seasonCaptureBudgetUsed: 0,
        seasonSigningsCount: 0,
        seasonLostToRivalsCount: 0,
      },
    };
  }

  return {
    ...state,
    clubs: nextClubs,
    players: nextPlayers,
  };
}

export function formatAttributeRangeTen(min: number, max: number): string {
  return min === max ? formatTenScale(min) : `${formatTenScale(min)}–${formatTenScale(max)}`;
}
