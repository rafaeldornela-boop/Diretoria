import {
  AttributeRange,
  ObservedCharacteristicEstimate,
  Player,
  PlayingProfile,
  Position,
  ScoutingCharacteristicCategory,
  ScoutingMissionCriteria,
} from '../types/game';
import { AttributeKey, clamp } from './playerIdentityEngine';

export interface ScoutingCharacteristicSpec {
  id: string;
  label: string;
  category: ScoutingCharacteristicCategory;
  description: string;
  /** Weights over REAL PlayerAttributes keys (must sum to 1.0) */
  attributeWeights: Partial<Record<AttributeKey, number>>;
  /** Real PlayingProfile affinities that give a realistic contextual alignment bonus */
  profileAffinities?: PlayingProfile[];
}

export const POSITION_LABELS_PT: Record<Position, string> = {
  GOL: 'Goleiro (GOL)',
  ZAG: 'Zagueiro (ZAG)',
  LD: 'Lateral Direito (LD)',
  LE: 'Lateral Esquerdo (LE)',
  VOL: 'Volante (VOL)',
  MC: 'Meio-Campista (MC)',
  MEI: 'Meia Ofensivo (MEI)',
  PD: 'Ponta Direita (PD)',
  PE: 'Ponta Esquerda (PE)',
  ATA: 'Atacante (ATA)',
};

export const ALL_SCOUTING_POSITIONS: Position[] = [
  'GOL',
  'ZAG',
  'LD',
  'LE',
  'VOL',
  'MC',
  'MEI',
  'PD',
  'PE',
  'ATA',
];

/**
 * Shared contextual characteristics for fullbacks (LD and LE must share compatible characteristics).
 */
const FULLBACK_CHARACTERISTICS: ScoutingCharacteristicSpec[] = [
  {
    id: 'velocidade',
    label: 'Velocidade',
    category: 'fisica',
    description: 'Explosão para atacar o corredor e acompanhar pontas adversários.',
    attributeWeights: { pace: 0.85, stamina: 0.15 },
    profileAffinities: ['Lateral Ofensivo'],
  },
  {
    id: 'resistencia',
    label: 'Resistência',
    category: 'fisica',
    description: 'Fôlego para sustentar idas e vindas durante os 90 minutos.',
    attributeWeights: { stamina: 0.85, strength: 0.15 },
  },
  {
    id: 'recomposicao',
    label: 'Recomposição',
    category: 'fisica',
    description: 'Capacidade de retornar rapidamente para fechar a linha defensiva.',
    attributeWeights: { pace: 0.45, stamina: 0.35, marking: 0.2 },
    profileAffinities: ['Lateral Defensivo'],
  },
  {
    id: 'cruzamento',
    label: 'Cruzamento',
    category: 'tecnica',
    description: 'Precisão nos passes laterais e bolas alçadas na área.',
    attributeWeights: { passing: 0.65, vision: 0.2, dribbling: 0.15 },
    profileAffinities: ['Lateral Ofensivo'],
  },
  {
    id: 'apoio_ofensivo',
    label: 'Apoio ofensivo',
    category: 'tecnica',
    description: 'Profundidade, condução pelo corredor e participação no último terço.',
    attributeWeights: { dribbling: 0.35, passing: 0.35, pace: 0.3 },
    profileAffinities: ['Lateral Ofensivo'],
  },
  {
    id: 'marcacao',
    label: 'Marcação',
    category: 'tecnica',
    description: 'Fechamento de espaço e controle do duelo individual no setor.',
    attributeWeights: { marking: 0.8, tackling: 0.2 },
    profileAffinities: ['Lateral Defensivo'],
  },
  {
    id: 'desarme',
    label: 'Desarme',
    category: 'tecnica',
    description: 'Tempo de bote e recuperação limpa de bola pelos lados.',
    attributeWeights: { tackling: 0.8, marking: 0.2 },
    profileAffinities: ['Lateral Defensivo'],
  },
  {
    id: 'apoio_por_dentro',
    label: 'Apoio por dentro',
    category: 'tecnica',
    description: 'Capacidade de atuar como lateral invertido construindo pelo meio.',
    attributeWeights: { passing: 0.45, vision: 0.35, dribbling: 0.2 },
  },
];

/**
 * Shared contextual characteristics for wingers (PD and PE).
 */
const WINGER_CHARACTERISTICS: ScoutingCharacteristicSpec[] = [
  {
    id: 'velocidade',
    label: 'Velocidade',
    category: 'fisica',
    description: 'Ponta de ruptura em campo aberto e ataques em profundidade.',
    attributeWeights: { pace: 0.85, stamina: 0.15 },
    profileAffinities: ['Ponta Velocista'],
  },
  {
    id: 'aceleracao',
    label: 'Aceleração',
    category: 'fisica',
    description: 'Arranque curto para vencer o marcador nos primeiros metros.',
    attributeWeights: { pace: 0.65, dribbling: 0.35 },
    profileAffinities: ['Ponta Velocista', 'Ponta Driblador'],
  },
  {
    id: 'movimentacao_ofensiva',
    label: 'Movimentação ofensiva',
    category: 'fisica',
    description: 'Diagonais sem bola e leitura para atacar as costas da defesa.',
    attributeWeights: { pace: 0.4, stamina: 0.35, vision: 0.25 },
  },
  {
    id: 'drible',
    label: 'Drible',
    category: 'tecnica',
    description: 'Desequilíbrio no 1 contra 1 e condução sob pressão.',
    attributeWeights: { dribbling: 0.85, pace: 0.15 },
    profileAffinities: ['Ponta Driblador'],
  },
  {
    id: 'cruzamento',
    label: 'Cruzamento',
    category: 'tecnica',
    description: 'Entrega qualificada da ponta para finalizadores na área.',
    attributeWeights: { passing: 0.65, vision: 0.2, dribbling: 0.15 },
  },
  {
    id: 'finalizacao',
    label: 'Finalização',
    category: 'tecnica',
    description: 'Eficiência ao cortar para dentro e concluir jogadas.',
    attributeWeights: { finishing: 0.85, dribbling: 0.15 },
  },
];

export const POSITION_CHARACTERISTICS_CATALOG: Record<Position, ScoutingCharacteristicSpec[]> = {
  GOL: [
    {
      id: 'reflexos',
      label: 'Reflexos',
      category: 'fisica',
      description: 'Reação rápida em finalizações à queima-roupa.',
      attributeWeights: { goalkeeping: 0.8, pace: 0.2 },
    },
    {
      id: 'jogo_aereo_gol',
      label: 'Jogo aéreo',
      category: 'fisica',
      description: 'Imposição física e segurança na disputa pelo alto na área.',
      attributeWeights: { goalkeeping: 0.6, strength: 0.4 },
      profileAffinities: ['Goleiro Clássico'],
    },
    {
      id: 'posicionamento_gol',
      label: 'Posicionamento',
      category: 'tecnica',
      description: 'Leitura de ângulos e colocação sob a meta.',
      attributeWeights: { goalkeeping: 0.75, vision: 0.25 },
      profileAffinities: ['Goleiro Clássico'],
    },
    {
      id: 'saida_do_gol',
      label: 'Saída do gol',
      category: 'tecnica',
      description: 'Coragem e leitura para encurtar espaços fora da pequena área.',
      attributeWeights: { goalkeeping: 0.55, pace: 0.25, vision: 0.2 },
      profileAffinities: ['Goleiro Líbero'],
    },
    {
      id: 'distribuicao',
      label: 'Distribuição',
      category: 'tecnica',
      description: 'Qualidade no passe curto e longo para iniciar a construção.',
      attributeWeights: { passing: 0.55, vision: 0.3, goalkeeping: 0.15 },
      profileAffinities: ['Goleiro Líbero'],
    },
  ],

  ZAG: [
    {
      id: 'jogo_aereo',
      label: 'Jogo aéreo',
      category: 'fisica',
      description: 'Domínio nos duelos pelo alto defensivos e ofensivos.',
      attributeWeights: { strength: 0.65, marking: 0.35 },
      profileAffinities: ['Zagueiro Destruidor'],
    },
    {
      id: 'forca',
      label: 'Força',
      category: 'fisica',
      description: 'Imposição física no corpo a corpo com centroavantes.',
      attributeWeights: { strength: 0.85, tackling: 0.15 },
      profileAffinities: ['Zagueiro Destruidor'],
    },
    {
      id: 'cobertura',
      label: 'Cobertura',
      category: 'fisica',
      description: 'Velocidade e leitura para proteger as costas dos companheiros.',
      attributeWeights: { pace: 0.45, marking: 0.35, stamina: 0.2 },
      profileAffinities: ['Zagueiro de Antecipação'],
    },
    {
      id: 'antecipacao',
      label: 'Antecipação',
      category: 'tecnica',
      description: 'Capacidade de ler a linha de passe e interceptar antes do domínio.',
      attributeWeights: { marking: 0.4, vision: 0.3, pace: 0.3 },
      profileAffinities: ['Zagueiro de Antecipação'],
    },
    {
      id: 'posicionamento',
      label: 'Posicionamento',
      category: 'tecnica',
      description: 'Organização da última linha e senso de espaço defensivo.',
      attributeWeights: { marking: 0.55, vision: 0.25, tackling: 0.2 },
    },
    {
      id: 'marcacao',
      label: 'Marcação',
      category: 'tecnica',
      description: 'Acompanhamento firme de atacantes dentro e fora da área.',
      attributeWeights: { marking: 0.8, tackling: 0.2 },
    },
    {
      id: 'desarme',
      label: 'Desarme',
      category: 'tecnica',
      description: 'Precisão no combate direto para retomar a posse.',
      attributeWeights: { tackling: 0.8, strength: 0.2 },
      profileAffinities: ['Zagueiro Destruidor'],
    },
    {
      id: 'saida_de_bola',
      label: 'Saída de bola',
      category: 'tecnica',
      description: 'Qualidade no primeiro passe vertical e quebra de pressão.',
      attributeWeights: { passing: 0.6, vision: 0.4 },
      profileAffinities: ['Zagueiro Construtor'],
    },
  ],

  LD: FULLBACK_CHARACTERISTICS,
  LE: FULLBACK_CHARACTERISTICS,

  VOL: [
    {
      id: 'resistencia',
      label: 'Resistência',
      category: 'fisica',
      description: 'Volume físico para cobrir toda a faixa central do campo.',
      attributeWeights: { stamina: 0.8, strength: 0.2 },
      profileAffinities: ['Box-to-Box'],
    },
    {
      id: 'protecao_defensiva',
      label: 'Proteção defensiva',
      category: 'fisica',
      description: 'Presença física e fechamento do funil à frente da zaga.',
      attributeWeights: { marking: 0.4, strength: 0.35, tackling: 0.25 },
      profileAffinities: ['Volante Marcador'],
    },
    {
      id: 'desarme',
      label: 'Desarme',
      category: 'tecnica',
      description: 'Recuperação de posse limpa na zona intermediária.',
      attributeWeights: { tackling: 0.8, marking: 0.2 },
      profileAffinities: ['Volante Marcador'],
    },
    {
      id: 'interceptacao',
      label: 'Interceptação',
      category: 'tecnica',
      description: 'Leitura de linhas de passe para cortar ataques adversários.',
      attributeWeights: { marking: 0.45, vision: 0.3, tackling: 0.25 },
    },
    {
      id: 'visao',
      label: 'Visão',
      category: 'tecnica',
      description: 'Leitura panorâmica para inverter jogo e encontrar espaços.',
      attributeWeights: { vision: 0.8, passing: 0.2 },
      profileAffinities: ['Volante Construtor'],
    },
    {
      id: 'passe',
      label: 'Passe',
      category: 'tecnica',
      description: 'Segurança na circulação de bola sob pressão.',
      attributeWeights: { passing: 0.85, vision: 0.15 },
      profileAffinities: ['Volante Construtor'],
    },
    {
      id: 'construcao',
      label: 'Construção',
      category: 'tecnica',
      description: 'Organização desde a base da jogada com progressão limpa.',
      attributeWeights: { passing: 0.5, vision: 0.35, dribbling: 0.15 },
      profileAffinities: ['Volante Construtor'],
    },
  ],

  MC: [
    {
      id: 'resistencia',
      label: 'Resistência',
      category: 'fisica',
      description: 'Intensidade contínua nas duas fases do jogo.',
      attributeWeights: { stamina: 0.85, strength: 0.15 },
      profileAffinities: ['Box-to-Box'],
    },
    {
      id: 'movimentacao',
      label: 'Movimentação',
      category: 'fisica',
      description: 'Chegada dinâmica entre áreas para dar linha de passe e infiltrar.',
      attributeWeights: { stamina: 0.45, pace: 0.3, vision: 0.25 },
      profileAffinities: ['Box-to-Box'],
    },
    {
      id: 'visao',
      label: 'Visão',
      category: 'tecnica',
      description: 'Capacidade de enxergar passes verticais e mudar o ritmo.',
      attributeWeights: { vision: 0.8, passing: 0.2 },
      profileAffinities: ['Armador'],
    },
    {
      id: 'passe',
      label: 'Passe',
      category: 'tecnica',
      description: 'Qualidade na distribuição curta e média pelo centro.',
      attributeWeights: { passing: 0.85, vision: 0.15 },
      profileAffinities: ['Volante Construtor', 'Armador'],
    },
    {
      id: 'criatividade',
      label: 'Criatividade',
      category: 'tecnica',
      description: 'Recursos técnicos para quebrar blocos fechados.',
      attributeWeights: { vision: 0.55, dribbling: 0.3, passing: 0.15 },
      profileAffinities: ['Armador'],
    },
    {
      id: 'controle_de_bola',
      label: 'Controle de bola',
      category: 'tecnica',
      description: 'Domínio orientado e proteção de posse em espaços curtos.',
      attributeWeights: { dribbling: 0.7, passing: 0.3 },
    },
    {
      id: 'finalizacao',
      label: 'Finalização',
      category: 'tecnica',
      description: 'Ameaça chegando de trás ou em chutes de média distância.',
      attributeWeights: { finishing: 0.85, vision: 0.15 },
    },
  ],

  MEI: [
    {
      id: 'movimentacao',
      label: 'Movimentação',
      category: 'fisica',
      description: 'Deslocamento entrelinhas para receber livre às costas dos volantes.',
      attributeWeights: { pace: 0.4, stamina: 0.35, vision: 0.25 },
    },
    {
      id: 'resistencia',
      label: 'Resistência',
      category: 'fisica',
      description: 'Capacidade de sustentar pressão alta e produção constante.',
      attributeWeights: { stamina: 0.8, pace: 0.2 },
      profileAffinities: ['Box-to-Box'],
    },
    {
      id: 'visao',
      label: 'Visão',
      category: 'tecnica',
      description: 'Enfiadas decisivas e leitura superior no último terço.',
      attributeWeights: { vision: 0.8, passing: 0.2 },
      profileAffinities: ['Armador'],
    },
    {
      id: 'passe',
      label: 'Passe',
      category: 'tecnica',
      description: 'Último passe preciso e conexões rápidas no ataque.',
      attributeWeights: { passing: 0.8, vision: 0.2 },
      profileAffinities: ['Armador'],
    },
    {
      id: 'criatividade',
      label: 'Criatividade',
      category: 'tecnica',
      description: 'Improviso e capacidade de criar chances onde não há espaço.',
      attributeWeights: { vision: 0.55, dribbling: 0.3, passing: 0.15 },
      profileAffinities: ['Armador'],
    },
    {
      id: 'controle_de_bola',
      label: 'Controle de bola',
      category: 'tecnica',
      description: 'Recepção limpa sob marcação cerrada no corredor central.',
      attributeWeights: { dribbling: 0.7, passing: 0.3 },
    },
    {
      id: 'finalizacao',
      label: 'Finalização',
      category: 'tecnica',
      description: 'Conclusão eficiente ao pisar na área ou finalizar da entrada.',
      attributeWeights: { finishing: 0.85, vision: 0.15 },
    },
  ],

  PD: WINGER_CHARACTERISTICS,
  PE: WINGER_CHARACTERISTICS,

  ATA: [
    {
      id: 'jogo_aereo',
      label: 'Jogo aéreo',
      category: 'fisica',
      description: 'Força e presença na área para disputar cruzamentos e bolas longas.',
      attributeWeights: { strength: 0.65, finishing: 0.35 },
      profileAffinities: ['Centroavante de Referência'],
    },
    {
      id: 'forca',
      label: 'Força',
      category: 'fisica',
      description: 'Capacidade de fazer pivô e sustentar duelos com zagueiros.',
      attributeWeights: { strength: 0.85, stamina: 0.15 },
      profileAffinities: ['Centroavante de Referência'],
    },
    {
      id: 'velocidade',
      label: 'Velocidade',
      category: 'fisica',
      description: 'Ataque ao espaço vazio e ruptura nas costas da zaga.',
      attributeWeights: { pace: 0.85, stamina: 0.15 },
      profileAffinities: ['Atacante Móvel'],
    },
    {
      id: 'movimentacao',
      label: 'Movimentação',
      category: 'fisica',
      description: 'Mobilidade constante para abrir espaços e associar com meias.',
      attributeWeights: { pace: 0.4, dribbling: 0.35, stamina: 0.25 },
      profileAffinities: ['Atacante Móvel'],
    },
    {
      id: 'finalizacao',
      label: 'Finalização',
      category: 'tecnica',
      description: 'Frieza e precisão para converter chances em gol.',
      attributeWeights: { finishing: 0.9, vision: 0.1 },
      profileAffinities: ['Finalizador'],
    },
    {
      id: 'posicionamento_ata',
      label: 'Posicionamento',
      category: 'tecnica',
      description: 'Faro de gol e senso de espaço dentro da grande área.',
      attributeWeights: { finishing: 0.5, vision: 0.35, pace: 0.15 },
      profileAffinities: ['Finalizador'],
    },
  ],
};

export const POSITION_TACTICAL_PROFILES: Record<Position, PlayingProfile[]> = {
  GOL: ['Goleiro Líbero', 'Goleiro Clássico'],
  ZAG: ['Zagueiro Destruidor', 'Zagueiro Construtor', 'Zagueiro de Antecipação'],
  LD: ['Lateral Ofensivo', 'Lateral Defensivo'],
  LE: ['Lateral Ofensivo', 'Lateral Defensivo'],
  VOL: ['Volante Marcador', 'Volante Construtor', 'Box-to-Box'],
  MC: ['Box-to-Box', 'Armador', 'Volante Construtor'],
  MEI: ['Armador', 'Box-to-Box'],
  PD: ['Ponta Driblador', 'Ponta Velocista'],
  PE: ['Ponta Driblador', 'Ponta Velocista'],
  ATA: ['Centroavante de Referência', 'Atacante Móvel', 'Finalizador'],
};

export function getCharacteristicsForPosition(
  position: Position,
  category?: ScoutingCharacteristicCategory,
): ScoutingCharacteristicSpec[] {
  const list = POSITION_CHARACTERISTICS_CATALOG[position] ?? [];
  if (!category) return list;
  return list.filter((c) => c.category === category);
}

export function getCharacteristicSpec(
  position: Position,
  characteristicId: string,
): ScoutingCharacteristicSpec | undefined {
  return (POSITION_CHARACTERISTICS_CATALOG[position] ?? []).find(
    (c) => c.id === characteristicId,
  );
}

export function getTacticalProfilesForPosition(position: Position): PlayingProfile[] {
  return POSITION_TACTICAL_PROFILES[position] ?? [];
}

/**
 * Automatically removes any technical/physical characteristics and tactical profile
 * that are incompatible with the target position.
 * Keeps shared characteristics when switching between compatible positions (e.g. LD <-> LE, PD <-> PE).
 */
export function sanitizeMissionCriteriaForPosition(
  nextPosition: Position,
  criteria: ScoutingMissionCriteria,
): ScoutingMissionCriteria {
  const validTechIds = new Set(
    getCharacteristicsForPosition(nextPosition, 'tecnica').map((c) => c.id),
  );
  const validPhysIds = new Set(
    getCharacteristicsForPosition(nextPosition, 'fisica').map((c) => c.id),
  );
  const validProfiles = new Set(getTacticalProfilesForPosition(nextPosition));

  const minAge = clamp(Math.round(criteria.minAge), 15, 42);
  const maxAge = clamp(Math.round(Math.max(minAge, criteria.maxAge)), minAge, 42);

  return {
    ...criteria,
    position: nextPosition,
    technicalCharacteristics: criteria.technicalCharacteristics.filter((id) => validTechIds.has(id)),
    physicalCharacteristics: criteria.physicalCharacteristics.filter((id) => validPhysIds.has(id)),
    tacticalProfile:
      criteria.tacticalProfile && validProfiles.has(criteria.tacticalProfile)
        ? criteria.tacticalProfile
        : null,
    minAge,
    maxAge,
  };
}

/**
 * Computes a player's TRUE underlying score (0-100) for a contextual characteristic
 * strictly from their real PlayerAttributes and PlayingProfile.
 * Used internally by the scouting matching engine — never rendered directly as truth.
 */
export function evaluatePlayerCharacteristicTrueScore(
  player: Player,
  spec: ScoutingCharacteristicSpec,
): number {
  let weightedSum = 0;
  let totalWeight = 0;
  for (const [attrKey, weight] of Object.entries(spec.attributeWeights) as Array<
    [AttributeKey, number]
  >) {
    if (!weight) continue;
    weightedSum += (player.attributes[attrKey] ?? 50) * weight;
    totalWeight += weight;
  }
  const base = totalWeight > 0 ? weightedSum / totalWeight : 50;
  const profileBonus =
    spec.profileAffinities && spec.profileAffinities.includes(player.playingProfile) ? 4 : 0;
  return clamp(Math.round(base + profileBonus), 10, 99);
}

export function characteristicScoreToBand(
  midScore: number,
): ObservedCharacteristicEstimate['bandLabel'] {
  if (midScore >= 82) return 'Elite';
  if (midScore >= 73) return 'Forte';
  if (midScore >= 63) return 'Bom';
  if (midScore >= 52) return 'Regular';
  return 'Fraco';
}

/**
 * Evaluates a contextual characteristic purely from ESTIMATED attribute ranges (zero raw leakage).
 */
export function evaluateCharacteristicFromEstimatedRanges(
  spec: ScoutingCharacteristicSpec,
  ranges: Partial<Record<AttributeKey, AttributeRange>>,
  observedProfile?: PlayingProfile,
): ObservedCharacteristicEstimate | null {
  let minSum = 0;
  let maxSum = 0;
  let totalWeight = 0;
  for (const [attrKey, weight] of Object.entries(spec.attributeWeights) as Array<
    [AttributeKey, number]
  >) {
    if (!weight) continue;
    const range = ranges[attrKey];
    if (!range) return null; // Undiscovered underlying attribute -> do not fabricate estimate
    minSum += range.min * weight;
    maxSum += range.max * weight;
    totalWeight += weight;
  }
  if (totalWeight <= 0) return null;

  const profileBonus =
    observedProfile && spec.profileAffinities?.includes(observedProfile) ? 3 : 0;
  const min = clamp(Math.round(minSum / totalWeight + profileBonus), 10, 96);
  const max = clamp(Math.round(maxSum / totalWeight + profileBonus), min + 2, 99);
  const mid = (min + max) / 2;

  return {
    id: spec.id,
    label: spec.label,
    category: spec.category,
    min,
    max,
    bandLabel: characteristicScoreToBand(mid),
  };
}

export function buildMissionObjectiveLabel(criteria: ScoutingMissionCriteria): string {
  const catalog = getCharacteristicsForPosition(criteria.position);
  const labelMap = new Map(catalog.map((c) => [c.id, c.label]));
  const selectedLabels = [
    ...criteria.physicalCharacteristics,
    ...criteria.technicalCharacteristics,
  ]
    .map((id) => labelMap.get(id))
    .filter((v): v is string => Boolean(v));

  const posShort = POSITION_LABELS_PT[criteria.position].split(' (')[0];
  const agePart = `${criteria.minAge}–${criteria.maxAge} anos`;
  const profilePart = criteria.tacticalProfile ? ` · ${criteria.tacticalProfile}` : '';
  const charsPart =
    selectedLabels.length > 0
      ? ` · ${selectedLabels.slice(0, 3).join(', ')}${selectedLabels.length > 3 ? ` +${selectedLabels.length - 3}` : ''}`
      : '';
  return `${posShort} (${criteria.position}, ${agePart})${profilePart}${charsPart}`;
}
