import {
  ClubEmployee,
  ConversationCategory,
  ConversationMessage,
  ConversationThread,
  ConversationTopic,
  GameState,
  Player,
  Position,
} from '../types/game';
import {
  calculateMarketValue,
  calculateWeeklyWage,
  emptySeasonStats,
} from '../data/worldDatabase';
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
import { NewsArticle } from '../types/game';
import { createConversationNewsArticle, prependNewsArticles } from './newsEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';
import { formatMoney } from '../utils/format';
import {
  appendCareerMilestone,
  appendTransferEvent,
  classifyClubOriginTier,
  recomputeFormativeWeights,
} from './footballEcosystemEngine';
import { isPlayerRefusingRenewalDueToPromise } from './negotiationEngine';
import { getBehavioralRenewalModifiers, recordPlayerMemory } from './playerBehaviorEngine';
import { enrichExecutiveProposal } from './governanceEngine';
import { ensurePlayerPhysicalProfile } from './injuryEngine';

export const COACH_CONTACT_ID = 'head_coach';

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

export function getContactTrust(
  state: GameState,
  category: ConversationCategory,
  contactId: string,
): number {
  if (category === 'coach') {
    return state.owner.coach.trust ?? 76;
  }
  if (category === 'staff') {
    return state.owner.staff.find((s) => s.id === contactId)?.trust ?? 75;
  }
  const player = state.players[contactId];
  return state.playerTrust?.[contactId] ?? (player ? clamp(Math.round(player.morale * 0.9), 40, 95) : 72);
}

export function hasTalkedThisRound(state: GameState, contactId: string): boolean {
  const thread = state.conversations?.[contactId];
  if (!thread) return false;
  return (
    thread.lastTalkedSeason === state.season &&
    thread.lastTalkedRound === state.currentRound
  );
}

export function createInitialConversations(state: GameState): Record<string, ConversationThread> {
  const club = state.clubs[state.userClubId];
  const coach = state.owner.coach;
  const director = state.owner.staff[0];

  const threads: Record<string, ConversationThread> = {
    [COACH_CONTACT_ID]: {
      contactId: COACH_CONTACT_ID,
      category: 'coach',
      lastTalkedRound: 0,
      lastTalkedSeason: 0,
      messages: [
        {
          id: 'msg_init_coach',
          round: 1,
          season: 1,
          sender: 'contact',
          senderName: coach.name,
          text: `CEO ${state.owner.name}, é uma honra comandar o ${club.name}. Já montei a base tática no ${coach.preferredFormation} com estilo ${coach.style.toLowerCase()}. Sempre que quiser alinhar filosofia de jogo, cobrar desempenho ou dar respaldo ao grupo, estarei à disposição no seu gabinete.`,
        },
      ],
    },
  };

  if (director) {
    threads[director.id] = {
      contactId: director.id,
      category: 'staff',
      lastTalkedRound: 0,
      lastTalkedSeason: 0,
      messages: [
        {
          id: 'msg_init_dir',
          round: 1,
          season: 1,
          sender: 'contact',
          senderName: director.name,
          text: `Bom dia, CEO! Já mapeamos o elenco do ${club.name} e deixei sugestões na Mesa do CEO. Quando quiser discutir prioridades de mercado ou reforçar nossa rede de olheiros, é só chamar.`,
        },
      ],
    };
  }

  return threads;
}

export function getTopicsForContact(
  state: GameState,
  category: ConversationCategory,
  contactId: string,
): ConversationTopic[] {
  if (category === 'coach') {
    return [
      {
        id: 'coach_back_publicly',
        label: 'Dar respaldo público ao trabalho',
        tone: 'apoio',
        description: 'Blindar o técnico perante a imprensa e fortalecer a confiança no vestiário.',
      },
      {
        id: 'coach_request_attacking',
        label: 'Pedir futebol ofensivo e agressivo',
        tone: 'estrategia',
        description: 'Solicitar postura ofensiva com pressão alta para empolgar a torcida.',
      },
      {
        id: 'coach_request_solid',
        label: 'Exigir solidez defensiva e pragmatismo',
        tone: 'cobranca',
        description: 'Orientar a comissão técnica a fechar espaços e priorizar resultados.',
      },
      {
        id: 'coach_youth_space',
        label: 'Pedir mais minutos para jovens da base',
        tone: 'estrategia',
        description: 'Valorizar atletas sub-21 do clube e agradar a torcida local.',
      },
      {
        id: 'coach_tactical_bonus',
        label: 'Aprovar bônus de preparação tática',
        tone: 'beneficio',
        description: 'Investir em análise de vídeo e concentração para elevar moral e ritmo do elenco.',
        cost: 150_000,
      },
      {
        id: 'coach_ultimatum',
        label: 'Cobrar reação imediata (Pressão forte)',
        tone: 'cobranca',
        description: 'Deixar claro que a presidência espera resultados imediatos nas próximas semanas.',
      },
    ];
  }

  if (category === 'players') {
    const player = state.players[contactId];
    const isListed = player?.isTransferListed ?? false;
    return [
      {
        id: 'player_praise',
        label: 'Elogiar dedicação e fase recente',
        tone: 'apoio',
        description: 'Reconhecer o comprometimento do atleta e elevar sua confiança na presidência.',
      },
      {
        id: 'player_leadership',
        label: 'Destacar papel importante no projeto',
        tone: 'estrategia',
        description: 'Garantir ao jogador que ele faz parte dos planos centrais do clube.',
      },
      {
        id: 'player_demand_more',
        label: 'Cobrar mais entrega e rendimento',
        tone: 'cobranca',
        description: 'Conversa franca exigindo postura mais competitiva dentro de campo.',
      },
      {
        id: 'player_bonus',
        label: 'Premiar bicho individual de metas',
        tone: 'beneficio',
        description: 'Oferecer premiação extra imediata para motivar o atleta nos jogos decisivos.',
        cost: 80_000,
      },
      {
        id: 'player_renew',
        label: 'Renovar contrato (+2 anos · +10% salário)',
        tone: 'estrategia',
        description: 'Assegurar permanência prolongada no clube com valorização salarial.',
      },
      {
        id: 'player_market_talk',
        label: isListed
          ? 'Retirar da lista e reintegrar ao plano'
          : 'Informar que ouviremos propostas de mercado',
        tone: isListed ? 'apoio' : 'cobranca',
        description: isListed
          ? 'Comunicar ao atleta que a presidência decidiu mantê-lo no elenco.'
          : 'Ser transparente com o jogador sobre colocá-lo disponível na janela.',
      },
    ];
  }

  // Staff topics vary specifically by employee role
  const employee = state.owner.staff.find((e) => e.id === contactId);
  if (!employee) return [];

  switch (employee.role) {
    case 'Diretor de Futebol':
      return [
        {
          id: 'staff_dir_targets',
          label: 'Alinhar busca por reforços imediatos',
          tone: 'estrategia',
          description: 'Pedir nova recomendação de contratação na Mesa do CEO.',
        },
        {
          id: 'staff_dir_praise',
          label: 'Elogiar gestão do departamento de futebol',
          tone: 'apoio',
          description: 'Reforçar sintonia entre CEO e departamento de futebol.',
        },
        {
          id: 'staff_dir_scout_boost',
          label: 'Liberar verba extra de observação',
          tone: 'beneficio',
          description: 'Acelerar todas as missões ativas dos olheiros em +30%.',
          cost: 200_000,
        },
        {
          id: 'staff_dir_pressure',
          label: 'Cobrar contratações mais econômicas',
          tone: 'cobranca',
          description: 'Exigir maior rigor financeiro nas negociações de mercado.',
        },
      ];

    case 'Diretor Financeiro':
      return [
        {
          id: 'staff_cfo_review',
          label: 'Solicitar diagnóstico do fluxo de caixa',
          tone: 'estrategia',
          description: 'Revisar balanço semanal entre folha salarial, patrocínios e receitas.',
        },
        {
          id: 'staff_cfo_members',
          label: 'Lançar campanha de Sócio-Torcedor',
          tone: 'beneficio',
          description: 'Investir em marketing de associação para elevar receita semanal fixa.',
          cost: 180_000,
        },
        {
          id: 'staff_cfo_austerity',
          label: 'Aplicar corte emergencial de despesas',
          tone: 'cobranca',
          description: 'Reduzir custos administrativos e recuperar R$ 220 mil imediatamente.',
        },
      ];

    case 'Diretor de Base':
      return [
        {
          id: 'staff_youth_report',
          label: 'Pedir relatório das categorias de base',
          tone: 'estrategia',
          description: 'Avaliar evolução da base e jovens próximos da transição ao profissional.',
        },
        {
          id: 'staff_youth_transition',
          label: 'Alinhar integração com o time principal',
          tone: 'apoio',
          description: 'Fortalecer sintonia entre base e comissão técnica, elevando confiança e moral juvenil.',
        },
        {
          id: 'staff_youth_clinic',
          label: 'Autorizar módulo especial de formação',
          tone: 'beneficio',
          description: 'Investimento pontual para elevar moral e preparo dos jovens da academia.',
          cost: 120_000,
        },
      ];

    case 'Preparador Físico':
      return [
        {
          id: 'staff_fit_report',
          label: 'Pedir boletim físico do elenco',
          tone: 'estrategia',
          description: 'Avaliar desgaste médio do grupo e atletas mais sobrecarregados.',
        },
        {
          id: 'staff_fit_recovery',
          label: 'Autorizar protocolo avançado de recuperação',
          tone: 'beneficio',
          description: 'Sessões de crioterapia e fisiologia que recuperam +10% do físico de todo o elenco.',
          cost: 140_000,
        },
        {
          id: 'staff_fit_intensity',
          label: 'Cobrar treinos mais intensos na semana',
          tone: 'cobranca',
          description: 'Aumentar o ritmo competitivo do elenco (foco e moral sobem, físico cai levemente).',
        },
      ];

    case 'Médico do Clube':
      return [
        {
          id: 'staff_doc_report',
          label: 'Pedir boletim clínico do departamento',
          tone: 'estrategia',
          description: 'Revisar situação das lesões confirmadas e capacidade de avaliação médica do clube.',
        },
      ];

    case 'Fisioterapeuta':
      return [
        {
          id: 'staff_physio_report',
          label: 'Avaliar recondicionamento e recorrências',
          tone: 'estrategia',
          description: 'Acompanhar atletas em transição pós-lesão e cuidados preventivos contra recaídas.',
        },
      ];

    case 'Chefe de Olheiros':
      return [
        {
          id: 'staff_scout_accelerate',
          label: 'Pedir aceleração dos relatórios globais',
          tone: 'estrategia',
          description: 'Pressionar a equipe de observação para avançar +35% nas missões atuais.',
        },
        {
          id: 'staff_scout_tryout',
          label: 'Financiar peneira oficial na cidade',
          tone: 'beneficio',
          description: 'Revelar imediatamente uma nova promessa sub-18 local para o elenco.',
          cost: 160_000,
        },
        {
          id: 'staff_scout_bargains',
          label: 'Direcionar foco para joias baratas',
          tone: 'cobranca',
          description: 'Alinhar olheiros para priorizar oportunidades de alto potencial e baixo custo.',
        },
      ];

    case 'Diretor de Marketing':
      return [
        {
          id: 'staff_mkt_fanday',
          label: 'Promover Dia do Torcedor no estádio',
          tone: 'beneficio',
          description: 'Evento aberto que eleva aprovação da torcida, felicidade e população engajada.',
          cost: 120_000,
        },
        {
          id: 'staff_mkt_press',
          label: 'Organizar coletiva institucional do CEO',
          tone: 'apoio',
          description: 'Aumenta a reputação do clube e a aprovação junto à prefeitura e empresários.',
        },
        {
          id: 'staff_mkt_activation',
          label: 'Fechar ação comercial relâmpago na cidade',
          tone: 'estrategia',
          description: 'Parceria pontual com marcas locais que injeta R$ 260 mil no caixa do clube.',
        },
      ];
  }
}

export function executePresidentConversation(
  state: GameState,
  category: ConversationCategory,
  contactId: string,
  topicId: string,
): { state: GameState; error?: string; impactSummary?: string } {
  const club = state.clubs[state.userClubId];
  const topics = getTopicsForContact(state, category, contactId);
  const topic = topics.find((t) => t.id === topicId);
  if (!topic) {
    return { state, error: 'Pauta de conversa inválida.' };
  }

  if (hasTalkedThisRound(state, contactId)) {
    return {
      state,
      error: 'Você já se reuniu com este profissional nesta semana. Avance a semana para novas conversas.',
    };
  }

  if (topic.cost && club.balance < topic.cost) {
    return {
      state,
      error: `Saldo insuficiente no caixa do clube (necessário ${formatMoney(topic.cost)}).`,
    };
  }

  const nextClubs = { ...state.clubs };
  let updatedClub = { ...club };
  const nextPlayers = { ...state.players };
  let nextScouts = state.scouts.map((s) => ({ ...s }));
  const nextFinances = [...state.finances];
  let nextTown = {
    ...state.town,
    npcs: state.town.npcs.map((n) => ({ ...n })),
  };
  let nextOwner = {
    ...state.owner,
    coach: { ...state.owner.coach, trust: state.owner.coach.trust ?? 76 },
    staff: state.owner.staff.map((e) => ({ ...e })),
  };
  const nextPlayerTrust = { ...(state.playerTrust || {}) };
  let nextProposals = [...state.proposals];

  const userSquadIds = Object.values(nextPlayers)
    .filter((p) => p.clubId === club.id && isSeniorSquadPlayer(p))
    .map((p) => p.id);

  const presName = `CEO ${state.owner.name}`;
  let contactName = '';
  let presidentLine = '';
  let contactReply = '';
  let impactSummary = '';
  let generatedNews: NewsArticle | null = null;

  const applyClubCost = (cost: number, categoryLabel: 'Infraestrutura' | 'Cidade & Obras' | 'Olheiros' | 'Patrocínio', desc: string) => {
    updatedClub = { ...updatedClub, balance: updatedClub.balance - cost };
    nextFinances.unshift({
      id: `fin_conv_${Date.now()}`,
      round: state.currentRound,
      season: state.season,
      category: categoryLabel,
      description: desc,
      amount: -cost,
    });
  };

  // ==================== 1. COACH CONVERSATIONS ====================
  if (category === 'coach') {
    const coach = nextOwner.coach;
    contactName = coach.name;
    const currentTrust = coach.trust ?? 76;

    if (topicId === 'coach_back_publicly') {
      presidentLine = `${coach.name}, quero que saiba que você tem total respaldo da presidência. Confio no seu trabalho à frente do ${club.shortName}.`;
      contactReply = `Agradeço muito pela confiança, Presidente. Esse apoio público traz tranquilidade ao vestiário e nos dá força para buscar nossos objetivos na temporada.`;
      nextOwner.coach.trust = clamp(currentTrust + 9, 10, 100);
      for (const pid of userSquadIds) {
        nextPlayers[pid] = {
          ...nextPlayers[pid],
          morale: clamp(nextPlayers[pid].morale + 3, 25, 100),
        };
      }
      impactSummary = 'Confiança do técnico +9 · Moral do elenco +3';
      generatedNews = createConversationNewsArticle(
        state,
        `Respaldo no vestiário: Presidente ${state.owner.name} banca permanência de ${coach.name}`,
        `Após reunião no gabinete presidencial do ${club.name}, a cúpula reforçou confiança total na comissão técnica para a sequência da temporada.`,
        'diretoria',
        {
          speaker: state.owner.name,
          role: `Presidente do ${club.shortName}`,
          text: `${coach.name} tem nosso respaldo total. O ambiente interno é de união e foco absoluto.`,
        },
      );
    } else if (topicId === 'coach_request_attacking') {
      presidentLine = `Nossa torcida quer ver o ${club.name} propondo o jogo. Quero uma postura mais ofensiva e pressão alta a partir da próxima rodada.`;
      const agreesEagerly = coach.style === 'Ofensivo' || coach.style === 'Posse & Base';
      contactReply = agreesEagerly
        ? `Falamos a mesma língua, Presidente! Vou adiantar as linhas e liberar os pontas para pressionarmos o adversário desde o início.`
        : `Entendido, Presidente. Não é minha zona de conforto tradicional, mas vou ajustar o time para jogar de forma mais ofensiva conforme sua diretriz.`;
      updatedClub = {
        ...updatedClub,
        tactics: {
          ...updatedClub.tactics,
          mentality: 'ofensiva',
          pressing: 'gegenpress',
          tempo: 'veloz',
        },
      };
      nextOwner.coach.trust = clamp(currentTrust + (agreesEagerly ? 6 : -3), 10, 100);
      impactSummary = `Diretriz aplicada: Mentalidade Ofensiva + Gegenpress · Confiança ${agreesEagerly ? '+6' : '-3'}`;
    } else if (topicId === 'coach_request_solid') {
      presidentLine = `Precisamos estancar espaços e ser mais competitivos sem a bola. Quero um time compacto e difícil de ser vazado.`;
      const likesDefense = coach.style === 'Defesa Sólida' || coach.style === 'Equilibrado';
      contactReply = likesDefense
        ? `Perfeito, Presidente. Campeonato se ganha com defesa forte. Vou organizar um bloco sólido e explorar contra-ataques letais.`
        : `Vou respeitar sua orientação, Presidente. Ajustarei a linha defensiva para proteger melhor nossa área nas próximas rodadas.`;
      updatedClub = {
        ...updatedClub,
        tactics: {
          ...updatedClub.tactics,
          mentality: 'defensiva',
          defensiveLine: 'baixa',
          pressing: 'contencao',
        },
      };
      nextOwner.coach.trust = clamp(currentTrust + (likesDefense ? 6 : -4), 10, 100);
      impactSummary = `Diretriz aplicada: Bloco Defensivo Compacto · Confiança ${likesDefense ? '+6' : '-4'}`;
    } else if (topicId === 'coach_youth_space') {
      presidentLine = `Investimos na base e na nossa cidade. Quero ver os garotos sub-21 ganhando mais atenção e minutos nos treinos e jogos.`;
      contactReply = `Concordo totalmente, Presidente. Temos jovens famintos por espaço aqui — vou integrá-los com mais frequência no time principal.`;
      nextOwner.coach.trust = clamp(currentTrust + 4, 10, 100);
      let youthCount = 0;
      for (const pid of userSquadIds) {
        if (nextPlayers[pid].age <= 21) {
          youthCount++;
          nextPlayers[pid] = {
            ...nextPlayers[pid],
            morale: clamp(nextPlayers[pid].morale + 10, 25, 100),
          };
        }
      }
      nextTown.npcs = nextTown.npcs.map((n) =>
        n.id === 'npc_fans' ? { ...n, approval: clamp(n.approval + 4, 10, 100) } : n,
      );
      impactSummary = `Moral de ${youthCount} atletas Sub-21 +10 · Torcida +4% · Confiança +4`;
    } else if (topicId === 'coach_tactical_bonus') {
      const cost = topic.cost || 150_000;
      presidentLine = `Aprovei ${formatMoney(cost)} extras para análise de desempenho e preparação especial da comissão técnica nesta semana.`;
      contactReply = `Excelente notícia, Presidente! Esse investimento faz diferença real na leitura tática e na preparação física dos jogadores.`;
      applyClubCost(cost, 'Infraestrutura', `Bônus de preparação tática aprovado para ${coach.name}`);
      nextOwner.coach.trust = clamp(currentTrust + 10, 10, 100);
      for (const pid of userSquadIds) {
        nextPlayers[pid] = {
          ...nextPlayers[pid],
          morale: clamp(nextPlayers[pid].morale + 6, 25, 100),
          fitness: clamp(nextPlayers[pid].fitness + 4, 40, 100),
        };
      }
      impactSummary = `Investimento ${formatMoney(cost)} · Confiança +10 · Moral +6 · Físico +4%`;
    } else if (topicId === 'coach_ultimatum') {
      presidentLine = `${coach.name}, precisamos conversar sério. A diretoria e a torcida esperam um salto imediato de resultados — o sinal de alerta está ligado.`;
      contactReply =
        currentTrust >= 55
          ? `Recebi o recado, Presidente. Assumo a responsabilidade e vou cobrar o máximo do elenco para dar a resposta já no próximo jogo.`
          : `Sinto que a pressão está excessiva, Presidente, mas sou profissional e vou lutar para reverter isso em campo.`;
      nextOwner.coach.trust = clamp(currentTrust - 15, 10, 100);
      for (const pid of updatedClub.tactics.starterIds) {
        if (nextPlayers[pid]) {
          nextPlayers[pid] = {
            ...nextPlayers[pid],
            morale: clamp(nextPlayers[pid].morale + 4, 25, 100),
          };
        }
      }
      impactSummary = 'Confiança do técnico -15 · Titulares em alerta (+4 moral)';
      generatedNews = createConversationNewsArticle(
        state,
        `Clima quente nos bastidores: Presidente do ${club.shortName} cobra reação imediata de ${coach.name}`,
        `Fontes ligadas ao CT confirmaram reunião de tom firme no gabinete presidencial exigindo melhora imediata de resultados.`,
        'diretoria',
        {
          speaker: coach.name,
          role: `Técnico do ${club.shortName}`,
          text: `Recebemos a cobrança com profissionalismo. A resposta tem que vir dentro de campo já na próxima partida.`,
        },
      );
    }
  }

  // ==================== 2. PLAYER CONVERSATIONS ====================
  else if (category === 'players') {
    const player: Player | undefined = nextPlayers[contactId];
    if (!player || !isSeniorSquadPlayer(player) || player.clubId !== club.id) {
      return { state, error: 'Jogador não encontrado no elenco principal do clube.' };
    }
    contactName = player.name;
    const prevTrust = getContactTrust(state, 'players', player.id);
    const avgRating =
      player.seasonStats.ratingCount > 0
        ? player.seasonStats.ratingSum / player.seasonStats.ratingCount
        : 7.0;
    const isStarter = updatedClub.tactics.starterIds.includes(player.id);

    if (topicId === 'player_praise') {
      presidentLine = `${player.name}, chamei você ao gabinete para parabenizar pela postura e entrega vestindo a camisa do ${club.shortName}.`;
      contactReply =
        avgRating >= 7.0 || player.seasonStats.goals > 0
          ? `Muito obrigado, Presidente! Saber que a diretoria acompanha de perto meu trabalho me motiva ainda mais para decidir os próximos jogos.`
          : `Fico feliz com o apoio, Presidente. Sei que posso render ainda mais e vou corresponder dentro de campo.`;
      nextPlayers[player.id] = {
        ...player,
        morale: clamp(player.morale + 8, 25, 100),
      };
      nextPlayerTrust[player.id] = clamp(prevTrust + 7, 10, 100);
      impactSummary = `Moral de ${player.name} +8 · Confiança +7`;
    } else if (topicId === 'player_leadership') {
      const isLeader = player.specialTraits?.includes('Líder nato');
      const bonusMorale = isLeader ? 14 : 11;
      const bonusTrust = isLeader ? 13 : 10;
      presidentLine = `Você é peça-chave no nosso projeto aqui em ${state.town.cityName}. Conto com sua liderança para guiar o elenco nesta temporada.`;
      contactReply = isLeader
        ? `Assumo a braçadeira e a cobrança no vestiário com naturalidade, Presidente! O grupo pode contar comigo nos momentos pesados.`
        : isStarter
          ? `Pode contar comigo, Presidente! Vou assumir essa responsabilidade no vestiário e dentro das quatro linhas.`
          : `Obrigado pela confiança, Presidente! Vou trabalhar dobrado nos treinos para mostrar ao técnico que mereço estar entre os onze.`;
      nextPlayers[player.id] = {
        ...player,
        morale: clamp(player.morale + bonusMorale, 25, 100),
      };
      nextPlayerTrust[player.id] = clamp(prevTrust + bonusTrust, 10, 100);
      impactSummary = `Moral +${bonusMorale} · Confiança na presidência +${bonusTrust}`;
    } else if (topicId === 'player_demand_more') {
      presidentLine = `${player.name}, o clube faz um esforço grande para manter uma estrutura de ponta e precisamos de mais intensidade e regularidade da sua parte.`;
      const playingWell = player.seasonStats.ratingCount >= 2 && avgRating >= 7.3;
      const isTemperamental = player.specialTraits?.includes('Temperamental');
      const isPro = player.specialTraits?.includes('Profissional exemplar') || player.specialTraits?.includes('Forte mentalmente');
      if (playingWell || isTemperamental) {
        contactReply = isTemperamental
          ? `Não gostei do tom, Presidente. Estou dando meu máximo em campo e essa cobrança no gabinete não ajuda.`
          : `Com todo respeito, Presidente, acho que tenho entregue bons números (${avgRating.toFixed(1)} de média). Mesmo assim, vou seguir me cobrando para evoluir.`;
        const mDrop = isTemperamental ? 8 : 4;
        const tDrop = isTemperamental ? 10 : 6;
        nextPlayers[player.id] = {
          ...player,
          morale: clamp(player.morale - mDrop, 25, 100),
        };
        nextPlayerTrust[player.id] = clamp(prevTrust - tDrop, 10, 100);
        impactSummary = `${isTemperamental ? 'Perfil temperamental reagiu mal' : 'Atleta sentiu cobrança injusta'}: Moral -${mDrop} · Confiança -${tDrop}`;
      } else {
        const mGain = isPro ? 8 : 5;
        contactReply = `O senhor tem razão, Presidente. Eu mesmo não estou satisfeito com meu nível recente e vou dar uma resposta imediata nos treinos e jogos.`;
        nextPlayers[player.id] = {
          ...player,
          morale: clamp(player.morale + mGain, 25, 100),
          fitness: clamp(player.fitness + 3, 40, 100),
        };
        nextPlayerTrust[player.id] = clamp(prevTrust + 4, 10, 100);
        impactSummary = `Cobrança bem recebida: Moral +${mGain} · Físico +3% · Confiança +4`;
      }
    } else if (topicId === 'player_bonus') {
      const cost = topic.cost || 80_000;
      const lovesBonus = player.ambition === 'Deseja aumentar seu salário';
      const moraleGain = lovesBonus ? 18 : 14;
      presidentLine = `Como reconhecimento pelo momento decisivo que vivemos, liberei um bicho individual de ${formatMoney(cost)} para você manter o nível lá em cima.`;
      contactReply = lovesBonus
        ? `Era exatamente o reconhecimento financeiro que eu esperava, Presidente! Vou entrar mordendo em campo.`
        : `Agradeço muito o reconhecimento, Presidente! Vou entrar mordendo em campo para retribuir cada centavo com vitórias.`;
      applyClubCost(cost, 'Patrocínio', `Premiação individual de metas para ${player.name}`);
      nextPlayers[player.id] = {
        ...player,
        morale: clamp(player.morale + moraleGain, 25, 100),
        fitness: clamp(player.fitness + 4, 40, 100),
      };
      nextPlayerTrust[player.id] = clamp(prevTrust + 10, 10, 100);
      impactSummary = `Bicho ${formatMoney(cost)} · Moral +${moraleGain} · Confiança +10`;
    } else if (topicId === 'player_renew') {
      const renewalCheck = isPlayerRefusingRenewalDueToPromise(state, player.id);
      const behavioralRenewal = getBehavioralRenewalModifiers(state, player.id);
      const personalLifeMods = behavioralRenewal.personalLife;
      if (renewalCheck.refusing || behavioralRenewal.refusingRenewal) {
        presidentLine = `Queremos construir história com você aqui no ${club.name} e propor uma renovação de contrato.`;
        contactReply =
          renewalCheck.reason ||
          behavioralRenewal.refusalReason ||
          `Com todo respeito, Presidente, não me sinto seguro para renovar enquanto a confiança não for reconstruída.`;
        nextPlayerTrust[player.id] = clamp(prevTrust - 2, 10, 100);
        impactSummary = renewalCheck.refusing
          ? `${player.name} recusou renovar devido ao desgaste e promessas pendentes.`
          : `${player.name} recusou renovar: ${behavioralRenewal.refusalReason}`;
      } else {
        const isLoyal =
          player.specialTraits?.includes('Leal ao clube') ||
          (player.personality?.loyalty ?? 50) >= 76;
        const wantsRaise = player.ambition === 'Deseja aumentar seu salário' || player.ambition === 'Quer ser a estrela do time';
        const baseMult = isLoyal ? 1.04 : wantsRaise ? 1.18 : 1.1;
        const wageMultiplier = Math.max(0.98, baseMult * behavioralRenewal.wageToleranceMultiplier);
        const newWage = Math.round((player.wage * wageMultiplier) / 500) * 500;
        const prefersLongerDeal = Boolean(
          personalLifeMods && personalLifeMods.preferredYearsDelta > 0 && player.age <= 31,
        );
        const newYears = prefersLongerDeal
          ? Math.min(5, Math.max(player.contractYears + 2, 4))
          : Math.min(5, player.contractYears + 2);
        const personalNote = personalLifeMods?.contextualNote;
        presidentLine = `Queremos construir história com você aqui no ${club.name}. Proponho renovar seu vínculo para ${newYears} anos com reajuste salarial para ${formatMoney(newWage, false)}/sem.`;
        contactReply = isLoyal
          ? `Nem precisa insistir, Presidente! Sou leal a este escudo e aceito condições equilibradas para permanecer em ${state.town.cityName}. Contrato assinado!`
          : prefersLongerDeal
            ? `Negócio fechado, Presidente! Este vínculo de ${newYears} anos dá a segurança que minha família valoriza em ${state.town.cityName}. Vamos conquistar títulos juntos!`
            : `Negócio fechado, Presidente! Estou muito feliz no clube e em ${state.town.cityName}. Vamos conquistar títulos juntos!`;
        const renewedPlayer: Player = {
          ...player,
          contractYears: newYears,
          wage: newWage,
          isTransferListed: false,
          morale: clamp(player.morale + 12, 25, 100),
          behavior: player.behavior
            ? {
                ...player.behavior,
                coachRelation: {
                  ...player.behavior.coachRelation,
                  trust: clamp(player.behavior.coachRelation.trust + 8, 5, 100),
                  projectIdentification: clamp(player.behavior.coachRelation.projectIdentification + 10, 5, 100),
                },
              }
            : undefined,
        };
        nextPlayers[player.id] = recordPlayerMemory(renewedPlayer, {
          id: `mem_renew_${state.season}_${state.currentRound}_${player.id}`,
          season: state.season,
          round: state.currentRound,
          kind: 'decisao',
          summary: `Renovou contrato com o ${club.shortName} por ${newYears} temporadas.`,
          sentiment: 'positivo',
          impactWeight: 7,
        });
        nextPlayerTrust[player.id] = clamp(prevTrust + 12, 10, 100);
        impactSummary = `Contrato renovado (${newYears} anos · ${formatMoney(newWage, false)}/sem) · Moral +12`;
        const newsSummary = personalNote
          ? `A diretoria agiu rápido no gabinete para valorizar o ${player.playingProfile} (${player.position}), que ${personalNote}, afastando o assédio de rivais na janela.`
          : `A diretoria agiu rápido no gabinete para valorizar o ${player.playingProfile} (${player.position}), afastando o assédio de rivais na janela.`;
        generatedNews = createConversationNewsArticle(
          state,
          `Contrato renovado! ${club.name} estende vínculo com ${player.name} por ${newYears} temporadas`,
          newsSummary,
          'mercado',
          {
            speaker: player.name,
            role: `${player.position} do ${club.shortName}`,
            text: prefersLongerDeal
              ? `Ter essa estabilidade em ${state.town.cityName} pesou muito na minha decisão. Estou muito feliz por seguir no clube!`
              : `Estou muito feliz no clube e em ${state.town.cityName}. Vamos conquistar títulos importantes juntos!`,
          },
        );
      }
    } else if (topicId === 'player_market_talk') {
      if (player.isTransferListed) {
        presidentLine = `Decidi retirar seu nome da lista de transferências, ${player.name}. Você continua nos planos do ${club.shortName}.`;
        contactReply = `Que alívio, Presidente! Eu realmente queria continuar defendendo este escudo. Vou dar tudo nos treinos.`;
        nextPlayers[player.id] = {
          ...player,
          isTransferListed: false,
          morale: clamp(player.morale + 10, 25, 100),
        };
        nextPlayerTrust[player.id] = clamp(prevTrust + 8, 10, 100);
        impactSummary = 'Retirado da lista de vendas · Moral +10 · Confiança +8';
      } else {
        presidentLine = `Vou ser transparente com você: estamos reformulando o elenco e vamos ouvir propostas de outros clubes na janela.`;
        contactReply = `Não era o que eu queria ouvir, Presidente, mas respeito a franqueza. Enquanto estiver aqui, seguirei treinando profissionalmente.`;
        nextPlayers[player.id] = {
          ...player,
          isTransferListed: true,
          morale: clamp(player.morale - 8, 25, 100),
        };
        nextPlayerTrust[player.id] = clamp(prevTrust - 6, 10, 100);
        impactSummary = 'Listado para transferência · Moral -8 · Confiança -6';
      }
    }
  }

  // ==================== 3. STAFF / EMPLOYEES CONVERSATIONS ====================
  else if (category === 'staff') {
    const idx = nextOwner.staff.findIndex((e) => e.id === contactId);
    if (idx === -1) {
      return { state, error: 'Funcionário não encontrado.' };
    }
    const emp: ClubEmployee = { ...nextOwner.staff[idx] };
    contactName = emp.name;

    if (topicId === 'staff_dir_targets') {
      presidentLine = `${emp.name}, quero que você mapeie imediatamente uma oportunidade de mercado que caiba no nosso orçamento.`;
      const candidate = Object.values(nextPlayers)
        .filter(
          (p) =>
            isSeniorSquadPlayer(p) &&
            p.clubId !== club.id &&
            p.marketValue <= Math.max(updatedClub.transferBudget * 1.15, 1_500_000) &&
            !nextProposals.some((pr) => pr.playerId === p.id),
        )
        .sort((a, b) => b.potential - a.potential)[0];

      if (candidate) {
        const fee = Math.round(candidate.marketValue * 0.86);
        const potBand = potentialToBand(candidate.potential, candidate.age);
        nextProposals = [
          enrichExecutiveProposal(state, {
            id: `prop_dir_talk_${Date.now()}`,
            round: state.currentRound,
            type: 'transfer_recommendation',
            senderName: emp.name,
            senderRole: emp.role,
            title: `Indicação Direta: ${candidate.name} (${candidate.position})`,
            description: `Atendendo seu pedido no gabinete, negociei opção por ${candidate.name} (${candidate.age}a · ${candidate.playingProfile} · projeção: ${potBand}) com 14% de desconto.`,
            cost: fee,
            playerId: candidate.id,
            npcId: 'npc_director',
            npcApprovalDelta: 5,
          }),
          ...nextProposals,
        ];
        contactReply = `Já acionei meus contatos, CEO! Coloquei na sua Mesa do CEO uma indicação com desconto por ${candidate.name} (${candidate.playingProfile} · projeção: ${potBand}).`;
        impactSummary = `Nova solicitação enviada à Mesa do CEO: ${candidate.name} · Confiança +6`;
      } else {
        contactReply = `O mercado está aquecido hoje, CEO, mas deixei nossos agentes de prontidão para assim que abrir uma brecha no orçamento.`;
        impactSummary = 'Confiança do Diretor de Futebol +6';
      }
      emp.trust = clamp(emp.trust + 6, 10, 100);
    } else if (topicId === 'staff_dir_praise') {
      presidentLine = `Estou satisfeito com a organização do departamento de futebol, ${emp.name}. Continue conduzindo o dia a dia com firmeza.`;
      contactReply = `Obrigado, CEO! Com essa sintonia entre diretoria executiva e futebol, o ${club.shortName} vai crescer muito.`;
      emp.trust = clamp(emp.trust + 8, 10, 100);
      for (const pid of userSquadIds) {
        nextPlayers[pid] = {
          ...nextPlayers[pid],
          morale: clamp(nextPlayers[pid].morale + 2, 25, 100),
        };
      }
      impactSummary = 'Confiança +8 · Moral do elenco +2';
    } else if (topicId === 'staff_dir_scout_boost') {
      const cost = topic.cost || 200_000;
      presidentLine = `Liberei ${formatMoney(cost)} extras para acelerar viagens e relatórios de mercado desta semana.`;
      contactReply = `Excelente, Presidente! Nossos olheiros já avançaram significativamente nas observações em andamento.`;
      applyClubCost(cost, 'Olheiros', `Verba extra de observação liberada para ${emp.name}`);
      nextScouts = nextScouts.map((s) =>
        s.hired ? { ...s, missionProgress: Math.min(99, s.missionProgress + 30) } : s,
      );
      emp.trust = clamp(emp.trust + 8, 10, 100);
      impactSummary = `Progresso de todos os olheiros +30% · Confiança +8`;
    } else if (topicId === 'staff_dir_pressure') {
      presidentLine = `Precisamos ser mais eficientes nas negociações. Não quero pagar acima do valor justo por nenhum atleta.`;
      contactReply = `Compreendido, Presidente. Vou endurecer a postura com empresários e buscar negócios mais sustentáveis.`;
      emp.trust = clamp(emp.trust - 4, 10, 100);
      updatedClub = {
        ...updatedClub,
        transferBudget: updatedClub.transferBudget + 120_000,
      };
      impactSummary = 'Verba otimizada (+R$ 120 mil em transferências) · Confiança -4';
    } else if (topicId === 'staff_cfo_review') {
      const weeklyWages = userSquadIds.reduce((sum, pid) => sum + nextPlayers[pid].wage, 0);
      const weeklyIncome = updatedClub.sponsorWeekly + updatedClub.tvRightsWeekly;
      const net = weeklyIncome - weeklyWages;
      presidentLine = `${emp.name}, me dê um retrato real das nossas finanças hoje.`;
      contactReply = `Presidente, temos ${formatMoney(updatedClub.balance)} em caixa. Nossa receita fixa semanal (TV + Patrocínios) é de ${formatMoney(weeklyIncome)} frente a ${formatMoney(weeklyWages)} de folha do elenco — saldo operacional ${net >= 0 ? `positivo de +${formatMoney(net)}` : `negativo de ${formatMoney(net)}`}/sem.`;
      emp.trust = clamp(emp.trust + 6, 10, 100);
      impactSummary = 'Diagnóstico financeiro atualizado · Confiança +6';
    } else if (topicId === 'staff_cfo_members') {
      const cost = topic.cost || 180_000;
      const weeklyGain = Math.max(22_000, Math.round(updatedClub.sponsorWeekly * 0.06));
      presidentLine = `Vamos lançar uma campanha agressiva de Sócio-Torcedor em ${state.town.cityName}. Aprovo ${formatMoney(cost)} para o lançamento.`;
      contactReply = `Campanha no ar, Presidente! A adesão inicial já garante +${formatMoney(weeklyGain)} extras toda semana no nosso orçamento.`;
      applyClubCost(cost, 'Patrocínio', 'Campanha de expansão do programa Sócio-Torcedor');
      updatedClub = {
        ...updatedClub,
        sponsorWeekly: updatedClub.sponsorWeekly + weeklyGain,
      };
      nextTown.happiness = clamp(nextTown.happiness + 4, 10, 100);
      emp.trust = clamp(emp.trust + 8, 10, 100);
      impactSummary = `Receita semanal +${formatMoney(weeklyGain)}/sem · Clima da cidade +4%`;
      generatedNews = createConversationNewsArticle(
        state,
        `${club.name} lança nova campanha de Sócio-Torcedor e projeta salto de receitas`,
        `Com aval do presidente ${state.owner.name} e coordenação de ${emp.name}, o programa já adiciona +${formatMoney(weeklyGain)}/sem ao orçamento recorrente.`,
        'diretoria',
      );
    } else if (topicId === 'staff_cfo_austerity') {
      const saved = 220_000;
      presidentLine = `Precisamos enxugar despesas administrativas agora para reforçar o caixa do clube.`;
      contactReply = `Renegociei contratos operacionais e reduzi gastos internos, Presidente. Recuperamos ${formatMoney(saved)} para o caixa imediatamente.`;
      updatedClub = { ...updatedClub, balance: updatedClub.balance + saved };
      nextFinances.unshift({
        id: `fin_conv_save_${Date.now()}`,
        round: state.currentRound,
        season: state.season,
        category: 'Patrocínio',
        description: 'Economia operacional e corte de custos administrativos',
        amount: saved,
      });
      emp.trust = clamp(emp.trust + 3, 10, 100);
      nextTown.happiness = clamp(nextTown.happiness - 2, 10, 100);
      impactSummary = `Caixa do clube +${formatMoney(saved)} · Clima local -2%`;
    } else if (topicId === 'staff_fit_report') {
      const squadList = userSquadIds.map((id) => nextPlayers[id]);
      const avgFit = Math.round(
        squadList.reduce((acc, p) => acc + p.fitness, 0) / Math.max(1, squadList.length),
      );
      const lowest = [...squadList].sort((a, b) => a.fitness - b.fitness)[0];
      presidentLine = `Doutor ${emp.name}, como está a condição física geral do nosso plantel?`;
      contactReply = `A média física do elenco está em ${avgFit}%, Presidente. ${
        lowest ? `O atleta mais desgastado no momento é ${lowest.name} (${lowest.fitness}%).` : ''
      } Recomendo dosar bem a carga antes dos mata-matas.`;
      emp.trust = clamp(emp.trust + 6, 10, 100);
      impactSummary = `Boletim fisiológico entregue (Média ${avgFit}%) · Confiança +6`;
    } else if (topicId === 'staff_fit_recovery') {
      const cost = topic.cost || 140_000;
      presidentLine = `Autorizo ${formatMoney(cost)} para um protocolo completo de recuperação muscular e fisiologia esta semana.`;
      contactReply = `Excelente decisão, Presidente! Todo o elenco passou por crioterapia e regenerativo — os atletas ganharam fôlego novo.`;
      applyClubCost(cost, 'Infraestrutura', 'Protocolo intensivo de recuperação física & DM');
      for (const pid of userSquadIds) {
        nextPlayers[pid] = {
          ...nextPlayers[pid],
          fitness: clamp(nextPlayers[pid].fitness + 10, 40, 100),
          morale: clamp(nextPlayers[pid].morale + 3, 25, 100),
        };
      }
      emp.trust = clamp(emp.trust + 9, 10, 100);
      impactSummary = 'Físico de todo o elenco +10% · Moral +3 · Confiança +9';
    } else if (topicId === 'staff_fit_intensity') {
      presidentLine = `Quero ver o time voando fisicamente! Vamos subir o sarrafo dos treinos esta semana.`;
      contactReply = `Anotado, Presidente. Vamos puxar forte na parte física — o grupo sentirá um leve cansaço agora, mas ganhará casca competitiva.`;
      for (const pid of userSquadIds) {
        nextPlayers[pid] = {
          ...nextPlayers[pid],
          fitness: clamp(nextPlayers[pid].fitness - 4, 45, 100),
          morale: clamp(nextPlayers[pid].morale + 5, 25, 100),
        };
      }
      emp.trust = clamp(emp.trust + 4, 10, 100);
      impactSummary = 'Moral competitiva +5 · Físico temporário -4% · Confiança +4';
    } else if (topicId === 'staff_doc_report') {
      const injuredCount = userSquadIds.filter((id) => {
        const pl = nextPlayers[id];
        return Boolean(pl?.activeInjury && pl.activeInjury.roundsRemaining > 0);
      }).length;
      presidentLine = `${emp.name}, qual o panorama clínico do nosso elenco profissional nesta semana?`;
      contactReply =
        injuredCount > 0
          ? `Acompanhamos ${injuredCount} atleta(s) com lesão confirmada no departamento médico. Seguimos critérios clínicos antes de qualquer liberação.`
          : `Nenhuma lesão profissional confirmada no momento, Presidente. Seguimos monitorando sinais preventivos com a preparação física e fisioterapia.`;
      emp.trust = clamp(emp.trust + 5, 10, 100);
      impactSummary = `Boletim clínico atualizado (${injuredCount} lesão(ões) ativa(s)) · Confiança +5`;
    } else if (topicId === 'staff_physio_report') {
      const historyWatch = userSquadIds.filter((id) => {
        const pl = nextPlayers[id];
        return Array.isArray(pl?.injuryHistory) && pl.injuryHistory.length > 0;
      }).length;
      presidentLine = `${emp.name}, como está o andamento do recondicionamento e a atenção às recorrências?`;
      contactReply = `Mantemos acompanhamento individualizado em ${historyWatch} atleta(s) com histórico clínico registrado. A meta é garantir transição progressiva e segura de minutos.`;
      emp.trust = clamp(emp.trust + 5, 10, 100);
      impactSummary = `Relatório de reabilitação entregue (${historyWatch} em acompanhamento) · Confiança +5`;
    } else if (topicId === 'staff_scout_accelerate') {
      presidentLine = `${emp.name}, preciso acelerar a descoberta de talentos. Mobilize todos os nossos olheiros.`;
      contactReply = `Equipe em campo, Presidente! Já antecipamos +35% do cronograma de relatórios nas regiões monitoradas.`;
      nextScouts = nextScouts.map((s) =>
        s.hired ? { ...s, missionProgress: Math.min(99, s.missionProgress + 35) } : s,
      );
      emp.trust = clamp(emp.trust + 7, 10, 100);
      impactSummary = 'Missões de olheiros +35% · Confiança +7';
    } else if (topicId === 'staff_scout_tryout') {
      const cost = topic.cost || 160_000;
      presidentLine = `Vamos promover uma grande peneira oficial em ${state.town.cityName}. Aprovei ${formatMoney(cost)} para revelar um novo garoto hoje.`;
      applyClubCost(cost, 'Infraestrutura', `Peneira oficial de talentos em ${state.town.cityName}`);

      const rng = createSeededRng(`tryout_${club.id}_${state.season}_${state.currentRound}_${Date.now()}`);
      const positions: Position[] = ['ATA', 'MEI', 'PD', 'PE', 'MC', 'ZAG', 'VOL', 'LD', 'LE', 'GOL'];
      const pos = positions[Math.floor(rng() * positions.length)];
      const firsts = ['Mateus', 'Kauã', 'Davi', 'Lucas', 'Bernardo', 'Arthur', 'Heitor', 'Ruan', 'Vini', 'Caio'];
      const lasts = ['Ferreira', 'Rocha', 'Teixeira', 'Nunes', 'Moura', 'Ribeiro', 'Campos', 'Vieira', 'Barros', 'Sales'];
      const youthName = `${firsts[Math.floor(rng() * firsts.length)]} ${lasts[Math.floor(rng() * lasts.length)]}`;
      const leagueTier = state.leagues.find((l) => l.id === updatedClub.leagueId)?.tier ?? 3;
      const sampled = sampleProceduralPlayerLevel(leagueTier, 17, rng);
      const targetLevel = clamp(sampled.level + Math.floor(state.town.projects.communityYouth * 1.4), 52, 74);
      const attrs = generateSpecializedAttributes(pos, targetLevel, rng);
      const baseOvr = computeHiddenOverallFromAttributes(pos, attrs);
      const pot = clamp(sampled.potential + Math.floor(state.town.projects.communityYouth * 1.0), baseOvr + 4, 93);
      const playingProfile = inferPlayingProfile(pos, attrs);
      const { secondaryPositions, positionFamiliarity } = derivePositionalIdentity(pos, attrs, rng);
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
      const newId = `p_tryout_${Date.now()}`;

      nextPlayers[newId] = {
        id: newId,
        name: youthName,
        nationality: 'Brasil',
        region: 'América do Sul',
        age: 17,
        position: pos,
        secondaryPositions,
        positionFamiliarity,
        playingProfile,
        overall: baseOvr,
        potential: pot,
        marketValue: calculateMarketValue(baseOvr, pot, 17),
        wage: calculateWeeklyWage(baseOvr),
        contractYears: 4,
        morale: 94,
        fitness: 100,
        form: [7.0, 7.1, 7.2, 7.0, 7.3],
        attributes: attrs,
        role: mapProfileToTacticalRole(playingProfile, pos),
        trait: specialTraits[0],
        specialTraits,
        personality,
        ambition,
        physicalProfile: ensurePlayerPhysicalProfile({
          id: newId,
          age: 17,
          position: pos,
          specialTraits,
        }),
        clubId: club.id,
        squadLevel: 'senior',
        isTransferListed: false,
        isHomegrown: true,
        careerStatus: 'active',
        originType: 'scout_discovery',
        originCity: state.town.cityName,
        originClubOrProject: `Peneira Oficial · ${state.town.cityName}`,
        generatedSeason: state.season,
        promotedSeason: state.season,
        formationRecord: {
          originCity: state.town.cityName,
          originRegion: 'América do Sul',
          originProjectOrClub: `Peneira Oficial · ${state.town.cityName}`,
          originSource: 'open_trial',
          originTier: classifyClubOriginTier(club, 'open_trial'),
          promotedFromClubId: club.id,
          promotedFromClubName: club.name,
          formativeStints: recomputeFormativeWeights([
            {
              clubId: club.id,
              clubName: club.name,
              categories: ['sub18'],
              startSeason: state.season,
              endSeason: state.season,
              startAge: 17,
              endAge: 17,
              seasonsCount: 1,
              ovrGain: 3,
              trainingQuality: 60 + club.facilities.youth * 6,
              contributionWeight: 1,
            },
          ]),
        },
        transferHistory: appendTransferEvent(undefined, {
          id: `tr_tryout_${state.season}_${state.currentRound}_${newId}`,
          season: state.season,
          round: state.currentRound,
          type: 'promocao',
          fromClubId: club.id,
          fromClubName: `Peneira de ${state.town.cityName}`,
          toClubId: club.id,
          toClubName: club.name,
          fee: 0,
          isInternational: false,
          solidarityDistributed: 0,
        }),
        careerMilestones: appendCareerMilestone(undefined, {
          id: `ms_tryout_${state.season}_${newId}`,
          season: state.season,
          round: state.currentRound,
          kind: 'promocao',
          title: `Revelado em peneira em ${state.town.cityName}`,
          detail: `Observado por ${emp.name}, integrou o elenco principal do ${club.shortName} aos 17 anos.`,
          clubId: club.id,
          clubName: club.name,
        }),
        proDebutSeason: state.season,
        proDebutClubId: club.id,
        proDebutClubName: club.name,
        peakOverall: baseOvr,
        peakSeason: state.season,
        careerTrajectoryState: 'ascensao',
        seasonStats: emptySeasonStats(),
        careerHistory: [],
      };
      nextTown.happiness = clamp(nextTown.happiness + 4, 10, 100);
      emp.trust = clamp(emp.trust + 9, 10, 100);
      contactReply = `A peneira foi um sucesso, Presidente! Assinamos com ${youthName} (${pos} · ${playingProfile}, 17 anos · avaliação inicial: ${potBand}), já integrado ao elenco!`;
      impactSummary = `Novo jovem revelado: ${youthName} (${playingProfile} · ${potBand})`;
      generatedNews = createConversationNewsArticle(
        state,
        `Talento da terra! Peneira em ${state.town.cityName} revela ${youthName} para o ${club.name}`,
        `Observado por ${emp.name}, o jovem de 17 anos (${playingProfile} · projeção: ${potBand}) já assinou vínculo profissional com o clube.`,
        'mercado',
      );
    } else if (topicId === 'staff_scout_bargains') {
      presidentLine = `Quero nossos olheiros focados em pechinchas e joias com excelente custo-benefício.`;
      contactReply = `Diretriz repassada a toda a rede, Presidente! Ajustei o foco dos olheiros para oportunidades de barganha.`;
      nextScouts = nextScouts.map((s) =>
        s.hired ? { ...s, missionFocus: 'bargains' } : s,
      );
      emp.trust = clamp(emp.trust + 4, 10, 100);
      impactSummary = 'Olheiros configurados para foco em Barganhas · Confiança +4';
    } else if (topicId === 'staff_mkt_fanday') {
      const cost = topic.cost || 120_000;
      presidentLine = `${emp.name}, organize um Dia do Torcedor no ${club.stadiumName} com entrada popular e ações para famílias de ${state.town.cityName}.`;
      contactReply = `A cidade inteira abraçou a ideia, Presidente! As arquibancadas e a torcida organizada estão em festa com o clube.`;
      applyClubCost(cost, 'Cidade & Obras', `Dia do Torcedor no ${club.stadiumName}`);
      nextTown.happiness = clamp(nextTown.happiness + 6, 10, 100);
      nextTown.population += 15_000;
      nextTown.npcs = nextTown.npcs.map((n) =>
        n.id === 'npc_fans' ? { ...n, approval: clamp(n.approval + 9, 10, 100) } : n,
      );
      emp.trust = clamp(emp.trust + 8, 10, 100);
      impactSummary = 'Aprovação da Torcida +9% · Clima +6% · +15 mil torcedores';
      generatedNews = createConversationNewsArticle(
        state,
        `Festa em ${state.town.cityName}: Dia do Torcedor lota o ${club.stadiumName}`,
        `Ação de marketing liderada por ${emp.name} aproximou famílias da cidade ao clube e impulsionou a aprovação popular da diretoria.`,
        'diretoria',
      );
    } else if (topicId === 'staff_mkt_press') {
      presidentLine = `Marque uma coletiva oficial para apresentarmos nossa visão de futuro para o ${club.name} e para ${state.town.cityName}.`;
      contactReply = `Repercussão excelente na mídia esportiva, Presidente! A imagem institucional do clube cresceu e a prefeitura elogiou o projeto.`;
      updatedClub = { ...updatedClub, reputation: Math.min(96, updatedClub.reputation + 1) };
      nextTown.npcs = nextTown.npcs.map((n) =>
        n.id === 'npc_mayor' || n.id === 'npc_tycoon'
          ? { ...n, approval: clamp(n.approval + 4, 10, 100) }
          : n,
      );
      emp.trust = clamp(emp.trust + 6, 10, 100);
      impactSummary = 'Reputação do clube +1 · Prefeitura & Empresários +4%';
      generatedNews = createConversationNewsArticle(
        state,
        `Coletiva institucional: ${state.owner.name} detalha plano de crescimento do ${club.name}`,
        `A apresentação à imprensa esportiva elevou o prestígio nacional do clube e fortaleceu laços com a prefeitura e empresários locais.`,
        'diretoria',
        {
          speaker: state.owner.name,
          role: `CEO do ${club.shortName}`,
          text: `Estamos construindo um projeto sustentável dentro e fora de campo para orgulhar ${state.town.cityName}.`,
        },
      );
    } else if (topicId === 'staff_mkt_activation') {
      const revenue = 260_000;
      presidentLine = `Precisamos monetizar o momento do clube. Negocie uma ação comercial relâmpago com parceiros de ${state.town.cityName}.`;
      contactReply = `Fechado, CEO! Três marcas locais assinaram ativação especial de matchday, garantindo ${formatMoney(revenue)} direto no caixa.`;
      updatedClub = { ...updatedClub, balance: updatedClub.balance + revenue };
      nextFinances.unshift({
        id: `fin_conv_mkt_${Date.now()}`,
        round: state.currentRound,
        season: state.season,
        category: 'Patrocínio',
        description: `Ação comercial de matchday em ${state.town.cityName}`,
        amount: revenue,
      });
      nextTown.npcs = nextTown.npcs.map((n) =>
        n.id === 'npc_tycoon' ? { ...n, approval: clamp(n.approval + 5, 10, 100) } : n,
      );
      emp.trust = clamp(emp.trust + 7, 10, 100);
      impactSummary = `Receita comercial +${formatMoney(revenue)} · Empresários +5%`;
    } else if (topicId === 'staff_youth_report') {
      const youthList = Object.values(nextPlayers).filter(
        (p) => p.clubId === club.id && p.squadLevel === 'youth',
      );
      const topYouth = [...youthList].sort((a, b) => b.overall - a.overall)[0];
      presidentLine = `${emp.name}, me passe um panorama atualizado da nossa formação de base.`;
      contactReply = topYouth
        ? `Temos ${youthList.length} atletas em formação na academia, CEO. O principal destaque hoje é ${topYouth.name} (${topYouth.position}, ${topYouth.age} anos), que evolui muito bem.`
        : `Nossa academia está em reestruturação nesta temporada, CEO. Vamos intensificar a captação regional para revelar novos nomes.`;
      emp.trust = clamp(emp.trust + 4, 10, 100);
      impactSummary = `Relatório da base concluído (${youthList.length} jovens) · Confiança +4`;
    } else if (topicId === 'staff_youth_transition') {
      presidentLine = `Quero a base trabalhando em total alinhamento com o elenco profissional, ${emp.name}.`;
      contactReply = `Excelente diretriz, CEO! Já alinhei a metodologia de transição para preparar nossos jovens ao ritmo do time principal.`;
      emp.trust = clamp(emp.trust + 6, 10, 100);
      nextOwner.coach.trust = clamp((nextOwner.coach.trust ?? 76) + 2, 10, 100);
      impactSummary = 'Confiança do Diretor de Base +6 · Sintonia com treinador +2';
    } else if (topicId === 'staff_youth_clinic') {
      const cost = topic.cost || 120_000;
      presidentLine = `Autorizo ${formatMoney(cost)} para um módulo especial de formação técnica e física nas categorias de base.`;
      contactReply = `Investimento aprovado na hora certa, CEO! Os garotos da base já entraram no programa especial de desenvolvimento.`;
      applyClubCost(cost, 'Infraestrutura', 'Módulo especial de formação nas categorias de base');
      for (const p of Object.values(nextPlayers)) {
        if (p.clubId === club.id && p.squadLevel === 'youth') {
          nextPlayers[p.id] = {
            ...p,
            morale: clamp(p.morale + 5, 25, 100),
            fitness: clamp(p.fitness + 5, 25, 100),
          };
        }
      }
      emp.trust = clamp(emp.trust + 7, 10, 100);
      impactSummary = 'Base: Moral +5 · Físico +5 · Confiança +7';
    }

    nextOwner.staff[idx] = emp;
    if (emp.role === 'Diretor de Futebol') {
      nextTown.npcs = nextTown.npcs.map((n) =>
        n.id === 'npc_director' ? { ...n, approval: emp.trust } : n,
      );
    }
  }

  nextClubs[club.id] = updatedClub;

  const prevThread = state.conversations?.[contactId];
  const ts = Date.now();
  const newMsgs: ConversationMessage[] = [
    {
      id: `m_pres_${ts}`,
      round: state.currentRound,
      season: state.season,
      sender: 'president',
      senderName: presName,
      text: presidentLine,
    },
    {
      id: `m_reply_${ts + 1}`,
      round: state.currentRound,
      season: state.season,
      sender: 'contact',
      senderName: contactName,
      text: contactReply,
      impactSummary,
    },
  ];

  const updatedThread: ConversationThread = {
    contactId,
    category,
    lastTalkedRound: state.currentRound,
    lastTalkedSeason: state.season,
    messages: [...(prevThread?.messages || []), ...newMsgs].slice(-24),
  };

  return {
    state: {
      ...state,
      clubs: nextClubs,
      players: nextPlayers,
      scouts: nextScouts,
      finances: nextFinances.slice(0, 90),
      town: nextTown,
      owner: nextOwner,
      proposals: nextProposals,
      playerTrust: nextPlayerTrust,
      conversations: {
        ...(state.conversations || {}),
        [contactId]: updatedThread,
      },
      newsFeed: generatedNews
        ? prependNewsArticles(state.newsFeed, [generatedNews])
        : state.newsFeed,
    },
    impactSummary,
  };
}
