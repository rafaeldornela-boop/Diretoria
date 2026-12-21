import type {
  Club,
  ClubEmployee,
  ClubEmployeeRole,
  ClubStaffCoach,
  CoachCandidate,
  FormationKey,
  GameState,
  Scout,
  ScoutingRegion,
  StaffCandidate,
  StaffMarketState,
} from '../types/game';
import { createSeededRng, clamp } from './playerIdentityEngine';
import {
  ORG_MEMBER_IDS,
  authorizeExecutiveAction,
  migrateGovernanceState,
  recordAuthorizationEvent,
  recordDirectCEODecision,
} from './governanceEngine';
import { prependNewsArticles } from './newsEngine';
import { formatMoney } from '../utils/format';
import {
  deriveCoachCompetencies,
  deriveCoachPersonalityTraits,
  ensureClubCoach,
  ensureCoachCompetencies,
  ensureCoachPersonalityTraits,
} from './coachDecisionInfrastructure';

export const ALL_STAFF_ROLES: ClubEmployeeRole[] = [
  'Diretor de Futebol',
  'Diretor Financeiro',
  'Diretor de Base',
  'Preparador Físico',
  'Médico do Clube',
  'Fisioterapeuta',
  'Chefe de Olheiros',
  'Diretor de Marketing',
];

export const STAFF_ROLE_CANONICAL_ID: Record<ClubEmployeeRole, string> = {
  'Diretor de Futebol': 'staff_director',
  'Diretor Financeiro': 'staff_cfo',
  'Diretor de Base': 'staff_youth_director',
  'Preparador Físico': 'staff_fitness',
  'Médico do Clube': 'staff_doctor',
  'Fisioterapeuta': 'staff_physio',
  'Chefe de Olheiros': 'staff_scout',
  'Diretor de Marketing': 'staff_marketing',
};

const MALE_FIRST_NAMES = [
  'Alexandre', 'André', 'Antônio', 'Arthur', 'Augusto', 'Bernardo', 'Bruno', 'Caio',
  'Carlos', 'César', 'Cláudio', 'Cristiano', 'Daniel', 'Danilo', 'Diego', 'Diogo',
  'Eduardo', 'Emanuel', 'Emerson', 'Enzo', 'Estêvão', 'Fábio', 'Fabiano', 'Fabrício',
  'Felipe', 'Fernando', 'Flávio', 'Francisco', 'Gabriel', 'Geraldo', 'Gilberto', 'Guilherme',
  'Gustavo', 'Heitor', 'Henrique', 'Hugo', 'Igor', 'Ivan', 'Jair', 'João',
  'Joaquim', 'Jorge', 'José', 'Júlio', 'Leandro', 'Leonardo', 'Lucas', 'Luciano',
  'Luís', 'Marcelo', 'Márcio', 'Marco', 'Marcos', 'Mateus', 'Maurício', 'Mauro',
  'Miguel', 'Murilo', 'Nelson', 'Nícolas', 'Octávio', 'Otávio', 'Paulo', 'Pedro',
  'Rafael', 'Ramiro', 'Raul', 'Renan', 'Renato', 'Ricardo', 'Roberto', 'Robson',
  'Rodrigo', 'Rogério', 'Ronaldo', 'Samuel', 'Sandro', 'Sérgio', 'Silvio', 'Thiago',
  'Tiago', 'Valdir', 'Vicente', 'Vinícius', 'Vítor', 'Wagner', 'Wellington', 'Yuri',
];

const FEMALE_FIRST_NAMES = [
  'Adriana', 'Aline', 'Amanda', 'Ana', 'Beatriz', 'Bianca', 'Bruna', 'Camila',
  'Carla', 'Carolina', 'Catarina', 'Cecília', 'Clara', 'Cláudia', 'Cristiane', 'Daniela',
  'Débora', 'Eduarda', 'Elaine', 'Elisa', 'Érica', 'Fabiana', 'Fernanda', 'Flávia',
  'Gabriela', 'Giovana', 'Helena', 'Heloísa', 'Isabela', 'Isadora', 'Jéssica', 'Joana',
  'Júlia', 'Juliana', 'Karina', 'Larissa', 'Laura', 'Letícia', 'Lívia', 'Lorena',
  'Luciana', 'Luísa', 'Manuela', 'Marcela', 'Márcia', 'Mariana', 'Marina', 'Marta',
  'Milena', 'Mônica', 'Natália', 'Nicole', 'Patrícia', 'Paula', 'Priscila', 'Rafaela',
  'Raquel', 'Renata', 'Roberta', 'Sabrina', 'Sandra', 'Simone', 'Sofia', 'Tatiana',
  'Thaís', 'Valéria', 'Vanessa', 'Verônica', 'Vitória',
];

const BRAZILIAN_SURNAMES = [
  'Albuquerque', 'Alencar', 'Almeida', 'Alves', 'Amaral', 'Andrade', 'Antunes', 'Araújo',
  'Azevedo', 'Barbosa', 'Barreto', 'Barros', 'Batista', 'Bastos', 'Borges', 'Braga',
  'Brandão', 'Brito', 'Cabral', 'Camargo', 'Campos', 'Cardoso', 'Carvalho', 'Castro',
  'Cavalcanti', 'Coelho', 'Corrêa', 'Costa', 'Coutinho', 'Cruz', 'Cunha', 'Dantas',
  'Dias', 'Duarte', 'Esteves', 'Farias', 'Fernandes', 'Ferreira', 'Figueiredo', 'Fonseca',
  'Franco', 'Freitas', 'Furtado', 'Gama', 'Garcia', 'Gomes', 'Gonçalves', 'Guedes',
  'Guimarães', 'Lacerda', 'Leal', 'Leite', 'Lemos', 'Lima', 'Lopes', 'Macedo',
  'Machado', 'Magalhães', 'Maia', 'Marques', 'Martins', 'Matos', 'Medeiros', 'Meireles',
  'Melo', 'Mendes', 'Mendonça', 'Miranda', 'Monteiro', 'Moraes', 'Moreira', 'Moura',
  'Nascimento', 'Neves', 'Nogueira', 'Nunes', 'Oliveira', 'Pacheco', 'Paiva', 'Peixoto',
  'Pereira', 'Pimentel', 'Pinheiro', 'Pinto', 'Pires', 'Porto', 'Prado', 'Queiroz',
  'Ramos', 'Rangel', 'Reis', 'Resende', 'Ribeiro', 'Rocha', 'Rodrigues', 'Sá',
  'Sales', 'Sampaio', 'Santana', 'Santos', 'Saraiva', 'Siqueira', 'Soares', 'Souza',
  'Tavares', 'Teixeira', 'Toledo', 'Torres', 'Valente', 'Vasconcelos', 'Vaz', 'Viana',
  'Vieira', 'Xavier',
];

const FOREIGN_STAFF_POOLS: Record<
  string,
  { nationality: string; firstNames: string[]; surnames: string[] }
> = {
  argentina: {
    nationality: 'Argentina',
    firstNames: ['Martín', 'Sebastián', 'Hernán', 'Matías', 'Esteban', 'Germán', 'Nicolás', 'Facundo', 'Diego', 'Luciano'],
    surnames: ['Sánchez', 'Bianchi', 'Pellegrini', 'Domínguez', 'Gallardo', 'Almirón', 'Vojvoda', 'Crespo', 'Méndez', 'Roldán'],
  },
  portugal: {
    nationality: 'Portugal',
    firstNames: ['Nuno', 'Rui', 'Tiago', 'Duarte', 'Vasco', 'Gonçalo', 'Diogo', 'Filipe', 'João', 'Pedro'],
    surnames: ['Ferreira', 'Oliveira', 'Sousa', 'Carvalhal', 'Mendes', 'Teixeira', 'Pinheiro', 'Lopes', 'Azevedo', 'Tavares'],
  },
  uruguay: {
    nationality: 'Uruguai',
    firstNames: ['Diego', 'Rodrigo', 'Guillermo', 'Álvaro', 'Federico', 'Ignacio', 'Pablo', 'Mauricio'],
    surnames: ['Aguirre', 'Almada', 'Poyet', 'Coito', 'Pereira', 'Silva', 'Bentancur', 'Sosa'],
  },
  spain: {
    nationality: 'Espanha',
    firstNames: ['Javier', 'Álvaro', 'Sergi', 'Iñaki', 'Adrián', 'Rubén', 'Marcos', 'David'],
    surnames: ['Navarro', 'Domènech', 'Serrano', 'Vázquez', 'Cano', 'Blanco', 'Ortega', 'Molina'],
  },
};

const ROLE_SPECIALTIES: Record<ClubEmployeeRole, string[]> = {
  'Diretor de Futebol': [
    'Olho Clínico no Mercado Nacional',
    'Negociação de Contratos & Cláusulas',
    'Reestruturação de Elenco & Custo-Benefício',
    'Mercado Sul-Americano & Oportunidades',
    'Gestão de Vestiário & Transição de Elenco',
    'Vendas Estratégicas & Valorização de Ativos',
    'Planejamento de Ciclos & Renovações',
  ],
  'Diretor Financeiro': [
    'Equilíbrio Orçamentário & Sócios',
    'Reestruturação de Dívidas & Fluxo de Caixa',
    'Controle de Folha & Fair Play Financeiro',
    'Captação de Investimentos & Receitas',
    'Planejamento Tributário & Infraestrutura',
    'Gestão de Risco & Reserva de Caixa',
  ],
  'Diretor de Base': [
    'Formação, Transição Sub-20 e Captação Juvenil',
    'Desenvolvimento Técnico & Metodologia Integrada',
    'Escolinhas Regionais & Detecção Precoce',
    'Gestão de Carreiras Juvenis & Empréstimos',
    'Integração Base-Profissional & DNA de Clube',
    'Formação de Atletas para Venda & Revenda',
  ],
  'Preparador Físico': [
    'Fisiologia Esportiva & Prevenção',
    'Alta Intensidade & Resistência de Temporada',
    'Recuperação Pós-Jogo & Controle de Carga',
    'Biomecânica & Redução de Lesões Musculares',
    'Preparação de Jovens & Força Explosiva',
    'Periodização Tática & Condicionamento',
  ],
  'Médico do Clube': [
    'Medicina Esportiva & Diagnóstico Clínico',
    'Traumatologia Ortopédica & Retorno Seguro',
    'Acompanhamento de Lesões Ligamentares',
    'Gestão Clínica de Alta Performance',
    'Prevenção & Protocolos de Recuperação',
  ],
  'Fisioterapeuta': [
    'Reabilitação Muscular & Transição ao Campo',
    'Recuperação Pós-Lesão & Controle de Recorrência',
    'Fisioterapia Articular & Estabilidade',
    'Terapia Manual & Recuperação Regenerativa',
    'Recondicionamento Funcional Individualizado',
  ],
  'Chefe de Olheiros': [
    'Captação de Jovens & Base Regional',
    'Análise de Dados & Desempenho Tático',
    'Mercado Sul-Americano & Joias Ocultas',
    'Oportunidades de Fim de Contrato & Barganhas',
    'Scouting Internacional & Perfil Físico',
    'Mapeamento de Séries B, C e D',
  ],
  'Diretor de Marketing': [
    'Engajamento da Torcida & Patrocínios',
    'Programa Sócio-Torcedor & Matchday',
    'Expansão de Marca & Receitas Digitais',
    'Parcerias Comerciais Regionais & Eventos',
    'Ativação de Estádio & Licenciamento',
    'Posicionamento Institucional & Mídia',
  ],
};

const COACH_STYLES: ClubStaffCoach['style'][] = [
  'Ofensivo',
  'Equilibrado',
  'Posse & Base',
  'Defesa Sólida',
];

const STYLE_FORMATIONS: Record<ClubStaffCoach['style'], FormationKey[]> = {
  Ofensivo: ['4-3-3', '4-2-3-1', '3-5-2'],
  Equilibrado: ['4-2-3-1', '4-4-2', '4-1-4-1'],
  'Posse & Base': ['4-3-3', '4-2-3-1', '4-1-4-1'],
  'Defesa Sólida': ['5-3-2', '4-4-2', '4-1-4-1'],
};

const REGION_SCOUT_POOLS: Record<
  ScoutingRegion,
  Array<{ nationality: string; firstNames: string[]; surnames: string[] }>
> = {
  'América do Sul': [
    {
      nationality: 'Brasil',
      firstNames: ['Rodrigo', 'Cláudio', 'Fábio', 'Renato', 'Leandro', 'Sérgio', 'Marcelo', 'Danilo', 'Gustavo', 'Eduardo'],
      surnames: ['Teixeira', 'Mendes', 'Carvalho', 'Ribeiro', 'Pacheco', 'Nogueira', 'Lacerda', 'Bastos', 'Farias', 'Queiroz'],
    },
    {
      nationality: 'Argentina',
      firstNames: ['Esteban', 'Matías', 'Hernán', 'Federico', 'Luciano', 'Sebastián'],
      surnames: ['Roldán', 'Peralta', 'Ledesma', 'Ferreyra', 'Gutiérrez', 'Acosta'],
    },
    {
      nationality: 'Uruguai',
      firstNames: ['Diego', 'Álvaro', 'Nicolás', 'Ignacio'],
      surnames: ['Pereira', 'Bentancur', 'Sosa', 'Varela'],
    },
  ],
  'Europa Ocidental': [
    {
      nationality: 'França',
      firstNames: ['Julien', 'Mathieu', 'Romain', 'Antoine', 'Benoît', 'Laurent'],
      surnames: ['Mercier', 'Lefèvre', 'Moreau', 'Girard', 'Chevalier', 'Delacroix'],
    },
    {
      nationality: 'Portugal',
      firstNames: ['Tiago', 'Duarte', 'Rui', 'Vasco', 'Gonçalo'],
      surnames: ['Azevedo', 'Tavares', 'Monteiro', 'Nogueira', 'Ferreira'],
    },
    {
      nationality: 'Espanha',
      firstNames: ['Javier', 'Rubén', 'Adrián', 'Iñaki', 'Carlos'],
      surnames: ['Serrano', 'Navarro', 'Ortega', 'Molina', 'Vázquez'],
    },
    {
      nationality: 'Itália',
      firstNames: ['Matteo', 'Lorenzo', 'Davide', 'Simone'],
      surnames: ['Conti', 'Moretti', 'Rinaldi', 'Lombardi'],
    },
  ],
  'Europa Oriental': [
    {
      nationality: 'Polônia',
      firstNames: ['Marek', 'Piotr', 'Tomasz', 'Jakub', 'Krzysztof'],
      surnames: ['Kowalski', 'Nowak', 'Zieliński', 'Kamiński', 'Mazur'],
    },
    {
      nationality: 'Croácia',
      firstNames: ['Ivan', 'Luka', 'Marko', 'Filip', 'Josip'],
      surnames: ['Babić', 'Kovačević', 'Jurić', 'Novak', 'Horvat'],
    },
    {
      nationality: 'Sérvia',
      firstNames: ['Nikola', 'Stefan', 'Milan', 'Dejan'],
      surnames: ['Petrović', 'Jovanović', 'Marković', 'Ilić'],
    },
  ],
  'África': [
    {
      nationality: 'Senegal',
      firstNames: ['Amadou', 'Moussa', 'Ibrahima', 'Cheikh', 'Pape'],
      surnames: ['Diop', 'Ndiaye', 'Sarr', 'Gueye', 'Cissé'],
    },
    {
      nationality: 'Costa do Marfim',
      firstNames: ['Yaya', 'Didier', 'Konan', 'Souleymane', 'Koffi'],
      surnames: ['Kouassi', 'Traoré', 'Bamba', 'Koné', 'Sanogo'],
    },
    {
      nationality: 'Nigéria',
      firstNames: ['Chidi', 'Emeka', 'Tunde', 'Sadiq'],
      surnames: ['Okafor', 'Balogun', 'Eze', 'Adebayo'],
    },
  ],
  'Ásia & Oceania': [
    {
      nationality: 'Japão',
      firstNames: ['Kenji', 'Hiroshi', 'Takumi', 'Daichi', 'Haruto'],
      surnames: ['Takahashi', 'Sato', 'Nakamura', 'Kobayashi', 'Watanabe'],
    },
    {
      nationality: 'Coreia do Sul',
      firstNames: ['Min-jun', 'Ji-hoon', 'Hyun-woo', 'Seung-ho'],
      surnames: ['Park', 'Kim', 'Choi', 'Jung'],
    },
    {
      nationality: 'Austrália',
      firstNames: ['Liam', 'Callum', 'Lachlan', 'Nathan'],
      surnames: ['McAllister', 'Brennan', 'Reid', 'O\'Connor'],
    },
  ],
  'América do Norte': [
    {
      nationality: 'Estados Unidos',
      firstNames: ['Marcus', 'Trevor', 'Nathan', 'Caleb', 'Derek'],
      surnames: ['Reynolds', 'Hayes', 'Sullivan', 'Carter', 'Brooks'],
    },
    {
      nationality: 'México',
      firstNames: ['Andrés', 'Héctor', 'Emilio', 'Raúl', 'Arturo'],
      surnames: ['Ramírez', 'Castillo', 'Vargas', 'Delgado', 'Herrera'],
    },
    {
      nationality: 'Canadá',
      firstNames: ['Owen', 'Lucas', 'Gavin', 'Ethan'],
      surnames: ['Fraser', 'Sinclair', 'Morrison', 'Bennett'],
    },
  ],
};

function pick<T>(arr: readonly T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

function generateUniquePersonName(
  rng: () => number,
  usedNames: Set<string>,
  options: {
    allowFemale?: boolean;
    femaleChance?: number;
    allowForeignChance?: number;
    prefix?: string;
    femalePrefix?: string;
  } = {},
): { name: string; nationality: string } {
  const {
    allowFemale = true,
    femaleChance = 0.28,
    allowForeignChance = 0.14,
    prefix = '',
    femalePrefix = '',
  } = options;

  for (let attempt = 0; attempt < 40; attempt++) {
    let rawName: string;
    let nationality = 'Brasil';
    let isFemale = false;

    if (allowForeignChance > 0 && rng() < allowForeignChance) {
      const keys = Object.keys(FOREIGN_STAFF_POOLS);
      const pool = FOREIGN_STAFF_POOLS[pick(keys, rng)];
      nationality = pool.nationality;
      rawName = `${pick(pool.firstNames, rng)} ${pick(pool.surnames, rng)}`;
    } else {
      isFemale = allowFemale && rng() < femaleChance;
      const first = isFemale ? pick(FEMALE_FIRST_NAMES, rng) : pick(MALE_FIRST_NAMES, rng);
      const surname = pick(BRAZILIAN_SURNAMES, rng);
      rawName = `${first} ${surname}`;
    }

    const appliedPrefix = isFemale ? (femalePrefix || prefix) : prefix;
    const finalName = appliedPrefix ? `${appliedPrefix}${rawName}` : rawName;
    const key = finalName.trim().toLowerCase();
    if (!usedNames.has(key)) {
      usedNames.add(key);
      return { name: finalName, nationality };
    }
  }

  const fallback = `${prefix}${pick(MALE_FIRST_NAMES, rng)} ${pick(BRAZILIAN_SURNAMES, rng)} Jr.`;
  usedNames.add(fallback.toLowerCase());
  return { name: fallback, nationality: 'Brasil' };
}

export function computeStaffWeeklyWage(role: ClubEmployeeRole, rating: number): number {
  const roleWeight: Record<ClubEmployeeRole, number> = {
    'Diretor de Futebol': 1.28,
    'Diretor Financeiro': 1.08,
    'Diretor de Base': 0.88,
    'Preparador Físico': 0.92,
    'Médico do Clube': 1.02,
    'Fisioterapeuta': 0.78,
    'Chefe de Olheiros': 0.84,
    'Diretor de Marketing': 0.86,
  };
  const normalized = Math.max(0, rating - 60);
  const base = 4_500 + normalized * 820 + normalized * normalized * 34;
  return Math.round((base * roleWeight[role]) / 500) * 500;
}

/**
 * Single source of truth for weekly executive & technical staff payroll.
 * Avoids double-counting `owner.sportingDirector` when `Diretor de Futebol`
 * is present in `owner.staff`, and includes the Head Coach once.
 */
export function computeWeeklyStaffPayroll(owner: {
  coach?: { weeklyWage?: number } | null;
  sportingDirector?: { weeklyWage?: number } | null;
  staff?: ReadonlyArray<{ id?: string; role?: string; weeklyWage?: number }> | null;
}): {
  coachWage: number;
  employeesWage: number;
  directorFallbackWage: number;
  totalWeeklyStaffPayroll: number;
} {
  const coachWage =
    typeof owner?.coach?.weeklyWage === 'number' && Number.isFinite(owner.coach.weeklyWage)
      ? Math.max(0, owner.coach.weeklyWage)
      : 0;
  const staffList = Array.isArray(owner?.staff) ? owner.staff : [];
  const hasDirectorInStaff = staffList.some(
    (e) => e?.role === 'Diretor de Futebol' || e?.id === 'staff_director',
  );
  const employeesWage = staffList.reduce((sum, emp) => {
    const w = emp?.weeklyWage;
    return sum + (typeof w === 'number' && Number.isFinite(w) ? Math.max(0, w) : 0);
  }, 0);
  const directorFallbackWage = hasDirectorInStaff
    ? 0
    : typeof owner?.sportingDirector?.weeklyWage === 'number' &&
        Number.isFinite(owner.sportingDirector.weeklyWage)
      ? Math.max(0, owner.sportingDirector.weeklyWage)
      : 0;

  return {
    coachWage,
    employeesWage,
    directorFallbackWage,
    totalWeeklyStaffPayroll: coachWage + employeesWage + directorFallbackWage,
  };
}

function computeCoachWeeklyWage(rating: number): number {
  const normalized = Math.max(0, rating - 62);
  const base = 8_500 + normalized * 1_650 + normalized * normalized * 125;
  return Math.round(base / 1_000) * 1_000;
}

function computeExperienceLabel(rating: number, age: number, isCoach: boolean): string {
  if (rating >= 85) {
    return isCoach ? 'Currículo campeão na elite' : 'Referência nacional de ponta';
  }
  if (rating >= 79) {
    return isCoach ? 'Experiente em Série A e copas' : 'Consolidado na 1ª divisão';
  }
  if (rating >= 73) {
    return age <= 42
      ? isCoach
        ? 'Nova geração em ascensão'
        : 'Perfil moderno em ascensão'
      : isCoach
        ? 'Rodado em Séries A e B'
        : 'Experiente em gestão de clubes';
  }
  return age <= 39
    ? isCoach
      ? 'Técnico jovem promissor'
      : 'Profissional jovem de custo enxuto'
    : isCoach
      ? 'Especialista em acesso regional'
      : 'Experiência prática em divisões de acesso';
}

export function getStaffSeveranceFee(weeklyWage: number): number {
  return Math.max(0, Math.round((weeklyWage * 3) / 500) * 500);
}

export function getCoachSeveranceFee(coach: ClubStaffCoach): number {
  if (coach.isInterim) return 0;
  return Math.max(0, Math.round((coach.weeklyWage * 4) / 1_000) * 1_000);
}

export function createInterimCoach(preferredFormation: FormationKey): ClubStaffCoach {
  return {
    name: 'Comissão Interina',
    style: 'Equilibrado',
    rating: 62,
    preferredFormation,
    weeklyWage: 0,
    trust: 70,
    isInterim: true,
    competencies: deriveCoachCompetencies(62, 'Equilibrado', true),
    personalityTraits: deriveCoachPersonalityTraits({
      name: 'Comissão Interina',
      style: 'Equilibrado',
      rating: 62,
      isInterim: true,
    }),
  };
}

/**
 * Generates a unique, varied initial 6-person executive & technical staff for a club.
 * Deterministic for a given seed, completely distinct across different seeds/careers.
 */
export function generateProceduralInitialStaff(
  isLowerTier: boolean,
  seed: number | string = 'default_staff',
  excludedNames: string[] = [],
  clubReputation?: number,
): ClubEmployee[] {
  const rng = createSeededRng(`init_staff_${seed}_${isLowerTier ? 'low' : 'high'}`);
  const used = new Set(excludedNames.map((n) => n.trim().toLowerCase()).filter(Boolean));
  const rep = clubReputation ?? (isLowerTier ? 62 : 79);
  const baseRating = isLowerTier
    ? clamp(Math.round(64 + (rep - 55) * 0.45), 64, 74)
    : clamp(Math.round(74 + (rep - 70) * 0.48), 75, 86);

  return ALL_STAFF_ROLES.map((role) => {
    const isFitness = role === 'Preparador Físico';
    const isDoctor = role === 'Médico do Clube';
    const femaleChance =
      role === 'Diretor Financeiro' ||
      role === 'Diretor de Marketing' ||
      role === 'Fisioterapeuta' ||
      role === 'Médico do Clube'
        ? 0.42
        : role === 'Diretor de Futebol'
          ? 0.14
          : 0.24;
    const prefix = isDoctor ? 'Dr. ' : isFitness && rng() < 0.45 ? 'Dr. ' : '';
    const femalePrefix = isDoctor ? 'Dra. ' : '';
    const { name } = generateUniquePersonName(rng, used, {
      allowFemale: isDoctor ? true : !prefix,
      femaleChance,
      allowForeignChance: isLowerTier ? 0.04 : 0.14,
      prefix,
      femalePrefix,
    });
    const rating = clamp(baseRating + Math.floor(rng() * 7) - 3, 62, 88);
    const trust = clamp(72 + Math.floor(rng() * 11), 68, 84);
    const specialty = pick(ROLE_SPECIALTIES[role], rng);
    const weeklyWage = computeStaffWeeklyWage(role, rating);

    return {
      id: STAFF_ROLE_CANONICAL_ID[role],
      name,
      role,
      rating,
      trust,
      weeklyWage,
      specialty,
    };
  });
}

/**
 * Generates a varied initial Head Coach calibrated to the club's division and reputation.
 */
export function generateProceduralInitialCoach(
  club: Club,
  seed: number | string = 'default_coach',
  excludedNames: string[] = [],
): ClubStaffCoach {
  const isLowerTier = club.leagueId === 'br_d' || club.leagueId === 'br_c';
  const rng = createSeededRng(`init_coach_${club.id}_${seed}`);
  const used = new Set(excludedNames.map((n) => n.trim().toLowerCase()).filter(Boolean));

  const { name } = generateUniquePersonName(rng, used, {
    allowFemale: false,
    allowForeignChance: isLowerTier ? 0.05 : club.reputation >= 80 ? 0.35 : 0.18,
  });

  const style = pick(COACH_STYLES, rng);
  const preferredFormation =
    rng() < 0.55 ? club.tactics.formation : pick(STYLE_FORMATIONS[style], rng);

  const rating = isLowerTier
    ? clamp(
        (club.leagueId === 'br_d' ? 66 : 71) + Math.floor(rng() * 6) - 2,
        64,
        76,
      )
    : clamp(
        Math.round(74 + (club.reputation - 70) * 0.52) + Math.floor(rng() * 5) - 2,
        74,
        88,
      );

  return {
    name,
    style,
    rating,
    preferredFormation,
    weeklyWage: computeCoachWeeklyWage(rating),
    trust: clamp(74 + Math.floor(rng() * 8), 70, 82),
    isInterim: false,
    competencies: deriveCoachCompetencies(
      { name, style, rating, isInterim: false },
      `init_coach:${club.id}:${seed}:${name}`,
    ),
    personalityTraits: deriveCoachPersonalityTraits({
      name,
      style,
      rating,
      isInterim: false,
    }),
  };
}

/**
 * Generates varied region-authentic scouts (preserving canonical scout_1..scout_6 IDs).
 */
export function generateProceduralScouts(
  seed: number | string,
  excludedNames: string[] = [],
): Scout[] {
  const rng = createSeededRng(`init_scouts_${seed}`);
  const used = new Set(excludedNames.map((n) => n.trim().toLowerCase()).filter(Boolean));

  const templates: Array<{
    id: string;
    region: ScoutingRegion;
    hired: boolean;
    focus: Scout['missionFocus'];
    progress: number;
    baseAbility: number;
    basePotential: number;
    baseAdapt: number;
    baseWage: number;
  }> = [
    {
      id: 'scout_1',
      region: 'América do Sul',
      hired: true,
      focus: 'wonderkids',
      progress: 65,
      baseAbility: 16,
      basePotential: 17,
      baseAdapt: 15,
      baseWage: 12_000,
    },
    {
      id: 'scout_2',
      region: 'Europa Ocidental',
      hired: true,
      focus: 'first_team',
      progress: 40,
      baseAbility: 17,
      basePotential: 16,
      baseAdapt: 16,
      baseWage: 18_000,
    },
    {
      id: 'scout_3',
      region: 'Europa Oriental',
      hired: false,
      focus: 'wonderkids',
      progress: 0,
      baseAbility: 15,
      basePotential: 17,
      baseAdapt: 14,
      baseWage: 14_000,
    },
    {
      id: 'scout_4',
      region: 'África',
      hired: false,
      focus: 'wonderkids',
      progress: 0,
      baseAbility: 16,
      basePotential: 18,
      baseAdapt: 16,
      baseWage: 15_500,
    },
    {
      id: 'scout_5',
      region: 'Ásia & Oceania',
      hired: false,
      focus: 'bargains',
      progress: 0,
      baseAbility: 15,
      basePotential: 16,
      baseAdapt: 16,
      baseWage: 13_000,
    },
    {
      id: 'scout_6',
      region: 'América do Norte',
      hired: false,
      focus: 'wonderkids',
      progress: 0,
      baseAbility: 16,
      basePotential: 16,
      baseAdapt: 15,
      baseWage: 14_500,
    },
  ];

  return templates.map((tpl) => {
    const pools = REGION_SCOUT_POOLS[tpl.region];
    const pool = pick(pools, rng);
    let name = `${pick(pool.firstNames, rng)} ${pick(pool.surnames, rng)}`;
    for (let i = 0; i < 20 && used.has(name.toLowerCase()); i++) {
      name = `${pick(pool.firstNames, rng)} ${pick(pool.surnames, rng)}`;
    }
    used.add(name.toLowerCase());

    const judgingAbility = clamp(tpl.baseAbility + Math.floor(rng() * 4) - 1, 13, 20);
    const judgingPotential = clamp(tpl.basePotential + Math.floor(rng() * 4) - 1, 13, 20);
    const adaptability = clamp(tpl.baseAdapt + Math.floor(rng() * 4) - 1, 12, 20);
    const wageFactor = (judgingAbility + judgingPotential) / (tpl.baseAbility + tpl.basePotential);
    const weeklyWage = Math.round((tpl.baseWage * wageFactor) / 500) * 500;

    return {
      id: tpl.id,
      name,
      nationality: pool.nationality,
      specialtyRegion: tpl.region,
      judgingAbility,
      judgingPotential,
      adaptability,
      weeklyWage,
      hired: tpl.hired,
      assignedRegion: tpl.hired ? tpl.region : null,
      missionFocus: tpl.focus,
      missionProgress: tpl.progress,
    };
  });
}

/**
 * Generates a fresh market of Coach and Executive/Technical Staff candidates.
 * Guarantees wide rating/budget spread so lower-tier and elite clubs alike have great options.
 */
export function generateStaffMarket(params: {
  club: Club;
  season: number;
  round: number;
  worldSeed: number;
  refreshCount: number;
  excludeNames?: string[];
}): StaffMarketState {
  const { club, season, round, worldSeed, refreshCount, excludeNames = [] } = params;
  const rng = createSeededRng(
    `staff_market_${worldSeed}_${club.id}_s${season}_r${round}_ref${refreshCount}`,
  );
  const used = new Set(excludeNames.map((n) => n.trim().toLowerCase()).filter(Boolean));
  const isLowerTier = club.leagueId === 'br_d' || club.leagueId === 'br_c';

  // 8 varied coaches covering all 4 styles & budget tiers
  const coachRatingBands = isLowerTier
    ? [65, 68, 70, 72, 74, 77, 80, 84]
    : [72, 75, 78, 80, 82, 84, 86, 89];

  const coaches: CoachCandidate[] = coachRatingBands.map((baseRating, idx) => {
    const style = COACH_STYLES[idx % COACH_STYLES.length];
    const preferredFormation = pick(STYLE_FORMATIONS[style], rng);
    const rating = clamp(baseRating + Math.floor(rng() * 3) - 1, 63, 91);
    const age = clamp(34 + Math.floor(rng() * 26), 34, 62);
    const { name, nationality } = generateUniquePersonName(rng, used, {
      allowFemale: false,
      allowForeignChance: rating >= 80 ? 0.35 : 0.14,
    });
    const weeklyWage = computeCoachWeeklyWage(rating);
    const signingFee = Math.round((weeklyWage * (2 + Math.floor(rng() * 2))) / 1_000) * 1_000;

    return {
      id: `cand_coach_${refreshCount}_${idx}_${Math.floor(rng() * 99_999)}`,
      name,
      age,
      nationality,
      style,
      rating,
      preferredFormation,
      weeklyWage,
      signingFee,
      experienceLabel: computeExperienceLabel(rating, age, true),
      competencies: deriveCoachCompetencies(
        { name, style, rating, isInterim: false },
        `market_coach:${worldSeed}:${refreshCount}:${idx}:${name}`,
      ),
      personalityTraits: deriveCoachPersonalityTraits({
        name,
        style,
        rating,
        isInterim: false,
      }),
    };
  });

  // Sort coaches by rating desc
  coaches.sort((a, b) => b.rating - a.rating);

  // 3 candidates per role (18 total): accessible, balanced, high-impact
  const employeeBands = isLowerTier ? [65, 72, 79] : [73, 80, 87];
  const employees: StaffCandidate[] = [];

  for (const role of ALL_STAFF_ROLES) {
    const specialties = [...ROLE_SPECIALTIES[role]];
    const isFitness = role === 'Preparador Físico';
    const isDoctor = role === 'Médico do Clube';
    const femaleChance =
      role === 'Diretor Financeiro' ||
      role === 'Diretor de Marketing' ||
      role === 'Fisioterapeuta' ||
      role === 'Médico do Clube'
        ? 0.42
        : role === 'Diretor de Futebol'
          ? 0.15
          : 0.25;

    employeeBands.forEach((baseRating, bandIdx) => {
      const rating = clamp(baseRating + Math.floor(rng() * 4) - 1, 62, 91);
      const age = clamp(31 + bandIdx * 6 + Math.floor(rng() * 14), 31, 61);
      const prefix = isDoctor ? 'Dr. ' : isFitness && rng() < 0.4 ? 'Dr. ' : '';
      const femalePrefix = isDoctor ? 'Dra. ' : '';
      const { name, nationality } = generateUniquePersonName(rng, used, {
        allowFemale: isDoctor ? true : !prefix,
        femaleChance,
        allowForeignChance: rating >= 82 ? 0.22 : 0.08,
        prefix,
        femalePrefix,
      });
      const specialty = specialties[(bandIdx + Math.floor(rng() * specialties.length)) % specialties.length];
      const weeklyWage = computeStaffWeeklyWage(role, rating);
      const signingFee = Math.round((weeklyWage * 2) / 500) * 500;

      employees.push({
        id: `cand_${STAFF_ROLE_CANONICAL_ID[role]}_${refreshCount}_${bandIdx}_${Math.floor(rng() * 99_999)}`,
        name,
        age,
        nationality,
        role,
        rating,
        weeklyWage,
        signingFee,
        specialty,
        experienceLabel: computeExperienceLabel(rating, age, false),
      });
    });
  }

  return {
    coaches,
    employees,
    lastRefreshedSeason: season,
    lastRefreshedRound: round,
    refreshCount,
  };
}

function normalizeOpponentClubCoaches(state: GameState): {
  clubs: Record<string, Club>;
  changed: boolean;
} {
  let changed = false;
  const worldSeed = state.worldSeed ?? 2026;
  const nextClubs: Record<string, Club> = {};

  for (const [clubId, club] of Object.entries(state.clubs)) {
    if (clubId === state.userClubId) {
      nextClubs[clubId] = club;
      continue;
    }
    const ensured = ensureClubCoach(club, worldSeed, state.season);
    if (ensured !== club.coach) {
      changed = true;
      nextClubs[clubId] = { ...club, coach: ensured };
    } else {
      nextClubs[clubId] = club;
    }
  }

  return changed ? { clubs: nextClubs, changed: true } : { clubs: state.clubs, changed: false };
}

/**
 * Idempotent migration ensuring every save has a populated `staffMarket`
 * and a persisted coach on every non-user club.
 */
export function ensureStaffMarketState(state: GameState): GameState {
  const normalizedCoach = state.owner?.coach
    ? ensureCoachPersonalityTraits(ensureCoachCompetencies(state.owner.coach))
    : state.owner?.coach;
  const coachChanged = normalizedCoach !== state.owner?.coach;
  const opponentCoaches = normalizeOpponentClubCoaches(state);

  if (
    state.staffMarket &&
    Array.isArray(state.staffMarket.coaches) &&
    state.staffMarket.coaches.length > 0 &&
    Array.isArray(state.staffMarket.employees) &&
    state.staffMarket.employees.length > 0
  ) {
    let anyCandidateChanged = false;
    const normalizedCoaches = state.staffMarket.coaches.map((c) => {
      const nextC = ensureCoachPersonalityTraits(ensureCoachCompetencies(c));
      if (nextC !== c) anyCandidateChanged = true;
      return nextC;
    });

    // Legacy pre-7.6 save migration: populate candidates for newly introduced medical roles
    // strictly when absent from BOTH current staff AND the existing market (never overwrites).
    let nextEmployees = state.staffMarket.employees;
    let employeesBackfilled = false;
    const clubForBackfill = opponentCoaches.clubs[state.userClubId];
    if (clubForBackfill) {
      const newMedicalRoles: ClubEmployeeRole[] = ['Médico do Clube', 'Fisioterapeuta'];
      const missingNewRoles = newMedicalRoles.filter(
        (role) =>
          !(state.owner?.staff || []).some(
            (e) => e.role === role || e.id === STAFF_ROLE_CANONICAL_ID[role],
          ) && !state.staffMarket!.employees.some((c) => c.role === role),
      );
      if (missingNewRoles.length > 0) {
        const excludeNames = [
          state.owner.name,
          normalizedCoach?.name,
          ...(state.owner.staff || []).map((s) => s.name),
          ...state.staffMarket.employees.map((e) => e.name),
          state.clubPresident?.identity?.name,
        ].filter((n): n is string => Boolean(n));
        const generated = generateStaffMarket({
          club: clubForBackfill,
          season: state.season,
          round: state.currentRound,
          worldSeed: state.worldSeed ?? 2026,
          refreshCount: state.staffMarket.refreshCount ?? 0,
          excludeNames,
        });
        const additions = generated.employees.filter((c) => missingNewRoles.includes(c.role));
        if (additions.length > 0) {
          nextEmployees = [...state.staffMarket.employees, ...additions];
          employeesBackfilled = true;
        }
      }
    }

    if (!coachChanged && !anyCandidateChanged && !employeesBackfilled && !opponentCoaches.changed) {
      return state;
    }
    return {
      ...state,
      clubs: opponentCoaches.changed ? opponentCoaches.clubs : state.clubs,
      owner: coachChanged ? { ...state.owner, coach: normalizedCoach } : state.owner,
      staffMarket:
        anyCandidateChanged || employeesBackfilled
          ? {
              ...state.staffMarket,
              coaches: normalizedCoaches,
              employees: nextEmployees,
            }
          : state.staffMarket,
    };
  }

  const club = opponentCoaches.clubs[state.userClubId];
  if (!club) {
    if (!coachChanged && !opponentCoaches.changed) return state;
    return {
      ...state,
      clubs: opponentCoaches.changed ? opponentCoaches.clubs : state.clubs,
      owner: coachChanged ? { ...state.owner, coach: normalizedCoach } : state.owner,
    };
  }

  const excludeNames = [
    state.owner.name,
    normalizedCoach?.name,
    ...(state.owner.staff || []).map((s) => s.name),
    state.clubPresident?.identity?.name,
  ].filter((n): n is string => Boolean(n));

  const staffMarket = generateStaffMarket({
    club,
    season: state.season,
    round: state.currentRound,
    worldSeed: state.worldSeed ?? 2026,
    refreshCount: (state.staffMarket?.refreshCount ?? 0) + 1,
    excludeNames,
  });

  return {
    ...state,
    clubs: opponentCoaches.changed ? opponentCoaches.clubs : state.clubs,
    owner: coachChanged ? { ...state.owner, coach: normalizedCoach } : state.owner,
    staffMarket,
  };
}

/**
 * Generates a fresh batch of available coaches & staff candidates in the market.
 */
export function refreshStaffMarket(state: GameState): GameState {
  const club = state.clubs[state.userClubId];
  if (!club) return state;

  const excludeNames = [
    state.owner.name,
    state.owner.coach?.name,
    ...(state.owner.staff || []).map((s) => s.name),
    state.clubPresident?.identity?.name,
  ].filter((n): n is string => Boolean(n));

  const nextRefreshCount = (state.staffMarket?.refreshCount ?? 0) + 1;
  const staffMarket = generateStaffMarket({
    club,
    season: state.season,
    round: state.currentRound,
    worldSeed: state.worldSeed ?? 2026,
    refreshCount: nextRefreshCount,
    excludeNames,
  });

  return {
    ...state,
    staffMarket,
  };
}

/**
 * Dismisses a current executive/technical staff member, leaving the position vacant
 * so the CEO can hire a replacement from the market (or operate with reduced payroll).
 */
export function dismissClubStaffMember(
  state: GameState,
  staffId: string,
): { ok: true; nextState: GameState; message: string; severanceFee: number } | { ok: false; message: string } {
  const target = (state.owner.staff || []).find((e) => e.id === staffId);
  if (!target) {
    return { ok: false, message: 'Profissional não encontrado no quadro atual do clube.' };
  }

  const club = state.clubs[state.userClubId];
  const severanceFee = getStaffSeveranceFee(target.weeklyWage);

  const nextStaff = state.owner.staff.filter((e) => e.id !== staffId);
  const vacantRoles = Array.from(
    new Set([...(state.owner.vacantStaffRoles || []), target.role]),
  );

  const isDirector = target.role === 'Diretor de Futebol' || target.id === 'staff_director';
  const nextSportingDirector = isDirector
    ? {
        name: 'Cargo Vago',
        rating: 60,
        specialty: 'Diretoria interina (aguardando contratação)',
        weeklyWage: 0,
      }
    : state.owner.sportingDirector;

  const nextTown = isDirector
    ? {
        ...state.town,
        npcs: state.town.npcs.map((npc) =>
          npc.id === 'npc_director' ? { ...npc, name: 'Cargo Vago (Futebol)' } : npc,
        ),
      }
    : state.town;

  const nextConversations = { ...(state.conversations || {}) };
  delete nextConversations[target.id];

  const newsArticle = {
    id: `news_dismiss_staff_${target.id}_${state.season}_${state.currentRound}_${Date.now()}`,
    season: state.season,
    round: state.currentRound,
    dayLabel: `T${state.season} · Sem. ${state.currentRound}`,
    category: 'diretoria' as const,
    outlet: 'Portal Mercado FC' as const,
    headline: `${club.shortName} anuncia saída de ${target.name} (${target.role})`,
    summary: `CEO ${state.owner.name} optou pela rescisão de ${target.name}. Clube busca novo nome no mercado para a pasta.`,
    body: `A diretoria do ${club.name}, liderada por ${state.owner.name}, oficializou o desligamento de ${target.name} do cargo de ${target.role}. A rescisão contratual custou ${formatMoney(severanceFee, false)} aos cofres do clube, que agora avalia candidatos no mercado executivo.`,
    tone: 'neutro' as const,
    read: false,
  };

  const nextFinances =
    severanceFee > 0
      ? [
          {
            id: `fin_dismiss_staff_${target.id}_${Date.now()}`,
            round: state.currentRound,
            season: state.season,
            category: 'Salários' as const,
            description: `Rescisão contratual: ${target.name} (${target.role})`,
            amount: -severanceFee,
          },
          ...state.finances,
        ]
      : state.finances;

  const dismissedState: GameState = {
    ...state,
    owner: {
      ...state.owner,
      staff: nextStaff,
      sportingDirector: nextSportingDirector,
      vacantStaffRoles: vacantRoles,
    },
    town: nextTown,
    clubs: {
      ...state.clubs,
      [club.id]: {
        ...club,
        balance: club.balance - severanceFee,
      },
    },
    finances: nextFinances,
    conversations: nextConversations,
    newsFeed: prependNewsArticles(state.newsFeed, [newsArticle]),
  };

  const withDecision = recordDirectCEODecision(dismissedState, {
    category: 'institutional_recommendations',
    summary: `Dispensa de staff: ${target.name} (${target.role}) desligado (rescisão ${formatMoney(severanceFee, false)}).`,
  });

  return {
    ok: true,
    nextState: ensureStaffMarketState(migrateGovernanceState(withDecision)),
    severanceFee,
    message: `${target.name} (${target.role}) dispensado. Rescisão: ${formatMoney(severanceFee, false)}.`,
  };
}

/**
 * Hires a new executive/technical staff member from the market into their canonical role.
 * Automatically handles replacing an existing occupant (paying severance) or filling a vacant slot.
 */
export function hireClubStaffMember(
  state: GameState,
  candidate: StaffCandidate,
): { ok: true; nextState: GameState; message: string; totalCost: number } | { ok: false; message: string } {
  const club = state.clubs[state.userClubId];
  const canonicalId = STAFF_ROLE_CANONICAL_ID[candidate.role];
  const existingOccupant = (state.owner.staff || []).find(
    (e) => e.id === canonicalId || e.role === candidate.role,
  );

  const severanceFee = existingOccupant ? getStaffSeveranceFee(existingOccupant.weeklyWage) : 0;
  const totalCost = candidate.signingFee + severanceFee;

  if (totalCost > 0 && club.balance < totalCost) {
    return {
      ok: false,
      message: `Saldo insuficiente no caixa (${formatMoney(club.balance)}) para contratar ${candidate.name} (custo total ${formatMoney(totalCost, false)}).`,
    };
  }

  const newEmployee: ClubEmployee = {
    id: canonicalId,
    name: candidate.name,
    role: candidate.role,
    rating: candidate.rating,
    trust: 78,
    weeklyWage: candidate.weeklyWage,
    specialty: candidate.specialty,
  };

  const remainingStaff = (state.owner.staff || []).filter(
    (e) => e.id !== canonicalId && e.role !== candidate.role,
  );
  const nextStaff =
    candidate.role === 'Diretor de Futebol'
      ? [newEmployee, ...remainingStaff]
      : [...remainingStaff, newEmployee];

  const nextVacantRoles = (state.owner.vacantStaffRoles || []).filter(
    (r) => r !== candidate.role,
  );

  const isDirector = candidate.role === 'Diretor de Futebol';
  const nextSportingDirector = isDirector
    ? {
        name: newEmployee.name,
        rating: newEmployee.rating,
        specialty: newEmployee.specialty,
        weeklyWage: newEmployee.weeklyWage,
      }
    : state.owner.sportingDirector;

  const nextTown = isDirector
    ? {
        ...state.town,
        npcs: state.town.npcs.map((npc) =>
          npc.id === 'npc_director' ? { ...npc, name: newEmployee.name } : npc,
        ),
      }
    : state.town;

  const nextConversations = {
    ...(state.conversations || {}),
    [canonicalId]: {
      contactId: canonicalId,
      category: 'staff' as const,
      lastTalkedRound: 0,
      lastTalkedSeason: 0,
      messages: [
        {
          id: `msg_hire_staff_${canonicalId}_${Date.now()}`,
          round: state.currentRound,
          season: state.season,
          sender: 'contact' as const,
          senderName: newEmployee.name,
          text: `CEO ${state.owner.name}, é uma satisfação assumir como ${newEmployee.role} do ${club.name}. Meu foco inicial será aplicar minha experiência em ${newEmployee.specialty.toLowerCase()}. Estou à disposição.`,
        },
      ],
    },
  };

  const nextFinances = [...state.finances];
  if (severanceFee > 0 && existingOccupant) {
    nextFinances.unshift({
      id: `fin_dismiss_replace_${existingOccupant.id}_${Date.now()}`,
      round: state.currentRound,
      season: state.season,
      category: 'Salários',
      description: `Rescisão na troca de ${existingOccupant.role}: ${existingOccupant.name}`,
      amount: -severanceFee,
    });
  }
  if (candidate.signingFee > 0) {
    nextFinances.unshift({
      id: `fin_hire_staff_${canonicalId}_${Date.now()}`,
      round: state.currentRound,
      season: state.season,
      category: 'Luvas & Comissões',
      description: `Luvas de contratação: ${newEmployee.name} (${newEmployee.role})`,
      amount: -candidate.signingFee,
    });
  }

  const newsArticle = {
    id: `news_hire_staff_${canonicalId}_${state.season}_${state.currentRound}_${Date.now()}`,
    season: state.season,
    round: state.currentRound,
    dayLabel: `T${state.season} · Sem. ${state.currentRound}`,
    category: 'diretoria' as const,
    outlet: 'Portal Mercado FC' as const,
    headline: `${club.shortName} contrata ${newEmployee.name} para ${newEmployee.role}`,
    summary: `CEO ${state.owner.name} reforça a estrutura executiva do clube com especialista em ${newEmployee.specialty.toLowerCase()}.`,
    body: `O ${club.name} oficializou a chegada de ${newEmployee.name} como novo(a) ${newEmployee.role} (nível ${newEmployee.rating}, salário ${formatMoney(newEmployee.weeklyWage, false)}/sem).${existingOccupant ? ` O profissional substitui ${existingOccupant.name} no cargo.` : ''}`,
    tone: 'positivo' as const,
    read: false,
  };

  const nextMarket: StaffMarketState | undefined = state.staffMarket
    ? {
        ...state.staffMarket,
        employees: state.staffMarket.employees.filter((e) => e.id !== candidate.id),
      }
    : undefined;

  const hiredState: GameState = {
    ...state,
    owner: {
      ...state.owner,
      staff: nextStaff,
      sportingDirector: nextSportingDirector,
      vacantStaffRoles: nextVacantRoles,
    },
    town: nextTown,
    clubs: {
      ...state.clubs,
      [club.id]: {
        ...club,
        balance: club.balance - totalCost,
      },
    },
    finances: nextFinances,
    conversations: nextConversations,
    newsFeed: prependNewsArticles(state.newsFeed, [newsArticle]),
    staffMarket: nextMarket,
  };

  const withDecision = recordDirectCEODecision(hiredState, {
    category: 'institutional_recommendations',
    summary: `Novo staff contratado: ${newEmployee.name} (${newEmployee.role}, Nv. ${newEmployee.rating}).`,
  });

  return {
    ok: true,
    nextState: ensureStaffMarketState(migrateGovernanceState(withDecision)),
    totalCost,
    message: `${newEmployee.name} contratado(a) como ${newEmployee.role}!`,
  };
}

/**
 * Dismisses the current Head Coach and places an Interim Coach in charge until a replacement is hired.
 */
export function dismissClubCoach(
  state: GameState,
  options?: { requesterMemberId?: string },
): { ok: true; nextState: GameState; message: string; severanceFee: number } | { ok: false; message: string } {
  const currentCoach = state.owner.coach;
  if (currentCoach.isInterim) {
    return {
      ok: false,
      message: 'O clube já está sob comando da Comissão Interina. Contrate um novo treinador abaixo.',
    };
  }

  const club = state.clubs[state.userClubId];
  const authRequest = {
    actionCategory: 'coach_hiring_firing' as const,
    requesterMemberId: options?.requesterMemberId || ORG_MEMBER_IDS.ceo,
    description: `Demissão do treinador principal: ${currentCoach.name}`,
    source: 'domain' as const,
  };
  const auth = authorizeExecutiveAction(state, authRequest);
  const auditedState = recordAuthorizationEvent(state, authRequest, auth);
  if (!auth.allowed) {
    return { ok: false, message: auth.message };
  }

  const severanceFee = getCoachSeveranceFee(currentCoach);
  const interim = createInterimCoach(club.tactics.formation);

  const nextFinances =
    severanceFee > 0
      ? [
          {
            id: `fin_dismiss_coach_${Date.now()}`,
            round: auditedState.currentRound,
            season: auditedState.season,
            category: 'Salários' as const,
            description: `Rescisão contratual do treinador ${currentCoach.name}`,
            amount: -severanceFee,
          },
          ...auditedState.finances,
        ]
      : auditedState.finances;

  const newsArticle = {
    id: `news_dismiss_coach_${auditedState.season}_${auditedState.currentRound}_${Date.now()}`,
    season: auditedState.season,
    round: auditedState.currentRound,
    dayLabel: `T${auditedState.season} · Sem. ${auditedState.currentRound}`,
    category: 'diretoria' as const,
    outlet: 'Gazeta do Gramado' as const,
    headline: `${club.shortName} demite ${currentCoach.name} e busca novo técnico`,
    summary: `Comissão interina assume temporariamente o comando enquanto CEO ${auditedState.owner.name} negocia no mercado.`,
    body: `O ${club.name} anunciou oficialmente a saída do técnico ${currentCoach.name}. A rescisão custou ${formatMoney(severanceFee, false)}. Enquanto a diretoria define o substituto no mercado, a Comissão Interina conduz os treinamentos.`,
    tone: 'neutro' as const,
    read: false,
  };

  const dismissedState: GameState = {
    ...auditedState,
    owner: {
      ...auditedState.owner,
      coach: interim,
    },
    clubs: {
      ...auditedState.clubs,
      [club.id]: {
        ...club,
        balance: club.balance - severanceFee,
      },
    },
    finances: nextFinances,
    conversations: {
      ...(auditedState.conversations || {}),
      head_coach: {
        contactId: 'head_coach',
        category: 'coach',
        lastTalkedRound: 0,
        lastTalkedSeason: 0,
        messages: [
          {
            id: `msg_interim_coach_${Date.now()}`,
            round: auditedState.currentRound,
            season: auditedState.season,
            sender: 'contact',
            senderName: interim.name,
            text: `CEO ${auditedState.owner.name}, assumimos interinamente o comando do ${club.name} após a saída de ${currentCoach.name}. Vamos manter o grupo focado enquanto você define o novo treinador principal.`,
          },
        ],
      },
    },
    newsFeed: prependNewsArticles(auditedState.newsFeed, [newsArticle]),
  };

  const withDecision = recordDirectCEODecision(dismissedState, {
    category: 'coach_hiring_firing',
    summary: `Treinador ${currentCoach.name} dispensado (rescisão ${formatMoney(severanceFee, false)}). Comissão Interina no comando.`,
  });

  return {
    ok: true,
    nextState: ensureStaffMarketState(migrateGovernanceState(withDecision)),
    severanceFee,
    message: `${currentCoach.name} dispensado (rescisão ${formatMoney(severanceFee, false)}). Comissão Interina no comando.`,
  };
}

/**
 * Dismisses a hired scout from the club's scouting team and cancels any active mission assigned to them.
 */
export function dismissClubScout(
  state: GameState,
  scoutId: string,
): { ok: true; nextState: GameState; message: string } | { ok: false; message: string } {
  const scout = state.scouts.find((s) => s.id === scoutId && s.hired);
  if (!scout) {
    return { ok: false, message: 'Olheiro não encontrado na equipe contratada.' };
  }

  const severanceFee = Math.round((scout.weeklyWage * 2) / 500) * 500;
  const club = state.clubs[state.userClubId];

  const nextScouts = state.scouts.map((s) =>
    s.id === scoutId
      ? { ...s, hired: false, assignedRegion: null, missionProgress: 0 }
      : s,
  );
  const nextMissions = (state.scouts && state.scoutingMissions
    ? state.scoutingMissions.map((m) =>
        m.scoutId === scoutId && m.status === 'ativa'
          ? { ...m, status: 'cancelada' as const }
          : m,
      )
    : state.scoutingMissions);

  const nextState: GameState = {
    ...state,
    scouts: nextScouts,
    scoutingMissions: nextMissions,
    clubs: {
      ...state.clubs,
      [club.id]: {
        ...club,
        balance: club.balance - severanceFee,
      },
    },
    finances: [
      {
        id: `fin_dismiss_scout_${scoutId}_${Date.now()}`,
        round: state.currentRound,
        season: state.season,
        category: 'Olheiros' as const,
        description: `Desligamento do olheiro ${scout.name}`,
        amount: -severanceFee,
      },
      ...state.finances,
    ],
  };

  return {
    ok: true,
    nextState,
    message: `Olheiro ${scout.name} dispensado (rescisão ${formatMoney(severanceFee, false)}).`,
  };
}
