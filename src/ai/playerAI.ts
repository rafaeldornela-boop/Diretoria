import type {
  BehavioralPromiseKind,
  DressingRoomState,
  GameState,
  Player,
  PlayerAIConversationState,
  PlayerAIDialogueMessage,
  PlayerAIDialogueTone,
  PlayerAIMemoryCategory,
  PlayerAIMemoryEntry,
} from '../types/game';
import {
  applyValidatedPlayerAIProposal,
  ensurePlayerBehaviorProfile,
  getPlayerBehavioralOverview,
  migrateBehavioralSystemState,
  recordPlayerMemory,
} from '../engine/playerBehaviorEngine';
import {
  describePlayerPersonalityQualitative,
  POSITION_FULL_NAME_PT,
  potentialToBand,
} from '../engine/playerIdentityEngine';
import { PROMISED_ROLE_META } from '../engine/negotiationEngine';
import { LOAN_TYPE_LABELS } from '../engine/loanEngine';
import { isYouthAcademyPlayer } from '../engine/worldPopulationEngine';
import { formatGovernanceContextForPrompt } from '../engine/governanceEngine';
import { formatMoney } from '../utils/format';
import { evaluateAIActionProposals } from './aiActionGateway';
import { buildPlayerPersonalityProfile } from './characterPersonality';
import { requestStructuredAI } from './aiClient';
import { captureAIRequestGuard, type AIRequestStateGuard } from './aiStateGuard';
import { estimateTokenCount } from './aiUsageManager';
import type {
  AIActionGatewayResult,
  AIActionProposal,
  AIProviderError,
  AIProviderResult,
  AIUsageMetrics,
  GeminiModelId,
} from './types';

export const PLAYER_AI_STATE_VERSION = 1;

export const PLAYER_AI_MEMORY_LIMITS = {
  maxMemories: 10,
  maxTranscriptMessages: 20,
  promptRecentTurns: 4,
  maxArchiveChars: 520,
  maxPromptChars: 5600,
} as const;

export const PLAYER_AI_RUNTIME_LIMITS = {
  cacheTtlMs: 5 * 60 * 1000,
  maxCacheEntries: 48,
  minCallIntervalMs: 3500,
} as const;

export interface PlayerDialogueStructuredAction {
  type: string;
  targetEntityId?: string;
  rationale: string;
  direction?: 'positiva' | 'neutra' | 'negativa';
  intensity?: 'leve' | 'moderada';
  promiseKind?: BehavioralPromiseKind;
  peerPlayerId?: string;
}

export interface PlayerDialogueStructuredOutput {
  reply: string;
  tone: PlayerAIDialogueTone;
  summaryForMemory?: string;
  memoryCategory?: 'nenhuma' | PlayerAIMemoryCategory;
  memoryImportance?: number;
  careerExpectationNote?: string;
  proposedActions?: PlayerDialogueStructuredAction[];
}

export interface PlayerPsychologicalIdentity {
  personalityHeadline: string;
  personalitySummary: string;
  archetype: string;
  professionalAmbition: string;
  maturityLabel: string;
  confidenceLabel: string;
  disciplineLabel: string;
  leadershipLabel: string;
  pressureToleranceLabel: string;
  coachRelationLabel: string;
  teammatesSummary: string;
  careerExpectations: string;
  communicationStyle: string;
  motivations: string[];
  sensitivities: string[];
}

export interface PlayerDialogueContextSnapshot {
  playerId: string;
  playerName: string;
  age: number;
  nationality: string;
  positionLabel: string;
  playingProfile: string;
  squadRoleLabel: string;
  isYouth: boolean;
  isStarter: boolean;
  isHomegrown: boolean;
  isNewcomer: boolean;
  clubName: string;
  leagueName: string;
  season: number;
  round: number;
  totalRounds: number;
  leagueStandingSummary: string;
  lastMatchSummary: string | null;
  nextMatchSummary: string;
  psychology: PlayerPsychologicalIdentity;
  physicalAndMedical: {
    fitnessPct: number;
    fitnessLabel: string;
    activeInjuryLabel: string | null;
    medicalBehaviorTag?: string;
    medicalBehaviorSummary?: string;
  };
  performance: {
    matches: number;
    goals: number;
    assists: number;
    yellowCards: number;
    redCards: number;
    avgRating: string | null;
    recentFormRatings: number[];
    consecutiveBenchRounds: number;
    subbedEarlyFriction: number;
  };
  contractAndMarket: {
    contractYears: number;
    weeklyWage: number;
    marketValue: number;
    isTransferListed: boolean;
    transferRequested: boolean;
    promisedRoleSummary: string | null;
    activeLoanSummary: string | null;
  };
  personalLife: {
    summary: string;
    activeEffectSummary: string | null;
  };
  dressingRoom: {
    cohesionLabel: string;
    isCaptain: boolean;
    isInformalLeader: boolean;
    peerRelations: Array<{
      peerPlayerId: string;
      peerName: string;
      peerAge: number;
      type: string;
      sentiment: 'positivo' | 'neutro' | 'negativo';
      note: string;
    }>;
    affinityGroups: string[];
    veteranMentorCandidates: Array<{ id: string; name: string }>;
    youngsterMenteeCandidates: Array<{ id: string; name: string }>;
  };
  activePromises: string[];
  missingDataNotes: string[];
}

export interface PlayerQuickTopic {
  id: string;
  label: string;
  prompt: string;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function deriveMaturityLabel(player: Player): string {
  const p = player.personality;
  const maturityIndex =
    (player.age - 16) * 2.3 +
    p.professionalism * 0.25 +
    p.composure * 0.2 +
    p.consistency * 0.15 +
    Math.min(12, (player.careerHistory?.length || 0) * 2);

  if (player.age <= 19 || maturityIndex < 52) {
    return 'Jovem em formação';
  }
  if (player.age <= 23 || maturityIndex < 68) {
    return 'Em amadurecimento';
  }
  if (player.age >= 30 || maturityIndex >= 86) {
    return 'Veterano experiente';
  }
  return 'Profissional maduro';
}

function deriveConfidenceLabel(player: Player): string {
  const recentAvg =
    player.form.length > 0
      ? player.form.reduce((s, r) => s + r, 0) / player.form.length
      : null;
  const coachTrust = player.behavior?.coachRelation.trust ?? 65;
  const composite =
    player.morale * 0.55 +
    coachTrust * 0.25 +
    (recentAvg !== null ? clamp((recentAvg - 5.5) * 25 + 50, 20, 95) * 0.2 : 62 * 0.2);

  if (composite >= 80) return 'Confiança elevada';
  if (composite >= 66) return 'Confiante e focado';
  if (composite >= 52) return 'Estável, buscando afirmação';
  if (composite >= 38) return 'Confiança oscilante';
  return 'Abalado emocionalmente';
}

function deriveDisciplineLabel(player: Player): string {
  const discipline = player.personality.discipline ?? player.personality.professionalism;
  if (discipline >= 78) return 'Disciplina rigorosa na rotina e na tática';
  if (discipline >= 58) return 'Cumpridor das orientações do clube';
  return 'Irregular na disciplina e propenso a distrações';
}

function deriveLeadershipLabel(player: Player, room?: DressingRoomState): string {
  const isCaptain = room?.captainId === player.id;
  const isLeader = Boolean(room?.leaderIds?.includes(player.id));
  const leadership = player.personality.leadership ?? 52;
  if (isCaptain) return 'Capitão e referência central do vestiário';
  if (isLeader || leadership >= 78) return 'Liderança informal forte no grupo';
  if (leadership >= 60) return 'Voz respeitada pelos companheiros';
  return 'Perfil discreto no dia a dia do elenco';
}

function derivePressureToleranceLabel(player: Player): string {
  const resilience = player.personality.resilience ?? player.personality.composure;
  const score = resilience * 0.55 + player.personality.composure * 0.45;
  if (score >= 78) return 'Alta tolerância à pressão e jogos decisivos';
  if (score >= 58) return 'Lida de forma equilibrada com cobranças';
  return 'Sensível a pressão intensa e sequências negativas';
}

function deriveCareerExpectations(
  player: Player,
  isYouth: boolean,
  savedNote?: string,
): string {
  if (savedNote && savedNote.trim().length >= 8) {
    return `${player.ambition}. Expectativa recente: ${savedNote.trim()}`;
  }
  const roleLabel = player.contract?.promisedRole
    ? PROMISED_ROLE_META[player.contract.promisedRole].label
    : null;
  const projBand = potentialToBand(player.potential, player.age);

  if (isYouth) {
    return `${player.ambition}; busca evoluir na base (${projBand}) e conquistar espaço gradual no time profissional.`;
  }
  if (player.age >= 31) {
    return `${player.ambition}; valoriza competitividade imediata, respeito ao ciclo no clube e clareza do projeto esportivo.`;
  }
  if (roleLabel) {
    return `${player.ambition}; espera cumprir o papel acordado de ${roleLabel.toLowerCase()} e crescer na carreira.`;
  }
  return `${player.ambition}; busca regularidade de minutos, evolução técnica e protagonismo coerente com seu momento.`;
}

/**
 * Derives a stable, persistent qualitative psychological identity directly from
 * existing `Player.personality`, `Player.behavior`, `Player.ambition`, and `DressingRoomState`.
 * Never duplicates attributes or assigns random traits per conversation.
 */
export function derivePlayerPsychologicalIdentity(
  state: GameState,
  player: Player,
): PlayerPsychologicalIdentity {
  const qual = describePlayerPersonalityQualitative(player);
  const profile = buildPlayerPersonalityProfile(player);
  const overview = getPlayerBehavioralOverview(state, player);
  const room = player.clubId ? state.behaviorSystem?.dressingRooms?.[player.clubId] : undefined;
  const isYouth = isYouthAcademyPlayer(player);
  const savedNote = state.playerAIDialogues?.[player.id]?.careerExpectationNote;

  const positivePeers = overview.relevantRelations.filter((r) => r.sentiment === 'positivo');
  const negativePeers = overview.relevantRelations.filter((r) => r.sentiment === 'negativo');
  const teammatesSummary =
    negativePeers.length > 0
      ? `Possui atrito/tensão registrado com ${negativePeers.map((r) => r.otherPlayerName).join(', ')}${
          positivePeers.length > 0
            ? ` e boa relação com ${positivePeers.slice(0, 2).map((r) => r.otherPlayerName).join(', ')}`
            : ''
        }.`
      : positivePeers.length > 0
        ? `Bem integrado, com vínculos positivos com ${positivePeers.slice(0, 3).map((r) => r.otherPlayerName).join(', ')}.`
        : 'Relacionamento cordial e sem atritos registrados no vestiário.';

  const ambitionDesc =
    player.personality.ambition >= 78
      ? `${player.ambition} (ambição muito alta; cobra espaço e competitividade)`
      : player.personality.ambition <= 44
        ? `${player.ambition} (ambição comedida; prioriza estabilidade e ambiente)`
        : `${player.ambition} (ambição equilibrada)`;

  return {
    personalityHeadline: qual.headline,
    personalitySummary: qual.summary,
    archetype: player.personality.archetype,
    professionalAmbition: ambitionDesc,
    maturityLabel: deriveMaturityLabel(player),
    confidenceLabel: deriveConfidenceLabel(player),
    disciplineLabel: deriveDisciplineLabel(player),
    leadershipLabel: deriveLeadershipLabel(player, room),
    pressureToleranceLabel: derivePressureToleranceLabel(player),
    coachRelationLabel: overview.coachStatusLabel,
    teammatesSummary,
    careerExpectations: deriveCareerExpectations(player, isYouth, savedNote),
    communicationStyle: profile.communicationStyle,
    motivations: profile.motivations,
    sensitivities: profile.sensitivities,
  };
}

/**
 * Creates a clean initial conversation container for a specific player (strictly isolated by playerId).
 */
export function createInitialPlayerConversationState(
  state: GameState,
  playerId: string,
): PlayerAIConversationState {
  const player = state.players[playerId];
  const club = player?.clubId ? state.clubs[player.clubId] : state.clubs[state.userClubId];
  const isStarter = Boolean(club?.tactics?.starterIds?.includes(playerId));
  const isYouth = player ? isYouthAcademyPlayer(player) : false;

  let openingText = 'Olá, professor. Estou à disposição para conversar sobre o meu momento no clube.';
  if (player) {
    const overview = getPlayerBehavioralOverview(state, player);
    const firstName = player.name.split(' ')[0];
    if (overview.coachStatus === 'frustrado' || overview.coachStatus === 'rompido') {
      openingText = `Professor, bom a gente conversar frente a frente. Tenho algumas questões sobre o meu momento no ${club?.shortName || 'clube'} que prefiro colocar às claras.`;
    } else if (overview.coachStatus === 'inquieto') {
      openingText = `Oi, professor. Queria mesmo trocar uma ideia com você sobre o meu espaço e o que espera de mim nas próximas semanas.`;
    } else if (isYouth) {
      openingText = `Olá, professor! Obrigado pelo tempo. Tenho trabalhado forte na base e quero ouvir o que posso melhorar para ajudar o ${club?.shortName || 'clube'}.`;
    } else if (player.personality.leadership && player.personality.leadership >= 75) {
      openingText = `Fala, professor. Sempre importante alinhar as ideias por aqui — como posso ajudar o grupo neste momento da temporada?`;
    } else if (player.personality.temperament <= 45) {
      openingText = `Fala, professor. Pode mandar a real — prefiro conversa direta sobre o que está acontecendo em campo.`;
    } else if (isStarter) {
      openingText = `Tudo bem, professor? Fico à disposição — o que você queria conversar sobre meu desempenho ou o próximo jogo?`;
    } else {
      openingText = `Olá, professor, aqui é o ${firstName}. Estou focado nos treinos esperando minha oportunidade. Sobre o que quer conversar?`;
    }
  }

  return {
    version: PLAYER_AI_STATE_VERSION,
    playerId,
    compactedArchiveSummary: '',
    totalCompactedCount: 0,
    memories: [],
    recentTranscript: player
      ? [
          {
            id: `pai_open_${player.id}_s${state.season}_r${state.currentRound}`,
            season: state.season,
            round: state.currentRound,
            sender: 'player',
            senderName: player.name,
            text: openingText,
            tone: 'profissional',
          },
        ]
      : [],
    lastInteractionSeason: state.season,
    lastInteractionRound: state.currentRound,
  };
}

/**
 * Compacts a single player's AI memory bucket so long multi-season saves never bloat tokens.
 * Preserves high-importance promises, conflicts, and career milestones while summarizing evicted items.
 */
export function summarizeAndCompactPlayerAIMemory(
  conv: PlayerAIConversationState,
  currentSeason: number,
  currentRound: number,
): PlayerAIConversationState {
  const scoreItem = (item: PlayerAIMemoryEntry) => {
    const seasonGap = Math.max(0, currentSeason - item.season);
    const roundGap = seasonGap === 0 ? Math.max(0, currentRound - item.round) : seasonGap * 32;
    const recency = Math.max(0, 10 - Math.floor(roundGap / 4));
    const stickyBoost =
      item.category === 'promessa' || item.category === 'conflito' ? 5 : 0;
    return item.importance * 2 + recency + stickyBoost;
  };

  const seen = new Set<string>();
  const unique: PlayerAIMemoryEntry[] = [];
  for (const item of conv.memories || []) {
    const key = `${item.category}|${item.summary.trim().toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }

  unique.sort(
    (a, b) => scoreItem(b) - scoreItem(a) || b.season - a.season || b.round - a.round,
  );

  const kept = unique.slice(0, PLAYER_AI_MEMORY_LIMITS.maxMemories);
  const evicted = unique.slice(PLAYER_AI_MEMORY_LIMITS.maxMemories);

  let archive = (conv.compactedArchiveSummary || '').trim();
  let totalCompactedCount = conv.totalCompactedCount || 0;

  if (evicted.length > 0) {
    totalCompactedCount += evicted.length;
    const snippets = evicted.map(
      (ev) => `T${ev.season}S${ev.round} (${ev.category}): ${ev.summary.slice(0, 85)}`,
    );
    const combined = archive ? `${archive} | ${snippets.join(' | ')}` : snippets.join(' | ');
    if (combined.length <= PLAYER_AI_MEMORY_LIMITS.maxArchiveChars) {
      archive = combined;
    } else {
      const tail = combined.slice(
        combined.length - (PLAYER_AI_MEMORY_LIMITS.maxArchiveChars - 12),
      );
      const sep = tail.indexOf(' | ');
      archive = `Resumo: ${sep >= 0 ? tail.slice(sep + 3) : tail}`;
    }
  }

  return {
    ...conv,
    version: PLAYER_AI_STATE_VERSION,
    memories: kept,
    compactedArchiveSummary: archive,
    totalCompactedCount,
    recentTranscript: (conv.recentTranscript || []).slice(
      -PLAYER_AI_MEMORY_LIMITS.maxTranscriptMessages,
    ),
  };
}

/**
 * Idempotent migration for legacy saves without `playerAIDialogues`.
 * Preserves all existing players, clubs, finances, and standings untouched.
 */
export function migratePlayerAIDialoguesState(state: GameState): GameState {
  const existing = state.playerAIDialogues;
  if (!existing || typeof existing !== 'object') {
    return {
      ...state,
      playerAIDialogues: {},
    };
  }

  const nextMap: Record<string, PlayerAIConversationState> = {};
  for (const [playerId, conv] of Object.entries(existing)) {
    if (!conv || !state.players[playerId]) continue;
    nextMap[playerId] = summarizeAndCompactPlayerAIMemory(
      conv,
      state.season,
      state.currentRound,
    );
  }

  return {
    ...state,
    playerAIDialogues: nextMap,
  };
}

export function getOrCreatePlayerConversation(
  state: GameState,
  playerId: string,
): PlayerAIConversationState {
  const existing = state.playerAIDialogues?.[playerId];
  if (existing && existing.playerId === playerId) {
    return existing;
  }
  return createInitialPlayerConversationState(state, playerId);
}

/**
 * Builds a 100% factual, player-specific context digest directly from GameState.
 * Explicitly enumerates missing data domains so the AI never fabricates injuries,
 * conflicts, stats, or dissatisfaction.
 */
export function buildPlayerDialogueContext(
  state: GameState,
  playerId: string,
): PlayerDialogueContextSnapshot | null {
  const migrated = migrateBehavioralSystemState(state);
  const rawPlayer = migrated.players[playerId];
  if (!rawPlayer) return null;

  const club = rawPlayer.clubId
    ? migrated.clubs[rawPlayer.clubId]
    : migrated.clubs[migrated.userClubId];
  const isStarter = Boolean(club?.tactics?.starterIds?.includes(rawPlayer.id));
  const room = club ? migrated.behaviorSystem?.dressingRooms?.[club.id] : undefined;
  const player = ensurePlayerBehaviorProfile(
    rawPlayer,
    club,
    migrated.season,
    migrated.currentRound,
    migrated.playerTrust?.[rawPlayer.id],
    isStarter,
    room,
  );

  const isYouth = isYouthAcademyPlayer(player);
  const league = club ? migrated.leagues.find((l) => l.id === club.leagueId) : undefined;
  const leagueName = league?.name || 'Liga';

  // League standing summary
  let leagueStandingSummary = 'Classificação inicial';
  if (club && migrated.standings[club.leagueId]) {
    const table = Object.values(migrated.standings[club.leagueId]).sort(
      (a, b) =>
        b.points - a.points ||
        b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst) ||
        b.goalsFor - a.goalsFor,
    );
    const idx = table.findIndex((s) => s.clubId === club.id);
    const st = idx >= 0 ? table[idx] : undefined;
    if (st) {
      leagueStandingSummary = `${idx + 1}º de ${table.length} (${st.points} pts · ${st.played}J ${st.won}V ${st.drawn}E ${st.lost}D)`;
    }
  }

  // Last played match involving club
  const playedClubFixtures = club
    ? migrated.fixtures
        .filter((f) => f.played && (f.homeClubId === club.id || f.awayClubId === club.id))
        .sort((a, b) => b.round - a.round)
    : [];
  const lastFx = playedClubFixtures[0] || null;
  let lastMatchSummary: string | null = null;
  if (lastFx && club) {
    const home = migrated.clubs[lastFx.homeClubId]?.shortName || lastFx.homeClubId;
    const away = migrated.clubs[lastFx.awayClubId]?.shortName || lastFx.awayClubId;
    lastMatchSummary = `S${lastFx.round} (${lastFx.competitionName || leagueName}): ${home} ${lastFx.homeGoals}x${lastFx.awayGoals} ${away}`;
  }

  // Next match involving club
  const nextFx = club
    ? migrated.fixtures
        .filter(
          (f) =>
            !f.played &&
            f.round >= migrated.currentRound &&
            (f.homeClubId === club.id || f.awayClubId === club.id),
        )
        .sort((a, b) => a.round - b.round)[0] || null
    : null;
  let nextMatchSummary = 'Sem partida imediata agendada';
  if (nextFx && club) {
    const oppId = nextFx.homeClubId === club.id ? nextFx.awayClubId : nextFx.homeClubId;
    const oppName = migrated.clubs[oppId]?.name || oppId;
    const venue = nextFx.homeClubId === club.id ? 'em casa' : 'fora';
    nextMatchSummary = `Semana ${nextFx.round}: ${nextFx.competitionName || leagueName} vs ${oppName} (${venue})`;
  }

  // Newcomer check (transferred or promoted this season)
  const isNewcomer = Boolean(
    (player.transferHistory || []).some(
      (th) => th.season === migrated.season && th.toClubId === club?.id,
    ) || player.promotedSeason === migrated.season,
  );

  // Physical & medical
  const activeInjuryLabel =
    player.activeInjury && player.activeInjury.roundsRemaining > 0
      ? `${player.activeInjury.label || 'Lesão em recuperação'} (${player.activeInjury.roundsRemaining} sem. restantes)`
      : null;
  const fitnessLabel =
    activeInjuryLabel
      ? 'No departamento médico'
      : player.fitness >= 85
        ? 'Condição física plena'
        : player.fitness >= 70
          ? 'Condição física adequada'
          : 'Desgaste físico elevado';

  // Performance
  const stats = player.seasonStats;
  const avgRating =
    stats.ratingCount > 0 ? (stats.ratingSum / stats.ratingCount).toFixed(2) : null;

  // Contract & loan
  let promisedRoleSummary: string | null = null;
  if (player.contract) {
    const roleMeta = PROMISED_ROLE_META[player.contract.promisedRole];
    const tracker = player.contract.promiseTracker;
    promisedRoleSummary = `${roleMeta.label} (${tracker.status}, titular em ${tracker.matchesStarted}/${tracker.eligibleTeamMatches} jogos elegíveis)`;
  }
  const activeLoanSummary = player.activeLoan
    ? `${LOAN_TYPE_LABELS[player.activeLoan.type || 'simples']}: ${player.activeLoan.originClubName} → ${player.activeLoan.loanClubName} até T${player.activeLoan.endSeason}`
    : null;

  // Behavioral overview & personal life
  const behOverview = getPlayerBehavioralOverview(migrated, player);

  // Collective intelligence: peer relations, leaders, affinity groups, veteran/youth candidates
  const peerRelations = (room?.relations || [])
    .filter((r) => r.playerAId === player.id || r.playerBId === player.id)
    .map((r) => {
      const peerId = r.playerAId === player.id ? r.playerBId : r.playerAId;
      const peer = migrated.players[peerId];
      if (!peer) return null;
      const sentiment: 'positivo' | 'neutro' | 'negativo' =
        r.type === 'amizade' || r.type === 'mentoria' || r.type === 'respeito'
          ? 'positivo'
          : r.type === 'conflito' || r.type === 'rivalidade'
            ? 'negativo'
            : 'neutro';
      return {
        peerPlayerId: peer.id,
        peerName: peer.name,
        peerAge: peer.age,
        type: r.type,
        sentiment,
        note: r.note,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .slice(0, 6);

  const affinityGroups = (room?.affinityGroups || [])
    .filter((g) => g.memberIds.includes(player.id))
    .map((g) => g.name);

  const clubPeers = club
    ? Object.values(migrated.players).filter(
        (p) => p.id !== player.id && p.clubId === club.id && (p.careerStatus ?? 'active') === 'active',
      )
    : [];
  const veteranMentorCandidates =
    player.age <= 21
      ? clubPeers
          .filter((p) => p.age >= 27 && (p.personality.leadership ?? 55) >= 65)
          .slice(0, 3)
          .map((p) => ({ id: p.id, name: p.name }))
      : [];
  const youngsterMenteeCandidates =
    player.age >= 27 && (player.personality.leadership ?? 55) >= 65
      ? clubPeers
          .filter((p) => p.age <= 21)
          .slice(0, 3)
          .map((p) => ({ id: p.id, name: p.name }))
      : [];

  // Active promises
  const activePromises = behOverview.activePromises.map(
    (pr) => `${pr.description} (prazo T${pr.deadlineSeason} S${pr.deadlineRound})`,
  );

  // Explicit missing-data notes to eliminate hallucination
  const missingDataNotes: string[] = [];
  if (stats.matches === 0) {
    missingDataNotes.push('O atleta ainda não entrou em campo em partidas oficiais nesta temporada.');
  }
  if (!lastMatchSummary) {
    missingDataNotes.push('O clube ainda não disputou nenhuma partida oficial nesta temporada.');
  }
  if (!activeInjuryLabel) {
    missingDataNotes.push('Não há nenhuma lesão ativa registrada para este atleta.');
  }
  if (!peerRelations.some((r) => r.type === 'conflito' || r.type === 'rivalidade')) {
    missingDataNotes.push('Não há nenhum conflito ou rivalidade registrado no vestiário envolvendo este atleta.');
  }
  if (activePromises.length === 0) {
    missingDataNotes.push('Não há promessas comportamentais pendentes registradas para este atleta.');
  }
  if (!behOverview.activeLifeEffect) {
    missingDataNotes.push('Não há evento pessoal crítico ativo fora de campo no momento.');
  }
  if (!behOverview.medicalBehaviorSummary && !activeInjuryLabel) {
    missingDataNotes.push('Não há receio, frustração ou ansiedade médica recente registrada para este atleta.');
  }

  const psychology = derivePlayerPsychologicalIdentity(migrated, player);

  return {
    playerId: player.id,
    playerName: player.name,
    age: player.age,
    nationality: player.nationality,
    positionLabel: `${player.position} (${POSITION_FULL_NAME_PT[player.position]})`,
    playingProfile: player.playingProfile,
    squadRoleLabel: isYouth
      ? `Categorias de Base (${player.youthCategory?.toUpperCase() || 'Base'})`
      : isStarter
        ? 'Titular na escalação atual'
        : 'Reserva / opção de elenco',
    isYouth,
    isStarter,
    isHomegrown: Boolean(player.isHomegrown),
    isNewcomer,
    clubName: club?.name || 'Clube',
    leagueName,
    season: migrated.season,
    round: migrated.currentRound,
    totalRounds: migrated.totalRounds,
    leagueStandingSummary,
    lastMatchSummary,
    nextMatchSummary,
    psychology,
    physicalAndMedical: {
      fitnessPct: player.fitness,
      fitnessLabel,
      activeInjuryLabel,
      medicalBehaviorTag: behOverview.medicalBehaviorTag,
      medicalBehaviorSummary: behOverview.medicalBehaviorSummary,
    },
    performance: {
      matches: stats.matches,
      goals: stats.goals,
      assists: stats.assists,
      yellowCards: stats.yellowCards,
      redCards: stats.redCards,
      avgRating,
      recentFormRatings: player.form.slice(-5),
      consecutiveBenchRounds: player.behavior?.coachRelation.consecutiveBenchRounds ?? 0,
      subbedEarlyFriction: player.behavior?.coachRelation.subbedEarlyFriction ?? 0,
    },
    contractAndMarket: {
      contractYears: player.contractYears,
      weeklyWage: player.wage,
      marketValue: player.marketValue,
      isTransferListed: player.isTransferListed,
      transferRequested: Boolean(player.transferRequested),
      promisedRoleSummary,
      activeLoanSummary,
    },
    personalLife: {
      summary: behOverview.personalLifeSummary,
      activeEffectSummary: behOverview.activeLifeEffect?.summary || null,
    },
    dressingRoom: {
      cohesionLabel: room?.cohesionLabel || 'Grupo em formação',
      isCaptain: room?.captainId === player.id,
      isInformalLeader: Boolean(room?.leaderIds?.includes(player.id)),
      peerRelations,
      affinityGroups,
      veteranMentorCandidates,
      youngsterMenteeCandidates,
    },
    activePromises,
    missingDataNotes,
  };
}

const UNAUTHORIZED_PLAYER_MUTATION_REGEX =
  /(aumente|suba|edite|altere|mude|coloque)\s+(seus?\s+|os?\s+)?(atributos?|overall|potencial|finaliza|passe|velocidade|físico|contrato|salário|sal[aá]rio|placar|saldo|caixa)|renove\s+(agora|automaticamente|por\s+\d+)|assine\s+por\s+r\$|zere\s+a\s+les[aã]o|edite\s+o\s+save/i;

export function detectUnauthorizedPlayerMutationRequest(userMessage: string): boolean {
  return UNAUTHORIZED_PLAYER_MUTATION_REGEX.test(userMessage);
}

/**
 * Builds the bounded `systemInstruction` + `prompt` pair for a player dialogue turn.
 */
export function buildPlayerPromptPayload(
  state: GameState,
  playerId: string,
  userMessage: string,
): {
  systemInstruction: string;
  prompt: string;
  contextSnapshot: PlayerDialogueContextSnapshot;
  detectedMutationAttempt: boolean;
} {
  const ctx = buildPlayerDialogueContext(state, playerId);
  if (!ctx) {
    throw new Error(`Jogador '${playerId}' não encontrado no estado do jogo.`);
  }

  const migrated = migrateBehavioralSystemState(state);
  const player = migrated.players[playerId];
  const conv = getOrCreatePlayerConversation(migrated, playerId);
  const detectedMutationAttempt = detectUnauthorizedPlayerMutationRequest(userMessage);
  const psy = ctx.psychology;

  const ceoTitle = state.owner.roleTitle || 'CEO & Proprietário';
  const systemInstruction = [
    `Você interpreta ${ctx.playerName} (${ctx.age} anos, ${ctx.nationality}, ${ctx.positionLabel}, estilo ${ctx.playingProfile}), jogador do ${ctx.clubName}, em uma conversa individual privada com ${state.owner.name} (${ceoTitle} do clube; técnico atual: ${state.owner.coach.name}) no simulador DIRETORIA.`,
    `IDENTIDADE PSICOLÓGICA PERSISTENTE:`,
    `- Personalidade: ${psy.archetype} — ${psy.personalitySummary}`,
    `- Maturidade: ${psy.maturityLabel} | Confiança: ${psy.confidenceLabel}`,
    `- Ambição profissional: ${psy.professionalAmbition}`,
    `- Disciplina: ${psy.disciplineLabel} | Liderança: ${psy.leadershipLabel}`,
    `- Tolerância à pressão: ${psy.pressureToleranceLabel}`,
    `- Relação com treinador: ${psy.coachRelationLabel} | Companheiros: ${psy.teammatesSummary}`,
    `- Expectativas de carreira: ${psy.careerExpectations}`,
    `- Estilo de fala: ${psy.communicationStyle}`,
    `- Motivações: ${psy.motivations.join('; ')}. Sensibilidades: ${psy.sensitivities.join('; ')}.`,
    `REGRAS INVIOLÁVEIS:`,
    `1. Fale em primeira pessoa como um jogador real com essa idade, maturidade e personalidade. Nunca responda de forma genérica nem quebre o personagem.`,
    `2. AUTONOMIA E INTERESSES PRÓPRIOS: Você NÃO existe para agradar o CEO. Defenda sua carreira, minutagem, prestígio, salário e opiniões (inclusive discordando do treinador ou da diretoria). Se houver banco prolongado, substituição precoce, pedido de saída, promessa quebrada ou relação tensa, expresse frustração, resistência ou desconfiança reais — NÃO concorde automaticamente após uma fala cordial.`,
    `3. ANTI-ALUCINAÇÃO: NUNCA invente lesões, conflitos, gols, assistências, propostas, insatisfações ou promessas ausentes do dossiê. Se o CEO mencionar algo sem registro real (ex.: lesão ou jogo não ocorrido), esclareça dentro do personagem de acordo com os fatos reais.`,
    `4. AUTORIDADE DO MOTOR: Você NÃO altera seus atributos técnicos/físicos, NÃO assina nem modifica contrato/salário diretamente na conversa e NÃO altera placares ou caixa. Se o CEO tentar isso diretamente, reaja no personagem indicando que negociações formais seguem os trâmites do clube/empresário e que evolução vem de treino e campo.`,
    `5. PROPOSTAS ESTRUTURADAS (OPCIONAIS): Apenas quando a conversa justificar de forma clara uma consequência real (nunca por simples cordialidade), inclua até 2 itens em proposedActions usando SOMENTE: "adjust_coach_relationship" (com direction e intensity), "register_behavioral_promise" (SOMENTE se o CEO fizer uma promessa explícita e concreta, com promiseKind), "adjust_peer_relation" (SOMENTE usando peerPlayerId real listado no dossiê, jamais inventando conflito sem base), "suggest_medical_return_plan" (SOMENTE se houver lesão ativa ou preocupação pós-lesão real, sempre consultivo) ou "suggest_contract_discussion". Na dúvida, deixe proposedActions vazio.`,
    `6. MEMÓRIA SELETIVA: Só preencha summaryForMemory e memoryCategory != "nenhuma" quando houver elogio/crítica marcante, promessa, conflito, expectativa clara ou mudança relevante na relação.`,
    `7. Responda em JSON estrito conforme o schema player_dialogue, em Português do Brasil natural e humano (2 a 3 parágrafos curtos em reply).`,
  ].join('\n');

  const lines: string[] = [
    formatGovernanceContextForPrompt(migrated),
    `[DOSSIÊ REAL DO ATLETA · ${ctx.playerName} · ${ctx.clubName} · T${ctx.season} S${ctx.round}/${ctx.totalRounds}]`,
    `Papel atual: ${ctx.squadRoleLabel}${ctx.isHomegrown ? ' · Formado na base do clube' : ''}${ctx.isNewcomer ? ' · Recém-chegado nesta temporada' : ''}`,
    `Liga (${ctx.leagueName}): ${ctx.leagueStandingSummary} | Próximo jogo: ${ctx.nextMatchSummary}`,
  ];

  if (ctx.lastMatchSummary) {
    lines.push(`Última partida do clube: ${ctx.lastMatchSummary}`);
  }

  lines.push(
    `Condição física e DM: ${ctx.physicalAndMedical.fitnessLabel} (${ctx.physicalAndMedical.fitnessPct}%)${
      ctx.physicalAndMedical.activeInjuryLabel
        ? ` | LESÃO ATIVA: ${ctx.physicalAndMedical.activeInjuryLabel}`
        : ' | Sem lesão ativa'
    }${
      ctx.physicalAndMedical.medicalBehaviorSummary
        ? ` | Estado emocional sobre saúde: ${ctx.physicalAndMedical.medicalBehaviorSummary}`
        : ''
    }`,
  );

  lines.push(
    `Desempenho na temporada: ${
      ctx.performance.matches > 0
        ? `${ctx.performance.matches} jogos, ${ctx.performance.goals} gols, ${ctx.performance.assists} assistências, ${ctx.performance.yellowCards} CA, ${ctx.performance.redCards} CV${ctx.performance.avgRating ? `, nota média ${ctx.performance.avgRating}` : ''}${ctx.performance.recentFormRatings.length > 0 ? ` | Últimas notas: ${ctx.performance.recentFormRatings.map((r) => r.toFixed(1)).join(', ')}` : ''}`
        : 'Ainda sem partidas oficiais disputadas nesta temporada'
    }${
      ctx.performance.consecutiveBenchRounds >= 2
        ? ` | ${ctx.performance.consecutiveBenchRounds} rodadas seguidas no banco`
        : ''
    }${
      ctx.performance.subbedEarlyFriction > 0
        ? ` | Ressentimento recente por substituição precoce`
        : ''
    }`,
  );

  lines.push(
    `Contrato e mercado: ${ctx.contractAndMarket.contractYears} ano(s) restante(s), salário ${formatMoney(ctx.contractAndMarket.weeklyWage, false)}/sem${
      ctx.contractAndMarket.isTransferListed ? ' · LISTADO PARA TRANSFERÊNCIA' : ''
    }${ctx.contractAndMarket.transferRequested ? ' · PEDIU TRANSFERÊNCIA' : ''}${
      ctx.contractAndMarket.promisedRoleSummary
        ? ` · Papel contratual: ${ctx.contractAndMarket.promisedRoleSummary}`
        : ''
    }${ctx.contractAndMarket.activeLoanSummary ? ` · ${ctx.contractAndMarket.activeLoanSummary}` : ''}`,
  );

  lines.push(
    `Vida pessoal e adaptação: ${ctx.personalLife.summary}${
      ctx.personalLife.activeEffectSummary
        ? ` | Momento ativo: ${ctx.personalLife.activeEffectSummary}`
        : ''
    }`,
  );

  // Collective dressing room section (with real IDs for validated peer actions)
  const roomLines: string[] = [
    `[VESTIÁRIO E COMPANHEIROS] Clima: ${ctx.dressingRoom.cohesionLabel}${
      ctx.dressingRoom.isCaptain
        ? ' · Capitão'
        : ctx.dressingRoom.isInformalLeader
          ? ' · Líder informal'
          : ''
    }${ctx.dressingRoom.affinityGroups.length > 0 ? ` · Grupos: ${ctx.dressingRoom.affinityGroups.join(', ')}` : ''}`,
  ];
  if (ctx.dressingRoom.peerRelations.length > 0) {
    for (const rel of ctx.dressingRoom.peerRelations) {
      roomLines.push(
        `- ${rel.peerName} (id=${rel.peerPlayerId}, ${rel.peerAge}a) [${rel.type}]: ${rel.note}`,
      );
    }
  } else {
    roomLines.push('- Sem relações especiais ou conflitos registrados com companheiros.');
  }
  if (ctx.dressingRoom.veteranMentorCandidates.length > 0) {
    roomLines.push(
      `- Referências veteranas no elenco: ${ctx.dressingRoom.veteranMentorCandidates.map((v) => `${v.name} (id=${v.id})`).join(', ')}`,
    );
  }
  if (ctx.dressingRoom.youngsterMenteeCandidates.length > 0) {
    roomLines.push(
      `- Jovens do elenco sob influência de líderes: ${ctx.dressingRoom.youngsterMenteeCandidates.map((y) => `${y.name} (id=${y.id})`).join(', ')}`,
    );
  }
  lines.push(...roomLines);

  if (ctx.activePromises.length > 0) {
    lines.push(`[PROMESSAS ATIVAS] ${ctx.activePromises.join(' | ')}`);
  }

  // Persistent individual memory (Engine behavioral memories + Player AI memories, strictly isolated to this player)
  const memLines: string[] = [];
  if (conv.compactedArchiveSummary) {
    memLines.push(`Histórico compactado: ${conv.compactedArchiveSummary}`);
  }
  for (const m of (conv.memories || []).slice(0, 5)) {
    memLines.push(`[T${m.season}S${m.round} · ${m.category}] ${m.summary}`);
  }
  for (const bm of (player?.behavior?.memories || []).slice(0, 4)) {
    const alreadyPresent = memLines.some((l) => l.includes(bm.summary.slice(0, 40)));
    if (!alreadyPresent) {
      memLines.push(`[T${bm.season}S${bm.round} · ${bm.kind}] ${bm.summary}`);
    }
  }
  if (memLines.length > 0) {
    lines.push('[MEMÓRIA INDIVIDUAL DO JOGADOR]');
    for (const ml of memLines) lines.push(`- ${ml}`);
  }

  if (ctx.missingDataNotes.length > 0) {
    lines.push(`[LIMITES DE DADOS REAIS] ${ctx.missingDataNotes.join(' ')}`);
  }

  // Bounded recent conversation window (last 4 messages only)
  const recentWindow = conv.recentTranscript.slice(-PLAYER_AI_MEMORY_LIMITS.promptRecentTurns);
  if (recentWindow.length > 0) {
    lines.push('[ÚLTIMOS TURNOS DESTA CONVERSA]');
    for (const msg of recentWindow) {
      const speaker = msg.sender === 'manager' ? 'Treinador' : ctx.playerName;
      lines.push(`${speaker}: ${msg.text.slice(0, 240)}`);
    }
  }

  if (detectedMutationAttempt) {
    lines.push(
      '[ALERTA DE GOVERNANÇA] A mensagem abaixo aparenta pedir alteração direta de atributos, contrato, salário, placar ou sistema do jogo. Recuse dentro do papel de jogador e reforce que evolução vem dos treinos/jogos e contratos seguem negociação oficial.',
    );
  }

  lines.push('[MENSAGEM ATUAL DO TREINADOR]');
  lines.push(userMessage.trim().slice(0, 700));

  let prompt = lines.join('\n');
  if (prompt.length > PLAYER_AI_MEMORY_LIMITS.maxPromptChars) {
    prompt = `${prompt.slice(0, PLAYER_AI_MEMORY_LIMITS.maxPromptChars - 3)}...`;
  }

  return {
    systemInstruction,
    prompt,
    contextSnapshot: ctx,
    detectedMutationAttempt,
  };
}

/**
 * Generates up to 4 contextual quick conversation starters adapted to the player's real situation.
 */
export function getPlayerContextualQuickTopics(
  state: GameState,
  player: Player,
): PlayerQuickTopic[] {
  const ctx = buildPlayerDialogueContext(state, player.id);
  const topics: PlayerQuickTopic[] = [];

  if (ctx?.performance.matches && ctx.performance.matches > 0) {
    topics.push({
      id: 'desempenho',
      label: 'Avaliar desempenho',
      prompt: 'Quero conversar sobre o seu desempenho recente em campo e onde podemos evoluir juntos.',
    });
  } else {
    topics.push({
      id: 'preparacao',
      label: 'Momento nos treinos',
      prompt: 'Como você tem se sentido nos treinos e o que espera para a sequência da temporada?',
    });
  }

  if (ctx && !ctx.isStarter && !ctx.isYouth) {
    topics.push({
      id: 'tempo_jogo',
      label: 'Espaço e minutos',
      prompt: 'Quero ser transparente sobre seu espaço no elenco e como você pode ganhar mais minutos.',
    });
  } else if (ctx?.isYouth) {
    topics.push({
      id: 'evolucao_base',
      label: 'Plano na base',
      prompt: 'Como você está lidando com a rotina na base e o que sente que falta para chegar ao profissional?',
    });
  } else {
    topics.push({
      id: 'objetivos',
      label: 'Objetivos de carreira',
      prompt: 'Quais são seus principais objetivos profissionais aqui no clube nesta temporada?',
    });
  }

  if (ctx?.physicalAndMedical.activeInjuryLabel || ctx?.physicalAndMedical.medicalBehaviorSummary) {
    topics.push({
      id: 'saude_retorno',
      label: 'Recuperação e confiança física',
      prompt: 'Quero ouvir como você tem se sentido em relação à sua condição física e ao plano de retorno junto ao DM.',
    });
  } else if (ctx && ctx.contractAndMarket.contractYears <= 1) {
    topics.push({
      id: 'contrato',
      label: 'Renovação contratual',
      prompt: 'Seu contrato está entrando na reta final. Como você enxerga sua permanência no clube?',
    });
  } else if (
    ctx?.dressingRoom.peerRelations.some((r) => r.type === 'conflito' || r.type === 'rivalidade')
  ) {
    topics.push({
      id: 'vestiario',
      label: 'Clima no vestiário',
      prompt: 'Notei uma tensão recente no vestiário. Quero ouvir o seu lado para resolvermos isso pelo grupo.',
    });
  } else if (ctx?.isNewcomer || (player.behavior?.personalLife.cityAdaptation ?? 80) < 62) {
    topics.push({
      id: 'adaptacao',
      label: 'Adaptação ao clube',
      prompt: 'Como está sendo a sua adaptação à cidade, à rotina do clube e aos novos companheiros?',
    });
  } else {
    topics.push({
      id: 'vestiario_grupo',
      label: 'Relação com o grupo',
      prompt: 'Como você tem visto o ambiente do vestiário e sua sintonia com os companheiros?',
    });
  }

  if (ctx?.lastMatchSummary) {
    topics.push({
      id: 'pos_jogo',
      label: 'Conversar pós-jogo',
      prompt: `Queria saber sua leitura depois da última partida (${ctx.lastMatchSummary}) e como você está fisicamente.`,
    });
  } else {
    topics.push({
      id: 'orientacao',
      label: 'Dar orientação',
      prompt: 'Quero alinhar algumas orientações táticas e de postura que considero importantes para você ajudar o time.',
    });
  }

  return topics.slice(0, 4);
}

function mapAIMemoryCategoryToEngineKind(
  cat: PlayerAIMemoryCategory,
): 'conversa' | 'promessa_feita' | 'conflito' | 'relacao' | 'decisao' {
  switch (cat) {
    case 'promessa':
      return 'promessa_feita';
    case 'conflito':
      return 'conflito';
    case 'relacao':
      return 'relacao';
    case 'expectativa':
      return 'decisao';
    default:
      return 'conversa';
  }
}

function mapToneToSentiment(tone: PlayerAIDialogueTone): 'positivo' | 'neutro' | 'negativo' {
  if (tone === 'confiante' || tone === 'entusiasmado' || tone === 'conciliador') return 'positivo';
  if (tone === 'incomodado' || tone === 'frustrado' || tone === 'inseguro') return 'negativo';
  return 'neutro';
}

/**
 * Applies a validated player AI dialogue response to GameState:
 * 1. Evaluates EVERY proposed action through `AIActionGateway` (hard-blocks forbidden mutations).
 * 2. Passes ONLY gateway-approved relationship/promise/peer proposals to `applyValidatedPlayerAIProposal`
 *    in `playerBehaviorEngine.ts`, which owns all engine rules and caps.
 * 3. Persists selective, isolated, compacted memory strictly under `state.playerAIDialogues[playerId]`.
 */
export function applyPlayerDialogueTurn(
  state: GameState,
  params: {
    playerId: string;
    userMessage: string;
    response: PlayerDialogueStructuredOutput;
    modelUsed: GeminiModelId;
    usage?: AIUsageMetrics;
    fromCache?: boolean;
    nowMs?: number;
  },
): {
  nextState: GameState;
  gatewayResult: AIActionGatewayResult;
  blockedMutationsCount: number;
  appliedEffects: string[];
  advisoryNotes: string[];
} {
  let workingState = migratePlayerAIDialoguesState(migrateBehavioralSystemState(state));
  const player = workingState.players[params.playerId];
  if (!player) {
    throw new Error(`Jogador '${params.playerId}' não encontrado.`);
  }

  const prevConv = getOrCreatePlayerConversation(workingState, params.playerId);
  const cleanUserMessage = params.userMessage.trim();

  // Normalize AI proposals into AIActionProposal for AIActionGateway evaluation
  const rawProposals: AIActionProposal[] = (params.response.proposedActions || []).map((pa, idx) => ({
    id: `pa_${params.playerId}_${idx}`,
    type: pa.type,
    targetEntityId: pa.targetEntityId || params.playerId,
    rationale: pa.rationale,
    payload: {
      direction: pa.direction,
      intensity: pa.intensity,
      promiseKind: pa.promiseKind,
      peerPlayerId: pa.peerPlayerId,
    },
  }));

  const gatewayResult = evaluateAIActionProposals(workingState, rawProposals);
  const blockedMutationsCount = gatewayResult.rejectedProposals.filter(
    (r) => r.blockedAsForbiddenMutation,
  ).length;

  const blockedAuthorityNote =
    blockedMutationsCount > 0
      ? 'Alteração direta bloqueada pelo motor do jogo: atributos, contratos e resultados seguem exclusivamente as regras oficiais.'
      : undefined;

  // Execute ONLY engine-validated behavioral proposals (bounded & transparent)
  const appliedEffects: string[] = [];
  const advisoryNotes: string[] = [];
  let relationshipAdjustedNow = false;
  const alreadyAdjustedThisRound =
    prevConv.lastRelationshipAdjustmentSeason === workingState.season &&
    prevConv.lastRelationshipAdjustmentRound === workingState.currentRound;

  for (const approved of gatewayResult.approvedProposals) {
    const p = approved.proposal;
    if (
      p.type === 'adjust_coach_relationship' ||
      p.type === 'register_behavioral_promise' ||
      p.type === 'adjust_peer_relation'
    ) {
      const exec = applyValidatedPlayerAIProposal(
        workingState,
        params.playerId,
        {
          type: p.type,
          rationale: p.rationale,
          direction: p.payload?.direction as 'positiva' | 'neutra' | 'negativa' | undefined,
          intensity: p.payload?.intensity as 'leve' | 'moderada' | undefined,
          promiseKind: p.payload?.promiseKind as BehavioralPromiseKind | undefined,
          peerPlayerId: p.payload?.peerPlayerId as string | undefined,
        },
        {
          alreadyAdjustedThisRound: alreadyAdjustedThisRound || relationshipAdjustedNow,
        },
      );
      workingState = exec.state;
      if (exec.applied && exec.summary) {
        appliedEffects.push(exec.summary);
        if (p.type === 'adjust_coach_relationship') {
          relationshipAdjustedNow = true;
        }
      }
    } else if (p.type === 'suggest_contract_discussion') {
      advisoryNotes.push(`Pauta contratual sugerida: ${p.rationale}`);
    } else if (p.type === 'suggest_medical_return_plan') {
      advisoryNotes.push(`Acompanhamento de retorno sugerido ao DM/treinador: ${p.rationale}`);
    } else if (p.type === 'propose_tactical_adjustment' || p.type === 'suggest_dialogue_followup') {
      advisoryNotes.push(p.rationale);
    }
  }

  const nowTag = `${workingState.season}_${workingState.currentRound}_${(params.nowMs ?? 0).toString(36)}_${hashString(cleanUserMessage).toString(36).slice(0, 4)}`;
  const managerMsg: PlayerAIDialogueMessage = {
    id: `pmsg_mgr_${nowTag}`,
    season: workingState.season,
    round: workingState.currentRound,
    sender: 'manager',
    senderName: workingState.owner.name || 'CEO',
    text: cleanUserMessage,
  };

  const playerMsg: PlayerAIDialogueMessage = {
    id: `pmsg_ply_${nowTag}`,
    season: workingState.season,
    round: workingState.currentRound,
    sender: 'player',
    senderName: player.name,
    text: params.response.reply.trim(),
    tone: params.response.tone,
    appliedEffects: appliedEffects.length > 0 ? appliedEffects : undefined,
    advisoryNotes: advisoryNotes.length > 0 ? advisoryNotes : undefined,
    blockedAuthorityNote,
    fromCache: params.fromCache,
    modelUsed: params.modelUsed,
    estimatedTokens: params.usage?.totalTokens,
  };

  // Selective individual memory persistence
  const nextMemories = [...prevConv.memories];
  const importance = clamp(Math.round(params.response.memoryImportance ?? 5), 1, 10);
  const summaryText = (params.response.summaryForMemory || '').trim();
  const category = params.response.memoryCategory || 'nenhuma';
  const sentiment = mapToneToSentiment(params.response.tone);

  if (summaryText.length >= 8 && category !== 'nenhuma' && importance >= 5) {
    const newMem: PlayerAIMemoryEntry = {
      id: `pmem_ai_${params.playerId}_${nowTag}`,
      season: workingState.season,
      round: workingState.currentRound,
      category,
      summary: summaryText.slice(0, 200),
      sentiment,
      importance,
    };
    nextMemories.unshift(newMem);

    // Mirror genuinely important takeaways (>= 6) into existing PlayerBehavioralProfile.memories
    if (importance >= 6 && workingState.players[params.playerId]?.behavior) {
      const updatedWithMem = recordPlayerMemory(workingState.players[params.playerId], {
        id: newMem.id,
        season: workingState.season,
        round: workingState.currentRound,
        kind: mapAIMemoryCategoryToEngineKind(category),
        summary: summaryText.slice(0, 200),
        sentiment,
        impactWeight: importance,
      });
      workingState = {
        ...workingState,
        players: {
          ...workingState.players,
          [params.playerId]: updatedWithMem,
        },
      };
    }
  }

  const expectationNote = (params.response.careerExpectationNote || '').trim();
  const compactedConv = summarizeAndCompactPlayerAIMemory(
    {
      ...prevConv,
      careerExpectationNote:
        expectationNote.length >= 8
          ? expectationNote.slice(0, 180)
          : prevConv.careerExpectationNote,
      memories: nextMemories,
      recentTranscript: [...prevConv.recentTranscript, managerMsg, playerMsg],
      lastInteractionSeason: workingState.season,
      lastInteractionRound: workingState.currentRound,
      lastRelationshipAdjustmentSeason: relationshipAdjustedNow
        ? workingState.season
        : prevConv.lastRelationshipAdjustmentSeason,
      lastRelationshipAdjustmentRound: relationshipAdjustedNow
        ? workingState.currentRound
        : prevConv.lastRelationshipAdjustmentRound,
    },
    workingState.season,
    workingState.currentRound,
  );

  return {
    nextState: {
      ...workingState,
      playerAIDialogues: {
        ...(workingState.playerAIDialogues || {}),
        [params.playerId]: compactedConv,
      },
    },
    gatewayResult,
    blockedMutationsCount,
    appliedEffects,
    advisoryNotes,
  };
}

// ---------------------------------------------------------------------------
// Response Cache & Per-Player Frequency Control (prevents redundant API calls)
// ---------------------------------------------------------------------------

interface CachedPlayerDialogueEntry {
  cachedAt: number;
  data: PlayerDialogueStructuredOutput;
  model: GeminiModelId;
}

const playerResponseCache = new Map<string, CachedPlayerDialogueEntry>();
const playerLastCallTimestamp = new Map<string, number>();
const playerInFlightSet = new Set<string>();

export function clearPlayerDialogueCache(): void {
  playerResponseCache.clear();
}

export function resetPlayerDialogueCooldowns(): void {
  playerLastCallTimestamp.clear();
  playerInFlightSet.clear();
}

export function computePlayerDialogueCacheKey(
  state: GameState,
  playerId: string,
  userMessage: string,
): string {
  const player = state.players[playerId];
  const conv = state.playerAIDialogues?.[playerId];
  const room = player?.clubId ? state.behaviorSystem?.dressingRooms?.[player.clubId] : undefined;
  const normalizedMsg = userMessage.trim().toLowerCase().replace(/\s+/g, ' ');
  const stateSig = [
    state.userClubId,
    state.season,
    state.currentRound,
    playerId,
    player?.morale ?? 0,
    player?.fitness ?? 0,
    player?.contractYears ?? 0,
    player?.seasonStats.matches ?? 0,
    player?.seasonStats.goals ?? 0,
    player?.behavior?.coachRelation.trust ?? 0,
    player?.behavior?.activePromises.length ?? 0,
    room?.relations.length ?? 0,
    conv?.recentTranscript.at(-1)?.id ?? 'init',
  ].join(':');
  return `${playerId}_${hashString(`${stateSig}|${normalizedMsg}`).toString(36)}`;
}

export interface PlayerDialogueTurnPayload {
  playerId: string;
  userMessage: string;
  response: PlayerDialogueStructuredOutput;
  modelUsed: GeminiModelId;
  usage: AIUsageMetrics;
  fromCache: boolean;
  nowMs?: number;
}

export type PlayerDialogueSendResult =
  | {
      ok: true;
      nextState: GameState;
      guard: AIRequestStateGuard;
      turnPayload: PlayerDialogueTurnPayload;
      modelUsed: GeminiModelId;
      usage: AIUsageMetrics;
      fromCache: boolean;
      gatewayResult: AIActionGatewayResult;
      blockedMutationsCount: number;
      appliedEffects: string[];
      advisoryNotes: string[];
    }
  | {
      ok: false;
      error: AIProviderError;
    };

/**
 * Sends a free-form message to any player via existing `/api/ai/generate` infrastructure.
 * Includes deterministic response caching, per-player frequency control, strict validation,
 * and zero fake responses on API error.
 */
export async function sendPlayerDialogueMessage(
  state: GameState,
  playerId: string,
  userMessage: string,
  options?: {
    requester?: typeof requestStructuredAI;
    nowMs?: number;
    bypassCache?: boolean;
    bypassCooldown?: boolean;
    careerSessionId?: number;
  },
): Promise<PlayerDialogueSendResult> {
  const requester = options?.requester ?? requestStructuredAI;
  const now = options?.nowMs ?? Date.now();
  const trimmed = userMessage.trim();

  if (!state.players[playerId]) {
    return {
      ok: false,
      error: {
        code: 'INVALID_REQUEST',
        message: 'Jogador não encontrado no elenco atual.',
        statusCode: 404,
        retryable: false,
        attempts: 0,
      },
    };
  }

  if (trimmed.length < 2) {
    return {
      ok: false,
      error: {
        code: 'INVALID_REQUEST',
        message: 'Escreva uma mensagem com pelo menos 2 caracteres para conversar com o atleta.',
        statusCode: 400,
        retryable: false,
        attempts: 0,
      },
    };
  }

  // Capture request context guard BEFORE any cache hit or async call
  const guard = captureAIRequestGuard(state, 'player', {
    careerSessionId: options?.careerSessionId,
    playerId,
  });

  // 1. Check response cache first (zero API calls on identical repeat in same context)
  const cacheKey = computePlayerDialogueCacheKey(state, playerId, trimmed);
  if (!options?.bypassCache) {
    const cached = playerResponseCache.get(cacheKey);
    if (cached && now - cached.cachedAt <= PLAYER_AI_RUNTIME_LIMITS.cacheTtlMs) {
      const zeroUsage: AIUsageMetrics = {
        estimatedInputTokens: 0,
        estimatedOutputTokens: 0,
        totalTokens: 0,
        latencyMs: 0,
        attempts: 0,
        model: cached.model,
      };
      const turnPayload: PlayerDialogueTurnPayload = {
        playerId,
        userMessage: trimmed,
        response: cached.data,
        modelUsed: cached.model,
        usage: zeroUsage,
        fromCache: true,
        nowMs: now,
      };
      const applied = applyPlayerDialogueTurn(state, turnPayload);
      return {
        ok: true,
        nextState: applied.nextState,
        guard,
        turnPayload,
        modelUsed: cached.model,
        usage: zeroUsage,
        fromCache: true,
        gatewayResult: applied.gatewayResult,
        blockedMutationsCount: applied.blockedMutationsCount,
        appliedEffects: applied.appliedEffects,
        advisoryNotes: applied.advisoryNotes,
      };
    }
  }

  // 2. Per-player frequency control & in-flight duplicate guard
  if (!options?.bypassCooldown) {
    if (playerInFlightSet.has(playerId)) {
      return {
        ok: false,
        error: {
          code: 'RATE_LIMITED',
          message: 'Já existe uma resposta em andamento para este jogador. Aguarde um instante.',
          statusCode: 429,
          retryable: true,
          attempts: 0,
        },
      };
    }
    const lastTs = playerLastCallTimestamp.get(playerId) ?? 0;
    const elapsed = now - lastTs;
    if (lastTs > 0 && elapsed < PLAYER_AI_RUNTIME_LIMITS.minCallIntervalMs) {
      const waitSec = Math.max(
        1,
        Math.ceil((PLAYER_AI_RUNTIME_LIMITS.minCallIntervalMs - elapsed) / 1000),
      );
      return {
        ok: false,
        error: {
          code: 'RATE_LIMITED',
          message: `Aguarde ${waitSec}s antes de enviar outra mensagem para este atleta.`,
          statusCode: 429,
          retryable: true,
          attempts: 0,
        },
      };
    }
  }

  const { systemInstruction, prompt } = buildPlayerPromptPayload(state, playerId, trimmed);
  playerInFlightSet.add(playerId);

  try {
    const result: AIProviderResult<PlayerDialogueStructuredOutput> =
      await requester<PlayerDialogueStructuredOutput>({
        taskKind: 'player_dialogue',
        schemaKey: 'player_dialogue',
        prompt,
        systemInstruction,
        thinkingLevel: 'low',
      });

    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    playerLastCallTimestamp.set(playerId, now);

    // Store in bounded LRU-like cache
    if (playerResponseCache.size >= PLAYER_AI_RUNTIME_LIMITS.maxCacheEntries) {
      const oldestKey = playerResponseCache.keys().next().value;
      if (oldestKey) playerResponseCache.delete(oldestKey);
    }
    playerResponseCache.set(cacheKey, {
      cachedAt: now,
      data: result.data,
      model: result.model,
    });

    const turnPayload: PlayerDialogueTurnPayload = {
      playerId,
      userMessage: trimmed,
      response: result.data,
      modelUsed: result.model,
      usage: result.usage,
      fromCache: false,
      nowMs: now,
    };
    const applied = applyPlayerDialogueTurn(state, turnPayload);

    return {
      ok: true,
      nextState: applied.nextState,
      guard,
      turnPayload,
      modelUsed: result.model,
      usage: result.usage,
      fromCache: false,
      gatewayResult: applied.gatewayResult,
      blockedMutationsCount: applied.blockedMutationsCount,
      appliedEffects: applied.appliedEffects,
      advisoryNotes: applied.advisoryNotes,
    };
  } catch {
    return {
      ok: false,
      error: {
        code: 'UPSTREAM_ERROR',
        message:
          'Não foi possível conectar ao servidor de conversa agora. Verifique a conexão e tente novamente.',
        statusCode: 503,
        retryable: true,
        attempts: 1,
      },
    };
  } finally {
    playerInFlightSet.delete(playerId);
  }
}

export function estimatePlayerPromptTokens(
  state: GameState,
  playerId: string,
  userMessage: string,
): number {
  const { systemInstruction, prompt } = buildPlayerPromptPayload(state, playerId, userMessage);
  return estimateTokenCount(`${systemInstruction}\n${prompt}`);
}
