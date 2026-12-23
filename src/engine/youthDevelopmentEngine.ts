import { calculateMarketValue } from '../data/worldDatabase';
import {
  ActiveYouthSpecialProgram,
  Club,
  FinancialRecord,
  GameState,
  InjuryFamily,
  Player,
  PlayerAttributes,
  PlayerSpecialTrait,
  PlayingProfile,
  Position,
  YouthCategoryId,
  YouthCategoryState,
  YouthCompetitiveSeasonLog,
  YouthDevelopmentEvent,
  YouthDevelopmentTrend,
  YouthGrowthAsymmetry,
  YouthIndividualDevelopment,
  YouthMaturationCurve,
  YouthOverloadState,
  YouthSeasonDevelopmentEntry,
  YouthSpecialProgramOutcome,
  YouthSpecialProgramRecord,
  YouthSpecialProgramType,
  YouthTrainingIntensity,
  YouthTrainingPlanId,
} from '../types/game';
import {
  ATTRIBUTE_LABELS_PT,
  AttributeKey,
  clamp,
  computeHiddenOverallFromAttributes,
  createSeededRng,
  derivePositionalIdentity,
  formatTenScale,
  inferPlayingProfile,
  mapProfileToTacticalRole,
} from './playerIdentityEngine';
import {
  advancePlayerInjuryRecovery,
  appendInjuryHistory,
  applyClinicalRecoveryBonus,
  buildActiveInjuryFromTraining,
  computeRecurrenceMultiplier,
  countPlayerInjuriesInSeason,
  ensurePlayerPhysicalProfile,
  getActiveInjuryRounds,
  getRecoveryAttributeForFamily,
  hasActiveInjury,
} from './injuryEngine';
import { isYouthAcademyPlayer } from './worldPopulationEngine';
import {
  isPlayerAbsentFromTrainingByLeave,
  isPlayerUnavailableForMatchByLeave,
} from './playerBehaviorEngine';

// ============================================================================
// CONSTANTS & SPECIFICATIONS
// ============================================================================

export interface YouthTrainingPlanSpec {
  id: YouthTrainingPlanId;
  label: string;
  shortLabel: string;
  description: string;
  primaryAttrs: AttributeKey[];
  secondaryAttrs: AttributeKey[];
  tradeoffAttrs: AttributeKey[];
  loadDelta: number; // weekly load impact relative to neutral
  recommendedPositions: Position[];
  incompatiblePositions: Position[];
}

export const YOUTH_TRAINING_PLANS: Record<YouthTrainingPlanId, YouthTrainingPlanSpec> = {
  equilibrado: {
    id: 'equilibrado',
    label: 'Formação Equilibrada',
    shortLabel: 'Equilibrado',
    description: 'Desenvolvimento harmônico dos fundamentos da posição, com menor desgaste físico.',
    primaryAttrs: ['passing', 'stamina'],
    secondaryAttrs: ['vision', 'marking', 'dribbling'],
    tradeoffAttrs: [],
    loadDelta: -2,
    recommendedPositions: ['GOL', 'ZAG', 'LD', 'LE', 'VOL', 'MC', 'MEI', 'PD', 'PE', 'ATA'],
    incompatiblePositions: [],
  },
  desenvolvimento_fisico: {
    id: 'desenvolvimento_fisico',
    label: 'Desenvolvimento Físico',
    shortLabel: 'Físico',
    description: 'Foco em potência, resistência e velocidade competitiva. Eleva a exigência de carga.',
    primaryAttrs: ['pace', 'stamina', 'strength'],
    secondaryAttrs: ['tackling'],
    tradeoffAttrs: ['dribbling', 'vision'],
    loadDelta: 6,
    recommendedPositions: ['ZAG', 'LD', 'LE', 'VOL', 'MC', 'PD', 'PE', 'ATA'],
    incompatiblePositions: [],
  },
  refinamento_tecnico: {
    id: 'refinamento_tecnico',
    label: 'Refinamento Técnico',
    shortLabel: 'Técnico',
    description: 'Aprimoramento de controle curto, drible sob pressão e precisão de passe.',
    primaryAttrs: ['dribbling', 'passing'],
    secondaryAttrs: ['vision', 'finishing'],
    tradeoffAttrs: ['strength', 'tackling'],
    loadDelta: -1,
    recommendedPositions: ['LD', 'LE', 'MC', 'MEI', 'PD', 'PE', 'ATA'],
    incompatiblePositions: ['GOL'],
  },
  evolucao_defensiva: {
    id: 'evolucao_defensiva',
    label: 'Evolução Defensiva',
    shortLabel: 'Defensivo',
    description: 'Tempo de desarme, leitura de cobertura, marcação individual e duelos físicos.',
    primaryAttrs: ['tackling', 'marking'],
    secondaryAttrs: ['strength', 'stamina'],
    tradeoffAttrs: ['finishing', 'dribbling'],
    loadDelta: 2,
    recommendedPositions: ['ZAG', 'LD', 'LE', 'VOL', 'MC'],
    incompatiblePositions: ['GOL', 'ATA'],
  },
  construcao_jogo: {
    id: 'construcao_jogo',
    label: 'Construção de Jogo',
    shortLabel: 'Construção',
    description: 'Saída qualificada, passe vertical entre linhas e visão panorâmica.',
    primaryAttrs: ['passing', 'vision'],
    secondaryAttrs: ['dribbling'],
    tradeoffAttrs: ['strength', 'finishing'],
    loadDelta: 0,
    recommendedPositions: ['GOL', 'ZAG', 'LD', 'LE', 'VOL', 'MC', 'MEI'],
    incompatiblePositions: [],
  },
  finalizacao: {
    id: 'finalizacao',
    label: 'Finalização & Área',
    shortLabel: 'Finalização',
    description: 'Movimentação na área, definição com os dois pés e ataque ao espaço.',
    primaryAttrs: ['finishing'],
    secondaryAttrs: ['dribbling', 'pace'],
    tradeoffAttrs: ['marking', 'tackling'],
    loadDelta: 1,
    recommendedPositions: ['MEI', 'PD', 'PE', 'ATA'],
    incompatiblePositions: ['GOL', 'ZAG'],
  },
  inteligencia_tatica: {
    id: 'inteligencia_tatica',
    label: 'Inteligência Tática',
    shortLabel: 'Tático',
    description: 'Tomada de decisão, disciplina posicional, constância e calma sob pressão.',
    primaryAttrs: ['vision', 'marking', 'passing'],
    secondaryAttrs: ['tackling', 'goalkeeping'],
    tradeoffAttrs: ['pace'],
    loadDelta: -1,
    recommendedPositions: ['GOL', 'ZAG', 'LD', 'LE', 'VOL', 'MC', 'MEI', 'PD', 'PE', 'ATA'],
    incompatiblePositions: [],
  },
  funcao_especifica: {
    id: 'funcao_especifica',
    label: 'Adaptação de Função',
    shortLabel: 'Função',
    description: 'Moldagem gradual do perfil de jogo ou adaptação a uma função/posição-alvo.',
    primaryAttrs: ['passing', 'vision'],
    secondaryAttrs: ['stamina'],
    tradeoffAttrs: [],
    loadDelta: 2,
    recommendedPositions: ['GOL', 'ZAG', 'LD', 'LE', 'VOL', 'MC', 'MEI', 'PD', 'PE', 'ATA'],
    incompatiblePositions: [],
  },
};

export const YOUTH_TRAINING_PLAN_ORDER: YouthTrainingPlanId[] = [
  'equilibrado',
  'desenvolvimento_fisico',
  'refinamento_tecnico',
  'evolucao_defensiva',
  'construcao_jogo',
  'finalizacao',
  'inteligencia_tatica',
  'funcao_especifica',
];

export const INTENSITY_LABELS: Record<
  YouthTrainingIntensity,
  { label: string; description: string; loadDelta: number; gainMult: number }
> = {
  leve: {
    label: 'Leve',
    description: 'Prioriza recuperação física e reduz desgaste, com progressão mais cautelosa.',
    loadDelta: -7,
    gainMult: 0.78,
  },
  padrao: {
    label: 'Padrão',
    description: 'Equilíbrio sustentável entre carga competitiva, aprendizado e recuperação.',
    loadDelta: 1,
    gainMult: 1.0,
  },
  intensa: {
    label: 'Intensa',
    description: 'Busca acelerar a evolução, mas exige boa estrutura e eleva o risco de sobrecarga.',
    loadDelta: 8,
    gainMult: 1.16,
  },
};

export interface YouthSpecialProgramSpec {
  type: YouthSpecialProgramType;
  label: string;
  shortLabel: string;
  description: string;
  durationRounds: number;
  baseCost: number;
  loadImpactPerRound: number;
  targetAttrs: AttributeKey[];
  allowedWhileInjured: boolean;
  riskNote: string;
}

export const YOUTH_SPECIAL_PROGRAMS: Record<YouthSpecialProgramType, YouthSpecialProgramSpec> = {
  especialista_individual: {
    type: 'especialista_individual',
    label: 'Treinamento com Especialista',
    shortLabel: 'Especialista',
    description: 'Sessões individuais alinhadas ao plano atual do atleta com acompanhamento dedicado.',
    durationRounds: 6,
    baseCost: 135_000,
    loadImpactPerRound: 2,
    targetAttrs: [], // dynamically inherits current plan
    allowedWhileInjured: false,
    riskNote: 'Retorno incerto: depende da resposta individual, continuidade e margem real do jovem.',
  },
  preparacao_fisica: {
    type: 'preparacao_fisica',
    label: 'Preparação Física Especializada',
    shortLabel: 'Prep. Física',
    description: 'Programa biomecânico voltado a força, explosão e resistência competitiva.',
    durationRounds: 6,
    baseCost: 120_000,
    loadImpactPerRound: 4,
    targetAttrs: ['pace', 'stamina', 'strength'],
    allowedWhileInjured: false,
    riskNote: 'Adiciona carga semanal. Em jovens sobrecarregados pode gerar desgaste em vez de ganho.',
  },
  aperfeicoamento_tecnico: {
    type: 'aperfeicoamento_tecnico',
    label: 'Aperfeiçoamento Técnico',
    shortLabel: 'Técnico Esp.',
    description: 'Clínica focada em domínio orientado, passe sob pressão, drible e definição.',
    durationRounds: 5,
    baseCost: 115_000,
    loadImpactPerRound: 1,
    targetAttrs: ['dribbling', 'passing', 'finishing', 'vision'],
    allowedWhileInjured: false,
    riskNote: 'Ganhos graduais e sem garantia — nem todo atleta assimila o trabalho no mesmo ritmo.',
  },
  treino_posicional: {
    type: 'treino_posicional',
    label: 'Treinamento por Posição',
    shortLabel: 'Posicional',
    description: 'Acelera a assimilação do perfil tático e dos movimentos da função desejada.',
    durationRounds: 6,
    baseCost: 110_000,
    loadImpactPerRound: 2,
    targetAttrs: ['vision', 'passing', 'marking', 'tackling'],
    allowedWhileInjured: false,
    riskNote: 'Favorece adaptação de função, mas exige minutagem compatível em campo.',
  },
  recuperacao_prevencao: {
    type: 'recuperacao_prevencao',
    label: 'Recuperação & Prevenção',
    shortLabel: 'Prevenção',
    description: 'Fisioterapia preventiva, controle de fadiga e redução do risco de lesões e recaídas.',
    durationRounds: 4,
    baseCost: 75_000,
    loadImpactPerRound: -12,
    targetAttrs: [],
    allowedWhileInjured: true,
    riskNote: 'Não eleva atributos diretamente, mas protege o desenvolvimento e encurta afastamentos.',
  },
};

export const YOUTH_SPECIAL_PROGRAM_ORDER: YouthSpecialProgramType[] = [
  'especialista_individual',
  'preparacao_fisica',
  'aperfeicoamento_tecnico',
  'treino_posicional',
  'recuperacao_prevencao',
];

export const PROFILE_TARGET_ATTRS: Record<PlayingProfile, AttributeKey[]> = {
  'Goleiro Líbero': ['goalkeeping', 'passing', 'vision'],
  'Goleiro Clássico': ['goalkeeping', 'strength'],
  'Zagueiro Destruidor': ['strength', 'tackling', 'marking'],
  'Zagueiro Construtor': ['passing', 'vision', 'marking'],
  'Zagueiro de Antecipação': ['marking', 'pace', 'vision'],
  'Lateral Ofensivo': ['pace', 'dribbling', 'passing', 'stamina'],
  'Lateral Defensivo': ['marking', 'tackling', 'strength'],
  'Volante Marcador': ['tackling', 'marking', 'strength'],
  'Volante Construtor': ['passing', 'vision', 'tackling'],
  'Box-to-Box': ['stamina', 'pace', 'passing', 'tackling'],
  Armador: ['vision', 'passing', 'dribbling'],
  'Ponta Driblador': ['dribbling', 'vision', 'passing'],
  'Ponta Velocista': ['pace', 'stamina', 'finishing'],
  'Centroavante de Referência': ['strength', 'finishing'],
  'Atacante Móvel': ['pace', 'dribbling', 'vision'],
  Finalizador: ['finishing', 'pace', 'dribbling'],
};

const PROFILES_BY_POSITION: Record<Position, PlayingProfile[]> = {
  GOL: ['Goleiro Clássico', 'Goleiro Líbero'],
  ZAG: ['Zagueiro Construtor', 'Zagueiro Destruidor', 'Zagueiro de Antecipação'],
  LD: ['Lateral Ofensivo', 'Lateral Defensivo'],
  LE: ['Lateral Ofensivo', 'Lateral Defensivo'],
  VOL: ['Volante Marcador', 'Volante Construtor', 'Box-to-Box'],
  MC: ['Box-to-Box', 'Armador', 'Volante Construtor'],
  MEI: ['Armador', 'Atacante Móvel'],
  PD: ['Ponta Driblador', 'Ponta Velocista'],
  PE: ['Ponta Driblador', 'Ponta Velocista'],
  ATA: ['Centroavante de Referência', 'Atacante Móvel', 'Finalizador'],
};

const INJURY_LABELS: Array<{
  label: string;
  family: InjuryFamily;
  bodyArea: string;
  minRounds: number;
  maxRounds: number;
}> = [
  {
    label: 'Sobrecarga muscular na coxa',
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    minRounds: 2,
    maxRounds: 3,
  },
  {
    label: 'Fadiga tendínea de crescimento',
    family: 'ligament_joint',
    bodyArea: 'joelho',
    minRounds: 2,
    maxRounds: 4,
  },
  {
    label: 'Estiramento leve no adutor',
    family: 'muscular',
    bodyArea: 'adutor',
    minRounds: 3,
    maxRounds: 5,
  },
  {
    label: 'Lesão muscular na panturrilha',
    family: 'muscular',
    bodyArea: 'panturrilha',
    minRounds: 3,
    maxRounds: 5,
  },
  {
    label: 'Entorse no tornozelo sob fadiga',
    family: 'ligament_joint',
    bodyArea: 'tornozelo',
    minRounds: 4,
    maxRounds: 6,
  },
];

const CATEGORY_COMPETITION_BASE: Record<YouthCategoryId, number> = {
  sub15: 48,
  sub17: 56,
  sub18: 62,
  sub20: 68,
};

const CATEGORY_MAX_AGE: Record<YouthCategoryId, number> = {
  sub15: 15,
  sub17: 17,
  sub18: 18,
  sub20: 20,
};

const CATEGORY_MIN_AGE: Record<YouthCategoryId, number> = {
  sub15: 13,
  sub17: 15,
  sub18: 16,
  sub20: 18,
};

const MAX_SPECIAL_PROGRAMS_PER_SEASON_PER_PLAYER = 2;
const SPECIAL_PROGRAM_COOLDOWN_ROUNDS = 5;

// ============================================================================
// HELPERS & COMPATIBILITY
// ============================================================================

export function getAvailableTargetProfilesForPlayer(player: Player): PlayingProfile[] {
  return PROFILES_BY_POSITION[player.position] || ['Box-to-Box'];
}

export function getClubSpecialProgramCapacity(club: Club): number {
  return clamp(Math.round(club.facilities.youth || 1), 1, 5);
}

export function getActiveClubSpecialProgramsCount(
  players: Record<string, Player>,
  clubId: string,
): number {
  let count = 0;
  for (const p of Object.values(players)) {
    if (
      p.clubId === clubId &&
      isYouthAcademyPlayer(p) &&
      p.youthDevelopment?.activeSpecialProgram
    ) {
      count++;
    }
  }
  return count;
}

export function getSpecialProgramCost(club: Club, type: YouthSpecialProgramType): number {
  const spec = YOUTH_SPECIAL_PROGRAMS[type];
  const econScale = clamp(0.32 + Math.max(0, club.reputation - 50) * 0.019, 0.34, 1.25);
  return Math.max(25_000, Math.round((spec.baseCost * econScale) / 5_000) * 5_000);
}

export function getPlanTargetAttributes(
  player: Player,
  planId: YouthTrainingPlanId,
  targetProfile?: PlayingProfile,
): { primary: AttributeKey[]; secondary: AttributeKey[]; tradeoff: AttributeKey[] } {
  if (planId === 'funcao_especifica') {
    const profile = targetProfile || getAvailableTargetProfilesForPlayer(player)[0];
    const attrs = PROFILE_TARGET_ATTRS[profile] || ['passing', 'vision'];
    return {
      primary: attrs.slice(0, 2),
      secondary: attrs.slice(2),
      tradeoff: [],
    };
  }
  if (player.position === 'GOL') {
    if (planId === 'construcao_jogo') {
      return { primary: ['passing', 'vision'], secondary: ['goalkeeping'], tradeoff: ['strength'] };
    }
    if (planId === 'desenvolvimento_fisico') {
      return { primary: ['strength', 'stamina'], secondary: ['goalkeeping'], tradeoff: ['passing'] };
    }
    if (planId === 'inteligencia_tatica') {
      return { primary: ['goalkeeping', 'vision'], secondary: ['passing'], tradeoff: [] };
    }
    return { primary: ['goalkeeping'], secondary: ['strength', 'passing'], tradeoff: [] };
  }
  const spec = YOUTH_TRAINING_PLANS[planId];
  return {
    primary: spec.primaryAttrs,
    secondary: spec.secondaryAttrs,
    tradeoff: spec.tradeoffAttrs,
  };
}

export interface PlanCompatibilityResult {
  level: 'alta' | 'moderada' | 'baixa';
  score: number; // 0.55 - 1.15 multiplier
  reason: string;
}

export function evaluatePlanCompatibility(
  player: Player,
  planId: YouthTrainingPlanId,
  intensity: YouthTrainingIntensity,
  targetProfile?: PlayingProfile,
): PlanCompatibilityResult {
  const spec = YOUTH_TRAINING_PLANS[planId];

  if (spec.incompatiblePositions.includes(player.position)) {
    return {
      level: 'baixa',
      score: 0.58,
      reason: `Foco pouco alinhado à função de ${player.position}; tendência a retorno reduzido.`,
    };
  }

  if (player.age <= 14 && planId === 'desenvolvimento_fisico' && intensity === 'intensa') {
    return {
      level: 'baixa',
      score: 0.65,
      reason: 'Carga física intensa precoce para a idade — risco elevado de fadiga de crescimento.',
    };
  }

  if (
    planId === 'desenvolvimento_fisico' &&
    player.attributes.stamina < 52 &&
    intensity === 'intensa'
  ) {
    return {
      level: 'baixa',
      score: 0.68,
      reason: 'Base aeróbica ainda frágil para trabalho físico intenso contínuo.',
    };
  }

  if (planId === 'funcao_especifica') {
    const allowed = getAvailableTargetProfilesForPlayer(player);
    const chosen = targetProfile || allowed[0];
    if (allowed.includes(chosen)) {
      return {
        level: 'alta',
        score: 1.06,
        reason: `Adaptação coerente para consolidar o perfil de ${chosen}.`,
      };
    }
    return {
      level: 'moderada',
      score: 0.86,
      reason: 'Mudança de perfil exige paciência e minutos consistentes em campo.',
    };
  }

  if (spec.recommendedPositions.includes(player.position)) {
    if (player.age <= 15 && intensity === 'intensa') {
      return {
        level: 'moderada',
        score: 0.92,
        reason: 'Plano adequado ao setor, mas intensidade alta pede acompanhamento de carga.',
      };
    }
    return {
      level: 'alta',
      score: 1.08,
      reason: 'Plano bem ajustado ao perfil posicional e ao momento formativo.',
    };
  }

  return {
    level: 'moderada',
    score: 0.85,
    reason: 'Foco complementar; gera evolução mais discreta fora da área natural do atleta.',
  };
}

export function pickDefaultPlanForYouth(
  player: Player,
  rng: () => number,
): { plan: YouthTrainingPlanId; targetProfile?: PlayingProfile; intensity: YouthTrainingIntensity } {
  if (player.age <= 14) {
    return { plan: 'equilibrado', intensity: 'padrao' };
  }
  const pos = player.position;
  if (pos === 'GOL') {
    return {
      plan: rng() < 0.55 ? 'inteligencia_tatica' : 'equilibrado',
      intensity: 'padrao',
    };
  }
  if (pos === 'ZAG') {
    const r = rng();
    if (r < 0.42) return { plan: 'evolucao_defensiva', intensity: 'padrao' };
    if (r < 0.68) return { plan: 'construcao_jogo', intensity: 'padrao' };
    if (r < 0.85) return { plan: 'desenvolvimento_fisico', intensity: 'padrao' };
    return { plan: 'equilibrado', intensity: 'padrao' };
  }
  if (pos === 'LD' || pos === 'LE') {
    const r = rng();
    if (r < 0.35) return { plan: 'desenvolvimento_fisico', intensity: 'padrao' };
    if (r < 0.65) return { plan: 'evolucao_defensiva', intensity: 'padrao' };
    return { plan: 'refinamento_tecnico', intensity: 'padrao' };
  }
  if (pos === 'VOL') {
    const r = rng();
    if (r < 0.38) return { plan: 'evolucao_defensiva', intensity: 'padrao' };
    if (r < 0.7) return { plan: 'construcao_jogo', intensity: 'padrao' };
    return { plan: 'inteligencia_tatica', intensity: 'padrao' };
  }
  if (pos === 'MC' || pos === 'MEI') {
    const r = rng();
    if (r < 0.4) return { plan: 'construcao_jogo', intensity: 'padrao' };
    if (r < 0.72) return { plan: 'refinamento_tecnico', intensity: 'padrao' };
    return { plan: 'inteligencia_tatica', intensity: 'padrao' };
  }
  if (pos === 'PD' || pos === 'PE') {
    const r = rng();
    if (r < 0.45) return { plan: 'refinamento_tecnico', intensity: 'padrao' };
    if (r < 0.75) return { plan: 'finalizacao', intensity: 'padrao' };
    return { plan: 'desenvolvimento_fisico', intensity: 'padrao' };
  }
  // ATA
  const r = rng();
  if (r < 0.48) return { plan: 'finalizacao', intensity: 'padrao' };
  if (r < 0.74) return { plan: 'desenvolvimento_fisico', intensity: 'padrao' };
  return { plan: 'refinamento_tecnico', intensity: 'padrao' };
}

function createEmptyCompetitiveLog(season: number): YouthCompetitiveSeasonLog {
  return {
    season,
    matches: 0,
    minutes: 0,
    ratingSum: 0,
    ratingCount: 0,
    avgOpponentLevel: 58,
    pressureMatches: 0,
    naturalRoleShare: 1,
  };
}

export function deriveOverloadState(trainingLoad: number, fatigue: number): YouthOverloadState {
  const composite = trainingLoad * 0.52 + fatigue * 0.48;
  if (composite >= 82 || fatigue >= 84) return 'esgotado';
  if (composite >= 68 || fatigue >= 68) return 'sobrecarga';
  if (composite >= 54 || fatigue >= 50) return 'atencao';
  return 'ideal';
}

function appendDevEvent(
  events: YouthDevelopmentEvent[],
  ev: YouthDevelopmentEvent,
): YouthDevelopmentEvent[] {
  return [...events, ev].slice(-14);
}

// ============================================================================
// INITIALIZATION & MIGRATION
// ============================================================================

export function createInitialYouthDevelopment(
  player: Player,
  season = 1,
  round = 1,
): YouthIndividualDevelopment {
  const rng = createSeededRng(`ydev_init_${player.id}_${player.age}`);

  const matRoll = rng();
  const maturationCurve: YouthMaturationCurve =
    matRoll < 0.25 ? 'precoce' : matRoll < 0.75 ? 'equilibrada' : 'tardia';

  const asymRoll = rng();
  const growthAsymmetry: YouthGrowthAsymmetry =
    asymRoll < 0.28
      ? 'tecnico'
      : asymRoll < 0.52
        ? 'fisico'
        : asymRoll < 0.82
          ? 'equilibrado'
          : 'tatico';

  const picked = pickDefaultPlanForYouth(player, rng);
  const baseLoad = Math.round(36 + rng() * 14);
  const baseFatigue = Math.round(10 + rng() * 14);
  const baseConfidence = clamp(Math.round(player.morale * 0.82 + 12 + (rng() - 0.5) * 10), 48, 86);

  return {
    maturationCurve,
    growthAsymmetry,
    currentPlan: picked.plan,
    targetProfile: picked.targetProfile,
    intensity: picked.intensity,
    planAssignedSeason: season,
    planAssignedRound: round,
    continuityRounds: Math.round(2 + rng() * 4),
    trainingLoad: baseLoad,
    fatigue: baseFatigue,
    overloadState: deriveOverloadState(baseLoad, baseFatigue),
    confidence: baseConfidence,
    stagnationRounds: 0,
    seasonAttributeGainPoints: 0,
    seasonOvrGainAccum: 0,
    specialProgramCooldownRounds: 0,
    seasonSpecialProgramsCount: 0,
    activeSpecialProgram: null,
    completedSpecialPrograms: [],
    competitiveLog: createEmptyCompetitiveLog(season),
    recentEvents: [],
  };
}

export function ensureYouthDevelopmentProfile(
  player: Player,
  season = 1,
  round = 1,
): YouthIndividualDevelopment {
  if (player.youthDevelopment) return player.youthDevelopment;
  return createInitialYouthDevelopment(player, season, round);
}

/**
 * Idempotent migration for older saved careers lacking Etapa 4 youthDevelopment state.
 */
export function migrateYouthDevelopmentState(state: GameState): GameState {
  let changed = false;
  const nextPlayers: Record<string, Player> = { ...state.players };

  for (const [pid, p] of Object.entries(state.players)) {
    if (isYouthAcademyPlayer(p) && !p.youthDevelopment) {
      nextPlayers[pid] = {
        ...p,
        youthDevelopment: createInitialYouthDevelopment(p, state.season || 1, state.currentRound || 1),
      };
      changed = true;
    }
  }

  return changed ? { ...state, players: nextPlayers } : state;
}

// ============================================================================
// USER & AI EXECUTIVE ACTIONS (PLANS & SPECIAL PROGRAMS)
// ============================================================================

export function assignYouthTrainingPlan(
  state: GameState,
  playerId: string,
  planId: YouthTrainingPlanId,
  intensity: YouthTrainingIntensity,
  targetProfile?: PlayingProfile,
  targetPosition?: Position,
): { state: GameState; ok: boolean; message: string } {
  const player = state.players[playerId];
  if (!player || !isYouthAcademyPlayer(player) || !player.clubId) {
    return { state, ok: false, message: 'Atleta não encontrado nas categorias de base.' };
  }

  const prevDev = ensureYouthDevelopmentProfile(player, state.season, state.currentRound);
  const planChanged =
    prevDev.currentPlan !== planId ||
    (planId === 'funcao_especifica' && targetProfile && prevDev.targetProfile !== targetProfile);

  const resolvedProfile =
    planId === 'funcao_especifica'
      ? targetProfile || prevDev.targetProfile || getAvailableTargetProfilesForPlayer(player)[0]
      : undefined;

  const planSpec = YOUTH_TRAINING_PLANS[planId];
  const intSpec = INTENSITY_LABELS[intensity];

  const nextDev: YouthIndividualDevelopment = {
    ...prevDev,
    currentPlan: planId,
    targetProfile: resolvedProfile,
    targetPosition: planId === 'funcao_especifica' ? targetPosition : undefined,
    intensity,
    planAssignedSeason: planChanged ? state.season : prevDev.planAssignedSeason,
    planAssignedRound: planChanged ? state.currentRound : prevDev.planAssignedRound,
    // Keep partial continuity when adjusting intensity only; reset when pivoting focus
    continuityRounds: planChanged ? 0 : prevDev.continuityRounds,
    recentEvents: appendDevEvent(prevDev.recentEvents, {
      season: state.season,
      round: state.currentRound,
      kind: 'plano',
      title: `Plano ajustado: ${planSpec.shortLabel} (${intSpec.label})`,
      detail:
        planId === 'funcao_especifica' && resolvedProfile
          ? `Comissão técnica direcionou o trabalho individual para o perfil ${resolvedProfile}.`
          : `Foco individual definido em ${planSpec.label} com carga ${intSpec.label.toLowerCase()}.`,
    }),
  };

  return {
    state: {
      ...state,
      players: {
        ...state.players,
        [playerId]: {
          ...player,
          youthDevelopment: nextDev,
        },
      },
    },
    ok: true,
    message: `Plano de ${player.name} atualizado para ${planSpec.label} (${intSpec.label}).`,
  };
}

export function startYouthSpecialProgram(
  state: GameState,
  playerId: string,
  type: YouthSpecialProgramType,
): { state: GameState; ok: boolean; message: string } {
  const player = state.players[playerId];
  if (!player || !isYouthAcademyPlayer(player) || !player.clubId) {
    return { state, ok: false, message: 'Atleta não encontrado nas categorias de base.' };
  }
  const club = state.clubs[player.clubId];
  if (!club) {
    return { state, ok: false, message: 'Clube do atleta não encontrado.' };
  }

  const dev = ensureYouthDevelopmentProfile(player, state.season, state.currentRound);
  const spec = YOUTH_SPECIAL_PROGRAMS[type];

  if (dev.activeSpecialProgram) {
    return {
      state,
      ok: false,
      message: `${player.name} já está em um programa especial (${dev.activeSpecialProgram.focusLabel}).`,
    };
  }
  if (hasActiveInjury(player) && !spec.allowedWhileInjured) {
    return {
      state,
      ok: false,
      message: `${player.name} está lesionado. Apenas Recuperação & Prevenção pode ser contratada agora.`,
    };
  }
  if (dev.specialProgramCooldownRounds > 0 && type !== 'recuperacao_prevencao') {
    return {
      state,
      ok: false,
      message: `${player.name} precisa de ${dev.specialProgramCooldownRounds} sem. de intervalo antes de outro programa especial.`,
    };
  }
  if (
    dev.seasonSpecialProgramsCount >= MAX_SPECIAL_PROGRAMS_PER_SEASON_PER_PLAYER &&
    type !== 'recuperacao_prevencao'
  ) {
    return {
      state,
      ok: false,
      message: `${player.name} já atingiu o limite de ${MAX_SPECIAL_PROGRAMS_PER_SEASON_PER_PLAYER} programas de desenvolvimento nesta temporada.`,
    };
  }

  const maxSlots = getClubSpecialProgramCapacity(club);
  const usedSlots = getActiveClubSpecialProgramsCount(state.players, club.id);
  if (usedSlots >= maxSlots) {
    return {
      state,
      ok: false,
      message: `Limite simultâneo da base atingido (${usedSlots}/${maxSlots} vagas para programas especiais). Expanda a academia ou aguarde conclusão.`,
    };
  }

  const cost = getSpecialProgramCost(club, type);
  if (club.balance < cost) {
    return {
      state,
      ok: false,
      message: 'Saldo bancário insuficiente para financiar esta atividade especial.',
    };
  }

  const focusLabel =
    type === 'especialista_individual'
      ? `${spec.shortLabel} · ${YOUTH_TRAINING_PLANS[dev.currentPlan].shortLabel}`
      : spec.label;

  const activeProgram: ActiveYouthSpecialProgram = {
    id: `ysp_${player.id}_s${state.season}_r${state.currentRound}_${type}`,
    type,
    startedSeason: state.season,
    startedRound: state.currentRound,
    totalRounds: spec.durationRounds,
    roundsRemaining: spec.durationRounds,
    cost,
    focusLabel,
  };

  const nextDev: YouthIndividualDevelopment = {
    ...dev,
    activeSpecialProgram: activeProgram,
    recentEvents: appendDevEvent(dev.recentEvents, {
      season: state.season,
      round: state.currentRound,
      kind: 'especial',
      title: `Iniciado: ${spec.label}`,
      detail: `Ciclo de ${spec.durationRounds} semanas contratado para acompanhar ${player.name}.`,
    }),
  };

  const nextClub: Club = {
    ...club,
    balance: club.balance - cost,
  };

  const nextFinances: FinancialRecord[] =
    club.id === state.userClubId
      ? [
          {
            id: `fin_ysp_${player.id}_s${state.season}_r${state.currentRound}`,
            round: state.currentRound,
            season: state.season,
            category: 'Base & Formação' as const,
            description: `${spec.label} · ${player.name}`,
            amount: -cost,
          },
          ...state.finances,
        ].slice(0, 90)
      : state.finances;

  return {
    state: {
      ...state,
      clubs: { ...state.clubs, [club.id]: nextClub },
      players: {
        ...state.players,
        [playerId]: {
          ...player,
          youthDevelopment: nextDev,
        },
      },
      finances: nextFinances,
    },
    ok: true,
    message: `${spec.label} iniciado para ${player.name} (${spec.durationRounds} semanas).`,
  };
}

// ============================================================================
// MATURATION, ASYMMETRY & SPECIAL PROGRAM RESOLUTION
// ============================================================================

export function getMaturationAgeMultiplier(
  curve: YouthMaturationCurve,
  age: number,
): number {
  if (curve === 'precoce') {
    if (age <= 15) return 1.24;
    if (age <= 17) return 1.08;
    if (age === 18) return 0.88;
    return 0.72;
  }
  if (curve === 'tardia') {
    if (age <= 15) return 0.74;
    if (age === 16) return 0.86;
    if (age === 17) return 1.04;
    if (age <= 19) return 1.24;
    return 1.18;
  }
  // equilibrada
  if (age <= 15) return 0.98;
  if (age <= 18) return 1.04;
  return 0.92;
}

function getAsymmetryAttributeWeight(
  asymmetry: YouthGrowthAsymmetry,
  key: AttributeKey,
): number {
  const isPhysical = key === 'pace' || key === 'stamina' || key === 'strength';
  const isTechnical = key === 'finishing' || key === 'passing' || key === 'dribbling';
  const isTactical = key === 'vision' || key === 'marking' || key === 'tackling';

  if (asymmetry === 'tecnico') {
    return isTechnical ? 1.32 : isPhysical ? 0.68 : 1.0;
  }
  if (asymmetry === 'fisico') {
    return isPhysical ? 1.34 : isTechnical ? 0.74 : 0.96;
  }
  if (asymmetry === 'tatico') {
    return isTactical ? 1.3 : isPhysical ? 0.84 : 1.0;
  }
  return 1.0;
}

function resolveCompletedSpecialProgram(params: {
  player: Player;
  dev: YouthIndividualDevelopment;
  program: ActiveYouthSpecialProgram;
  club: Club;
  season: number;
  round: number;
  rng: () => number;
  maxInjuryDecrement?: number;
}): {
  player: Player;
  dev: YouthIndividualDevelopment;
} {
  const { player, dev, program, club, season, round, rng, maxInjuryDecrement } = params;
  const spec = YOUTH_SPECIAL_PROGRAMS[program.type];

  // Special case: Recovery & Prevention heals fatigue/overload and prevents setbacks
  if (program.type === 'recuperacao_prevencao') {
    const nextLoad = clamp(dev.trainingLoad - 26, 20, 100);
    const nextFatigue = clamp(dev.fatigue - 34, 4, 100);
    const recoveryResult =
      player.activeInjury && player.activeInjury.roundsRemaining > 0
        ? applyClinicalRecoveryBonus(player, season, round, 2, {
            maxDecrement: maxInjuryDecrement ?? 2,
          })
        : {
            activeInjury: player.activeInjury ?? null,
            injuryHistory: Array.isArray(player.injuryHistory) ? [...player.injuryHistory] : [],
            recovered: false,
          };
    const nextActiveInjury = recoveryResult.activeInjury;
    const nextInjuryHistory = recoveryResult.injuryHistory;
    const record: YouthSpecialProgramRecord = {
      id: program.id,
      type: program.type,
      season,
      completedRound: round,
      cost: program.cost,
      outcome: 'positivo',
      summary: 'Sobrecarga reduzida com resposta fisiológica positiva e menor risco de recaída.',
    };
    const nextDev: YouthIndividualDevelopment = {
      ...dev,
      trainingLoad: nextLoad,
      fatigue: nextFatigue,
      overloadState: deriveOverloadState(nextLoad, nextFatigue),
      confidence: clamp(dev.confidence + 5, 30, 96),
      activeSpecialProgram: null,
      specialProgramCooldownRounds: 2,
      completedSpecialPrograms: [...dev.completedSpecialPrograms, record].slice(-12),
      recentEvents: appendDevEvent(dev.recentEvents, {
        season,
        round,
        kind: 'recuperacao',
        title: 'Prevenção concluída',
        detail: record.summary,
      }),
    };
    return {
      player: {
        ...player,
        fitness: clamp(player.fitness + 14, 70, 100),
        activeInjury: nextActiveInjury,
        injuryHistory: nextInjuryHistory,
        youthDevelopment: nextDev,
      },
      dev: nextDev,
    };
  }

  // Non-guaranteed outcome weighted by professionalism, headroom, compatibility, overload & diminishing returns
  const headroom = Math.max(0, player.potential - player.overall);
  const compat = evaluatePlanCompatibility(player, dev.currentPlan, dev.intensity, dev.targetProfile);
  const prof = player.personality?.professionalism ?? 62;
  const cons = player.personality?.consistency ?? 62;
  const diminishing = dev.seasonSpecialProgramsCount >= 1 ? 0.65 : 1.0;

  let desgasteChance = 0.08;
  if (dev.overloadState === 'sobrecarga') desgasteChance += 0.14;
  if (dev.overloadState === 'esgotado') desgasteChance += 0.24;
  if (prof < 52) desgasteChance += 0.07;
  if (compat.level === 'baixa') desgasteChance += 0.06;

  let neutroChance = 0.24;
  if (headroom <= 2) neutroChance += 0.28; // cannot force past natural ceiling with money
  if (dev.stagnationRounds >= 6) neutroChance += 0.14;
  if (diminishing < 1) neutroChance += 0.12;

  let excelenteChance =
    (0.16 +
      (prof >= 74 ? 0.07 : 0) +
      (cons >= 70 ? 0.04 : 0) +
      (club.facilities.youth >= 4 ? 0.04 : 0) +
      (dev.continuityRounds >= 6 ? 0.05 : 0)) *
    diminishing;
  if (headroom <= 3) excelenteChance *= 0.25;
  if (dev.overloadState === 'sobrecarga' || dev.overloadState === 'esgotado') {
    excelenteChance *= 0.2;
  }

  const roll = rng();
  let outcome: YouthSpecialProgramOutcome;
  if (roll < desgasteChance) outcome = 'desgaste';
  else if (roll < desgasteChance + neutroChance) outcome = 'neutro';
  else if (roll >= 1 - clamp(excelenteChance, 0.03, 0.28)) outcome = 'excelente';
  else outcome = 'positivo';

  const planTargets = getPlanTargetAttributes(player, dev.currentPlan, dev.targetProfile);
  const rawTargets =
    spec.targetAttrs.length > 0
      ? spec.targetAttrs.filter((k) =>
          player.position === 'GOL'
            ? k !== 'finishing' && k !== 'tackling' && k !== 'marking'
            : k !== 'goalkeeping',
        )
      : planTargets.primary;
  const effectiveTargets = rawTargets.length > 0 ? rawTargets : planTargets.primary;

  const nextAttrs: PlayerAttributes = { ...player.attributes };
  let totalPointsAdded = 0;
  let nextLoad = dev.trainingLoad;
  let nextFatigue = dev.fatigue;
  let nextConfidence = dev.confidence;
  let summary: string;

  // Strict cap so paid programs can NEVER create attribute inflation or bypass hidden potential
  const maxAllowedAttrGain = headroom <= 1 ? 0 : outcome === 'excelente' ? 2 : outcome === 'positivo' ? 1 : 0;

  if (outcome === 'excelente' || outcome === 'positivo') {
    const numKeys = outcome === 'excelente' ? Math.min(2, effectiveTargets.length) : 1;
    const pickedKeys = effectiveTargets.slice(0, numKeys);
    const gainTexts: string[] = [];
    for (const k of pickedKeys) {
      if (maxAllowedAttrGain <= 0) break;
      const cap = Math.min(94, player.potential + 3);
      const bump = outcome === 'excelente' ? (rng() < 0.45 ? 2 : 1) : 1;
      const updatedVal = clamp(nextAttrs[k] + bump, 24, cap);
      const diff = updatedVal - nextAttrs[k];
      if (diff > 0) {
        nextAttrs[k] = updatedVal;
        totalPointsAdded += diff;
        gainTexts.push(`${ATTRIBUTE_LABELS_PT[k]} +${formatTenScale(diff)}`);
      }
    }
    nextConfidence = clamp(nextConfidence + (outcome === 'excelente' ? 7 : 3), 30, 98);
    summary =
      gainTexts.length > 0
        ? outcome === 'excelente'
          ? `Resposta muito acima do previsto (${gainTexts.join(', ')}).`
          : `Assimilação gradual observada (${gainTexts.join(', ')}).`
        : 'Boa execução prática, mas sem salto expressivo de curto prazo.';
  } else if (outcome === 'neutro') {
    summary = 'Investimento executado dentro do previsto, porém com baixo impacto prático neste momento.';
    nextConfidence = clamp(nextConfidence - 1, 30, 96);
  } else {
    nextLoad = clamp(nextLoad + 14, 20, 100);
    nextFatigue = clamp(nextFatigue + 18, 5, 100);
    nextConfidence = clamp(nextConfidence - 6, 28, 95);
    summary = 'Atleta sentiu a exigência do programa e apresentou desgaste sem ganho consolidado.';
  }

  // Gently sync overall within hidden potential
  let nextOvr = player.overall;
  if (totalPointsAdded > 0 && player.overall < player.potential) {
    const computed = computeHiddenOverallFromAttributes(player.position, nextAttrs);
    if (computed > player.overall && dev.seasonOvrGainAccum < 4) {
      nextOvr = clamp(player.overall + 1, 42, player.potential);
    }
  }
  const ovrDelta = nextOvr - player.overall;

  // Positional/profile training can update playingProfile naturally
  const nextProfile = inferPlayingProfile(player.position, nextAttrs);
  const nextRole = mapProfileToTacticalRole(nextProfile, player.position);

  const record: YouthSpecialProgramRecord = {
    id: program.id,
    type: program.type,
    season,
    completedRound: round,
    cost: program.cost,
    outcome,
    summary,
  };

  let nextEvents = appendDevEvent(dev.recentEvents, {
    season,
    round,
    kind: 'especial',
    title: `${spec.shortLabel}: ${
      outcome === 'excelente'
        ? 'Excelente resposta'
        : outcome === 'positivo'
          ? 'Retorno positivo'
          : outcome === 'neutro'
            ? 'Retorno discreto'
            : 'Desgaste elevado'
    }`,
    detail: summary,
  });

  if (nextProfile !== player.playingProfile) {
    nextEvents = appendDevEvent(nextEvents, {
      season,
      round,
      kind: 'identidade',
      title: `Novo perfil em campo: ${nextProfile}`,
      detail: `Trabalho individual moldou ${player.name} de ${player.playingProfile} para ${nextProfile}.`,
    });
  }

  const nextDev: YouthIndividualDevelopment = {
    ...dev,
    trainingLoad: nextLoad,
    fatigue: nextFatigue,
    overloadState: deriveOverloadState(nextLoad, nextFatigue),
    confidence: nextConfidence,
    activeSpecialProgram: null,
    specialProgramCooldownRounds: SPECIAL_PROGRAM_COOLDOWN_ROUNDS,
    seasonSpecialProgramsCount: dev.seasonSpecialProgramsCount + 1,
    seasonAttributeGainPoints: dev.seasonAttributeGainPoints + totalPointsAdded,
    seasonOvrGainAccum: dev.seasonOvrGainAccum + ovrDelta,
    completedSpecialPrograms: [...dev.completedSpecialPrograms, record].slice(-12),
    recentEvents: nextEvents,
  };

  return {
    player: {
      ...player,
      overall: nextOvr,
      attributes: nextAttrs,
      playingProfile: nextProfile,
      role: nextRole,
      youthDevelopment: nextDev,
    },
    dev: nextDev,
  };
}

// ============================================================================
// CONTINUOUS IN-SEASON ROUND ENGINE (USER + AI CLUBS)
// ============================================================================

function computeYouthMatchdayMinutes(
  player: Player,
  categoryRoster: Player[],
  categoryId: YouthCategoryId,
  dev: YouthIndividualDevelopment,
  rng: () => number,
  season: number,
  round: number,
): { minutes: number; rating: number; opponentLevel: number; naturalRole: boolean; pressure: boolean } {
  if (
    hasActiveInjury(player) ||
    isPlayerUnavailableForMatchByLeave(player, round, season) ||
    player.fitness < 58 ||
    dev.overloadState === 'esgotado'
  ) {
    return { minutes: 0, rating: 0, opponentLevel: CATEGORY_COMPETITION_BASE[categoryId], naturalRole: true, pressure: false };
  }

  // Rank player against teammates in same tactical sector (GK vs GK, DEF vs DEF, MID vs MID, ATT vs ATT)
  const sectorOf = (pos: Position) =>
    pos === 'GOL'
      ? 'GOL'
      : pos === 'ZAG' || pos === 'LD' || pos === 'LE'
        ? 'DEF'
        : pos === 'VOL' || pos === 'MC' || pos === 'MEI'
          ? 'MEI'
          : 'ATA';
  const mySector = sectorOf(player.position);
  const sectorMates = categoryRoster
    .filter(
      (p) =>
        sectorOf(p.position) === mySector &&
        !hasActiveInjury(p) &&
        !isPlayerUnavailableForMatchByLeave(p, round, season),
    )
    .sort((a, b) => b.overall - a.overall || b.age - a.age);

  const rankIdx = Math.max(0, sectorMates.findIndex((p) => p.id === player.id));
  const starterSlots = mySector === 'GOL' ? 1 : mySector === 'DEF' ? 4 : mySector === 'MEI' ? 3 : 3;

  // Under-aged over-promoted youngsters behind stronger older teammates play far less!
  const minNaturalAge = CATEGORY_MIN_AGE[categoryId];
  const underAgeGap = Math.max(0, minNaturalAge - player.age);
  const rosterMedianOvr =
    categoryRoster.length > 0
      ? categoryRoster.reduce((s, p) => s + p.overall, 0) / categoryRoster.length
      : player.overall;
  const readinessGap = player.overall - rosterMedianOvr;

  let minutes: number;
  if (rankIdx < starterSlots) {
    minutes = dev.overloadState === 'sobrecarga' ? 62 : 78 + Math.floor(rng() * 13);
  } else if (rankIdx < starterSlots + 2) {
    minutes = readinessGap < -5 || underAgeGap > 0 ? (rng() < 0.4 ? 22 : 0) : 28 + Math.floor(rng() * 28);
  } else {
    minutes = rng() < 0.22 ? 18 : 0;
  }

  const opponentLevel = clamp(
    Math.round(CATEGORY_COMPETITION_BASE[categoryId] + (rng() - 0.5) * 10),
    42,
    82,
  );
  const naturalRole =
    dev.currentPlan !== 'funcao_especifica' ||
    !dev.targetPosition ||
    dev.targetPosition === player.position;
  const pressure = categoryId === 'sub20' || (categoryId === 'sub18' && rng() < 0.45);

  if (minutes === 0) {
    return { minutes: 0, rating: 0, opponentLevel, naturalRole, pressure };
  }

  const fatiguePenalty = dev.fatigue >= 65 ? -0.45 : dev.fatigue >= 48 ? -0.18 : 0;
  const pressureAdj = pressure
    ? player.personality.composure >= 70
      ? 0.22
      : player.personality.composure < 48
        ? -0.28
        : 0
    : 0;
  const roleAdj = naturalRole ? 0.1 : -0.22;
  const rating = Number(
    clamp(
      6.4 +
        (player.overall - opponentLevel) * 0.032 +
        (dev.confidence - 65) * 0.008 +
        fatiguePenalty +
        pressureAdj +
        roleAdj +
        (rng() - 0.5) * 0.9,
      5.1,
      8.8,
    ).toFixed(1),
  );

  return { minutes, rating, opponentLevel, naturalRole, pressure };
}

/**
 * Runs continuous individual development each round for ALL academy youths (user + AI clubs).
 * Designed to be strictly O(P) single-pass and fast enough for decades of simulation.
 */
export interface YouthTrainingInjuryRiskInput {
  player: Player;
  overloadState: YouthOverloadState;
  fatigue: number;
  family: InjuryFamily;
  bodyArea: string;
  season: number;
  round: number;
  hasPreventionShield: boolean;
}

export interface YouthTrainingInjuryRiskResult {
  baseRisk: number;
  pronenessMultiplier: number;
  physicalMultiplier: number;
  recurrenceMultiplier: number;
  preventionShield: number;
  effectiveRisk: number;
  matchedInjuryId?: string;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * Computes individualized training injury risk for a youth player while preserving
 * existing overload/fatigue base probabilities and prevention shield.
 * - injuryProneness scales risk proportionally in [0.72, 1.32] (centered at 50)
 * - Only the family-matching physical attribute scales risk in [0.84, 1.18] (centered at 60)
 * - Recurrence reuses computeRecurrenceMultiplier() (family + bodyArea + temporal decay, cap 2.3x)
 * - Already injured players always receive 0 risk.
 */
export function computeYouthTrainingInjuryRisk(
  input: YouthTrainingInjuryRiskInput,
): YouthTrainingInjuryRiskResult {
  const { player, overloadState, fatigue, family, bodyArea, season, round, hasPreventionShield } =
    input;

  const baseRisk =
    overloadState === 'esgotado'
      ? 0.24
      : overloadState === 'sobrecarga'
        ? 0.11
        : fatigue >= 66
          ? 0.045
          : 0;

  const preventionShield = hasPreventionShield ? 0.25 : 1.0;

  if (hasActiveInjury(player) || baseRisk <= 0) {
    return {
      baseRisk,
      pronenessMultiplier: 1,
      physicalMultiplier: 1,
      recurrenceMultiplier: 1,
      preventionShield,
      effectiveRisk: 0,
    };
  }

  const profile = ensurePlayerPhysicalProfile(player);
  const pronenessMultiplier = round4(
    clamp(1.0 + ((profile.injuryProneness - 50) / 100) * 0.85, 0.72, 1.32),
  );

  const attrKey = getRecoveryAttributeForFamily(family);
  const rawPhysicalMultiplier = 1.0 - ((profile[attrKey] - 60) / 100) * 0.45;
  const physicalMultiplier = round4(
    attrKey === 'muscleRecovery'
      ? clamp(rawPhysicalMultiplier, 1.0, 1.18)
      : clamp(rawPhysicalMultiplier, 0.84, 1.18),
  );

  const recurrence = computeRecurrenceMultiplier(
    player.injuryHistory,
    family,
    bodyArea,
    season,
    round,
    player.fitness,
  );

  const effectiveRisk = round4(
    clamp(
      baseRisk *
        pronenessMultiplier *
        physicalMultiplier *
        recurrence.multiplier *
        preventionShield,
      0,
      0.4,
    ),
  );

  return {
    baseRisk,
    pronenessMultiplier,
    physicalMultiplier,
    recurrenceMultiplier: recurrence.multiplier,
    preventionShield,
    effectiveRisk,
    matchedInjuryId: recurrence.matchedInjuryId,
  };
}

export function advanceYouthDevelopmentRound(state: GameState): GameState {
  const round = state.currentRound;
  const season = state.season;
  const rng = createSeededRng(`ydev_round_${state.worldSeed ?? 20260712}_s${season}_r${round}`);

  const nextPlayers: Record<string, Player> = { ...state.players };
  const nextClubs: Record<string, Club> = { ...state.clubs };
  const isMatchday = round % 2 === 0;
  const isGrowthCheckpoint = round % 4 === 0;
  const isAiManageRound = round % 4 === 2;

  // Pre-index active academy players once in O(P)
  const rostersByClubCat = new Map<string, Player[]>();
  const activeSpecialCountByClub = new Map<string, number>();

  for (const p of Object.values(state.players)) {
    if (!p.clubId || !isYouthAcademyPlayer(p)) continue;
    const catId = p.youthCategory || 'sub20';
    const key = `${p.clubId}::${catId}`;
    let bucket = rostersByClubCat.get(key);
    if (!bucket) {
      bucket = [];
      rostersByClubCat.set(key, bucket);
    }
    bucket.push(p);
    if (p.youthDevelopment?.activeSpecialProgram) {
      activeSpecialCountByClub.set(p.clubId, (activeSpecialCountByClub.get(p.clubId) ?? 0) + 1);
    }
  }

  for (const [key, roster] of rostersByClubCat.entries()) {
    const [clubId, catIdRaw] = key.split('::');
    const catId = catIdRaw as YouthCategoryId;
    const club = nextClubs[clubId];
    if (!club) continue;
    const catState = club.youthAcademy?.categories[catId];
    const staff = catState?.staff;
    const facYouth = clamp(club.facilities.youth || 1, 1, 5);
    const isAI = clubId !== state.userClubId;

    for (const origPlayer of roster) {
      let player = origPlayer;
      let dev = ensureYouthDevelopmentProfile(player, season, round);

      // Reset competitive log if a season changed without reset
      if (dev.competitiveLog.season !== season) {
        dev = { ...dev, competitiveLog: createEmptyCompetitiveLog(season) };
      }

      const planSpec = YOUTH_TRAINING_PLANS[dev.currentPlan];
      const intSpec = INTENSITY_LABELS[dev.intensity];
      const compat = evaluatePlanCompatibility(player, dev.currentPlan, dev.intensity, dev.targetProfile);
      let nextEvents = dev.recentEvents;

      // 1. Handle existing injury recovery via unified medical system
      if (hasActiveInjury(player) && player.activeInjury) {
        const previousLabel = player.activeInjury.label || 'lesão muscular';
        const hadActive = player.activeInjury;
        const hasFitnessCoach = Boolean(
          clubId === state.userClubId &&
            state.owner?.staff?.some((e) => e.role === 'Preparador Físico'),
        );
        const extraHealBonus =
          dev.activeSpecialProgram?.type === 'recuperacao_prevencao' && rng() < 0.45 ? 1 : 0;
        const recovery = advancePlayerInjuryRecovery(
          player,
          season,
          round,
          club.facilities?.training ?? 2,
          hasFitnessCoach,
          { bonusProgress: extraHealBonus, maxDecrement: 2 },
        );
        const nextActiveInjury = recovery.activeInjury;
        const nextInjuryHistory = recovery.injuryHistory;
        const roundsReducedThisRound = Math.max(
          0,
          hadActive.roundsRemaining - (nextActiveInjury?.roundsRemaining ?? 0),
        );
        const remainingMaxDecrement = Math.max(0, 2 - roundsReducedThisRound);
        const nextLoad = clamp(dev.trainingLoad - (10 + facYouth), 15, 100);
        const nextFatigue = clamp(dev.fatigue - (12 + facYouth), 4, 100);
        if (!nextActiveInjury && hadActive) {
          nextEvents = appendDevEvent(nextEvents, {
            season,
            round,
            kind: 'recuperacao',
            title: 'Liberado pelo departamento médico',
            detail: `${player.name} recuperou-se de ${previousLabel} e retomou os treinos.`,
          });
        }
        dev = {
          ...dev,
          trainingLoad: nextLoad,
          fatigue: nextFatigue,
          overloadState: deriveOverloadState(nextLoad, nextFatigue),
          continuityRounds: 0,
          specialProgramCooldownRounds: Math.max(0, dev.specialProgramCooldownRounds - 1),
          recentEvents: nextEvents,
        };
        player = {
          ...player,
          activeInjury: nextActiveInjury,
          injuryHistory: nextInjuryHistory,
          youthDevelopment: dev,
        };

        // Tick active recovery special program while injured
        if (dev.activeSpecialProgram) {
          const rem = dev.activeSpecialProgram.roundsRemaining - 1;
          if (rem <= 0) {
            const resolved = resolveCompletedSpecialProgram({
              player,
              dev,
              program: dev.activeSpecialProgram,
              club,
              season,
              round,
              rng,
              maxInjuryDecrement: remainingMaxDecrement,
            });
            player = resolved.player;
          } else {
            dev = {
              ...dev,
              activeSpecialProgram: { ...dev.activeSpecialProgram, roundsRemaining: rem },
            };
            player = { ...player, youthDevelopment: dev };
          }
        }

        nextPlayers[player.id] = player;
        continue;
      }

      const onMatchLeave = isPlayerUnavailableForMatchByLeave(player, round, season);
      const onTrainingLeave = isPlayerAbsentFromTrainingByLeave(player, round, season);

      // 2. Matchday competitive experience simulation (skipped while on match leave; no penalty)
      let matchMinutesThisRound = 0;
      let nextCompLog = dev.competitiveLog;
      let nextConfidence = dev.confidence;
      if (isMatchday && !onMatchLeave) {
        const m = computeYouthMatchdayMinutes(player, roster, catId, dev, rng, season, round);
        matchMinutesThisRound = m.minutes;
        if (m.minutes > 0) {
          const prevMatches = nextCompLog.matches;
          const totalMatches = prevMatches + 1;
          nextCompLog = {
            season,
            matches: totalMatches,
            minutes: nextCompLog.minutes + m.minutes,
            ratingSum: Number((nextCompLog.ratingSum + m.rating).toFixed(2)),
            ratingCount: nextCompLog.ratingCount + 1,
            avgOpponentLevel: Math.round(
              (nextCompLog.avgOpponentLevel * prevMatches + m.opponentLevel) / totalMatches,
            ),
            pressureMatches: nextCompLog.pressureMatches + (m.pressure ? 1 : 0),
            naturalRoleShare: Number(
              ((nextCompLog.naturalRoleShare * prevMatches + (m.naturalRole ? 1 : 0)) / totalMatches).toFixed(2),
            ),
          };
          if (m.rating >= 7.2) nextConfidence = clamp(nextConfidence + 3, 28, 98);
          else if (m.rating < 5.9) nextConfidence = clamp(nextConfidence - 3, 28, 98);
        } else if (round >= 6) {
          // Unused on matchday subtly hurts confidence for ambitious players
          const drop = player.personality.ambition >= 70 ? 2 : 1;
          nextConfidence = clamp(nextConfidence - drop, 28, 95);
        }
      }

      // If absent from training due to approved personal leave, do NOT apply normal training load,
      // training injury checks, stagnation penalties, or growth checkpoints.
      // Existing injury recovery was already handled in step 1 above; leave is NOT injury/punishment.
      if (onTrainingLeave) {
        const leaveDev: YouthIndividualDevelopment = {
          ...dev,
          confidence: nextConfidence,
          competitiveLog: nextCompLog,
        };
        nextPlayers[player.id] = {
          ...player,
          youthDevelopment: leaveDev,
        };
        continue;
      }

      // 3. Load & Fatigue accumulation (condition-driven, NOT random)
      const physStaff = staff?.physicalPrep ?? 60;
      const recoveryMitigation =
        facYouth * 1.45 +
        (physStaff - 50) * 0.08 +
        (player.attributes.stamina - 60) * 0.09 +
        (player.specialTraits?.includes('Profissional exemplar') ? 2.2 : 0);
      const youngGrowthSpurtLoad = player.age <= 15 && dev.intensity === 'intensa' ? 5.5 : 0;
      const matchLoad = matchMinutesThisRound >= 70 ? 7 : matchMinutesThisRound >= 25 ? 3.5 : -2;
      const specialLoad = dev.activeSpecialProgram
        ? YOUTH_SPECIAL_PROGRAMS[dev.activeSpecialProgram.type].loadImpactPerRound
        : 0;

      const loadDelta =
        intSpec.loadDelta + planSpec.loadDelta + matchLoad + youngGrowthSpurtLoad + specialLoad - recoveryMitigation * 0.55;
      let nextLoad = clamp(Math.round(dev.trainingLoad + loadDelta), 18, 100);

      let fatigueDelta: number;
      if (nextLoad >= 74) fatigueDelta = 7 + Math.round((nextLoad - 74) * 0.35);
      else if (nextLoad >= 60) fatigueDelta = 3;
      else if (nextLoad <= 44) fatigueDelta = -Math.round(6 + recoveryMitigation * 0.4);
      else fatigueDelta = -2;
      if (dev.activeSpecialProgram?.type === 'recuperacao_prevencao') {
        fatigueDelta -= 10;
      }

      let nextFatigue = clamp(Math.round(dev.fatigue + fatigueDelta), 4, 100);
      const prevOverload = dev.overloadState;
      let nextOverload = deriveOverloadState(nextLoad, nextFatigue);

      if (
        (nextOverload === 'sobrecarga' || nextOverload === 'esgotado') &&
        prevOverload !== 'sobrecarga' &&
        prevOverload !== 'esgotado'
      ) {
        nextEvents = appendDevEvent(nextEvents, {
          season,
          round,
          kind: 'sobrecarga',
          title: 'Alerta de sobrecarga física',
          detail: 'Carga acumulada acima do recomendado; comissão sugere reduzir intensidade ou aplicar prevenção.',
        });
      }

      // 4. Condition-driven Injury Check (occurs when overload/fatigue accumulate)
      let injuryRounds = 0;
      let nextActiveInjury = player.activeInjury ?? null;
      let nextInjuryHistory = player.injuryHistory;
      let continuity = dev.continuityRounds + 1;

      if (
        !hasActiveInjury(player) &&
        (nextOverload === 'sobrecarga' || nextOverload === 'esgotado' || nextFatigue >= 66)
      ) {
        const pickedInj = INJURY_LABELS[Math.floor(rng() * INJURY_LABELS.length)];
        const riskResult = computeYouthTrainingInjuryRisk({
          player,
          overloadState: nextOverload,
          fatigue: nextFatigue,
          family: pickedInj.family,
          bodyArea: pickedInj.bodyArea,
          season,
          round,
          hasPreventionShield: dev.activeSpecialProgram?.type === 'recuperacao_prevencao',
        });
        if (rng() < riskResult.effectiveRisk) {
          injuryRounds =
            pickedInj.minRounds +
            Math.floor(rng() * (pickedInj.maxRounds - pickedInj.minRounds + 1));
          const builtTrainingInjury = buildActiveInjuryFromTraining({
            playerId: player.id,
            family: pickedInj.family,
            bodyArea: pickedInj.bodyArea,
            label: pickedInj.label,
            season,
            round,
            rounds: injuryRounds,
            severity: 'incapacitating',
            origin: 'training',
          });
          nextActiveInjury = builtTrainingInjury;
          nextInjuryHistory = appendInjuryHistory(nextInjuryHistory, {
            id: builtTrainingInjury.id,
            family: builtTrainingInjury.family,
            severity: builtTrainingInjury.severity,
            bodyArea: builtTrainingInjury.bodyArea,
            label: builtTrainingInjury.label,
            origin: 'training',
            season,
            round,
            roundsMissed: injuryRounds,
            ...(riskResult.matchedInjuryId ? { isRecurrence: true } : {}),
          });
          continuity = 0;
          nextConfidence = clamp(nextConfidence - 8, 25, 95);
          nextLoad = clamp(nextLoad - 14, 20, 100);
          nextEvents = appendDevEvent(nextEvents, {
            season,
            round,
            kind: 'lesao',
            title: `Afastamento: ${pickedInj.label}`,
            detail: `Lesão decorrente de carga acumulada (${injuryRounds} semanas fora de treino integral).`,
          });
        }
      }

      // 5. Stagnation tracking from real accumulated conditions
      const avgMinutesPerMatchday =
        round >= 6 ? nextCompLog.minutes / Math.max(1, Math.floor(round / 2)) : 45;
      const poorConditions =
        nextOverload === 'sobrecarga' ||
        nextOverload === 'esgotado' ||
        compat.level === 'baixa' ||
        nextConfidence < 44 ||
        (round >= 10 && avgMinutesPerMatchday < 22);
      const nextStagnation = poorConditions
        ? dev.stagnationRounds + 1
        : Math.max(0, dev.stagnationRounds - 1);

      if (nextStagnation === 6 && dev.stagnationRounds < 6) {
        nextEvents = appendDevEvent(nextEvents, {
          season,
          round,
          kind: 'estagnacao',
          title: 'Sinais de estagnação observados',
          detail:
            avgMinutesPerMatchday < 22
              ? 'Pouca minutagem competitiva na categoria está travando a evolução.'
              : compat.level === 'baixa'
                ? 'Atleta mostra dificuldade para responder ao plano individual atual.'
                : 'Desgaste físico e queda de confiança reduziram o rendimento nos treinos.',
        });
      }

      // 6. Active Special Program tick
      let updatedDev: YouthIndividualDevelopment = {
        ...dev,
        continuityRounds: continuity,
        trainingLoad: nextLoad,
        fatigue: nextFatigue,
        overloadState: nextOverload,
        confidence: nextConfidence,
        stagnationRounds: nextStagnation,
        specialProgramCooldownRounds: Math.max(0, dev.specialProgramCooldownRounds - 1),
        competitiveLog: nextCompLog,
        recentEvents: nextEvents,
      };

      let workingPlayer: Player = {
        ...player,
        ...(nextActiveInjury !== (player.activeInjury ?? null) ? { activeInjury: nextActiveInjury } : {}),
        ...(nextInjuryHistory !== player.injuryHistory ? { injuryHistory: nextInjuryHistory } : {}),
        fitness: clamp(
          player.fitness - Math.round(nextFatigue * 0.08) + (nextOverload === 'ideal' ? 3 : 0),
          55,
          100,
        ),
        youthDevelopment: updatedDev,
      };

      if (updatedDev.activeSpecialProgram) {
        const rem = updatedDev.activeSpecialProgram.roundsRemaining - 1;
        if (rem <= 0) {
          const resolved = resolveCompletedSpecialProgram({
            player: workingPlayer,
            dev: updatedDev,
            program: updatedDev.activeSpecialProgram,
            club,
            season,
            round,
            rng,
          });
          workingPlayer = resolved.player;
          updatedDev = resolved.dev;
        } else {
          updatedDev = {
            ...updatedDev,
            activeSpecialProgram: { ...updatedDev.activeSpecialProgram, roundsRemaining: rem },
          };
          workingPlayer = { ...workingPlayer, youthDevelopment: updatedDev };
        }
      }

      // 7. Gradual In-Season Checkpoint Progress (every 4 rounds, bounded to prevent inflation!)
      if (
        isGrowthCheckpoint &&
        injuryRounds === 0 &&
        workingPlayer.overall < workingPlayer.potential &&
        updatedDev.seasonAttributeGainPoints < 6 &&
        updatedDev.overloadState !== 'esgotado' &&
        updatedDev.stagnationRounds < 6
      ) {
        const matMult = getMaturationAgeMultiplier(updatedDev.maturationCurve, workingPlayer.age);
        const contMult = clamp(0.72 + Math.min(updatedDev.continuityRounds, 12) * 0.032, 0.72, 1.12);
        const staffAvg = staff
          ? (staff.technicalQuality + staff.individualDevelopment + staff.workingWithYouth) / 3
          : 60;
        const envMult = (0.86 + facYouth * 0.055) * (0.8 + (staffAvg / 100) * 0.36);
        const minutesMult =
          nextCompLog.matches === 0
            ? 0.62
            : clamp(0.74 + (nextCompLog.minutes / Math.max(1, nextCompLog.matches * 75)) * 0.38, 0.72, 1.16);
        const profMult = clamp(0.76 + (workingPlayer.personality.professionalism / 100) * 0.42, 0.76, 1.18);
        const overloadPenalty = updatedDev.overloadState === 'sobrecarga' ? 0.42 : 1.0;

        const tickChance = clamp(
          0.22 * matMult * contMult * envMult * minutesMult * profMult * compat.score * intSpec.gainMult * overloadPenalty,
          0.03,
          0.54,
        );

        if (rng() < tickChance) {
          const targets = getPlanTargetAttributes(
            workingPlayer,
            updatedDev.currentPlan,
            updatedDev.targetProfile,
          );
          const pool = targets.primary.filter((k) =>
            workingPlayer.position === 'GOL' ? k !== 'finishing' : k !== 'goalkeeping',
          );
          if (pool.length > 0) {
            // Weight attribute selection by asymmetry so growth feels non-uniform
            const weights = pool.map((k) => getAsymmetryAttributeWeight(updatedDev.growthAsymmetry, k));
            const totalW = weights.reduce((a, b) => a + b, 0);
            let pickR = rng() * totalW;
            let chosenKey = pool[0];
            for (let i = 0; i < pool.length; i++) {
              pickR -= weights[i];
              if (pickR <= 0) {
                chosenKey = pool[i];
                break;
              }
            }

            const attrCap = Math.min(94, workingPlayer.potential + 3);
            if (workingPlayer.attributes[chosenKey] < attrCap) {
              const nextAttrs: PlayerAttributes = {
                ...workingPlayer.attributes,
                [chosenKey]: workingPlayer.attributes[chosenKey] + 1,
              };
              const computedOvr = computeHiddenOverallFromAttributes(workingPlayer.position, nextAttrs);
              const nextOvr =
                computedOvr > workingPlayer.overall && updatedDev.seasonOvrGainAccum < 3
                  ? clamp(workingPlayer.overall + 1, 42, workingPlayer.potential)
                  : workingPlayer.overall;
              const nextProfile = inferPlayingProfile(workingPlayer.position, nextAttrs);
              const nextRole = mapProfileToTacticalRole(nextProfile, workingPlayer.position);

              let evs = appendDevEvent(updatedDev.recentEvents, {
                season,
                round,
                kind: 'progresso',
                title: `Avanço em ${ATTRIBUTE_LABELS_PT[chosenKey]}`,
                detail: `Evolução gradual registrada sob o plano ${planSpec.shortLabel}.`,
              });

              if (nextProfile !== workingPlayer.playingProfile) {
                evs = appendDevEvent(evs, {
                  season,
                  round,
                  kind: 'identidade',
                  title: `Perfil atualizado: ${nextProfile}`,
                  detail: `Treinamento e jogos consolidaram ${workingPlayer.name} como ${nextProfile}.`,
                });
              }

              updatedDev = {
                ...updatedDev,
                seasonAttributeGainPoints: updatedDev.seasonAttributeGainPoints + 1,
                seasonOvrGainAccum: updatedDev.seasonOvrGainAccum + (nextOvr - workingPlayer.overall),
                confidence: clamp(updatedDev.confidence + 2, 30, 98),
                recentEvents: evs,
              };

              workingPlayer = {
                ...workingPlayer,
                overall: nextOvr,
                attributes: nextAttrs,
                playingProfile: nextProfile,
                role: nextRole,
                youthDevelopment: updatedDev,
              };
            }
          }
        }
      }

      // 8. AI Club Development Management (lightweight, budget-aware, observable-only)
      if (isAI && isAiManageRound) {
        const aiManaged = runAIYouthPlayerManagement({
          player: workingPlayer,
          dev: updatedDev,
          club,
          usedSlots: activeSpecialCountByClub.get(club.id) ?? 0,
          season,
          round,
          rng,
        });
        workingPlayer = aiManaged.player;
        if (aiManaged.spentCost > 0) {
          nextClubs[club.id] = {
            ...nextClubs[club.id],
            balance: nextClubs[club.id].balance - aiManaged.spentCost,
          };
          activeSpecialCountByClub.set(club.id, (activeSpecialCountByClub.get(club.id) ?? 0) + 1);
        }
      }

      nextPlayers[workingPlayer.id] = workingPlayer;
    }
  }

  return {
    ...state,
    clubs: nextClubs,
    players: nextPlayers,
  };
}

function runAIYouthPlayerManagement(params: {
  player: Player;
  dev: YouthIndividualDevelopment;
  club: Club;
  usedSlots: number;
  season: number;
  round: number;
  rng: () => number;
}): { player: Player; spentCost: number } {
  const { player, dev, club, usedSlots, season, round, rng } = params;
  let nextDev = dev;
  let spentCost = 0;

  // 1. Protect overloaded / fatigued youngsters
  if (dev.overloadState === 'sobrecarga' || dev.overloadState === 'esgotado' || dev.fatigue >= 64) {
    if (dev.intensity !== 'leve') {
      nextDev = { ...nextDev, intensity: 'leve' };
    }
  } else if (dev.overloadState === 'ideal' && dev.fatigue <= 28 && dev.intensity === 'leve') {
    nextDev = { ...nextDev, intensity: 'padrao' };
  }

  // 2. Pivot stagnated or incompatible plans
  const compat = evaluatePlanCompatibility(player, nextDev.currentPlan, nextDev.intensity, nextDev.targetProfile);
  if (dev.stagnationRounds >= 5 || compat.level === 'baixa') {
    const fresh = pickDefaultPlanForYouth(player, rng);
    nextDev = {
      ...nextDev,
      currentPlan: fresh.plan,
      intensity: dev.overloadState === 'ideal' ? 'padrao' : 'leve',
      continuityRounds: 0,
    };
  }

  // 3. Budget-aware selective special program enrollment (based strictly on observable performance, NEVER hidden potential!)
  const maxSlots = getClubSpecialProgramCapacity(club);
  if (
    !nextDev.activeSpecialProgram &&
    usedSlots < maxSlots &&
    nextDev.specialProgramCooldownRounds === 0 &&
    nextDev.seasonSpecialProgramsCount < MAX_SPECIAL_PROGRAMS_PER_SEASON_PER_PLAYER
  ) {
    // Avoid spending on stagnated players with poor return prospects
    const avgRating =
      nextDev.competitiveLog.ratingCount > 0
        ? nextDev.competitiveLog.ratingSum / nextDev.competitiveLog.ratingCount
        : 6.4;
    const isObservableStandout =
      player.overall >= clamp(club.reputation - 18, 48, 68) || avgRating >= 7.0;

    const activeInjRounds = getActiveInjuryRounds(player);
    if (
      (nextDev.overloadState === 'esgotado' || activeInjRounds >= 3) &&
      isObservableStandout &&
      rng() < 0.3
    ) {
      const cost = getSpecialProgramCost(club, 'recuperacao_prevencao');
      if (club.balance > cost * 6) {
        const spec = YOUTH_SPECIAL_PROGRAMS.recuperacao_prevencao;
        nextDev = {
          ...nextDev,
          activeSpecialProgram: {
            id: `ai_ysp_${player.id}_s${season}_r${round}`,
            type: 'recuperacao_prevencao',
            startedSeason: season,
            startedRound: round,
            totalRounds: spec.durationRounds,
            roundsRemaining: spec.durationRounds,
            cost,
            focusLabel: spec.label,
          },
        };
        spentCost = cost;
      }
    } else if (
      activeInjRounds === 0 &&
      nextDev.stagnationRounds < 4 &&
      nextDev.overloadState === 'ideal' &&
      isObservableStandout &&
      rng() < 0.08
    ) {
      const candidateType: YouthSpecialProgramType =
        nextDev.currentPlan === 'desenvolvimento_fisico'
          ? 'preparacao_fisica'
          : nextDev.currentPlan === 'refinamento_tecnico' || nextDev.currentPlan === 'construcao_jogo'
            ? 'aperfeicoamento_tecnico'
            : nextDev.currentPlan === 'funcao_especifica'
              ? 'treino_posicional'
              : 'especialista_individual';
      const cost = getSpecialProgramCost(club, candidateType);
      if (club.balance > cost * 8) {
        const spec = YOUTH_SPECIAL_PROGRAMS[candidateType];
        nextDev = {
          ...nextDev,
          activeSpecialProgram: {
            id: `ai_ysp_${player.id}_s${season}_r${round}`,
            type: candidateType,
            startedSeason: season,
            startedRound: round,
            totalRounds: spec.durationRounds,
            roundsRemaining: spec.durationRounds,
            cost,
            focusLabel: spec.label,
          },
        };
        spentCost = cost;
      }
    }
  }

  return {
    player: { ...player, youthDevelopment: nextDev },
    spentCost,
  };
}

// ============================================================================
// CONSOLIDATED ANNUAL INDIVIDUAL DEVELOPMENT (CALLED BY youthAcademyEngine.ts)
// ============================================================================

function evolveYouthIdentityFromTrajectory(params: {
  player: Player;
  attrs: PlayerAttributes;
  dev: YouthIndividualDevelopment;
  trend: YouthDevelopmentTrend;
  seasonInjuries: number;
  avgRating: number;
  pressureMatches: number;
  rng: () => number;
}): {
  position: Position;
  secondaryPositions: Position[];
  positionFamiliarity: Partial<Record<Position, number>>;
  playingProfile: PlayingProfile;
  personality: Player['personality'];
  specialTraits: PlayerSpecialTrait[];
  positionChange?: { from: Position; to: Position };
  profileChange?: { from: PlayingProfile; to: PlayingProfile };
  traitDeveloped?: PlayerSpecialTrait;
} {
  const { player, attrs, dev, trend, seasonInjuries, avgRating, pressureMatches, rng } = params;

  let nextPosition = player.position;
  let nextSecondaries = [...player.secondaryPositions];
  let nextFamiliarity: Partial<Record<Position, number>> = { ...player.positionFamiliarity };
  let positionChange: { from: Position; to: Position } | undefined;

  // 1. Positional adaptation (either driven by 'funcao_especifica' or organic 14-19 shift)
  if (player.position !== 'GOL') {
    const targetedPos =
      dev.currentPlan === 'funcao_especifica' &&
      dev.targetPosition &&
      dev.targetPosition !== 'GOL' &&
      dev.targetPosition !== player.position
        ? dev.targetPosition
        : null;

    if (targetedPos && (dev.continuityRounds >= 6 || rng() < 0.45)) {
      const rawPrevFam = nextFamiliarity[targetedPos];
      const prevFam =
        typeof rawPrevFam === 'number' && Number.isFinite(rawPrevFam) ? rawPrevFam : 58;
      const newFam = clamp(prevFam + 18, 65, 100);
      nextFamiliarity[targetedPos] = newFam;
      if (!nextSecondaries.includes(targetedPos)) {
        nextSecondaries = [targetedPos, ...nextSecondaries].slice(0, 2);
      }
      if (newFam >= 90) {
        const derived = derivePositionalIdentity(targetedPos, attrs, rng);
        nextPosition = targetedPos;
        nextSecondaries = Array.from(new Set([player.position, ...derived.secondaryPositions]))
          .filter((p) => p !== targetedPos)
          .slice(0, 2);
        const rawOldPosFam = nextFamiliarity[player.position];
        const preservedOldPosFam =
          typeof rawOldPosFam === 'number' && Number.isFinite(rawOldPosFam) ? rawOldPosFam : 85;
        nextFamiliarity = {
          ...derived.positionFamiliarity,
          [targetedPos]: 100,
          [player.position]: Math.max(85, preservedOldPosFam),
        };
        positionChange = { from: player.position, to: targetedPos };
      }
    } else if (
      player.age >= 14 &&
      player.age <= 19 &&
      player.secondaryPositions.length > 0 &&
      rng() < 0.085
    ) {
      const candidate = player.secondaryPositions[0];
      if (candidate !== 'GOL' && candidate !== player.position) {
        const currentOvr = computeHiddenOverallFromAttributes(player.position, attrs);
        const candidateOvr = computeHiddenOverallFromAttributes(candidate, attrs);
        if (candidateOvr >= currentOvr - 6) {
          const derived = derivePositionalIdentity(candidate, attrs, rng);
          nextPosition = candidate;
          nextSecondaries = Array.from(new Set([player.position, ...derived.secondaryPositions]))
            .filter((p) => p !== candidate)
            .slice(0, 2);
          const rawOrganicOldPosFam = player.positionFamiliarity?.[player.position];
          const preservedOrganicOldPosFam =
            typeof rawOrganicOldPosFam === 'number' && Number.isFinite(rawOrganicOldPosFam)
              ? rawOrganicOldPosFam
              : 85;
          nextFamiliarity = {
            ...derived.positionFamiliarity,
            [candidate]: 100,
            [player.position]: Math.max(82, preservedOrganicOldPosFam),
          };
          positionChange = { from: player.position, to: candidate };
        }
      }
    }
  }

  // 2. PlayingProfile reflects evolved attributes organically
  const nextProfile = inferPlayingProfile(nextPosition, attrs);
  const profileChange =
    nextProfile !== player.playingProfile
      ? { from: player.playingProfile, to: nextProfile }
      : undefined;

  // 3. Personality micro-evolution grounded in training & experience
  const pers = { ...player.personality };
  if (dev.currentPlan === 'inteligencia_tatica' && dev.continuityRounds >= 4) {
    pers.consistency = clamp(pers.consistency + (rng() < 0.65 ? 3 : 1), 22, 96);
    pers.composure = clamp(pers.composure + (rng() < 0.55 ? 2 : 1), 22, 96);
  }
  if (trend === 'surpresa' || trend === 'acelerada') {
    pers.composure = clamp(pers.composure + 2, 22, 96);
    pers.consistency = clamp(pers.consistency + 2, 22, 96);
  } else if (trend === 'estagnada' || seasonInjuries >= 2) {
    pers.consistency = clamp(pers.consistency - 2, 22, 96);
  }

  // 4. Special Traits emerge from real trajectory (never random labels)
  const existing = [...(player.specialTraits || [])];
  let traitDeveloped: PlayerSpecialTrait | undefined;

  // Disciplined tactical growth can overcome 'Inconsistente'
  if (
    dev.currentPlan === 'inteligencia_tatica' &&
    pers.consistency >= 66 &&
    existing.includes('Inconsistente') &&
    rng() < 0.35
  ) {
    const idx = existing.indexOf('Inconsistente');
    if (idx >= 0) existing.splice(idx, 1);
  }

  if (existing.length < 3) {
    const candidates: PlayerSpecialTrait[] = [];
    if (trend === 'surpresa' || trend === 'acelerada') {
      if (pers.professionalism >= 72 && !existing.includes('Temperamental')) {
        candidates.push('Profissional exemplar');
      }
      if (pressureMatches >= 4 && avgRating >= 7.0 && !existing.includes('Treme em grandes jogos')) {
        candidates.push('Decisivo', 'Bom em jogos decisivos');
      }
      if (pers.composure >= 70 && !existing.includes('Treme em grandes jogos')) {
        candidates.push('Forte mentalmente');
      }
      if (pers.composure >= 74 && pers.professionalism >= 72 && player.age >= 17) {
        candidates.push('Líder nato');
      }
    } else if (trend === 'estagnada' || dev.overloadState === 'esgotado') {
      if (pers.consistency < 58 && !existing.includes('Profissional exemplar')) {
        candidates.push('Inconsistente');
      }
      if (pers.temperament < 54 && !existing.includes('Forte mentalmente')) {
        candidates.push('Temperamental');
      }
      if (pers.composure < 54 && !existing.includes('Decisivo')) {
        candidates.push('Propenso a perder a concentração');
      }
    } else {
      if (pers.loyalty >= 72 && !existing.includes('Ambicioso')) candidates.push('Leal ao clube');
      if (pers.professionalism >= 72 && !existing.includes('Inconsistente')) {
        candidates.push('Profissional exemplar');
      }
      if (
        (nextPosition === 'PD' || nextPosition === 'PE' || nextPosition === 'ATA') &&
        attrs.dribbling >= attrs.passing + 6
      ) {
        candidates.push('Individualista');
      }
    }

    const available = candidates.filter((t) => !existing.includes(t));
    const traitChance =
      trend === 'surpresa' || trend === 'acelerada' ? 0.24 : trend === 'estagnada' ? 0.16 : 0.09;
    if (available.length > 0 && rng() < traitChance) {
      traitDeveloped = available[Math.floor(rng() * available.length)];
      existing.push(traitDeveloped);
    }
  }

  return {
    position: nextPosition,
    secondaryPositions: nextSecondaries,
    positionFamiliarity: nextFamiliarity,
    playingProfile: nextProfile,
    personality: pers,
    specialTraits: existing,
    positionChange,
    profileChange,
    traitDeveloped,
  };
}

export interface DevelopYouthIndividualSeasonParams {
  player: Player;
  club: Club;
  categoryState: YouthCategoryState;
  categoryRosterSize: number;
  infraDevMultiplier: number;
  infraRecoveryBonus: number;
  infraRetentionBonus: number;
  categoryLabel: string;
  finishedSeason: number;
  rng: () => number;
}

/**
 * Consolidated seasonal development for an academy player.
 * Combines individual training plan, maturation curve, growth asymmetry, competitive minutes,
 * coaching staff, infrastructure, personality, overload/injuries, and special training outcomes
 * while avoiding double-counting in-season gains.
 */
export function developYouthPlayerIndividualSeason(
  params: DevelopYouthIndividualSeasonParams,
): {
  player: Player;
  entry: YouthSeasonDevelopmentEntry;
} {
  const {
    player,
    club,
    categoryState,
    categoryRosterSize,
    infraDevMultiplier,
    infraRecoveryBonus,
    infraRetentionBonus,
    categoryLabel,
    finishedSeason,
    rng,
  } = params;

  const dev = ensureYouthDevelopmentProfile(player, finishedSeason, 1);
  const staff = categoryState.staff;
  const pers = player.personality;
  const planSpec = YOUTH_TRAINING_PLANS[dev.currentPlan];
  const intSpec = INTENSITY_LABELS[dev.intensity];
  const compat = evaluatePlanCompatibility(player, dev.currentPlan, dev.intensity, dev.targetProfile);

  // 1. Competitive experience (use real accumulated in-season log when available; otherwise synthesize coherently)
  const hasRealLog = dev.competitiveLog.season === finishedSeason && dev.competitiveLog.matches >= 4;
  let estimatedMinutes: number;
  let avgRating: number;
  let avgOpponentLevel: number;
  let pressureMatches: number;
  let youthMatches: number;
  let seasonInjuries = countPlayerInjuriesInSeason(player, finishedSeason);

  if (hasRealLog) {
    estimatedMinutes = dev.competitiveLog.minutes;
    youthMatches = dev.competitiveLog.matches;
    avgRating =
      dev.competitiveLog.ratingCount > 0
        ? dev.competitiveLog.ratingSum / dev.competitiveLog.ratingCount
        : 6.5;
    avgOpponentLevel = dev.competitiveLog.avgOpponentLevel;
    pressureMatches = dev.competitiveLog.pressureMatches;
  } else {
    // Fast-simulation seasonal synthesis (keeps 50-season direct startNextSeason tests 100% faithful!)
    const crowdingFactor = clamp(15 / Math.max(11, categoryRosterSize), 0.52, 1.12);
    const minNaturalAge = CATEGORY_MIN_AGE[categoryState.id];
    const underAgePenalty = Math.max(0, minNaturalAge - player.age) * 0.22;
    const catBaseline = CATEGORY_COMPETITION_BASE[categoryState.id];
    const qualityShare = clamp(
      0.66 + (player.overall - catBaseline) * 0.022 - underAgePenalty + (rng() - 0.5) * 0.24,
      0.18,
      1.15,
    );
    // Synthesize overload/injury impact if intensity was intense with weak recovery
    const syntheticLoadStress =
      (dev.intensity === 'intensa' ? 18 : dev.intensity === 'leve' ? -10 : 2) +
      planSpec.loadDelta * 2 -
      club.facilities.youth * 3.2 -
      (staff.physicalPrep - 55) * 0.25 +
      (player.age <= 15 && dev.intensity === 'intensa' ? 12 : 0);
    if (syntheticLoadStress >= 14 && rng() < clamp(syntheticLoadStress * 0.014, 0.06, 0.36)) {
      seasonInjuries += 1;
    }
    const injuryMinutesMult = seasonInjuries >= 2 ? 0.52 : seasonInjuries === 1 ? 0.76 : 1.0;
    estimatedMinutes = clamp(
      Math.round(1450 * crowdingFactor * qualityShare * injuryMinutesMult),
      120,
      2050,
    );
    youthMatches = Math.max(2, Math.round(estimatedMinutes / 75));
    avgOpponentLevel = clamp(Math.round(catBaseline + (club.reputation - 70) * 0.12), 45, 78);
    avgRating = Number(
      clamp(
        6.35 + (player.overall - avgOpponentLevel) * 0.028 + (rng() - 0.5) * 0.65,
        5.5,
        8.2,
      ).toFixed(2),
    );
    pressureMatches = categoryState.id === 'sub20' ? Math.round(youthMatches * 0.45) : Math.round(youthMatches * 0.2);
  }

  // 2. Multi-factor development multiplier
  const matMult = getMaturationAgeMultiplier(dev.maturationCurve, player.age);
  const staffQuality =
    staff.technicalQuality * 0.26 +
    staff.physicalPrep * 0.18 +
    staff.individualDevelopment * 0.32 +
    staff.workingWithYouth * 0.24;

  // Competitive experience multiplier: playing regularly in an appropriate category beats sitting on the bench!
  const minutesFactor =
    estimatedMinutes < 300
      ? 0.56
      : estimatedMinutes < 650
        ? 0.76
        : clamp(0.84 + (estimatedMinutes / 1500) * 0.32, 0.84, 1.18);
  const performanceBonus = clamp(1 + (avgRating - 6.5) * 0.12, 0.86, 1.18);
  const opponentChallengeBonus =
    avgOpponentLevel >= player.overall - 2 && estimatedMinutes >= 650 ? 1.06 : 0.98;
  const continuityFactor = clamp(0.88 + Math.min(dev.continuityRounds, 14) * 0.014, 0.88, 1.08);

  const envMultiplier =
    infraDevMultiplier *
    clamp(0.76 + (staffQuality / 100) * 0.48, 0.78, 1.28) *
    minutesFactor *
    performanceBonus *
    opponentChallengeBonus *
    continuityFactor *
    compat.score;

  // Personality & mentality factor
  const prof = pers?.professionalism ?? 62;
  const cons = pers?.consistency ?? 62;
  const amb = pers?.ambition ?? 62;
  const mentalityFactor = clamp(
    0.72 +
      (prof / 100) * 0.32 +
      (cons / 100) * 0.14 +
      (amb / 100) * 0.10 +
      (player.specialTraits?.includes('Profissional exemplar') ? 0.10 : 0) -
      (player.specialTraits?.includes('Inconsistente') ? 0.08 : 0) -
      (player.specialTraits?.includes('Temperamental') ? 0.05 : 0),
    0.65,
    1.32,
  );

  // Overload, injury & stagnation penalties
  const overloadPenalty =
    dev.overloadState === 'esgotado'
      ? 0.58
      : dev.overloadState === 'sobrecarga'
        ? 0.76
        : 1.0;
  const injuryPenalty = seasonInjuries >= 2 ? 0.62 : seasonInjuries === 1 ? 0.82 : 1.0;

  let nextOverall = player.overall;
  let nextPotential = Math.max(player.overall, player.potential);
  const headroom = Math.max(0, nextPotential - nextOverall);

  // Non-linear trajectory probabilities (respects maturation, load, minutes & personality)
  let stallChance = 0.22;
  if (prof < 55) stallChance += 0.11;
  if (cons < 52) stallChance += 0.06;
  if (estimatedMinutes < 650) stallChance += 0.12;
  if (estimatedMinutes < 300) stallChance += 0.10;
  if (dev.overloadState === 'sobrecarga') stallChance += 0.11;
  if (dev.overloadState === 'esgotado') stallChance += 0.20;
  if (seasonInjuries >= 1) stallChance += 0.08 * seasonInjuries;
  if (compat.level === 'baixa') stallChance += 0.08;
  if (dev.maturationCurve === 'precoce' && player.age >= 18) stallChance += 0.09;
  if (staff.individualDevelopment >= 78 && club.facilities.youth >= 3) stallChance -= 0.04;
  if (player.specialTraits?.includes('Profissional exemplar')) stallChance -= 0.05;
  stallChance = clamp(stallChance, 0.10, 0.56);

  let surpriseChance = 0.032;
  if (prof >= 76 && amb >= 70 && estimatedMinutes >= 1050) surpriseChance += 0.022;
  if (staff.workingWithYouth >= 80 && club.facilities.youth >= 3) surpriseChance += 0.014;
  // Late bloomers aged 17-20 have genuine breakthrough opportunity!
  if (dev.maturationCurve === 'tardia' && player.age >= 17 && player.age <= 20 && estimatedMinutes >= 750) {
    surpriseChance += 0.042;
  }
  if (dev.overloadState === 'sobrecarga' || dev.overloadState === 'esgotado' || seasonInjuries >= 2) {
    surpriseChance *= 0.2;
  }
  if (nextPotential >= 82) surpriseChance *= 0.35;
  surpriseChance = clamp(surpriseChance, 0.008, 0.085);

  const roll = rng();
  let trend: YouthDevelopmentTrend;
  let netSeasonOvrTargetDelta: number;

  if (roll < surpriseChance && nextOverall < 80 && seasonInjuries === 0) {
    trend = 'surpresa';
    const boost = clamp(
      Math.round((2.4 + rng() * 2.4) * Math.min(1.22, envMultiplier * matMult)),
      2,
      5,
    );
    netSeasonOvrTargetDelta = boost;
    const potGain = nextPotential >= 84 ? 0 : 1 + Math.floor(rng() * 3);
    const maxBreakthroughPot = Math.max(nextPotential, 87);
    nextPotential = clamp(
      Math.max(nextPotential + potGain, nextOverall + boost + 1),
      nextOverall,
      maxBreakthroughPot,
    );
  } else if (roll < surpriseChance + stallChance) {
    trend = 'estagnada';
    if (headroom > 0) {
      const potDrop = Math.min(headroom, 2 + Math.floor(rng() * 5));
      nextPotential = Math.max(nextOverall, nextPotential - potDrop);
    }
    netSeasonOvrTargetDelta = rng() < 0.25 && nextOverall > 43 ? -1 : 0;
  } else if (headroom > 0) {
    const rawStep =
      (0.55 + rng() * 2.85) *
      envMultiplier *
      mentalityFactor *
      matMult *
      intSpec.gainMult *
      overloadPenalty *
      injuryPenalty;
    const gain = clamp(Math.round(rawStep), 0, Math.min(headroom, 5));
    netSeasonOvrTargetDelta = gain;

    if (gain + dev.seasonOvrGainAccum >= 4) trend = 'acelerada';
    else if (gain + dev.seasonOvrGainAccum >= 2) trend = 'constante';
    else trend = 'lenta';
  } else {
    trend = 'lenta';
    netSeasonOvrTargetDelta = 0;
  }

  // Subtract already-applied in-season OVR delta so total season growth NEVER double-counts or inflates!
  const remainingOvrDelta =
    netSeasonOvrTargetDelta > 0
      ? Math.max(0, netSeasonOvrTargetDelta - dev.seasonOvrGainAccum)
      : netSeasonOvrTargetDelta;

  nextOverall = clamp(nextOverall + remainingOvrDelta, 42, nextPotential);

  // 3. Distribute attribute updates weighted by Individual Plan + Asymmetry + Coaching Pillars
  const planTargets = getPlanTargetAttributes(player, dev.currentPlan, dev.targetProfile);
  const nextAttrs: PlayerAttributes = { ...player.attributes };
  const keys = Object.keys(nextAttrs) as AttributeKey[];
  const attrChanges: Array<{ key: AttributeKey; delta: number }> = [];

  for (const key of keys) {
    if (player.position !== 'GOL' && key === 'goalkeeping') continue;
    if (player.position === 'GOL' && key === 'finishing') continue;

    const isPrimary = planTargets.primary.includes(key);
    const isSecondary = planTargets.secondary.includes(key);
    const isTradeoff = planTargets.tradeoff.includes(key);
    const asymW = getAsymmetryAttributeWeight(dev.growthAsymmetry, key);

    const isPhysical = key === 'pace' || key === 'stamina' || key === 'strength';
    const isTechnical = key === 'finishing' || key === 'passing' || key === 'dribbling' || key === 'vision';
    const pillarBonus =
      isPhysical && staff.physicalPrep >= 76 && rng() < 0.32
        ? 1
        : isTechnical && staff.technicalQuality >= 76 && rng() < 0.32
          ? 1
          : 0;

    let d = 0;
    if (remainingOvrDelta > 0) {
      const planBias = isPrimary ? 1.35 : isSecondary ? 1.05 : isTradeoff ? 0.45 : 0.78;
      const weighted = remainingOvrDelta * planBias * asymW + pillarBonus + (rng() < 0.25 ? 1 : rng() < 0.3 ? -1 : 0);
      d = clamp(Math.round(weighted), 0, 6);
    } else if (remainingOvrDelta < 0) {
      d = rng() < 0.45 ? -1 : 0;
    } else if (trend !== 'estagnada' && isPrimary && pillarBonus > 0 && rng() < 0.3) {
      d = 1;
    }

    const attrCap = Math.min(95, nextPotential + 4);
    const updatedVal = clamp(nextAttrs[key] + d, 24, attrCap);
    const actualDelta = updatedVal - nextAttrs[key];
    nextAttrs[key] = updatedVal;
    if (actualDelta !== 0) {
      attrChanges.push({ key, delta: actualDelta });
    }
  }

  // Re-sync overall gently with evolved attributes without dragging down overall during non-negative seasons
  const computedOvr = computeHiddenOverallFromAttributes(player.position, nextAttrs);
  if (computedOvr > nextOverall && remainingOvrDelta >= 0) {
    nextOverall = clamp(
      Math.round(nextOverall * 0.7 + computedOvr * 0.3),
      nextOverall,
      Math.max(nextOverall, nextPotential),
    );
  }
  nextPotential = clamp(Math.max(nextOverall, nextPotential), nextOverall, 95);

  // 4. Identity evolution (position, playingProfile, role, personality micro-shift, specialTraits)
  const identity = evolveYouthIdentityFromTrajectory({
    player,
    attrs: nextAttrs,
    dev,
    trend,
    seasonInjuries,
    avgRating,
    pressureMatches,
    rng,
  });

  const nextAge = player.age + 1;
  const highlights = attrChanges
    .filter((c) => c.delta > 0)
    .sort((a, b) => b.delta - a.delta)
    .slice(0, 3)
    .map((c) => `${ATTRIBUTE_LABELS_PT[c.key]} +${formatTenScale(c.delta)}`);

  // Contextual qualitative summary explaining WHY the season turned out this way
  let summary: string;
  if (trend === 'surpresa') {
    summary =
      dev.maturationCurve === 'tardia' && player.age >= 17
        ? 'Despontou tardiamente com grande resposta competitiva e superou as projeções da base.'
        : `Superou expectativas sob o plano ${planSpec.shortLabel}, ganhando espaço real na categoria.`;
  } else if (trend === 'acelerada') {
    summary = `Forte resposta ao plano ${planSpec.shortLabel} aliada a boa sequência de minutos (${estimatedMinutes} min).`;
  } else if (trend === 'estagnada') {
    if (seasonInjuries >= 2) {
      summary = 'Lesões recorrentes quebraram o ritmo de treinos e travaram a evolução na temporada.';
    } else if (dev.overloadState === 'sobrecarga' || dev.overloadState === 'esgotado') {
      summary = 'Sobrecarga acumulada reduziu rendimento e impediu consolidação técnica.';
    } else if (estimatedMinutes < 500) {
      summary = 'Pouca minutagem competitiva na categoria limitou o amadurecimento em campo.';
    } else if (compat.level === 'baixa') {
      summary = 'Baixa aderência ao foco de treinamento escolhido gerou estagnação na temporada.';
    } else {
      summary = 'Temporada abaixo do esperado, sem confirmar a projeção observada inicialmente.';
    }
  } else if (trend === 'constante') {
    summary = `Progressão consistente no plano ${planSpec.shortLabel}, consolidando fundamentos na categoria.`;
  } else {
    summary =
      dev.maturationCurve === 'tardia' && player.age <= 16
        ? 'Ritmo discreto nesta fase; comissão observa maturação ainda em andamento.'
        : 'Evolução discreta; precisa de maior regularidade competitiva e continuidade.';
  }

  const entry: YouthSeasonDevelopmentEntry = {
    season: finishedSeason,
    category: player.youthCategory || categoryState.id,
    clubName: club.name,
    estimatedMinutes,
    trend,
    attributeHighlights: highlights,
    positionChange: identity.positionChange,
    profileChange: identity.profileChange,
    traitDeveloped: identity.traitDeveloped,
    planUsed: dev.currentPlan,
    injuriesInSeason: seasonInjuries,
    specialProgramsCompleted: dev.seasonSpecialProgramsCount,
    summary,
  };

  const historyEntry = {
    season: finishedSeason,
    clubName: club.name,
    leagueName: `Base · ${categoryLabel}`,
    matches: youthMatches,
    goals:
      identity.position === 'ATA'
        ? Math.max(1, Math.round(youthMatches * (0.28 + rng() * 0.35)))
        : identity.position === 'PD' || identity.position === 'PE' || identity.position === 'MEI'
          ? Math.round(youthMatches * (0.14 + rng() * 0.2))
          : Math.round(youthMatches * rng() * 0.07),
    assists:
      identity.position === 'MEI' || identity.position === 'MC' || identity.position === 'PD' || identity.position === 'PE'
        ? Math.round(youthMatches * (0.12 + rng() * 0.22))
        : Math.round(youthMatches * rng() * 0.08),
    avgRating: Number(clamp(avgRating, 5.5, 8.2).toFixed(2)),
    xg: 0,
  };

  const nextMarketValue = Math.max(
    100_000,
    Math.round(
      calculateMarketValue(nextOverall, nextPotential, nextAge) *
        (nextAge <= 15 ? 0.35 : nextAge <= 17 ? 0.55 : 0.78),
    ),
  );

  // Reset seasonal load/fatigue/counters cleanly for the new season while preserving trajectory & plan
  const nextSeasonEvents = appendDevEvent(dev.recentEvents, {
    season: finishedSeason,
    round: 32,
    kind: trend === 'estagnada' ? 'estagnacao' : identity.profileChange ? 'identidade' : 'progresso',
    title: `Balanço T${finishedSeason}: ${
      trend === 'surpresa'
        ? 'Destaque Surpresa'
        : trend === 'acelerada'
          ? 'Evolução Acelerada'
          : trend === 'constante'
            ? 'Evolução Constante'
            : trend === 'lenta'
              ? 'Ritmo Lento'
              : 'Estagnação'
    }`,
    detail: summary,
  });

  const nextDev: YouthIndividualDevelopment = {
    ...dev,
    trainingLoad: clamp(Math.round(34 + (dev.intensity === 'intensa' ? 10 : 0)), 24, 52),
    fatigue: clamp(Math.round(12 - infraRecoveryBonus * 0.5), 4, 22),
    overloadState: 'ideal',
    stagnationRounds: trend === 'estagnada' ? 2 : 0,
    seasonAttributeGainPoints: 0,
    seasonOvrGainAccum: 0,
    specialProgramCooldownRounds: 0,
    seasonSpecialProgramsCount: 0,
    activeSpecialProgram: null,
    competitiveLog: createEmptyCompetitiveLog(finishedSeason + 1),
    confidence: clamp(
      dev.confidence +
        (trend === 'surpresa' || trend === 'acelerada' ? 8 : trend === 'estagnada' ? -8 : 2),
      35,
      94,
    ),
    recentEvents: nextSeasonEvents,
  };

  const updatedPlayer: Player = {
    ...player,
    age: nextAge,
    position: identity.position,
    secondaryPositions: identity.secondaryPositions,
    positionFamiliarity: identity.positionFamiliarity,
    overall: nextOverall,
    potential: nextPotential,
    attributes: nextAttrs,
    playingProfile: identity.playingProfile,
    role: mapProfileToTacticalRole(identity.playingProfile, identity.position),
    personality: identity.personality,
    specialTraits: identity.specialTraits,
    trait: identity.specialTraits[0] || player.trait,
    marketValue: nextMarketValue,
    contractYears: Math.max(1, player.contractYears - 1),
    fitness: clamp(92 + Math.round(infraRecoveryBonus * 0.7), 90, 100),
    morale: clamp(
      player.morale +
        (trend === 'surpresa' || trend === 'acelerada'
          ? 5 + Math.round(infraRetentionBonus / 16)
          : trend === 'estagnada'
            ? -Math.max(2, 6 - Math.round(infraRetentionBonus / 10))
            : 1 + Math.round(infraRetentionBonus / 20)),
      45,
      98,
    ),
    youthDevelopment: nextDev,
    youthDevelopmentHistory: [...(player.youthDevelopmentHistory || []), entry],
    careerHistory: [...player.careerHistory, historyEntry],
  };

  return { player: updatedPlayer, entry };
}

// ============================================================================
// QUALITATIVE STAFF DIAGNOSTIC FOR UI (ZERO RAW HIDDEN POTENTIAL!)
// ============================================================================

export interface YouthDevelopmentDiagnostic {
  planLabel: string;
  planShortLabel: string;
  intensityLabel: string;
  compatibility: PlanCompatibilityResult;
  conditionLabel: 'Ótima' | 'Boa' | 'Carga Elevada' | 'Sobrecarga' | 'Lesionado';
  conditionTone: 'emerald' | 'sky' | 'amber' | 'rose';
  recentEvolutionLabel:
    | 'Em Ascensão'
    | 'Evolução Firme'
    | 'Ritmo Discreto'
    | 'Sinais de Estagnação'
    | 'Em Recuperação';
  recentEvolutionTone: 'emerald' | 'sky' | 'slate' | 'amber' | 'rose';
  observedStrengths: string[];
  observedDifficulties: string[];
  competitiveSummary: string;
  staffRecommendations: string[];
  totalInvested: number;
  dev: YouthIndividualDevelopment;
}

export function getYouthDevelopmentDiagnostic(
  player: Player,
  club: Club | null,
  season = 1,
  round = 1,
): YouthDevelopmentDiagnostic {
  const dev = ensureYouthDevelopmentProfile(player, season, round);
  const planSpec = YOUTH_TRAINING_PLANS[dev.currentPlan];
  const intSpec = INTENSITY_LABELS[dev.intensity];
  const compat = evaluatePlanCompatibility(player, dev.currentPlan, dev.intensity, dev.targetProfile);

  const activeInjury = hasActiveInjury(player) ? player.activeInjury : null;
  const activeInjuryRounds = activeInjury?.roundsRemaining ?? 0;

  // Condition & Load qualitative label
  let conditionLabel: YouthDevelopmentDiagnostic['conditionLabel'] = 'Ótima';
  let conditionTone: YouthDevelopmentDiagnostic['conditionTone'] = 'emerald';
  if (activeInjuryRounds > 0) {
    conditionLabel = 'Lesionado';
    conditionTone = 'rose';
  } else if (dev.overloadState === 'esgotado' || dev.overloadState === 'sobrecarga') {
    conditionLabel = 'Sobrecarga';
    conditionTone = 'rose';
  } else if (dev.overloadState === 'atencao') {
    conditionLabel = 'Carga Elevada';
    conditionTone = 'amber';
  } else if (dev.fatigue >= 32) {
    conditionLabel = 'Boa';
    conditionTone = 'sky';
  }

  // Recent evolution qualitative reading (combining in-season progress + last season history)
  const lastSeason = player.youthDevelopmentHistory?.[player.youthDevelopmentHistory.length - 1];
  let recentEvolutionLabel: YouthDevelopmentDiagnostic['recentEvolutionLabel'] = 'Ritmo Discreto';
  let recentEvolutionTone: YouthDevelopmentDiagnostic['recentEvolutionTone'] = 'slate';
  if (activeInjuryRounds > 0) {
    recentEvolutionLabel = 'Em Recuperação';
    recentEvolutionTone = 'amber';
  } else if (dev.stagnationRounds >= 5 || lastSeason?.trend === 'estagnada') {
    recentEvolutionLabel = 'Sinais de Estagnação';
    recentEvolutionTone = 'amber';
  } else if (
    dev.seasonAttributeGainPoints >= 3 ||
    lastSeason?.trend === 'surpresa' ||
    lastSeason?.trend === 'acelerada'
  ) {
    recentEvolutionLabel = 'Em Ascensão';
    recentEvolutionTone = 'emerald';
  } else if (dev.seasonAttributeGainPoints >= 1 || lastSeason?.trend === 'constante') {
    recentEvolutionLabel = 'Evolução Firme';
    recentEvolutionTone = 'sky';
  }

  // Observed strengths & difficulties (qualitative, never revealing raw hidden potential)
  const attrs = player.attributes;
  const relevantKeys = (Object.keys(attrs) as AttributeKey[]).filter((k) =>
    player.position === 'GOL'
      ? k === 'goalkeeping' || k === 'passing' || k === 'vision' || k === 'strength'
      : k !== 'goalkeeping',
  );
  const sortedByVal = [...relevantKeys].sort((a, b) => attrs[b] - attrs[a]);

  const observedStrengths: string[] = [];
  if (sortedByVal[0]) observedStrengths.push(`Destaque em ${ATTRIBUTE_LABELS_PT[sortedByVal[0]].toLowerCase()}`);
  if (sortedByVal[1]) observedStrengths.push(`Boa base em ${ATTRIBUTE_LABELS_PT[sortedByVal[1]].toLowerCase()}`);
  if (player.personality.professionalism >= 72) {
    observedStrengths.push('Alta dedicação na rotina de treinos');
  } else if (dev.continuityRounds >= 8) {
    observedStrengths.push('Regularidade e continuidade no plano atual');
  }

  const observedDifficulties: string[] = [];
  const techAvg = (attrs.passing + attrs.dribbling + attrs.vision) / 3;
  const physAvg = (attrs.pace + attrs.stamina + attrs.strength) / 3;

  if (player.position !== 'GOL' && techAvg >= physAvg + 8) {
    observedDifficulties.push('Qualidade técnica superior à intensidade física exigida');
  } else if (player.position !== 'GOL' && physAvg >= techAvg + 8) {
    observedDifficulties.push('Boa imposição física, mas ainda pede lapidação técnica');
  }

  const weakest = sortedByVal[sortedByVal.length - 1];
  if (weakest && attrs[weakest] < 58) {
    observedDifficulties.push(`Margem a corrigir em ${ATTRIBUTE_LABELS_PT[weakest].toLowerCase()}`);
  }
  if (dev.overloadState === 'sobrecarga' || dev.overloadState === 'esgotado') {
    observedDifficulties.push('Sinais de desgaste físico acumulado');
  }
  if (player.specialTraits?.includes('Inconsistente') || player.personality.consistency < 50) {
    observedDifficulties.push('Oscilação de desempenho entre partidas');
  }
  if (observedDifficulties.length === 0) {
    observedDifficulties.push('Sem gargalos críticos observados no momento');
  }

  // Competitive minutes summary
  const log = dev.competitiveLog;
  let competitiveSummary: string;
  if (log.matches === 0) {
    competitiveSummary =
      round <= 2
        ? 'Temporada juvenil recém-iniciada; aguardando primeiros jogos da categoria.'
        : 'Ainda sem minutos competitivos na época — risco de perder ritmo de jogo.';
  } else {
    const avgMin = Math.round(log.minutes / log.matches);
    const avgR = (log.ratingSum / Math.max(1, log.ratingCount)).toFixed(1).replace('.', ',');
    const rhythm =
      avgMin >= 65
        ? 'Titular frequente'
        : avgMin >= 35
          ? 'Participação rotativa'
          : 'Pouca minutagem';
    competitiveSummary = `${rhythm}: ${log.matches} ${log.matches === 1 ? 'jogo' : 'jogos'} · ${log.minutes} min · nota média ${avgR}`;
  }

  // Actionable coaching recommendations
  const staffRecommendations: string[] = [];
  if (activeInjuryRounds > 0) {
    staffRecommendations.push(
      `Recuperando-se de ${activeInjury?.label || 'lesão'} (${activeInjuryRounds} sem.). Considere Recuperação & Prevenção para evitar recaída.`,
    );
  } else if (dev.overloadState === 'sobrecarga' || dev.overloadState === 'esgotado') {
    staffRecommendations.push(
      'Reduza a carga para Leve ou acione Recuperação & Prevenção antes que a sobrecarga vire lesão.',
    );
  }

  if (compat.level === 'baixa') {
    staffRecommendations.push(`Reveja o plano atual: ${compat.reason}`);
  }

  if (round >= 8 && log.matches > 0 && log.minutes / log.matches < 32) {
    staffRecommendations.push(
      'Atleta atua poucos minutos nesta categoria; jogar com regularidade em um degrau adequado pode acelerar a evolução.',
    );
  }

  if (
    dev.stagnationRounds >= 5 &&
    dev.overloadState === 'ideal' &&
    activeInjuryRounds === 0
  ) {
    staffRecommendations.push(
      'Resposta estagnada nas últimas semanas. Evite gastos extras sem antes ajustar plano ou espaço em campo.',
    );
  }

  if (staffRecommendations.length === 0) {
    if (player.age <= 16 && recentEvolutionLabel === 'Ritmo Discreto') {
      staffRecommendations.push(
        'Processo de maturação ainda em andamento; mantenha continuidade no plano sem forçar carga intensa.',
      );
    } else if (club && club.facilities.youth <= 2) {
      staffRecommendations.push(
        'Estrutura atual limita recuperação semanal; priorize minutos em campo e carga Padrão.',
      );
    } else {
      staffRecommendations.push(
        `Boa aderência ao plano ${planSpec.shortLabel}; manter continuidade favorece consolidação do perfil ${player.playingProfile}.`,
      );
    }
  }

  const totalInvested =
    dev.completedSpecialPrograms.reduce((sum, r) => sum + r.cost, 0) +
    (dev.activeSpecialProgram?.cost ?? 0);

  return {
    planLabel:
      dev.currentPlan === 'funcao_especifica' && dev.targetProfile
        ? `${planSpec.label} (${dev.targetProfile})`
        : planSpec.label,
    planShortLabel: planSpec.shortLabel,
    intensityLabel: intSpec.label,
    compatibility: compat,
    conditionLabel,
    conditionTone,
    recentEvolutionLabel,
    recentEvolutionTone,
    observedStrengths: observedStrengths.slice(0, 3),
    observedDifficulties: observedDifficulties.slice(0, 3),
    competitiveSummary,
    staffRecommendations: staffRecommendations.slice(0, 3),
    totalInvested,
    dev,
  };
}
