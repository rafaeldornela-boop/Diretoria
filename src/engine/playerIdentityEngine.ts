import {
  GameState,
  PersonalityArchetype,
  Player,
  PlayerAmbition,
  PlayerAttributes,
  PlayerPersonality,
  PlayerRole,
  PlayerSpecialTrait,
  PlayingProfile,
  Position,
  PotentialBand,
} from '../types/game';
import { ensurePlayerPhysicalProfile } from './injuryEngine';

export type AttributeKey = keyof PlayerAttributes;

export const ATTRIBUTE_LABELS_PT: Record<AttributeKey, string> = {
  finishing: 'Finalização',
  passing: 'Passe',
  vision: 'Visão de jogo',
  dribbling: 'Drible',
  tackling: 'Desarme',
  marking: 'Marcação',
  pace: 'Velocidade',
  stamina: 'Resistência',
  strength: 'Força física',
  goalkeeping: 'Goleiro',
};

export const ATTRIBUTE_GROUPS: Array<{
  title: string;
  keys: AttributeKey[];
}> = [
  {
    title: 'Técnica & Criação',
    keys: ['finishing', 'passing', 'vision', 'dribbling'],
  },
  {
    title: 'Defesa & Duelo',
    keys: ['tackling', 'marking', 'strength'],
  },
  {
    title: 'Físico & Baliza',
    keys: ['pace', 'stamina', 'goalkeeping'],
  },
];

export const POSITION_FULL_NAME_PT: Record<Position, string> = {
  GOL: 'Goleiro',
  ZAG: 'Zagueiro',
  LD: 'Lateral Direito',
  LE: 'Lateral Esquerdo',
  VOL: 'Volante',
  MC: 'Meio-campista',
  MEI: 'Meia Armador',
  PD: 'Ponta Direita',
  PE: 'Ponta Esquerda',
  ATA: 'Atacante',
};

export const PLAYING_PROFILE_DESCRIPTIONS: Record<PlayingProfile, string> = {
  'Goleiro Líbero':
    'Joga adiantado, participa da saída curta com os pés e antecipa lançamentos nas costas da defesa.',
  'Goleiro Clássico':
    'Prioriza posicionamento sob a trave, segurança na pequena área e defesas de reflexo.',
  'Zagueiro Destruidor':
    'Impõe presença física, busca o combate direto no corpo e protege a área com desarmes firmes.',
  'Zagueiro Construtor':
    'Inicia a construção desde a defesa com passes verticais de qualidade e calma sob pressão.',
  'Zagueiro de Antecipação':
    'Lê as linhas de passe, corta jogadas antes do domínio adversário e fecha espaços rapidamente.',
  'Lateral Ofensivo':
    'Projeta-se constantemente ao ataque para dar amplitude, ultrapassar e criar jogadas pelo corredor.',
  'Lateral Defensivo':
    'Prioriza fechar o lado do campo, proteger o zagueiro e sustentar a linha de marcação.',
  'Volante Marcador':
    'Protege a entrada da área, recupera bolas e cobre os avanços dos meio-campistas.',
  'Volante Construtor':
    'Dita o ritmo desde a primeira fase de construção, alternando passes curtos e inversões.',
  'Box-to-Box':
    'Percorre o campo de área a área, sustentando intensidade física tanto na marcação quanto na chegada ofensiva.',
  Armador:
    'Encontra passes entre linhas, acelera a criação no último terço e comanda o volume criativo.',
  'Ponta Driblador':
    'Encara o marcador no um contra um para quebrar linhas e gerar desequilíbrio pelos lados.',
  'Ponta Velocista':
    'Explora arrancadas em profundidade e transições rápidas atacando o espaço nas costas do lateral.',
  'Centroavante de Referência':
    'Fixa os zagueiros, segura a bola de costas com força física e domina a área para concluir.',
  'Atacante Móvel':
    'Circular entre zagueiros e meias, cai pelos lados e associa com companheiros para abrir brechas.',
  Finalizador:
    'Ataca a zona de conclusão com precisão clínica e faro para definir jogadas dentro da área.',
};

export const SPECIAL_TRAIT_EFFECTS: Record<
  PlayerSpecialTrait,
  { tone: 'positive' | 'mixed' | 'risk'; summary: string }
> = {
  'Líder nato': {
    tone: 'positive',
    summary: 'Eleva estabilidade emocional do setor e responde melhor a cobranças de vestiário.',
  },
  'Profissional exemplar': {
    tone: 'positive',
    summary: 'Treina acima da média, evolui com mais consistência e mantém condicionamento alto.',
  },
  Temperamental: {
    tone: 'risk',
    summary: 'Oscila mais com críticas públicas e comete faltas ou perdas de foco sob tensão.',
  },
  Inconsistente: {
    tone: 'risk',
    summary: 'Alterna grandes atuações com partidas abaixo do esperado sem aviso prévio.',
  },
  Decisivo: {
    tone: 'positive',
    summary: 'Mantém frieza e precisão superior nos minutos finais e placares apertados.',
  },
  'Treme em grandes jogos': {
    tone: 'risk',
    summary: 'Sente a pressão em clássicos, mata-matas e minutos decisivos, errando escolhas simples.',
  },
  'Bom em jogos decisivos': {
    tone: 'positive',
    summary: 'Cresce em partidas eliminatórias, finais e duelos de alta pressão.',
  },
  'Forte mentalmente': {
    tone: 'positive',
    summary: 'Resiste bem à fadiga mental, à pressão adversária e a sequências ruins.',
  },
  Individualista: {
    tone: 'mixed',
    summary: 'Tende a segurar mais a bola e tentar o drible ou o chute mesmo com companheiros livres.',
  },
  Ambicioso: {
    tone: 'mixed',
    summary: 'Busca evolução acelerada e protagonismo, mas cobra projeto esportivo competitivo.',
  },
  'Leal ao clube': {
    tone: 'positive',
    summary: 'Aceita melhor renovações, resiste ao assédio externo e preserva bom clima no elenco.',
  },
  'Propenso a perder a concentração': {
    tone: 'risk',
    summary: 'Pode desligar em momentos cruciais de marcação ou errar passes fáceis quando cansado.',
  },
};

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Convert an internal 0-100 attribute to a 0.0-10.0 number with 1 decimal place.
 */
export function toTenScale(value100: number): number {
  return Math.round(clamp(value100, 0, 100)) / 10;
}

/**
 * Format an internal 0-100 attribute on the 0,0-10,0 Brazilian Portuguese scale.
 */
export function formatTenScale(value100: number): string {
  return toTenScale(value100).toFixed(1).replace('.', ',');
}

export function formatAttributeRange(min100: number, max100: number): string {
  const lo = Math.min(min100, max100);
  const hi = Math.max(min100, max100);
  if (hi - lo <= 2) {
    return formatTenScale((lo + hi) / 2);
  }
  return `${formatTenScale(lo)}–${formatTenScale(hi)}`;
}

/**
 * Deterministic hash in [0, 1) for stable migration & reproducible defaults.
 */
export function hashString01(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

export function createSeededRng(seed: string | number): () => number {
  let s =
    typeof seed === 'number'
      ? (seed >>> 0) || 1
      : Math.floor(hashString01(seed) * 2147483647) || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministically infer the predominant PlayingProfile from position + attributes.
 * Never randomly chosen: always reflects what the athlete actually excels at.
 */
export function inferPlayingProfile(
  position: Position,
  attrs: PlayerAttributes,
): PlayingProfile {
  switch (position) {
    case 'GOL': {
      const ballPlaying = attrs.passing * 0.55 + attrs.vision * 0.45;
      return ballPlaying >= attrs.goalkeeping - 18 && ballPlaying >= 54
        ? 'Goleiro Líbero'
        : 'Goleiro Clássico';
    }
    case 'ZAG': {
      const buildScore = attrs.passing * 0.52 + attrs.vision * 0.34 + attrs.dribbling * 0.14;
      const destroyScore = attrs.strength * 0.46 + attrs.tackling * 0.34 + attrs.marking * 0.2;
      const anticipateScore = attrs.marking * 0.42 + attrs.pace * 0.32 + attrs.vision * 0.26;
      if (buildScore >= destroyScore - 4 && buildScore >= anticipateScore - 3) {
        return 'Zagueiro Construtor';
      }
      if (anticipateScore > destroyScore + 1.5) {
        return 'Zagueiro de Antecipação';
      }
      return 'Zagueiro Destruidor';
    }
    case 'LD':
    case 'LE': {
      const attackScore = attrs.dribbling * 0.34 + attrs.passing * 0.3 + attrs.pace * 0.26 + attrs.vision * 0.1;
      const defendScore = attrs.marking * 0.4 + attrs.tackling * 0.4 + attrs.strength * 0.2;
      return attackScore >= defendScore ? 'Lateral Ofensivo' : 'Lateral Defensivo';
    }
    case 'VOL': {
      const buildScore = attrs.passing * 0.48 + attrs.vision * 0.38 + attrs.dribbling * 0.14;
      const anchorScore = attrs.tackling * 0.42 + attrs.marking * 0.38 + attrs.strength * 0.2;
      const b2bScore = attrs.stamina * 0.4 + attrs.pace * 0.25 + attrs.passing * 0.2 + attrs.tackling * 0.15;
      if (b2bScore >= anchorScore + 3 && b2bScore >= buildScore + 2) {
        return 'Box-to-Box';
      }
      return buildScore >= anchorScore - 1 ? 'Volante Construtor' : 'Volante Marcador';
    }
    case 'MC': {
      const creatorScore = attrs.vision * 0.44 + attrs.passing * 0.4 + attrs.dribbling * 0.16;
      const b2bScore = attrs.stamina * 0.36 + attrs.tackling * 0.24 + attrs.pace * 0.2 + attrs.strength * 0.2;
      const holderScore = attrs.tackling * 0.42 + attrs.marking * 0.38 + attrs.passing * 0.2;
      if (creatorScore >= b2bScore + 3 && creatorScore >= holderScore + 4) {
        return 'Armador';
      }
      if (holderScore >= b2bScore + 4) {
        return 'Volante Construtor';
      }
      return 'Box-to-Box';
    }
    case 'MEI': {
      const creatorScore = attrs.vision * 0.45 + attrs.passing * 0.4 + attrs.dribbling * 0.15;
      const mobileScore = attrs.finishing * 0.38 + attrs.pace * 0.32 + attrs.dribbling * 0.3;
      return mobileScore > creatorScore + 5 ? 'Atacante Móvel' : 'Armador';
    }
    case 'PD':
    case 'PE': {
      const dribblerScore = attrs.dribbling * 0.55 + attrs.vision * 0.25 + attrs.passing * 0.2;
      const speedScore = attrs.pace * 0.58 + attrs.stamina * 0.24 + attrs.finishing * 0.18;
      return speedScore > dribblerScore + 2 ? 'Ponta Velocista' : 'Ponta Driblador';
    }
    case 'ATA': {
      const targetScore = attrs.strength * 0.52 + attrs.finishing * 0.34 + attrs.marking * 0.14;
      const mobileScore = attrs.pace * 0.34 + attrs.dribbling * 0.34 + attrs.vision * 0.18 + attrs.passing * 0.14;
      const finisherScore = attrs.finishing * 0.65 + attrs.vision * 0.18 + attrs.pace * 0.17;
      if (targetScore >= mobileScore + 3 && targetScore >= finisherScore - 2) {
        return 'Centroavante de Referência';
      }
      if (mobileScore >= finisherScore + 2) {
        return 'Atacante Móvel';
      }
      return 'Finalizador';
    }
  }
}

/**
 * Maps a PlayingProfile cleanly onto the tactical PlayerRole used by TacticsView / tacticsEngine.
 */
export function mapProfileToTacticalRole(
  profile: PlayingProfile,
  position: Position,
): PlayerRole {
  switch (profile) {
    case 'Goleiro Líbero':
    case 'Goleiro Clássico':
      return 'Goleiro Líbero';
    case 'Zagueiro Construtor':
      return 'Zagueiro Construtor';
    case 'Zagueiro Destruidor':
    case 'Zagueiro de Antecipação':
      return 'Zagueiro Rebatedor';
    case 'Lateral Ofensivo':
      return 'Lateral Ofensivo';
    case 'Lateral Defensivo':
      return 'Ala Invertido';
    case 'Volante Marcador':
    case 'Volante Construtor':
      return 'Volante Primeiro';
    case 'Box-to-Box':
      return 'Box-to-Box';
    case 'Armador':
      return 'Armador Avançado';
    case 'Ponta Driblador':
      return 'Ponta Invertido';
    case 'Ponta Velocista':
      return 'Extremo Clássico';
    case 'Atacante Móvel':
      return 'Falso 9';
    case 'Centroavante de Referência':
    case 'Finalizador':
      return 'Centroavante Fixo';
    default:
      return position === 'GOL' ? 'Goleiro Líbero' : 'Box-to-Box';
  }
}

/**
 * Compute internal reference level (0-99) directly from weighted attributes for a position.
 * Used internally by economy/AI/simulation so attributes and hidden level stay synced.
 */
export function computeHiddenOverallFromAttributes(
  position: Position,
  a: PlayerAttributes,
): number {
  let raw = 60;
  switch (position) {
    case 'GOL':
      raw =
        a.goalkeeping * 0.68 +
        a.passing * 0.08 +
        a.vision * 0.08 +
        a.strength * 0.08 +
        a.pace * 0.04 +
        a.stamina * 0.04;
      break;
    case 'ZAG':
      raw =
        a.marking * 0.27 +
        a.tackling * 0.27 +
        a.strength * 0.2 +
        a.pace * 0.1 +
        a.passing * 0.09 +
        a.vision * 0.07;
      break;
    case 'LD':
    case 'LE':
      raw =
        a.pace * 0.2 +
        a.stamina * 0.18 +
        a.marking * 0.17 +
        a.tackling * 0.17 +
        a.passing * 0.14 +
        a.dribbling * 0.09 +
        a.strength * 0.05;
      break;
    case 'VOL':
      raw =
        a.tackling * 0.22 +
        a.marking * 0.2 +
        a.passing * 0.19 +
        a.stamina * 0.15 +
        a.vision * 0.12 +
        a.strength * 0.12;
      break;
    case 'MC':
      raw =
        a.passing * 0.24 +
        a.vision * 0.2 +
        a.stamina * 0.16 +
        a.dribbling * 0.14 +
        a.tackling * 0.12 +
        a.marking * 0.08 +
        a.pace * 0.06;
      break;
    case 'MEI':
      raw =
        a.vision * 0.26 +
        a.passing * 0.25 +
        a.dribbling * 0.22 +
        a.finishing * 0.14 +
        a.pace * 0.08 +
        a.stamina * 0.05;
      break;
    case 'PD':
    case 'PE':
      raw =
        a.pace * 0.24 +
        a.dribbling * 0.25 +
        a.finishing * 0.17 +
        a.passing * 0.15 +
        a.vision * 0.11 +
        a.stamina * 0.08;
      break;
    case 'ATA':
      raw =
        a.finishing * 0.34 +
        a.pace * 0.17 +
        a.strength * 0.16 +
        a.dribbling * 0.15 +
        a.vision * 0.1 +
        a.passing * 0.08;
      break;
  }
  return Math.round(clamp(raw, 40, 96));
}

/**
 * Derive realistic secondary positions and 0-100 positional familiarity from attributes.
 */
export function derivePositionalIdentity(
  primary: Position,
  attrs: PlayerAttributes,
  rng: () => number,
): {
  secondaryPositions: Position[];
  positionFamiliarity: Partial<Record<Position, number>>;
} {
  const familiarity: Partial<Record<Position, number>> = {
    [primary]: 100,
  };
  const candidates: Array<{ pos: Position; score: number }> = [];

  const addCand = (pos: Position, score: number) => {
    if (pos !== primary) candidates.push({ pos, score });
  };

  switch (primary) {
    case 'GOL':
      break;
    case 'ZAG':
      if (attrs.passing >= 62 && attrs.tackling >= 60) addCand('VOL', 68 + (attrs.passing - 60) * 0.4);
      if (attrs.pace >= 64) addCand(rng() < 0.5 ? 'LD' : 'LE', 64 + (attrs.pace - 60) * 0.4);
      break;
    case 'LD':
      addCand('LE', 68 + rng() * 14);
      if (attrs.dribbling >= 64 && attrs.pace >= 68) addCand('PD', 66 + (attrs.dribbling - 60) * 0.45);
      if (attrs.marking >= 66 && attrs.strength >= 64) addCand('ZAG', 65 + (attrs.marking - 62) * 0.4);
      if (attrs.passing >= 65) addCand('VOL', 62 + rng() * 10);
      break;
    case 'LE':
      addCand('LD', 68 + rng() * 14);
      if (attrs.dribbling >= 64 && attrs.pace >= 68) addCand('PE', 66 + (attrs.dribbling - 60) * 0.45);
      if (attrs.marking >= 66 && attrs.strength >= 64) addCand('ZAG', 65 + (attrs.marking - 62) * 0.4);
      if (attrs.passing >= 65) addCand('VOL', 62 + rng() * 10);
      break;
    case 'VOL':
      addCand('MC', 74 + (attrs.passing - 58) * 0.35);
      if (attrs.marking >= 65 && attrs.strength >= 64) addCand('ZAG', 68 + (attrs.marking - 60) * 0.35);
      break;
    case 'MC':
      if (attrs.tackling >= 60) addCand('VOL', 72 + (attrs.tackling - 58) * 0.4);
      if (attrs.vision >= 64) addCand('MEI', 72 + (attrs.vision - 60) * 0.4);
      if (attrs.pace >= 68 && attrs.dribbling >= 66) addCand(rng() < 0.5 ? 'PD' : 'PE', 64 + rng() * 10);
      break;
    case 'MEI':
      addCand('MC', 72 + (attrs.passing - 60) * 0.3);
      addCand(rng() < 0.5 ? 'PD' : 'PE', 68 + (attrs.dribbling - 60) * 0.35);
      if (attrs.finishing >= 65) addCand('ATA', 66 + (attrs.finishing - 60) * 0.35);
      break;
    case 'PD':
      addCand('PE', 76 + rng() * 14);
      if (attrs.vision >= 65) addCand('MEI', 68 + (attrs.vision - 60) * 0.35);
      if (attrs.finishing >= 66) addCand('ATA', 67 + (attrs.finishing - 60) * 0.35);
      break;
    case 'PE':
      addCand('PD', 76 + rng() * 14);
      if (attrs.vision >= 65) addCand('MEI', 68 + (attrs.vision - 60) * 0.35);
      if (attrs.finishing >= 66) addCand('ATA', 67 + (attrs.finishing - 60) * 0.35);
      break;
    case 'ATA':
      if (attrs.pace >= 66 && attrs.dribbling >= 64) {
        addCand(rng() < 0.5 ? 'PE' : 'PD', 70 + (attrs.dribbling - 60) * 0.35);
      }
      if (attrs.vision >= 64 && attrs.passing >= 62) {
        addCand('MEI', 66 + (attrs.vision - 60) * 0.35);
      }
      break;
  }

  candidates.sort((a, b) => b.score - a.score);
  const maxSecondaries = primary === 'GOL' ? 0 : rng() < 0.38 ? 2 : rng() < 0.85 ? 1 : 0;
  const secondaryPositions: Position[] = [];

  for (let i = 0; i < Math.min(maxSecondaries, candidates.length); i++) {
    const c = candidates[i];
    secondaryPositions.push(c.pos);
    familiarity[c.pos] = Math.round(clamp(c.score + (rng() - 0.5) * 8, 58, 92));
  }

  return { secondaryPositions, positionFamiliarity: familiarity };
}

type ArchetypeMod = Partial<Record<AttributeKey, number>>;

const POSITION_ARCHETYPES: Record<Position, ArchetypeMod[]> = {
  GOL: [
    { goalkeeping: 5, strength: 4, passing: -10, vision: -8 }, // Goleiro Clássico
    { goalkeeping: 1, passing: 10, vision: 9, pace: 5, strength: -3 }, // Goleiro Líbero
  ],
  ZAG: [
    { tackling: 7, marking: 5, strength: 9, passing: -10, dribbling: -12, vision: -9 }, // Destruidor
    { passing: 11, vision: 9, dribbling: 5, strength: -4, tackling: 1, marking: 2 }, // Construtor
    { marking: 8, pace: 7, vision: 6, tackling: 3, strength: -4, finishing: -8 }, // Antecipação
  ],
  LD: [
    { pace: 8, dribbling: 7, passing: 6, stamina: 6, marking: -6, tackling: -5, strength: -5 }, // Ofensivo
    { marking: 8, tackling: 8, strength: 6, dribbling: -8, finishing: -10, vision: -5 }, // Defensivo
  ],
  LE: [
    { pace: 8, dribbling: 7, passing: 6, stamina: 6, marking: -6, tackling: -5, strength: -5 }, // Ofensivo
    { marking: 8, tackling: 8, strength: 6, dribbling: -8, finishing: -10, vision: -5 }, // Defensivo
  ],
  VOL: [
    { tackling: 9, marking: 8, strength: 7, dribbling: -8, finishing: -10, vision: -4 }, // Marcador
    { passing: 9, vision: 8, dribbling: 4, strength: -4, tackling: 1, marking: 1 }, // Construtor
    { stamina: 9, pace: 6, tackling: 4, passing: 4, strength: 3, finishing: -2 }, // Box-to-Box
  ],
  MC: [
    { stamina: 8, pace: 5, tackling: 5, strength: 4, passing: 3, finishing: -1 }, // Box-to-Box
    { vision: 10, passing: 9, dribbling: 7, tackling: -9, marking: -9, strength: -7 }, // Armador
    { passing: 7, tackling: 6, marking: 6, pace: -5, finishing: -8 }, // Cadenciador/Construtor
  ],
  MEI: [
    { vision: 10, passing: 9, dribbling: 6, finishing: -1, strength: -7, tackling: -10 }, // Armador
    { finishing: 8, pace: 6, dribbling: 7, passing: 2, strength: -4, marking: -10 }, // Atacante Móvel
  ],
  PD: [
    { dribbling: 10, vision: 6, passing: 5, strength: -7, tackling: -9, marking: -9 }, // Driblador
    { pace: 11, stamina: 7, finishing: 4, passing: -4, vision: -5, strength: -4 }, // Velocista
  ],
  PE: [
    { dribbling: 10, vision: 6, passing: 5, strength: -7, tackling: -9, marking: -9 }, // Driblador
    { pace: 11, stamina: 7, finishing: 4, passing: -4, vision: -5, strength: -4 }, // Velocista
  ],
  ATA: [
    { strength: 11, finishing: 8, pace: -6, dribbling: -7, passing: -5 }, // Referência
    { pace: 8, dribbling: 8, vision: 6, passing: 5, strength: -7, finishing: 1 }, // Móvel
    { finishing: 12, vision: 4, pace: 3, passing: -7, tackling: -10, marking: -10 }, // Finalizador
  ],
};

/**
 * Generates realistic, specialized 0-100 attributes (avoiding uniform clones).
 * A Série D stopper can be 7,2 in tackling/strength and 4,4 in passing/dribbling,
 * while an elite European creator can be 8,9 in vision/passing and 4,8 in tackling.
 */
export function generateSpecializedAttributes(
  position: Position,
  targetLevel: number,
  rng: () => number,
): PlayerAttributes {
  const b = clamp(targetLevel, 44, 94);
  const jitter = (spread = 7) => Math.round((rng() - 0.5) * 2 * spread);

  const base: PlayerAttributes = {
    finishing: b - 18,
    passing: b - 10,
    vision: b - 12,
    dribbling: b - 12,
    tackling: b - 18,
    marking: b - 18,
    pace: b - 7,
    stamina: b - 5,
    strength: b - 9,
    goalkeeping: 16 + Math.round(rng() * 14),
  };

  switch (position) {
    case 'GOL':
      base.goalkeeping = b + 3;
      base.passing = b - 18;
      base.vision = b - 20;
      base.dribbling = b - 34;
      base.finishing = b - 42;
      base.tackling = b - 34;
      base.marking = b - 32;
      base.pace = b - 24;
      base.stamina = b - 14;
      base.strength = b - 8;
      break;
    case 'ZAG':
      base.marking = b + 3;
      base.tackling = b + 3;
      base.strength = b + 2;
      base.passing = b - 9;
      base.vision = b - 13;
      base.dribbling = b - 18;
      base.finishing = b - 28;
      base.pace = b - 8;
      base.stamina = b - 6;
      break;
    case 'LD':
    case 'LE':
      base.pace = b + 2;
      base.stamina = b + 3;
      base.marking = b - 1;
      base.tackling = b - 1;
      base.passing = b - 3;
      base.dribbling = b - 4;
      base.vision = b - 8;
      base.finishing = b - 18;
      base.strength = b - 7;
      break;
    case 'VOL':
      base.tackling = b + 3;
      base.marking = b + 2;
      base.stamina = b + 2;
      base.passing = b;
      base.strength = b;
      base.vision = b - 5;
      base.dribbling = b - 8;
      base.finishing = b - 17;
      base.pace = b - 7;
      break;
    case 'MC':
      base.passing = b + 3;
      base.vision = b + 2;
      base.stamina = b + 2;
      base.dribbling = b;
      base.tackling = b - 5;
      base.marking = b - 7;
      base.finishing = b - 9;
      base.pace = b - 5;
      base.strength = b - 6;
      break;
    case 'MEI':
      base.vision = b + 4;
      base.passing = b + 3;
      base.dribbling = b + 3;
      base.finishing = b - 2;
      base.pace = b - 3;
      base.stamina = b - 5;
      base.tackling = b - 22;
      base.marking = b - 24;
      base.strength = b - 14;
      break;
    case 'PD':
    case 'PE':
      base.pace = b + 4;
      base.dribbling = b + 4;
      base.finishing = b - 2;
      base.passing = b - 3;
      base.vision = b - 5;
      base.stamina = b;
      base.tackling = b - 24;
      base.marking = b - 25;
      base.strength = b - 14;
      break;
    case 'ATA':
      base.finishing = b + 5;
      base.pace = b + 1;
      base.dribbling = b;
      base.strength = b;
      base.vision = b - 6;
      base.passing = b - 9;
      base.stamina = b - 5;
      base.tackling = b - 28;
      base.marking = b - 29;
      break;
  }

  // Pick a specialization archetype so players at the same position feel genuinely distinct
  const archetypes = POSITION_ARCHETYPES[position];
  const arch = archetypes[Math.floor(rng() * archetypes.length)];
  const keys = Object.keys(base) as AttributeKey[];
  for (const key of keys) {
    const mod = arch[key] ?? 0;
    const minFloor = key === 'goalkeeping' && position !== 'GOL' ? 10 : 24;
    const maxCap = key === 'goalkeeping' && position !== 'GOL' ? 36 : 97;
    base[key] = clamp(Math.round(base[key] + mod + jitter(5)), minFloor, maxCap);
  }

  return base;
}

/**
 * Generates coherent personality, non-contradictory special traits, and realistic personal ambition.
 */
export function generateCoherentPersonalityAndTraits(params: {
  age: number;
  hiddenLevel: number;
  potential: number;
  position: Position;
  attributes: PlayerAttributes;
  isHomegrown?: boolean;
  leagueTier?: number; // 1 = top tier, 4 = Série D
  rng: () => number;
}): {
  personality: PlayerPersonality;
  specialTraits: PlayerSpecialTrait[];
  ambition: PlayerAmbition;
} {
  const { age, hiddenLevel, potential, position, isHomegrown, leagueTier = 2, rng } = params;

  const professionalism = Math.round(clamp(46 + rng() * 44 + (age >= 26 ? 6 : 0), 25, 96));
  const ambitionScore = Math.round(
    clamp(42 + rng() * 48 + (potential - hiddenLevel) * 0.6 + (age <= 23 ? 8 : -4), 22, 97),
  );
  const temperament = Math.round(clamp(40 + rng() * 52 + (age >= 27 ? 6 : -3), 20, 96));
  const composure = Math.round(clamp(42 + rng() * 48 + (age >= 25 ? 7 : -4), 22, 96));
  const loyalty = Math.round(
    clamp(38 + rng() * 50 + (isHomegrown ? 16 : 0) + (age >= 29 ? 8 : 0), 18, 97),
  );
  const consistency = Math.round(clamp(40 + rng() * 48 + (professionalism - 55) * 0.3, 22, 96));

  const traits: PlayerSpecialTrait[] = [];
  const pushUnique = (t: PlayerSpecialTrait) => {
    if (!traits.includes(t) && traits.length < 3) traits.push(t);
  };

  // Positive mental / leadership traits
  if (age >= 24 && professionalism >= 74 && composure >= 72 && rng() < 0.42) {
    pushUnique('Líder nato');
  }
  if (professionalism >= 78 && consistency >= 70 && rng() < 0.52) {
    pushUnique('Profissional exemplar');
  }
  if (composure >= 80 && rng() < 0.42) {
    pushUnique(rng() < 0.5 ? 'Decisivo' : 'Bom em jogos decisivos');
  } else if (composure >= 74 && temperament >= 70 && rng() < 0.35) {
    pushUnique('Forte mentalmente');
  }

  // Negative / risky traits (mutually exclusive with conflicting positives)
  if (
    temperament <= 38 &&
    !traits.includes('Profissional exemplar') &&
    !traits.includes('Forte mentalmente') &&
    rng() < 0.62
  ) {
    pushUnique('Temperamental');
  }
  if (
    consistency <= 40 &&
    !traits.includes('Profissional exemplar') &&
    rng() < 0.6
  ) {
    pushUnique('Inconsistente');
  }
  if (
    composure <= 38 &&
    !traits.includes('Decisivo') &&
    !traits.includes('Bom em jogos decisivos') &&
    !traits.includes('Forte mentalmente') &&
    rng() < 0.55
  ) {
    pushUnique('Treme em grandes jogos');
  }
  if (
    consistency <= 44 &&
    composure <= 48 &&
    !traits.includes('Profissional exemplar') &&
    !traits.includes('Forte mentalmente') &&
    traits.length < 2 &&
    rng() < 0.45
  ) {
    pushUnique('Propenso a perder a concentração');
  }

  // Style / career traits
  if (
    (position === 'PD' || position === 'PE' || position === 'ATA' || position === 'MEI') &&
    params.attributes.dribbling >= params.attributes.passing + 4 &&
    traits.length < 3 &&
    rng() < 0.34
  ) {
    pushUnique('Individualista');
  }
  if (loyalty >= 78 && ambitionScore <= 72 && !traits.includes('Temperamental') && rng() < 0.48) {
    pushUnique('Leal ao clube');
  } else if (ambitionScore >= 78 && !traits.includes('Leal ao clube') && rng() < 0.46) {
    pushUnique('Ambicioso');
  }

  // Ensure every player has at least 1 coherent characteristic
  if (traits.length === 0) {
    if (professionalism >= 64) pushUnique('Profissional exemplar');
    else if (loyalty >= 65) pushUnique('Leal ao clube');
    else if (composure >= 64) pushUnique('Forte mentalmente');
    else if (ambitionScore >= 64) pushUnique('Ambicioso');
    else pushUnique('Inconsistente');
  }

  // Determine archetype cleanly from dominant axes
  let archetype: PersonalityArchetype = 'Frio & Equilibrado';
  if (traits.includes('Líder nato')) archetype = 'Líder de Vestiário';
  else if (traits.includes('Temperamental')) archetype = 'Temperamental';
  else if (traits.includes('Profissional exemplar')) archetype = 'Profissional Exemplar';
  else if (traits.includes('Leal ao clube')) archetype = 'Leal ao Clube';
  else if (traits.includes('Ambicioso') || ambitionScore >= 78) archetype = 'Competitivo & Ambicioso';
  else if (traits.includes('Inconsistente') || traits.includes('Propenso a perder a concentração')) {
    archetype = 'Irregular';
  }

  // Coherent personal ambition (never contradictory with loyalty or age)
  let ambition: PlayerAmbition = 'Quer ser titular';
  if (traits.includes('Leal ao clube')) {
    if (age >= 31 || hiddenLevel <= 64) ambition = 'Aceita ser reserva';
    else if (hiddenLevel >= 78 && rng() < 0.45) ambition = 'Busca oportunidades na seleção';
    else ambition = 'Quer ser titular';
  } else if (
    (ambitionScore >= 76 || traits.includes('Ambicioso')) &&
    leagueTier >= 2 &&
    age <= 25 &&
    potential >= hiddenLevel + 6
  ) {
    ambition = 'Quer jogar em um clube maior';
  } else if (hiddenLevel >= 80 && ambitionScore >= 68 && rng() < 0.48) {
    ambition = rng() < 0.52 ? 'Busca oportunidades na seleção' : 'Quer ser a estrela do time';
  } else if (age >= 26 && age <= 31 && ambitionScore >= 62 && rng() < 0.36) {
    ambition = 'Deseja aumentar seu salário';
  } else if ((age >= 32 || (age <= 19 && ambitionScore < 68)) && rng() < 0.55) {
    ambition = 'Aceita ser reserva';
  } else if (hiddenLevel >= 74 && ambitionScore >= 74) {
    ambition = 'Quer ser a estrela do time';
  } else {
    ambition = 'Quer ser titular';
  }

  // Extended behavioral dimensions derived coherently from core axes & traits
  const leadership = Math.round(
    clamp(
      34 +
        rng() * 34 +
        (traits.includes('Líder nato') ? 24 : 0) +
        (age >= 27 ? 10 : age <= 19 ? -10 : 0) +
        (professionalism - 55) * 0.25 +
        (composure - 55) * 0.2,
      18,
      97,
    ),
  );
  const vanity = Math.round(
    clamp(
      30 +
        rng() * 44 +
        (traits.includes('Individualista') ? 16 : 0) +
        (ambitionScore >= 76 ? 10 : 0) +
        (hiddenLevel >= 78 ? 8 : 0) -
        (traits.includes('Profissional exemplar') ? 12 : 0) -
        (loyalty >= 80 ? 8 : 0),
      15,
      95,
    ),
  );
  const resilience = Math.round(
    clamp(
      40 +
        rng() * 36 +
        (traits.includes('Forte mentalmente') ? 18 : 0) +
        (composure - 55) * 0.28 +
        (professionalism - 55) * 0.22 -
        (traits.includes('Treme em grandes jogos') ? 14 : 0),
      20,
      96,
    ),
  );
  const sociability = Math.round(
    clamp(
      42 +
        rng() * 42 +
        (traits.includes('Líder nato') ? 12 : 0) +
        (loyalty >= 72 ? 8 : 0) -
        (traits.includes('Temperamental') ? 12 : 0) -
        (traits.includes('Individualista') ? 8 : 0),
      20,
      96,
    ),
  );
  const discipline = Math.round(
    clamp(
      42 +
        rng() * 34 +
        (professionalism - 55) * 0.42 +
        (temperament - 55) * 0.28 -
        (traits.includes('Temperamental') ? 16 : 0),
      18,
      97,
    ),
  );
  const competitiveness = Math.round(
    clamp(
      44 +
        rng() * 38 +
        (ambitionScore - 55) * 0.38 +
        (traits.includes('Decisivo') || traits.includes('Ambicioso') ? 10 : 0) +
        (age <= 26 ? 5 : -3),
      22,
      98,
    ),
  );

  return {
    personality: {
      archetype,
      professionalism,
      ambition: ambitionScore,
      temperament,
      composure,
      loyalty,
      consistency,
      leadership,
      vanity,
      resilience,
      sociability,
      discipline,
      competitiveness,
    },
    specialTraits: traits,
    ambition,
  };
}

/**
 * Ensures all 10 behavioral personality dimensions exist on a PlayerPersonality record
 * (used for deterministic legacy save hydration without changing existing values).
 */
export function hydrateExtendedPersonalityAxes(
  personality: PlayerPersonality,
  age: number,
  overall: number,
  specialTraits: PlayerSpecialTrait[],
  rng: () => number,
): PlayerPersonality {
  const leadership =
    personality.leadership ??
    Math.round(
      clamp(
        34 +
          rng() * 32 +
          (specialTraits.includes('Líder nato') ? 24 : 0) +
          (age >= 27 ? 10 : age <= 19 ? -10 : 0) +
          (personality.professionalism - 55) * 0.25 +
          (personality.composure - 55) * 0.2,
        18,
        97,
      ),
    );
  const vanity =
    personality.vanity ??
    Math.round(
      clamp(
        30 +
          rng() * 42 +
          (specialTraits.includes('Individualista') ? 16 : 0) +
          (personality.ambition >= 76 ? 10 : 0) +
          (overall >= 78 ? 8 : 0) -
          (specialTraits.includes('Profissional exemplar') ? 12 : 0) -
          (personality.loyalty >= 80 ? 8 : 0),
        15,
        95,
      ),
    );
  const resilience =
    personality.resilience ??
    Math.round(
      clamp(
        40 +
          rng() * 34 +
          (specialTraits.includes('Forte mentalmente') ? 18 : 0) +
          (personality.composure - 55) * 0.28 +
          (personality.professionalism - 55) * 0.22 -
          (specialTraits.includes('Treme em grandes jogos') ? 14 : 0),
        20,
        96,
      ),
    );
  const sociability =
    personality.sociability ??
    Math.round(
      clamp(
        42 +
          rng() * 40 +
          (specialTraits.includes('Líder nato') ? 12 : 0) +
          (personality.loyalty >= 72 ? 8 : 0) -
          (specialTraits.includes('Temperamental') ? 12 : 0) -
          (specialTraits.includes('Individualista') ? 8 : 0),
        20,
        96,
      ),
    );
  const discipline =
    personality.discipline ??
    Math.round(
      clamp(
        42 +
          rng() * 32 +
          (personality.professionalism - 55) * 0.42 +
          (personality.temperament - 55) * 0.28 -
          (specialTraits.includes('Temperamental') ? 16 : 0),
        18,
        97,
      ),
    );
  const competitiveness =
    personality.competitiveness ??
    Math.round(
      clamp(
        44 +
          rng() * 36 +
          (personality.ambition - 55) * 0.38 +
          (specialTraits.includes('Decisivo') || specialTraits.includes('Ambicioso') ? 10 : 0) +
          (age <= 26 ? 5 : -3),
        22,
        98,
      ),
    );

  return {
    ...personality,
    leadership,
    vanity,
    resilience,
    sociability,
    discipline,
    competitiveness,
  };
}

/**
 * Qualitative human-readable summary of a player's personality (without dumping raw numbers).
 */
export function describePlayerPersonalityQualitative(player: Player): {
  headline: string;
  summary: string;
  tendencies: string[];
} {
  const p = player.personality;
  if (!p) {
    return {
      headline: 'Perfil equilibrado',
      summary: 'Comportamento ainda em observação no dia a dia do CT.',
      tendencies: ['Rotina estável'],
    };
  }

  const leadership = p.leadership ?? 55;
  const vanity = p.vanity ?? 45;
  const resilience = p.resilience ?? 60;
  const sociability = p.sociability ?? 60;
  const discipline = p.discipline ?? p.professionalism;
  const competitiveness = p.competitiveness ?? p.ambition;

  const tendencies: string[] = [];
  if (leadership >= 76) tendencies.push('Voz ativa no vestiário');
  if (p.professionalism >= 78 && discipline >= 74) tendencies.push('Treina com alto rigor');
  if (p.loyalty >= 76) tendencies.push('Forte identificação com o clube');
  if (p.ambition >= 78) tendencies.push('Cobrança constante por protagonismo');
  if (p.temperament <= 42) tendencies.push('Reage de forma intensa sob frustração');
  else if (p.temperament >= 76) tendencies.push('Mantém a calma sob pressão');
  if (vanity >= 72) tendencies.push('Valoriza reconhecimento e status');
  if (resilience >= 76) tendencies.push('Recupera-se rápido de fases ruins');
  if (sociability >= 76) tendencies.push('Facilita a integração do grupo');
  else if (sociability <= 40) tendencies.push('Mais reservado no convívio diário');
  if (competitiveness >= 80) tendencies.push('Extremamente competitivo por vaga');

  if (tendencies.length === 0) {
    tendencies.push('Postura profissional no cotidiano', 'Convívio equilibrado com o elenco');
  }

  let summary = 'Mantém postura profissional no cotidiano e responde bem à clareza de objetivos.';
  if (leadership >= 78 && p.professionalism >= 72) {
    summary = 'Referência natural no CT; ajuda a estabilizar o ambiente e orienta atletas mais jovens.';
  } else if (p.temperament <= 42 && vanity >= 66) {
    summary = 'Personalidade forte e orgulhosa; precisa sentir respaldo e respeito nas decisões técnicas.';
  } else if (p.ambition >= 78 && competitiveness >= 74) {
    summary = 'Fome alta de minutos e protagonismo; perde paciência rapidamente quando sente estagnação.';
  } else if (p.loyalty >= 76 && sociability >= 66) {
    summary = 'Muito ligado ao clube e querido pelos colegas; prioriza estabilidade e pertencimento.';
  } else if (p.professionalism >= 78 && resilience >= 72) {
    summary = 'Muito confiável em momentos difíceis; mantém foco nos treinos mesmo quando o time oscila.';
  } else if (discipline <= 45) {
    summary = 'Exige acompanhamento próximo na rotina; tende a oscilar emocionalmente sem cobrança firme.';
  }

  return {
    headline: p.archetype,
    summary,
    tendencies: tendencies.slice(0, 3),
  };
}

/**
 * Qualitative potential band from hidden potential (never leaks exact number).
 */
export function potentialToBand(hiddenPotential: number, age: number): PotentialBand {
  // Players 27+ have mostly realized their ceiling
  const effective = age >= 28 ? hiddenPotential - 3 : hiddenPotential;
  if (effective >= 88) return 'Talento Raro';
  if (effective >= 82) return 'Diferenciado';
  if (effective >= 76) return 'Alto Potencial';
  if (effective >= 70) return 'Promissor';
  if (effective >= 63) return 'Comum';
  return 'Limitado';
}

/**
 * Picks top N signature attribute keys for quick display on cards and tables.
 */
export function getTopAttributeHighlights(
  player: Player,
  count = 2,
): Array<{ key: AttributeKey; label: string; value: number }> {
  const keys = (Object.keys(player.attributes) as AttributeKey[]).filter((k) =>
    player.position === 'GOL' ? true : k !== 'goalkeeping',
  );
  return keys
    .map((key) => ({
      key,
      label: ATTRIBUTE_LABELS_PT[key],
      value: player.attributes[key],
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, count);
}

/**
 * Division-aware probabilistic quality curve for procedural generation.
 * Ensures rare gems exist without creating a factory of 85+ superstars.
 */
export function sampleProceduralPlayerLevel(
  leagueTier: number, // 1 = top flight, 2 = Série B, 3 = Série C, 4 = Série D
  age: number,
  rng: () => number,
): { level: number; potential: number } {
  // Base median by tier
  const tierBase =
    leagueTier === 1 ? 73 : leagueTier === 2 ? 66 : leagueTier === 3 ? 60 : 55;

  // Bell-like roll centered at 0 with realistic tails
  const roll = (rng() + rng() + rng()) / 3 - 0.5; // [-0.5, 0.5]
  let level = Math.round(tierBase + roll * 18);

  // Rare outlier chance (bust or gem)
  const tail = rng();
  if (tail < 0.06) level -= 4;
  else if (tail > 0.965) level += 6;

  // Youth players start lower than peak veterans
  if (age <= 18) level -= Math.round(6 + rng() * 5);
  else if (age <= 20) level -= Math.round(3 + rng() * 4);

  level = clamp(level, 46, 89);

  // Potential is probabilistic and decoupled from guaranteed growth
  let headroom = 0;
  if (age <= 19) {
    const pRoll = rng();
    if (pRoll < 0.14) headroom = Math.round(2 + rng() * 5); // limited prospect
    else if (pRoll < 0.62) headroom = Math.round(7 + rng() * 8); // solid squad player
    else if (pRoll < 0.89) headroom = Math.round(14 + rng() * 8); // strong prospect
    else if (pRoll < 0.985) headroom = Math.round(20 + rng() * 8); // great promise
    else headroom = Math.round(25 + rng() * 9); // generational talent (~1.5%)
  } else if (age <= 23) {
    headroom = Math.round(2 + rng() * 11);
  } else if (age <= 26) {
    headroom = Math.round(rng() * 4);
  }

  const maxCap = leagueTier === 1 ? 94 : leagueTier === 2 ? 90 : leagueTier === 3 ? 87 : 84;
  const potential = clamp(level + headroom, level, maxCap);
  return { level, potential };
}

/**
 * Hydrates any legacy Player record (from older saves or minimal seeds) with
 * coherent four-layer identity fields without mutating existing stats/contracts.
 */
export function ensurePlayerIdentity(
  player: Partial<Player> & Pick<Player, 'id' | 'position' | 'attributes' | 'age' | 'overall' | 'potential'>,
  leagueTier = 2,
): Player {
  const rng = createSeededRng(`${player.id}_${player.position}_${player.age}`);
  const playingProfile =
    player.playingProfile || inferPlayingProfile(player.position, player.attributes);
  const role = player.role || mapProfileToTacticalRole(playingProfile, player.position);

  let secondaryPositions = player.secondaryPositions;
  let positionFamiliarity = player.positionFamiliarity;
  if (!secondaryPositions || !positionFamiliarity || positionFamiliarity[player.position] == null) {
    const derived = derivePositionalIdentity(player.position, player.attributes, rng);
    secondaryPositions = secondaryPositions ?? derived.secondaryPositions;
    positionFamiliarity = positionFamiliarity ?? derived.positionFamiliarity;
    positionFamiliarity[player.position] = 100;
  }

  let personality = player.personality;
  let specialTraits = player.specialTraits;
  let ambition = player.ambition;

  if (!personality || !specialTraits || specialTraits.length === 0 || !ambition) {
    const generated = generateCoherentPersonalityAndTraits({
      age: player.age,
      hiddenLevel: player.overall,
      potential: player.potential,
      position: player.position,
      attributes: player.attributes,
      isHomegrown: player.isHomegrown,
      leagueTier,
      rng,
    });
    personality = personality ?? generated.personality;
    specialTraits = specialTraits && specialTraits.length > 0 ? specialTraits : generated.specialTraits;
    ambition = ambition ?? generated.ambition;
  }

  // Backfill extended behavioral personality dimensions for older saves deterministically
  if (
    personality.leadership == null ||
    personality.vanity == null ||
    personality.resilience == null ||
    personality.sociability == null ||
    personality.discipline == null ||
    personality.competitiveness == null
  ) {
    const extRng = createSeededRng(`${player.id}_ext_pers_${player.age}`);
    personality = hydrateExtendedPersonalityAxes(
      personality,
      player.age,
      player.overall,
      specialTraits,
      extRng,
    );
  }

  return {
    ...(player as Player),
    careerStatus: player.careerStatus ?? 'active',
    squadLevel: player.squadLevel ?? 'senior',
    playingProfile,
    role,
    secondaryPositions,
    positionFamiliarity,
    personality,
    specialTraits,
    ambition,
    physicalProfile: ensurePlayerPhysicalProfile({
      id: player.id,
      age: player.age,
      position: player.position,
      specialTraits,
      physicalProfile: player.physicalProfile,
    }),
    trait: specialTraits[0] || player.trait || 'Profissional exemplar',
  };
}

/**
 * Migrates a loaded GameState from older versions seamlessly.
 */
export function migrateGameStateIdentity(state: GameState): GameState {
  const leagueTierMap: Record<string, number> = {};
  for (const lg of state.leagues || []) {
    leagueTierMap[lg.id] = lg.tier;
  }

  const migratedPlayers: Record<string, Player> = {};
  for (const [id, p] of Object.entries(state.players || {})) {
    const club = p.clubId ? state.clubs?.[p.clubId] : undefined;
    const tier = club ? (leagueTierMap[club.leagueId] ?? 2) : 2;
    migratedPlayers[id] = ensurePlayerIdentity(p, tier);
  }

  return {
    ...state,
    players: migratedPlayers,
    scoutingMissions: Array.isArray(state.scoutingMissions) ? state.scoutingMissions : [],
    observerReports: state.observerReports ?? {},
    observedPlayerIds: state.observedPlayerIds ?? [],
    worldSeed: state.worldSeed ?? 20260712,
    populationSequence: state.populationSequence ?? 1,
  };
}
