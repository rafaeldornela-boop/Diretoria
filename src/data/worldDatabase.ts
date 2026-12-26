import {
  Club,
  CustomClubOptions,
  League,
  Player,
  PlayerAttributes,
  PlayerRole,
  PlayerSeasonStats,
  Position,
  Scout,
  ScoutingRegion,
} from '../types/game';
import { autoPickBestLineup, FORMATION_SLOTS } from '../engine/tacticsEngine';
import {
  computeHiddenOverallFromAttributes,
  derivePositionalIdentity,
  generateCoherentPersonalityAndTraits,
  generateSpecializedAttributes,
  inferPlayingProfile,
  mapProfileToTacticalRole,
  sampleProceduralPlayerLevel,
} from '../engine/playerIdentityEngine';
import { ensurePlayerPhysicalProfile } from '../engine/injuryEngine';
import {
  CORE_SQUAD_POSITION_TEMPLATE,
  DEPTH_SQUAD_POSITION_TEMPLATE,
  PROFESSIONAL_SQUAD_POSITION_TEMPLATE,
} from '../engine/squadMinimumRule';
import {
  BRAZILIAN_CLUB_SEEDS,
  ClubSeed,
  CONMEBOL_CLUB_SEEDS,
} from './brazilianClubsData';
import {
  buildRegionNameList,
  generatePersonNameForNationality,
} from './nameDatabase';

function createRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function emptySeasonStats(): PlayerSeasonStats {
  return {
    matches: 0,
    minutes: 0,
    goals: 0,
    assists: 0,
    xg: 0,
    xa: 0,
    shots: 0,
    shotsOnTarget: 0,
    passesAttempted: 0,
    passesCompleted: 0,
    tackles: 0,
    interceptions: 0,
    saves: 0,
    yellowCards: 0,
    redCards: 0,
    ratingSum: 0,
    ratingCount: 0,
    ovrDelta: 0,
  };
}

export const WORLD_LEAGUES: League[] = [
  {
    id: 'br_a',
    name: 'Brasileirão Série A',
    country: 'Brasil',
    tier: 1,
    reputation: 85,
    prizePoolFirst: 48_000_000,
    relegationSpots: 3,
    relegatesToLeagueId: 'br_b',
  },
  {
    id: 'br_b',
    name: 'Brasileirão Série B',
    country: 'Brasil',
    tier: 2,
    reputation: 73,
    prizePoolFirst: 14_000_000,
    promotionSpots: 3,
    promotesToLeagueId: 'br_a',
    relegationSpots: 3,
    relegatesToLeagueId: 'br_c',
  },
  {
    id: 'br_c',
    name: 'Brasileirão Série C',
    country: 'Brasil',
    tier: 3,
    reputation: 64,
    prizePoolFirst: 4_500_000,
    promotionSpots: 3,
    promotesToLeagueId: 'br_b',
    relegationSpots: 3,
    relegatesToLeagueId: 'br_d',
  },
  {
    id: 'br_d',
    name: 'Brasileirão Série D',
    country: 'Brasil',
    tier: 4,
    reputation: 56,
    prizePoolFirst: 1_800_000,
    promotionSpots: 3,
    promotesToLeagueId: 'br_c',
  },
  { id: 'eng_pl', name: 'Premier League', country: 'Inglaterra', tier: 1, reputation: 95, prizePoolFirst: 180_000_000 },
  { id: 'esp_ll', name: 'La Liga', country: 'Espanha', tier: 1, reputation: 92, prizePoolFirst: 150_000_000 },
  { id: 'ita_sa', name: 'Serie A', country: 'Itália', tier: 1, reputation: 88, prizePoolFirst: 120_000_000 },
  { id: 'ger_bl', name: 'Bundesliga', country: 'Alemanha', tier: 1, reputation: 89, prizePoolFirst: 125_000_000 },
  { id: 'fra_l1', name: 'Ligue 1', country: 'França', tier: 1, reputation: 85, prizePoolFirst: 95_000_000 },
];

const EUROPEAN_CLUB_SEEDS: Omit<ClubSeed, 'city'>[] = [

  // Premier League
  {
    id: 'man_city',
    name: 'Manchester City',
    shortName: 'MCI',
    leagueId: 'eng_pl',
    country: 'Inglaterra',
    region: 'Europa Ocidental',
    primaryColor: '#38BDF8',
    secondaryColor: '#FFFFFF',
    stadiumName: 'Etihad Stadium',
    stadiumCapacity: 53400,
    reputation: 95,
    baseOvr: 84,
    formation: '4-1-4-1',
    stars: [
      { name: 'Erling Haaland', pos: 'ATA', age: 25, ovr: 91, pot: 94, nat: 'Noruega' },
      { name: 'Rodri Hernández', pos: 'VOL', age: 28, ovr: 91, pot: 91, nat: 'Espanha' },
      { name: 'Phil Foden', pos: 'MEI', age: 25, ovr: 88, pot: 91, nat: 'Inglaterra' },
      { name: 'Rúben Dias', pos: 'ZAG', age: 27, ovr: 88, pot: 89, nat: 'Portugal' },
      { name: 'Ederson Moraes', pos: 'GOL', age: 31, ovr: 87, pot: 87, nat: 'Brasil' },
    ],
  },
  {
    id: 'arsenal',
    name: 'Arsenal FC',
    shortName: 'ARS',
    leagueId: 'eng_pl',
    country: 'Inglaterra',
    region: 'Europa Ocidental',
    primaryColor: '#DC2626',
    secondaryColor: '#F8FAFC',
    stadiumName: 'Emirates Stadium',
    stadiumCapacity: 60704,
    reputation: 92,
    baseOvr: 83,
    formation: '4-3-3',
    stars: [
      { name: 'Bukayo Saka', pos: 'PD', age: 23, ovr: 88, pot: 92, nat: 'Inglaterra' },
      { name: 'Martin Ødegaard', pos: 'MEI', age: 26, ovr: 89, pot: 90, nat: 'Noruega' },
      { name: 'William Saliba', pos: 'ZAG', age: 24, ovr: 88, pot: 92, nat: 'França' },
      { name: 'Declan Rice', pos: 'VOL', age: 26, ovr: 87, pot: 89, nat: 'Inglaterra' },
    ],
  },
  {
    id: 'liverpool',
    name: 'Liverpool FC',
    shortName: 'LIV',
    leagueId: 'eng_pl',
    country: 'Inglaterra',
    region: 'Europa Ocidental',
    primaryColor: '#B91C1C',
    secondaryColor: '#FDE047',
    stadiumName: 'Anfield',
    stadiumCapacity: 61276,
    reputation: 93,
    baseOvr: 83,
    formation: '4-2-3-1',
    stars: [
      { name: 'Mohamed Salah', pos: 'PD', age: 32, ovr: 89, pot: 89, nat: 'Egito' },
      { name: 'Virgil van Dijk', pos: 'ZAG', age: 33, ovr: 89, pot: 89, nat: 'Holanda' },
      { name: 'Alexis Mac Allister', pos: 'MC', age: 26, ovr: 86, pot: 88, nat: 'Argentina' },
      { name: 'Alisson Becker', pos: 'GOL', age: 32, ovr: 89, pot: 89, nat: 'Brasil' },
    ],
  },
  {
    id: 'chelsea',
    name: 'Chelsea FC',
    shortName: 'CHE',
    leagueId: 'eng_pl',
    country: 'Inglaterra',
    region: 'Europa Ocidental',
    primaryColor: '#1D4ED8',
    secondaryColor: '#FFFFFF',
    stadiumName: 'Stamford Bridge',
    stadiumCapacity: 40343,
    reputation: 88,
    baseOvr: 80,
    formation: '4-2-3-1',
    stars: [
      { name: 'Cole Palmer', pos: 'MEI', age: 23, ovr: 86, pot: 91, nat: 'Inglaterra' },
      { name: 'Moisés Caicedo', pos: 'VOL', age: 23, ovr: 84, pot: 88, nat: 'Equador' },
      { name: 'Enzo Fernández', pos: 'MC', age: 24, ovr: 83, pot: 88, nat: 'Argentina' },
    ],
  },
  {
    id: 'tottenham',
    name: 'Tottenham Hotspur',
    shortName: 'TOT',
    leagueId: 'eng_pl',
    country: 'Inglaterra',
    region: 'Europa Ocidental',
    primaryColor: '#E2E8F0',
    secondaryColor: '#0F172A',
    stadiumName: 'Tottenham Stadium',
    stadiumCapacity: 62850,
    reputation: 86,
    baseOvr: 79,
    formation: '4-3-3',
    stars: [
      { name: 'Heung-min Son', pos: 'PE', age: 32, ovr: 86, pot: 86, nat: 'Coreia do Sul' },
      { name: 'Cristian Romero', pos: 'ZAG', age: 26, ovr: 84, pot: 86, nat: 'Argentina' },
    ],
  },
  {
    id: 'aston_villa',
    name: 'Aston Villa',
    shortName: 'AVL',
    leagueId: 'eng_pl',
    country: 'Inglaterra',
    region: 'Europa Ocidental',
    primaryColor: '#7C2D12',
    secondaryColor: '#7DD3FC',
    stadiumName: 'Villa Park',
    stadiumCapacity: 42657,
    reputation: 84,
    baseOvr: 79,
    formation: '4-2-3-1',
    stars: [
      { name: 'Ollie Watkins', pos: 'ATA', age: 29, ovr: 84, pot: 84, nat: 'Inglaterra' },
      { name: 'Emiliano Martínez', pos: 'GOL', age: 32, ovr: 86, pot: 86, nat: 'Argentina' },
    ],
  },
  {
    id: 'man_utd',
    name: 'Manchester United',
    shortName: 'MUN',
    leagueId: 'eng_pl',
    country: 'Inglaterra',
    region: 'Europa Ocidental',
    primaryColor: '#B91C1C',
    secondaryColor: '#111827',
    stadiumName: 'Old Trafford',
    stadiumCapacity: 74310,
    reputation: 89,
    baseOvr: 80,
    formation: '3-5-2',
    stars: [
      { name: 'Bruno Fernandes', pos: 'MEI', age: 30, ovr: 87, pot: 87, nat: 'Portugal' },
      { name: 'Kobbie Mainoo', pos: 'MC', age: 20, ovr: 80, pot: 89, nat: 'Inglaterra' },
    ],
  },
  {
    id: 'newcastle',
    name: 'Newcastle United',
    shortName: 'NEW',
    leagueId: 'eng_pl',
    country: 'Inglaterra',
    region: 'Europa Ocidental',
    primaryColor: '#111827',
    secondaryColor: '#F8FAFC',
    stadiumName: 'St. James Park',
    stadiumCapacity: 52305,
    reputation: 85,
    baseOvr: 80,
    formation: '4-3-3',
    stars: [
      { name: 'Alexander Isak', pos: 'ATA', age: 25, ovr: 86, pot: 89, nat: 'Suécia' },
      { name: 'Bruno Guimarães', pos: 'MC', age: 27, ovr: 86, pot: 87, nat: 'Brasil' },
    ],
  },

  // La Liga
  {
    id: 'real_madrid',
    name: 'Real Madrid',
    shortName: 'RMA',
    leagueId: 'esp_ll',
    country: 'Espanha',
    region: 'Europa Ocidental',
    primaryColor: '#F8FAFC',
    secondaryColor: '#CA8A04',
    stadiumName: 'Santiago Bernabéu',
    stadiumCapacity: 81044,
    reputation: 97,
    baseOvr: 85,
    formation: '4-3-3',
    stars: [
      { name: 'Vinícius Júnior', pos: 'PE', age: 24, ovr: 91, pot: 94, nat: 'Brasil' },
      { name: 'Kylian Mbappé', pos: 'ATA', age: 26, ovr: 91, pot: 93, nat: 'França' },
      { name: 'Jude Bellingham', pos: 'MEI', age: 21, ovr: 90, pot: 94, nat: 'Inglaterra' },
      { name: 'Federico Valverde', pos: 'MC', age: 26, ovr: 88, pot: 90, nat: 'Uruguai' },
      { name: 'Thibaut Courtois', pos: 'GOL', age: 32, ovr: 89, pot: 89, nat: 'Bélgica' },
    ],
  },
  {
    id: 'barcelona',
    name: 'FC Barcelona',
    shortName: 'BAR',
    leagueId: 'esp_ll',
    country: 'Espanha',
    region: 'Europa Ocidental',
    primaryColor: '#1E3A8A',
    secondaryColor: '#B91C1C',
    stadiumName: 'Spotify Camp Nou',
    stadiumCapacity: 99354,
    reputation: 94,
    baseOvr: 83,
    formation: '4-2-3-1',
    stars: [
      { name: 'Lamine Yamal', pos: 'PD', age: 18, ovr: 86, pot: 95, nat: 'Espanha' },
      { name: 'Pedri González', pos: 'MC', age: 22, ovr: 87, pot: 92, nat: 'Espanha' },
      { name: 'Raphinha Dias', pos: 'PE', age: 28, ovr: 86, pot: 86, nat: 'Brasil' },
      { name: 'Robert Lewandowski', pos: 'ATA', age: 36, ovr: 87, pot: 87, nat: 'Polônia' },
    ],
  },
  {
    id: 'atletico_madrid',
    name: 'Atlético de Madrid',
    shortName: 'ATM',
    leagueId: 'esp_ll',
    country: 'Espanha',
    region: 'Europa Ocidental',
    primaryColor: '#DC2626',
    secondaryColor: '#1E3A8A',
    stadiumName: 'Cívitas Metropolitano',
    stadiumCapacity: 70460,
    reputation: 89,
    baseOvr: 81,
    formation: '3-5-2',
    stars: [
      { name: 'Julián Álvarez', pos: 'ATA', age: 25, ovr: 85, pot: 89, nat: 'Argentina' },
      { name: 'Antoine Griezmann', pos: 'MEI', age: 33, ovr: 86, pot: 86, nat: 'França' },
      { name: 'Jan Oblak', pos: 'GOL', age: 32, ovr: 87, pot: 87, nat: 'Eslovênia' },
    ],
  },
  {
    id: 'athletic_bilbao',
    name: 'Athletic Bilbao',
    shortName: 'ATH',
    leagueId: 'esp_ll',
    country: 'Espanha',
    region: 'Europa Ocidental',
    primaryColor: '#B91C1C',
    secondaryColor: '#F8FAFC',
    stadiumName: 'San Mamés',
    stadiumCapacity: 53289,
    reputation: 83,
    baseOvr: 78,
    formation: '4-2-3-1',
    stars: [
      { name: 'Nico Williams', pos: 'PE', age: 22, ovr: 85, pot: 90, nat: 'Espanha' },
      { name: 'Unai Simón', pos: 'GOL', age: 27, ovr: 84, pot: 85, nat: 'Espanha' },
    ],
  },
  {
    id: 'real_sociedad',
    name: 'Real Sociedad',
    shortName: 'RSO',
    leagueId: 'esp_ll',
    country: 'Espanha',
    region: 'Europa Ocidental',
    primaryColor: '#1D4ED8',
    secondaryColor: '#FFFFFF',
    stadiumName: 'Reale Arena',
    stadiumCapacity: 39313,
    reputation: 82,
    baseOvr: 78,
    formation: '4-3-3',
    stars: [
      { name: 'Martín Zubimendi', pos: 'VOL', age: 26, ovr: 84, pot: 86, nat: 'Espanha' },
      { name: 'Takefusa Kubo', pos: 'PD', age: 23, ovr: 82, pot: 87, nat: 'Japão' },
    ],
  },
  {
    id: 'villarreal',
    name: 'Villarreal CF',
    shortName: 'VIL',
    leagueId: 'esp_ll',
    country: 'Espanha',
    region: 'Europa Ocidental',
    primaryColor: '#EAB308',
    secondaryColor: '#1E3A8A',
    stadiumName: 'Estadio de la Cerámica',
    stadiumCapacity: 23008,
    reputation: 81,
    baseOvr: 77,
    formation: '4-4-2',
    stars: [{ name: 'Álex Baena', pos: 'MEI', age: 23, ovr: 82, pot: 86, nat: 'Espanha' }],
  },
  {
    id: 'girona',
    name: 'Girona FC',
    shortName: 'GIR',
    leagueId: 'esp_ll',
    country: 'Espanha',
    region: 'Europa Ocidental',
    primaryColor: '#DC2626',
    secondaryColor: '#FFFFFF',
    stadiumName: 'Montilivi',
    stadiumCapacity: 14624,
    reputation: 79,
    baseOvr: 76,
    formation: '4-3-3',
    stars: [{ name: 'Yangel Herrera', pos: 'MC', age: 27, ovr: 80, pot: 82, nat: 'Venezuela' }],
  },
  {
    id: 'sevilla',
    name: 'Sevilla FC',
    shortName: 'SEV',
    leagueId: 'esp_ll',
    country: 'Espanha',
    region: 'Europa Ocidental',
    primaryColor: '#FFFFFF',
    secondaryColor: '#DC2626',
    stadiumName: 'Ramón Sánchez-Pizjuán',
    stadiumCapacity: 43883,
    reputation: 82,
    baseOvr: 77,
    formation: '4-2-3-1',
    stars: [{ name: 'Dodi Lukébakio', pos: 'PD', age: 27, ovr: 80, pot: 81, nat: 'Bélgica' }],
  },

  // Serie A
  {
    id: 'inter_milan',
    name: 'Inter de Milão',
    shortName: 'INT',
    leagueId: 'ita_sa',
    country: 'Itália',
    region: 'Europa Ocidental',
    primaryColor: '#1D4ED8',
    secondaryColor: '#0F172A',
    stadiumName: 'Giuseppe Meazza',
    stadiumCapacity: 75817,
    reputation: 91,
    baseOvr: 82,
    formation: '3-5-2',
    stars: [
      { name: 'Lautaro Martínez', pos: 'ATA', age: 27, ovr: 89, pot: 90, nat: 'Argentina' },
      { name: 'Nicolò Barella', pos: 'MC', age: 28, ovr: 87, pot: 88, nat: 'Itália' },
      { name: 'Alessandro Bastoni', pos: 'ZAG', age: 25, ovr: 87, pot: 90, nat: 'Itália' },
    ],
  },
  {
    id: 'ac_milan',
    name: 'AC Milan',
    shortName: 'MIL',
    leagueId: 'ita_sa',
    country: 'Itália',
    region: 'Europa Ocidental',
    primaryColor: '#B91C1C',
    secondaryColor: '#111827',
    stadiumName: 'San Siro',
    stadiumCapacity: 75817,
    reputation: 89,
    baseOvr: 80,
    formation: '4-2-3-1',
    stars: [
      { name: 'Rafael Leão', pos: 'PE', age: 25, ovr: 86, pot: 89, nat: 'Portugal' },
      { name: 'Theo Hernández', pos: 'LE', age: 27, ovr: 86, pot: 87, nat: 'França' },
      { name: 'Mike Maignan', pos: 'GOL', age: 29, ovr: 87, pot: 87, nat: 'França' },
    ],
  },
  {
    id: 'juventus',
    name: 'Juventus FC',
    shortName: 'JUV',
    leagueId: 'ita_sa',
    country: 'Itália',
    region: 'Europa Ocidental',
    primaryColor: '#F8FAFC',
    secondaryColor: '#111827',
    stadiumName: 'Allianz Stadium',
    stadiumCapacity: 41507,
    reputation: 89,
    baseOvr: 80,
    formation: '4-2-3-1',
    stars: [
      { name: 'Gleison Bremer', pos: 'ZAG', age: 27, ovr: 86, pot: 87, nat: 'Brasil' },
      { name: 'Dušan Vlahović', pos: 'ATA', age: 25, ovr: 84, pot: 88, nat: 'Sérvia' },
      { name: 'Kenan Yıldız', pos: 'PE', age: 20, ovr: 80, pot: 90, nat: 'Turquia' },
    ],
  },
  {
    id: 'napoli',
    name: 'SSC Napoli',
    shortName: 'NAP',
    leagueId: 'ita_sa',
    country: 'Itália',
    region: 'Europa Ocidental',
    primaryColor: '#0EA5E9',
    secondaryColor: '#FFFFFF',
    stadiumName: 'Diego Armando Maradona',
    stadiumCapacity: 54726,
    reputation: 87,
    baseOvr: 80,
    formation: '4-3-3',
    stars: [
      { name: 'Romelu Lukaku', pos: 'ATA', age: 31, ovr: 84, pot: 84, nat: 'Bélgica' },
      { name: 'Scott McTominay', pos: 'MC', age: 28, ovr: 83, pot: 84, nat: 'Escócia' },
    ],
  },
  {
    id: 'atalanta',
    name: 'Atalanta BC',
    shortName: 'ATA',
    leagueId: 'ita_sa',
    country: 'Itália',
    region: 'Europa Ocidental',
    primaryColor: '#1E40AF',
    secondaryColor: '#111827',
    stadiumName: 'Gewiss Stadium',
    stadiumCapacity: 24950,
    reputation: 84,
    baseOvr: 79,
    formation: '3-5-2',
    stars: [{ name: 'Ademola Lookman', pos: 'PE', age: 27, ovr: 84, pot: 85, nat: 'Nigéria' }],
  },
  {
    id: 'as_roma',
    name: 'AS Roma',
    shortName: 'ROM',
    leagueId: 'ita_sa',
    country: 'Itália',
    region: 'Europa Ocidental',
    primaryColor: '#991B1B',
    secondaryColor: '#F59E0B',
    stadiumName: 'Stadio Olimpico',
    stadiumCapacity: 70634,
    reputation: 84,
    baseOvr: 78,
    formation: '3-5-2',
    stars: [{ name: 'Paulo Dybala', pos: 'MEI', age: 31, ovr: 85, pot: 85, nat: 'Argentina' }],
  },
  {
    id: 'lazio',
    name: 'SS Lazio',
    shortName: 'LAZ',
    leagueId: 'ita_sa',
    country: 'Itália',
    region: 'Europa Ocidental',
    primaryColor: '#7DD3FC',
    secondaryColor: '#FFFFFF',
    stadiumName: 'Stadio Olimpico',
    stadiumCapacity: 70634,
    reputation: 82,
    baseOvr: 77,
    formation: '4-2-3-1',
    stars: [{ name: 'Mattia Zaccagni', pos: 'PE', age: 29, ovr: 82, pot: 82, nat: 'Itália' }],
  },
  {
    id: 'fiorentina',
    name: 'ACF Fiorentina',
    shortName: 'FIO',
    leagueId: 'ita_sa',
    country: 'Itália',
    region: 'Europa Ocidental',
    primaryColor: '#6D28D9',
    secondaryColor: '#FFFFFF',
    stadiumName: 'Artemio Franchi',
    stadiumCapacity: 43147,
    reputation: 80,
    baseOvr: 77,
    formation: '4-2-3-1',
    stars: [{ name: 'Moise Kean', pos: 'ATA', age: 25, ovr: 81, pot: 84, nat: 'Itália' }],
  },

  // Bundesliga
  {
    id: 'bayern',
    name: 'Bayern de Munique',
    shortName: 'BAY',
    leagueId: 'ger_bl',
    country: 'Alemanha',
    region: 'Europa Ocidental',
    primaryColor: '#DC2626',
    secondaryColor: '#FFFFFF',
    stadiumName: 'Allianz Arena',
    stadiumCapacity: 75024,
    reputation: 94,
    baseOvr: 83,
    formation: '4-2-3-1',
    stars: [
      { name: 'Harry Kane', pos: 'ATA', age: 31, ovr: 90, pot: 90, nat: 'Inglaterra' },
      { name: 'Jamal Musiala', pos: 'MEI', age: 22, ovr: 88, pot: 93, nat: 'Alemanha' },
      { name: 'Joshua Kimmich', pos: 'VOL', age: 30, ovr: 87, pot: 87, nat: 'Alemanha' },
    ],
  },
  {
    id: 'leverkusen',
    name: 'Bayer Leverkusen',
    shortName: 'LEV',
    leagueId: 'ger_bl',
    country: 'Alemanha',
    region: 'Europa Ocidental',
    primaryColor: '#B91C1C',
    secondaryColor: '#111827',
    stadiumName: 'BayArena',
    stadiumCapacity: 30210,
    reputation: 89,
    baseOvr: 81,
    formation: '3-5-2',
    stars: [
      { name: 'Florian Wirtz', pos: 'MEI', age: 22, ovr: 88, pot: 93, nat: 'Alemanha' },
      { name: 'Jeremie Frimpong', pos: 'LD', age: 24, ovr: 85, pot: 88, nat: 'Holanda' },
    ],
  },
  {
    id: 'dortmund',
    name: 'Borussia Dortmund',
    shortName: 'BVB',
    leagueId: 'ger_bl',
    country: 'Alemanha',
    region: 'Europa Ocidental',
    primaryColor: '#FACC15',
    secondaryColor: '#111827',
    stadiumName: 'Signal Iduna Park',
    stadiumCapacity: 81365,
    reputation: 88,
    baseOvr: 80,
    formation: '4-2-3-1',
    stars: [
      { name: 'Gregor Kobel', pos: 'GOL', age: 27, ovr: 86, pot: 88, nat: 'Suíça' },
      { name: 'Serhou Guirassy', pos: 'ATA', age: 29, ovr: 84, pot: 84, nat: 'Guiné' },
    ],
  },
  {
    id: 'leipzig',
    name: 'RB Leipzig',
    shortName: 'RBL',
    leagueId: 'ger_bl',
    country: 'Alemanha',
    region: 'Europa Ocidental',
    primaryColor: '#FFFFFF',
    secondaryColor: '#DC2626',
    stadiumName: 'Red Bull Arena',
    stadiumCapacity: 47069,
    reputation: 85,
    baseOvr: 79,
    formation: '4-4-2',
    stars: [
      { name: 'Benjamin Šeško', pos: 'ATA', age: 21, ovr: 83, pot: 90, nat: 'Eslovênia' },
      { name: 'Xavi Simons', pos: 'MEI', age: 22, ovr: 84, pot: 90, nat: 'Holanda' },
    ],
  },
  {
    id: 'stuttgart',
    name: 'VfB Stuttgart',
    shortName: 'VFB',
    leagueId: 'ger_bl',
    country: 'Alemanha',
    region: 'Europa Ocidental',
    primaryColor: '#F8FAFC',
    secondaryColor: '#DC2626',
    stadiumName: 'MHPArena',
    stadiumCapacity: 60058,
    reputation: 81,
    baseOvr: 77,
    formation: '4-2-3-1',
    stars: [{ name: 'Angelo Stiller', pos: 'VOL', age: 24, ovr: 81, pot: 85, nat: 'Alemanha' }],
  },
  {
    id: 'frankfurt',
    name: 'Eintracht Frankfurt',
    shortName: 'SGE',
    leagueId: 'ger_bl',
    country: 'Alemanha',
    region: 'Europa Ocidental',
    primaryColor: '#111827',
    secondaryColor: '#DC2626',
    stadiumName: 'Deutsche Bank Park',
    stadiumCapacity: 58000,
    reputation: 82,
    baseOvr: 78,
    formation: '4-4-2',
    stars: [{ name: 'Hugo Ekitike', pos: 'ATA', age: 22, ovr: 81, pot: 86, nat: 'França' }],
  },
  {
    id: 'freiburg',
    name: 'SC Freiburg',
    shortName: 'SCF',
    leagueId: 'ger_bl',
    country: 'Alemanha',
    region: 'Europa Ocidental',
    primaryColor: '#DC2626',
    secondaryColor: '#111827',
    stadiumName: 'Europa-Park Stadion',
    stadiumCapacity: 34700,
    reputation: 79,
    baseOvr: 76,
    formation: '4-2-3-1',
    stars: [{ name: 'Vincenzo Grifo', pos: 'PE', age: 31, ovr: 80, pot: 80, nat: 'Itália' }],
  },
  {
    id: 'wolfsburg',
    name: 'VfL Wolfsburg',
    shortName: 'WOB',
    leagueId: 'ger_bl',
    country: 'Alemanha',
    region: 'Europa Ocidental',
    primaryColor: '#16A34A',
    secondaryColor: '#FFFFFF',
    stadiumName: 'Volkswagen Arena',
    stadiumCapacity: 28917,
    reputation: 78,
    baseOvr: 76,
    formation: '4-3-3',
    stars: [{ name: 'Mohamed Amoura', pos: 'ATA', age: 24, ovr: 79, pot: 84, nat: 'Argélia' }],
  },

  // Ligue 1
  {
    id: 'psg',
    name: 'Paris Saint-Germain',
    shortName: 'PSG',
    leagueId: 'fra_l1',
    country: 'França',
    region: 'Europa Ocidental',
    primaryColor: '#1E3A8A',
    secondaryColor: '#DC2626',
    stadiumName: 'Parc des Princes',
    stadiumCapacity: 47929,
    reputation: 92,
    baseOvr: 82,
    formation: '4-3-3',
    stars: [
      { name: 'Ousmane Dembélé', pos: 'PD', age: 27, ovr: 87, pot: 87, nat: 'França' },
      { name: 'Vitinha Ferreira', pos: 'MC', age: 25, ovr: 86, pot: 89, nat: 'Portugal' },
      { name: 'Achraf Hakimi', pos: 'LD', age: 26, ovr: 86, pot: 87, nat: 'Marrocos' },
      { name: 'João Neves', pos: 'VOL', age: 20, ovr: 84, pot: 91, nat: 'Portugal' },
    ],
  },
  {
    id: 'monaco',
    name: 'AS Monaco',
    shortName: 'ASM',
    leagueId: 'fra_l1',
    country: 'França',
    region: 'Europa Ocidental',
    primaryColor: '#DC2626',
    secondaryColor: '#FFFFFF',
    stadiumName: 'Stade Louis II',
    stadiumCapacity: 18523,
    reputation: 84,
    baseOvr: 78,
    formation: '4-2-3-1',
    stars: [{ name: 'Maghnes Akliouche', pos: 'MEI', age: 23, ovr: 81, pot: 87, nat: 'França' }],
  },
  {
    id: 'marseille',
    name: 'Olympique de Marseille',
    shortName: 'OM',
    leagueId: 'fra_l1',
    country: 'França',
    region: 'Europa Ocidental',
    primaryColor: '#38BDF8',
    secondaryColor: '#FFFFFF',
    stadiumName: 'Orange Vélodrome',
    stadiumCapacity: 67394,
    reputation: 84,
    baseOvr: 78,
    formation: '4-2-3-1',
    stars: [{ name: 'Adrien Rabiot', pos: 'MC', age: 30, ovr: 82, pot: 82, nat: 'França' }],
  },
  {
    id: 'lille',
    name: 'LOSC Lille',
    shortName: 'LIL',
    leagueId: 'fra_l1',
    country: 'França',
    region: 'Europa Ocidental',
    primaryColor: '#B91C1C',
    secondaryColor: '#1E3A8A',
    stadiumName: 'Pierre-Mauroy',
    stadiumCapacity: 50186,
    reputation: 82,
    baseOvr: 78,
    formation: '4-2-3-1',
    stars: [{ name: 'Jonathan David', pos: 'ATA', age: 25, ovr: 83, pot: 85, nat: 'Canadá' }],
  },
  {
    id: 'lyon',
    name: 'Olympique Lyonnais',
    shortName: 'OL',
    leagueId: 'fra_l1',
    country: 'França',
    region: 'Europa Ocidental',
    primaryColor: '#FFFFFF',
    secondaryColor: '#1D4ED8',
    stadiumName: 'Groupama Stadium',
    stadiumCapacity: 59186,
    reputation: 82,
    baseOvr: 77,
    formation: '4-3-3',
    stars: [{ name: 'Rayan Cherki', pos: 'MEI', age: 21, ovr: 81, pot: 88, nat: 'França' }],
  },
  {
    id: 'nice',
    name: 'OGC Nice',
    shortName: 'NIC',
    leagueId: 'fra_l1',
    country: 'França',
    region: 'Europa Ocidental',
    primaryColor: '#DC2626',
    secondaryColor: '#111827',
    stadiumName: 'Allianz Riviera',
    stadiumCapacity: 36178,
    reputation: 79,
    baseOvr: 76,
    formation: '3-5-2',
    stars: [{ name: 'Marcin Bułka', pos: 'GOL', age: 25, ovr: 80, pot: 83, nat: 'Polônia' }],
  },
  {
    id: 'lens',
    name: 'RC Lens',
    shortName: 'RCL',
    leagueId: 'fra_l1',
    country: 'França',
    region: 'Europa Ocidental',
    primaryColor: '#EAB308',
    secondaryColor: '#DC2626',
    stadiumName: 'Bollaert-Delelis',
    stadiumCapacity: 38223,
    reputation: 79,
    baseOvr: 76,
    formation: '3-5-2',
    stars: [{ name: 'Brice Samba', pos: 'GOL', age: 30, ovr: 80, pot: 80, nat: 'França' }],
  },
  {
    id: 'rennes',
    name: 'Stade Rennais',
    shortName: 'REN',
    leagueId: 'fra_l1',
    country: 'França',
    region: 'Europa Ocidental',
    primaryColor: '#B91C1C',
    secondaryColor: '#111827',
    stadiumName: 'Roazhon Park',
    stadiumCapacity: 29778,
    reputation: 79,
    baseOvr: 76,
    formation: '4-3-3',
    stars: [{ name: 'Arnaud Kalimuendo', pos: 'ATA', age: 23, ovr: 79, pot: 84, nat: 'França' }],
  },
];

export const ALL_SCOUTING_REGIONS: ScoutingRegion[] = [
  'América do Sul',
  'Europa Ocidental',
  'Europa Oriental',
  'África',
  'Ásia & Oceania',
  'América do Norte',
];

export const NATIONALITIES_BY_REGION: Record<ScoutingRegion, string[]> = {
  'América do Sul': ['Brasil', 'Argentina', 'Uruguai', 'Colômbia', 'Equador', 'Paraguai'],
  'Europa Ocidental': ['França', 'Espanha', 'Inglaterra', 'Itália', 'Alemanha', 'Portugal', 'Holanda'],
  'Europa Oriental': ['Croácia', 'Sérvia', 'Polônia', 'Rep. Tcheca', 'Ucrânia', 'Geórgia'],
  'África': ['Marrocos', 'Senegal', 'Nigéria', 'Costa do Marfim', 'Camarões', 'Gana'],
  'Ásia & Oceania': ['Japão', 'Coreia do Sul', 'Austrália', 'Irã', 'Arábia Saudita'],
  'América do Norte': ['Estados Unidos', 'Canadá', 'México'],
};

export const FIRST_NAMES_BY_REGION: Record<ScoutingRegion, string[]> = {
  'América do Sul': buildRegionNameList(NATIONALITIES_BY_REGION['América do Sul'], 'firstNames'),
  'Europa Ocidental': buildRegionNameList(NATIONALITIES_BY_REGION['Europa Ocidental'], 'firstNames'),
  'Europa Oriental': buildRegionNameList(NATIONALITIES_BY_REGION['Europa Oriental'], 'firstNames'),
  'África': buildRegionNameList(NATIONALITIES_BY_REGION['África'], 'firstNames'),
  'Ásia & Oceania': buildRegionNameList(NATIONALITIES_BY_REGION['Ásia & Oceania'], 'firstNames'),
  'América do Norte': buildRegionNameList(NATIONALITIES_BY_REGION['América do Norte'], 'firstNames'),
};

export const LAST_NAMES_BY_REGION: Record<ScoutingRegion, string[]> = {
  'América do Sul': buildRegionNameList(NATIONALITIES_BY_REGION['América do Sul'], 'lastNames'),
  'Europa Ocidental': buildRegionNameList(NATIONALITIES_BY_REGION['Europa Ocidental'], 'lastNames'),
  'Europa Oriental': buildRegionNameList(NATIONALITIES_BY_REGION['Europa Oriental'], 'lastNames'),
  'África': buildRegionNameList(NATIONALITIES_BY_REGION['África'], 'lastNames'),
  'Ásia & Oceania': buildRegionNameList(NATIONALITIES_BY_REGION['Ásia & Oceania'], 'lastNames'),
  'América do Norte': buildRegionNameList(NATIONALITIES_BY_REGION['América do Norte'], 'lastNames'),
};

const TRAITS = [
  'Líder Nato',
  'Decisivo em Clássicos',
  'Motor Incansável',
  'Chute Colocado',
  'Passe Entre Linhas',
  'Muralha Aérea',
  'Drible Curto',
  'Especialista em Bolas Paradas',
];

export function defaultRoleForPos(pos: Position): PlayerRole {
  switch (pos) {
    case 'GOL': return 'Goleiro Líbero';
    case 'ZAG': return 'Zagueiro Construtor';
    case 'LD':
    case 'LE': return 'Lateral Ofensivo';
    case 'VOL': return 'Volante Primeiro';
    case 'MC': return 'Box-to-Box';
    case 'MEI': return 'Armador Avançado';
    case 'PD':
    case 'PE': return 'Ponta Invertido';
    case 'ATA': return 'Centroavante Fixo';
  }
}

export function buildAttributesForPosition(pos: Position, overall: number, rand: () => number): PlayerAttributes {
  const jitter = () => Math.round((rand() - 0.5) * 10);
  const clampAttr = (v: number) => Math.max(30, Math.min(97, v));

  const base: PlayerAttributes = {
    finishing: overall - 14 + jitter(),
    passing: overall - 4 + jitter(),
    vision: overall - 5 + jitter(),
    dribbling: overall - 6 + jitter(),
    tackling: overall - 14 + jitter(),
    marking: overall - 14 + jitter(),
    pace: overall - 3 + jitter(),
    stamina: overall - 2 + jitter(),
    strength: overall - 5 + jitter(),
    goalkeeping: 24 + Math.round(rand() * 14),
  };

  if (pos === 'GOL') {
    base.goalkeeping = overall + 2 + Math.round(rand() * 4);
    base.passing = overall - 10 + jitter();
    base.finishing = 22;
    base.tackling = 25;
  } else if (pos === 'ZAG') {
    base.tackling = overall + 3 + jitter();
    base.marking = overall + 4 + jitter();
    base.strength = overall + 3 + jitter();
    base.finishing = overall - 22 + jitter();
  } else if (pos === 'LD' || pos === 'LE') {
    base.pace = overall + 3 + jitter();
    base.stamina = overall + 3 + jitter();
    base.tackling = overall - 1 + jitter();
    base.passing = overall - 2 + jitter();
  } else if (pos === 'VOL') {
    base.tackling = overall + 2 + jitter();
    base.marking = overall + 1 + jitter();
    base.passing = overall + 1 + jitter();
    base.stamina = overall + 3 + jitter();
  } else if (pos === 'MC') {
    base.passing = overall + 3 + jitter();
    base.vision = overall + 2 + jitter();
    base.stamina = overall + 2 + jitter();
  } else if (pos === 'MEI') {
    base.vision = overall + 4 + jitter();
    base.passing = overall + 3 + jitter();
    base.dribbling = overall + 3 + jitter();
    base.finishing = overall - 2 + jitter();
  } else if (pos === 'PD' || pos === 'PE') {
    base.pace = overall + 5 + jitter();
    base.dribbling = overall + 4 + jitter();
    base.finishing = overall - 2 + jitter();
  } else if (pos === 'ATA') {
    base.finishing = overall + 5 + jitter();
    base.strength = overall + 1 + jitter();
    base.pace = overall + 1 + jitter();
    base.dribbling = overall + jitter();
  }

  return {
    finishing: clampAttr(base.finishing),
    passing: clampAttr(base.passing),
    vision: clampAttr(base.vision),
    dribbling: clampAttr(base.dribbling),
    tackling: clampAttr(base.tackling),
    marking: clampAttr(base.marking),
    pace: clampAttr(base.pace),
    stamina: clampAttr(base.stamina),
    strength: clampAttr(base.strength),
    goalkeeping: clampAttr(base.goalkeeping),
  };
}

export function calculateMarketValue(overall: number, potential: number, age: number): number {
  const effectiveOvr = Math.max(54, overall);
  const lowBase = 120_000 + Math.pow(effectiveOvr - 54, 2.05) * 14_500;
  const highBase = Math.pow(Math.max(1, effectiveOvr - 56), 2.42) * 28_000;
  let base: number;
  if (effectiveOvr <= 65) {
    base = lowBase;
  } else if (effectiveOvr >= 73) {
    base = highBase;
  } else {
    const t = (effectiveOvr - 65) / 8;
    const smoothT = t * t * (3 - 2 * t);
    base = lowBase * (1 - smoothT) + highBase * smoothT;
  }
  const potSlope =
    effectiveOvr <= 65
      ? 180_000
      : effectiveOvr >= 73
        ? 850_000
        : 180_000 + ((effectiveOvr - 65) / 8) * (850_000 - 180_000);
  const potBonus = Math.max(0, potential - effectiveOvr) * potSlope;
  const ageFactor = age <= 21 ? 1.35 : age <= 25 ? 1.2 : age <= 29 ? 1.0 : age <= 32 ? 0.65 : 0.35;
  return Math.max(100_000, Math.round(((base + potBonus) * ageFactor) / 50_000) * 50_000);
}

export function calculateWeeklyWage(overall: number): number {
  const effectiveOvr = Math.max(54, overall);
  const lowRaw = 2_500 + Math.pow(effectiveOvr - 54, 1.85) * 140;
  const highRaw = Math.pow(Math.max(1, effectiveOvr - 55), 2.2) * 220;
  if (effectiveOvr <= 65) {
    return Math.max(2_500, Math.round(lowRaw / 500) * 500);
  }
  if (effectiveOvr >= 73) {
    return Math.max(5_000, Math.round(highRaw / 500) * 500);
  }
  const t = (effectiveOvr - 65) / 8;
  const smoothT = t * t * (3 - 2 * t);
  const raw = lowRaw * (1 - smoothT) + highRaw * smoothT;
  return Math.max(2_500, Math.round(raw / 500) * 500);
}

export const SQUAD_POSITION_TEMPLATE: Position[] = PROFESSIONAL_SQUAD_POSITION_TEMPLATE;

function computeClubInitialFinances(seed: ClubSeed, totalWeeklyWages: number) {
  if (seed.leagueId === 'br_d') {
    const balance = seed.id === 'hometown_fc' ? 2_200_000 : 1_850_000;
    const transferBudget = seed.id === 'hometown_fc' ? 1_100_000 : 850_000;
    return {
      balance,
      transferBudget,
      sponsorWeekly: Math.max(65_000, Math.round(totalWeeklyWages * 0.56)),
      tvRightsWeekly: Math.max(55_000, Math.round(totalWeeklyWages * 0.48)),
    };
  }
  if (seed.leagueId === 'br_c') {
    return {
      balance: 4_800_000,
      transferBudget: 2_300_000,
      sponsorWeekly: Math.max(130_000, Math.round(totalWeeklyWages * 0.54)),
      tvRightsWeekly: Math.max(140_000, Math.round(totalWeeklyWages * 0.52)),
    };
  }
  if (seed.leagueId === 'br_b') {
    const repBonus = Math.max(0.85, seed.reputation / 71);
    return {
      balance: Math.round((15_000_000 * repBonus) / 500_000) * 500_000,
      transferBudget: Math.round((6_500_000 * repBonus) / 250_000) * 250_000,
      sponsorWeekly: Math.round(totalWeeklyWages * 0.52),
      tvRightsWeekly: Math.round(totalWeeklyWages * 0.58),
    };
  }
  if (seed.leagueId === 'br_a') {
    const repFactor = Math.pow(seed.reputation / 79, 2.6);
    return {
      balance: Math.round((68_000_000 * repFactor) / 500_000) * 500_000,
      transferBudget: Math.round((32_000_000 * repFactor) / 500_000) * 500_000,
      sponsorWeekly: Math.round(totalWeeklyWages * 0.54),
      tvRightsWeekly: Math.round(totalWeeklyWages * 0.62),
    };
  }
  const repFactor = Math.pow(seed.reputation / 76, 2.9);
  return {
    balance: Math.round((45_000_000 * repFactor) / 500_000) * 500_000,
    transferBudget: Math.round((22_000_000 * repFactor) / 500_000) * 500_000,
    sponsorWeekly: Math.round(totalWeeklyWages * 0.5),
    tvRightsWeekly: Math.round(totalWeeklyWages * 0.58),
  };
}

export function generateWorldDatabase(customClub?: CustomClubOptions) {
  const rand = createRng(20260712);
  const clubs: Record<string, Club> = {};
  const players: Record<string, Player> = {};
  let playerSeq = 1;

  const brazilianSeeds: ClubSeed[] = BRAZILIAN_CLUB_SEEDS.map((seed) => {
    if (customClub && seed.id === 'uberlandia') {
      const cleanedShort = customClub.shortName.trim().toUpperCase().slice(0, 3) || 'HFC';
      return {
        id: 'hometown_fc',
        name: customClub.clubName.trim() || `${customClub.cityName} FC`,
        shortName: cleanedShort,
        leagueId: 'br_d',
        country: 'Brasil',
        city: customClub.cityName.trim() || 'São José dos Campos',
        stateCode: customClub.stateCode || 'SP',
        stateCupId: customClub.stateCupId || 'est_sp',
        region: 'América do Sul',
        primaryColor: customClub.primaryColor || '#10B981',
        secondaryColor: customClub.secondaryColor || '#F8FAFC',
        stadiumName: customClub.stadiumName.trim() || `Arena Municipal de ${customClub.cityName}`,
        stadiumCapacity: 4500,
        reputation: 55,
        baseOvr: 61,
        formation: '4-3-3',
        stars: [
          { name: 'Kauã Teixeira', pos: 'ATA', age: 20, ovr: 64, pot: 78, nat: 'Brasil' },
          { name: 'Matheus Diniz', pos: 'MEI', age: 22, ovr: 63, pot: 76, nat: 'Brasil' },
          { name: 'João Pedro Braga', pos: 'GOL', age: 24, ovr: 63, pot: 72, nat: 'Brasil' },
          { name: 'Gabriel Nogueira', pos: 'ZAG', age: 25, ovr: 62, pot: 70, nat: 'Brasil' },
        ],
      };
    }
    return seed;
  });

  const europeanSeeds: ClubSeed[] = EUROPEAN_CLUB_SEEDS.map((s) => ({
    ...s,
    city: s.country,
  }));

  const allSeeds: ClubSeed[] = [...brazilianSeeds, ...CONMEBOL_CLUB_SEEDS, ...europeanSeeds];

  const leagueTierById: Record<string, number> = {};
  for (const lg of WORLD_LEAGUES) leagueTierById[lg.id] = lg.tier;

  for (const seed of allSeeds) {
    const clubPlayers: Player[] = [];
    const filledPositions = new Map<Position, number>();
    const leagueTier = leagueTierById[seed.leagueId] ?? 2;

    // Add real signature players first
    for (const star of seed.stars) {
      const id = `p_${playerSeq++}`;
      const attrs = generateSpecializedAttributes(star.pos, star.ovr, rand);
      const playingProfile = inferPlayingProfile(star.pos, attrs);
      const { secondaryPositions, positionFamiliarity } = derivePositionalIdentity(
        star.pos,
        attrs,
        rand,
      );
      const { personality, specialTraits, ambition } = generateCoherentPersonalityAndTraits({
        age: star.age,
        hiddenLevel: star.ovr,
        potential: star.pot,
        position: star.pos,
        attributes: attrs,
        leagueTier,
        rng: rand,
      });
      const value = calculateMarketValue(star.ovr, star.pot, star.age);
      const wage = calculateWeeklyWage(star.ovr);
      const player: Player = {
        id,
        name: star.name,
        nationality: star.nat,
        region: seed.region,
        age: star.age,
        position: star.pos,
        secondaryPositions,
        positionFamiliarity,
        playingProfile,
        overall: star.ovr,
        potential: star.pot,
        marketValue: value,
        wage,
        contractYears: 2 + Math.floor(rand() * 3),
        morale: 76 + Math.floor(rand() * 18),
        fitness: 92 + Math.floor(rand() * 8),
        form: [7.0, 7.3, 6.9, 7.5, 7.2],
        attributes: attrs,
        role: mapProfileToTacticalRole(playingProfile, star.pos),
        trait: specialTraits[0],
        specialTraits,
        personality,
        ambition,
        physicalProfile: ensurePlayerPhysicalProfile({
          id,
          age: star.age,
          position: star.pos,
          specialTraits,
        }),
        clubId: seed.id,
        isTransferListed: false,
        careerStatus: 'active',
        originType: 'initial_world',
        generatedSeason: 1,
        seasonStats: emptySeasonStats(),
        careerHistory: [],
      };
      players[id] = player;
      clubPlayers.push(player);
      filledPositions.set(star.pos, (filledPositions.get(star.pos) || 0) + 1);
    }

    // Fill out the 32-man professional squad: core 19 first, then 13 complementary depth players.
    const coreRemaining = [...CORE_SQUAD_POSITION_TEMPLATE];
    const depthRemaining = [...DEPTH_SQUAD_POSITION_TEMPLATE];
    let excessStarCount = 0;
    for (const [pos, count] of filledPositions.entries()) {
      for (let c = 0; c < count; c++) {
        const coreIdx = coreRemaining.indexOf(pos);
        if (coreIdx >= 0) {
          coreRemaining.splice(coreIdx, 1);
        } else {
          const depthIdx = depthRemaining.indexOf(pos);
          if (depthIdx >= 0) {
            depthRemaining.splice(depthIdx, 1);
          } else {
            excessStarCount += 1;
          }
        }
      }
    }
    while (excessStarCount > 0 && depthRemaining.length > 0) {
      depthRemaining.pop();
      excessStarCount -= 1;
    }
    while (excessStarCount > 0 && coreRemaining.length > 0) {
      coreRemaining.pop();
      excessStarCount -= 1;
    }

    const coreMinOvr =
      seed.leagueId === 'br_d' ? 52 : seed.leagueId === 'br_c' ? 56 : seed.leagueId === 'br_b' ? 61 : 65;
    const depthMinOvr =
      seed.leagueId === 'br_d'
        ? 46
        : seed.leagueId === 'br_c'
          ? 50
          : seed.leagueId === 'br_b'
            ? 54
            : seed.leagueId === 'br_a'
              ? 58
              : Math.max(58, seed.baseOvr - 16);
    const depthMaxOvr = Math.max(depthMinOvr, seed.baseOvr - 3);

    const usedClubNames = new Set<string>(clubPlayers.map((p) => p.name));
    const buildProceduralClubPlayer = (pos: Position, isDepthSlot: boolean): Player => {
      const id = `p_${playerSeq++}`;
      const nats = NATIONALITIES_BY_REGION[seed.region];
      const localChance = seed.country === 'Brasil' ? 0.92 : 0.84;
      const nat = rand() < localChance ? seed.country : nats[Math.floor(rand() * nats.length)];
      const name = generatePersonNameForNationality(nat, rand, {
        allowNickname: true,
        usedNames: usedClubNames,
      });
      usedClubNames.add(name);

      let age: number;
      if (isDepthSlot) {
        const ageRoll = rand();
        age =
          ageRoll < 0.55
            ? 18 + Math.floor(rand() * 6) // 18-23 young pros / prospects
            : ageRoll < 0.85
              ? 24 + Math.floor(rand() * 4) // 24-27 rotation backups
              : 28 + Math.floor(rand() * 4); // 28-31 experienced reserves
      } else {
        age = 18 + Math.floor(rand() * 15);
      }

      const sampled = sampleProceduralPlayerLevel(leagueTier, age, rand);
      let targetLevel: number;
      let ovr: number;
      let pot: number;

      if (isDepthSlot) {
        const depthPenalty = 4 + Math.floor(rand() * 7); // 4-10 below starter baseline
        targetLevel = Math.max(
          depthMinOvr,
          Math.min(
            depthMaxOvr,
            Math.round((seed.baseOvr - depthPenalty) * 0.72 + sampled.level * 0.28),
          ),
        );
        const attrs = generateSpecializedAttributes(pos, targetLevel, rand);
        ovr = Math.max(
          depthMinOvr,
          Math.min(depthMaxOvr + 1, computeHiddenOverallFromAttributes(pos, attrs)),
        );
        const rawHeadroom =
          age <= 21
            ? 3 + Math.floor(rand() * 11) // young reserve can still develop
            : age <= 24
              ? 1 + Math.floor(rand() * 6)
              : Math.floor(rand() * 3);
        const rareHighCeiling = age <= 21 && rand() < 0.08 ? 4 + Math.floor(rand() * 5) : 0;
        pot = Math.max(ovr, Math.min(90, ovr + rawHeadroom + rareHighCeiling));
        const playingProfile = inferPlayingProfile(pos, attrs);
        const { secondaryPositions, positionFamiliarity } = derivePositionalIdentity(
          pos,
          attrs,
          rand,
        );
        const { personality, specialTraits, ambition } = generateCoherentPersonalityAndTraits({
          age,
          hiddenLevel: ovr,
          potential: pot,
          position: pos,
          attributes: attrs,
          isHomegrown: age <= 21 && rand() < 0.45,
          leagueTier,
          rng: rand,
        });
        const value = calculateMarketValue(ovr, pot, age);
        const wage = calculateWeeklyWage(ovr);

        return {
          id,
          name,
          nationality: nat,
          region: seed.region,
          age,
          position: pos,
          secondaryPositions,
          positionFamiliarity,
          playingProfile,
          overall: ovr,
          potential: pot,
          marketValue: value,
          wage,
          contractYears: 1 + Math.floor(rand() * 3),
          morale: 68 + Math.floor(rand() * 20),
          fitness: 88 + Math.floor(rand() * 12),
          form: [6.2, 6.4, 6.5, 6.3, 6.6],
          attributes: attrs,
          role: mapProfileToTacticalRole(playingProfile, pos),
          trait: specialTraits[0],
          specialTraits,
          personality,
          ambition,
          physicalProfile: ensurePlayerPhysicalProfile({
            id,
            age,
            position: pos,
            specialTraits,
          }),
          clubId: seed.id,
          isTransferListed: rand() < 0.12,
          careerStatus: 'active',
          originType: 'initial_world',
          generatedSeason: 1,
          seasonStats: emptySeasonStats(),
          careerHistory: [],
        };
      }

      // Anchor smoothly around club base level while preserving genuine spread & outliers
      targetLevel = Math.max(
        coreMinOvr,
        Math.min(87, Math.round(seed.baseOvr * 0.62 + sampled.level * 0.38)),
      );
      const attrs = generateSpecializedAttributes(pos, targetLevel, rand);
      ovr = Math.max(coreMinOvr, Math.min(88, computeHiddenOverallFromAttributes(pos, attrs)));
      pot = Math.max(ovr, sampled.potential);
      const playingProfile = inferPlayingProfile(pos, attrs);
      const { secondaryPositions, positionFamiliarity } = derivePositionalIdentity(
        pos,
        attrs,
        rand,
      );
      const { personality, specialTraits, ambition } = generateCoherentPersonalityAndTraits({
        age,
        hiddenLevel: ovr,
        potential: pot,
        position: pos,
        attributes: attrs,
        isHomegrown: age <= 20 && rand() < 0.4,
        leagueTier,
        rng: rand,
      });
      const value = calculateMarketValue(ovr, pot, age);
      const wage = calculateWeeklyWage(ovr);

      return {
        id,
        name,
        nationality: nat,
        region: seed.region,
        age,
        position: pos,
        secondaryPositions,
        positionFamiliarity,
        playingProfile,
        overall: ovr,
        potential: pot,
        marketValue: value,
        wage,
        contractYears: 1 + Math.floor(rand() * 4),
        morale: 70 + Math.floor(rand() * 20),
        fitness: 88 + Math.floor(rand() * 12),
        form: [6.5, 6.8, 7.0, 6.7, 6.9],
        attributes: attrs,
        role: mapProfileToTacticalRole(playingProfile, pos),
        trait: specialTraits[0],
        specialTraits,
        personality,
        ambition,
        physicalProfile: ensurePlayerPhysicalProfile({
          id,
          age,
          position: pos,
          specialTraits,
        }),
        clubId: seed.id,
        isTransferListed: rand() < 0.14,
        careerStatus: 'active',
        originType: 'initial_world',
        generatedSeason: 1,
        seasonStats: emptySeasonStats(),
        careerHistory: [],
      };
    };

    for (const pos of coreRemaining) {
      const player = buildProceduralClubPlayer(pos, false);
      players[player.id] = player;
      clubPlayers.push(player);
    }
    for (const pos of depthRemaining) {
      const player = buildProceduralClubPlayer(pos, true);
      players[player.id] = player;
      clubPlayers.push(player);
    }

    const { starterIds, benchIds } = autoPickBestLineup(clubPlayers, seed.formation);
    const slotRoles: Record<number, PlayerRole> = {};
    FORMATION_SLOTS[seed.formation].forEach((slot, idx) => {
      slotRoles[idx] = slot.defaultRole;
    });

    const totalWeeklyWages = clubPlayers.reduce((sum, p) => sum + p.wage, 0);
    const finances = computeClubInitialFinances(seed, totalWeeklyWages);

    clubs[seed.id] = {
      id: seed.id,
      name: seed.name,
      shortName: seed.shortName,
      leagueId: seed.leagueId,
      country: seed.country,
      city: seed.city,
      stateCode: seed.stateCode,
      stateCupId: seed.stateCupId,
      isCustomHometown: seed.id === 'hometown_fc',
      primaryColor: seed.primaryColor,
      secondaryColor: seed.secondaryColor,
      stadiumName: seed.stadiumName,
      stadiumCapacity: seed.stadiumCapacity,
      reputation: seed.reputation,
      transferBudget: finances.transferBudget,
      wageBudget: Math.round(totalWeeklyWages * 1.3),
      balance: finances.balance,
      sponsorWeekly: finances.sponsorWeekly,
      tvRightsWeekly: finances.tvRightsWeekly,
      facilities: {
        training: seed.reputation >= 86 ? 4 : seed.reputation >= 76 ? 3 : seed.reputation >= 64 ? 2 : 1,
        youth: seed.reputation >= 85 ? 4 : seed.reputation >= 72 ? 3 : seed.reputation >= 62 ? 2 : 1,
        analytics: seed.reputation >= 84 ? 4 : seed.reputation >= 72 ? 3 : seed.reputation >= 62 ? 2 : 1,
      },
      tactics: {
        formation: seed.formation,
        mentality: seed.reputation >= 84 ? 'ofensiva' : 'equilibrada',
        defensiveLine: seed.reputation >= 84 ? 'alta' : 'media',
        pressing: seed.reputation >= 82 ? 'gegenpress' : 'padrao',
        passingStyle: seed.reputation >= 84 ? 'curto' : 'misto',
        tempo: 'padrao',
        width: 'equilibrada',
        starterIds,
        benchIds,
        slotRoles,
      },
    };
  }

  // Generate 48 Global & Brazilian Wonderkids + Série D/C Bargain Prospects
  const regions: ScoutingRegion[] = [
    'América do Sul',
    'Europa Ocidental',
    'Europa Oriental',
    'África',
    'Ásia & Oceania',
    'América do Norte',
  ];
  const prospectPositions: Position[] = ['ATA', 'MEI', 'PD', 'PE', 'MC', 'VOL', 'ZAG', 'LD', 'LE', 'GOL'];

  const usedGemNames = new Set<string>();
  for (const region of regions) {
    for (let i = 0; i < 8; i++) {
      const id = `p_gem_${playerSeq++}`;
      const nats = NATIONALITIES_BY_REGION[region];
      const nat = region === 'América do Sul' && i < 5 ? 'Brasil' : nats[Math.floor(rand() * nats.length)];
      const name = generatePersonNameForNationality(nat, rand, {
        allowNickname: true,
        usedNames: usedGemNames,
      });
      usedGemNames.add(name);
      const age = 17 + Math.floor(rand() * 5);
      const pos = prospectPositions[(i + regions.indexOf(region)) % prospectPositions.length];
      // Probabilistic global prospect pool (mix of affordable lower-tier gems, solid youths & rare wonderkids)
      const isAffordableGem = i < 3;
      const sampled = sampleProceduralPlayerLevel(isAffordableGem ? 3 : 1, age, rand);
      const targetLevel = isAffordableGem
        ? 58 + Math.floor(rand() * 7)
        : Math.max(63, Math.min(76, sampled.level));
      const attrs = generateSpecializedAttributes(pos, targetLevel, rand);
      const ovr = computeHiddenOverallFromAttributes(pos, attrs);
      const pot = isAffordableGem
        ? Math.max(ovr + 6, Math.min(84, sampled.potential))
        : Math.max(ovr + 8, Math.min(94, sampled.potential));
      const playingProfile = inferPlayingProfile(pos, attrs);
      const { secondaryPositions, positionFamiliarity } = derivePositionalIdentity(
        pos,
        attrs,
        rand,
      );
      const { personality, specialTraits, ambition } = generateCoherentPersonalityAndTraits({
        age,
        hiddenLevel: ovr,
        potential: pot,
        position: pos,
        attributes: attrs,
        leagueTier: isAffordableGem ? 3 : 1,
        rng: rand,
      });
      const value = calculateMarketValue(ovr, pot, age);
      const wage = calculateWeeklyWage(ovr);

      players[id] = {
        id,
        name,
        nationality: nat,
        region,
        age,
        position: pos,
        secondaryPositions,
        positionFamiliarity,
        playingProfile,
        overall: ovr,
        potential: pot,
        marketValue: value,
        wage,
        contractYears: 2,
        morale: 82,
        fitness: 96,
        form: [7.0, 7.2, 7.1, 7.4, 7.5],
        attributes: attrs,
        role: mapProfileToTacticalRole(playingProfile, pos),
        trait: specialTraits[0],
        specialTraits,
        personality,
        ambition,
        physicalProfile: ensurePlayerPhysicalProfile({
          id,
          age,
          position: pos,
          specialTraits,
        }),
        clubId: null,
        isTransferListed: true,
        careerStatus: 'active',
        originType: 'free_agent_pool',
        generatedSeason: 1,
        seasonStats: emptySeasonStats(),
        careerHistory: [],
      };
    }
  }

  const initialScouts: Scout[] = [
    {
      id: 'scout_1',
      name: 'Rodrigo Caetano Jr.',
      nationality: 'Brasil',
      specialtyRegion: 'América do Sul',
      judgingAbility: 17,
      judgingPotential: 18,
      adaptability: 16,
      weeklyWage: 12_000,
      hired: true,
      assignedRegion: 'América do Sul',
      missionFocus: 'wonderkids',
      missionProgress: 65,
    },
    {
      id: 'scout_2',
      name: 'Julien Mercier',
      nationality: 'França',
      specialtyRegion: 'Europa Ocidental',
      judgingAbility: 18,
      judgingPotential: 16,
      adaptability: 16,
      weeklyWage: 18_000,
      hired: true,
      assignedRegion: 'Europa Ocidental',
      missionFocus: 'first_team',
      missionProgress: 40,
    },
    {
      id: 'scout_3',
      name: 'Marek Kowalski',
      nationality: 'Polônia',
      specialtyRegion: 'Europa Oriental',
      judgingAbility: 15,
      judgingPotential: 17,
      adaptability: 14,
      weeklyWage: 14_000,
      hired: false,
      assignedRegion: null,
      missionFocus: 'wonderkids',
      missionProgress: 0,
    },
    {
      id: 'scout_4',
      name: 'Amadou Diop',
      nationality: 'Senegal',
      specialtyRegion: 'África',
      judgingAbility: 16,
      judgingPotential: 19,
      adaptability: 17,
      weeklyWage: 15_500,
      hired: false,
      assignedRegion: null,
      missionFocus: 'wonderkids',
      missionProgress: 0,
    },
    {
      id: 'scout_5',
      name: 'Kenji Takahashi',
      nationality: 'Japão',
      specialtyRegion: 'Ásia & Oceania',
      judgingAbility: 15,
      judgingPotential: 16,
      adaptability: 16,
      weeklyWage: 13_000,
      hired: false,
      assignedRegion: null,
      missionFocus: 'bargains',
      missionProgress: 0,
    },
    {
      id: 'scout_6',
      name: 'Marcus Reynolds',
      nationality: 'Estados Unidos',
      specialtyRegion: 'América do Norte',
      judgingAbility: 16,
      judgingPotential: 16,
      adaptability: 15,
      weeklyWage: 14_500,
      hired: false,
      assignedRegion: null,
      missionFocus: 'wonderkids',
      missionProgress: 0,
    },
  ];

  return {
    leagues: WORLD_LEAGUES,
    clubs,
    players,
    scouts: initialScouts,
  };
}
