import type {
  ActivePersonalLifeEffect,
  Club,
  GameState,
  LegalStatus,
  MaritalStatus,
  NewsArticle,
  PendingBehavioralSituation,
  PersonalEventCategory,
  PersonalEventPrivacyLevel,
  PersonalLifeEventKind,
  PersonalLifeEventRecord,
  Player,
  PlayerPersonalLife,
} from '../types/game';
import { clamp, createSeededRng } from './deterministicRng';
import { createBehavioralNewsArticle, prependNewsArticles } from './newsEngine';
import {
  MAX_PENDING_SITUATIONS,
  MAX_PERSONAL_EVENT_HISTORY,
  getPersonalityTraits,
  deriveCoachRelationStatus,
  hydratePersonalLifeDefaults,
  recordPlayerMemory,
  migrateBehavioralSystemState,
} from './playerBehaviorCore';

/**
 * Personal life events, disclosure readiness, sporting indiscipline,
 * and ultra-rare legal event selection & application.
 */

interface PersonalEventSpec {
  kind: PersonalLifeEventKind;
  category: PersonalEventCategory;
  label: string;
  sentiment: 'positivo' | 'neutro' | 'negativo';
  focusModifier: number;
  moraleModifier: number;
  familyStabilityDelta: number;
  behaviorImpact: number; // subtle impact on trust/conduct
  publicImageDelta: number;
  durationRounds: number;
  defaultPrivacy: PersonalEventPrivacyLevel;
  defaultLegalStatus?: LegalStatus;
  unavailableRounds?: number;
  isDisciplinary?: boolean;
  isExtraordinary?: boolean;
  summary: (player: Player, club: Club, legalStatus?: LegalStatus) => string;
  newsHeadline?: (player: Player, club: Club, legalStatus?: LegalStatus) => string;
  newsSummary?: (player: Player, club: Club, legalStatus?: LegalStatus) => string;
  newsCategory?: NewsArticle['category'];
  newsVerification?: NewsArticle['verificationStatus'];
  situationPrompt?: boolean;
}

export const LEGAL_STATUS_LABELS: Record<LegalStatus, string> = {
  nenhum: 'sem pendência jurídica',
  suspeita: 'sob suspeita (sem confirmação)',
  investigacao: 'sob investigação em curso',
  acusacao: 'formalmente acusado (aguardando julgamento)',
  condenacao: 'condenado judicialmente',
  arquivado: 'caso arquivado (sem condenação)',
};

const PERSONAL_EVENT_SPECS: Record<PersonalLifeEventKind, PersonalEventSpec> = {
  casamento: {
    kind: 'casamento',
    category: 'familia',
    label: 'Casamento recente',
    sentiment: 'positivo',
    focusModifier: 0.015,
    moraleModifier: 3,
    familyStabilityDelta: 10,
    behaviorImpact: 1,
    publicImageDelta: 2,
    durationRounds: 4,
    defaultPrivacy: 'publico',
    summary: (p) => `${p.name} celebrou seu casamento recentemente e vive fase leve fora de campo.`,
    newsHeadline: (p, c) => `Clima leve no CT: ${p.name}, do ${c.shortName}, celebra casamento`,
    newsSummary: (p, c) =>
      `Colegas de elenco e comissão parabenizaram ${p.name} pela cerimônia realizada na folga da semana no ${c.name}.`,
    newsCategory: 'diretoria',
    newsVerification: 'fato_confirmado',
  },
  nascimento_filho: {
    kind: 'nascimento_filho',
    category: 'familia',
    label: 'Nascimento de filho',
    sentiment: 'positivo',
    focusModifier: -0.008, // joy + slight sleep/routine adjustment
    moraleModifier: 4,
    familyStabilityDelta: 12,
    behaviorImpact: 2,
    publicImageDelta: 3,
    durationRounds: 4,
    defaultPrivacy: 'publico',
    summary: (p) =>
      `${p.name} celebrou o nascimento de um filho; está radiante, mas ainda ajustando a rotina de sono e família.`,
    newsHeadline: (p, c) => `Família cresce: ${p.name} comemora nascimento de filho e recebe carinho do ${c.shortName}`,
    newsSummary: (p) =>
      `O atleta recebeu felicitações do vestiário e vive semanas especiais conciliando paternidade e treinamentos.`,
    newsCategory: 'diretoria',
    newsVerification: 'fato_confirmado',
  },
  separacao: {
    kind: 'separacao',
    category: 'familia',
    label: 'Separação pessoal',
    sentiment: 'negativo',
    focusModifier: -0.026,
    moraleModifier: -3,
    familyStabilityDelta: -14,
    behaviorImpact: -1,
    publicImageDelta: 0,
    durationRounds: 4,
    defaultPrivacy: 'privado',
    summary: (p) => `${p.name} atravessa uma separação recente e tenta manter o equilíbrio emocional na rotina do clube.`,
    situationPrompt: true,
  },
  divorcio: {
    kind: 'divorcio',
    category: 'familia',
    label: 'Divórcio formalizado',
    sentiment: 'negativo',
    focusModifier: -0.032,
    moraleModifier: -4,
    familyStabilityDelta: -18,
    behaviorImpact: -2,
    publicImageDelta: -1,
    durationRounds: 5,
    defaultPrivacy: 'privado',
    summary: (p) =>
      `${p.name} concluiu um processo de divórcio e atravessa um período sensível de reorganização familiar e patrimonial.`,
    situationPrompt: true,
  },
  mudanca_residencia: {
    kind: 'mudanca_residencia',
    category: 'moradia',
    label: 'Mudança de residência',
    sentiment: 'neutro',
    focusModifier: -0.006,
    moraleModifier: 1,
    familyStabilityDelta: 3,
    behaviorImpact: 0,
    publicImageDelta: 0,
    durationRounds: 2,
    defaultPrivacy: 'privado',
    summary: (p) => `${p.name} concluiu mudança de residência para ficar mais próximo do CT e da família.`,
  },
  compra_imovel: {
    kind: 'compra_imovel',
    category: 'moradia',
    label: 'Compra do primeiro imóvel',
    sentiment: 'positivo',
    focusModifier: 0.01,
    moraleModifier: 3,
    familyStabilityDelta: 10,
    behaviorImpact: 1,
    publicImageDelta: 0,
    durationRounds: 3,
    defaultPrivacy: 'privado',
    summary: (p, c) =>
      `${p.name} adquiriu seu primeiro imóvel na cidade do ${c.shortName}, consolidando raízes fora de campo.`,
  },
  problema_familiar: {
    kind: 'problema_familiar',
    category: 'familia',
    label: 'Questão familiar',
    sentiment: 'negativo',
    focusModifier: -0.03,
    moraleModifier: -3,
    familyStabilityDelta: -10,
    behaviorImpact: 0,
    publicImageDelta: 0,
    durationRounds: 3,
    defaultPrivacy: 'privado',
    summary: (p) => `${p.name} acompanha uma questão delicada de saúde na família, o que reduz momentaneamente sua concentração.`,
    situationPrompt: true,
  },
  conquista_pessoal: {
    kind: 'conquista_pessoal',
    category: 'pessoal',
    label: 'Conquista pessoal',
    sentiment: 'positivo',
    focusModifier: 0.018,
    moraleModifier: 3,
    familyStabilityDelta: 5,
    behaviorImpact: 2,
    publicImageDelta: 4,
    durationRounds: 3,
    defaultPrivacy: 'publico',
    summary: (p) =>
      p.age <= 20
        ? `${p.name} concluiu uma etapa importante nos estudos e projetos pessoais, demonstrando maturidade.`
        : `${p.name} inaugurou um projeto social na sua comunidade e chegou motivado ao CT.`,
    newsHeadline: (p, c) => `Fora das quatro linhas: ${p.name} destaca-se por iniciativa pessoal no ${c.shortName}`,
    newsSummary: (p) =>
      `O bom momento pessoal de ${p.name} tem refletido positivamente no ambiente de treinos do clube.`,
    newsCategory: 'diretoria',
    newsVerification: 'fato_confirmado',
  },
  dificuldade_financeira: {
    kind: 'dificuldade_financeira',
    category: 'financeiro',
    label: 'Preocupação financeira',
    sentiment: 'negativo',
    focusModifier: -0.022,
    moraleModifier: -2,
    familyStabilityDelta: -7,
    behaviorImpact: -1,
    publicImageDelta: 0,
    durationRounds: 3,
    defaultPrivacy: 'privado',
    summary: (p) => `${p.name} enfrenta pendências financeiras fora de campo e tem buscado reorganizar sua vida pessoal.`,
    situationPrompt: true,
  },
  falecimento_familiar: {
    kind: 'falecimento_familiar',
    category: 'familia',
    label: 'Luto familiar',
    sentiment: 'negativo',
    focusModifier: -0.038,
    moraleModifier: -4,
    familyStabilityDelta: -14,
    behaviorImpact: 0,
    publicImageDelta: 0,
    durationRounds: 3,
    defaultPrivacy: 'clube',
    summary: (p) => `${p.name} enfrenta a perda de um familiar próximo; o clube tem oferecido acolhimento neste momento sensível.`,
    newsHeadline: (p, c) => `Solidariedade no ${c.shortName}: elenco abraça ${p.name} após perda familiar`,
    newsSummary: (p) =>
      `Companheiros e diretoria manifestaram apoio discreto e respeitoso a ${p.name} durante a semana.`,
    newsCategory: 'diretoria',
    newsVerification: 'fato_confirmado',
    situationPrompt: true,
  },
  troca_empresario: {
    kind: 'troca_empresario',
    category: 'carreira',
    label: 'Novo empresário',
    sentiment: 'neutro',
    focusModifier: -0.005,
    moraleModifier: 0,
    familyStabilityDelta: 0,
    behaviorImpact: 0,
    publicImageDelta: 0,
    durationRounds: 2,
    defaultPrivacy: 'publico',
    summary: (p) => `${p.name} passou a ser representado por um novo escritório de agenciamento de carreira.`,
    newsHeadline: (p, c) => `Bastidores do mercado: ${p.name}, do ${c.shortName}, muda de empresário`,
    newsSummary: (p) =>
      `A troca de representação de ${p.name} movimentou os bastidores e pode influenciar conversas futuras sobre carreira.`,
    newsCategory: 'mercado',
    newsVerification: 'fato_confirmado',
  },
  adaptacao_cidade: {
    kind: 'adaptacao_cidade',
    category: 'moradia',
    label: 'Adaptação à cidade',
    sentiment: 'neutro',
    focusModifier: -0.014,
    moraleModifier: -1,
    familyStabilityDelta: -2,
    behaviorImpact: 0,
    publicImageDelta: 0,
    durationRounds: 3,
    defaultPrivacy: 'clube',
    summary: (p, c) =>
      `${p.name} ainda ajusta rotina, idioma e convívio fora do CT na adaptação à cidade do ${c.shortName}.`,
    situationPrompt: true,
  },
  // --- Ocorrências disciplinares e comportamentais raras ---
  flagra_festa: {
    kind: 'flagra_festa',
    category: 'disciplinar',
    label: 'Episódio fora de hora',
    sentiment: 'negativo',
    focusModifier: -0.025,
    moraleModifier: -2,
    familyStabilityDelta: -4,
    behaviorImpact: -5,
    publicImageDelta: -8,
    durationRounds: 2,
    defaultPrivacy: 'imprensa',
    defaultLegalStatus: 'nenhum',
    unavailableRounds: 0,
    isDisciplinary: true,
    isExtraordinary: true,
    summary: (p) =>
      `${p.name} foi visto em evento noturno em horário incompatível com a programação de recuperação e treinos do clube.`,
    newsHeadline: (p, c) => `Bastidores do ${c.shortName}: ${p.name} é alvo de apuração interna por episódio fora de campo`,
    newsSummary: (p) =>
      `A diretoria avalia internamente um relato sobre a presença de ${p.name} em festa às vésperas de compromisso da equipe.`,
    newsCategory: 'diretoria',
    newsVerification: 'especulacao',
    situationPrompt: true,
  },
  problema_alcool_indisciplina: {
    kind: 'problema_alcool_indisciplina',
    category: 'disciplinar',
    label: 'Indisciplina recorrente',
    sentiment: 'negativo',
    focusModifier: -0.036,
    moraleModifier: -4,
    familyStabilityDelta: -8,
    behaviorImpact: -8,
    publicImageDelta: -10,
    durationRounds: 4,
    defaultPrivacy: 'clube',
    defaultLegalStatus: 'nenhum',
    unavailableRounds: 1,
    isDisciplinary: true,
    isExtraordinary: true,
    summary: (p) =>
      `${p.name} acumulou atrasos e sinais de desgaste extracampo ligados a consumo excessivo de álcool, exigindo acompanhamento interno.`,
    situationPrompt: true,
  },
  infracao_transito: {
    kind: 'infracao_transito',
    category: 'disciplinar',
    label: 'Infração de trânsito',
    sentiment: 'negativo',
    focusModifier: -0.028,
    moraleModifier: -3,
    familyStabilityDelta: -6,
    behaviorImpact: -6,
    publicImageDelta: -14,
    durationRounds: 3,
    defaultPrivacy: 'imprensa',
    defaultLegalStatus: 'investigacao',
    unavailableRounds: 1,
    isDisciplinary: true,
    isExtraordinary: true,
    summary: (p, _c, legalStatus = 'investigacao') =>
      `${p.name} se envolveu em ocorrência de trânsito (${LEGAL_STATUS_LABELS[legalStatus]}). O caso segue em apuração pelas autoridades competentes.`,
    newsHeadline: (p, c) => `${c.shortName} acompanha ocorrência de trânsito envolvendo ${p.name}`,
    newsSummary: (p, _c, legalStatus = 'investigacao') =>
      `Segundo informações oficiais, o episódio está ${LEGAL_STATUS_LABELS[legalStatus]}. O clube aguarda o desfecho antes de novas definições.`,
    newsCategory: 'diretoria',
    newsVerification: 'especulacao',
    situationPrompt: true,
  },
  ocorrencia_criminal: {
    kind: 'ocorrencia_criminal',
    category: 'disciplinar',
    label: 'Ocorrência jurídica',
    sentiment: 'negativo',
    focusModifier: -0.045,
    moraleModifier: -5,
    familyStabilityDelta: -12,
    behaviorImpact: -10,
    publicImageDelta: -22,
    durationRounds: 6,
    defaultPrivacy: 'publico',
    defaultLegalStatus: 'investigacao',
    unavailableRounds: 3,
    isDisciplinary: true,
    isExtraordinary: true,
    summary: (p, _c, legalStatus = 'investigacao') =>
      `${p.name} figura em ocorrência jurídica (${LEGAL_STATUS_LABELS[legalStatus]}). Presume-se inocência até decisão judicial definitiva.`,
    newsHeadline: (p, c, legalStatus = 'investigacao') =>
      `Nota oficial: ${c.shortName} monitora situação jurídica de ${p.name} (${legalStatus === 'condenacao' ? 'condenação' : 'apuração'})`,
    newsSummary: (p, _c, legalStatus = 'investigacao') =>
      `O caso envolvendo ${p.name} encontra-se ${LEGAL_STATUS_LABELS[legalStatus]}. O clube adotou postura cautelosa e institucional.`,
    newsCategory: 'diretoria',
    newsVerification: 'especulacao',
    situationPrompt: true,
  },
  agressao_violencia: {
    kind: 'agressao_violencia',
    category: 'disciplinar',
    label: 'Caso grave de agressão',
    sentiment: 'negativo',
    focusModifier: -0.048,
    moraleModifier: -5,
    familyStabilityDelta: -18,
    behaviorImpact: -12,
    publicImageDelta: -28,
    durationRounds: 6,
    defaultPrivacy: 'publico',
    defaultLegalStatus: 'investigacao',
    unavailableRounds: 4,
    isDisciplinary: true,
    isExtraordinary: true,
    summary: (p, _c, legalStatus = 'investigacao') =>
      `${p.name} foi citado em relato de agressão/violência (${LEGAL_STATUS_LABELS[legalStatus]}). O clube acompanha com rigor e respeito ao devido processo legal.`,
    newsHeadline: (p, c, legalStatus = 'investigacao') =>
      `${c.shortName} se pronuncia sobre relato envolvendo ${p.name} (${legalStatus === 'condenacao' ? 'decisão judicial' : 'investigação'})`,
    newsSummary: (p, _c, legalStatus = 'investigacao') =>
      `A situação encontra-se ${LEGAL_STATUS_LABELS[legalStatus]}. O departamento jurídico e a diretoria tratam o caso com discrição e responsabilidade.`,
    newsCategory: 'diretoria',
    newsVerification: 'especulacao',
    situationPrompt: true,
  },
  conflito_publico: {
    kind: 'conflito_publico',
    category: 'disciplinar',
    label: 'Conflito público',
    sentiment: 'negativo',
    focusModifier: -0.026,
    moraleModifier: -3,
    familyStabilityDelta: -5,
    behaviorImpact: -6,
    publicImageDelta: -12,
    durationRounds: 3,
    defaultPrivacy: 'imprensa',
    defaultLegalStatus: 'nenhum',
    unavailableRounds: 0,
    isDisciplinary: true,
    isExtraordinary: true,
    summary: (p) =>
      `${p.name} se envolveu em discussão pública fora do ambiente do clube, gerando repercussão negativa moderada.`,
    newsHeadline: (p, c) => `Diretoria do ${c.shortName} conversa com ${p.name} após conflito em público`,
    newsSummary: (p) =>
      `O clube optou por tratar o episódio de maneira interna e reforçou diretrizes de conduta com o elenco.`,
    newsCategory: 'diretoria',
    newsVerification: 'especulacao',
    situationPrompt: true,
  },
};

export interface PersonalDisclosureReadiness {
  willShareSpontaneously: boolean;
  acceptsConversation: boolean;
  opennessLevel: 'aberto' | 'cauteloso' | 'reservado' | 'recusa';
  preferredConfidant: 'ceo' | 'empresario' | 'familia' | 'companheiros' | 'ninguem';
  reactionTone: 'gratidao' | 'confianca' | 'desconforto' | 'irritacao' | 'defensivo' | 'fechado';
  disclosureSummary: string;
  refusalReason?: string;
}

/**
 * Evaluates how a player reacts to discussing a personal or disciplinary event with the CEO,
 * driven strictly by existing personality traits, coach/club trust, and relationship history.
 */
export function evaluatePersonalDisclosureReadiness(
  player: Player,
  eventKind: PersonalLifeEventKind,
  context?: { privacy?: PersonalEventPrivacyLevel },
): PersonalDisclosureReadiness {
  const traits = getPersonalityTraits(player);
  const spec = PERSONAL_EVENT_SPECS[eventKind];
  const trust = player.behavior?.coachRelation.trust ?? 62;
  const brokenPromises = (player.behavior?.memories || []).filter(
    (m) => m.kind === 'promessa_quebrada',
  ).length;

  const sensitivityBonus =
    eventKind === 'dificuldade_financeira' ||
    eventKind === 'separacao' ||
    eventKind === 'divorcio'
      ? -14
      : eventKind === 'problema_familiar' || eventKind === 'falecimento_familiar'
        ? -6
        : spec.isDisciplinary
          ? -18
          : 6;

  // Composite openness driven by personality + trust + history
  const opennessScore =
    traits.sociability * 0.32 +
    traits.loyalty * 0.2 +
    traits.composure * 0.14 +
    trust * 0.34 -
    traits.vanity * 0.16 -
    brokenPromises * 10 +
    sensitivityBonus;

  const effectivePrivacy = context?.privacy ?? spec.defaultPrivacy;

  // Preferred confidant
  let preferredConfidant: PersonalDisclosureReadiness['preferredConfidant'];
  if (opennessScore >= 68 && trust >= 65) {
    preferredConfidant = 'ceo';
  } else if (
    eventKind === 'dificuldade_financeira' ||
    eventKind === 'troca_empresario' ||
    (traits.vanity >= 68 && trust < 58)
  ) {
    preferredConfidant = 'empresario';
  } else if (traits.sociability >= 68 && !spec.isDisciplinary) {
    preferredConfidant = 'companheiros';
  } else if (traits.sociability < 42 && trust < 48) {
    preferredConfidant = 'ninguem';
  } else {
    preferredConfidant = 'familia';
  }

  // Voluntary spontaneous sharing (only if club-known or positive/open)
  const willShareSpontaneously =
    spec.isDisciplinary
      ? effectivePrivacy === 'imprensa' || effectivePrivacy === 'publico'
      : opennessScore >= 60 && trust >= 58;

  // Refusal only happens for private/sensitive personal topics when player is reserved/distrustful
  const canRefuse = !spec.isDisciplinary && (effectivePrivacy === 'privado' || spec.sentiment === 'negativo');
  const refusesConversation =
    canRefuse && (opennessScore < 34 || (traits.sociability <= 38 && trust < 45));

  if (refusesConversation) {
    const reactionTone = traits.temperament <= 44 ? 'irritacao' : 'fechado';
    return {
      willShareSpontaneously: false,
      acceptsConversation: false,
      opennessLevel: 'recusa',
      preferredConfidant,
      reactionTone,
      disclosureSummary: `Prefere manter o assunto restrito (${preferredConfidant === 'empresario' ? 'com seu empresário' : preferredConfidant === 'familia' ? 'em família' : 'para si'}).`,
      refusalReason:
        reactionTone === 'irritacao'
          ? `${player.name} demonstrou incômodo com a abordagem e disse que não quer misturar sua vida particular com o clube.`
          : `${player.name} agradeceu a atenção de forma reservada, mas preferiu não conversar sobre esse assunto pessoal no momento.`,
    };
  }

  if (opennessScore >= 62) {
    return {
      willShareSpontaneously,
      acceptsConversation: true,
      opennessLevel: 'aberto',
      preferredConfidant,
      reactionTone: spec.isDisciplinary ? 'confianca' : trust >= 70 ? 'gratidao' : 'confianca',
      disclosureSummary: 'Está disposto a conversar abertamente e compartilhar como o momento afeta sua rotina.',
    };
  }

  if (opennessScore >= 48) {
    return {
      willShareSpontaneously,
      acceptsConversation: true,
      opennessLevel: 'cauteloso',
      preferredConfidant,
      reactionTone: spec.isDisciplinary
        ? traits.temperament <= 45
          ? 'defensivo'
          : 'desconforto'
        : 'desconforto',
      disclosureSummary: 'Aceita ouvir o clube, mas revela apenas o essencial e mantém parte da situação em reserva.',
    };
  }

  return {
    willShareSpontaneously: false,
    acceptsConversation: true,
    opennessLevel: 'reservado',
    preferredConfidant,
    reactionTone: traits.temperament <= 44 ? 'irritacao' : spec.isDisciplinary ? 'defensivo' : 'fechado',
    disclosureSummary: 'Responde de forma econômica e evita aprofundar detalhes pessoais com a diretoria.',
  };
}

export function pickEligiblePersonalEvent(
  player: Player,
  _club: Club,
  season: number,
  rng: () => number,
): PersonalLifeEventKind | null {
  const life = player.behavior?.personalLife;
  if (!life) return null;

  const candidates: Array<{ kind: PersonalLifeEventKind; weight: number }> = [];
  const history = life.eventHistory || [];
  const hasRecentKind = (kind: PersonalLifeEventKind, minSeasons: number) =>
    history.some((h) => h.kind === kind && season - h.season < minSeasons);

  if (life.cityAdaptation < 64 && !player.isHomegrown && !hasRecentKind('adaptacao_cidade', 1)) {
    candidates.push({ kind: 'adaptacao_cidade', weight: 18 });
  }

  // Casamento: never if already casado, never repeat within 2 seasons
  const canMarry =
    player.age >= 21 &&
    (life.maritalStatus === 'relacionamento' ||
      (life.maritalStatus === 'solteiro' && player.age >= 24) ||
      (life.maritalStatus === 'divorciado' && player.age >= 26)) &&
    (life.lastMarriageSeason === undefined || season - life.lastMarriageSeason >= 2);
  if (canMarry) {
    const marryWeight = (life.marriageCount ?? 0) > 0 ? 5 : 13;
    candidates.push({ kind: 'casamento', weight: marryWeight });
  }

  // Nascimento de filho: realistic age range, cap, and cooldown
  if (
    player.age >= 20 &&
    player.age <= 37 &&
    life.childrenCount < 4 &&
    (life.maritalStatus === 'casado' || life.maritalStatus === 'relacionamento') &&
    (life.lastBirthSeason === undefined || season - life.lastBirthSeason >= 1)
  ) {
    candidates.push({ kind: 'nascimento_filho', weight: life.maritalStatus === 'casado' ? 14 : 7 });
  }

  // Separação vs Divórcio: strictly distinct transitions
  if (player.age >= 21 && (life.maritalStatus === 'casado' || life.maritalStatus === 'relacionamento')) {
    candidates.push({
      kind: 'separacao',
      weight: life.familyStability < 55 ? 10 : 5,
    });
  }
  if (
    life.maritalStatus === 'separado' &&
    (life.lastSeparationSeason === undefined || season - life.lastSeparationSeason >= 0)
  ) {
    candidates.push({ kind: 'divorcio', weight: 9 });
  }

  // Moradia: compra de imóvel ONLY if player does NOT already own property (prevent repeat!)
  if (player.age >= 21 && player.squadLevel !== 'youth' && !life.ownsProperty && player.wage >= 60_000) {
    candidates.push({ kind: 'compra_imovel', weight: 10 });
  }

  if (player.age >= 18) {
    if (!hasRecentKind('mudanca_residencia', 1)) {
      candidates.push({ kind: 'mudanca_residencia', weight: 10 });
    }
    if (!hasRecentKind('conquista_pessoal', 1)) {
      candidates.push({ kind: 'conquista_pessoal', weight: 14 });
    }
    if (!hasRecentKind('problema_familiar', 1)) {
      candidates.push({ kind: 'problema_familiar', weight: 8 });
    }
  } else {
    // Youth under 18: respectful, age-appropriate milestones
    if (!hasRecentKind('conquista_pessoal', 1)) {
      candidates.push({ kind: 'conquista_pessoal', weight: 20 });
    }
    if (!hasRecentKind('adaptacao_cidade', 1)) {
      candidates.push({ kind: 'adaptacao_cidade', weight: 12 });
    }
    if (!hasRecentKind('problema_familiar', 1)) {
      candidates.push({ kind: 'problema_familiar', weight: 7 });
    }
  }

  if (
    player.age >= 20 &&
    player.squadLevel !== 'youth' &&
    player.wage < 260_000 &&
    !hasRecentKind('dificuldade_financeira', 2)
  ) {
    candidates.push({ kind: 'dificuldade_financeira', weight: 5 });
  }
  if (player.age >= 19 && !hasRecentKind('falecimento_familiar', 2)) {
    candidates.push({ kind: 'falecimento_familiar', weight: 3 });
  }
  if (
    player.age >= 18 &&
    player.squadLevel !== 'youth' &&
    !hasRecentKind('troca_empresario', 2)
  ) {
    candidates.push({ kind: 'troca_empresario', weight: 7 });
  }

  const total = candidates.reduce((s, c) => s + c.weight, 0);
  if (total <= 0) return null;
  let roll = rng() * total;
  for (const c of candidates) {
    roll -= c.weight;
    if (roll <= 0) return c.kind;
  }
  return candidates[candidates.length - 1].kind;
}


/**
 * Rare selector for sporting/behavioral occurrences (parties, alcohol/lateness, public conflicts,
 * traffic offenses). Personality traits are NOT used as indicators of criminality.
 * Prior disciplinary history may contribute to recurring sporting indiscipline.
 */
export function pickEligibleDisciplinaryEvent(
  player: Player,
  season: number,
  rng: () => number,
): { kind: PersonalLifeEventKind; legalStatus: LegalStatus; privacy: PersonalEventPrivacyLevel } | null {
  if (player.age < 18 || player.squadLevel === 'youth') return null;
  const life = player.behavior?.personalLife;
  if (!life || life.activeEffect) return null;

  const traits = getPersonalityTraits(player);
  const priorIncidents = life.disciplinaryIncidentsCount ?? 0;

  // Cooldown: at most 1 sporting disciplinary occurrence per season per player
  const history = life.eventHistory || [];
  const hadDisciplinaryThisSeason = history.some(
    (h) => h.category === 'disciplinar' && h.season === season,
  );
  if (hadDisciplinaryThisSeason) return null;

  const candidates: Array<{
    kind: PersonalLifeEventKind;
    weight: number;
    legalStatus: LegalStatus;
    privacy: PersonalEventPrivacyLevel;
  }> = [];

  // Sporting indiscipline may reflect prior history or low sporting professionalism/discipline
  if (priorIncidents >= 1 || traits.discipline <= 48 || traits.professionalism <= 50) {
    candidates.push({
      kind: 'flagra_festa',
      weight: priorIncidents >= 1 ? 45 : 32,
      legalStatus: 'nenhum',
      privacy: rng() < 0.65 ? 'imprensa' : 'clube',
    });
  }
  if (priorIncidents >= 1 && (traits.discipline <= 45 || traits.professionalism <= 48)) {
    candidates.push({
      kind: 'problema_alcool_indisciplina',
      weight: 18,
      legalStatus: 'nenhum',
      privacy: 'clube',
    });
  }
  if (traits.temperament <= 44 || priorIncidents >= 1) {
    candidates.push({
      kind: 'conflito_publico',
      weight: 22,
      legalStatus: 'nenhum',
      privacy: rng() < 0.6 ? 'imprensa' : 'publico',
    });
  }
  // Traffic offense: independent low-weight possibility for adult senior players (no crime profiling)
  if (rng() < 0.25) {
    candidates.push({
      kind: 'infracao_transito',
      weight: 6,
      legalStatus: rng() < 0.5 ? 'suspeita' : 'investigacao',
      privacy: 'imprensa',
    });
  }

  const total = candidates.reduce((s, c) => s + c.weight, 0);
  if (total <= 0) return null;
  let roll = rng() * total;
  for (const c of candidates) {
    roll -= c.weight;
    if (roll <= 0) {
      return { kind: c.kind, legalStatus: c.legalStatus, privacy: c.privacy };
    }
  }
  const last = candidates[candidates.length - 1];
  return { kind: last.kind, legalStatus: last.legalStatus, privacy: last.privacy };
}

/**
 * Extremely rare selector for serious legal occurrences.
 * Explicitly does NOT use temperament, professionalism, or discipline as indicators of
 * propensity for criminality or domestic violence. Always starts as 'suspeita' or 'investigacao'
 * (never 'condenacao') and avoids repeating on the same player.
 */
export function pickUltraRareLegalEvent(
  players: Player[],
  season: number,
  rng: () => number,
): { player: Player; kind: PersonalLifeEventKind; legalStatus: LegalStatus; privacy: PersonalEventPrivacyLevel } | null {
  const eligible = players.filter((p) => {
    if (p.age < 18 || p.squadLevel === 'youth') return false;
    const life = p.behavior?.personalLife;
    if (!life || life.activeEffect) return false;
    if (life.activeLegalStatus && life.activeLegalStatus !== 'nenhum') return false;
    const hadLegalBefore = (life.eventHistory || []).some(
      (h) => h.kind === 'ocorrencia_criminal' || h.kind === 'agressao_violencia',
    );
    if (hadLegalBefore) return false;
    const hadDisciplinaryThisSeason = (life.eventHistory || []).some(
      (h) => h.category === 'disciplinar' && h.season === season,
    );
    return !hadDisciplinaryThisSeason;
  });

  if (eligible.length === 0) return null;
  const chosen = eligible[Math.floor(rng() * eligible.length)];
  const kind: PersonalLifeEventKind = rng() < 0.72 ? 'ocorrencia_criminal' : 'agressao_violencia';
  const legalStatus: LegalStatus = rng() < 0.65 ? 'suspeita' : 'investigacao';
  const privacy: PersonalEventPrivacyLevel = legalStatus === 'suspeita' ? 'imprensa' : 'publico';
  return { player: chosen, kind, legalStatus, privacy };
}

/**
 * Applies a personal or rare disciplinary event deterministically to a player,
 * enforcing state-transition consistency, privacy rules for news, and memory recording.
 */
export function applyPersonalLifeEvent(
  state: GameState,
  playerId: string,
  evKind: PersonalLifeEventKind,
  options?: {
    round?: number;
    privacy?: PersonalEventPrivacyLevel;
    legalStatus?: LegalStatus;
    force?: boolean;
  },
): {
  state: GameState;
  applied: boolean;
  reason?: string;
  newsArticle?: NewsArticle;
  situation?: PendingBehavioralSituation;
} {
  const migrated = migrateBehavioralSystemState(state);
  const player = migrated.players[playerId];
  const userClub = migrated.clubs[migrated.userClubId];
  if (!player || !player.behavior || !userClub) {
    return { state: migrated, applied: false, reason: 'Atleta indisponível.' };
  }

  const prevLife = hydratePersonalLifeDefaults(player.behavior.personalLife);
  const round = options?.round ?? migrated.currentRound;
  const season = migrated.season;

  // Anti-contradiction guards (even when called directly)
  if (evKind === 'casamento' && prevLife.maritalStatus === 'casado') {
    return { state: migrated, applied: false, reason: 'Atleta já está casado.' };
  }
  if (evKind === 'compra_imovel' && prevLife.ownsProperty && !options?.force) {
    return { state: migrated, applied: false, reason: 'Atleta já possui imóvel próprio.' };
  }
  if (evKind === 'separacao' && prevLife.maritalStatus !== 'casado' && prevLife.maritalStatus !== 'relacionamento') {
    return { state: migrated, applied: false, reason: 'Transição de separação incompatível com o estado civil atual.' };
  }
  if (evKind === 'divorcio' && prevLife.maritalStatus !== 'separado' && prevLife.maritalStatus !== 'casado') {
    return { state: migrated, applied: false, reason: 'Transição de divórcio incompatível com o estado civil atual.' };
  }

  const spec = PERSONAL_EVENT_SPECS[evKind];
  const privacy = options?.privacy ?? spec.defaultPrivacy;
  const legalStatus: LegalStatus = options?.legalStatus ?? spec.defaultLegalStatus ?? 'nenhum';
  const summary = spec.summary(player, userClub, legalStatus);

  const isLegalEvent =
    evKind === 'ocorrencia_criminal' ||
    evKind === 'agressao_violencia' ||
    evKind === 'infracao_transito';

  const unavailableRounds =
    legalStatus === 'arquivado'
      ? 0
      : evKind === 'ocorrencia_criminal' || evKind === 'agressao_violencia'
        ? legalStatus === 'condenacao'
          ? 8
          : legalStatus === 'acusacao'
            ? 1
            : 0
        : evKind === 'infracao_transito'
          ? legalStatus === 'condenacao'
            ? 2
            : legalStatus === 'acusacao'
              ? 1
              : 0
          : spec.unavailableRounds ?? 0;

  // Protect against premature reputational, behavioral, family, focus, or sporting penalties before confirmation
  const legalScale =
    !isLegalEvent || legalStatus === 'nenhum' || legalStatus === 'condenacao'
      ? 1
      : legalStatus === 'acusacao'
        ? 0.35
        : legalStatus === 'investigacao'
          ? 0.15
          : 0; // 'suspeita' and 'arquivado': no reputational/trust penalty

  const focusScale =
    !isLegalEvent || legalStatus === 'nenhum' || legalStatus === 'condenacao'
      ? 1
      : legalStatus === 'acusacao'
        ? 0.5
        : legalStatus === 'investigacao'
          ? 0.25
          : legalStatus === 'suspeita'
            ? 0.1
            : 0;

  const familyScale =
    !isLegalEvent || legalStatus === 'nenhum' || legalStatus === 'condenacao'
      ? 1
      : legalStatus === 'acusacao'
        ? 0.5
        : legalStatus === 'investigacao'
          ? 0.25
          : 0;

  const effectivePublicImageDelta = Math.round(spec.publicImageDelta * legalScale);
  // No trust loss during unconfirmed suspicion/investigation/dismissal
  const effectiveBehaviorImpact =
    isLegalEvent && (legalStatus === 'suspeita' || legalStatus === 'investigacao' || legalStatus === 'arquivado')
      ? 0
      : Math.round(spec.behaviorImpact * legalScale);
  const effectiveFocusModifier = Number((spec.focusModifier * focusScale).toFixed(4));
  const effectiveFamilyStabilityDelta = Math.round(spec.familyStabilityDelta * familyScale);
  const effectiveMoraleModifier =
    !isLegalEvent || legalStatus === 'nenhum' || legalStatus === 'condenacao'
      ? spec.moraleModifier
      : legalStatus === 'acusacao'
        ? Math.max(spec.moraleModifier, -3)
        : legalStatus === 'investigacao'
          ? Math.max(spec.moraleModifier, -2)
          : legalStatus === 'suspeita'
            ? -1
            : 0;

  const activeEffect: ActivePersonalLifeEffect = {
    kind: evKind,
    label: spec.label,
    summary,
    sentiment: legalStatus === 'arquivado' ? 'neutro' : spec.sentiment,
    focusModifier: effectiveFocusModifier,
    moraleModifier: effectiveMoraleModifier,
    roundsRemaining: legalStatus === 'arquivado' ? 0 : Math.max(spec.durationRounds, unavailableRounds),
    startedSeason: season,
    startedRound: round,
    category: spec.category,
    privacy,
    legalStatus,
    familyStabilityImpact: effectiveFamilyStabilityDelta,
    behaviorImpact: effectiveBehaviorImpact,
    publicImageImpact: effectivePublicImageDelta,
    unavailableRoundsRemaining: unavailableRounds > 0 ? unavailableRounds : undefined,
  };

  const nextMarital: MaritalStatus =
    evKind === 'casamento'
      ? 'casado'
      : evKind === 'separacao'
        ? 'separado'
        : evKind === 'divorcio'
          ? 'divorciado'
          : prevLife.maritalStatus;

  const nextOwnsProperty = evKind === 'compra_imovel' ? true : prevLife.ownsProperty;
  const nextPropertyCount =
    evKind === 'compra_imovel' ? (prevLife.propertyCount ?? 0) + 1 : prevLife.propertyCount ?? 0;

  const record: PersonalLifeEventRecord = {
    id: `ple_${season}_${round}_${player.id}_${evKind}`,
    kind: evKind,
    category: spec.category,
    season,
    round,
    summary,
    privacy,
    legalStatus: legalStatus !== 'nenhum' ? legalStatus : undefined,
  };
  const nextHistory = [record, ...(prevLife.eventHistory || [])].slice(0, MAX_PERSONAL_EVENT_HISTORY);

  // Only confirmed sporting indiscipline or judicial conviction increments disciplinaryIncidentsCount
  const confirmedDisciplinaryIncident =
    Boolean(spec.isDisciplinary) && (legalStatus === 'nenhum' || legalStatus === 'condenacao');

  const nextLife: PlayerPersonalLife = {
    ...prevLife,
    maritalStatus: nextMarital,
    hasChildren: evKind === 'nascimento_filho' ? true : prevLife.hasChildren,
    childrenCount:
      evKind === 'nascimento_filho' ? prevLife.childrenCount + 1 : prevLife.childrenCount,
    cityAdaptation:
      evKind === 'compra_imovel'
        ? clamp(prevLife.cityAdaptation + 8, 0, 100)
        : evKind === 'mudanca_residencia'
          ? clamp(prevLife.cityAdaptation + 5, 0, 100)
          : prevLife.cityAdaptation,
    familyStability: clamp(prevLife.familyStability + effectiveFamilyStabilityDelta, 10, 100),
    activeEffect: legalStatus === 'arquivado' ? null : activeEffect,
    lastEventSeason: season,
    lastEventRound: round,
    recentEventSummary: summary,
    ownsProperty: nextOwnsProperty,
    propertyCount: nextPropertyCount,
    marriageCount:
      evKind === 'casamento' ? (prevLife.marriageCount ?? 0) + 1 : prevLife.marriageCount ?? 0,
    lastMarriageSeason: evKind === 'casamento' ? season : prevLife.lastMarriageSeason,
    lastSeparationSeason: evKind === 'separacao' ? season : prevLife.lastSeparationSeason,
    lastBirthSeason: evKind === 'nascimento_filho' ? season : prevLife.lastBirthSeason,
    publicImage: clamp((prevLife.publicImage ?? 75) + effectivePublicImageDelta, 10, 100),
    eventHistory: nextHistory,
    disciplinaryIncidentsCount: confirmedDisciplinaryIncident
      ? (prevLife.disciplinaryIncidentsCount ?? 0) + 1
      : prevLife.disciplinaryIncidentsCount ?? 0,
    activeLegalStatus: legalStatus !== 'nenhum' ? legalStatus : prevLife.activeLegalStatus ?? 'nenhum',
  };

  const nextCoachRel = { ...player.behavior.coachRelation };
  if (effectiveBehaviorImpact !== 0) {
    nextCoachRel.trust = clamp(nextCoachRel.trust + effectiveBehaviorImpact, 5, 100);
    if (spec.isDisciplinary && (legalStatus === 'nenhum' || legalStatus === 'condenacao')) {
      nextCoachRel.respect = clamp(
        nextCoachRel.respect + Math.round(effectiveBehaviorImpact * 0.5),
        5,
        100,
      );
    }
    const derived = deriveCoachRelationStatus(nextCoachRel);
    nextCoachRel.status = derived.status;
    nextCoachRel.statusLabel = derived.statusLabel;
  }

  let updatedPlayer: Player = {
    ...player,
    morale: clamp(player.morale + effectiveMoraleModifier, 18, 99),
    behavior: {
      ...player.behavior,
      coachRelation: nextCoachRel,
      personalLife: nextLife,
      currentSituationTag: legalStatus === 'arquivado' ? 'Integrado ao grupo' : spec.label,
    },
  };

  let nextNegotiations = migrated.negotiations ? { ...migrated.negotiations } : undefined;
  if (evKind === 'troca_empresario' && nextNegotiations) {
    const allAgents = Object.values(nextNegotiations.agents || {});
    const otherAgents = allAgents.filter((a) => a.id !== updatedPlayer.agentId);
    if (otherAgents.length > 0) {
      const rng = createSeededRng(`agent_swap_${migrated.worldSeed || 1}_${season}_${round}_${player.id}`);
      const newAgent = otherAgents[Math.floor(rng() * otherAgents.length)];
      updatedPlayer = { ...updatedPlayer, agentId: newAgent.id };
      nextNegotiations = {
        ...nextNegotiations,
        playerAgentMap: {
          ...(nextNegotiations.playerAgentMap || {}),
          [updatedPlayer.id]: newAgent.id,
        },
      };
    }
  }

  updatedPlayer = recordPlayerMemory(updatedPlayer, {
    id: `mem_life_${season}_${round}_${player.id}_${evKind}`,
    season,
    round,
    kind: spec.isDisciplinary ? 'conflito' : 'vida_pessoal',
    summary,
    sentiment: spec.sentiment,
    impactWeight:
      evKind === 'falecimento_familiar' ||
      evKind === 'nascimento_filho' ||
      evKind === 'ocorrencia_criminal' ||
      evKind === 'agressao_violencia'
        ? 9
        : 6,
  });

  // Strict privacy rule: ONLY 'imprensa' or 'publico' events may become NewsArticles!
  let newsArticle: NewsArticle | undefined;
  if (
    (privacy === 'imprensa' || privacy === 'publico') &&
    spec.newsHeadline &&
    spec.newsSummary
  ) {
    newsArticle = createBehavioralNewsArticle({
      id: `news_life_${season}_${round}_${player.id}_${evKind}`,
      season,
      round,
      category: spec.newsCategory ?? (evKind === 'troca_empresario' ? 'mercado' : 'diretoria'),
      headline: spec.newsHeadline(updatedPlayer, userClub, legalStatus),
      summary: spec.newsSummary(updatedPlayer, userClub, legalStatus),
      relatedClubId: userClub.id,
      relatedPlayerId: updatedPlayer.id,
      privacy,
      verificationStatus:
        legalStatus === 'condenacao'
          ? 'fato_confirmado'
          : legalStatus === 'suspeita' || legalStatus === 'investigacao'
            ? 'especulacao'
            : spec.newsVerification,
    });
  }

  // Spontaneous CEO situation respects player personality & disclosure readiness
  const readiness = evaluatePersonalDisclosureReadiness(updatedPlayer, evKind, { privacy });
  let situation: PendingBehavioralSituation | undefined;
  if (spec.situationPrompt && (readiness.willShareSpontaneously || spec.isDisciplinary)) {
    situation = {
      id: `sit_life_${season}_${round}_${player.id}_${evKind}`,
      targetType: 'player',
      entityId: updatedPlayer.id,
      entityName: updatedPlayer.name,
      entitySubtitle:
        updatedPlayer.squadLevel === 'youth'
          ? `Base · ${updatedPlayer.position}`
          : `${updatedPlayer.position} · ${updatedPlayer.age} anos`,
      kind: spec.isDisciplinary ? 'ocorrencia_disciplinar' : 'vida_pessoal',
      urgency:
        evKind === 'falecimento_familiar' ||
        evKind === 'ocorrencia_criminal' ||
        evKind === 'agressao_violencia'
          ? 'alta'
          : 'media',
      headline: spec.isDisciplinary
        ? `Acompanhamento interno: ${updatedPlayer.name} (${spec.label})`
        : `Momento pessoal: ${updatedPlayer.name} (${spec.label})`,
      summary,
      createdSeason: season,
      createdRound: round,
      expiresRound: migrated.currentRound + 3,
      resolved: false,
    };
  }

  const nextNewsFeed = newsArticle
    ? prependNewsArticles(migrated.newsFeed, [newsArticle])
    : migrated.newsFeed;
  const nextBehaviorSystem = migrated.behaviorSystem
    ? {
        ...migrated.behaviorSystem,
        pendingSituations: situation
          ? [
              situation,
              ...migrated.behaviorSystem.pendingSituations.filter((s) => s.id !== situation!.id),
            ].slice(0, MAX_PENDING_SITUATIONS)
          : migrated.behaviorSystem.pendingSituations,
        processedEventIds: newsArticle
          ? Array.from(new Set([...migrated.behaviorSystem.processedEventIds, newsArticle.id])).slice(-80)
          : migrated.behaviorSystem.processedEventIds,
      }
    : undefined;

  return {
    state: {
      ...migrated,
      players: {
        ...migrated.players,
        [updatedPlayer.id]: updatedPlayer,
      },
      negotiations: nextNegotiations,
      newsFeed: nextNewsFeed,
      behaviorSystem: nextBehaviorSystem,
    },
    applied: true,
    newsArticle,
    situation,
  };
}
