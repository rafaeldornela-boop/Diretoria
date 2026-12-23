import {
  GameState,
  MatchPlayerPerformance,
  MatchReactionComment,
  MatchReactionSentiment,
  MatchReport,
} from '../types/game';
import { sortLeagueStandings } from './seasonCompetitions';

function getLeagueRank(state: GameState, clubId: string): number {
  const club = state.clubs[clubId];
  if (!club) return 1;
  const table = sortLeagueStandings(state.standings[club.leagueId] || {});
  const idx = table.findIndex((s) => s.clubId === clubId);
  return idx >= 0 ? idx + 1 : 1;
}

function getLeagueSize(state: GameState, clubId: string): number {
  const club = state.clubs[clubId];
  if (!club) return 16;
  return Object.keys(state.standings[club.leagueId] || {}).length || 16;
}

function inCompetition(name: string): string {
  const lower = name.trim().toLowerCase();
  const isFeminine =
    lower.startsWith('copa') ||
    lower.startsWith('taça') ||
    lower.startsWith('taca') ||
    lower.startsWith('libertadores') ||
    lower.startsWith('sul-americana') ||
    lower.startsWith('champions') ||
    lower.startsWith('liga') ||
    lower.startsWith('série') ||
    lower.startsWith('serie') ||
    lower.startsWith('supercopa') ||
    lower.startsWith('recopa') ||
    lower.startsWith('premier') ||
    lower.startsWith('la liga') ||
    lower.startsWith('bundesliga');
  return `${isFeminine ? 'na' : 'no'} ${name}`;
}

export function generatePostMatchReactions(
  report: MatchReport,
  state: GameState,
): MatchReactionComment[] {
  const userClubId = state.userClubId;
  const isUserHome = report.homeClubId === userClubId;
  const isUserAway = report.awayClubId === userClubId;
  const userSide: 'home' | 'away' = isUserAway ? 'away' : 'home';
  const oppSide: 'home' | 'away' = userSide === 'home' ? 'away' : 'home';

  const userClub = state.clubs[isUserHome || isUserAway ? userClubId : report.homeClubId];
  const oppClub = state.clubs[userSide === 'home' ? report.awayClubId : report.homeClubId];

  const myGoals = userSide === 'home' ? report.homeGoals : report.awayGoals;
  const oppGoals = oppSide === 'home' ? report.homeGoals : report.awayGoals;
  const myStats = report.teamStats[userSide];
  const oppStats = report.teamStats[oppSide];

  const won = report.winnerClubId
    ? report.winnerClubId === userClub.id
    : myGoals > oppGoals;
  const drew = !report.isKnockout && myGoals === oppGoals;
  const lost = !won && !drew;

  const userPlayers = Object.values(report.players)
    .filter((p) => p.team === userSide)
    .sort((a, b) => b.rating - a.rating);
  const allPlayers = Object.values(report.players).sort((a, b) => b.rating - a.rating);

  const mvp: MatchPlayerPerformance | undefined = allPlayers[0];
  const bestUserPlayer: MatchPlayerPerformance | undefined = userPlayers[0];
  const worstUserPlayer: MatchPlayerPerformance | undefined = userPlayers
    .filter((p) => p.minutes >= 45)
    .slice(-1)[0];
  const topScorerUser = userPlayers.find((p) => p.goals > 0);
  const gkUser = userPlayers.find((p) => p.position === 'GOL');

  const controversy = report.controversies[0];
  const controversyHurtUser = controversy && controversy.affectedTeam === userSide;
  const controversyHelpedUser = controversy && controversy.benefitedTeam === userSide;

  const myRank = getLeagueRank(state, userClub.id);
  const leagueSize = getLeagueSize(state, userClub.id);
  const dominantByStats = myStats.xg >= oppStats.xg + 0.45 && myStats.shots >= oppStats.shots + 3;
  const outplayedByStats = oppStats.xg >= myStats.xg + 0.45 && oppStats.shots >= myStats.shots + 3;
  const highScoring = myGoals + oppGoals >= 4;
  const goalDiff = myGoals - oppGoals;

  const coachName = state.owner.coach.name;
  const assistantStaff = state.owner.staff.find(
    (s) => s.role.toLowerCase().includes('auxiliar') || s.role.toLowerCase().includes('analista'),
  );
  const assistantName = assistantStaff?.name || 'Rodrigo Bastos';
  const assistantRole = assistantStaff?.role || 'Auxiliar Técnico';
  const directorName = state.owner.sportingDirector.name;
  const fanLeaderName =
    state.town.npcs.find((n) => n.id === 'npc_fans')?.name || 'Torcida Organizada';
  const fanApproval = state.town.npcs.find((n) => n.id === 'npc_fans')?.approval ?? 68;

  const reactions: MatchReactionComment[] = [];

  // 1. IMPRENSA (analytical, stats & controversy aware)
  let pressSentiment: MatchReactionSentiment = won ? 'positivo' : drew ? 'neutro' : 'critico';
  let pressHeadline: string;
  let pressText: string;

  const decidedOnPenalties = Boolean(report.penaltiesScore && myGoals === oppGoals);

  if (controversy) {
    pressSentiment = 'tenso';
    pressHeadline = `Arbitragem rouba a cena em ${report.homeShortName} ${report.homeGoals}x${report.awayGoals} ${report.awayShortName}`;
    pressText = `${controversy.description} Além da polêmica, os números mostram xG de ${myStats.xg.toFixed(2)} para o ${userClub.shortName} contra ${oppStats.xg.toFixed(2)} do ${oppClub.shortName}, com ${mvp ? `${mvp.playerName} (${mvp.rating.toFixed(1)})` : 'forte intensidade'} liderando as atuações.`;
  } else if (decidedOnPenalties && won) {
    pressHeadline = `${userClub.shortName} mostra frieza nos pênaltis (${report.penaltiesScore}) e elimina o ${oppClub.shortName}`;
    pressText = `Após empate por ${myGoals}x${oppGoals} no tempo normal (${myStats.shots} a ${oppStats.shots} em finalizações, xG ${myStats.xg.toFixed(2)} x ${oppStats.xg.toFixed(2)}), a equipe de ${coachName} levou a melhor nas cobranças e avançou ${inCompetition(report.competitionName)}.`;
  } else if (decidedOnPenalties && lost) {
    pressSentiment = 'critico';
    pressHeadline = `Nos pênaltis (${report.penaltiesScore}), ${userClub.shortName} cai diante do ${oppClub.shortName}`;
    pressText = `Depois do ${myGoals}x${oppGoals} nos 90 minutos (${myStats.xg.toFixed(2)} x ${oppStats.xg.toFixed(2)} em xG), o ${userClub.name} não conseguiu confirmar a vaga nas penalidades e se despede ${inCompetition(report.competitionName)}.`;
  } else if (won && outplayedByStats) {
    pressSentiment = 'neutro';
    pressHeadline = `${userClub.shortName} vence na eficiência, mas cede volume ao ${oppClub.shortName}`;
    pressText = `Mesmo produzindo menos em xG (${myStats.xg.toFixed(2)} contra ${oppStats.xg.toFixed(2)}) e sofrendo ${oppStats.shots} finalizações, o ${userClub.name} saiu com o ${myGoals}x${oppGoals}${report.penaltiesScore ? ` (${report.penaltiesScore})` : ''}. ${gkUser && gkUser.saves >= 3 ? `${gkUser.playerName} foi decisivo com ${gkUser.saves} defesas.` : `${bestUserPlayer?.playerName || 'O sistema defensivo'} segurou o resultado.`}`;
  } else if (won && goalDiff >= 3) {
    pressHeadline = `Imposição técnica: ${userClub.name} domina o ${oppClub.name} de ponta a ponta`;
    pressText = `Com ${myStats.possessionPct}% de posse, ${myStats.shots} chutes e ${myStats.xg.toFixed(2)} de xG, o ${userClub.shortName} construiu placar elástico (${myGoals}x${oppGoals}) e teve em ${bestUserPlayer?.playerName || 'seu coletivo'} (${bestUserPlayer?.rating.toFixed(1) || '8.0'}) o motor da vitória.`;
  } else if (lost && dominantByStats) {
    pressSentiment = 'critico';
    pressHeadline = `${userClub.shortName} cria mais, desperdiça chances e paga caro contra o ${oppClub.shortName}`;
    pressText = `O ${userClub.name} terminou com ${myStats.shots} finalizações e ${myStats.xg.toFixed(2)} de xG, mas faltou capricho na última bola (${myStats.bigChancesMissed} grandes chances perdidas) e o ${oppClub.shortName} castigou no placar.`;
  } else if (won) {
    pressHeadline = `${userClub.shortName} faz jogo maduro e supera o ${oppClub.shortName} por ${myGoals}x${oppGoals}`;
    pressText = `Com ${myStats.passAccuracyPct}% de acerto nos passes e boa leitura nos momentos-chave, a equipe de ${coachName} levou a melhor${report.isKnockout ? ` e avançou ${inCompetition(report.competitionName)}` : ` para chegar à ${myRank}ª colocação`}.`;
  } else if (drew) {
    pressHeadline = `Igualdade justa no ${report.stadiumName}: ${report.homeShortName} ${report.homeGoals}x${report.awayGoals} ${report.awayShortName}`;
    pressText = `Em confronto de ${myStats.shots + oppStats.shots} finalizações totais (${myStats.xg.toFixed(2)} x ${oppStats.xg.toFixed(2)} em xG), nenhum dos lados conseguiu sustentar o domínio por 90 minutos.`;
  } else {
    pressHeadline = `Noite difícil para o ${userClub.shortName}: ${oppClub.shortName} leva a melhor por ${oppGoals}x${myGoals}`;
    pressText = `O ${userClub.name} encontrou dificuldades para conter o adversário (${oppStats.shotsOnTarget} chutes no alvo sofridos) e sai pressionado ${report.isKnockout ? `após a eliminação ${inCompetition(report.competitionName)}` : `em ${myRank}º lugar na tabela`}.`;
  }

  reactions.push({
    id: `react_press_${report.fixtureId}`,
    source: 'imprensa',
    authorName: 'Gazeta Esportiva & Dados',
    authorRole: 'Coluna Pós-Jogo',
    sentiment: pressSentiment,
    headline: pressHeadline,
    text: pressText,
    relatedPlayerId: bestUserPlayer?.playerId,
  });

  // 2. TORCIDA (emotional, can disagree with coach or press!)
  let fanSentiment: MatchReactionSentiment = won ? 'positivo' : drew ? 'neutro' : 'critico';
  let fanText: string;

  if (controversyHurtUser) {
    fanSentiment = 'tenso';
    fanText = `Inadmissível o que a arbitragem fez aos ${controversy.minute}'! ${controversy.headline}. Mesmo com o time lutando em campo, esse erro mudou o rumo do jogo.`;
  } else if (won && outplayedByStats && fanApproval < 75) {
    // Authentic disagreement: won, yet fans want more convincing football
    fanSentiment = 'neutro';
    fanText = `Os três pontos valem ouro, mas o time sofreu demais contra o ${oppClub.shortName} (${oppStats.shots} chutes contra). Ganhamos hoje, só que jogando assim fora de casa vamos passar sufoco.`;
  } else if (won && highScoring) {
    fanText = `Que jogaço! É esse futebol corajoso que a arquibancada quer ver no ${userClub.stadiumName}. ${topScorerUser ? `${topScorerUser.playerName} jogou muito hoje!` : `O time honrou a camisa!`}`;
  } else if (won) {
    fanText = `Vitória fundamental sobre o ${oppClub.shortName}! ${bestUserPlayer ? `${bestUserPlayer.playerName} deu o tom em campo` : 'O grupo mostrou raça'} e agora dá confiança para a sequência.`;
  } else if (drew && myGoals === 0) {
    fanSentiment = 'critico';
    fanText = `Empate sem gols que deixa gosto amargo. Faltou ousadia para agredir a área do ${oppClub.shortName} e levantar a torcida.`;
  } else if (drew) {
    fanText = `Um ponto que mantém o time vivo, mas ${myStats.bigChancesMissed > 0 ? 'perdemos chances que não se pode desperdiçar' : 'dava para ter buscado a vitória nos minutos finais'}.`;
  } else if (lost && report.isKnockout) {
    fanSentiment = 'tenso';
    fanText = `Eliminação dura de engolir contra o ${oppClub.shortName}. A torcida compareceu, apoiou, e espera resposta imediata do elenco e da diretoria.`;
  } else {
    fanText = `Derrota pesada${myRank >= leagueSize - 3 ? ' que acende o sinal vermelho na tabela' : ''}. ${worstUserPlayer && worstUserPlayer.rating < 6.0 ? `Setores como o de ${worstUserPlayer.playerName} ficaram abaixo hoje` : 'O time entrou desligado e demorou para reagir'}.`;
  }

  reactions.push({
    id: `react_fans_${report.fixtureId}`,
    source: 'torcida',
    authorName: fanLeaderName,
    authorRole: 'Voz da Arquibancada',
    sentiment: fanSentiment,
    text: fanText,
  });

  // 3. TREINADOR (tactical lens, defends/challenges squad)
  let coachSentiment: MatchReactionSentiment = won ? 'positivo' : drew ? 'neutro' : 'critico';
  let coachText: string;

  if (controversyHurtUser) {
    coachSentiment = 'tenso';
    coachText = `Normalmente evito falar de arbitragem, mas o lance dos ${controversy.minute}' influenciou diretamente o jogo. Ainda assim, precisamos focar no que controlamos: produzimos ${myStats.xg.toFixed(2)} de xG no esquema ${userSide === 'home' ? report.homeFormation : report.awayFormation} e vamos trabalhar firme para responder.`;
  } else if (controversyHelpedUser && won) {
    coachText = `Respeito a opinião do adversário sobre a arbitragem, mas minha equipe competiu os 90 minutos e soube aproveitar os espaços no ${userSide === 'home' ? report.homeFormation : report.awayFormation}. Vitória merecida pelo trabalho coletivo.`;
  } else if (won && outplayedByStats) {
    coachText = `Saber sofrer também faz parte do futebol. O ${oppClub.shortName} teve mais volume em alguns momentos, mas nossa organização defensiva e a frieza para matar o jogo garantiram o resultado.`;
  } else if (won) {
    coachText = `Fiquei muito satisfeito com a disciplina tática no ${userSide === 'home' ? report.homeFormation : report.awayFormation}. Controlamos bem as transições (${myStats.tackles + myStats.interceptions} recuperações) e ${bestUserPlayer ? `${bestUserPlayer.playerName} interpretou muito bem o que pedimos` : 'o grupo foi solidário'}.`;
  } else if (lost && dominantByStats) {
    coachSentiment = 'neutro';
    coachText = `O placar não traduz o que produzimos. Criamos ${myStats.shots} finalizações e ${myStats.bigChances} grandes chances, mas no futebol quem não converte acaba punido. O modelo funcionou, vamos calibrar a definição.`;
  } else if (drew) {
    coachText = `Jogo de detalhes contra o ${oppClub.shortName}. Tivemos bons momentos com ${myStats.possessionPct}% de posse, mas precisamos acelerar melhor a entrada no último terço quando o adversário fecha as linhas.`;
  } else {
    coachText = `Assumo a responsabilidade. Não conseguimos impor nossa pressão nem proteger bem a entrada da área (${oppStats.xg.toFixed(2)} de xG cedidos). Vamos corrigir o posicionamento na semana de treinos.`;
  }

  reactions.push({
    id: `react_coach_${report.fixtureId}`,
    source: 'treinador',
    authorName: coachName,
    authorRole: `Técnico do ${userClub.shortName}`,
    sentiment: coachSentiment,
    text: coachText,
  });

  // 4. AUXILIAR TÉCNICO (pure data/spatial/tactical telemetry readout)
  const myCorr = report.spatial.corridorUsage[userSide];
  const dominantCorridor =
    myCorr.left >= myCorr.center && myCorr.left >= myCorr.right
      ? `corredor esquerdo (${myCorr.left}%)`
      : myCorr.right >= myCorr.center
        ? `corredor direito (${myCorr.right}%)`
        : `faixa central (${myCorr.center}%)`;
  const myZonePct = userSide === 'home' ? report.spatial.zoneTime.homeAtk : report.spatial.zoneTime.homeDef;
  const lowFitnessCount = userPlayers.filter((p) => p.endFitness <= 72).length;

  reactions.push({
    id: `react_aux_${report.fixtureId}`,
    source: 'auxiliar',
    authorName: assistantName,
    authorRole: assistantRole,
    sentiment: myStats.xg >= oppStats.xg ? 'positivo' : 'neutro',
    text: `Nosso ataque concentrou ações pelo ${dominantCorridor}, mantendo ${myZonePct}% da partida no campo ofensivo, com ${myStats.passAccuracyPct}% de precisão nos passes e ${myStats.counterAttacks} transições rápidas. ${lowFitnessCount >= 3 ? `Atenção física: ${lowFitnessCount} titulares terminaram abaixo de 72% de energia — vale avaliar rotação.` : `Desgaste físico dentro do esperado (${myStats.substitutionsUsed} trocas utilizadas).`}`,
  });

  // 5. DIRETORIA (strategic, table/cup/investment perspective — can disagree with emotional fans)
  let boardSentiment: MatchReactionSentiment = won ? 'positivo' : drew ? 'neutro' : 'critico';
  let boardText: string;
  if (report.isKnockout && won) {
    boardText = `Classificação excelente sob o ponto de vista esportivo e financeiro. Avançar ${inCompetition(report.competitionName)} fortalece o caixa, valoriza o elenco e confirma a consistência do nosso projeto.`;
  } else if (report.isKnockout && lost) {
    boardSentiment = 'critico';
    boardText = `A saída precoce ${inCompetition(report.competitionName)} impacta o planejamento de premiações da temporada. Vamos reunir comissão técnica e departamento de futebol para ajustar o foco na liga.`;
  } else if (myRank <= 4) {
    boardSentiment = won ? 'positivo' : 'neutro';
    boardText = `Seguimos no G-4 (${myRank}º lugar), dentro das metas esportivas da temporada. ${lost ? 'Um tropeço pontual não abala nossa convicção no trabalho, mas exige atenção imediata.' : 'A regularidade em campo sustenta o valor de mercado do plantel.'}`;
  } else if (myRank >= leagueSize - 3) {
    boardSentiment = won ? 'neutro' : 'tenso';
    boardText = won
      ? `Vitória vital para respirar na parte de baixo (${myRank}º lugar). Precisamos emendar sequência positiva para afastar qualquer risco esportivo.`
      : `A posição na tabela (${myRank}º lugar) exige reação urgente. A diretoria acompanha de perto o rendimento do elenco e não descarta ajustes na janela.`;
  } else {
    boardText = won
      ? `Resultado sólido que aproxima o ${userClub.shortName} do bloco de cima (${myRank}º lugar). Mantemos o equilíbrio entre desempenho e responsabilidade financeira.`
      : `Estamos no meio da tabela (${myRank}º lugar) e sabemos que o elenco tem margem para render mais. Cobramos regularidade nas próximas rodadas.`;
  }

  reactions.push({
    id: `react_board_${report.fixtureId}`,
    source: 'diretoria',
    authorName: directorName,
    authorRole: 'Diretor de Futebol',
    sentiment: boardSentiment,
    text: boardText,
  });

  // 6. JOGADORES (1 or 2 real protagonists from the match)
  if (bestUserPlayer) {
    const isHero = bestUserPlayer.goals > 0 || bestUserPlayer.assists > 0 || bestUserPlayer.saves >= 3;
    const playerSentiment: MatchReactionSentiment = won
      ? 'positivo'
      : isHero
        ? 'neutro'
        : 'critico';

    let playerText: string;
    if (bestUserPlayer.goals >= 2) {
      playerText = won
        ? `Noite inesquecível! Fazer ${bestUserPlayer.goals} gols e ajudar o ${userClub.shortName} a sair com a vitória diante do ${oppClub.shortName} recompensa todo o trabalho da semana.`
        : `Fico feliz pelos ${bestUserPlayer.goals} gols, mas trocava tudo pelos três pontos. Lutamos até o fim e vamos levantar a cabeça já no próximo jogo.`;
    } else if (bestUserPlayer.goals === 1) {
      playerText = won
        ? `Estava confiante na finalização e consegui ajudar o grupo. O mais importante foi a entrega de todos para vencer o ${oppClub.shortName}.`
        : `Consegui balançar as redes, mas saímos frustrados por não transformar nosso esforço em vitória. Agora é trabalhar calado.`;
    } else if (bestUserPlayer.position === 'GOL' && bestUserPlayer.saves >= 3) {
      playerText = `Fui muito exigido lá atrás (${bestUserPlayer.saves} defesas), mas é para isso que treinamos forte todo dia. ${bestUserPlayer.cleanSheet ? 'Sair sem sofrer gols dá moral demais à defesa.' : 'Seguimos unidos para evoluir.'}`;
    } else if (bestUserPlayer.assists > 0) {
      playerText = `Consegui achar o espaço certo para servir os companheiros (${bestUserPlayer.keyPasses} passes decisivos). ${won ? 'Quando o time se movimenta assim, o jogo flui.' : 'Faltou um detalhe para sairmos com a vitória.'}`;
    } else {
      playerText = won
        ? `Partida de muita concentração e entrega coletiva. Cumprimos o plano tático e colhemos um resultado grande.`
        : `Saímos incomodados porque sabemos do potencial desse vestiário. Vamos corrigir os erros juntos.`;
    }

    const bestPlayerObj = state.players[bestUserPlayer.playerId];
    const lifeEffect = bestPlayerObj?.behavior?.personalLife.activeEffect;
    if (lifeEffect?.kind === 'nascimento_filho' && (bestUserPlayer.goals > 0 || won)) {
      playerText = `Dedico essa atuação ao meu filho que acabou de nascer! ${playerText}`;
    } else if (
      state.behaviorSystem?.dressingRooms?.[userClub.id]?.captainId === bestUserPlayer.playerId &&
      lost
    ) {
      playerText = `Como liderança desse grupo, assumo que precisamos blindar o vestiário e responder já na próxima rodada. ${playerText}`;
    }

    reactions.push({
      id: `react_player1_${report.fixtureId}`,
      source: 'jogador',
      authorName: bestUserPlayer.playerName,
      authorRole: `${bestUserPlayer.position} · Nota ${bestUserPlayer.rating.toFixed(1)}`,
      sentiment: playerSentiment,
      text: playerText,
      relatedPlayerId: bestUserPlayer.playerId,
    });
  }

  // Optional 2nd player voice if there was a clear red card, early substitution friction, or disappointing performance
  const subFrictionPlayer = userPlayers.find(
    (p) => p.subbedEarlyFriction && p.playerId !== bestUserPlayer?.playerId,
  );
  const secondPlayer =
    subFrictionPlayer ||
    userPlayers.find((p) => p.redCards > 0 && p.playerId !== bestUserPlayer?.playerId) ||
    (worstUserPlayer &&
    worstUserPlayer.playerId !== bestUserPlayer?.playerId &&
    (lost || worstUserPlayer.rating <= 5.9)
      ? worstUserPlayer
      : undefined);

  if (secondPlayer) {
    reactions.push({
      id: `react_player2_${report.fixtureId}`,
      source: 'jogador',
      authorName: secondPlayer.playerName,
      authorRole: `${secondPlayer.position} · Nota ${secondPlayer.rating.toFixed(1)}`,
      sentiment: secondPlayer.redCards > 0 || secondPlayer.subbedEarlyFriction ? 'tenso' : 'critico',
      text: secondPlayer.subbedEarlyFriction
        ? `Saí chateado aos ${secondPlayer.subbedOutMinute}' porque sentia que ainda podia ajudar em campo. Vou conversar internamente com a comissão.`
        : secondPlayer.redCards > 0
          ? `Peço desculpas ao grupo e à torcida pela expulsão. Foi um lance de dividida forte e jamais quis prejudicar o ${userClub.shortName}.`
          : `Sei que hoje fiquei devendo e posso entregar muito mais em campo. Vou dobrar o trabalho nos treinos para recuperar minha melhor versão.`,
      relatedPlayerId: secondPlayer.playerId,
    });
  }

  return reactions;
}
