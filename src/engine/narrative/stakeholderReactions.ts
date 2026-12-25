import type {
  MatchPlayerPerformance,
  MatchReactionComment,
  MatchReactionSentiment,
  Player,
} from '../../types/game';
import {
  formatScore,
  pickVariant,
  type PostMatchNarrativeContext,
} from './narrativeContext';

export function buildBoardReaction(ctx: PostMatchNarrativeContext): MatchReactionComment {
  const { report, userClub, oppClub, myGoals, oppGoals } = ctx;
  const score = formatScore(myGoals, oppGoals);
  const financialNote =
    ctx.balanceHealth === 'critica'
      ? ' Com o caixa pressionado, cada premiação e valorização de elenco ganha peso dobrado.'
      : ctx.balanceHealth === 'apertada'
        ? ' O orçamento pede disciplina antes de qualquer movimentação extra no mercado.'
        : '';

  const objNote =
    ctx.leagueObjective && !ctx.isKnockout
      ? ctx.myRank <= ctx.leagueObjective.targetValue
        ? ` Seguimos alinhados à meta definida pela gestão (${ctx.leagueObjective.title.toLowerCase()}).`
        : ctx.won
          ? ` Ainda estamos abaixo da meta traçada pela gestão (${ctx.leagueObjective.title.toLowerCase()}), então manter essa sequência é essencial.`
          : ` Estamos abaixo da meta traçada pela gestão (${ctx.leagueObjective.title.toLowerCase()}), exigindo correção de rota.`
      : '';

  let sentiment: MatchReactionSentiment;
  let text: string;

  if (ctx.isKnockout && ctx.isFinal && ctx.won) {
    sentiment = 'positivo';
    text = `Conquista institucional de enorme relevância. O título ${ctx.inCompText} consolida o projeto esportivo, amplia receitas de premiação e fortalece a marca do ${userClub.name}.${financialNote}`;
  } else if (ctx.isKnockout && ctx.isFinal && ctx.lost) {
    sentiment = 'neutro';
    text = `Chegar à decisão ${ctx.inCompText} confirma a competitividade do projeto, embora a perda do título frustre o planejamento. Foco em capitalizar a campanha e manter solidez na temporada.${financialNote}`;
  } else if (ctx.isKnockout && ctx.won) {
    sentiment = 'positivo';
    text = `Classificação estratégica ${ctx.inCompText}. Avançar garante premiação importante, valoriza os ativos do elenco e sustenta o cronograma financeiro da temporada.${financialNote}`;
  } else if (ctx.isKnockout && ctx.lost) {
    sentiment = ctx.decidedOnPenalties ? 'neutro' : 'critico';
    text = `A eliminação ${ctx.inCompText} reduz a receita projetada de premiações e obriga ajuste de prioridades no calendário.${ctx.presidentCupTarget ? ` Nossa meta na competição (${ctx.presidentCupTarget}) não se cumpriu.` : ''} Vamos avaliar os próximos passos com serenidade.${financialNote}`;
  } else if (ctx.won && ctx.isDerby) {
    sentiment = 'positivo';
    text = `Vitória em clássico (${score}) repercute dentro e fora de campo: fortalece o ambiente institucional, eleva o engajamento da torcida e ajuda na tabela (${ctx.myRank}º lugar).${objNote}`;
  } else if (ctx.won && ctx.outplayedByStats && ctx.inTopFour) {
    sentiment = 'positivo';
    text = `Pontuação máxima mantida no G-4 (${ctx.myRank}º). Sabemos que o desempenho pode evoluir, mas consistência de resultados é o que protege nossas metas esportivas e comerciais.${financialNote}`;
  } else if (ctx.inTopFour || ctx.presidentAmbition === 'titulo') {
    if (ctx.won) {
      sentiment = 'positivo';
      text = `Resultado importante para sustentar a briga no topo (${ctx.myRank}º lugar). Regularidade mantém o clube competitivo e protege o valor de mercado do elenco.${objNote}`;
    } else if (ctx.drew) {
      sentiment = ctx.presidentAmbition === 'titulo' ? 'critico' : 'neutro';
      text = `Empate diante do ${oppClub.shortName} mantém o ${userClub.shortName} em ${ctx.myRank}º, mas exige atenção para não perder fôlego frente aos concorrentes diretos.${objNote}`;
    } else {
      sentiment = ctx.isShockLoss || ctx.coachUnderPressure ? 'tenso' : 'neutro';
      text = ctx.isShockLoss
        ? `Um tropeço inesperado como esse (${score}) foge do padrão exigido para quem mira o topo (${ctx.myRank}º). Precisamos de resposta rápida.${financialNote}`
        : `${ctx.inTopFour ? `Seguimos no G-4 (${ctx.myRank}º)` : `Fora do G-4 (${ctx.myRank}º)`}, mas derrotas como a de hoje precisam ser corrigidas imediatamente para não comprometer o planejamento.${objNote}`;
    }
  } else if (ctx.inRelegationZone) {
    if (ctx.won) {
      sentiment = 'neutro';
      text = `Respiro fundamental na tabela (${ctx.myRank}º). Uma vitória isolada não resolve o cenário: precisamos encadear pontos para evitar risco esportivo e financeiro.${financialNote}`;
    } else if (ctx.drew) {
      sentiment = 'critico';
      text = `Somar apenas um ponto na zona de risco (${ctx.myRank}º) não basta. A diretoria espera postura mais incisiva na sequência e avalia o elenco com cuidado.${financialNote}`;
    } else {
      sentiment = 'tenso';
      text = `Cenário de alerta máximo em ${ctx.myRank}º lugar. ${ctx.coachUnderPressure ? 'A cobrança interna sobre a comissão técnica cresce, ' : ''}e o departamento de futebol monitora alternativas caso a reação não venha logo.${financialNote}`;
    }
  } else {
    if (ctx.won) {
      sentiment = 'positivo';
      text = `Vitória sólida que aproxima o ${userClub.shortName} do bloco superior (${ctx.myRank}º lugar). Seguimos buscando equilíbrio entre ambição esportiva e responsabilidade de caixa.${objNote}`;
    } else if (ctx.drew) {
      sentiment = 'neutro';
      text = `Empate que mantém estabilidade no meio da tabela (${ctx.myRank}º), mas o elenco tem margem para buscar mais pontos nas próximas rodadas.${objNote}`;
    } else {
      sentiment = ctx.streak.lossStreak >= 3 ? 'tenso' : 'critico';
      text = `A derrota nos deixa em ${ctx.myRank}º lugar e reduz a gordura na competição.${ctx.streak.lossStreak >= 3 ? ` Já são ${ctx.streak.lossStreak} derrotas seguidas na liga.` : ''} Cobramos reação consistente dentro do planejamento aprovado.${financialNote}`;
    }
  }

  return {
    id: `react_board_${report.fixtureId}`,
    source: 'diretoria',
    authorName: ctx.directorName,
    authorRole: ctx.directorRole,
    sentiment,
    text: text.trim(),
  };
}

type ProtagonistTag =
  | 'super_sub'
  | 'debut'
  | 'gk_hero'
  | 'brace'
  | 'scorer'
  | 'defensive_anchor'
  | 'assister'
  | 'captain_crisis'
  | 'personal_life'
  | 'best_fallback'
  | 'sub_friction'
  | 'red_card'
  | 'missed_penalty'
  | 'individual_failure'
  | 'departing';

interface PlayerCandidate {
  perf: MatchPlayerPerformance;
  tag: ProtagonistTag;
  priority: number;
}

function getPersonalityFlavor(player: Player | undefined): {
  isEmotional: boolean;
  isLeader: boolean;
  isHumblePro: boolean;
  isAmbitiousOrVain: boolean;
  isResilient: boolean;
} {
  const p = player?.personality;
  if (!p) {
    return {
      isEmotional: false,
      isLeader: false,
      isHumblePro: true,
      isAmbitiousOrVain: false,
      isResilient: false,
    };
  }
  return {
    isEmotional: p.temperament <= 45 || p.archetype === 'Temperamental',
    isLeader: (p.leadership ?? 55) >= 74 || p.archetype === 'Líder de Vestiário',
    isHumblePro: p.professionalism >= 72 || p.archetype === 'Profissional Exemplar',
    isAmbitiousOrVain: p.ambition >= 78 || (p.vanity ?? 45) >= 74,
    isResilient: (p.resilience ?? p.composure) >= 75,
  };
}

function composePlayerQuote(
  ctx: CtxWithLateHelper,
  perf: MatchPlayerPerformance,
  tag: ProtagonistTag,
): { sentiment: MatchReactionSentiment; text: string } {
  const player = ctx.state.players?.[perf.playerId];
  const traits = getPersonalityFlavor(player);
  const { userClub, oppClub } = ctx;

  let sentiment: MatchReactionSentiment = ctx.won ? 'positivo' : ctx.drew ? 'neutro' : 'critico';
  let text: string;

  switch (tag) {
    case 'super_sub':
      sentiment = ctx.won ? 'positivo' : 'neutro';
      text = traits.isAmbitiousOrVain
        ? `Entrei em ${perf.minutes} minutos e mostrei que mereço mais espaço. Fico feliz por ${perf.goals > 0 ? 'marcar' : 'dar assistência'} e ajudar o ${userClub.shortName} contra o ${oppClub.shortName}.`
        : `Trabalhei pronto no banco e aproveitei a oportunidade (${perf.minutes} min). O importante é estar inteiro para responder quando o grupo precisa.`;
      break;
    case 'debut':
      sentiment = ctx.won ? 'positivo' : ctx.drew ? 'neutro' : 'neutro';
      text = ctx.won
        ? `Estrear pelo ${userClub.shortName} com vitória sobre o ${oppClub.shortName} é um momento que vou guardar para sempre. Só tenho a agradecer ao grupo pela confiança.`
        : `A estreia tem um peso enorme para mim, mesmo com o resultado abaixo. Senti o ritmo do jogo e vou evoluir rápido para ajudar o clube.`;
      break;
    case 'gk_hero':
      sentiment = ctx.won ? 'positivo' : 'neutro';
      text = ctx.won
        ? `Foi um jogo de muito trabalho (${perf.saves} defesas), mas ali atrás a concentração não pode cair. ${perf.cleanSheet ? 'Saímos sem sofrer gols, o que dá moral gigante.' : 'Seguramos o resultado até o fim.'}`
        : `Fiz o que pude para manter o time vivo (${perf.saves} defesas), mas preferia não ter sido tão exigido. Vamos nos fechar ainda mais como grupo.`;
      break;
    case 'brace':
      sentiment = ctx.won ? 'positivo' : 'neutro';
      text = ctx.won
        ? traits.isHumblePro
          ? `Fazer ${perf.goals} gols recompensa a semana de treinos e o trabalho de quem criou as jogadas para mim. Grande vitória contra o ${oppClub.shortName}.`
          : `Noite inesquecível! ${perf.goals} gols${ctx.isDerby ? ' em clássico' : ''} para decidir pelo ${userClub.shortName}. Quero manter esse nível.`
        : `Balançar a rede ${perf.goals} vezes e não vencer deixa um sentimento duro. Trocaria os gols pelos pontos, sem dúvida.`;
      break;
    case 'scorer':
      sentiment = ctx.won ? 'positivo' : 'neutro';
      text = ctx.won
        ? `Fui frio na hora da finalização e conseguimos vencer o ${oppClub.shortName}. ${ctx.isLateGoal(perf) ? 'Marcar no fim diante da torcida é arrepiante.' : 'Valeu pela entrega coletiva.'}`
        : `O gol serviu para lutar, mas saio incomodado pelo resultado final. Precisamos transformar esforço em pontos.`;
      break;
    case 'defensive_anchor':
      sentiment = ctx.won ? 'positivo' : ctx.drew ? 'neutro' : 'critico';
      text = ctx.won
        ? `Sabíamos que seria um jogo de duelos (${perf.tackles + perf.interceptions} recuperações). Competir sem bola foi o segredo para segurar o ${oppClub.shortName}.`
        : `Defendemos forte em vários trechos, mas nesse nível um descuido custa o placar. Seguimos juntos.`;
      break;
    case 'assister':
      sentiment = ctx.won ? 'positivo' : 'neutro';
      text = `Li bem os espaços para deixar meus companheiros em condição (${perf.keyPasses} ${perf.keyPasses === 1 ? 'passe decisivo' : 'passes decisivos'}). ${ctx.won ? 'Quando a equipe se movimenta assim, tudo fica mais simples.' : 'Faltou um detalhe para sairmos com a vitória.'}`;
      break;
    case 'captain_crisis':
      sentiment = ctx.isKnockout || ctx.isDerby ? 'tenso' : 'critico';
      text = traits.isEmotional
        ? `Chega de dar desculpa. Como capitão, sei que o ${userClub.shortName} não pode jogar assim em jogo grande — vamos nos cobrar forte no vestiário.`
        : `Momento difícil exige liderança e cabeça fria. Assumo a parte que me cabe, blindo o elenco e garanto resposta em campo na próxima rodada.`;
      break;
    case 'personal_life':
      sentiment = ctx.won ? 'positivo' : 'neutro';
      text = `Dedico essa atuação à minha família e ao meu filho que acabou de nascer! ${ctx.won ? 'Vitória especial para fechar a semana.' : 'Mesmo sem vencer, entrei em campo motivado demais.'}`;
      break;
    case 'sub_friction':
      sentiment = 'tenso';
      text = traits.isEmotional
        ? `Não gostei de sair aos ${perf.subbedOutMinute}'. Eu estava inteiro e queria ajudar a decidir. Vou conversar com a comissão porque não engulo sair assim.`
        : `Respeito a escolha da comissão, mas fiquei chateado por sair aos ${perf.subbedOutMinute}'. Queria seguir em campo e vou trabalhar para mostrar isso nos treinos.`;
      break;
    case 'red_card':
      sentiment = 'tenso';
      text = traits.isEmotional
        ? `Acabei passando do ponto na dividida e assumo meu erro. Não vou ficar me justificando, peço desculpa ao vestiário e à torcida.`
        : `Peço desculpas ao elenco e à torcida pela expulsão. Foi um lance forte que nos prejudicou e vou compensar assim que voltar.`;
      break;
    case 'missed_penalty':
      sentiment = 'critico';
      text = traits.isResilient
        ? `Bateu quem teve coragem de assumir a responsabilidade. Dói perder o pênalti, mas não vou me esconder — na próxima vou estar pronto.`
        : `Saio muito frustrado pelo pênalti perdido. Sei quanto pesou no jogo e devo uma resposta melhor ao grupo.`;
      break;
    case 'individual_failure':
      sentiment = 'critico';
      text = traits.isEmotional
        ? `Estou muito irritado comigo mesmo. Fiquei muito abaixo hoje e sei que comprometi parte do jogo. Agora é fechar a boca e trabalhar.`
        : `Assumo que não tive uma boa atuação (nota ${perf.rating.toFixed(1)}). Faz parte do futebol reconhecer quando ficamos devendo e responder no treino.`;
      break;
    case 'departing':
      sentiment = 'neutro';
      text = `Enquanto eu estiver vestindo a camisa do ${userClub.shortName}, vou entregar tudo dentro de campo. Meu futuro se resolve fora das quatro linhas.`;
      break;
    case 'best_fallback':
    default:
      text = ctx.won
        ? traits.isLeader
          ? `O mérito hoje é da união do vestiário. Cumprimos o plano tático e colhemos uma vitória madura contra o ${oppClub.shortName}.`
          : `Partida séria, de muita entrega coletiva. Feliz por contribuir e sair com o resultado positivo.`
        : `Saímos frustrados porque esse elenco tem capacidade para entregar mais. Vamos corrigir os detalhes na semana.`;
      break;
  }

  return { sentiment, text };
}

type CtxWithLateHelper = PostMatchNarrativeContext & {
  isLateGoal: (perf: MatchPlayerPerformance) => boolean;
};

export function buildPlayerReactions(ctx: PostMatchNarrativeContext): MatchReactionComment[] {
  const enrichedCtx: CtxWithLateHelper = {
    ...ctx,
    isLateGoal: (perf) => Boolean(ctx.lateGoalByUser && ctx.lateGoalByUser.playerId === perf.playerId),
  };

  const candidates: PlayerCandidate[] = [];
  const push = (perf: MatchPlayerPerformance | undefined, tag: ProtagonistTag, priority: number) => {
    if (!perf) return;
    candidates.push({ perf, tag, priority });
  };

  // Vary protagonist pool based on REAL match story (not always highest rating!)
  push(ctx.superSubHero, 'super_sub', 95);
  if (ctx.debutUsers[0]) push(ctx.debutUsers[0].perf, 'debut', ctx.won || ctx.debutUsers[0].perf.goals > 0 ? 92 : 76);
  push(ctx.gkHero, 'gk_hero', ctx.outplayedByStats || ctx.userCleanSheet ? 91 : 80);
  if (ctx.personalLifeUser?.isPublicSafe && (ctx.won || ctx.personalLifeUser.perf.goals > 0)) {
    push(ctx.personalLifeUser.perf, 'personal_life', 89);
  }
  const braceScorer = ctx.scorerUsers.find((p) => p.goals >= 2);
  push(braceScorer, 'brace', 90);
  if (ctx.lateGoalByUser) {
    const latePerf = ctx.scorerUsers.find((p) => p.playerId === ctx.lateGoalByUser!.playerId);
    push(latePerf, 'scorer', 93);
  }
  push(ctx.scorerUsers[0], 'scorer', 84);
  push(ctx.defensiveAnchor, 'defensive_anchor', ctx.userCleanSheet && !braceScorer ? 82 : 70);
  push(ctx.assistUsers[0], 'assister', 78);
  if (ctx.captainPerf && (ctx.lost || ctx.isDerby || ctx.isKnockout)) {
    push(ctx.captainPerf, 'captain_crisis', ctx.lost ? 88 : 74);
  }
  push(ctx.bestUserPlayer, 'best_fallback', 60);

  // Deduplicate keeping highest priority per player, then break close ties deterministically
  const bestByPlayer = new Map<string, PlayerCandidate>();
  for (const c of candidates) {
    const prev = bestByPlayer.get(c.perf.playerId);
    if (!prev || c.priority > prev.priority) {
      bestByPlayer.set(c.perf.playerId, c);
    }
  }

  const orderedPrimary = [...bestByPlayer.values()]
    .map((c) => ({
      ...c,
      effectivePriority: c.priority + pickVariant(ctx.baseSeed, `prio_${c.perf.playerId}`, [0, 1, 2, 3]),
    }))
    .sort((a, b) => b.effectivePriority - a.effectivePriority || a.perf.playerId.localeCompare(b.perf.playerId));

  const primary = orderedPrimary[0];
  const reactions: MatchReactionComment[] = [];

  if (primary) {
    const quote = composePlayerQuote(enrichedCtx, primary.perf, primary.tag);
    const debutKind =
      primary.tag === 'debut'
        ? ctx.debutUsers.find((d) => d.perf.playerId === primary.perf.playerId)?.debutKind
        : undefined;
    const roleDetail =
      primary.tag === 'super_sub'
        ? `${primary.perf.position} · ${primary.perf.minutes} min (saiu do banco) · Nota ${primary.perf.rating.toFixed(1)}`
        : primary.tag === 'debut'
          ? `${primary.perf.position} · ${debutKind === 'club' ? 'Estreia pelo clube' : 'Estreante'} · Nota ${primary.perf.rating.toFixed(1)}`
          : `${primary.perf.position} · Nota ${primary.perf.rating.toFixed(1)}`;
    reactions.push({
      id: `react_player1_${ctx.report.fixtureId}`,
      source: 'jogador',
      authorName: primary.perf.playerName,
      authorRole: roleDetail,
      sentiment: quote.sentiment,
      text: quote.text,
      relatedPlayerId: primary.perf.playerId,
    });
  }

  // Secondary contrasting voice: friction, red card, missed penalty, individual failure, departing player, or contrasting role
  const secondCandidates: PlayerCandidate[] = [];
  const usedId = primary?.perf.playerId;

  const subFriction = ctx.subFrictionUsers.find((p) => p.playerId !== usedId);
  if (subFriction) secondCandidates.push({ perf: subFriction, tag: 'sub_friction', priority: 98 });

  const redCard = ctx.redCardUsers.find((p) => p.playerId !== usedId);
  if (redCard) secondCandidates.push({ perf: redCard, tag: 'red_card', priority: 95 });

  if (ctx.missedPenaltyByUser && ctx.missedPenaltyByUser.playerId !== usedId) {
    const penPerf = ctx.userPlayers.find((p) => p.playerId === ctx.missedPenaltyByUser!.playerId);
    if (penPerf) secondCandidates.push({ perf: penPerf, tag: 'missed_penalty', priority: 92 });
  }

  const failure = ctx.individualFailureUsers.find((p) => p.playerId !== usedId);
  if (failure && (ctx.lost || failure.rating <= 5.6)) {
    secondCandidates.push({ perf: failure, tag: 'individual_failure', priority: 84 });
  }

  const departing = ctx.departingUsers.find((d) => d.perf.playerId !== usedId);
  if (departing && (departing.perf.goals > 0 || departing.perf.minutes >= 60)) {
    secondCandidates.push({ perf: departing.perf, tag: 'departing', priority: 70 });
  }

  // Allow a contrasting hero/defender voice in big matches (derby/knockout/high scoring) when no negative voice exists
  if (secondCandidates.length === 0 && (ctx.isDerby || ctx.isKnockout || ctx.highScoring)) {
    const alt = orderedPrimary.find((c) => c.perf.playerId !== usedId);
    if (alt) secondCandidates.push(alt);
  }

  const secondary = secondCandidates.sort((a, b) => b.priority - a.priority)[0];
  if (secondary) {
    const quote = composePlayerQuote(enrichedCtx, secondary.perf, secondary.tag);
    reactions.push({
      id: `react_player2_${ctx.report.fixtureId}`,
      source: 'jogador',
      authorName: secondary.perf.playerName,
      authorRole: `${secondary.perf.position} · Nota ${secondary.perf.rating.toFixed(1)}`,
      sentiment: quote.sentiment,
      text: quote.text,
      relatedPlayerId: secondary.perf.playerId,
    });
  }

  return reactions;
}
