import type { MatchReactionComment, MatchReactionSentiment } from '../../types/game';
import {
  formatScore,
  pickVariant,
  type PostMatchNarrativeContext,
} from './narrativeContext';

function buildPressHeadlineAndBody(ctx: PostMatchNarrativeContext): {
  sentiment: MatchReactionSentiment;
  headline: string;
  text: string;
  outlet: string;
} {
  const { report, userClub, oppClub, myGoals, oppGoals, myStats, oppStats, baseSeed } = ctx;
  const score = formatScore(myGoals, oppGoals);
  const fullScore = `${report.homeShortName} ${report.homeGoals}x${report.awayGoals} ${report.awayShortName}`;
  const outlet = pickVariant(baseSeed, 'press_outlet', [
    'Gazeta do Gramado',
    'Diário da Bola BR',
    'Folha Regional',
    'Arena 360',
  ]);

  const workedDec = ctx.workedDecisions[0];
  const badDec = ctx.backfiredDecisions[0];
  const topScorer = ctx.scorerUsers[0];
  const keyStandout = ctx.superSubHero || ctx.gkHero || ctx.bestUserPlayer || ctx.mvp;
  const failure = ctx.individualFailureUsers[0];
  const debut = ctx.debutUsers[0];

  // Editorial stance: polemica, cobranca, critica, analise, elogio
  if (ctx.controversy) {
    const c = ctx.controversy;
    const impactNote = c.impactOnScore
      ? 'O lance pesou diretamente na construção do placar.'
      : 'Mesmo sem definir sozinho o resultado, o episódio monopolizou o debate pós-jogo.';
    const statsTail = `Fora da arbitragem, o ${userClub.shortName} produziu ${myStats.xg.toFixed(2)} de xG contra ${oppStats.xg.toFixed(2)} do ${oppClub.shortName}${ctx.decidedOnPenalties ? ` antes da disputa de pênaltis (${report.penaltiesScore})` : ''}.`;
    const headline = ctx.controversyHurtUser
      ? pickVariant(baseSeed, 'press_cont_hurt', [
          `Polêmica aos ${c.minute}' marca revés e reclamações do ${userClub.shortName} diante do ${oppClub.shortName}`,
          `${c.headline}: arbitragem vira centro do pós-jogo em ${fullScore}`,
        ])
      : ctx.controversyHelpedUser
        ? pickVariant(baseSeed, 'press_cont_help', [
            `${userClub.shortName} leva a melhor em ${fullScore}, mas lance aos ${c.minute}' divide opiniões`,
            `Vitória sob debate: arbitragem repercute após ${c.headline.toLowerCase()}`,
          ])
        : `Arbitragem rouba a cena em ${fullScore}`;
    const body = `${c.description} ${impactNote} ${statsTail}${ctx.won && ctx.outplayedByStats ? ` Mesmo beneficiado ou não, o ${userClub.shortName} foi inferior em volume (${oppStats.shots} finalizações sofridas).` : ''}`;
    return { sentiment: 'tenso', headline, text: body, outlet };
  }

  if (ctx.decidedOnPenalties) {
    if (ctx.won) {
      return {
        sentiment: 'positivo',
        outlet,
        headline: pickVariant(baseSeed, 'press_pen_win', [
          `${userClub.shortName} é letal nos pênaltis (${report.penaltiesScore}) e avança ${ctx.inCompText}`,
          `Decisão nos detalhes: ${userClub.shortName} elimina o ${oppClub.shortName} nas penalidades`,
        ]),
        text: `Após ${score} nos 90 minutos (${myStats.shots}x${oppStats.shots} em chutes, xG ${myStats.xg.toFixed(2)} x ${oppStats.xg.toFixed(2)}), o ${userClub.name} manteve a calma nas cobranças e carimbou a vaga ${ctx.inCompText}.${ctx.gkHero ? ` ${ctx.gkHero.playerName} já havia sido decisivo durante o jogo com ${ctx.gkHero.saves} defesas.` : ''}`,
      };
    }
    return {
      sentiment: ctx.dominantByStats ? 'neutro' : 'critico',
      outlet,
      headline: pickVariant(baseSeed, 'press_pen_loss', [
        `Cruel nos pênaltis: ${userClub.shortName} cai diante do ${oppClub.shortName} (${report.penaltiesScore})`,
        `Fim da linha ${ctx.inCompText}: ${oppClub.shortName} supera o ${userClub.shortName} nas penalidades`,
      ]),
      text: `Depois de empate por ${score} no tempo regulamentar (${myStats.xg.toFixed(2)} x ${oppStats.xg.toFixed(2)} em xG), a definição foi para a marca da cal e terminou com eliminação do ${userClub.name}.${ctx.missedPenaltyByUser ? ` Ainda no tempo normal, ${ctx.missedPenaltyByUser.playerName} desperdiçou uma cobrança.` : ''}`,
    };
  }

  if (ctx.won && ctx.outplayedByStats) {
    return {
      sentiment: 'neutro',
      outlet,
      headline: pickVariant(baseSeed, 'press_ugly_win', [
        `${userClub.shortName} vence sem convencer: eficiência supera domínio do ${oppClub.shortName}`,
        `Placar engana em ${fullScore}: ${userClub.shortName} sobrevive à pressão e leva os pontos`,
        `Vitória pragmática do ${userClub.shortName}, mas atuação acende alerta defensivo`,
      ]),
      text: `O ${userClub.name} saiu com ${score}${ctx.isDerby ? ' no clássico' : ''}, mas cedeu ${oppStats.shots} finalizações e produziu menos perigo (xG ${myStats.xg.toFixed(2)} contra ${oppStats.xg.toFixed(2)}). ${ctx.gkHero ? `${ctx.gkHero.playerName} (${ctx.gkHero.saves} defesas) sustentou o resultado.` : `${keyStandout?.playerName || 'A eficiência pontual'} compensou uma jornada abaixo do esperado na criação.`}${ctx.coachUnderPressure ? ` Alívio no placar para ${ctx.coachName}, ainda sob escrutínio pelo rendimento.` : ''}`,
    };
  }

  if (ctx.lost && (ctx.dominantByStats || ctx.wastefulLoss)) {
    return {
      sentiment: ctx.isKnockout ? 'critico' : 'neutro',
      outlet,
      headline: pickVariant(baseSeed, 'press_unfair_loss', [
        `Castigo pela pontaria: ${userClub.shortName} domina ações, mas cai para o ${oppClub.shortName}`,
        `${userClub.shortName} cria o bastante para vencer, desperdiça e perde por ${score}`,
        `Futebol não perdoa: volume ofensivo não salva o ${userClub.shortName} em ${fullScore}`,
      ]),
      text: `Os números expõem o paradoxo de ${fullScore}: o ${userClub.shortName} finalizou ${myStats.shots} vezes (xG ${myStats.xg.toFixed(2)} contra ${oppStats.xg.toFixed(2)}), mas pecou na definição (${myStats.bigChancesMissed} grandes chances perdidas)${ctx.missedPenaltyByUser ? ` e ainda viu ${ctx.missedPenaltyByUser.playerName} perder um pênalti` : ''}. O ${oppClub.shortName} foi cirúrgico e levou ${ctx.isKnockout ? `a vaga ${ctx.inCompText}` : 'os três pontos'}.`,
    };
  }

  if (ctx.won && ctx.isFinal) {
    return {
      sentiment: 'positivo',
      outlet,
      headline: `É campeão! ${userClub.name} supera o ${oppClub.name} e conquista a taça ${ctx.inCompText}`,
      text: `Em decisão de alto peso, o ${userClub.shortName} venceu por ${score} (xG ${myStats.xg.toFixed(2)} x ${oppStats.xg.toFixed(2)}) e confirmou o título.${topScorer ? ` ${topScorer.playerName} marcou seu nome na final.` : ''}${workedDec ? ` A leitura de ${ctx.coachName} (${workedDec.title.toLowerCase()}) ajudou a consolidar a conquista.` : ''}`,
    };
  }

  if (ctx.lost && ctx.isFinal) {
    return {
      sentiment: 'critico',
      outlet,
      headline: `${userClub.shortName} fica com o vice ${ctx.inCompText} após revés por ${score}`,
      text: `No jogo mais pesado da temporada, o ${oppClub.name} foi superior nos momentos decisivos e levou a taça. O ${userClub.shortName} terminou com ${myStats.shots} finalizações e xG de ${myStats.xg.toFixed(2)}, insuficiente para evitar a frustração.`,
    };
  }

  if (ctx.won && ctx.isDerby) {
    return {
      sentiment: 'positivo',
      outlet,
      headline: pickVariant(baseSeed, 'press_derby_win', [
        `Clássico é do ${userClub.shortName}! Vitória por ${score} sobre o ${oppClub.shortName}`,
        `${userClub.shortName} impõe respeito no rival e sai em alta de ${fullScore}`,
      ]),
      text: `Em duelo carregado de rivalidade, o ${userClub.name} suportou a tensão${ctx.isComebackWin ? ' e buscou a virada' : ''} para fechar em ${score} (xG ${myStats.xg.toFixed(2)} x ${oppStats.xg.toFixed(2)}). ${keyStandout ? `${keyStandout.playerName} (nota ${keyStandout.rating.toFixed(1)}) virou símbolo da noite.` : 'A coletividade fez a diferença.'}${ctx.rivalryRecordSummary ? ` ${ctx.rivalryRecordSummary}.` : ''}${ctx.historicalContextNote ? ` Contexto recente: ${ctx.historicalContextNote}.` : ''}`,
    };
  }

  if (ctx.lost && ctx.isDerby) {
    return {
      sentiment: 'tenso',
      outlet,
      headline: pickVariant(baseSeed, 'press_derby_loss', [
        `Derrota no clássico amplia cobrança sobre o ${userClub.shortName}`,
        `${oppClub.shortName} vence o rival e expõe falhas do ${userClub.shortName} em ${fullScore}`,
      ]),
      text: `Perder para o ${oppClub.name} sempre cobra um preço maior. ${ctx.redCardUsers[0] ? `A expulsão de ${ctx.redCardUsers[0].playerName} desequilibrou o confronto.` : `O ${userClub.shortName} cedeu ${oppStats.xg.toFixed(2)} de xG e não conseguiu responder à intensidade do adversário.`}${ctx.coachUnderPressure ? ` A pressão sobre ${ctx.coachName} cresce imediatamente.` : ''}${ctx.rivalryRecordSummary ? ` ${ctx.rivalryRecordSummary}.` : ''}${ctx.historicalContextNote ? ` Contexto recente: ${ctx.historicalContextNote}.` : ''}`,
    };
  }

  if (ctx.won && ctx.blowoutWin) {
    return {
      sentiment: 'positivo',
      outlet,
      headline: pickVariant(baseSeed, 'press_blowout', [
        `Atuação de almanaque: ${userClub.shortName} atropela o ${oppClub.shortName} por ${score}`,
        `Goleada e autoridade: ${userClub.name} domina de ponta a ponta em ${fullScore}`,
      ]),
      text: `Sem dar respiro ao ${oppClub.shortName}, o ${userClub.shortName} acumulou ${myStats.possessionPct}% de posse, ${myStats.shots} chutes e ${myStats.xg.toFixed(2)} de xG. ${topScorer && topScorer.goals >= 2 ? `${topScorer.playerName} brilhou com ${topScorer.goals} gols.` : `${ctx.bestUserPlayer?.playerName || 'O conjunto'} ditou o ritmo da partida.`}${ctx.streak.winStreak >= 3 ? ` Já são ${ctx.streak.winStreak} vitórias seguidas na liga.` : ''}`,
    };
  }

  if (ctx.won && ctx.isUpsetWin) {
    return {
      sentiment: 'positivo',
      outlet,
      headline: pickVariant(baseSeed, 'press_upset', [
        `Zebra no ${report.stadiumName}: ${userClub.shortName} derruba o favorito ${oppClub.shortName}`,
        `Resultado de peso: ${userClub.shortName} contraria prognósticos e vence por ${score}`,
      ]),
      text: `Mesmo apontado como azarão antes da bola rolar, o ${userClub.name} competiu em alto nível, registrou xG de ${myStats.xg.toFixed(2)} e superou o ${oppClub.name}.${ctx.isComebackWin ? ' A equipe ainda precisou virar o placar.' : ''} ${workedDec ? `As mudanças de ${ctx.coachName} tiveram efeito direto no controle do jogo.` : `${keyStandout?.playerName || 'A aplicação tática'} fez a diferença.`}`,
    };
  }

  if (ctx.lost && (ctx.heavyLoss || ctx.isShockLoss)) {
    const dominated = ctx.heavyLoss || ctx.outplayedByStats;
    return {
      sentiment: ctx.isShockLoss ? 'tenso' : 'critico',
      outlet,
      headline: dominated
        ? pickVariant(baseSeed, 'press_heavy_loss', [
            `Noite de apagar a luz: ${userClub.shortName} é dominado e perde por ${score} para o ${oppClub.shortName}`,
            `Derrota severa do ${userClub.shortName} expõe problemas estruturais em ${fullScore}`,
          ])
        : pickVariant(baseSeed, 'press_shock_loss', [
            `Tropeço inesperado: favorito ${userClub.shortName} cai para o ${oppClub.shortName} (${score})`,
            `Resultado surpreendente em ${fullScore} aumenta a cobrança no ${userClub.shortName}`,
          ]),
      text: `O ${userClub.name} entrou como ${ctx.isShockLoss ? 'favorito, mas ficou abaixo do esperado' : 'equipe vulnerável e não resistiu'} diante do ${oppClub.name} (${oppStats.shotsOnTarget} finalizações certas sofridas, xG cedido de ${oppStats.xg.toFixed(2)}).${failure ? ` ${failure.playerName} (nota ${failure.rating.toFixed(1)}) simbolizou o rendimento coletivo ruim.` : ''}${badDec ? ` A tentativa de correção de ${ctx.coachName} (${badDec.title.toLowerCase()}) não surtiu efeito.` : ''}`,
    };
  }

  if (ctx.drew && ctx.lowActionDraw) {
    return {
      sentiment: 'critico',
      outlet,
      headline: pickVariant(baseSeed, 'press_dull_draw', [
        `Jogo travado e pouca inspiração: ${fullScore} frustra no ${report.stadiumName}`,
        `Faltou repertório em ${fullScore}: ${userClub.shortName} e ${oppClub.shortName} pouco criam`,
      ]),
      text: `Apenas ${ctx.totalShots} finalizações somadas e xG combinado de ${ctx.totalXg.toFixed(2)} retratam uma partida pobre em criatividade. O ${userClub.shortName} teve ${myStats.possessionPct}% de posse, mas encontrou dificuldade para acelerar no último terço.`,
    };
  }

  if (ctx.drew && ctx.openThrillingDraw) {
    return {
      sentiment: 'neutro',
      outlet,
      headline: pickVariant(baseSeed, 'press_open_draw', [
        `Lá e cá eletrizante: ${fullScore} entrega chances de sobra, mas nenhum vencedor`,
        `Empate frenético em ${fullScore} premia espetáculo e pune defesas`,
      ]),
      text: `Com ${ctx.totalShots} finalizações e ${ctx.totalXg.toFixed(2)} de xG somados, ${userClub.shortName} e ${oppClub.shortName} trocaram ataques durante os 90 minutos.${ctx.isThrownLeadDraw ? ` Para o ${userClub.shortName}, fica o gosto amargo de ceder o empate após estar à frente.` : ctx.lateGoalByUser ? ` O gol tardio de ${ctx.lateGoalByUser.playerName} (${ctx.lateGoalByUser.minute}') evitou a derrota.` : ' O equilíbrio ofensivo superou a segurança defensiva dos dois lados.'}`,
    };
  }

  if (ctx.won) {
    const contextAngle = ctx.decisiveSubHero?.subInPlayer
      ? `Dedo do técnico: ${ctx.decisiveSubHero.subInPlayer.playerName} sai do banco e decide para o ${userClub.shortName}`
      : debut
        ? `Estreia promissora de ${debut.perf.playerName} embala vitória do ${userClub.shortName} por ${score}`
        : ctx.streak.winStreak >= 3
          ? `${userClub.shortName} emenda ${ctx.streak.winStreak}ª vitória seguida e consolida boa fase`
          : ctx.isComebackWin
            ? `Poder de reação: ${userClub.shortName} vira sobre o ${oppClub.shortName} (${score})`
            : `${userClub.shortName} faz jogo consistente e bate o ${oppClub.shortName} por ${score}`;
    const body = `${ctx.dominantByStats ? `Com domínio territorial e xG de ${myStats.xg.toFixed(2)} contra ${oppStats.xg.toFixed(2)}, ` : `Em partida controlada (${myStats.passAccuracyPct}% de acerto nos passes), `}o ${userClub.name} confirmou o triunfo${ctx.isKnockout ? ` e avançou ${ctx.inCompText}` : ` (agora em ${ctx.myRank}º lugar)`}.${ctx.decisiveSubHero?.subInPlayer ? ` A entrada de ${ctx.decisiveSubHero.subInPlayer.playerName} mudou a dinâmica ofensiva.` : topScorer ? ` ${topScorer.playerName} deixou sua marca.` : ''}`;
    return { sentiment: 'positivo', outlet, headline: contextAngle, text: body };
  }

  if (ctx.drew) {
    return {
      sentiment: ctx.wastefulDraw ? 'critico' : 'neutro',
      outlet,
      headline: ctx.wastefulDraw
        ? `${userClub.shortName} desperdiça volume e cede empate ao ${oppClub.shortName} (${score})`
        : `${userClub.shortName} e ${oppClub.shortName} ficam no ${score} em confronto equilibrado`,
      text: ctx.wastefulDraw
        ? `Com ${myStats.shots} chutes e ${myStats.bigChancesMissed} grandes chances perdidas, o ${userClub.name} deixou escapar dois pontos que poderiam mudar seu cenário na tabela (${ctx.myRank}º).`
        : `Sem grande disparidade (xG ${myStats.xg.toFixed(2)} x ${oppStats.xg.toFixed(2)}), o placar espelhou uma disputa estudada${ctx.streak.winlessStreak >= 3 ? `, mas aumenta para ${ctx.streak.winlessStreak} jogos o jejum do ${userClub.shortName}` : ''}.`,
    };
  }

  // Standard loss
  return {
    sentiment: ctx.coachUnderPressure || ctx.isKnockout ? 'tenso' : 'critico',
    outlet,
    headline: ctx.isKnockout
      ? `Eliminação ${ctx.inCompText}: ${oppClub.shortName} supera o ${userClub.shortName} por ${score}`
      : ctx.streak.lossStreak >= 3
        ? `Crise se agrava: ${userClub.shortName} sofre ${ctx.streak.lossStreak}ª derrota seguida`
        : `Atuação abaixo custa caro ao ${userClub.shortName} diante do ${oppClub.shortName} (${score})`,
    text: `O ${userClub.name} pouco ameaçou com regularidade (${myStats.xg.toFixed(2)} de xG) e viu o ${oppClub.name} construir o placar com ${oppStats.shotsOnTarget} chutes no alvo.${ctx.redCardUsers[0] ? ` A expulsão de ${ctx.redCardUsers[0].playerName} comprometeu a reação.` : ''}${ctx.isKnockout ? ` A queda encerra a campanha ${ctx.inCompText}.` : ` O clube fecha a rodada em ${ctx.myRank}º lugar.`}`,
  };
}

export function buildPressReaction(ctx: PostMatchNarrativeContext): MatchReactionComment {
  const press = buildPressHeadlineAndBody(ctx);
  const related = ctx.controversy?.playerId || ctx.superSubHero?.playerId || ctx.bestUserPlayer?.playerId;
  return {
    id: `react_press_${ctx.report.fixtureId}`,
    source: 'imprensa',
    authorName: press.outlet,
    authorRole: 'Coluna Pós-Jogo',
    sentiment: press.sentiment,
    headline: press.headline,
    text: press.text,
    relatedPlayerId: related,
  };
}

export function buildFanReaction(ctx: PostMatchNarrativeContext): MatchReactionComment {
  const { userClub, oppClub, myGoals, oppGoals, myStats, oppStats, baseSeed } = ctx;
  const score = formatScore(myGoals, oppGoals);
  const badDec = ctx.backfiredDecisions[0];
  const topScorer = ctx.scorerUsers[0];
  const worst = ctx.worstUserPlayer;

  let sentiment: MatchReactionSentiment = ctx.won ? 'positivo' : ctx.drew ? 'neutro' : 'critico';
  let text: string;

  if (ctx.controversyHurtUser) {
    sentiment = 'tenso';
    text = pickVariant(baseSeed, 'fan_cont', [
      `Mais uma vez prejudicados dentro de campo! Aos ${ctx.controversy!.minute}', ${ctx.controversy!.headline.toLowerCase()}. A arquibancada não vai esquecer esse absurdo.`,
      `Não dá para aceitar o que aconteceu aos ${ctx.controversy!.minute}'. O time brigou até o fim contra o ${oppClub.shortName}, mas o erro mudou o jogo.`,
    ]);
  } else if (ctx.won && ctx.outplayedByStats) {
    // Disagreement with coach/scoreline: ugly win STILL draws demand when expectations are high or approval isn't ecstatic
    if (ctx.fanApproval < 82 || ctx.fanExpectationsHigh) {
      sentiment = ctx.isDerby || ctx.isKnockout ? 'neutro' : 'critico';
      text = ctx.isDerby
        ? `Ganhar clássico sempre explode a arquibancada, mas que fique claro: levar ${oppStats.shots} chutes do ${oppClub.shortName} é passar aperto demais. Hoje valeu pela raça.`
        : `Os três pontos entraram na conta, mas a torcida cobra futebol melhor. Ser pressionado assim pelo ${oppClub.shortName} (xG cedido ${oppStats.xg.toFixed(2)}) não pode virar rotina.`;
    } else {
      sentiment = 'neutro';
      text = `Valeu pela entrega para segurar o ${score}, mesmo sofrendo mais do que queríamos. Dá para comemorar hoje e já ajustar o time para a próxima.`;
    }
  } else if (ctx.lost && (ctx.dominantByStats || (ctx.isExpectedLoss && ctx.xgDiff >= -0.25 && ctx.goalDiff >= -1))) {
    // Competitive/dominant loss earns genuine recognition from the stands!
    sentiment = ctx.isKnockout ? 'tenso' : 'neutro';
    text = ctx.isKnockout
      ? `Dói cair assim ${ctx.inCompText}, mas ninguém pode dizer que o time se escondeu. Criamos ${myStats.shots} chutes, lutamos até o fim e saímos de cabeça erguida pela entrega.`
      : pickVariant(baseSeed, 'fan_brave_loss', [
          `Resultado ingrato, mas o time honrou a camisa. Diante do ${oppClub.shortName} jogamos de igual para igual e merecíamos sorte melhor — aplausos pela postura.`,
          `Perder sempre irrita, mas hoje a arquibancada reconhece o esforço. Dominamos as ações (xG ${myStats.xg.toFixed(2)}) e só faltou a bola entrar.`,
        ]);
  } else if (ctx.won && ctx.isFinal) {
    sentiment = 'positivo';
    text = `Histórico! Solta o grito no ${userClub.stadiumName}: campeão ${ctx.inCompText} em cima do ${oppClub.shortName}! Obrigado a cada jogador que honrou essas cores.`;
  } else if (ctx.won && ctx.isDerby) {
    sentiment = 'positivo';
    text = ctx.isComebackWin
      ? `Virada épica em cima do rival! É disso que o ${userClub.shortName} é feito — alma, raça e arquibancada em festa!`
      : `Vitória de peso no clássico (${score})! ${topScorer ? `${topScorer.playerName} já caiu nas graças da torcida.` : 'O elenco representou a camisa.'}`;
  } else if (ctx.lost && ctx.isDerby) {
    sentiment = 'tenso';
    text = `Perder clássico para o ${oppClub.shortName} machuca demais. Falta respeito com a arquibancada repetir uma noite assim — queremos resposta imediata.`;
  } else if (ctx.won && ctx.highScoring) {
    text = `Que espetáculo! Futebol corajoso, gols e emoção até o fim. ${topScorer ? `${topScorer.playerName} incendiou o jogo!` : `Essa é a cara que queremos ver no ${userClub.shortName}!`}`;
  } else if (ctx.won && ctx.isUpsetWin) {
    text = `Ninguém acreditava, mas o ${userClub.shortName} calou os críticos contra o ${oppClub.shortName}! Que orgulho dessa entrega.`;
  } else if (ctx.won) {
    text = ctx.streak.winStreak >= 3
      ? `Embalados! Já são ${ctx.streak.winStreak} vitórias seguidas na liga e a arquibancada está jogando junto com o time.`
      : pickVariant(baseSeed, 'fan_win', [
          `Vitória importante sobre o ${oppClub.shortName}. ${ctx.bestUserPlayer ? `${ctx.bestUserPlayer.playerName} mandou bem` : 'O time competiu sério'} e seguimos embalando.`,
          `Missão cumprida em ${score}. Com essa postura, a torcida vai jogar junto a temporada inteira.`,
        ]);
  } else if (ctx.drew && ctx.lowActionDraw) {
    sentiment = 'critico';
    text = `Faltou ambição do começo ao fim. Pagar ingresso para ver um jogo sem intensidade contra o ${oppClub.shortName} deixa o torcedor impaciente.`;
  } else if (ctx.drew && ctx.openThrillingDraw) {
    sentiment = ctx.isThrownLeadDraw ? 'critico' : 'neutro';
    text = ctx.isThrownLeadDraw
      ? `Deixar escapar a vitória num jogo aberto desses é frustrante demais. O ataque entregou, mas a defesa precisa fechar a porta.`
      : `Empate maluco (${score})! Pelo menos o time não desistiu e entregou emoção até o apito final.`;
  } else if (ctx.drew) {
    sentiment = ctx.inRelegationZone || ctx.streak.winlessStreak >= 3 ? 'critico' : 'neutro';
    text = ctx.inRelegationZone
      ? `Na parte de baixo da tabela, empate em casa contra o ${oppClub.shortName} tem sabor de derrota. Precisamos somar de três em três.`
      : `Um ponto somado, mas ${myStats.bigChancesMissed > 0 ? 'as chances perdidas deixam gosto amargo' : 'dava para ter forçado mais na reta final'}.`;
  } else if (ctx.lost && ctx.isKnockout) {
    sentiment = 'tenso';
    text = ctx.decidedOnPenalties
      ? `Cair nos pênaltis (${ctx.report.penaltiesScore}) parte o coração. Agora é cobrar foco total na liga para não desperdiçar o ano.`
      : `Eliminação pesada ${ctx.inCompText}. A torcida apoiou e espera atitude firme do elenco e da diretoria nas próximas rodadas.`;
  } else if (ctx.lost && ctx.heavyLoss) {
    sentiment = 'tenso';
    text = `Inaceitável tomar ${oppGoals} gols assim e assistir ao ${oppClub.shortName} jogar. ${badDec ? `Nem as mexidas de ${ctx.coachName} mudaram a apatia.` : 'A paciência da arquibancada está por um fio.'}`;
  } else {
    sentiment = ctx.coachUnderPressure || ctx.inRelegationZone ? 'tenso' : 'critico';
    text = `${ctx.streak.lossStreak >= 3 ? `Já são ${ctx.streak.lossStreak} derrotas seguidas!` : `Derrota ruim contra o ${oppClub.shortName}.`} ${worst && worst.rating < 6.0 ? `${worst.playerName} ficou muito abaixo hoje.` : 'Faltou energia e organização para reagir.'}${ctx.coachUnderPressure ? ` A pressão sobre ${ctx.coachName} só aumenta.` : ''}`;
  }

  return {
    id: `react_fans_${ctx.report.fixtureId}`,
    source: 'torcida',
    authorName: ctx.fanLeaderName,
    authorRole: 'Voz da Arquibancada',
    sentiment,
    text,
  };
}

export function buildCoachReaction(ctx: PostMatchNarrativeContext): MatchReactionComment {
  const { report, userClub, oppClub, myStats, oppStats, coach, coachTraits, baseSeed } = ctx;
  const formation = ctx.userSide === 'home' ? report.homeFormation : report.awayFormation;
  const isDemanding = coachTraits.demandingness >= 68;
  const isPatient = coachTraits.patience >= 65;
  const isAdaptable = coachTraits.adaptability >= 65;
  const isBold = coachTraits.riskAppetite >= 65;

  const worked = ctx.workedDecisions[0];
  const backfired = ctx.backfiredDecisions[0];

  let sentiment: MatchReactionSentiment = ctx.won ? 'positivo' : ctx.drew ? 'neutro' : 'critico';
  let text: string;

  // Build honest tactical self-assessment sentence from real coachMemory decisions
  let decisionClause = '';
  if (worked) {
    if (worked.isSubstitution && worked.subInPlayer) {
      decisionClause = worked.subInScoredOrAssisted
        ? ` A entrada de ${worked.subInPlayer.playerName} aos ${worked.record.minute}' deu o retorno que buscávamos na frente.`
        : ` A troca envolvendo ${worked.subInPlayer.playerName} aos ${worked.record.minute}' ajudou a equilibrar o setor.`;
    } else {
      decisionClause = ` O ajuste feito aos ${worked.record.minute}' (${worked.title.toLowerCase()}) trouxe melhora concreta de produção.`;
    }
  } else if (backfired) {
    // NEVER credit a decision that failed!
    if (isAdaptable) {
      decisionClause = ` Reconheço que a alteração aos ${backfired.record.minute}' (${backfired.title.toLowerCase()}) não funcionou como planejado e assumo essa leitura.`;
    } else if (isDemanding) {
      decisionClause = ` A mudança aos ${backfired.record.minute}' não trouxe a resposta esperada; precisávamos de execução muito mais agressiva após o ajuste.`;
    } else {
      decisionClause = ` Busquei corrigir o cenário aos ${backfired.record.minute}', mas o time não sustentou o que a mudança pedia.`;
    }
  }

  if (ctx.controversyHurtUser) {
    sentiment = 'tenso';
    text = isDemanding
      ? `O lance dos ${ctx.controversy!.minute}' interferiu diretamente, mas não uso arbitragem como muleta: precisamos melhorar nossa eficiência (${myStats.xg.toFixed(2)} xG) e cobrar resposta imediata.`
      : `Respeito a arbitragem, mas o episódio dos ${ctx.controversy!.minute}' pesou demais contra o ${userClub.shortName}. No que controlamos, competimos no ${formation}.${decisionClause}`;
  } else if (ctx.controversyHelpedUser && ctx.won) {
    text = `Não entro em debate de arbitragem. Meus atletas brigaram no ${formation} pelos 90 minutos e criaram ${myStats.shots} finalizações para buscar o resultado.${decisionClause}`;
  } else if (ctx.won && ctx.outplayedByStats) {
    // Coach perspective varies by style & demandingness!
    if (coach.style === 'Defesa Sólida' || !isBold) {
      sentiment = 'positivo';
      text = `Jogo inteligente e maduro. O ${oppClub.shortName} teve mais volume, mas protegemos as zonas quentes e fomos fatais quando tivemos a chance.${decisionClause}`;
    } else if (isDemanding) {
      sentiment = 'neutro';
      text = `Vencer é importante, mas não me satisfaço com o volume cedido (${oppStats.shots} chutes sofridos). Vamos cobrar mais controle no ${formation} nos treinos desta semana.${decisionClause}`;
    } else {
      sentiment = 'neutro';
      text = `Saímos felizes pelos pontos, conscientes de que sofremos além do ideal contra o ${oppClub.shortName}. É mais fácil corrigir vencendo.${decisionClause}`;
    }
  } else if (ctx.lost && (ctx.dominantByStats || ctx.wastefulLoss)) {
    sentiment = isDemanding ? 'critico' : 'neutro';
    text = isDemanding
      ? `Criamos ${myStats.shots} finalizações e ${myStats.xg.toFixed(2)} de xG, mas no mais alto nível desperdiçar tantas chances custa caro. Faltou poder de definição.${decisionClause}`
      : isPatient
        ? `O placar não reflete o desempenho. O plano no ${formation} funcionou e produziu volume; mantendo esse caminho, os resultados vão voltar.${decisionClause}`
        : `Fizemos por merecer melhor sorte contra o ${oppClub.shortName}, mas saímos punidos pelos detalhes na área adversária.${decisionClause}`;
  } else if (ctx.won) {
    if (coach.style === 'Ofensivo') {
      text = `Gostei da coragem para pressionar e buscar o gol o tempo todo no ${formation}. ${ctx.bestUserPlayer ? `${ctx.bestUserPlayer.playerName} traduziu bem nossa agressividade.` : 'Fomos propositivos como treino exige.'}${decisionClause}`;
    } else if (coach.style === 'Posse & Base') {
      const debutNote = ctx.debutUsers[0] ? ` Fico satisfeito por dar espaço a ${ctx.debutUsers[0].perf.playerName} num jogo assim.` : '';
      text = `Circulamos bem a bola (${myStats.passAccuracyPct}% de acerto) e tivemos paciência para achar os espaços contra o ${oppClub.shortName}.${debutNote}${decisionClause}`;
    } else if (coach.style === 'Defesa Sólida') {
      text = ctx.userCleanSheet
        ? `Base sólida não se negocia: zero gols sofridos, linhas compactas e transição precisa. É o alicerce da nossa campanha.${decisionClause}`
        : `Competimos com disciplina coletiva e soubemos fechar os caminhos no momento decisivo.${decisionClause}`;
    } else {
      text = pickVariant(baseSeed, 'coach_win', [
        `Atuação equilibrada no ${formation}. Controlamos os momentos sem bola e definimos quando apareceu a oportunidade.${decisionClause}`,
        `Valorizo a maturidade do grupo diante do ${oppClub.shortName}${ctx.isDerby ? ' em um clássico pesado' : ''}. Seguimos evoluindo passo a passo.${decisionClause}`,
      ]);
    }
  } else if (ctx.drew) {
    text = ctx.lowActionDraw
      ? isBold
        ? `Faltou velocidade e risco no terço final. Precisamos atacar mais as costas da zaga quando o adversário baixa o bloco.${decisionClause}`
        : `Partida muito fechada e truncada. Defensivamente estivemos seguros, mas faltou clareza para desequilibrar.${decisionClause}`
      : isPatient
        ? `Um ponto fora da derrota em duelo disputado (${myStats.xg.toFixed(2)} x ${oppStats.xg.toFixed(2)} em xG). Há ajustes finos a fazer, sem desespero.${decisionClause}`
        : `Tivemos chance de sair com a vitória e não matamos o jogo. Esse tipo de detalhe cobra caro no fim do campeonato.${decisionClause}`;
  } else {
    // Lost without dominating
    sentiment = ctx.coachUnderPressure ? 'tenso' : 'critico';
    if (isDemanding && !isAdaptable) {
      text = `Faltou competitividade e concentração nas disputas individuais (${oppStats.xg.toFixed(2)} xG cedidos). Quem veste a camisa do ${userClub.shortName} precisa entregar mais intensidade.${decisionClause}`;
    } else if (isAdaptable) {
      text = `O ${oppClub.shortName} neutralizou nosso plano inicial e eu assumo a responsabilidade pelos ajustes. Vamos revisar o comportamento defensivo e voltar mais fortes.${decisionClause}`;
    } else {
      text = `Noite abaixo do nosso padrão. Perdemos organização entre setores e demos espaço ao adversário.${decisionClause}${ctx.coachUnderPressure ? ' Sei da pressão pelo momento e continuo convicto no trabalho.' : ''}`;
    }
  }

  return {
    id: `react_coach_${report.fixtureId}`,
    source: 'treinador',
    authorName: ctx.coachName,
    authorRole: coach.isInterim ? `Técnico Interino · ${coach.style}` : `Técnico · ${coach.style}`,
    sentiment,
    text: text.trim(),
  };
}

export function buildAssistantReaction(ctx: PostMatchNarrativeContext): MatchReactionComment {
  const { myStats, oppStats, report, baseSeed } = ctx;
  const insights: string[] = [];

  // 1. Offensive pattern / corridor / conversion interpretation
  if (ctx.dominantCorridorLabel && ctx.dominantCorridorPct !== undefined) {
    const imbalanced = ctx.dominantCorridorPct >= 46;
    if (imbalanced) {
      insights.push(
        `Sobrecarga excessiva pelo ${ctx.dominantCorridorLabel} (${ctx.dominantCorridorPct}% dos ataques): ficamos previsíveis ali e podemos alternar mais para o lado oposto.`,
      );
    } else if (ctx.hasSpatial && ctx.myOffensiveZonePct !== undefined) {
      insights.push(
        `A equipe circulou bem com leve preferência pelo ${ctx.dominantCorridorLabel} (${ctx.dominantCorridorPct}%) e manteve ${ctx.myOffensiveZonePct}% do jogo no campo de ataque.`,
      );
    }
  }

  if (ctx.myStats.bigChancesMissed >= 2 || (ctx.xgDiff >= 0.4 && ctx.myGoals < myStats.xg - 0.5)) {
    insights.push(
      `Baixa conversão no terço final: geramos ${myStats.xg.toFixed(2)} de xG, mas desperdiçamos ${myStats.bigChancesMissed} grande(s) chance(s) — prioridade de treino em finalização.`,
    );
  } else if (ctx.clinicalWin) {
    insights.push(
      `Eficiência acima da média: transformamos ${myStats.xg.toFixed(2)} de xG em ${ctx.myGoals} gols, aproveitando bem as entradas na área.`,
    );
  }

  // 2. Defensive / transition / circulation reading
  if (ctx.defensiveCollapse || ctx.outplayedByStats) {
    insights.push(
      ctx.counterAttackDangerOpp
        ? `Alerta defensivo nas transições: o ${ctx.oppClub.shortName} encaixou ${oppStats.counterAttacks} contra-ataques e produziu ${oppStats.xg.toFixed(2)} de xG — falta recomposição rápida.`
        : `Exposição recorrente atrás: cedemos ${oppStats.shotsOnTarget} finalizações certas e ${oppStats.xg.toFixed(2)} de xG; precisamos aproximar as linhas.`,
    );
  } else if (ctx.poorBallRetention) {
    insights.push(
      `Circulação sob pressão caiu para ${myStats.passAccuracyPct}% de acerto, forçando ligações diretas e reduzindo nosso tempo de descanso com a bola.`,
    );
  } else if (ctx.strongBallRetention && ctx.lowActionDraw) {
    insights.push(
      `Posse estéril: acertamos ${myStats.passAccuracyPct}% dos passes, mas sem rupturas verticais para gerar finalizações de alto valor (${myStats.xg.toFixed(2)} xG).`,
    );
  } else if (ctx.counterAttackDangerUser) {
    insights.push(
      `As transições verticais funcionaram (${myStats.counterAttacks} ataques rápidos) e quebraram a primeira linha de pressão do adversário.`,
    );
  }

  // 3. Momentum / fatigue / injuries
  if (ctx.momentumPattern === 'collapse_late') {
    insights.push(
      'Houve queda clara de domínio no terço final do jogo — sinal de perda de intensidade ou leitura tardia nas trocas.',
    );
  } else if (ctx.momentumPattern === 'surge_late') {
    insights.push(
      'O time cresceu nos últimos 30 minutos e empurrou o adversário para trás, reflexo de fôlego melhor na reta decisiva.',
    );
  }

  if (ctx.injuryUserEvents.length > 0) {
    insights.push(
      `Saída por lesão (${ctx.injuryUserEvents.map((e) => e.playerName).join(', ')}) forçou ajuste estrutural durante a partida.`,
    );
  } else if (ctx.lowFitnessCount >= 3) {
    insights.push(
      `Sinal físico: ${ctx.lowFitnessCount} titulares fecharam no limite (média de energia ${ctx.avgEndFitness}%), recomendando rotação controlada na próxima rodada.`,
    );
  }

  // 4. Coach decision consequence if notable
  if (ctx.backfiredDecisions[0]) {
    insights.push(
      `Na avaliação pós-jogo, a alteração aos ${ctx.backfiredDecisions[0].record.minute}' não reduziu o volume adversário como previsto.`,
    );
  } else if (ctx.workedDecisions[0]) {
    insights.push(
      `O ajuste aos ${ctx.workedDecisions[0].record.minute}' melhorou os indicadores no recorte final da partida.`,
    );
  }

  if (insights.length === 0) {
    insights.push(
      pickVariant(baseSeed, 'aux_fallback', [
        `Desempenho estatisticamente equilibrado (${myStats.passAccuracyPct}% nos passes, ${myStats.tackles + myStats.interceptions} recuperações). O foco da semana deve ser acelerar a chegada à área.`,
        `Sem grandes desequilíbrios estruturais. Manter a solidez nas recuperações (${myStats.tackles + myStats.interceptions}) e variar os caminhos ofensivos será o próximo passo.`,
      ]),
    );
  }

  const sentiment: MatchReactionSentiment =
    ctx.defensiveCollapse || (ctx.lost && !ctx.dominantByStats) || ctx.lowFitnessCount >= 5
      ? 'critico'
      : ctx.wastefulLoss
        ? 'critico'
        : ctx.xgDiff >= 0.35 || ctx.clinicalWin || ctx.workedDecisions.length > 0
          ? 'positivo'
          : 'neutro';

  return {
    id: `react_aux_${report.fixtureId}`,
    source: 'auxiliar',
    authorName: ctx.assistantName,
    authorRole: ctx.assistantRole,
    sentiment,
    text: insights.slice(0, 3).join(' '),
  };
}
