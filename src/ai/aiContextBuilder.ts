import type { Club, GameState, NewsOutlet, Player } from '../types/game';
import { getTransferWindowStatus } from '../engine/transferWindowRules';
import {
  buildAgentPersonalityProfile,
  buildCoachPersonalityProfile,
  buildDirectorPersonalityProfile,
  buildJournalistPersonalityProfile,
  buildOwnerPersonalityProfile,
  buildPlayerPersonalityProfile,
  buildStaffPersonalityProfile,
} from './characterPersonality';
import {
  CharacterMemoryStore,
  collectCharacterMemorySnapshot,
  formatMemoryForPrompt,
} from './characterMemory';
import type {
  AICharacterContext,
  AIClubSituationContext,
  AITaskKind,
  CharacterPersonalityProfile,
  CharacterReference,
} from './types';

const VALID_OUTLETS: NewsOutlet[] = [
  'Gazeta do Gramado',
  'Diário da Bola BR',
  'Portal Mercado FC',
  'Folha Regional',
  'Arena 360',
];

function computeLeagueStandingSummary(
  state: GameState,
  club: Club,
): { leagueName: string; position: number | null; points: number | null } {
  const league = state.leagues.find((l) => l.id === club.leagueId);
  const leagueName = league?.name || club.leagueId;
  const table = state.standings[club.leagueId];
  if (!table) return { leagueName, position: null, points: null };

  const sorted = Object.values(table).sort(
    (a, b) =>
      b.points - a.points ||
      b.won - a.won ||
      b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst),
  );
  const idx = sorted.findIndex((s) => s.clubId === club.id);
  if (idx < 0) return { leagueName, position: null, points: null };
  return {
    leagueName,
    position: idx + 1,
    points: sorted[idx].points,
  };
}

function summarizePlayerForm(player: Player): string {
  const matches = player.seasonStats.matches;
  const avg =
    player.seasonStats.ratingCount > 0
      ? (player.seasonStats.ratingSum / player.seasonStats.ratingCount).toFixed(1)
      : null;
  const goals = player.seasonStats.goals;
  const assists = player.seasonStats.assists;
  if (matches === 0) return 'Ainda sem jogos oficiais na temporada atual.';
  return `${matches} jogos, ${goals} gol(s), ${assists} assistência(s)${avg ? `, nota média ${avg}` : ''}.`;
}

function summarizePlayerCareer(player: Player): string {
  const seasons = player.careerHistory?.length ?? 0;
  const titles = player.titlesWon ?? 0;
  const transfers = player.transferHistory?.length ?? 0;
  const parts = [`${seasons} temporada(s) registradas`];
  if (titles > 0) parts.push(`${titles} título(s)`);
  if (transfers > 0) parts.push(`${transfers} movimentação(ões) na carreira`);
  if (player.isHomegrown) parts.push('formado na base do clube');
  return parts.join(' · ');
}

function summarizeLastMatch(state: GameState, clubId: string): string | undefined {
  const fx = state.lastMatchResult;
  if (!fx || !fx.played) return undefined;
  if (fx.homeClubId !== clubId && fx.awayClubId !== clubId) return undefined;
  const home = state.clubs[fx.homeClubId]?.shortName || fx.homeClubId;
  const away = state.clubs[fx.awayClubId]?.shortName || fx.awayClubId;
  const comp = fx.competitionName || 'Liga';
  return `${comp} (S${fx.round}): ${home} ${fx.homeGoals ?? 0}–${fx.awayGoals ?? 0} ${away}.`;
}

function buildClubSituation(state: GameState, club: Club): AIClubSituationContext {
  const standing = computeLeagueStandingSummary(state, club);
  const windowStatus = getTransferWindowStatus(state.currentRound, state.totalRounds || 32);
  const room = state.behaviorSystem?.dressingRooms?.[club.id];
  return {
    clubId: club.id,
    clubName: club.name,
    shortName: club.shortName,
    leagueName: standing.leagueName,
    leaguePosition: standing.position,
    points: standing.points,
    season: state.season,
    round: state.currentRound,
    totalRounds: state.totalRounds,
    transferWindowSummary: windowStatus.summaryLabel,
    isTransferWindowOpen: windowStatus.isOpen,
    fanApproval: club.id === state.userClubId ? state.town.happiness : 70,
    dressingRoomAtmosphere: room?.atmosphere,
    dressingRoomCohesion: room?.cohesionLabel,
    formation: club.tactics.formation,
    mentality: club.tactics.mentality,
  };
}

function collectRelevantRecentEvents(
  state: GameState,
  clubId: string,
  ref: CharacterReference,
  taskKind: AITaskKind,
  maxEvents: number,
): string[] {
  const events: string[] = [];
  const lastMatch = summarizeLastMatch(state, clubId);
  if (lastMatch) events.push(`Última partida: ${lastMatch}`);

  const relevantNews = (state.newsFeed || [])
    .filter((n) => {
      if (ref.role === 'player' && n.relatedPlayerId === ref.entityId) return true;
      if (ref.role === 'journalist' && n.outlet === ref.entityId) return true;
      if (taskKind === 'market_advisory' && n.category === 'mercado') return true;
      if (taskKind === 'tactical_analysis' && n.category === 'desempenho') return true;
      return n.relatedClubId === clubId;
    })
    .slice(0, maxEvents);

  for (const art of relevantNews) {
    events.push(`[T${art.season} S${art.round} · ${art.outlet}] ${art.headline}`);
  }

  return events.slice(0, maxEvents);
}

/**
 * Builds a minimal, task-scoped real context from GameState for any Diretoria character.
 * Never mutates GameState and never invents non-existent characters or attributes.
 */
export function buildAICharacterContext(
  state: GameState,
  ref: CharacterReference,
  taskKind: AITaskKind,
  options?: {
    memoryStore?: CharacterMemoryStore;
    maxMemories?: number;
    maxRecentEvents?: number;
  },
): AICharacterContext | null {
  const userClub = state.clubs[state.userClubId];
  if (!userClub) return null;

  const maxMemories = options?.maxMemories ?? 6;
  const maxRecentEvents = options?.maxRecentEvents ?? 5;

  let targetClub: Club = userClub;
  let personality: CharacterPersonalityProfile;
  let characterBlock: AICharacterContext['character'];
  let playerRef: Player | null = null;

  if (ref.role === 'player') {
    const player = state.players[ref.entityId];
    if (!player) return null;
    playerRef = player;
    targetClub = (player.clubId && state.clubs[player.clubId]) || userClub;
    personality = buildPlayerPersonalityProfile(player);

    const isStarter = targetClub.tactics.starterIds.includes(player.id);
    const contractSummary = player.clubId
      ? `${player.contractYears} temporada(s) restantes · salário semanal R$ ${player.wage.toLocaleString('pt-BR')}${
          player.activeLoan ? ` · emprestado por ${player.activeLoan.originClubName}` : ''
        }`
      : 'Livre no mercado (sem clube)';

    const statusParts: string[] = [];
    if (player.clubId) {
      statusParts.push(isStarter ? 'Titular atual' : 'Reserva / Rotação');
    } else {
      statusParts.push('Agente livre');
    }
    if (player.behavior?.currentSituationTag) {
      statusParts.push(player.behavior.currentSituationTag);
    }
    if (player.transferRequested) statusParts.push('Solicitou transferência');
    else if (player.isTransferListed) statusParts.push('Listado para negociação');
    if (player.behavior?.personalLife?.activeEffect) {
      statusParts.push(`Vida pessoal: ${player.behavior.personalLife.activeEffect.label}`);
    }

    characterBlock = {
      role: 'player',
      entityId: player.id,
      name: player.name,
      titleOrPosition: `${player.position} · ${player.playingProfile}`,
      age: player.age,
      nationality: player.nationality,
      clubName: player.clubId ? targetClub.name : 'Livre no Mercado',
      position: player.position,
      competencies: {
        funcaoTatica: player.role,
        perfil: player.playingProfile,
        ritmo: player.attributes.pace,
        finalizacao: player.attributes.finishing,
        passe: player.attributes.passing,
        visao: player.attributes.vision,
        drible: player.attributes.dribbling,
        desarme: player.attributes.tackling,
        marcacao: player.attributes.marking,
        vigor: player.attributes.stamina,
        forca: player.attributes.strength,
        goleiro: player.attributes.goalkeeping,
        moral: player.morale,
        condicaoFisica: player.fitness,
      },
      currentStatus: statusParts.join(' · '),
      contractSummary,
      recentFormSummary: summarizePlayerForm(player),
      careerSummary: summarizePlayerCareer(player),
    };
  } else if (ref.role === 'coach') {
    const coach = state.owner.coach;
    personality = buildCoachPersonalityProfile(coach);
    characterBlock = {
      role: 'coach',
      entityId: 'coach',
      name: coach.name,
      titleOrPosition: `Técnico Principal (${coach.style})`,
      clubName: userClub.name,
      competencies: {
        estilo: coach.style,
        formacaoPreferida: coach.preferredFormation,
        avaliacao: coach.rating,
        confiancaDiretoria: coach.trust ?? 75,
      },
      currentStatus: state.owner.delegateLineupToCoach
        ? 'Autonomia total na escalação'
        : 'Escalação supervisionada pela presidência',
      contractSummary: `Salário semanal R$ ${coach.weeklyWage.toLocaleString('pt-BR')}`,
    };
  } else if (ref.role === 'sporting_director') {
    const dir = state.owner.sportingDirector;
    personality = buildDirectorPersonalityProfile(dir);
    characterBlock = {
      role: 'sporting_director',
      entityId: 'sporting_director',
      name: dir.name,
      titleOrPosition: 'Diretor Esportivo',
      clubName: userClub.name,
      competencies: {
        especialidade: dir.specialty,
        avaliacao: dir.rating,
      },
      currentStatus: 'Responsável pelo planejamento de elenco e mercado',
      contractSummary: `Salário semanal R$ ${dir.weeklyWage.toLocaleString('pt-BR')}`,
    };
  } else if (ref.role === 'staff') {
    const emp = state.owner.staff.find((s) => s.id === ref.entityId);
    if (!emp) return null;
    personality = buildStaffPersonalityProfile(emp);
    characterBlock = {
      role: 'staff',
      entityId: emp.id,
      name: emp.name,
      titleOrPosition: emp.role,
      employeeRole: emp.role,
      clubName: userClub.name,
      competencies: {
        especialidade: emp.specialty,
        avaliacao: emp.rating,
        confianca: emp.trust,
      },
      currentStatus: `Atuando como ${emp.role} no ${userClub.shortName}`,
      contractSummary: `Salário semanal R$ ${emp.weeklyWage.toLocaleString('pt-BR')}`,
    };
  } else if (ref.role === 'agent') {
    const agent = state.negotiations?.agents?.[ref.entityId];
    if (!agent) return null;
    personality = buildAgentPersonalityProfile(agent);
    const represented = Object.entries(state.negotiations?.playerAgentMap || {})
      .filter(([, aid]) => aid === agent.id)
      .map(([pid]) => state.players[pid]?.name)
      .filter(Boolean)
      .slice(0, 5);
    characterBlock = {
      role: 'agent',
      entityId: agent.id,
      name: agent.name,
      titleOrPosition: `Empresário · ${agent.agencyName}`,
      clubName: agent.agencyName,
      competencies: {
        agencia: agent.agencyName,
        clientesNotaveis: represented.join(', ') || 'Carteira ativa no mercado',
      },
      currentStatus: 'Representação ativa de atletas no mercado',
    };
  } else if (ref.role === 'journalist') {
    const outlet = VALID_OUTLETS.find((o) => o === ref.entityId);
    if (!outlet) return null;
    personality = buildJournalistPersonalityProfile(outlet);
    characterBlock = {
      role: 'journalist',
      entityId: outlet,
      name: `Redação · ${outlet}`,
      titleOrPosition: 'Imprensa Esportiva',
      outlet,
      clubName: outlet,
      competencies: {
        veiculo: outlet,
      },
      currentStatus: `Cobertura da Temporada ${state.season}, Semana ${state.currentRound}`,
    };
  } else if (ref.role === 'owner') {
    personality = buildOwnerPersonalityProfile(state.owner);
    characterBlock = {
      role: 'owner',
      entityId: 'owner',
      name: state.owner.name,
      titleOrPosition: `Presidente (${state.owner.generation}ª Geração)`,
      age: state.owner.age,
      clubName: userClub.name,
      competencies: {
        aprovacaoTorcida: state.town.happiness,
      },
      currentStatus: `Presidindo o ${userClub.name} na Temporada ${state.season}`,
    };
  } else {
    return null;
  }

  const clubSituation = buildClubSituation(state, targetClub);
  const memory = collectCharacterMemorySnapshot(state, ref, {
    maxRecords: maxMemories,
    memoryStore: options?.memoryStore,
  });
  const recentEvents = collectRelevantRecentEvents(
    state,
    targetClub.id,
    ref,
    taskKind,
    maxRecentEvents,
  );

  const context: AICharacterContext = {
    taskKind,
    generatedAtSeason: state.season,
    generatedAtRound: state.currentRound,
    character: characterBlock,
    personality,
    clubSituation,
    memory,
    recentEvents,
  };

  // Attach task-scoped tactical context ONLY when relevant (avoid token waste)
  if (taskKind === 'tactical_analysis' || ref.role === 'coach') {
    context.tacticalContext = {
      formation: targetClub.tactics.formation,
      mentality: targetClub.tactics.mentality,
      defensiveLine: targetClub.tactics.defensiveLine,
      pressing: targetClub.tactics.pressing,
      passing: targetClub.tactics.passingStyle,
      tempo: targetClub.tactics.tempo,
      width: targetClub.tactics.width,
      lastMatchSummary: summarizeLastMatch(state, targetClub.id),
    };
  }

  // Attach task-scoped market context ONLY when relevant
  if (taskKind === 'market_advisory' || ref.role === 'agent' || ref.role === 'sporting_director') {
    const strategy = state.autonomousMarket?.clubStrategies?.[targetClub.id];
    const pendingOffers = (state.autonomousMarket?.incomingOffers || []).filter(
      (o) => o.status === 'pendente' || o.status === 'contraproposta',
    ).length;
    context.marketContext = {
      transferWindowOpen: clubSituation.isTransferWindowOpen,
      windowSummary: clubSituation.transferWindowSummary,
      clubFinancialHealth: strategy?.financialHealth,
      clubRecruitmentPolicy: strategy?.policy,
      pendingIncomingOffersCount: pendingOffers,
      transferRequested: playerRef?.transferRequested,
      isTransferListed: playerRef?.isTransferListed,
    };
  }

  return context;
}

/**
 * Serializes an AICharacterContext into a compact, deterministic prompt block
 * bounded by a strict character budget to prevent unnecessary token consumption.
 */
export function serializeContextForPrompt(
  context: AICharacterContext,
  maxChars = 3200,
): string {
  const lines: string[] = [
    `[CONTEXTO DO PERSONAGEM · ${context.taskKind.toUpperCase()}]`,
    `Nome: ${context.character.name} | Papel: ${context.character.titleOrPosition} | Clube: ${context.character.clubName}`,
    `Situação atual: ${context.character.currentStatus}`,
  ];

  if (context.character.contractSummary) {
    lines.push(`Contrato: ${context.character.contractSummary}`);
  }
  if (context.character.recentFormSummary) {
    lines.push(`Rendimento recente: ${context.character.recentFormSummary}`);
  }
  if (context.character.careerSummary) {
    lines.push(`Histórico: ${context.character.careerSummary}`);
  }

  lines.push(
    `Personalidade (${context.personality.archetypeLabel}): ${context.personality.communicationStyle}`,
  );
  if (context.personality.motivations.length > 0) {
    lines.push(`Motivações: ${context.personality.motivations.slice(0, 3).join('; ')}`);
  }
  if (context.personality.sensitivities.length > 0) {
    lines.push(`Sensibilidades: ${context.personality.sensitivities.slice(0, 3).join('; ')}`);
  }

  lines.push(
    `Clube (${context.clubSituation.shortName}): ${context.clubSituation.leagueName}` +
      (context.clubSituation.leaguePosition
        ? ` (${context.clubSituation.leaguePosition}º, ${context.clubSituation.points ?? 0} pts)`
        : '') +
      ` · T${context.clubSituation.season} S${context.clubSituation.round}/${context.clubSituation.totalRounds} · Torcida ${context.clubSituation.fanApproval}%`,
  );

  if (context.tacticalContext) {
    const tc = context.tacticalContext;
    lines.push(
      `Tática: ${tc.formation} · Mentalidade ${tc.mentality} · Linha ${tc.defensiveLine} · Pressão ${tc.pressing} · Passe ${tc.passing}`,
    );
  }

  if (context.marketContext) {
    const mc = context.marketContext;
    lines.push(
      `Mercado: ${mc.windowSummary}` +
        (mc.clubFinancialHealth ? ` · Saúde financeira: ${mc.clubFinancialHealth}` : ''),
    );
  }

  const memLines = formatMemoryForPrompt(context.memory, 5);
  if (memLines.length > 0) {
    lines.push('Memórias relevantes:');
    for (const m of memLines) lines.push(`- ${m}`);
  }

  if (context.memory.keyRelationships.length > 0) {
    lines.push(
      `Relacionamentos: ${context.memory.keyRelationships
        .slice(0, 4)
        .map((r) => `${r.entityName} (${r.relationType}: ${r.qualityLabel})`)
        .join(' | ')}`,
    );
  }

  if (context.recentEvents.length > 0) {
    lines.push('Acontecimentos recentes:');
    for (const ev of context.recentEvents.slice(0, 4)) lines.push(`- ${ev}`);
  }

  const joined = lines.join('\n');
  if (joined.length <= maxChars) return joined;
  return `${joined.slice(0, Math.max(200, maxChars - 3))}...`;
}
