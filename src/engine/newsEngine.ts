import {
  BoardStatementType,
  Club,
  Fixture,
  GameState,
  NewsArticle,
  Player,
} from '../types/game';
import { formatMoney } from '../utils/format';
import { potentialToBand } from './playerIdentityEngine';
import { isSeniorSquadPlayer } from './playerEligibility';
import {
  getClubHistoricalSummary,
  getClubRivalrySnapshot,
} from './livingUniverseEngine';

const MAX_NEWS_FEED = 60;

const WEEKDAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

function makeDayLabel(season: number, round: number, dayOffset = 0): string {
  const day = WEEKDAYS[(round * 2 + dayOffset) % WEEKDAYS.length];
  return `T${season} · Sem. ${round} · ${day}`;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function presTitle(name: string): string {
  const clean = name.trim();
  if (!clean || /^(presidente|ceo)$/i.test(clean)) return 'CEO';
  return `CEO ${clean}`;
}

function inComp(compLabel: string): string {
  if (/^(campeonato|brasileirão|paulistão|cariocão|mineiro|nordestão)/i.test(compLabel.trim())) {
    return `no ${compLabel}`;
  }
  return `na ${compLabel}`;
}

function getUserRank(state: GameState): number {
  const club = state.clubs[state.userClubId];
  const table = Object.values(state.standings[club.leagueId] || {}).sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.won !== a.won) return b.won - a.won;
    return b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst);
  });
  const idx = table.findIndex((s) => s.clubId === club.id);
  return idx >= 0 ? idx + 1 : 1;
}

export function prependNewsArticles(
  existing: NewsArticle[] | undefined,
  articles: NewsArticle[],
): NewsArticle[] {
  const seen = new Set<string>();
  const combined = [...articles, ...(existing || [])].filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  return combined.slice(0, MAX_NEWS_FEED);
}

export function createInitialNewsFeed(state: GameState): NewsArticle[] {
  const club = state.clubs[state.userClubId];
  const league = state.leagues.find((l) => l.id === club.leagueId);
  const squad = Object.values(state.players)
    .filter((p) => p.clubId === club.id && isSeniorSquadPlayer(p))
    .sort((a, b) => b.overall - a.overall);
  const starPlayer = squad[0];
  const nextFixture = state.fixtures.find(
    (f) =>
      f.round === state.currentRound &&
      !f.played &&
      (f.homeClubId === club.id || f.awayClubId === club.id),
  );
  const oppClub = nextFixture
    ? state.clubs[
        nextFixture.homeClubId === club.id
          ? nextFixture.awayClubId
          : nextFixture.homeClubId
      ]
    : null;

  const marketTarget = Object.values(state.players)
    .filter(
      (p) =>
        isSeniorSquadPlayer(p) &&
        p.clubId !== club.id &&
        p.marketValue <= Math.max(club.transferBudget * 1.1, 2_000_000),
    )
    .sort((a, b) => b.potential - a.potential)[0];

  const articles: NewsArticle[] = [
    {
      id: `news_init_board_s${state.season}`,
      season: state.season,
      round: state.currentRound,
      dayLabel: makeDayLabel(state.season, state.currentRound, 0),
      category: 'diretoria',
      outlet: 'Diário da Bola BR',
      isBreaking: true,
      read: false,
      relatedClubId: club.id,
      headline: club.isCustomHometown
        ? `Era histórica em ${state.town.cityName}: ${presTitle(state.owner.name)} lança projeto do ${club.name}`
        : `${presTitle(state.owner.name)} assume comando do ${club.name} e projeta temporada ambiciosa`,
      summary: `Com ${formatMoney(club.transferBudget)} reservados para reforços e o técnico ${state.owner.coach.name} à frente do elenco no esquema ${state.owner.coach.preferredFormation}, a nova gestão promete aproximar o clube da torcida no ${club.stadiumName}.`,
      quote: {
        speaker: state.owner.name,
        role: `Presidente do ${club.shortName}`,
        text: club.isCustomHometown
          ? `Nosso objetivo é transformar ${state.town.cityName} em referência no futebol brasileiro, subindo divisão por divisão com responsabilidade financeira.`
          : `Temos um elenco competitivo para brigar forte ${inComp(league?.name || 'temporada')} e nas copas. Vamos trabalhar unidos no vestiário e na diretoria.`,
      },
    },
    {
      id: `news_init_perf_s${state.season}`,
      season: state.season,
      round: state.currentRound,
      dayLabel: makeDayLabel(state.season, state.currentRound, 1),
      category: 'desempenho',
      outlet: 'Gazeta do Gramado',
      read: false,
      relatedClubId: club.id,
      relatedPlayerId: starPlayer?.id,
      headline: oppClub
        ? `Estreia quente: ${club.name} prepara força máxima contra o ${oppClub.name}`
        : `Pré-temporada fechada: ${club.name} ajusta detalhes finais para a ${league?.name || 'temporada'}`,
      summary: oppClub
        ? `No duelo de abertura pela ${nextFixture?.competitionName || league?.name || 'competição'} (${nextFixture?.stageName || 'Rodada 1'}), o técnico ${state.owner.coach.name} aposta em ${starPlayer ? `${starPlayer.name} (${starPlayer.playingProfile})` : 'um coletivo compacto'} para largar com vitória.`
        : `A comissão técnica de ${state.owner.coach.name} concluiu os últimos treinos táticos destacando ${starPlayer?.name || 'o equilíbrio defensivo'} como principal trunfo do plantel.`,
      quote: {
        speaker: state.owner.coach.name,
        role: `Técnico do ${club.shortName}`,
        text: `Os jogadores assimilaram muito bem nossa proposta. Queremos intensidade desde o apito inicial para dar alegria ao torcedor.`,
      },
    },
    {
      id: `news_init_market_s${state.season}`,
      season: state.season,
      round: state.currentRound,
      dayLabel: makeDayLabel(state.season, state.currentRound, 2),
      category: 'mercado',
      outlet: 'Portal Mercado FC',
      read: false,
      relatedPlayerId: marketTarget?.id,
      headline: marketTarget
        ? `Radar da janela: ${marketTarget.name} (${marketTarget.position}) entra na mira de clubes brasileiros`
        : `Janela aberta: clubes da ${league?.name || 'liga'} mapeiam oportunidades de mercado`,
      summary: marketTarget
        ? `Avaliado em ${formatMoney(marketTarget.marketValue)}, o ${marketTarget.playingProfile.toLowerCase()} de ${marketTarget.age} anos chama atenção nos bastidores (${potentialToBand(marketTarget.potential, marketTarget.age)}) e pode entrar no radar do diretor ${state.owner.sportingDirector.name}.`
        : `Com a abertura oficial do calendário, executivos de futebol intensificam reuniões com olheiros globais em busca de reforços pontuais.`,
    },
    {
      id: `news_init_city_s${state.season}`,
      season: state.season,
      round: state.currentRound,
      dayLabel: makeDayLabel(state.season, state.currentRound, 3),
      category: 'diretoria',
      outlet: 'Folha Regional',
      read: false,
      relatedClubId: club.id,
      headline: `Expectativa em ${state.town.cityName}: prefeitura e torcida acompanham planos para o ${club.stadiumName}`,
      summary: `A cidade de ${state.town.cityName} (${state.town.population.toLocaleString('pt-BR')} habitantes) vive clima de mobilização antes dos primeiros jogos oficiais da temporada.`,
      quote: {
        speaker: state.town.npcs.find((n) => n.id === 'npc_fans')?.name || 'Líder da Torcida',
        role: 'Líder da Torcida Organizada',
        text: `A arquibancada vai fazer sua parte no ${club.stadiumName}. Se a diretoria investir no clube e na cidade, vamos lotar todo jogo!`,
      },
    },
  ];

  return articles;
}

export function generateRoundNewsArticles(
  state: GameState,
  completedRound: number,
): NewsArticle[] {
  const club = state.clubs[state.userClubId];
  const league = state.leagues.find((l) => l.id === club.leagueId);
  const rank = getUserRank(state);
  const articles: NewsArticle[] = [];

  // 1. PERFORMANCE ARTICLE (User match report OR headline fixture of the round)
  const userFixture: Fixture | undefined = state.fixtures.find(
    (f) =>
      f.round === completedRound &&
      f.played &&
      (f.homeClubId === club.id || f.awayClubId === club.id),
  );

  if (userFixture) {
    const isHome = userFixture.homeClubId === club.id;
    const opp = state.clubs[isHome ? userFixture.awayClubId : userFixture.homeClubId];
    const myGoals = (isHome ? userFixture.homeGoals : userFixture.awayGoals) ?? 0;
    const oppGoals = (isHome ? userFixture.awayGoals : userFixture.homeGoals) ?? 0;
    const won = userFixture.winnerClubId
      ? userFixture.winnerClubId === club.id
      : myGoals > oppGoals;
    const drew = !userFixture.isKnockout && myGoals === oppGoals;

    const myScorers = (userFixture.events || [])
      .filter(
        (e) =>
          e.type === 'goal' &&
          e.team === (isHome ? 'home' : 'away') &&
          !e.description.startsWith('Decisão nos pênaltis') &&
          e.playerName !== club.shortName,
      )
      .map((e) => e.playerName);
    const scorerNote =
      myScorers.length > 0
        ? `Gols marcados por ${Array.from(new Set(myScorers)).join(', ')}.`
        : userFixture.penaltiesScore
          ? `Classificação definida nas cobranças de pênalti (${userFixture.penaltiesScore}) com frieza da equipe.`
          : 'Partida decidida nos detalhes táticos e no setor defensivo.';

    const compLabel = userFixture.competitionName || league?.name || 'Campeonato';
    const penSuffix = userFixture.penaltiesScore ? ` (${userFixture.penaltiesScore})` : '';

    const report = userFixture.report;
    const myReportStats = report ? report.teamStats[isHome ? 'home' : 'away'] : undefined;
    const reportCoachQuote = report?.reactions.find((r) => r.source === 'treinador')?.text;
    const reportMvp = report?.highlights.mvpPlayerId
      ? report.players[report.highlights.mvpPlayerId]
      : undefined;

    let headline: string;
    let summary: string;
    if (won) {
      headline = userFixture.isKnockout
        ? `Classificado! ${club.name} supera o ${opp?.name || 'rival'} por ${myGoals}x${oppGoals}${penSuffix} ${inComp(compLabel)}`
        : myGoals - oppGoals >= 3
          ? `Goleada de autoridade: ${club.name} atropela o ${opp?.name || 'adversário'} por ${myGoals}x${oppGoals}`
          : `${club.name} vence o ${opp?.name || 'adversário'} (${myGoals}x${oppGoals}) e ganha embalo ${inComp(compLabel)}`;
      summary = `Atuando ${isHome ? `diante da torcida no ${club.stadiumName}` : `como visitante`}, a equipe de ${state.owner.coach.name} somou resultado crucial (${myReportStats ? `${myReportStats.possessionPct}% posse, ${myReportStats.shots} chutes, ` : ''}xG ${(isHome ? userFixture.homeXg : userFixture.awayXg).toFixed(2)}). ${scorerNote}${reportMvp ? ` Destaque para ${reportMvp.playerName} (${reportMvp.rating.toFixed(1)}).` : ''} No campeonato, o clube ocupa agora a ${rank}ª colocação.`;
    } else if (drew) {
      headline = `Tudo igual: ${club.name} e ${opp?.name || 'adversário'} empatam em ${myGoals}x${oppGoals} ${inComp(compLabel)}`;
      summary = `Em confronto equilibrado${myReportStats ? ` (${myReportStats.shots} finalizações, xG ${myReportStats.xg.toFixed(2)})` : ''}, o ${club.shortName} somou um ponto importante e segue em ${rank}º lugar ${inComp(league?.name || 'tabela')}. ${scorerNote}`;
    } else {
      headline = userFixture.isKnockout
        ? `Fim de linha ${inComp(compLabel)}: ${club.name} cai diante do ${opp?.name || 'rival'} (${myGoals}x${oppGoals}${penSuffix})`
        : `Alerta ligado: ${club.name} sofre revés contra o ${opp?.name || 'adversário'} por ${myGoals}x${oppGoals}`;
      summary = `Apesar do esforço na ${userFixture.stageName || `Semana ${completedRound}`}${myReportStats ? ` (${myReportStats.shots} chutes, xG ${myReportStats.xg.toFixed(2)})` : ''}, o ${club.name} saiu derrotado e aparece em ${rank}º ${inComp(league?.name || 'tabela')}. A cobrança da arquibancada aumenta para a próxima rodada.`;
    }

    const rivSnap = opp ? getClubRivalrySnapshot(state, club.id, opp.id) : null;
    const histNote =
      getClubHistoricalSummary(state, club.id) ||
      (opp ? getClubHistoricalSummary(state, opp.id) : null);
    const rivalryTail =
      rivSnap && rivSnap.isDerby && rivSnap.recordSummary
        ? ` ${rivSnap.recordSummary}.`
        : rivSnap && rivSnap.isDerby
          ? ' Confronto marcado pela rivalidade entre os clubes.'
          : '';
    const histTail = histNote ? ` Contexto histórico: ${histNote}.` : '';
    summary = `${summary}${rivalryTail}${histTail}`;

    articles.push({
      id: `news_match_s${state.season}_r${completedRound}`,
      season: state.season,
      round: completedRound,
      dayLabel: makeDayLabel(state.season, completedRound, 0),
      category: 'desempenho',
      outlet: 'Gazeta do Gramado',
      isBreaking: Boolean(userFixture.isKnockout),
      read: false,
      relatedClubId: club.id,
      relatedPlayerId: reportMvp?.playerId,
      headline,
      summary,
      quote: {
        speaker: state.owner.coach.name,
        role: `Técnico do ${club.shortName}`,
        text:
          reportCoachQuote ||
          (won
            ? `O grupo executou o plano com perfeição. Vamos manter os pés no chão para buscar ainda mais na temporada.`
            : drew
              ? `Competimos bem, mas sabemos que podemos ser mais eficientes no último terço do campo.`
              : `Assumo a responsabilidade pelo resultado. Vamos corrigir os erros no CT e responder já no próximo compromisso.`),
      },
    });

    // Rare match controversy dedicated press piece (deduplicated via deterministic ID)
    const controversy = report?.controversies?.[0];
    if (controversy) {
      const fanReaction = report?.reactions.find((r) => r.source === 'torcida');
      articles.push({
        id: `news_controversy_s${state.season}_r${completedRound}`,
        season: state.season,
        round: completedRound,
        dayLabel: makeDayLabel(state.season, completedRound, 0),
        category: 'desempenho',
        outlet: 'Arena 360',
        isBreaking: true,
        read: false,
        relatedClubId: club.id,
        relatedPlayerId: controversy.playerId,
        headline: `Bastidores quentes: ${controversy.headline}`,
        summary: `${controversy.description} O lance no duelo entre ${report.homeClubName} e ${report.awayClubName} dominou os debates pós-jogo.`,
        quote: fanReaction
          ? {
              speaker: fanReaction.authorName,
              role: fanReaction.authorRole,
              text: fanReaction.text,
            }
          : undefined,
      });
    }
  } else {
    // Cup-bye week: highlight another decisive fixture from this round
    const cupFixture = state.fixtures.find(
      (f) => f.round === completedRound && f.played && f.isKnockout,
    );
    if (cupFixture) {
      const h = state.clubs[cupFixture.homeClubId];
      const a = state.clubs[cupFixture.awayClubId];
      articles.push({
        id: `news_cupdigest_s${state.season}_r${completedRound}`,
        season: state.season,
        round: completedRound,
        dayLabel: makeDayLabel(state.season, completedRound, 0),
        category: 'desempenho',
        outlet: 'Arena 360',
        read: false,
        headline: `Giro das Copas: ${h?.name || 'Mandante'} ${cupFixture.homeGoals}x${cupFixture.awayGoals} ${a?.name || 'Visitante'} agita a ${cupFixture.competitionName || 'rodada'}`,
        summary: `Enquanto o ${club.name} aproveitou a semana livre para regenerar o elenco e ajustar a tática no CT, o mata-mata da ${cupFixture.competitionName || 'competição'} definiu novos classificados${cupFixture.penaltiesScore ? ` nos pênaltis (${cupFixture.penaltiesScore})` : ''}.`,
      });
    }
  }

  // 2. TRANSFER MARKET ARTICLE (dynamic rumor / scouting spotlight / rival transfer buzz)
  const marketCycle = (completedRound + state.season) % 3;
  const externalCandidates = Object.values(state.players)
    .filter(
      (p) =>
        isSeniorSquadPlayer(p) &&
        p.clubId !== club.id &&
        p.overall >= Math.max(62, club.reputation - 10),
    )
    .sort((a, b) => b.potential - a.potential);
  const pickedTarget =
    externalCandidates[(completedRound * 7 + state.season * 3) % Math.max(1, externalCandidates.length)];

  const userSquad = Object.values(state.players)
    .filter((p) => p.clubId === club.id && isSeniorSquadPlayer(p))
    .sort((a, b) => b.seasonStats.goals + b.seasonStats.assists - (a.seasonStats.goals + a.seasonStats.assists));
  const hotUserPlayer = userSquad[0];

  if (marketCycle === 0 && pickedTarget) {
    const ownerClub = pickedTarget.clubId ? state.clubs[pickedTarget.clubId] : null;
    articles.push({
      id: `news_mkt_s${state.season}_r${completedRound}`,
      season: state.season,
      round: completedRound,
      dayLabel: makeDayLabel(state.season, completedRound, 1),
      category: 'mercado',
      outlet: 'Portal Mercado FC',
      read: false,
      isBreaking: false,
      editorialKind: 'especulacao',
      verificationStatus: 'especulacao',
      relatedPlayerId: pickedTarget.id,
      headline: `Mercado da Bola: ${pickedTarget.name} (${pickedTarget.position}) se valoriza e desperta interesse`,
      summary: `${ownerClub ? `Destaque do ${ownerClub.name}` : 'Monitorado por olheiros sul-americanos'}, o ${pickedTarget.playingProfile.toLowerCase()} de ${pickedTarget.age} anos tem passe estimado em ${formatMoney(pickedTarget.marketValue)} e aparece como opção estratégica na janela.`,
    });
  } else if (marketCycle === 1 && hotUserPlayer) {
    const rivalClubs = Object.values(state.clubs).filter(
      (c) => c.id !== club.id && c.leagueId !== 'conmebol_ext',
    );
    const rival = rivalClubs[(completedRound * 5) % Math.max(1, rivalClubs.length)];
    articles.push({
      id: `news_mkt_s${state.season}_r${completedRound}`,
      season: state.season,
      round: completedRound,
      dayLabel: makeDayLabel(state.season, completedRound, 1),
      category: 'mercado',
      outlet: 'Portal Mercado FC',
      read: false,
      isBreaking: false,
      editorialKind: 'especulacao',
      verificationStatus: 'especulacao',
      relatedPlayerId: hotUserPlayer.id,
      headline: `Sondagem por destaque: ${rival?.name || 'Clube rival'} observa ${hotUserPlayer.name}, do ${club.shortName}`,
      summary: `As boas atuações de ${hotUserPlayer.name} (${hotUserPlayer.seasonStats.goals} gols e ${hotUserPlayer.seasonStats.assists} assistências na temporada) chamaram atenção no mercado. O atleta tem contrato de ${hotUserPlayer.contractYears} ano(s) e valor de ${formatMoney(hotUserPlayer.marketValue)}.`,
    });
  } else {
    const latestReport = state.scoutReports[0];
    const scoutedP = latestReport ? state.players[latestReport.playerId] : pickedTarget;
    if (scoutedP) {
      articles.push({
        id: `news_mkt_s${state.season}_r${completedRound}`,
        season: state.season,
        round: completedRound,
        dayLabel: makeDayLabel(state.season, completedRound, 1),
        category: 'mercado',
        outlet: 'Portal Mercado FC',
        read: false,
        isBreaking: false,
        editorialKind: 'especulacao',
        verificationStatus: 'especulacao',
        relatedPlayerId: scoutedP.id,
        headline: `Olheiros em ação: relatório aponta ${scoutedP.name} (${scoutedP.region}) como oportunidade de ouro`,
        summary: `A equipe chefiada por ${state.owner.staff.find((s) => s.role === 'Chefe de Olheiros')?.name || 'nossa rede de olheiros'} classificou ${scoutedP.name} (${scoutedP.position}, ${scoutedP.age}a) como alvo prioritário, avaliado em ${formatMoney(scoutedP.marketValue)}.`,
      });
    }
  }

  // 3. BOARD / EXECUTIVE / CUP CHAMPIONSHIP ARTICLE
  const justCrownedCup = state.cups.find(
    (c) =>
      c.championClubId &&
      c.rounds[c.rounds.length - 1]?.calendarRound === completedRound,
  );

  if (justCrownedCup && justCrownedCup.championClubId) {
    const champ = state.clubs[justCrownedCup.championClubId];
    const isUserChamp = champ?.id === club.id;
    articles.push({
      id: `news_cupchamp_s${state.season}_r${completedRound}_${justCrownedCup.id}`,
      season: state.season,
      round: completedRound,
      dayLabel: makeDayLabel(state.season, completedRound, 2),
      category: isUserChamp ? 'diretoria' : 'desempenho',
      outlet: 'Diário da Bola BR',
      isBreaking: true,
      read: false,
      relatedClubId: champ?.id,
      headline: isUserChamp
        ? `É CAMPEÃO! ${club.name} levanta a taça da ${justCrownedCup.name} e faz festa em ${state.town.cityName}!`
        : `${champ?.name || 'Campeão'} conquista a ${justCrownedCup.name} na Temporada ${state.season}`,
      summary: isUserChamp
        ? `Além da glória esportiva, o título rende premiação de ${formatMoney(justCrownedCup.prizeChampion)} aos cofres do clube e dispara a aprovação popular da gestão de ${state.owner.name}.`
        : `A competição encerrou sua fase decisiva coroando o ${champ?.name || 'campeão'} em uma final eletrizante.`,
      quote: isUserChamp
        ? {
            speaker: state.owner.name,
            role: `Presidente do ${club.shortName}`,
            text: `Esta taça é de cada morador de ${state.town.cityName}! Mostra que planejamento, diálogo e trabalho sério trazem conquistas.`,
          }
        : undefined,
    });
  } else if (completedRound % 2 === 0) {
    // Periodic board / executive pulse article
    const inPromotionZone = rank <= 3 && club.leagueId !== 'br_a';
    const inRelegationZone = rank >= 10 && club.leagueId.startsWith('br_');
    const cfo = state.owner.staff.find((s) => s.role === 'Diretor Financeiro');

    articles.push({
      id: `news_board_s${state.season}_r${completedRound}`,
      season: state.season,
      round: completedRound,
      dayLabel: makeDayLabel(state.season, completedRound, 2),
      category: 'diretoria',
      outlet: 'Folha Regional',
      read: false,
      relatedClubId: club.id,
      headline: inPromotionZone
        ? `Bastidores do ${club.shortName}: diretoria celebra campanha no G-3 e estuda novos investimentos`
        : inRelegationZone
          ? `Pressão na cúpula: diretoria do ${club.name} se reúne para tirar clube da parte baixa`
          : `Balanço da diretoria: ${club.name} mantém caixa em ${formatMoney(club.balance)} e foco na ${league?.name || 'temporada'}`,
      summary: inPromotionZone
        ? `Ocupando o ${rank}º lugar, o clube vive grande sintonia com a torcida de ${state.town.cityName} (${state.town.happiness}% de clima local).`
        : inRelegationZone
          ? `Na ${rank}ª posição, conselheiros e torcedores cobram respostas rápidas tanto no mercado quanto em reuniões no gabinete presidencial.`
          : `O departamento financeiro liderado por ${cfo?.name || 'a diretoria'} destaca a estabilidade administrativa e a evolução da cidade para sustentar o projeto.`,
      quote: {
        speaker: state.owner.sportingDirector.name,
        role: 'Diretor de Futebol',
        text: inRelegationZone
          ? `Sabemos da cobrança e não vamos nos omitir. Estamos em contato diário com o Presidente ${state.owner.name} e o técnico para virar essa chave.`
          : `Seguimos atentos a todas as oportunidades de mercado para fortalecer o elenco sem comprometer o futuro do ${club.shortName}.`,
      },
    });
  }

  return articles;
}

export function createTransferNewsArticle(
  state: GameState,
  type: 'buy' | 'sell',
  player: Player,
  otherClub: Club | null,
  fee: number,
): NewsArticle {
  const club = state.clubs[state.userClubId];
  if (type === 'buy') {
    return {
      id: `news_buy_${player.id}_${Date.now()}`,
      season: state.season,
      round: state.currentRound,
      dayLabel: makeDayLabel(state.season, state.currentRound, 0),
      category: 'mercado',
      outlet: 'Portal Mercado FC',
      isBreaking: true,
      read: false,
      relatedClubId: club.id,
      relatedPlayerId: player.id,
      headline: `OFICIAL: ${club.name} anuncia contratação de ${player.name} por ${formatMoney(fee)}`,
      summary: `${otherClub ? `Vindo do ${otherClub.name}` : 'Contratado como oportunidade de mercado'}, o ${player.playingProfile} de ${player.age} anos já está integrado ao grupo comandado por ${state.owner.coach.name}.`,
      quote: {
        speaker: state.owner.sportingDirector.name,
        role: 'Diretor de Futebol',
        text: `Trabalhamos junto ao Presidente ${state.owner.name} para viabilizar a chegada do ${player.name}. Ele agrega características raras ao nosso modelo de jogo.`,
      },
    };
  }

  return {
    id: `news_sell_${player.id}_${Date.now()}`,
    season: state.season,
    round: state.currentRound,
    dayLabel: makeDayLabel(state.season, state.currentRound, 0),
    category: 'mercado',
    outlet: 'Portal Mercado FC',
    isBreaking: true,
    read: false,
    relatedClubId: club.id,
    relatedPlayerId: player.id,
    headline: `Negócio fechado: ${club.name} acerta venda de ${player.name} ao ${otherClub?.name || 'mercado'} por ${formatMoney(fee)}`,
    summary: `A diretoria confirmou a transferência definitiva do ${player.playingProfile.toLowerCase()} (${player.position}), reforçando o caixa do clube para novos investimentos no plantel e na cidade.`,
    quote: {
      speaker: state.owner.name,
      role: `Presidente do ${club.shortName}`,
      text: `Agradecemos ao ${player.name} pelos serviços prestados. Foi uma proposta irrecusável que fortalece a saúde financeira do ${club.name}.`,
    },
  };
}

export function createCoachHiringNewsArticle(
  state: GameState,
  newCoachName: string,
  style: string,
  formation: string,
): NewsArticle {
  const club = state.clubs[state.userClubId];
  return {
    id: `news_coach_${Date.now()}`,
    season: state.season,
    round: state.currentRound,
    dayLabel: makeDayLabel(state.season, state.currentRound, 0),
    category: 'diretoria',
    outlet: 'Diário da Bola BR',
    isBreaking: true,
    read: false,
    relatedClubId: club.id,
    headline: `Novo comandante: ${presTitle(state.owner.name)} anuncia ${newCoachName} como técnico do ${club.name}`,
    summary: `Conhecido pelo estilo ${style.toLowerCase()} e preferência pelo esquema ${formation}, ${newCoachName} chega com carta branca da presidência para comandar o elenco.`,
    quote: {
      speaker: newCoachName,
      role: `Novo Técnico do ${club.shortName}`,
      text: `A conversa com o ${presTitle(state.owner.name)} me convenceu na hora. O projeto em ${state.town.cityName} é sério e vamos brigar lá em cima.`,
    },
  };
}

export function createTownUpgradeNewsArticle(
  state: GameState,
  projectName: string,
  nextLevel: number,
  cost: number,
): NewsArticle {
  const club = state.clubs[state.userClubId];
  return {
    id: `news_town_${Date.now()}`,
    season: state.season,
    round: state.currentRound,
    dayLabel: makeDayLabel(state.season, state.currentRound, 0),
    category: 'diretoria',
    outlet: 'Folha Regional',
    read: false,
    relatedClubId: club.id,
    headline: `Obras em ${state.town.cityName}: ${club.name} investe ${formatMoney(cost)} em ${projectName}`,
    summary: `O empreendimento atinge o Nível ${nextLevel}/5, fortalecendo a infraestrutura urbana, atraindo novos torcedores e ampliando o peso do clube na região.`,
    quote: {
      speaker: state.town.npcs.find((n) => n.id === 'npc_mayor')?.name || 'Prefeitura Municipal',
      role: 'Prefeito(a)',
      text: `A parceria com a presidência do ${club.name} transforma ${state.town.cityName} e movimenta toda a nossa economia local.`,
    },
  };
}

export function createConversationNewsArticle(
  state: GameState,
  headline: string,
  summary: string,
  category: NewsArticle['category'],
  quote?: NewsArticle['quote'],
): NewsArticle {
  return {
    id: `news_conv_${Date.now()}`,
    season: state.season,
    round: state.currentRound,
    dayLabel: makeDayLabel(state.season, state.currentRound, 0),
    category,
    outlet: category === 'mercado' ? 'Portal Mercado FC' : 'Diário da Bola BR',
    read: false,
    relatedClubId: state.userClubId,
    headline,
    summary,
    quote,
  };
}

export function createEcosystemNewsArticle(params: {
  id: string;
  season: number;
  round: number;
  headline: string;
  summary: string;
  category: NewsArticle['category'];
  outlet?: NewsArticle['outlet'];
  relatedClubId?: string;
  relatedPlayerId?: string;
  isBreaking?: boolean;
}): NewsArticle {
  return {
    id: params.id,
    season: params.season,
    round: params.round,
    dayLabel: makeDayLabel(params.season, params.round, 1),
    category: params.category,
    outlet: params.outlet || 'Portal Mercado FC',
    read: false,
    relatedClubId: params.relatedClubId,
    relatedPlayerId: params.relatedPlayerId,
    isBreaking: params.isBreaking ?? false,
    headline: params.headline,
    summary: params.summary,
  };
}

export const BOARD_STATEMENTS_META: Array<{
  type: BoardStatementType;
  label: string;
  toneLabel: string;
  description: string;
  effectHint: string;
}> = [
  {
    type: 'back_squad',
    label: 'Nota de Apoio ao Técnico e Elenco',
    toneLabel: 'Blindagem',
    description: 'Emitir nota oficial bancando o trabalho da comissão técnica e elogiando o grupo.',
    effectHint: 'Confiança técnico +6 · Moral do elenco +4',
  },
  {
    type: 'rally_fans',
    label: 'Convocar a Torcida para o Estádio',
    toneLabel: 'Mobilização',
    description: 'Chamar os torcedores da cidade para lotar as arquibancadas na próxima rodada.',
    effectHint: 'Aprovação Torcida +7% · Clima da cidade +4%',
  },
  {
    type: 'market_ambition',
    label: 'Declarar Ambição na Janela de Mercado',
    toneLabel: 'Mercado',
    description: 'Sinalizar à imprensa que o clube está ativo e pronto para buscar reforços de peso.',
    effectHint: 'Reputação +1 · Empresários +5% · Diretor +5%',
  },
  {
    type: 'demand_response',
    label: 'Cobrar Reação Pública em Coletiva',
    toneLabel: 'Cobrança',
    description: 'Subir o tom perante a imprensa exigindo postura mais aguerrida dentro de campo.',
    effectHint: 'Titulares +5 moral · Confiança técnico -6',
  },
];

export function hasPublishedStatementThisRound(state: GameState): boolean {
  return (
    state.lastBoardStatementSeason === state.season &&
    state.lastBoardStatementRound === state.currentRound
  );
}

export function publishBoardStatement(
  state: GameState,
  statementType: BoardStatementType,
): { state: GameState; error?: string; summary?: string } {
  if (hasPublishedStatementThisRound(state)) {
    return {
      state,
      error: 'A presidência já emitiu nota oficial nesta semana. Avance a semana para novo pronunciamento.',
    };
  }

  const club = state.clubs[state.userClubId];
  const nextClubs = { ...state.clubs };
  let updatedClub = { ...club };
  const nextPlayers = { ...state.players };
  const nextTown = {
    ...state.town,
    npcs: state.town.npcs.map((n) => ({ ...n })),
  };
  const nextOwner = {
    ...state.owner,
    coach: { ...state.owner.coach, trust: state.owner.coach.trust ?? 76 },
    staff: state.owner.staff.map((e) => ({ ...e })),
  };

  const userSquadIds = Object.values(nextPlayers)
    .filter((p) => p.clubId === club.id && isSeniorSquadPlayer(p))
    .map((p) => p.id);

  let headline: string;
  let summary: string;
  let quoteText: string;
  let category: NewsArticle['category'] = 'diretoria';
  let impactNote: string;

  if (statementType === 'back_squad') {
    headline = `CEO blinda vestiário: "${state.owner.coach.name} tem nosso respaldo total", afirma ${state.owner.name}`;
    summary = `Em pronunciamento oficial publicado hoje, a diretoria executiva do ${club.name} elogiou a entrega do elenco e descartou qualquer instabilidade na comissão técnica.`;
    quoteText = `Acreditamos muito no trabalho do ${state.owner.coach.name} e na qualidade dos nossos atletas. O grupo está fechado para buscar os resultados.`;
    nextOwner.coach.trust = clamp((nextOwner.coach.trust ?? 76) + 6, 10, 100);
    for (const pid of userSquadIds) {
      nextPlayers[pid] = {
        ...nextPlayers[pid],
        morale: clamp(nextPlayers[pid].morale + 4, 25, 100),
      };
    }
    impactNote = 'Nota publicada: Confiança do técnico +6 · Moral do elenco +4';
  } else if (statementType === 'rally_fans') {
    headline = `Convocação do CEO: ${state.owner.name} chama ${state.town.cityName} para empurrar o ${club.shortName}`;
    summary = `A diretoria abriu campanha de mobilização nas rádios e redes locais pedindo casa cheia no ${club.stadiumName} nos próximos compromissos.`;
    quoteText = `Com o ${club.stadiumName} pulsando junto com o time, somos muito mais fortes. Contamos com cada torcedor de ${state.town.cityName}!`;
    nextTown.happiness = clamp(nextTown.happiness + 4, 10, 100);
    nextTown.npcs = nextTown.npcs.map((n) =>
      n.id === 'npc_fans' ? { ...n, approval: clamp(n.approval + 7, 10, 100) } : n,
    );
    impactNote = 'Convocação publicada: Aprovação da Torcida +7% · Clima +4%';
  } else if (statementType === 'market_ambition') {
    category = 'mercado';
    headline = `Olho na janela: CEO do ${club.name} promete clube agressivo por reforços pontuais`;
    summary = `Com ${formatMoney(club.transferBudget)} disponíveis no orçamento de contratações, ${state.owner.name} revelou alinhamento diário com o diretor ${state.owner.sportingDirector.name}.`;
    quoteText = `O ${club.name} está atento ao mercado brasileiro e internacional. Se surgir o atleta certo para elevar nosso nível, vamos agir com firmeza.`;
    updatedClub = { ...updatedClub, reputation: Math.min(96, updatedClub.reputation + 1) };
    nextTown.npcs = nextTown.npcs.map((n) =>
      n.id === 'npc_tycoon' || n.id === 'npc_director'
        ? { ...n, approval: clamp(n.approval + 5, 10, 100) }
        : n,
    );
    nextOwner.staff = nextOwner.staff.map((e) =>
      e.role === 'Diretor de Futebol' ? { ...e, trust: clamp(e.trust + 5, 10, 100) } : e,
    );
    impactNote = 'Declaração publicada: Reputação +1 · Empresários e Diretor +5%';
  } else {
    headline = `Tom firme na cúpula: ${state.owner.name} cobra postura mais aguerrida do ${club.name}`;
    summary = `Em entrevista coletiva, o CEO deixou claro que o nível de exigência aumentou e espera resposta imediata dentro das quatro linhas.`;
    quoteText = `Vestir a camisa do ${club.name} exige entrega máxima nos 90 minutos. Confio na capacidade do elenco, mas cobramos resultados à altura da nossa torcida.`;
    nextOwner.coach.trust = clamp((nextOwner.coach.trust ?? 76) - 6, 10, 100);
    for (const pid of updatedClub.tactics.starterIds) {
      if (nextPlayers[pid]) {
        nextPlayers[pid] = {
          ...nextPlayers[pid],
          morale: clamp(nextPlayers[pid].morale + 5, 25, 100),
        };
      }
    }
    impactNote = 'Cobrança publicada: Titulares +5 moral · Confiança do técnico -6';
  }

  nextClubs[club.id] = updatedClub;

  const newArticle: NewsArticle = {
    id: `news_stmt_${statementType}_${Date.now()}`,
    season: state.season,
    round: state.currentRound,
    dayLabel: makeDayLabel(state.season, state.currentRound, 0),
    category,
    outlet: 'Diário da Bola BR',
    isBreaking: true,
    read: false,
    relatedClubId: club.id,
    headline,
    summary,
    quote: {
      speaker: state.owner.name,
      role: `CEO do ${club.shortName}`,
      text: quoteText,
    },
  };

  return {
    state: {
      ...state,
      clubs: nextClubs,
      players: nextPlayers,
      town: nextTown,
      owner: nextOwner,
      newsFeed: prependNewsArticles(state.newsFeed, [newArticle]),
      lastBoardStatementRound: state.currentRound,
      lastBoardStatementSeason: state.season,
    },
    summary: impactNote,
  };
}

/**
 * Builds a deterministic, deduplication-safe news article for behavioral,
 * dressing-room, personal life, conversation, or agent events.
 */
export function createBehavioralNewsArticle(params: {
  id: string;
  season: number;
  round: number;
  category: NewsArticle['category'];
  headline: string;
  summary: string;
  relatedClubId?: string;
  relatedPlayerId?: string;
  outlet?: NewsArticle['outlet'];
  isBreaking?: boolean;
  quote?: { speaker: string; role: string; text: string };
  privacy?: NewsArticle['privacy'];
  verificationStatus?: NewsArticle['verificationStatus'];
}): NewsArticle {
  return {
    id: params.id,
    season: params.season,
    round: params.round,
    dayLabel: makeDayLabel(params.season, params.round, 0),
    category: params.category,
    outlet: params.outlet ?? 'Diário da Bola BR',
    isBreaking: params.isBreaking ?? false,
    read: false,
    relatedClubId: params.relatedClubId,
    relatedPlayerId: params.relatedPlayerId,
    headline: params.headline,
    summary: params.summary,
    quote: params.quote,
    privacy: params.privacy,
    verificationStatus: params.verificationStatus,
  };
}

