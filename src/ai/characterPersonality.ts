import type {
  ClubEmployee,
  ClubSportingDirector,
  ClubStaffCoach,
  NewsOutlet,
  OwnerProfile,
  Player,
  PlayerAgent,
} from '../types/game';
import type { CharacterPersonalityProfile } from './types';

function describeTraitLevel(value: number, lowLabel: string, midLabel: string, highLabel: string): string {
  if (value >= 75) return highLabel;
  if (value <= 42) return lowLabel;
  return midLabel;
}

/**
 * Builds a normalized personality representation directly from an existing Player entity.
 * Uses only attributes already present in Player.personality & Player.ambition.
 */
export function buildPlayerPersonalityProfile(player: Player): CharacterPersonalityProfile {
  const p = player.personality;
  const leadership = p.leadership ?? 55;
  const vanity = p.vanity ?? 50;
  const resilience = p.resilience ?? p.composure ?? 60;
  const sociability = p.sociability ?? 60;
  const discipline = p.discipline ?? p.professionalism;
  const competitiveness = p.competitiveness ?? p.ambition;

  const traits: Record<string, string | number> = {
    arquetipo: p.archetype,
    profissionalismo: describeTraitLevel(p.professionalism, 'Relaxado', 'Profissional', 'Exemplar'),
    ambicao: describeTraitLevel(p.ambition, 'Comedido', 'Ambicioso', 'Muito ambicioso'),
    lealdade: describeTraitLevel(p.loyalty, 'Pragmático/Móvel', 'Comprometido', 'Forte identificação com o clube'),
    temperamento: describeTraitLevel(p.temperament, 'Explosivo/Reativo', 'Equilibrado', 'Frio e controlado'),
    lideranca: describeTraitLevel(leadership, 'Discreto', 'Respeitado', 'Voz ativa no vestiário'),
    vaidade: describeTraitLevel(vanity, 'Humilde', 'Orgulhoso', 'Sensível a prestígio e holofotes'),
    resiliencia: describeTraitLevel(resilience, 'Sente a pressão', 'Estável', 'Muito resiliente'),
    sociabilidade: describeTraitLevel(sociability, 'Reservado', 'Sociável', 'Agregador no elenco'),
    disciplina: describeTraitLevel(discipline, 'Irregular na rotina', 'Cumpridor', 'Disciplina rígida'),
    competitividade: describeTraitLevel(competitiveness, 'Tranquilo', 'Competitivo', 'Obsessivo por minutos e vitórias'),
  };

  const motivations: string[] = [player.ambition];
  if (p.ambition >= 75) motivations.push('Crescer esportivamente e disputar grandes jogos');
  if (p.loyalty >= 75) motivations.push('Construir história e respeito no clube atual');
  if (leadership >= 75) motivations.push('Ser referência para o grupo e proteger o vestiário');

  const sensitivities: string[] = [];
  if (p.temperament <= 45) sensitivities.push('Reage mal a substituições precoces ou cobranças públicas');
  if (vanity >= 70) sensitivities.push('Incomoda-se quando perde protagonismo ou reconhecimento');
  if (p.ambition >= 72) sensitivities.push('Fica inquieto rapidamente se permanecer no banco sem explicação');
  if (p.loyalty >= 70) sensitivities.push('Valoriza palavra cumprida e transparência da comissão');
  if (sensitivities.length === 0) sensitivities.push('Busca clareza sobre papel tático e sequência em campo');

  const communicationStyle =
    p.temperament <= 45
      ? 'Direto, emotivo e propenso a rebater decisões que considere injustas.'
      : leadership >= 75
        ? 'Firme, maduro e focado no coletivo do vestiário.'
        : p.professionalism >= 75
          ? 'Respeitoso, objetivo e focado em trabalho e desempenho.'
          : 'Franca, guiada pelo momento pessoal e pelo espaço recebido em campo.';

  return {
    role: 'player',
    entityId: player.id,
    displayName: player.name,
    archetypeLabel: p.archetype,
    sourceArchetype: p.archetype,
    traits,
    communicationStyle,
    motivations,
    sensitivities,
  };
}

/**
 * Builds a personality representation from the club's existing head coach (`OwnerProfile.coach`).
 */
export function buildCoachPersonalityProfile(coach: ClubStaffCoach): CharacterPersonalityProfile {
  const styleMap: Record<
    ClubStaffCoach['style'],
    { communicationStyle: string; motivations: string[]; sensitivities: string[] }
  > = {
    Ofensivo: {
      communicationStyle: 'Propositivo, convicto na iniciativa ofensiva e crítico à passividade.',
      motivations: ['Dominar o adversário com bola', 'Criar volume ofensivo e intensidade'],
      sensitivities: ['Falta de coragem tática', 'Interferência excessiva na escalação'],
    },
    Equilibrado: {
      communicationStyle: 'Pragmático, ponderado e focado em organização entre ataque e defesa.',
      motivations: ['Consistência ao longo da temporada', 'Equilíbrio entre resultados e elenco saudável'],
      sensitivities: ['Desequilíbrio defensivo', 'Instabilidade na diretoria'],
    },
    'Posse & Base': {
      communicationStyle: 'Didático, paciente com jovens e defensor de jogo apoiado.',
      motivations: ['Integrar talentos da base', 'Controlar o ritmo da partida pela posse'],
      sensitivities: ['Pressão imediatista por resultados', 'Venda precipitada de jovens'],
    },
    'Defesa Sólida': {
      communicationStyle: 'Disciplinado, direto e obcecado por compactação e bolas paradas.',
      motivations: ['Sofrer poucos gols', 'Competitividade máxima em jogos eliminatórios'],
      sensitivities: ['Desatenção tática', 'Exposição desnecessária em transições'],
    },
  };

  const profile = styleMap[coach.style];
  const trust = coach.trust ?? 75;
  const pt = coach.personalityTraits;

  const traits: Record<string, string | number> = {
    estiloTatico: coach.style,
    esquemaPreferido: coach.preferredFormation,
    nivelTecnico: coach.rating,
    confiancaDiretoria: describeTraitLevel(trust, 'Desgastada', 'Profissional', 'Alinhada'),
  };

  const motivations = [...profile.motivations];
  const sensitivities = [...profile.sensitivities];
  let communicationStyle = profile.communicationStyle;

  if (pt) {
    traits.apetiteRisco = describeTraitLevel(pt.riskAppetite, 'Conservador', 'Calculado', 'Ousado');
    traits.paciencia = describeTraitLevel(pt.patience, 'Reativo/Impaciente', 'Ponderado', 'Paciente');
    traits.adaptabilidade = describeTraitLevel(pt.adaptability, 'Dogmático', 'Flexível', 'Pragmático');
    traits.nivelExigencia = describeTraitLevel(pt.demandingness, 'Tolerante', 'Firme', 'Altamente exigente');

    if (pt.riskAppetite >= 70) {
      motivations.push('Assumir riscos calculados para buscar a vitória');
    } else if (pt.riskAppetite <= 36) {
      motivations.push('Proteger a organização coletiva antes de se expor');
    }

    if (pt.adaptability >= 70) {
      motivations.push('Ajustar o plano ao cenário real da partida e do adversário');
    } else if (pt.adaptability <= 36) {
      sensitivities.push('Pressão para abandonar sua convicção tática');
    }

    if (pt.demandingness >= 72) {
      sensitivities.push('Queda de intensidade ou falta de comprometimento em campo');
      communicationStyle = `${communicationStyle} Cobrança alta por intensidade e disciplina tática.`;
    } else if (pt.patience <= 38) {
      communicationStyle = `${communicationStyle} Tende a reagir rapidamente quando o plano não funciona.`;
    }
  }

  return {
    role: 'coach',
    entityId: 'coach',
    displayName: coach.name,
    archetypeLabel: `Técnico · ${coach.style}`,
    traits,
    communicationStyle,
    motivations,
    sensitivities,
  };
}

/**
 * Builds a personality representation from the club's Sporting Director (`OwnerProfile.sportingDirector`).
 */
export function buildDirectorPersonalityProfile(
  director: ClubSportingDirector,
): CharacterPersonalityProfile {
  return {
    role: 'sporting_director',
    entityId: 'sporting_director',
    displayName: director.name,
    archetypeLabel: `Diretor Esportivo · ${director.specialty}`,
    traits: {
      especialidade: director.specialty,
      competencia: director.rating,
    },
    communicationStyle: 'Analítico, estratégico e orientado ao planejamento de elenco e sustentabilidade.',
    motivations: [
      `Aplicar sua especialidade em ${director.specialty}`,
      'Equilibrar competitividade esportiva e saúde financeira do clube',
    ],
    sensitivities: [
      'Gastos acima do orçamento disponível',
      'Perda de ativos importantes sem reposição planejada',
    ],
  };
}

/**
 * Builds a personality representation from an existing club executive/staff member (`ClubEmployee`).
 */
export function buildStaffPersonalityProfile(employee: ClubEmployee): CharacterPersonalityProfile {
  const roleTone: Record<ClubEmployee['role'], { style: string; focus: string }> = {
    'Diretor de Futebol': {
      style: 'Executivo, pragmático e atento à gestão de elenco e mercado.',
      focus: 'Alinhar contratações, renovações e metas esportivas',
    },
    'Diretor Financeiro': {
      style: 'Cauteloso, objetivo e focado em fluxo de caixa, folha salarial e margem de segurança.',
      focus: 'Preservar solvência e evitar endividamento do clube',
    },
    'Diretor de Base': {
      style: 'Formador, paciente e orientado ao desenvolvimento técnico, mental e à transição de jovens.',
      focus: 'Revelar talentos sustentáveis e integrar a base ao projeto esportivo',
    },
    'Preparador Físico': {
      style: 'Técnico, preventivo e focado em carga de jogos, recuperação e risco de lesões.',
      focus: 'Manter a disponibilidade física do elenco nas sequências decisivas',
    },
    'Médico do Clube': {
      style: 'Criterioso, clínico e prudente; diferencia fatos confirmados de suspeitas sem prometer certezas absolutas.',
      focus: 'Assegurar avaliação médica confiável e recuperação clínica responsável',
    },
    'Fisioterapeuta': {
      style: 'Metódico, cuidadoso e voltado à reabilitação funcional e prevenção de recorrências.',
      focus: 'Conduzir recuperação clínica e recondicionamento progressivo seguro',
    },
    'Chefe de Olheiros': {
      style: 'Observador, criterioso e orientado por perfil tático e potencial de valorização.',
      focus: 'Descobrir reforços coerentes com o perfil e o orçamento do clube',
    },
    'Diretor de Marketing': {
      style: 'Comunicativo, sensível à torcida, patrocinadores e imagem institucional.',
      focus: 'Fortalecer engajamento da torcida e receitas comerciais',
    },
  };

  const info = roleTone[employee.role];
  return {
    role: 'staff',
    entityId: employee.id,
    displayName: employee.name,
    archetypeLabel: `${employee.role} · ${employee.specialty}`,
    traits: {
      cargo: employee.role,
      especialidade: employee.specialty,
      competencia: employee.rating,
      confianca: describeTraitLevel(employee.trust, 'Reservada', 'Estável', 'Alta confiança'),
    },
    communicationStyle: info.style,
    motivations: [info.focus, `Entregar resultados em ${employee.specialty}`],
    sensitivities: ['Decisões tomadas sem considerar os dados da sua área'],
  };
}

/**
 * Builds a personality representation from an existing football agent (`PlayerAgent`).
 */
export function buildAgentPersonalityProfile(agent: PlayerAgent): CharacterPersonalityProfile {
  const aggressiveFee = agent.feeAppetite >= 0.11;
  const patient = agent.patience >= 4;
  const loyal = agent.loyaltyBias >= 65;
  const careerOriented = agent.careerFocus >= 65;

  const traits: Record<string, string | number> = {
    agencia: agent.agencyName,
    perfilComissao: aggressiveFee ? 'Exigente em luvas e comissões' : 'Negociação comercial equilibrada',
    paciencia: patient ? 'Paciente em rodadas longas' : 'Impaciente com propostas baixas',
    valorizacaoParceria: loyal ? 'Valoriza clubes parceiros de longo prazo' : 'Puramente oportunista no mercado',
    focoCarreira: careerOriented ? 'Prioriza projeto esportivo e vitrine' : 'Prioriza pacote financeiro imediato',
    posturaConflito: !patient || aggressiveFee
      ? 'Resiste com dureza e ameaça buscar outros clubes se não for atendido'
      : 'Mantém firmeza negocial e não cede termos sem contrapartida real',
  };

  const motivations: string[] = [
    careerOriented
      ? 'Garantir visibilidade esportiva e progressão de carreira ao representado'
      : 'Maximizar remuneração, luvas e proteção contratual do atleta',
  ];
  if (loyal) motivations.push('Preservar bom trânsito com diretorias confiáveis, sem abrir mão de valor justo');
  else motivations.push('Explorar o mercado e criar concorrência entre clubes para elevar comissões');

  const sensitivities: string[] = [];
  if (!patient) sensitivities.push('Encerra conversas rapidamente diante de ofertas abaixo do mercado ou enrolação');
  if (aggressiveFee) sensitivities.push('Pressiona por comissões e cláusulas de valorização e recusa cortes');
  sensitivities.push('Promessas de minutagem ou valorização descumpridas com seus clientes');

  return {
    role: 'agent',
    entityId: agent.id,
    displayName: agent.name,
    archetypeLabel: `Empresário · ${agent.agencyName}`,
    traits,
    communicationStyle: aggressiveFee
      ? 'Firme, calculista e sempre atento a alavancagem de mercado; não cede por simpatia.'
      : 'Articulado e pragmático, mas irredutível na defesa dos interesses financeiros e esportivos do cliente.',
    motivations,
    sensitivities,
  };
}

/**
 * Builds an editorial personality view for the existing press outlets in `newsEngine.ts`
 * without creating fictional journalist entries inside GameState.
 */
export function buildJournalistPersonalityProfile(outlet: NewsOutlet): CharacterPersonalityProfile {
  const editorialMap: Record<
    NewsOutlet,
    { angle: string; style: string; motivations: string[]; sensitivities: string[] }
  > = {
    'Gazeta do Gramado': {
      angle: 'Análise tática e desempenho de campo',
      style: 'Analítico, técnico e focado em rendimento coletivo e decisões do treinador.',
      motivations: ['Explicar o desempenho em campo com base nos dados do jogo'],
      sensitivities: ['Incoerências táticas e quedas bruscas de rendimento'],
    },
    'Diário da Bola BR': {
      angle: 'Cobertura institucional e bastidores de diretoria',
      style: 'Jornalístico, direto e atento à pressão da torcida e gestão presidencial.',
      motivations: ['Cobrar posicionamentos claros da diretoria e resultados da temporada'],
      sensitivities: ['Crises de resultados e ruídos internos no clube'],
    },
    'Portal Mercado FC': {
      angle: 'Mercado de transferências, contratos e bastidores de agentes',
      style: 'Ágil, investigativo e focado em valores, janelas, empréstimos e contratos.',
      motivations: ['Apurar movimentações de mercado, propostas e interesses de clubes'],
      sensitivities: ['Elencos desequilibrados e jogadores em fim de contrato'],
    },
    'Folha Regional': {
      angle: 'Identidade local, base e conexão com a cidade',
      style: 'Próximo da comunidade, valorizando jovens formados no clube e cultura local.',
      motivations: ['Destacar a relação entre clube, cidade e categorias de base'],
      sensitivities: ['Distanciamento da torcida local ou descaso com a base'],
    },
    'Arena 360': {
      angle: 'Repercussão esportiva ampla e debates de campeonato',
      style: 'Opinativo, contundente e voltado aos grandes confrontos e disputas da tabela.',
      motivations: ['Contextualizar o impacto dos resultados na briga por títulos ou permanência'],
      sensitivities: ['Oscilações em clássicos e jogos decisivos'],
    },
  };

  const ed = editorialMap[outlet];
  return {
    role: 'journalist',
    entityId: outlet,
    displayName: `Redação · ${outlet}`,
    archetypeLabel: `Imprensa · ${ed.angle}`,
    traits: {
      veiculo: outlet,
      linhaEditorial: ed.angle,
    },
    communicationStyle: ed.style,
    motivations: ed.motivations,
    sensitivities: ed.sensitivities,
  };
}

/**
 * Builds a minimal profile for the club's president/owner (`OwnerProfile`).
 */
export function buildOwnerPersonalityProfile(owner: OwnerProfile): CharacterPersonalityProfile {
  return {
    role: 'owner',
    entityId: 'owner',
    displayName: owner.name,
    archetypeLabel: `${owner.roleTitle || 'CEO & Proprietário'} · ${owner.generation}ª Geração`,
    traits: {
      idade: owner.age,
      autonomiaTecnico: owner.delegateLineupToCoach ? 'Delega escalação ao técnico' : 'Participação direta na gestão',
    },
    communicationStyle: 'Institucional, estratégico e responsável pela visão de longo prazo do clube.',
    motivations: ['Equilibrar conquistas esportivas, finanças e legado do clube'],
    sensitivities: ['Risco financeiro severo', 'Queda prolongada de aprovação da torcida'],
  };
}
